const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, mkdirSync, renameSync, readdirSync } = require('node:fs');
const { createHash, randomBytes } = require('node:crypto');
const { tmpdir } = require('node:os');
const path = require('node:path');

const ADMIN_KEY = 'test-admin-key-0123456789-abcdefghijklmnop';
const OTHER_KEY = 'test-other-key-0123456789-qrstuvwxyz';

async function startServer({ dataDir = mkdtempSync(path.join(tmpdir(), 'levis-server-')), ...options } = {}) {
  const { createServer } = await import('../server/server.mjs');
  const server = createServer({ dataDir, allowSetup: 'true', ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, dataDir,
    async stop({ keep = false } = {}) {
      await new Promise(resolve => server.close(resolve));
      if (!keep) rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function client(base) {
  let cookie = '';
  const call = async (method, url, { json, body, headers = {} } = {}) => {
    const options = { method, headers: { ...headers } };
    if (cookie) options.headers.cookie = cookie;
    if (json !== undefined) { options.headers['content-type'] = 'application/json'; options.body = JSON.stringify(json); }
    if (body) options.body = body;
    const res = await fetch(`${base}${url}`, options);
    const session = (res.headers.getSetCookie?.() ?? []).find(entry => /^s=/.test(entry));
    if (session) {
      const value = /^s=([^;]*)/.exec(session)[1];
      cookie = value ? `s=${value}` : '';
    }
    return res;
  };
  return { call, get cookie() { return cookie; }, set cookie(value) { cookie = value; } };
}

function multipart(filename, bytes) {
  const boundary = '----testboundary7351029';
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, Buffer.from(bytes), tail]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

test('server: setup, login lockout, and invite-only registration', async () => {
  const { base, dataDir, stop } = await startServer();
  const admin = client(base);
  try {
    // Unauthenticated probe advertises first-run setup.
    const probe = await (await admin.call('GET', '/api/session')).json();
    assert.equal(probe.setup, true);
    assert.equal(probe.authed, false);

    // The page is served at /.
    const page = await admin.call('GET', '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.match(await page.text(), /<html lang="de" data-hosted="1">/);
    assert.doesNotMatch(readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8'), /<html[^>]+data-hosted/);

    // Unauthenticated catalogue access is denied.
    assert.equal((await admin.call('GET', '/api/music')).status, 401);

    // First setup creates the admin account and logs in.
    assert.equal((await admin.call('POST', '/api/setup', { json: { username: 'Hendrik', key: ADMIN_KEY } })).status, 200);
    const state = await (await admin.call('GET', '/api/session')).json();
    assert.deepEqual([state.authed, state.username, state.role], [true, 'Hendrik', 'admin']);

    // Setup cannot run twice.
    assert.equal((await admin.call('POST', '/api/setup', { json: { username: 'Xenia', key: OTHER_KEY } })).status, 409);

    // Bad login fails, then locks after repeated attempts.
    const stranger = client(base);
    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal((await stranger.call('POST', '/api/login', { json: { username: 'Hendrik', key: 'wrong' } })).status, 401);
    }
    assert.equal((await stranger.call('POST', '/api/login', { json: { username: 'Hendrik', key: ADMIN_KEY } })).status, 401);

    // Registration requires an invite; the invite key becomes the login key.
    const levi = client(base);
    assert.equal((await levi.call('POST', '/api/register', { json: { username: 'Levi', key: OTHER_KEY } })).status, 403);
    const invite = await (await admin.call('POST', '/api/admin/invites', { json: { note: 'für Levi' } })).json();
    assert.match(invite.key, /^[\w-]{20,}$/);
    assert.equal((await levi.call('POST', '/api/register', { json: { username: 'Levi', key: invite.key } })).status, 200);
    assert.equal((await levi.call('POST', '/api/register', { json: { username: 'Zweiter', key: invite.key } })).status, 403);

    // The used invite key now works as Levi's login key.
    const relogin = client(base);
    assert.equal((await relogin.call('POST', '/api/login', { json: { username: 'Levi', key: invite.key } })).status, 200);

    // Resetting a key invalidates the old key and all sessions signed with it.
    const reset = await (await admin.call('POST', '/api/admin/users/Levi/reset-key')).json();
    assert.equal((await relogin.call('GET', '/api/music')).status, 401);
    assert.equal((await levi.call('GET', '/api/music')).status, 401);
    assert.equal((await client(base).call('POST', '/api/login', { json: { username: 'Levi', key: invite.key } })).status, 401);
    const renewed = client(base);
    assert.equal((await renewed.call('POST', '/api/login', { json: { username: 'Levi', key: reset.key } })).status, 200);

    // Invites are admin-only.
    assert.equal((await renewed.call('POST', '/api/admin/invites', { json: {} })).status, 403);

    // Users.json stores hashes, never keys.
    const users = JSON.parse(readFileSync(path.join(dataDir, 'users.json'), 'utf8'));
    assert.ok(users.users.Hendrik.keyHash.length === 64);
    assert.ok(!readFileSync(path.join(dataDir, 'users.json'), 'utf8').includes(ADMIN_KEY));
  } finally {
    await stop();
  }
});

test('readiness requires an initialized site or explicit setup opt-in', async () => {
  const { base, stop } = await startServer({ allowSetup: 'false' });
  try {
    const user = client(base);
    const health = await user.call('GET', '/api/health');
    assert.equal(health.status, 503);
    assert.deepEqual(await health.json(), { ok: false });
    assert.equal((await (await user.call('GET', '/api/session')).json()).setup, false);
    assert.equal((await user.call('POST', '/api/setup', { json: { username: 'Admin', key: ADMIN_KEY } })).status, 403);
  } finally { await stop(); }
});

test('readiness becomes unavailable when persistent storage disappears', async () => {
  const { base, dataDir, stop } = await startServer();
  const musicDir = path.join(dataDir, 'music');
  try {
    const user = client(base);
    const health = await user.call('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });
    renameSync(musicDir, `${musicDir}.saved`);
    assert.equal((await user.call('GET', '/api/health')).status, 503);
    renameSync(`${musicDir}.saved`, musicDir);
    assert.equal((await user.call('GET', '/api/health')).status, 200);
  } finally { await stop(); }
});

test('readiness and setup fail closed when a bootstrapped session key disappears', async () => {
  const { base, dataDir, stop } = await startServer();
  try {
    const user = client(base);
    assert.equal((await user.call('GET', '/api/health')).status, 200);
    renameSync(path.join(dataDir, 'session.key'), path.join(dataDir, 'session.key.saved'));
    assert.equal((await user.call('GET', '/api/health')).status, 503);
    assert.equal((await user.call('POST', '/api/setup', { json: { username: 'Admin', key: ADMIN_KEY } })).status, 503);
    assert.equal(existsSync(path.join(dataDir, 'users.json')), false);
    renameSync(path.join(dataDir, 'session.key.saved'), path.join(dataDir, 'session.key'));
    await setup(base);
  } finally { await stop(); }
});

test('readiness rejects invalid persistent files without changing them', async () => {
  for (const [file, contents] of [['users.json', '{'], ['invites.json', '[]'], ['music.json', '{}'], ['plays.json', '[{}]'], ['session.key', 'not-base64url']]) {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'levis-server-'));
    writeFileSync(path.join(dataDir, file), contents);
    const { base, stop } = await startServer({ dataDir });
    try {
      const user = client(base);
      assert.equal((await user.call('GET', '/api/health')).status, 503, file);
      assert.equal((await user.call('GET', '/api/session')).status, 503, file);
      assert.equal(readFileSync(path.join(dataDir, file), 'utf8'), contents);
    } finally { await stop(); }
  }
});

test('JSON write failures leave the published snapshot untouched', async () => {
  const { JsonStore } = await import('../server/store.mjs');
  const dir = mkdtempSync(path.join(tmpdir(), 'levis-json-'));
  try {
    const file = path.join(dir, 'store.json');
    const store = new JsonStore(file, []);
    await store.update(list => { list.push('original'); });
    await assert.rejects(store.update(list => {
      list.push('rejected');
      renameSync(file, `${file}.saved`);
      mkdirSync(file);
    }));
    assert.deepEqual(await store.load(), ['original']);
    assert.deepEqual(JSON.parse(readFileSync(`${file}.saved`, 'utf8')), ['original']);
    assert.deepEqual(readdirSync(dir).sort(), ['store.json', 'store.json.saved']);
    rmSync(file, { recursive: true });
    renameSync(`${file}.saved`, file);
    await store.update(list => { list.push('retry'); });
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), ['original', 'retry']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('server: shared catalogue with uploads, downloads and deletes', async () => {
  const { base, dataDir, stop } = await startServer();
  const admin = client(base);
  const levi = client(base);
  try {
    await admin.call('POST', '/api/setup', { json: { username: 'Hendrik', key: ADMIN_KEY } });
    const invite = await (await admin.call('POST', '/api/admin/invites', { json: {} })).json();
    await levi.call('POST', '/api/register', { json: { username: 'Levi', key: invite.key } });

    // Upload a MIDI file from one user, visible to the other.
    const bytes = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96];
    const upload = await admin.call('POST', '/api/music', multipart('Übung.mid', bytes));
    assert.equal(upload.status, 200);
    const entry = await upload.json();
    assert.equal(entry.kind, 'midi');
    assert.equal(entry.name, 'Übung');
    assert.match(entry.id, /^[a-f0-9]{24}$/);

    const catalogue = await (await levi.call('GET', '/api/music')).json();
    assert.equal(catalogue.length, 1);
    assert.equal(catalogue[0].canDelete, false);

    // The stored file is served back bit-identically, to everyone.
    const download = await levi.call('GET', `/api/music/${entry.id}/file`);
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from(bytes));
    assert.equal((await client(base).call('GET', `/api/music/${entry.id}/file`)).status, 401);

    // Range requests work for audio streaming.
    const range = await levi.call('GET', `/api/music/${entry.id}/file`, { headers: { range: 'bytes=2-5' } });
    assert.equal(range.status, 206);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), Buffer.from(bytes.slice(2, 6)));

    // Foreign deletes are denied, own deletes and admin deletes are allowed.
    assert.equal((await levi.call('DELETE', `/api/music/${entry.id}`)).status, 403);
    const audio = await levi.call('POST', '/api/music', multipart('Stück.mp3', new Uint8Array(8).fill(7)));
    const audioEntry = await audio.json();
    assert.equal(audioEntry.kind, 'audio');
    assert.equal((await levi.call('DELETE', `/api/music/${audioEntry.id}`)).status, 200);
    assert.equal((await admin.call('DELETE', `/api/music/${entry.id}`)).status, 200);
    assert.deepEqual(await (await admin.call('GET', '/api/music')).json(), []);

    // Upload validation: extension whitelist and size caps.
    assert.equal((await admin.call('POST', '/api/music', multipart('notes.txt', [1]))).status, 415);
    const huge = await admin.call('POST', '/api/music', multipart('big.mid', new Uint8Array(2 * 1024 * 1024 + 1).fill(1)));
    assert.equal(huge.status, 413);

    // Files land under data/, never outside.
    assert.ok(existsSync(path.join(dataDir, 'music')));
  } finally {
    await stop();
  }
});

test('server: feedback lands as markdown, readable by admins only', async () => {
  const { base, dataDir, stop } = await startServer();
  const admin = client(base);
  const levi = client(base);
  try {
    await admin.call('POST', '/api/setup', { json: { username: 'Hendrik', key: ADMIN_KEY } });
    const invite = await (await admin.call('POST', '/api/admin/invites', { json: {} })).json();
    await levi.call('POST', '/api/register', { json: { username: 'Levi', key: invite.key } });

    await levi.call('POST', '/api/feedback', { json: { text: 'Der Zeiger könnte dicker sein.' } });
    await admin.call('POST', '/api/feedback', { json: { text: 'Zweiter Eintrag mit `Umlauten` und „Anführungszeichen“.' } });

    assert.equal((await levi.call('GET', '/api/feedback.md')).status, 403);
    const markdown = await (await admin.call('GET', '/api/feedback.md')).text();
    assert.match(markdown, /^# Feedback — Levi's Piano School/);
    assert.match(markdown, /## .* · Levi\n\nDer Zeiger könnte dicker sein\./);
    assert.match(markdown, /Zweiter Eintrag/);

    // The raw file is on disk for offline review.
    const onDisk = readFileSync(path.join(dataDir, 'feedback.md'), 'utf8');
    assert.ok(onDisk.includes('Der Zeiger könnte dicker sein.'));
    assert.equal((await levi.call('POST', '/api/feedback', { json: { text: '   ' } })).status, 400);
  } finally {
    await stop();
  }
});

test('server: plays feed the personal recently-played list', async () => {
  const { base, stop } = await startServer();
  const admin = client(base);
  const levi = client(base);
  const nico = client(base);
  try {
    await admin.call('POST', '/api/setup', { json: { username: 'Hendrik', key: ADMIN_KEY } });
    const inviteA = await (await admin.call('POST', '/api/admin/invites', { json: {} })).json();
    await levi.call('POST', '/api/register', { json: { username: 'Levi', key: inviteA.key } });
    const inviteB = await (await admin.call('POST', '/api/admin/invites', { json: {} })).json();
    await nico.call('POST', '/api/register', { json: { username: 'Nico', key: inviteB.key } });

    const entry = await (await admin.call('POST', '/api/music', multipart('Stück.mid', [1, 2, 3]))).json();
    assert.deepEqual(await (await levi.call('GET', '/api/recent')).json(), []);

    // Practising records the piece once for that user, newest first, without duplicates.
    assert.equal((await levi.call('POST', '/api/plays', { json: { id: entry.id } })).status, 200);
    assert.equal((await levi.call('POST', '/api/plays', { json: { id: entry.id } })).status, 200);
    const recent = await (await levi.call('GET', '/api/recent')).json();
    assert.equal(recent.length, 1);
    assert.equal(recent[0].name, 'Stück');
    assert.ok(recent[0].at);

    // The list is personal: Nico has not played anything.
    assert.deepEqual(await (await nico.call('GET', '/api/recent')).json(), []);

    // Unknown pieces cannot be recorded; auth is required.
    assert.equal((await levi.call('POST', '/api/plays', { json: { id: 'abcdef012345' } })).status, 404);
    assert.equal((await client(base).call('GET', '/api/recent')).status, 401);
  } finally {
    await stop();
  }
});

const TEST_MIDI = Buffer.from('4d546864000000060000000100604d54726b0000000c00903c4060803c0000ff2f00', 'hex');
async function setup(base) {
  const admin = client(base);
  assert.equal((await admin.call('POST', '/api/setup', { json: { username: 'Admin', key: ADMIN_KEY } })).status, 200);
  return admin;
}
async function invite(admin) {
  const response = await admin.call('POST', '/api/admin/invites', { json: {} });
  assert.equal(response.status, 200);
  return (await response.json()).key;
}
async function register(base, username, key) {
  const user = client(base);
  assert.equal((await user.call('POST', '/api/register', { json: { username, key } })).status, 200);
  return user;
}
async function upload(user, name = 'Test.mid', bytes = TEST_MIDI) {
  const response = await user.call('POST', '/api/music', multipart(name, bytes));
  assert.equal(response.status, 200);
  return response.json();
}

test('alpha files migrate automatically with existing cookies, invites and catalogue intact', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'levis-alpha-'));
  const put = (file, value) => writeFileSync(path.join(dataDir, file), JSON.stringify(value));
  const keyHash = key => createHash('sha256').update(key).digest('hex');
  const secret = randomBytes(32);
  const { createHmac } = require('node:crypto');
  const created = '2026-03-01T10:00:00.000Z';
  const uploadedAt = '2026-03-02T10:00:00.000Z';
  const id = 'abcdef123456';
  const ver = 'ffaabb12';
  put('users.json', { Admin: { keyHash: keyHash(ADMIN_KEY), ver, role: 'admin', created, createdBy: null } });
  put('invites.json', { [keyHash(OTHER_KEY)]: { note: 'alpha invite', created, createdBy: 'Admin', usedBy: null } });
  put('music.json', [{ id, ext: 'mid', kind: 'midi', bytes: TEST_MIDI.length, name: 'Alpha', uploadedBy: 'Admin', uploadedAt }]);
  put('plays.json', [{ user: 'Admin', id, at: uploadedAt }]);
  mkdirSync(path.join(dataDir, 'music'));
  writeFileSync(path.join(dataDir, 'music', `${id}.mid`), TEST_MIDI);
  writeFileSync(path.join(dataDir, 'session.key'), `${secret.toString('base64url')}\n`);
  const payload = Buffer.from(JSON.stringify({ u: 'Admin', v: ver, exp: Date.now() + 60_000 }));
  const oldCookie = `s=${payload.toString('base64url')}.${createHmac('sha256', secret).update(payload).digest('base64url')}`;
  let server = await startServer({ dataDir, allowSetup: 'false' });
  try {
    const admin = client(server.base);
    admin.cookie = oldCookie;
    assert.equal((await admin.call('GET', '/api/health')).status, 200);
    assert.equal((await (await admin.call('GET', '/api/session')).json()).username, 'Admin');
    assert.equal((await (await admin.call('GET', '/api/recent')).json())[0].id, id);
    assert.equal((await admin.call('GET', `/api/music/${id}/file`)).status, 200);
    await register(server.base, 'Léa Schülerin', OTHER_KEY);
    await server.stop({ keep: true });
    server = await startServer({ dataDir, allowSetup: 'false' });
    const restarted = client(server.base);
    restarted.cookie = oldCookie;
    assert.equal((await (await restarted.call('GET', '/api/session')).json()).authed, true);
    const invites = await (await restarted.call('GET', '/api/admin/invites')).json();
    assert.equal(invites[0].usedBy, 'Léa Schülerin');
    assert.equal(JSON.parse(readFileSync(path.join(dataDir, 'invites.json'), 'utf8'))[keyHash(OTHER_KEY)].usedBy, null);
    assert.equal(readFileSync(path.join(dataDir, 'session.key'), 'utf8'), `${secret.toString('base64url')}\n`);
  } finally { await server.stop(); }
});

test('a rejected account write leaves both the user and invitation unmodified', async () => {
  const { base, dataDir, stop } = await startServer();
  try {
    const admin = await setup(base);
    const key = await invite(admin);
    const file = path.join(dataDir, 'users.json');
    const before = readFileSync(file, 'utf8');
    renameSync(file, `${file}.saved`);
    mkdirSync(file);
    const response = await client(base).call('POST', '/api/register', { json: { username: 'Levi', key } });
    assert.equal(response.status, 500);
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(readFileSync(`${file}.saved`, 'utf8'), before);
    rmSync(file, { recursive: true });
    renameSync(`${file}.saved`, file);
    const users = await (await admin.call('GET', '/api/admin/users')).json();
    const invites = await (await admin.call('GET', '/api/admin/invites')).json();
    assert.deepEqual(users.map(user => user.username), ['Admin']);
    assert.equal(invites[0].usedBy, null);
    await register(base, 'Levi', key);
  } finally { await stop(); }
});

test('simultaneous setup and registration each commit just once', async () => {
  const { base, stop } = await startServer();
  try {
    const clients = [client(base), client(base)];
    const requests = await Promise.all(clients.map((user, n) => user.call('POST', '/api/setup', { json: { username: `Admin ${n}`, key: ADMIN_KEY } })));
    assert.deepEqual(requests.map(res => res.status).sort(), [200, 409]);
    const admin = clients[requests.findIndex(res => res.status === 200)];
    const key = await invite(admin);
    const registrations = await Promise.all([0, 1].map(n => client(base).call('POST', '/api/register', { json: { username: `Levi ${n}`, key } })));
    assert.deepEqual(registrations.map(res => res.status).sort(), [200, 403]);
  } finally { await stop(); }
});

test('admin routes accept encoded names without moving media or history to a new account', async () => {
  const { base, stop } = await startServer();
  const username = 'Léa Schülerin';
  const route = `/api/admin/users/${encodeURIComponent(username)}`;
  try {
    const admin = await setup(base);
    const first = await register(base, username, await invite(admin));
    const piece = await upload(first);
    await first.call('POST', '/api/plays', { json: { id: piece.id } });
    assert.equal((await admin.call('POST', `${route}/reset-key`)).status, 200);
    assert.equal((await admin.call('DELETE', route)).status, 200);
    const later = await register(base, username, await invite(admin));
    assert.equal((await (await later.call('GET', '/api/music')).json())[0].canDelete, false);
    assert.deepEqual(await (await later.call('GET', '/api/recent')).json(), []);
    assert.equal((await later.call('DELETE', `/api/music/${piece.id}`)).status, 403);
  } finally { await stop(); }
});

test('suffix, open-ended, HEAD and unsatisfiable media ranges', async () => {
  const { base, stop } = await startServer();
  try {
    const admin = await setup(base);
    const { id } = await upload(admin);
    const route = `/api/music/${id}/file`;
    const total = TEST_MIDI.length;
    for (const [range, start, end] of [['bytes=-3', total - 3, total - 1], ['bytes=2-', 2, total - 1], ['bytes=-999', 0, total - 1]]) {
      const response = await admin.call('GET', route, { headers: { range } });
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${total}`);
      assert.equal(response.headers.get('content-length'), String(end - start + 1));
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), TEST_MIDI.subarray(start, end + 1));
    }
    const invalid = await admin.call('GET', route, { headers: { range: `bytes=${total}-` } });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get('content-range'), `bytes */${total}`);
    const head = await admin.call('HEAD', route);
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(total));
    assert.equal(await head.text(), '');
  } finally { await stop(); }
});

test('media quota is shared and deletion releases capacity', async () => {
  const { base, dataDir, stop } = await startServer({ maxMediaBytes: TEST_MIDI.length });
  try {
    const admin = await setup(base);
    const results = await Promise.all(['One.mid', 'Two.mid'].map(file => admin.call('POST', '/api/music', multipart(file, TEST_MIDI))));
    assert.deepEqual(results.map(res => res.status).sort(), [200, 413]);
    const files = path.join(dataDir, 'music');
    assert.equal(readdirSync(files).length, 1);
    const { id } = await results.find(res => res.status === 200).json();
    assert.equal((await admin.call('DELETE', `/api/music/${id}`)).status, 200);
    assert.deepEqual(readdirSync(files), []);
    await upload(admin);
  } finally { await stop(); }
});

test('startup recovers interrupted media writes and does not erase alpha orphan files', async () => {
  let server = await startServer({ maxMediaFiles: 2 });
  const { dataDir } = server;
  try {
    const admin = await setup(server.base);
    const { id } = await upload(admin);
    await server.stop({ keep: true });
    const dir = path.join(dataDir, 'music');
    renameSync(path.join(dir, `${id}.mid`), path.join(dir, `.${id}.mid.delete`));
    writeFileSync(path.join(dir, '.abcdabcdabcd.mid.delete'), TEST_MIDI);
    writeFileSync(path.join(dir, 'aabbccddeeffaabbccddeeff.mid'), TEST_MIDI);
    writeFileSync(path.join(dir, 'abcdabcdabcd.mid'), TEST_MIDI);
    server = await startServer({ dataDir, allowSetup: 'false', maxMediaFiles: 2 });
    const restarted = client(server.base);
    restarted.cookie = admin.cookie;
    assert.equal((await restarted.call('GET', '/api/health')).status, 200);
    assert.equal((await restarted.call('GET', `/api/music/${id}/file`)).status, 200);
    assert.deepEqual(readdirSync(dir).sort(), [`${id}.mid`, 'abcdabcdabcd.mid'].sort());
    assert.equal((await restarted.call('POST', '/api/music', multipart('Two.mid', TEST_MIDI))).status, 413);
    renameSync(path.join(dir, `${id}.mid`), path.join(dir, 'moved.mid'));
    assert.equal((await restarted.call('GET', '/api/health')).status, 503);
  } finally { await server.stop(); }
});

test('health and session fail closed on replaced or unreadable account state', async () => {
  const { base, dataDir, stop } = await startServer();
  try {
    const admin = await setup(base);
    const file = path.join(dataDir, 'users.json');
    renameSync(file, `${file}.saved`);
    writeFileSync(file, '{}');
    assert.equal((await admin.call('GET', '/api/health')).status, 503);
    assert.equal((await admin.call('GET', '/api/session')).status, 500);
    renameSync(`${file}.saved`, file);
    assert.equal((await admin.call('GET', '/api/health')).status, 200);
  } finally { await stop(); }
});

test('media index write failure does not remove a referenced file or publish a rejected upload', async () => {
  const { base, dataDir, stop } = await startServer();
  try {
    const admin = await setup(base);
    const { id } = await upload(admin);
    const index = path.join(dataDir, 'music.json');
    const files = path.join(dataDir, 'music');
    renameSync(index, `${index}.saved`);
    mkdirSync(index);
    assert.equal((await admin.call('DELETE', `/api/music/${id}`)).status, 500);
    assert.equal((await admin.call('POST', '/api/music', multipart('Two.mid', TEST_MIDI))).status, 500);
    assert.deepEqual(readdirSync(files), [`${id}.mid`]);
    rmSync(index, { recursive: true });
    renameSync(`${index}.saved`, index);
    assert.equal((await admin.call('GET', `/api/music/${id}/file`)).status, 200);
    assert.equal((await (await admin.call('GET', '/api/music')).json()).length, 1);
  } finally { await stop(); }
});

test('a busy account cannot displace another account’s ten unique recent pieces', async () => {
  const { base, dataDir, stop } = await startServer();
  try {
    const admin = await setup(base);
    const learner = await register(base, 'Levi', await invite(admin));
    const pieces = [];
    for (let i = 0; i < 11; i++) {
      const piece = await upload(admin, `Piece ${i}.mid`);
      pieces.push(piece.id);
      assert.equal((await learner.call('POST', '/api/plays', { json: { id: piece.id } })).status, 200);
    }
    for (let i = 0; i < 501; i++) {
      assert.equal((await admin.call('POST', '/api/plays', { json: { id: pieces[0] } })).status, 200);
    }
    const recent = await (await learner.call('GET', '/api/recent')).json();
    assert.deepEqual(recent.map(piece => piece.id), pieces.slice(1).reverse());
    assert.equal(JSON.parse(readFileSync(path.join(dataDir, 'plays.json'), 'utf8')).length, 11);
  } finally { await stop(); }
});

test('an explicit HTTPS public origin works through a proxy and secures cookies', async () => {
  const publicOrigin = 'https://piano.example.invalid';
  const { base, stop } = await startServer({ publicOrigin });
  try {
    const admin = client(base);
    const response = await admin.call('POST', '/api/setup', { headers: { origin: publicOrigin }, json: { username: 'Admin', key: ADMIN_KEY } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie'), /; Secure(?:;|$)/);
    assert.equal((await admin.call('POST', '/api/logout', { headers: { origin: 'https://unrelated.example.invalid', 'x-forwarded-host': 'unrelated.example.invalid', 'x-forwarded-proto': 'https' } })).status, 403);
    assert.match((await admin.call('POST', '/api/logout', { headers: { origin: publicOrigin } })).headers.get('set-cookie'), /; Secure(?:;|$)/);
  } finally { await stop(); }
});

test('a public origin keeps the direct origin usable in parallel', async () => {
  const publicOrigin = 'https://piano.example.invalid';
  const { base, stop } = await startServer({ publicOrigin });
  try {
    // Direct local access still passes and keeps the cookie usable over HTTP.
    const admin = client(base);
    const setup = await admin.call('POST', '/api/setup', { headers: { origin: base }, json: { username: 'Admin', key: ADMIN_KEY } });
    assert.equal(setup.status, 200);
    assert.doesNotMatch(setup.headers.get('set-cookie'), /Secure/);
    assert.equal((await admin.call('GET', '/api/music')).status, 200);
    assert.doesNotMatch((await admin.call('POST', '/api/logout', { headers: { origin: base } })).headers.get('set-cookie'), /Secure/);

    // The same server accepts the proxied HTTPS origin with a Secure cookie.
    const remote = client(base);
    const login = await remote.call('POST', '/api/login', { headers: { origin: publicOrigin }, json: { username: 'Admin', key: ADMIN_KEY } });
    assert.equal(login.status, 200);
    assert.match(login.headers.get('set-cookie'), /; Secure(?:;|$)/);
  } finally { await stop(); }
});

test('multipart parser keeps tricky filenames intact', async () => {
  const { parseMultipart } = await import('../server/multipart.mjs');
  const boundary = '----x';
  const body = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="A \\"quoted\\" name.mp3"\r\n\r\nBODY BYTES\r\n--${boundary}--\r\n`);
  const parts = parseMultipart(body, `multipart/form-data; boundary="${boundary}"`);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].name, 'file');
  assert.equal(parts[0].filename, 'A "quoted" name.mp3');
  assert.equal(parts[0].data.toString(), 'BODY BYTES');
});
