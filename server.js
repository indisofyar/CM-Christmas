// Critical Mischief: serves the site, takes uploaded looks, and holds them until an admin approves them.
// No dependencies. Everything uploaded lives in DATA_DIR (a Railway volume in production).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { cameraShim } from './public/camera.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const ON_RAILWAY = !!env.RAILWAY_ENVIRONMENT_ID || !!env.RAILWAY_ENVIRONMENT;
const DATA = path.resolve(env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || path.join(ROOT, 'data'));
const EPHEMERAL = ON_RAILWAY && !env.RAILWAY_VOLUME_MOUNT_PATH;   // uploads would vanish on the next deploy
const PASSWORD = env.ADMIN_PASSWORD || '';
const MAX_HTML = 6 * 1024 * 1024, MAX_BODY = 10 * 1024 * 1024, MAX_THUMB = 500 * 1024;
const MAX_WAITING = 100, MAX_WAITING_BYTES = 200 * 1024 * 1024;   // a flood of uploads can't fill the disk

/* ---------------- storage: one index file, plus an .html and a .jpg per look ---------------- */
const FILES = path.join(DATA, 'looks'), INDEX = path.join(DATA, 'looks.json');
fs.mkdirSync(FILES, { recursive: true });
let looks = fs.existsSync(INDEX) ? JSON.parse(fs.readFileSync(INDEX, 'utf8')) : [];
const save = next => {   // written aside then swapped in, so a crash can't leave half a file
  fs.writeFileSync(INDEX + '.tmp', JSON.stringify(next, null, 2)); fs.renameSync(INDEX + '.tmp', INDEX); looks = next;
};
const file = (id, ext) => path.join(FILES, id + ext);
const find = id => looks.find(l => l.id === id);

/* ---------------- the looks built into the site ---------------- */
// Their code lives in public/index.html, but the server keeps their record like any upload's: its name, credit,
// place in the set, and whether it's on the site at all. Each is added the first time the server sees its key, so a new
// built-in look only needs a line here (and its pictures in public/thumbs). Credits are written without "By".
const JM = 'James Monaghan';
const BUILTINS = [
  ['black', 'Glass', JM], ['fur', 'Snowball', JM], ['fir', 'Fir tree', JM], ['santa', 'Big red suit', JM], ['present', 'Present', JM],
  ['tinsel', 'Tinsel', JM], ['knit', 'Jumper', JM], ['menorah', 'Menorah', 'Joshua Brain Jaffe'], ['candy', 'Candy cane', JM],
  ['ginger', 'Gingerbread', JM], ['ice', 'Ice skating', 'Nicholas Kidd'], ['cracker', 'Cracker', JM],
  ['turkey', 'Turkey', JM], ['reindeer', 'Reindeer', JM], ['humbug', 'Bah, humbug', 'Ellie Bloomfield'],
];
// names a built-in look used to have: a look still under one of them takes its new name (a name chosen at /admin stays)
const RENAMED = { santa: ['Santa'], fir: ['Christmas tree'] };
const byOrder = (a, b) => (a.pos ?? Infinity) - (b.pos ?? Infinity) || (a.decided < b.decided ? -1 : 1);
const lastPos = list => Math.max(-1, ...list.map(l => l.pos ?? -1));
{
  const now = new Date().toISOString(), fresh = !looks.some(l => l.builtin);
  const add = BUILTINS.filter(([key]) => !looks.some(l => l.builtin === key)).map(([key, title, author = '']) =>
    ({ id: crypto.randomBytes(9).toString('base64url'), builtin: key, title, author, credited: true, status: 'live', size: 0, thumb: true, hosts: [], sent: now, decided: now }));
  const renamed = looks.map(l => {
    const now = l.builtin && RENAMED[l.builtin]?.includes(l.title) && BUILTINS.find(b => b[0] === l.builtin);
    return now ? { ...l, title: now[1] } : l;
  }).map(l => {   // built-in looks saved with no credit take the one above, once (a credit cleared at /admin later stays cleared)
    if (!l.builtin || l.credited) return l;
    const b = BUILTINS.find(b => b[0] === l.builtin);
    return { ...l, credited: true, ...(!l.author && b?.[2] ? { author: b[2] } : {}) };
  });
  if (renamed.some((l, i) => l !== looks[i])) save(renamed);
  if (add.length) {
    let next;
    if (fresh) {   // first run with built-in looks on the server: they lead, in the order above, then the uploads in the order they went live
      next = [...add, ...looks];
      next.filter(l => l.status === 'live').sort(byOrder).forEach((l, i) => (l.pos = l.builtin ? BUILTINS.findIndex(b => b[0] === l.builtin) : BUILTINS.length + i));
    } else {       // one added to the code later goes on the end of the set
      let n = lastPos(looks); next = [...looks, ...add.map(l => ({ ...l, pos: ++n }))];
    }
    save(next);
  }
}
// The set always opens on the glass look in the snow and ends on the reindeer. Everything between is shuffled whenever
// a look goes live (and with Shuffle at /admin); it can still be moved by hand at /admin afterwards.
const FIRST = 'black', LAST = 'reindeer';
function pinned(list) {   // the live looks in order, with the first and last held in place
  const first = list.find(l => l.builtin === FIRST), last = list.find(l => l.builtin === LAST);
  return [first, ...list.filter(l => l !== first && l !== last), last].filter(Boolean);
}
function withOrder(ordered) {   // the whole list, with each live look's place taken from `ordered`
  const pos = new Map(pinned(ordered).map((l, i) => [l.id, i]));
  return looks.map(l => pos.has(l.id) ? { ...l, pos: pos.get(l.id) } : l);
}
function shuffle(list = looks) {
  const live = list.filter(l => l.status === 'live');
  for (let i = live.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [live[i], live[j]] = [live[j], live[i]]; }
  looks = list; return withOrder(live);
}
{   // a set that doesn't open and close as it should yet (as before shuffling came in) is shuffled once
  const live = looks.filter(l => l.status === 'live').sort(byOrder);
  const has = k => live.some(l => l.builtin === k);
  if ((has(FIRST) && live[0].builtin !== FIRST) || (has(LAST) && live.at(-1).builtin !== LAST)) save(shuffle());
}
const pics = l => l.builtin ? { thumb: `/thumbs/${l.builtin}.webp`, thumbPortrait: `/thumbs/${l.builtin}-portrait.webp` } : { thumb: l.thumb ? '/t/' + l.id : '' };

/* ---------------- Chrome notifications for the admin when a new look is uploaded (Web Push, RFC 8291 and 8292) ---------------- */
// The server's own signing key (VAPID) is made on first start and kept in DATA, with each browser the admin turned
// notifications on in. A push service only passes the message on: it's encrypted for that browser alone.
const PUSH = path.join(DATA, 'push.json');
const b64u = b => Buffer.from(b).toString('base64url');
let push = fs.existsSync(PUSH) ? JSON.parse(fs.readFileSync(PUSH, 'utf8')) : null;
if (!push?.vapid) {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  push = { vapid: privateKey.export({ format: 'jwk' }), subs: push?.subs || [] };
}
const savePush = () => { fs.writeFileSync(PUSH + '.tmp', JSON.stringify(push, null, 2)); fs.renameSync(PUSH + '.tmp', PUSH); };
if (!fs.existsSync(PUSH)) savePush();
const VAPID_KEY = crypto.createPrivateKey({ key: push.vapid, format: 'jwk' });
const VAPID_PUBLIC = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(push.vapid.x, 'base64url'), Buffer.from(push.vapid.y, 'base64url')]));
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
// the message, encrypted for one browser (aes128gcm)
function sealPush(sub, text) {
  const ua = Buffer.from(sub.keys.p256dh, 'base64url'), auth = Buffer.from(sub.keys.auth, 'base64url');
  const ecdh = crypto.createECDH('prime256v1'), as = ecdh.generateKeys(), secret = ecdh.computeSecret(ua);
  const ikm = hmac(hmac(auth, secret), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as, Buffer.from([1])]));
  const salt = crypto.randomBytes(16), prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(21); salt.copy(head); head.writeUInt32BE(4096, 16); head[20] = as.length;
  return Buffer.concat([head, as, body]);
}
// proof to the push service that the message comes from this server
function vapidAuth(endpoint, site) {
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: site }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + claims), { key: VAPID_KEY, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${VAPID_PUBLIC}`;
}
// sends to every browser with notifications on (or just `only`), and says how each went
async function notify(message, only) {
  const gone = [], out = [];
  await Promise.all(push.subs.filter(s => !only || s.endpoint === only).map(async sub => {
    const host = new URL(sub.endpoint).host;
    try {
      const r = await fetch(sub.endpoint, { method: 'POST', body: sealPush(sub, JSON.stringify(message)), signal: AbortSignal.timeout(10_000), headers: {
        'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high', authorization: vapidAuth(sub.endpoint, sub.site) } });
      const said = r.ok ? '' : (await r.text()).slice(0, 300);
      if (r.status === 404 || r.status === 410) gone.push(sub.endpoint);   // that browser turned notifications off, or was reset
      if (!r.ok) console.warn('push: %s answered %d %s', host, r.status, said);
      out.push({ host, status: r.status, said });
    } catch (err) { console.warn('push: couldn’t reach %s: %s', host, err.message); out.push({ host, status: 0, said: err.message }); }
  }));
  if (gone.length) { push.subs = push.subs.filter(s => !gone.includes(s.endpoint)); savePush(); }
  return out;
}
// a browser's subscription, as PushSubscription.toJSON() gives it
function pushSub(b, req) {
  const s = b && b.subscription, k = s && s.keys;
  let u; try { u = new URL(s.endpoint); } catch { throw new Oops(400, 'That isn’t a push subscription.'); }
  if (!(u.protocol === 'https:' || (!ON_RAILWAY && u.protocol === 'http:' && u.hostname === 'localhost')) || !/^[\w-]{80,100}$/.test(k?.p256dh || '') || !/^[\w-]{20,24}$/.test(k?.auth || '') || s.endpoint.length > 1000) throw new Oops(400, 'That isn’t a push subscription.');
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  return { endpoint: s.endpoint, keys: { p256dh: k.p256dh, auth: k.auth }, site: `https://${host.replace(/:\d+$/, '')}`, added: new Date().toISOString() };
}

/* ---------------- uploaded pages are locked down ---------------- */
// The sandbox gives each one an origin of its own, so it can't reach the site, its cookies or /admin, even when opened
// directly. It may load libraries from these CDNs and nothing else, so what was approved is what people see.
const CDNS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const cdn = CDNS.map(h => 'https://' + h).join(' ');
const PAGE_CSP = [
  "default-src 'none'", `script-src 'unsafe-inline' 'unsafe-eval' blob: data: ${cdn}`, `style-src 'unsafe-inline' ${cdn}`,
  `img-src data: blob: ${cdn}`, `font-src data: ${cdn}`, 'media-src data: blob:', `connect-src data: blob: ${cdn}`,
  'worker-src blob: data:', "form-action 'none'", "base-uri 'none'",
].join('; ');
const LOOK_CSP = PAGE_CSP + "; frame-ancestors 'self'; sandbox allow-scripts";

// web addresses in the file that the rules above will block, to point out to the admin
function otherHosts(html) {
  const hosts = new Set();
  for (const m of html.matchAll(/(?:https?:|wss?:)?\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?=[/:"'`?#\s)])/gi)) if (/^(https?|wss?):/i.test(m[0])) hosts.add(m[1].toLowerCase());
  return [...hosts].filter(h => !CDNS.includes(h) && h !== 'www.w3.org').slice(0, 20);
}

// Added to every uploaded page as it is served, so it fits in with the built-in looks. It tells the site whether the
// look is dark or light (the site's buttons switch colour to suit), passes on the arrow keys the look doesn't use (they
// move between looks), and gives the look CriticalMischief.next() to move on, as clicking the logo does in the others.
function bridge() {
  const tell = m => parent.postMessage({ cm: 'look', ...m }, '*');
  window.CriticalMischief = window.ChristMass = { next: () => tell({ next: true }) };
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, opts) {   // keeps the last frame readable, to see its colours
    return get.call(this, type, /webgl/.test(type) ? { ...opts, preserveDrawingBuffer: true } : opts);
  };
  const probe = document.createElement('canvas'); probe.width = probe.height = 12;
  const px = get.call(probe, '2d', { willReadFrequently: true });
  let ink = '';
  // the page's own background, for where the canvas is see-through: its colour, or the average of its gradient
  const lumOf = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const cssLum = () => {
    for (const el of [document.body, document.documentElement]) {
      const cs = getComputedStyle(el), found = [];
      for (const m of (cs.backgroundColor + ' ' + cs.backgroundImage).matchAll(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/g))
        if (m[4] !== '0') found.push(lumOf(+m[1], +m[2], +m[3]));
      if (found.length) return found.reduce((a, b) => a + b) / found.length;
    }
    return -1;
  };
  const look = () => {
    const back = cssLum();
    let sum = 0, n = 0;
    try {
      const src = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (src && src.width > 1) {   // the edges of the picture, where the buttons sit
        px.clearRect(0, 0, 12, 12); px.drawImage(src, 0, 0, 12, 12);
        const d = px.getImageData(0, 0, 12, 12).data;
        for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
          if (x > 1 && x < 10 && y > 1 && y < 10) continue;
          const i = (y * 12 + x) * 4, a = d[i + 3] / 255;
          if (back < 0 && a < 0.5) continue;
          sum += a * lumOf(d[i], d[i + 1], d[i + 2]) + (1 - a) * Math.max(back, 0); n++;
        }
      }
    } catch {}
    const lum = n ? sum / n : back;
    const next = lum < 0 ? '' : lum > 0.55 ? '#111' : '#fff';
    if (next && next !== ink) tell({ ink: (ink = next) });
  };
  addEventListener('load', look); setInterval(look, 1500);   // reading the picture back costs a little, so not too often
  addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') setTimeout(() => { if (!e.defaultPrevented) tell({ key: e.key }); });
  });
  // the screensaver: a look can play itself while the site's screensaver runs, by setting
  // CriticalMischief.play = async cursor => { ... }. The cursor moves the site's pretend cursor and sends real pointer
  // events here; the look calls CriticalMischief.next() when it's done. Looks without one get the site's own routine.
  let playing = 0, acting = -1;
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'mousemove', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchmove', 'wheel'])
    addEventListener(type, e => { if (acting === playing && e.isTrusted) { e.stopImmediatePropagation(); if (e.cancelable && type !== 'pointermove' && type !== 'mousemove') e.preventDefault(); } }, { capture: true, passive: false });   // real input waits
  addEventListener('message', e => {
    const d = e.data;
    if (e.source !== parent || !d || d.cm !== 'ss') return;
    playing++;   // a new play, or a stop, ends the one before
    if (!d.play) return;
    const play = window.CriticalMischief.play;
    if (typeof play !== 'function') return tell({ play: false });
    tell({ play: true });
    const run = playing, at = { x: +d.x || innerWidth / 2, y: +d.y || innerHeight / 2, down: false, k: 'arrow' };
    const live = () => { if (run !== playing) throw Object.assign(new Error('The screensaver stopped'), { stopped: true }); };
    const frame = () => new Promise(r => requestAnimationFrame(r)).then(live);
    const fire = type => {
      const o = { clientX: at.x, clientY: at.y, bubbles: true, cancelable: true, composed: true, view: window, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: at.down ? 1 : 0, detail: 1 };
      (document.elementFromPoint(at.x, at.y) || document.body).dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, o) : new MouseEvent(type, o));
    };
    const show = () => tell({ cursor: { x: at.x, y: at.y, down: at.down, k: at.k } });
    const ease = u => u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
    const cursor = {
      get x() { return at.x; }, get y() { return at.y; }, get down() { return at.down; },
      async wait(s) { const t0 = performance.now(); do await frame(); while (performance.now() - t0 < s * 1000); },
      // glide to (x, y) in s seconds; pass more points ([[x, y], …]) to curve through them
      async moveTo(x, y, s = 0.6) {
        const pts = Array.isArray(x) ? x : [[x, y]], P = [[at.x, at.y], ...pts], n = P.length - 1, t0 = performance.now(), dur = (Array.isArray(x) ? y ?? 1 : s) * 1000;
        for (;;) {
          await frame();
          const r = Math.min(1, (performance.now() - t0) / dur), u = ease(r) * n, k = Math.min(n - 1, Math.floor(u)), t = u - k;
          at.x = P[k][0] + (P[k + 1][0] - P[k][0]) * t; at.y = P[k][1] + (P[k + 1][1] - P[k][1]) * t;
          fire('pointermove'); fire('mousemove'); show();
          if (r >= 1) return;
        }
      },
      async press() { live(); at.down = true; fire('pointerdown'); fire('mousedown'); show(); await frame(); },
      async release() { live(); at.down = false; fire('pointerup'); fire('mouseup'); show(); await frame(); },
      async click() { await cursor.press(); await cursor.wait(0.08); at.down = false; fire('pointerup'); fire('mouseup'); fire('click'); show(); await frame(); },
      // how the site draws it: 'arrow', 'pointer', 'grab', 'grabbing', or 'none' when the look draws its own
      look(k) { at.k = k; show(); },
    };
    show(); acting = run;
    Promise.resolve().then(() => play(cursor)).catch(err => { if (!err?.stopped) { console.error(err); tell({ next: true }); } });
  });
}
const BRIDGE = `<script>(${bridge})();(${cameraShim})()</script>`;   // and the camera, passed in by the site (public/camera.js)
const withBridge = html => {   // straight after <head>, so it runs before the look's own code
  const at = html.match(/<head(\s[^>]*)?>/i) || html.match(/<!doctype[^>]*>/i);
  return at ? html.slice(0, at.index + at[0].length) + BRIDGE + html.slice(at.index + at[0].length) : BRIDGE + html;
};
// does the look move on by itself (CriticalMischief.next())? Shown at /api/variants
const endsItself = html => /\b(CriticalMischief|ChristMass)\s*\??\.\s*next\b/.test(html);
if (looks.some(l => !l.builtin && !('ends' in l))) save(looks.map(l => l.builtin || 'ends' in l ? l : { ...l, ends: fs.existsSync(file(l.id, '.html')) && endsItself(fs.readFileSync(file(l.id, '.html'), 'utf8')) }));
// corrected files for uploaded looks, shipped with the site: fixes/<id>.html replaces that look's file once
// (on the first start after it changes), as Replace file at /admin would. A newer Replace file wins until the fix changes.
{
  const DIR = path.join(ROOT, 'fixes'), DONE = path.join(DATA, 'fixes.json');
  const done = fs.existsSync(DONE) ? JSON.parse(fs.readFileSync(DONE, 'utf8')) : {};
  let changed = false;
  for (const f of fs.existsSync(DIR) ? fs.readdirSync(DIR) : []) {
    const id = f.replace(/\.html$/, ''), l = find(id);
    if (!f.endsWith('.html') || !l || l.builtin) continue;
    const html = fs.readFileSync(path.join(DIR, f), 'utf8'), sum = crypto.createHash('sha256').update(html).digest('hex');
    if (done[id] === sum) continue;
    fs.writeFileSync(file(id, '.html.tmp'), html); fs.renameSync(file(id, '.html.tmp'), file(id, '.html'));
    save(looks.map(x => x.id === id ? { ...x, size: Buffer.byteLength(html), hosts: otherHosts(html), ends: endsItself(html) } : x));
    done[id] = sum; changed = true; console.log('applied fix for', l.title);
  }
  if (changed) fs.writeFileSync(DONE, JSON.stringify(done, null, 2));
}

/* ---------------- small http helpers ---------------- */
class Oops extends Error { constructor(status, message) { super(message); this.status = status; } }
const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' };
const send = (res, status, body, headers = {}) => { res.writeHead(status, { ...SAFE, ...headers }); res.end(body); };
const json = (res, status, data, headers) => send(res, status, JSON.stringify(data), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
// Railway's proxy sets x-real-ip; anywhere else that header can't be trusted
const ipOf = req => (ON_RAILWAY && req.headers['x-real-ip']) || req.socket.remoteAddress || '?';
async function body(req, limit) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw new Oops(415, 'Send JSON.');
  const parts = []; let n = 0;
  if (+req.headers['content-length'] > limit) throw new Oops(413, 'That file is too big.');
  for await (const p of req) { if ((n += p.length) > limit) throw new Oops(413, 'That file is too big.'); parts.push(p); }
  try { const v = JSON.parse(Buffer.concat(parts).toString('utf8')); if (v && typeof v === 'object') return v; } catch {}
  throw new Oops(400, 'That request couldn’t be read.');
}
function sameOrigin(req) {   // changes only ever come from our own pages
  const o = req.headers.origin; if (!o) return;
  let host = ''; try { host = new URL(o).host; } catch {}
  if (host !== req.headers.host) throw new Oops(403, 'That request came from another site.');
}
function limiter(max, ms) {
  const seen = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of seen) if (v.until < now) seen.delete(k); }, 60_000).unref();
  const get = k => { const v = seen.get(k); return v && v.until > Date.now() ? v : { n: 0, until: Date.now() + ms }; };
  return { full: k => get(k).n >= max, add: k => { const v = get(k); v.n++; seen.set(k, v); }, clear: k => seen.delete(k) };
}
const page = html => {   // checks an uploaded page; gives its size
  if (typeof html !== 'string' || !/<(!doctype html|html|body|script|canvas|svg)\b/i.test(html)) throw new Oops(400, 'That doesn’t look like an HTML page.');
  const size = Buffer.byteLength(html);
  if (size > MAX_HTML) throw new Oops(413, 'That file is too big.');
  return size;
};
const text = (v, max, what) => {
  const s = typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!s) throw new Oops(400, `Add ${what}.`);
  if (s.length > max) throw new Oops(400, `Keep ${what} under ${max} characters.`);
  return s;
};

/* ---------------- the site's own files, compressed once ---------------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const asset = f => {
  const raw = fs.readFileSync(path.join(ROOT, f)), squeeze = /\.(html|js|css|svg|ico)$/.test(f);   // pictures are already compressed
  return { raw, gz: squeeze ? zlib.gzipSync(raw) : null, tag: '"' + crypto.createHash('sha256').update(raw).digest('base64url').slice(0, 20) + '"', type: TYPES[path.extname(f)] };
};
const ASSETS = {
  '/': asset('public/index.html'), '/starter.html': asset('public/starter.html'),
  '/community.js': asset('public/community.js'), '/camera.js': asset('public/camera.js'), '/community.css': asset('public/community.css'),
  '/admin': asset('admin/admin.html'), '/admin/admin.js': asset('admin/admin.js'), '/admin/admin.css': asset('admin/admin.css'), '/admin/sw.js': asset('admin/sw.js'),
  '/favicon.ico': asset('public/icons/favicon.ico'), '/favicon.svg': asset('public/icons/favicon.svg'), '/apple-touch-icon.png': asset('public/icons/apple-touch-icon.png'),
  '/share.jpg': asset('public/share.jpg'),   // the picture shown when the link is shared
};
for (const f of fs.readdirSync(path.join(ROOT, 'public/thumbs'))) if (f.endsWith('.webp')) ASSETS['/thumbs/' + f] = asset('public/thumbs/' + f);
const ADMIN_CSP = "default-src 'none'; script-src 'self'; style-src 'self' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net; img-src 'self'; connect-src 'self'; frame-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
function serve(req, res, p) {
  const a = ASSETS[p], h = { 'content-type': a.type, 'cache-control': 'no-cache', etag: a.tag, vary: 'accept-encoding', 'x-frame-options': 'SAMEORIGIN' };
  if (p.startsWith('/admin')) h['content-security-policy'] = ADMIN_CSP;
  if (p === '/admin/sw.js') h['service-worker-allowed'] = '/admin';   // it looks after /admin itself, not just /admin/…
  if (req.headers['if-none-match'] === a.tag) return send(res, 304, null, h);
  const gz = a.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  send(res, 200, gz ? a.gz : a.raw, gz ? { ...h, 'content-encoding': 'gzip' } : h);
}

/* ---------------- admin sign-in: a signed cookie, good for 12 hours ---------------- */
const KEY = crypto.createHash('sha256').update('cm-session:' + PASSWORD + ':' + (env.SESSION_SECRET || '')).digest();   // changing the password signs everyone out
const sign = s => crypto.createHmac('sha256', KEY).update(s).digest('base64url');
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
const cookie = (req, value, age) => `cm_admin=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}` + (ON_RAILWAY || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');
function isAdmin(req) {
  const m = /(?:^|;\s*)cm_admin=(\d+)\.([\w-]+)/.exec(req.headers.cookie || '');
  return !!(PASSWORD && m && +m[1] > Date.now() && same(sign(m[1]), m[2]));
}
// a link to a waiting look's picture for its notification: the notification can be opened after the admin's sign-in
// has run out, so the link carries its own signature, for that picture only, for a week
const PUSH_PIC_DAYS = 7;
const pushPic = id => { const exp = Date.now() + PUSH_PIC_DAYS * 86400_000; return `/push/t/${id}.${exp}.${sign('push-pic:' + id + ':' + exp)}`; };
const tries = limiter(8, 15 * 60_000), uploads = limiter(10, 60 * 60_000);

const pageOf = (res, id) => send(res, 200, withBridge(fs.readFileSync(file(id, '.html'), 'utf8')), { 'content-type': TYPES['.html'], 'content-security-policy': LOOK_CSP, 'cache-control': 'no-store' });
const thumbOf = (res, l) => l.thumb ? send(res, 200, fs.readFileSync(file(l.id, '.jpg')), { 'content-type': 'image/jpeg', 'cache-control': 'no-cache' }) : send(res, 404, 'No picture');

/* ---------------- routes ---------------- */
async function route(req, res) {
  const { pathname } = new URL(req.url, 'http://x'), p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const GET = req.method === 'GET' || req.method === 'HEAD'; let m;

  if (GET) {
    if (Object.hasOwn(ASSETS, p)) return serve(req, res, p);
    if (p === '/health') return json(res, 200, { ok: true });
    if (p === '/api/config') return json(res, 200, { maxBytes: MAX_HTML, previewCsp: PAGE_CSP });
    // every look on the site, in order; plus the built-in ones that have been taken off, so the page can leave them out.
    // ends: an uploaded look that moves on by itself
    if (p === '/api/variants') return json(res, 200, {
      looks: looks.filter(l => l.status === 'live').sort(byOrder).map(l => ({ id: l.id, title: l.title, author: l.author, ...(l.builtin ? { builtin: l.builtin } : { ends: !!l.ends }), ...pics(l) })),
      off: looks.filter(l => l.builtin && l.status !== 'live').map(l => l.builtin),
    });
    if ((m = /^\/(v|t)\/([\w-]{12})$/.exec(p))) {
      const l = find(m[2]); if (!l || l.status !== 'live' || l.builtin) throw new Oops(404, 'That look isn’t here.');
      return m[1] === 'v' ? pageOf(res, l.id) : thumbOf(res, l);
    }
    if (p === '/api/admin/looks') {
      if (!PASSWORD) return json(res, 503, { error: 'Set ADMIN_PASSWORD in the service’s variables, then redeploy.', setup: true });
      if (!isAdmin(req)) throw new Oops(401, 'Sign in first.');
      return json(res, 200, { looks: [...looks].reverse().map(l => ({ ...l, ...pics(l) })), ephemeral: EPHEMERAL });
    }
    if ((m = /^\/push\/t\/([\w-]{12})\.(\d{13})\.([\w-]{43})$/.exec(p))) {
      const l = find(m[1]);
      if (!PASSWORD || +m[2] < Date.now() || !same(sign('push-pic:' + m[1] + ':' + m[2]), m[3]) || !l || l.builtin) throw new Oops(404, 'No picture');
      return thumbOf(res, l);
    }
    if (p === '/api/admin/push') {
      if (!isAdmin(req)) throw new Oops(401, 'Sign in first.');
      return json(res, 200, { key: VAPID_PUBLIC, count: push.subs.length });
    }
    if ((m = /^\/admin\/(look|thumb)\/([\w-]{12})$/.exec(p))) {
      if (!isAdmin(req)) throw new Oops(401, 'Sign in first.');
      const l = find(m[2]); if (!l || l.builtin) throw new Oops(404, 'That look isn’t here.');
      return m[1] === 'look' ? pageOf(res, l.id) : thumbOf(res, l);
    }
    throw new Oops(404, 'Not found');
  }

  sameOrigin(req);
  const ip = ipOf(req);
  if (req.method === 'POST' && p === '/api/variants') {
    if (uploads.full(ip)) throw new Oops(429, 'That’s a lot of uploads. Try again in an hour.');
    const waiting = looks.filter(l => l.status === 'waiting');
    if (waiting.length >= MAX_WAITING || waiting.reduce((s, l) => s + l.size, 0) > MAX_WAITING_BYTES) throw new Oops(503, 'There’s a queue of looks waiting for approval. Try again later.');
    const b = await body(req, MAX_BODY);
    const title = text(b.title, 40, 'a name for your look'), author = text(b.author, 60, 'your name');
    const size = page(b.html);
    const t = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(typeof b.thumb === 'string' ? b.thumb : ''), pic = t && Buffer.from(t[1], 'base64');
    const thumb = !!pic && pic.length < MAX_THUMB && pic[0] === 0xff && pic[1] === 0xd8 && pic[2] === 0xff;
    const id = crypto.randomBytes(9).toString('base64url');
    fs.writeFileSync(file(id, '.html'), b.html); if (thumb) fs.writeFileSync(file(id, '.jpg'), pic);
    save([...looks, { id, title, author, status: 'waiting', size, thumb, hosts: otherHosts(b.html), ends: endsItself(b.html), sent: new Date().toISOString(), decided: null }]);
    uploads.add(ip);
    notify({ title: 'New look to approve', body: `${title}, by ${author}`, url: '/admin', tag: id, ...(thumb ? { image: pushPic(id) } : {}) }).catch(() => {});
    return json(res, 201, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/admin/login') {
    if (!PASSWORD) throw new Oops(503, 'Set ADMIN_PASSWORD in the service’s variables, then redeploy.');
    if (tries.full(ip)) throw new Oops(429, 'Too many tries. Wait 15 minutes.');
    const { password } = await body(req, 10_000);
    if (typeof password !== 'string' || !same(password, PASSWORD)) { tries.add(ip); throw new Oops(401, 'That password isn’t right.'); }
    tries.clear(ip); const until = String(Date.now() + 12 * 3600_000);
    return json(res, 200, { ok: true }, { 'set-cookie': cookie(req, until + '.' + sign(until), 12 * 3600) });
  }
  // turn notifications on or off for one browser, or send it a test
  if (p === '/api/admin/push' || p === '/api/admin/push/test') {
    if (!isAdmin(req)) throw new Oops(401, 'Sign in first.');
    const b = await body(req, 10_000);
    if (p.endsWith('/test') && req.method === 'POST') {
      const sub = push.subs.find(s => s.endpoint === b.endpoint); if (!sub) throw new Oops(404, 'Notifications aren’t on in this browser.');
      const tag = 'test-' + Date.now();   // so the page can look for this one notification
      const [r] = await notify({ title: 'Notifications are on', body: 'You’ll hear here when someone sends in a new look.', url: '/admin', tag, image: '/thumbs/black.webp' }, sub.endpoint);
      return json(res, 200, { ok: r.status >= 200 && r.status < 300, tag, ...r });
    }
    if (req.method === 'POST') {
      const sub = pushSub(b, req);
      if (push.subs.length >= 20 && !push.subs.some(s => s.endpoint === sub.endpoint)) throw new Oops(400, 'Notifications are on in too many browsers. Turn some off first.');
      push.subs = [...push.subs.filter(s => s.endpoint !== sub.endpoint), sub]; savePush();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'DELETE') { push.subs = push.subs.filter(s => s.endpoint !== b.endpoint); savePush(); return json(res, 200, { ok: true }); }
  }
  if (req.method === 'POST' && p === '/api/admin/logout') return json(res, 200, { ok: true }, { 'set-cookie': cookie(req, '', 0) });
  if (req.method === 'PUT' && p === '/api/admin/order') {   // the live looks, in the order they should appear
    if (!isAdmin(req)) throw new Oops(401, 'Sign in first.');
    const { ids } = await body(req, 50_000);
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) throw new Oops(400, 'Send the looks in order.');
    const live = looks.filter(l => l.status === 'live'), rank = new Map(ids.map((id, i) => [id, i]));
    save(withOrder([...live].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || byOrder(a, b))));
    return json(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/admin/shuffle') {   // a fresh order for everything between the first and last
    if (!isAdmin(req)) throw new Oops(401, 'Sign in first.');
    save(shuffle()); return json(res, 200, { ok: true });
  }
  if ((m = /^\/api\/admin\/looks\/([\w-]{12})$/.exec(p))) {
    if (!isAdmin(req)) throw new Oops(401, 'Sign in first.');
    const l = find(m[1]);
    if (!l) throw new Oops(404, 'That look isn’t here any more.');
    if (req.method === 'DELETE') {
      if (l.builtin) throw new Oops(400, 'Looks built into the site can’t be deleted. Take it down instead.');
      save(looks.filter(l => l.id !== m[1]));
      for (const ext of ['.html', '.jpg']) fs.rmSync(file(m[1], ext), { force: true });
      return json(res, 200, { ok: true });
    }
    if (req.method === 'PATCH') {
      const b = await body(req, MAX_BODY), set = {};
      if ('html' in b) {
        if (l.builtin) throw new Oops(400, 'Looks built into the site don’t have a file to replace.');
        set.size = page(b.html); set.hosts = otherHosts(b.html); set.ends = endsItself(b.html);
      }
      if ('title' in b) set.title = text(b.title, 40, 'a name');
      if ('author' in b) set.author = l.builtin && !String(b.author ?? '').trim() ? '' : text(b.author, 60, 'a credit');   // built-in looks don't need a credit
      if ('status' in b) {
        if (!['live', 'rejected'].includes(b.status)) throw new Oops(400, 'Unknown status.');
        set.status = b.status; set.decided = new Date().toISOString();
        if (b.status === 'live' && l.status !== 'live') set.pos = lastPos(looks.filter(x => x.status === 'live')) + 1;   // goes on the end of the set
      }
      if (!find(m[1])) throw new Oops(404, 'That look isn’t here any more.');
      if ('html' in b) {   // a corrected file for the same look: written aside, then swapped in
        fs.writeFileSync(file(m[1], '.html.tmp'), b.html); fs.renameSync(file(m[1], '.html.tmp'), file(m[1], '.html'));
      }
      const next = looks.map(l => l.id === m[1] ? { ...l, ...set } : l);
      save(set.status === 'live' && l.status !== 'live' ? shuffle(next) : next);   // a look going live reshuffles the set
      return json(res, 200, { ok: true });
    }
  }
  throw new Oops(404, 'Not found');
}

const server = http.createServer((req, res) => route(req, res).catch(err => {
  if (!err.status) console.error(err);
  if (res.headersSent) return res.destroy();
  const status = err.status || 500;
  json(res, status, { error: err.status ? err.message : 'Something went wrong on our side. Try again in a minute.' }, status === 413 ? { connection: 'close' } : {});
}));
server.listen(env.PORT || 3000, () => {
  console.log(`Critical Mischief on port ${server.address().port}, uploads in ${DATA}`);
  if (!PASSWORD) console.warn('ADMIN_PASSWORD is not set: /admin is switched off and nothing can be approved.');
  if (EPHEMERAL) console.warn('No Railway volume is attached: uploads will be LOST on the next deploy. Attach one to this service.');
});
process.on('SIGTERM', () => { server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 5000).unref(); });
