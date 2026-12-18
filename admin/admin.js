import { relayCameras } from '/camera.js';
const $ = id => document.getElementById(id);
relayCameras(el => $('stage').contains(el));   // the look being previewed may use the camera
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const TABS = [['live', 'On the site', 'No looks are on the site.'], ['waiting', 'Waiting', 'Nothing is waiting for approval.'], ['rejected', 'Off the site', 'Nothing has been taken down or rejected.']];
let looks = [], tab = null, open = null;

async function api(method, url, data) {
  let r; try { r = await fetch(url, { method, headers: data ? { 'content-type': 'application/json' } : {}, body: data && JSON.stringify(data) }); }
  catch { throw new Error('Can’t reach the site. Check your connection and try again.'); }
  const out = await r.json().catch(() => ({}));
  if (r.status === 401 && !url.endsWith('/login')) { if ($('view').open) $('view').close(); $('app').hidden = true; $('login').hidden = false; $('password').focus(); }
  if (!r.ok) throw Object.assign(new Error(out.error || 'Something went wrong. Try again.'), { status: r.status });
  return out;
}
async function load() {
  try {
    const out = await api('GET', '/api/admin/looks');
    if ($('app').hidden) pushState().catch(() => {});
    looks = out.looks; tab ??= looks.some(l => l.status === 'waiting') ? 'waiting' : 'live'; $('warn').hidden = !out.ephemeral; $('login').hidden = true; $('app').hidden = false; $('err').textContent = ''; draw();
  } catch (err) {
    if (err.status === 401) return;
    if ($('app').hidden) { $('login').hidden = false; $('loginErr').textContent = err.message; } else $('err').textContent = err.message;
  }
}
const day = iso => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function draw() {
  $('tabs').replaceChildren(...TABS.map(([id, name]) => {
    const b = el('button', { type: 'button', textContent: `${name} (${looks.filter(l => l.status === id).length})`, onclick: () => { tab = id; draw(); } });
    b.setAttribute('aria-pressed', tab === id); return b;
  }));
  // the looks on the site are shown in the order visitors see them, and can be moved
  const list = looks.filter(l => l.status === tab);
  if (tab === 'live') list.sort((a, b) => (a.pos ?? Infinity) - (b.pos ?? Infinity));
  const pic = l => l.builtin ? l.thumb : l.thumb ? '/admin/thumb/' + l.id : '';
  const about = l => l.builtin ? 'Built into the site' + (l.author ? `, by ${l.author}` : '') : `By ${l.author}, ${day(l.sent)}`;
  // Glass opens the set and Reindeer ends it: they stay put, and nothing moves past them
  const fixed = l => l && (l.builtin === 'black' || l.builtin === 'reindeer');
  const mover = (i, d, label) => el('button', { type: 'button', className: 'move', textContent: d < 0 ? '←' : '→', title: label, ariaLabel: label, disabled: !list[i + d] || fixed(list[i]) || fixed(list[i + d]), onclick: () => move(list, i, d) });
  $('order').hidden = tab !== 'live';
  $('list').replaceChildren(...(list.length ? list.map((l, i) => el('li', {}, el('button', { type: 'button', className: 'card', onclick: () => show(l) },
    el('span', { className: 'pic' }, pic(l) ? el('img', { src: pic(l), alt: '', loading: 'lazy' }) : 'No picture'),
    el('b', { textContent: l.title }), el('small', { textContent: about(l) })),
    ...(tab === 'live' ? [el('span', { className: 'moves' }, el('small', { textContent: `${i + 1} of ${list.length}` }), mover(i, -1, 'Move earlier'), mover(i, 1, 'Move later'))] : [])))
    : [el('li', { className: 'empty', textContent: TABS.find(t => t[0] === tab)[2] })]));
}
$('shuffle').onclick = async () => {
  $('shuffle').disabled = true;
  try { await api('POST', '/api/admin/shuffle'); await load(); } catch (err) { $('err').textContent = err.message; } finally { $('shuffle').disabled = false; }
};
async function move(list, i, d) {
  const ids = list.map(l => l.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
  try { await api('PUT', '/api/admin/order', { ids }); await load(); } catch (err) { $('err').textContent = err.message; }
}
function show(l) {
  open = l;
  const f = el('iframe', { title: 'Preview of ' + l.title });
  // a built-in look is the site itself, opened on that look; an upload stays sandboxed
  if (l.builtin) f.src = '/?look=' + encodeURIComponent(l.builtin); else { f.setAttribute('sandbox', 'allow-scripts'); f.src = '/admin/look/' + l.id; }
  $('stage').replaceChildren(f);
  $('title').value = l.title; $('author').value = l.author; $('author').required = !l.builtin; $('viewErr').textContent = '';
  $('meta').textContent = l.builtin ? 'Built into the site’s code. It can be renamed, moved or taken down, but not deleted.'
    : `Sent ${day(l.sent)}, ${l.size > 1048576 ? (l.size / 1048576).toFixed(1) + ' MB' : Math.ceil(l.size / 1024) + ' KB'}.` +
      (l.hosts.length ? ` Mentions other websites (${l.hosts.join(', ')}). Anything it tries to load from them is blocked.` : '');
  $('approve').textContent = l.status === 'live' ? 'Save changes' : l.builtin ? 'Put back on the site' : 'Approve';
  $('reject').textContent = l.status === 'live' ? 'Take down' : 'Reject'; $('reject').hidden = l.status === 'rejected';
  $('remove').hidden = $('replace').hidden = !!l.builtin;
  $('view').showModal();
}
$('view').addEventListener('close', () => { $('stage').replaceChildren(); open = null; });
$('close').onclick = () => $('view').close();
async function act(work) {
  const bs = $('edit').querySelectorAll('button'); bs.forEach(b => (b.disabled = true));
  try { await work(); $('view').close(); await load(); } catch (err) { $('viewErr').textContent = err.message; } finally { bs.forEach(b => (b.disabled = false)); }
}
const url = () => '/api/admin/looks/' + open.id;
$('edit').onsubmit = e => { e.preventDefault(); act(() => api('PATCH', url(), { title: $('title').value, author: $('author').value, ...(open.status === 'live' ? {} : { status: 'live' }) })); };
$('reject').onclick = () => act(() => api('PATCH', url(), { status: 'rejected' }));
// swap in a corrected .html file for this look; its name, credit, picture and place in the set stay the same
$('replace').onclick = () => $('file').click();
$('file').onchange = async () => {
  const f = $('file').files[0]; $('file').value = ''; if (!f) return;
  if (!/\.html?$/i.test(f.name)) { $('viewErr').textContent = 'That isn’t an HTML file.'; return; }
  if (!confirm(`Replace the file for “${open.title}” with ${f.name}?` + (open.status === 'live' ? ' It changes on the site straight away.' : ''))) return;
  const html = await f.text();
  act(async () => { await api('PATCH', url(), { html }); });
};
$('remove').onclick = () => { if (confirm(`Delete “${open.title}” for good? This can’t be undone.`)) act(() => api('DELETE', url())); };
// a Chrome notification when someone sends in a new look, even with this page closed (one browser at a time;
// turn it on in each browser you want them in)
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let worker = null;
async function pushState() {
  if (!canPush) return null;
  worker ??= await navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin' });
  const sub = Notification.permission === 'granted' ? await worker.pushManager.getSubscription() : null;
  if (sub) await api('POST', '/api/admin/push', { subscription: sub.toJSON() }).catch(() => {});   // the server keeps it, even if it was reset
  $('notify').hidden = false; $('notify').textContent = sub ? 'Notifications on' : 'Turn on notifications';
  $('notify').setAttribute('aria-pressed', !!sub); $('testPush').hidden = !sub;
  return sub;
}
$('notify').onclick = async () => {
  $('err').textContent = '';
  try {
    const sub = await pushState();
    if (sub) {
      if (!confirm('Stop notifications about new looks in this browser?')) return;
      await api('DELETE', '/api/admin/push', { endpoint: sub.endpoint }); await sub.unsubscribe();
    } else {
      if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser’s site settings (the icon left of the address), then try again.');
      const { key } = await api('GET', '/api/admin/push');
      const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
      const s = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }).catch(() => {
        throw new Error('This browser couldn’t turn notifications on. Incognito and private windows can’t get them: try a normal window.');
      });
      await api('POST', '/api/admin/push', { subscription: s.toJSON() });
    }
  } catch (err) { $('err').textContent = err.message; }
  pushState().catch(() => {});
};
// says where it got to: the server, the push service (Chrome's is at Google), or this browser
$('testPush').onclick = async () => {
  const b = $('testPush'); $('err').textContent = ''; $('note').textContent = ''; b.disabled = true; b.textContent = 'Sending…';
  try {
    const sub = await pushState(); if (!sub) return;
    await worker.update().catch(() => {});   // the newest notification script
    const r = await api('POST', '/api/admin/push/test', { endpoint: sub.endpoint });
    if (!r.ok) { $('err').textContent = `The push service (${r.host}) turned it down: ${r.status || 'no answer'} ${r.said}`.trim(); return; }
    // the browser keeps a list of the notifications it has shown: look for this one there for up to 20 seconds
    let shown = false;
    for (let i = 0; i < 40 && !shown; i++) {
      await new Promise(res => setTimeout(res, 500));
      shown = (await worker.getNotifications({ tag: r.tag }).catch(() => [])).length > 0;
    }
    $('note').textContent = shown
      ? 'Sent, and Chrome showed it. If you didn’t see it, your computer is hiding Chrome’s notifications: allow them for Google Chrome in its notification settings (on a Mac, System Settings › Notifications › Google Chrome, set to Banners or Alerts), and check Do Not Disturb or Focus is off.'
      : `The push service (${r.host}) took it, but it didn’t reach this browser within 20 seconds. In Brave and some other Chrome-based browsers, Google’s push messaging is off by default. In Chrome, open chrome://gcm-internals, press Start Recording and send a test again: its Receive Message Log says whether it arrived.`;
  } catch (err) { $('err').textContent = err.message; }
  finally { b.disabled = false; b.textContent = 'Send a test'; }
};
if (canPush) navigator.serviceWorker.addEventListener('message', e => {
  if (e.data?.cm === 'reload') load();   // a notification was clicked
  if (e.data?.cm === 'pushed') window.__cmPushSeen = true;   // one arrived (for Send a test)
});
$('login').onsubmit = async e => {
  e.preventDefault(); $('loginErr').textContent = '';
  try { await api('POST', '/api/admin/login', { password: $('password').value }); $('password').value = ''; await load(); }
  catch (err) { $('loginErr').textContent = err.message; }
};
$('logout').onclick = async () => { try { await api('POST', '/api/admin/logout'); location.reload(); } catch (err) { $('err').textContent = err.message; } };
load();
