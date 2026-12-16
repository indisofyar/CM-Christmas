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
  assert.equal(after.at(-1).title, 'Pudding'); assert.equal(after.filter(l => l.builtin).length, 15);   // approved looks go on the end
  const page = await call('GET', '/v/' + l.id), csp = page.headers.get('content-security-policy');
  assert.match(csp, /sandbox allow-scripts$/); assert.doesNotMatch(csp, /allow-same-origin|evil/);
  const served = await page.text();   // the look as uploaded, with the site's helper script added straight after the doctype
  assert.ok(served.startsWith('<!doctype html><script>')); assert.ok(served.endsWith(look.html.slice('<!doctype html>'.length)));
  assert.equal(after.at(-1).ends, false);   // doesn't move on by itself: gets a Next look button
  // an admin can swap in a corrected file; the look keeps its name, credit and place
  const fixed = '<!doctype html><html><head></head><body><script>onclick = () => CriticalMischief.next()</script></body></html>';
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { html: fixed })).status, 401);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { html: 'hello' }, c)).status, 400);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { html: fixed }, c)).status, 200);
  assert.match(await (await call('GET', '/v/' + l.id)).text(), /^<!doctype html><html><head><script>.*CriticalMischief\.next\(\)<\/script><\/body><\/html>$/s);
  const now = (await (await call('GET', '/api/variants')).json()).looks.at(-1);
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
  assert.deepEqual(looks.slice(0, 3).map(l => [l.builtin, l.title]), [['black', 'Glass'], ['fur', 'Snowball'], ['fir', 'Fir tree']]);
  assert.equal((await call('GET', looks[0].thumb)).headers.get('content-type'), 'image/webp');
  const glass = looks[0], tree = looks[2];
  assert.equal((await call('DELETE', '/api/admin/looks/' + glass.id, null, c)).status, 400);
  assert.equal((await call('PATCH', '/api/admin/looks/' + glass.id, { title: 'Orange glass', author: '' }, c)).status, 200);
  assert.equal((await call('PUT', '/api/admin/order', { ids: [tree.id, glass.id] }, c)).status, 200);
  assert.equal((await call('PATCH', '/api/admin/looks/' + looks[1].id, { status: 'rejected' }, c)).status, 200);
  await stop(); await start();   // survives a restart, and isn't added a second time
  let now = await list();
  assert.deepEqual(now.looks.slice(0, 2).map(l => l.title), ['Fir tree', 'Orange glass']);
  assert.deepEqual(now.off, ['fur']); assert.equal(now.looks.filter(l => l.builtin).length, 14);
  assert.equal((await call('PATCH', '/api/admin/looks/' + looks[1].id, { status: 'live' }, c)).status, 200);
  now = await list(); assert.equal(now.looks.at(-1).builtin, 'fur'); assert.deepEqual(now.off, []);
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
