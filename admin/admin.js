const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const TABS = [['waiting', 'Waiting', 'Nothing is waiting for approval.'], ['live', 'Live', 'No uploaded looks are live yet.'], ['rejected', 'Rejected', 'Nothing has been rejected.']];
let looks = [], tab = 'waiting', open = null;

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
    looks = out.looks; $('warn').hidden = !out.ephemeral; $('login').hidden = true; $('app').hidden = false; $('err').textContent = ''; draw();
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
  const list = looks.filter(l => l.status === tab);
  $('list').replaceChildren(...(list.length ? list.map(l => el('li', {}, el('button', { type: 'button', onclick: () => show(l) },
    el('span', { className: 'pic' }, l.thumb ? el('img', { src: '/admin/thumb/' + l.id, alt: '', loading: 'lazy' }) : 'No picture'),
    el('b', { textContent: l.title }), el('small', { textContent: `By ${l.author}, ${day(l.sent)}` }))))
    : [el('li', { className: 'empty', textContent: TABS.find(t => t[0] === tab)[2] })]));
}
function show(l) {
  open = l;
  const f = el('iframe', { title: 'Preview of ' + l.title }); f.setAttribute('sandbox', 'allow-scripts'); f.src = '/admin/look/' + l.id;
  $('stage').replaceChildren(f);
  $('title').value = l.title; $('author').value = l.author; $('viewErr').textContent = '';
  $('meta').textContent = `Sent ${day(l.sent)}, ${l.size > 1048576 ? (l.size / 1048576).toFixed(1) + ' MB' : Math.ceil(l.size / 1024) + ' KB'}.` +
    (l.hosts.length ? ` Mentions other websites (${l.hosts.join(', ')}). Anything it tries to load from them is blocked.` : '');
  $('approve').textContent = l.status === 'live' ? 'Save changes' : 'Approve';
  $('reject').textContent = l.status === 'live' ? 'Take down' : 'Reject'; $('reject').hidden = l.status === 'rejected';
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
$('remove').onclick = () => { if (confirm(`Delete “${open.title}” for good? This can’t be undone.`)) act(() => api('DELETE', url())); };
$('login').onsubmit = async e => {
  e.preventDefault(); $('loginErr').textContent = '';
  try { await api('POST', '/api/admin/login', { password: $('password').value }); $('password').value = ''; await load(); }
  catch (err) { $('loginErr').textContent = err.message; }
};
$('logout').onclick = async () => { try { await api('POST', '/api/admin/logout'); location.reload(); } catch (err) { $('err').textContent = err.message; } };
load();
