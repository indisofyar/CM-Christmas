// Uploaded looks (shown in a sandboxed frame) and the Make your own / upload panel.
import { cameraShim, relayCameras } from '/camera.js';
const CM = window.CriticalMischief;
const $ = id => document.getElementById(id);
const config = fetch('/api/config').then(r => r.json());

/* ---------------- approved looks join the set ---------------- */
// An uploaded look is shown in a sandboxed frame, so clicks on its logo don't reach the site. Looks move on by
// themselves by calling CriticalMischief.next() (the server adds it to each page); any look can also be left with the
// menu or the arrow keys. (There's no Next look button: it sat over the looks' own pictures.)
let frame = null;
// the look on screen, or the upload preview, may use the camera; never in the screensaver, with nobody there to ask
relayCameras(el => (el === frame && !document.body.classList.contains('ss')) || el === preview);
function showFrame(v) {
  // from one upload straight to another: the old one stays up until the new one has loaded, so nothing shows between
  const old = frame;
  const f = frame = document.createElement('iframe');
  f.id = 'lookFrame'; f.title = v.title;
  f.setAttribute('sandbox', 'allow-scripts');   // no same-origin: it can't touch this page, its cookies or the admin
  f.src = '/v/' + v.id;
  f.ready = new Promise(r => f.addEventListener('load', r, { once: true }));
  if (old) { old.style.zIndex = 9; f.ready.then(() => setTimeout(() => old.remove(), 700)); }
  f.addEventListener('load', () => { if (frame !== f) return; setTimeout(() => { if (frame !== f) return;   // a moment for its first picture
      f.classList.add('in'); setTimeout(() => { if (frame === f) CM.covered = true; }, 400); }, 250);
    if (!document.activeElement || document.activeElement === document.body) f.focus({ preventScroll: true });   // its own keys work straight away
  });
  document.body.append(f);
  document.body.classList.add('community');
}
// the site leaves a look before it enters the next: if the next is an upload too, showFrame takes over the old one
function leave() { const f = frame; queueMicrotask(() => { if (frame === f) hideFrame(); }); }
function hideFrame() {
  if (!frame) return;
  const f = frame; frame = null;
  CM.covered = false; document.body.classList.remove('community');
  f.classList.remove('in'); setTimeout(() => f.remove(), 380);
}
// what the look's page tells us: its colouring, the arrow keys it doesn't use, and when it's done
addEventListener('message', e => {
  const d = e.data;
  if (!frame || e.source !== frame.contentWindow || !d || d.cm !== 'look') return;
  if (d.ink === '#111' || d.ink === '#fff') document.body.style.setProperty('--ink', d.ink);
  if (d.play !== undefined && frame.answer) frame.answer(!!d.play);
  if (d.cursor) { const r = frame.getBoundingClientRect(); CM.ssCursor?.({ ...d.cursor, x: r.left + d.cursor.x, y: r.top + d.cursor.y }); }
  if (d.next && (!document.body.classList.contains('ss') || frame.playing)) CM.next();   // in the screensaver, only when it's playing itself
  if (d.key === 'ArrowLeft' || d.key === 'ArrowRight') dispatchEvent(new KeyboardEvent('keydown', { key: d.key }));
});
// the screensaver asks the look on screen to play itself: true if it does (it moves the pretend cursor, and moves on
// when it's done), false if it has no routine of its own
CM.ssPlay = async (x, y) => {
  const f = frame; if (!f) return false;
  if (!await Promise.race([f.ready.then(() => true), new Promise(r => setTimeout(r, 8000, false))]) || frame !== f) return false;
  await new Promise(r => setTimeout(r, 300));   // its own code has started
  const r = f.getBoundingClientRect();
  const ok = await new Promise(res => { f.answer = res; f.contentWindow.postMessage({ cm: 'ss', play: true, x: x - r.left, y: y - r.top }, '*'); setTimeout(res, 1500, false); });
  f.answer = null; f.playing = ok && frame === f;
  return f.playing;
};
CM.ssStop = () => { if (frame) { frame.playing = false; frame.contentWindow?.postMessage({ cm: 'ss', stop: true }, '*'); } };
CM.catalog.then(({ looks }) => {
  for (const v of looks) if (!v.builtin) CM.register({
    name: 'community-' + v.id, title: v.title, credit: 'By ' + v.author, thumb: v.thumb,
    overlay: true,   // it covers the scene: the site's own logo underneath stays as the last look left it
    enter: () => showFrame(v), exit: leave,
  });
}).catch(err => console.error('Could not load the uploaded looks', err));

/* ---------------- Make your own ---------------- */
const panel = $('myoPanel'), views = ['myoSteps', 'myoForm', 'myoDone'];
const view = id => { views.forEach(v => { $(v).hidden = v !== id; }); panel.scrollTop = 0; };
const say = (el, text) => { el.textContent = text || ''; el.hidden = !text; };
let html = '', preview = null;
const wasCovered = () => document.body.classList.contains('community');

function closePreview() { if (preview) { preview.remove(); preview = null; CM.covered = wasCovered(); } html = ''; $('myoFile').value = ''; }
function toggle(show) {
  if (!show) closePreview();
  view('myoSteps'); say($('myoPickErr'), ''); panel.hidden = !show;
}
$('myoBtn').addEventListener('click', e => { e.stopPropagation(); toggle(panel.hidden); });
$('myoClose').addEventListener('click', () => toggle(false));
$('myoAgain').addEventListener('click', () => toggle(false));
$('myoBack').addEventListener('click', () => { closePreview(); view('myoSteps'); });
// the scene listens for clicks, moves, swipes and the space bar everywhere: keep the panel's own to itself
for (const ev of ['click', 'pointerdown', 'pointermove', 'touchmove', 'wheel', 'keydown'])
  panel.addEventListener(ev, e => { if (ev === 'keydown' && e.key === 'Escape') toggle(false); e.stopPropagation(); });

const starter = fetch('/starter.html').then(r => r.text());
$('myoCopy').addEventListener('click', async () => {
  const b = $('myoCopy'), code = await starter;
  try { await navigator.clipboard.writeText(code); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy code'), 1800); }
  catch { const ta = $('myoCode'); ta.value = code; ta.hidden = false; ta.focus(); ta.select(); b.textContent = 'Select all, then copy'; }
});

/* ---------------- upload ---------------- */
$('myoPick').addEventListener('click', () => $('myoFile').click());
$('myoFile').addEventListener('change', () => { const f = $('myoFile').files[0]; if (f) take(f); });
panel.addEventListener('dragover', e => e.preventDefault());
panel.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && $('myoDone').hidden) take(f); });

// runs inside the preview, before the look's own code: lets us photograph its canvas, and reports anything blocked
function previewAgent() {
  window.CriticalMischief = window.ChristMass = { next() {} };   // the site gives looks this; in the preview it does nothing
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, opts) {
    return get.call(this, type, /webgl/.test(type) ? { ...opts, preserveDrawingBuffer: true } : opts);
  };
  const tell = m => parent.postMessage({ cm: true, ...m }, '*');
  addEventListener('securitypolicyviolation', e => tell({ blocked: e.blockedURI }));
  addEventListener('message', e => {
    if (e.data !== 'cm-snap') return;
    try {
      const src = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      const c = document.createElement('canvas'); c.width = 640; c.height = 400;
      const k = Math.max(640 / src.width, 400 / src.height), x = get.call(c, '2d');
      x.fillStyle = getComputedStyle(document.body).backgroundColor; x.fillRect(0, 0, 640, 400);
      x.drawImage(src, (640 - src.width * k) / 2, (400 - src.height * k) / 2, src.width * k, src.height * k);
      tell({ thumb: c.toDataURL('image/jpeg', 0.82) });
    } catch { tell({ thumb: '' }); }
  });
}
function withAgent(source, csp) {
  const add = `<meta http-equiv="Content-Security-Policy" content="${csp}"><script>(${previewAgent})();(${cameraShim})()<\/script>`;
  const at = source.match(/<head(\s[^>]*)?>/i) || source.match(/<!doctype[^>]*>/i);
  return at ? source.slice(0, at.index + at[0].length) + add + source.slice(at.index + at[0].length) : add + source;
}
async function take(file) {
  const bad = text => { closePreview(); view('myoSteps'); say($('myoPickErr'), text); };
  let cfg; try { cfg = await config; } catch { return bad('Can’t reach the site. Check your connection and reload the page.'); }
  if (!/\.html?$/i.test(file.name)) return bad('That isn’t an HTML file. In Claude, download your look as a file ending in .html.');
  if (file.size > cfg.maxBytes) return bad(`That file is too big: the limit is ${Math.round(cfg.maxBytes / 1048576)} MB. Ask Claude to make its images smaller.`);
  const text = await file.text();
  closePreview(); html = text;
  say($('myoWarn'), ''); say($('myoErr'), ''); view('myoForm');
  const box = $('myoPreview');
  preview = document.createElement('iframe'); preview.title = 'Preview of your look';
  preview.setAttribute('sandbox', 'allow-scripts');
  preview.srcdoc = withAgent(html, cfg.previewCsp);
  box.append(preview); preview.style.transform = `scale(${box.clientWidth / 1280})`;
  CM.covered = true;   // one 3D scene at a time
  $('myoTitle').focus({ preventScroll: true });
}
let gotThumb = null;
addEventListener('message', e => {
  if (!preview || e.source !== preview.contentWindow || !e.data || !e.data.cm) return;
  if (typeof e.data.thumb === 'string' && gotThumb) gotThumb(e.data.thumb);
  if (typeof e.data.blocked === 'string') {
    let host = ''; try { host = new URL(e.data.blocked).host; } catch {}
    say($('myoWarn'), `Your look loads something ${host ? 'from ' + host : 'the site doesn’t allow'}, which is blocked here. If the preview looks wrong, ask Claude to put everything inside the one file.`);
  }
});
const snap = () => new Promise(res => {
  const t = setTimeout(() => done(''), 2500), done = v => { clearTimeout(t); gotThumb = null; res(v); };
  gotThumb = done; preview.contentWindow.postMessage('cm-snap', '*');
});
$('myoForm').addEventListener('submit', async e => {
  e.preventDefault();
  const b = $('myoSubmit'); if (b.disabled) return;
  b.disabled = true; b.textContent = 'Uploading…'; say($('myoErr'), '');
  try {
    const thumb = await snap();
    const r = await fetch('/api/variants', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: $('myoTitle').value, author: $('myoAuthor').value, html, thumb }) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || 'The upload didn’t go through. Try again in a minute.');
    closePreview(); $('myoTitle').value = ''; view('myoDone'); $('myoDone').querySelector('h2').focus();
  } catch (err) {
    say($('myoErr'), err instanceof TypeError ? 'The upload didn’t go through. Check your connection and try again.' : err.message);
  } finally { b.disabled = false; b.textContent = 'Submit for approval'; }
});
