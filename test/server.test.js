import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 38471, B = `http://localhost:${PORT}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-'));
let proc;
const start = async () => {
  proc = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'correct horse', RAILWAY_ENVIRONMENT: '', RAILWAY_ENVIRONMENT_ID: '' }, stdio: 'inherit' });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/health'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('server did not start');
};
const stop = () => new Promise(r => { proc.once('exit', r); proc.kill(); });
const call = (method, url, data, headers = {}) => fetch(B + url, { method, headers: { 'content-type': 'application/json', ...headers }, body: data && JSON.stringify(data) });
const look = { title: 'Pudding', author: 'Sam', html: '<!doctype html><script src="https://evil.example/x.js"></script>', thumb: '' };
test.before(start); test.after(stop);

test('an upload stays private until it is approved, and can be taken down', async () => {
  assert.equal((await call('POST', '/api/variants', look)).status, 201);
  const uploads = async () => (await (await call('GET', '/api/variants')).json()).looks.filter(l => !l.builtin);
  assert.deepEqual(await uploads(), []);
  assert.equal((await call('GET', '/api/admin/looks')).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { password: 'nope' })).status, 401);
  const login = await call('POST', '/api/admin/login', { password: 'correct horse' });
  const set = login.headers.get('set-cookie'); assert.match(set, /HttpOnly; SameSite=Strict/);
  const c = { cookie: set.split(';')[0] };
  const [l] = (await (await call('GET', '/api/admin/looks', null, c)).json()).looks.filter(l => !l.builtin);
  assert.equal(l.status, 'waiting'); assert.deepEqual(l.hosts, ['evil.example']);
  for (const u of ['/v/', '/admin/look/', '/admin/thumb/']) assert.notEqual((await call('GET', u + l.id)).status, 200);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { status: 'live' })).status, 401);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { status: 'live' }, { ...c, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { status: 'live' }, { ...c, origin: 'null' })).status, 403);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { status: 'live' }, c)).status, 200);
  await stop(); await start();   // survives a restart
  const after = (await (await call('GET', '/api/variants')).json()).looks;
  assert.ok(after.some(l => l.title === 'Pudding')); assert.equal(after.filter(l => l.builtin).length, 15);   // approved looks join the shuffled set
  assert.equal(after[0].builtin, 'black'); assert.equal(after.at(-1).builtin, 'reindeer');
  const page = await call('GET', '/v/' + l.id), csp = page.headers.get('content-security-policy');
  assert.match(csp, /sandbox allow-scripts$/); assert.doesNotMatch(csp, /allow-same-origin|evil/);
  const served = await page.text();   // the look as uploaded, with the site's helper script added straight after the doctype
  assert.ok(served.startsWith('<!doctype html><script>')); assert.ok(served.endsWith(look.html.slice('<!doctype html>'.length)));
  assert.equal(after.find(l => l.title === 'Pudding').ends, false);   // doesn't move on by itself
  // an admin can swap in a corrected file; the look keeps its name, credit and place
  const fixed = '<!doctype html><html><head></head><body><script>onclick = () => CriticalMischief.next()</script></body></html>';
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { html: fixed })).status, 401);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { html: 'hello' }, c)).status, 400);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { html: fixed }, c)).status, 200);
  assert.match(await (await call('GET', '/v/' + l.id)).text(), /^<!doctype html><html><head><script>.*CriticalMischief\.next\(\)<\/script><\/body><\/html>$/s);
  const now = (await (await call('GET', '/api/variants')).json()).looks.find(x => x.id === l.id);
  assert.equal(now.title, 'Pudding'); assert.equal(now.ends, true);
  const builtin = (await (await call('GET', '/api/admin/looks', null, c)).json()).looks.find(x => x.builtin);
  assert.equal((await call('PATCH', '/api/admin/looks/' + builtin.id, { html: fixed }, c)).status, 400);   // built-in looks have no file
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { status: 'rejected' }, c)).status, 200);
  assert.equal((await call('GET', '/v/' + l.id)).status, 404);
  assert.equal((await call('DELETE', '/api/admin/looks/' + l.id, null, c)).status, 200);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'looks')), []);
});
test('bad uploads are refused', async () => {
  const s = async d => (await call('POST', '/api/variants', { ...look, ...d })).status;
  assert.equal(await s({ title: ' ' }), 400); assert.equal(await s({ author: 'x'.repeat(61) }), 400);
  assert.equal(await s({ html: 'hello' }), 400); assert.equal(await s({ html: '<html>' + 'x'.repeat(7e6) }), 413);
});
test('forged cookies and path tricks get nowhere', async () => {
  assert.equal((await call('GET', '/api/admin/looks', null, { cookie: 'cm_admin=9999999999999.abc' })).status, 401);
  for (const u of ['/v/..%2f..%2flooks', '/looks.json', '/server.js', '/constructor']) assert.equal((await call('GET', u)).status, 404);
});
test('password guessing is limited', async () => {
  let s; for (let i = 0; i < 9; i++) s = (await call('POST', '/api/admin/login', { password: 'x' })).status;
  assert.equal(s, 429);
});

test('the built-in looks are on the server: they can be renamed, moved and taken down, but not deleted', async () => {
  await stop(); await start();   // the test above used up the sign-in tries
  const set = (await call('POST', '/api/admin/login', { password: 'correct horse' })).headers.get('set-cookie'), c = { cookie: set.split(';')[0] };
  const list = async () => (await (await call('GET', '/api/variants')).json());
  const { looks } = await list();
  // the set opens on Glass and ends on the reindeer, with the rest shuffled between
  assert.deepEqual([looks[0].builtin, looks[0].title, looks.at(-1).builtin], ['black', 'Glass', 'reindeer']);
  assert.equal((await call('GET', looks[0].thumb)).headers.get('content-type'), 'image/webp');
  const glass = looks[0], tree = looks.find(l => l.builtin === 'fir'), fur = looks.find(l => l.builtin === 'fur');
  assert.equal((await call('DELETE', '/api/admin/looks/' + glass.id, null, c)).status, 400);
  assert.equal((await call('PATCH', '/api/admin/looks/' + glass.id, { title: 'Orange glass', author: '' }, c)).status, 200);
  // moving a look puts it there, but never ahead of Glass
  assert.equal((await call('PUT', '/api/admin/order', { ids: [tree.id, glass.id] }, c)).status, 200);
  assert.equal((await call('PATCH', '/api/admin/looks/' + fur.id, { status: 'rejected' }, c)).status, 200);
  await stop(); await start();   // survives a restart, and isn't added a second time
  let now = await list();
  assert.deepEqual(now.looks.slice(0, 2).map(l => l.title), ['Orange glass', 'Fir tree']);
  assert.equal(now.looks.at(-1).builtin, 'reindeer');
  assert.deepEqual(now.off, ['fur']); assert.equal(now.looks.filter(l => l.builtin).length, 14);
  // a look going live reshuffles the set; Shuffle does too; Glass and the reindeer stay first and last
  assert.equal((await call('PATCH', '/api/admin/looks/' + fur.id, { status: 'live' }, c)).status, 200);
  now = await list(); assert.deepEqual(now.off, []); assert.ok(now.looks.some(l => l.builtin === 'fur'));
  const orders = new Set();
  for (let i = 0; i < 6; i++) {
    assert.equal((await call('POST', '/api/admin/shuffle', null, c)).status, 200);
    now = await list(); assert.equal(now.looks[0].builtin, 'black'); assert.equal(now.looks.at(-1).builtin, 'reindeer');
    orders.add(now.looks.map(l => l.id).join());
  }
  assert.ok(orders.size > 1);
  assert.equal((await call('POST', '/api/admin/shuffle')).status, 401);
});
test('built-in looks under an old default name get the new one', async () => {
  await stop();
  const file = path.join(dir, 'looks.json'), all = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify(all.map(l => l.builtin === 'santa' ? { ...l, title: 'Santa' } : l.builtin === 'ice' ? { ...l, title: 'Skates' } : l)));
  await start();
  const { looks } = await (await call('GET', '/api/variants')).json(), t = k => looks.find(l => l.builtin === k).title;
  assert.equal(t('santa'), 'Big red suit'); assert.equal(t('ice'), 'Skates');
});
test('the favicon is served', async () => {
  for (const [u, t] of [['/favicon.ico', 'image/x-icon'], ['/favicon.svg', 'image/svg+xml'], ['/apple-touch-icon.png', 'image/png']]) {
    const r = await call('GET', u); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), t);
  }
});

test('built-in looks saved without a credit get their default credit once; one cleared later stays cleared', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-')), port = PORT + 1, url = `http://localhost:${port}`;
  const rec = (builtin, author, extra = {}) => ({ id: builtin.padEnd(12, 'x'), builtin, title: builtin, author, status: 'live', size: 0, thumb: true, hosts: [], sent: '2026-01-01', decided: '2026-01-01', pos: 0, ...extra });
  fs.writeFileSync(path.join(d, 'looks.json'), JSON.stringify([rec('present', ''), rec('menorah', 'Someone Else'), rec('fur', '', { credited: true })]));
  const run = async () => {
    const p = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: port, DATA_DIR: d, ADMIN_PASSWORD: 'x', RAILWAY_ENVIRONMENT: '', RAILWAY_ENVIRONMENT_ID: '' }, stdio: 'inherit' });
    for (let i = 0; i < 50; i++) { try { await fetch(url + '/health'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
    const { looks } = await (await fetch(url + '/api/variants')).json();
    await new Promise(r => { p.once('exit', r); p.kill(); });
    return Object.fromEntries(looks.map(l => [l.builtin, l.author]));
  };
  const a = await run();
  assert.equal(a.present, 'James Monaghan'); assert.equal(a.menorah, 'Someone Else'); assert.equal(a.fur, '');
  assert.equal(a.tinsel, 'James Monaghan');   // added fresh, with its credit
});

test('a new upload sends an encrypted, signed notification to each browser that turned them on', async () => {
  const crypto = await import('node:crypto'), http = await import('node:http');
  // a stand-in push service, and a stand-in browser's keys
  const got = [], svc = http.createServer((req, res) => { const b = []; req.on('data', c => b.push(c)); req.on('end', () => { got.push({ path: req.url, h: req.headers, body: Buffer.concat(b) }); res.writeHead(req.url === '/gone' ? 410 : 201).end(); }); });
  await new Promise(r => svc.listen(0, r));
  const svcUrl = `http://localhost:${svc.address().port}`;
  const ua = crypto.createECDH('prime256v1'), uaPub = ua.generateKeys(), auth = crypto.randomBytes(16);
  const sub = endpoint => ({ subscription: { endpoint: svcUrl + endpoint, keys: { p256dh: uaPub.toString('base64url'), auth: auth.toString('base64url') } } });
  const c = { cookie: (await call('POST', '/api/admin/login', { password: 'correct horse' })).headers.get('set-cookie').split(';')[0] };
  assert.equal((await call('POST', '/api/admin/push', sub('/me'))).status, 401);
  assert.equal((await call('POST', '/api/admin/push', { subscription: { endpoint: 'https://x.example/', keys: { p256dh: 'short', auth: 'x' } } }, c)).status, 400);
  assert.equal((await call('POST', '/api/admin/push', sub('/me'), c)).status, 200);
  assert.equal((await call('POST', '/api/admin/push', sub('/gone'), c)).status, 200);
  const { key, count } = await (await call('GET', '/api/admin/push', null, c)).json();
  assert.equal(count, 2);

  const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
  assert.equal((await call('POST', '/api/variants', { ...look, title: 'Mince pie', author: 'Robin', thumb: jpeg })).status, 201);
  for (let i = 0; i < 50 && got.length < 2; i++) await new Promise(r => setTimeout(r, 50));
  const m = got.find(g => g.path === '/me');
  assert.equal(m.h['content-encoding'], 'aes128gcm'); assert.equal(m.h.ttl, '86400');
  // the signature checks out against the server's public key
  const [, jwt, k] = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(m.h.authorization);
  assert.equal(k, key);
  const [h64, c64, s64] = jwt.split('.'), raw = Buffer.from(key, 'base64url');
  const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(h64 + '.' + c64), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s64, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(c64, 'base64url')).aud, svcUrl);
  // and the browser can read it (RFC 8291)
  const b = m.body, salt = b.subarray(0, 16), idlen = b[20], as = b.subarray(21, 21 + idlen), ct = b.subarray(21 + idlen);
  const hmac = (key, d) => crypto.createHmac('sha256', key).update(d).digest();
  const ikm = hmac(hmac(auth, ua.computeSecret(as)), Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, as, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const d = crypto.createDecipheriv('aes-128-gcm', hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
  d.setAuthTag(ct.subarray(-16));
  const plain = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
  assert.equal(plain.at(-1), 2);
  const msg = JSON.parse(plain.subarray(0, -1));
  assert.equal(msg.body, 'Mince pie, by Robin');
  // the look's picture comes with it, on a signed link that works without signing in; a changed link doesn't
  const pic = await fetch(B + msg.image);
  assert.equal(pic.status, 200); assert.equal(pic.headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(B + msg.image.replace(/\.(\d)/, (_, d) => '.' + ((+d + 1) % 10)))).status, 404);   // a later expiry
  assert.equal((await fetch(B + msg.image.replace(/.$/, c => c === 'A' ? 'B' : 'A'))).status, 404);
  // a browser the push service says is gone is dropped
  for (let i = 0; i < 50; i++) { if ((await (await call('GET', '/api/admin/push', null, c)).json()).count === 1) break; await new Promise(r => setTimeout(r, 50)); }
  assert.equal((await (await call('GET', '/api/admin/push', null, c)).json()).count, 1);
  assert.equal((await call('GET', '/admin/sw.js')).headers.get('service-worker-allowed'), '/admin');
  assert.equal((await call('DELETE', '/api/admin/push', { endpoint: svcUrl + '/me' }, c)).status, 200);
  assert.equal((await (await call('GET', '/api/admin/push', null, c)).json()).count, 0);
  svc.close();
});

test('a shared link gets a picture and a description', async () => {
  const r = await call('GET', '/share.jpg'); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg');
  const html = await (await call('GET', '/')).text();
  assert.match(html, /<meta property="og:image" content="https:\/\/[^"]+\/share\.jpg">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  const d = /<meta property="og:description" content="([^"]+)">/.exec(html)[1];
  assert.doesNotMatch(d, /christmas|festive|seasonal/i);
});

test('uploaded looks get the screensaver hook with the bridge', async () => {
  const c = { cookie: (await call('POST', '/api/admin/login', { password: 'correct horse' })).headers.get('set-cookie').split(';')[0] };
  const up = (await (await call('GET', '/api/admin/looks', null, c)).json()).looks.find(l => !l.builtin);
  const html = await (await call('GET', '/admin/look/' + up.id, null, c)).text();
  assert.match(html, /CriticalMischief\.play/); assert.match(html, /cm: 'ss'|d\.cm !== 'ss'/);
});
