// Exercise a disposable hosted installation. Never point this at real data.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [address, phase] = process.argv.slice(2);
const base = new URL(address);
assert.equal(base.protocol, 'http:');
assert.equal(base.hostname, '127.0.0.1');
assert.equal(base.pathname, '/');
assert.ok(phase === 'setup' || phase === 'restart', 'expected setup or restart');
const key = process.env.PIANO_SMOKE_KEY;
assert.ok(key && key.length >= 32, 'supply a disposable setup key via PIANO_SMOKE_KEY');
const username = 'DockerSmoke';
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
let cookie;

async function call(path, { method = 'GET', json, form, expected = 200 } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (json !== undefined) headers['content-type'] = 'application/json';
  const result = await fetch(new URL(path, base), {
    method, headers, body: json === undefined ? form : JSON.stringify(json),
    redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  assert.equal(result.status, expected, `${method} ${path}`);
  const session = result.headers.getSetCookie().find(value => value.startsWith('s='));
  if (session) cookie = session.split(';', 1)[0];
  return result;
}

assert.deepEqual(await (await call('/api/health')).json(), { ok: true });
const html = await (await call('/')).text();
assert.match(html, /<html lang="de" data-hosted="1">/);
assert.ok(html.includes(`id="hosted-version">v${version}<`));
const guest = await (await call('/api/session')).json();
assert.equal(guest.authed, false);
assert.equal(guest.setup, phase === 'setup');
await call('/api/music', { expected: 401 });
await call('/api/profiles', { expected: 401 });
await call(phase === 'setup' ? '/api/setup' : '/api/login', { method: 'POST', json: { username, key } });
const state = await (await call('/api/session')).json();
assert.equal(state.setup, false);
assert.equal(state.username, username);
assert.ok(state.authed);
assert.match(state.accountId, /^[a-f0-9]{32}$/);

// A single synthetic onset, not a musical piece.
const midi = Uint8Array.from([
  77,84,104,100,0,0,0,6,0,0,0,1,0,96,77,84,114,107,0,0,0,12,
  0,0x90,60,80,24,0x80,60,0,0,0xff,0x2f,0,
]);
const profile = { mode: 'tempo', pace: 'free', rate: 0.5, view: 'page', fingering: true,
  split: 0.6, keysTop: true, zoom: 1.1, visiblePanes: 'both' };
if (phase === 'setup') {
  assert.deepEqual((await (await call('/api/profiles')).json()).slots, {});
  await call('/api/profiles', { method: 'POST', json: { accountId: state.accountId, slot: 2, profile } });
  const form = new FormData();
  form.append('file', new Blob([midi], { type: 'audio/midi' }), 'Synthetic.mid');
  const piece = await (await call('/api/music', { method: 'POST', form })).json();
  await call('/api/plays', { method: 'POST', json: { id: piece.id } });
}
assert.deepEqual(await (await call('/api/profiles')).json(), { accountId: state.accountId, slots: { 2: profile } });
const catalogue = await (await call('/api/music')).json();
assert.deepEqual(catalogue.map(item => item.name), ['Synthetic']);
const [piece] = catalogue;
const file = await call(`/api/music/${piece.id}/file`);
assert.deepEqual(new Uint8Array(await file.arrayBuffer()), midi);
const recent = await (await call('/api/recent')).json();
assert.deepEqual(recent.map(item => item.id), [piece.id]);
const journal = await (await call('/api/practice/export')).json();
assert.deepEqual(journal.takes, []);
console.log(`Hosted ${phase}: version, gate, account, profile, catalogue bytes, recents and journal export OK`);
