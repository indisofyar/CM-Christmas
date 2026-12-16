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
  assert.deepEqual(await (await call('GET', '/api/variants')).json(), []);
  assert.equal((await call('GET', '/api/admin/looks')).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { password: 'nope' })).status, 401);
  const login = await call('POST', '/api/admin/login', { password: 'correct horse' });
  const set = login.headers.get('set-cookie'); assert.match(set, /HttpOnly; SameSite=Strict/);
  const c = { cookie: set.split(';')[0] };
  const [l] = (await (await call('GET', '/api/admin/looks', null, c)).json()).looks;
  assert.equal(l.status, 'waiting'); assert.deepEqual(l.hosts, ['evil.example']);
  for (const u of ['/v/', '/admin/look/', '/admin/thumb/']) assert.notEqual((await call('GET', u + l.id)).status, 200);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { status: 'live' })).status, 401);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { status: 'live' }, { ...c, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { status: 'live' }, { ...c, origin: 'null' })).status, 403);
  assert.equal((await call('PATCH', '/api/admin/looks/' + l.id, { status: 'live' }, c)).status, 200);
  await stop(); await start();   // survives a restart
  assert.equal((await (await call('GET', '/api/variants')).json())[0].title, 'Pudding');
  const page = await call('GET', '/v/' + l.id), csp = page.headers.get('content-security-policy');
  assert.match(csp, /sandbox allow-scripts$/); assert.doesNotMatch(csp, /allow-same-origin|evil/);
  assert.equal(await page.text(), look.html);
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
