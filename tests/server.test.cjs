const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync, existsSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const ADMIN_KEY = 'test-admin-key-0123456789-abcdefghijklmnop';
const OTHER_KEY = 'test-other-key-0123456789-qrstuvwxyz';

async function startServer() {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'levis-server-'));
  const { createServer } = await import('../server/server.mjs');
  const server = createServer({ dataDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, dataDir,
    async stop() {
      await new Promise(resolve => server.close(resolve));
      rmSync(dataDir, { recursive: true, force: true });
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
  return { call };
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
    assert.ok(users.Hendrik.keyHash.length === 64);
    assert.ok(!readFileSync(path.join(dataDir, 'users.json'), 'utf8').includes(ADMIN_KEY));
  } finally {
    await stop();
  }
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
    assert.match(entry.id, /^[a-f0-9]{12}$/);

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
