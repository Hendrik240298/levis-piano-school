const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, mkdirSync, renameSync, readdirSync } = require('node:fs');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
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

test('announcements are claimed once per account across parallel tabs and restart', async () => {
  let running = await startServer();
  const { base, dataDir } = running;
  const admin = await setup(base);
  const file = path.join(dataDir, 'announcement.json');
  const route = '/api/announcement';
  const claim = async user => {
    const res = await user.call('POST', route);
    assert.equal(res.status, 200);
    return res.json();
  };
  try {
    assert.deepEqual(await claim(admin), null);
    writeFileSync(file, '{invalid');
    assert.deepEqual(await claim(admin), null);
    assert.equal((await admin.call('GET', '/api/health')).status, 200);
    const announcement = { id: 'release-1', title: 'Neues Update', text: 'Erste Zeile\n\nZweite Zeile' };
    writeFileSync(file, JSON.stringify(announcement));
    assert.equal((await client(base).call('POST', route)).status, 401);
    assert.equal((await admin.call('POST', route, { headers: { origin: 'https://other.invalid' } })).status, 403);
    const secondTab = client(base);
    secondTab.cookie = admin.cookie;
    assert.deepEqual((await Promise.all([claim(admin), claim(secondTab)])).filter(Boolean), [announcement]);
    const invited = client(base);
    await invite(admin).then(async key => {
      assert.equal((await invited.call('POST', '/api/register', { json: { username: 'Levi', key } })).status, 200);
    });
    assert.deepEqual(await claim(invited), announcement);
    await running.stop({ keep: true });
    running = await startServer({ dataDir, allowSetup: false });
    const restarted = client(running.base);
    restarted.cookie = admin.cookie;
    assert.deepEqual(await claim(restarted), null);
    const next = { ...announcement, id: 'release-2' };
    writeFileSync(file, JSON.stringify(next));
    assert.deepEqual(await claim(restarted), next);
    writeFileSync(file, JSON.stringify(announcement));
    assert.deepEqual(await claim(restarted), null, 'an earlier ID stays read');
  } finally { await running.stop(); }
});

test('library: import every Mutopia edition with one direct MIDI, whatever its license or dating', async () => {
  const { createMutopia } = await import('../server/mutopia.mjs');
  const origin = 'https://www.mutopiaproject.org';
  // entry: [instrument, edition, license?, assets?] where assets 'archive' or 'two' means no single direct MIDI.
  const editions = new Map([
    ['1778', ['Piano', 'E. Fromont (1905)']], ['263', ['Piano', 'Reproduction of original edition (1902)']],
    ['37', ['Piano', 'Dover Edition']], ['656', ['Piano', 'Original composition', 'Creative Commons Attribution-ShareAlike 3.0']],
    ['4', ['Harpsichord, Piano', 'Unknown']], ['70', ['Piano', 'Bach-Gesellschaft Ausgabe, 1850', 'Public Domain', 'archive']],
    ['71', ['Piano', 'Bach-Gesellschaft Ausgabe, 1850', 'Public Domain', 'two']],
    ['9981', ['Piano, Violin', 'C. F. Peters, 1880']],
  ]);
  const library = createMutopia(async input => {
    const url = new URL(input);
    if (/^\/ftp\//.test(url.pathname)) return new Response(TEST_MIDI);
    const id = url.searchParams.get('id');
    if (!id) return new Response(`<table>${[...editions].map(([key, [instrument]]) =>
      `<tr><td>Test</td><td><a href="cgibin/piece-info.cgi?id=${key}">Miniatur ${key}</a></td><td></td><td>${instrument}</td></tr>`).join('')}</table>`);
    const [instrument, edition, license = 'Public Domain', assets = 'midi'] = editions.get(id);
    const files = assets === 'two'
      ? `<a href="${origin}/ftp/Fixture/one.mid">MIDI file</a><a href="${origin}/ftp/Fixture/two.mid">MIDI file</a>`
      : assets === 'archive'
        ? `<a href="${origin}/ftp/Fixture/miniature.zip">MIDI files (zipped)</a>`
        : `<a href="${origin}/ftp/Fixture/test.mid">MIDI file</a><a href="${origin}/ftp/Fixture/test-a4.pdf">PDF file</a>`;
    return new Response(`<tr><td><b>Instrument(s):</b> ${instrument}</td><td><b>Source:</b> ${edition}</td><td><b>Copyright:</b> ${license}</td></tr>${files}`);
  });
  const items = await library.search('Miniatur');
  assert.deepEqual(items.filter(item => !item.sourceOnly).map(item => item.id).sort(), ['1778', '263', '37', '4', '656']);
  assert.deepEqual(items.filter(item => item.sourceOnly).map(item => item.id).sort(), ['70', '71']);
  const cc = items.find(item => item.id === '656');
  assert.equal(cc.license, 'Creative Commons Attribution-ShareAlike 3.0');
  assert.equal(cc.sheetUrl, `${origin}/ftp/Fixture/test-a4.pdf`);
  const imported = await library.download('656');
  assert.deepEqual(imported.source, { provider: 'Mutopia', id: '656', edition: 'Original composition',
    license: 'Creative Commons Attribution-ShareAlike 3.0', sourceUrl: `${origin}/cgibin/piece-info.cgi?id=656` });
  assert.equal(imported.filename, 'Miniatur 656.mid');
  assert.deepEqual(imported.data, TEST_MIDI);
  await assert.rejects(library.download('70'), { status: 404 });
  await assert.rejects(library.download('71'), { status: 404 });
});

test('library: a source with a MIDI archive is findable but is not downloaded', async () => {
  const { createMutopia } = await import('../server/mutopia.mjs');
  const library = createMutopia(async input => {
    const url = new URL(input);
    if (url.pathname === '/piece-list.html') return new Response(`<table>${['70', '71'].map(id =>
      `<tr><td>Test</td><td><a href="cgibin/piece-info.cgi?id=${id}">Sonata ${id}</a></td><td>Op. 27, No. 2</td><td>Piano</td></tr>`).join('')}</table>`);
    assert.equal(url.pathname, '/cgibin/piece-info.cgi');
    const label = url.searchParams.get('id') === '70' ? 'MIDI files (zipped)' : 'LilyPond files (zipped)';
    return new Response(`<tr><td><b>Instrument(s):</b> Piano</td><td><b>Source:</b> Berners, 1908</td><td><b>Copyright:</b> Public Domain</td></tr>
      <a href="https://www.mutopiaproject.org/ftp/Fixture/sonata.zip">${label}</a>`);
  });
  assert.deepEqual((await library.search('Op. 27 No. 2')).map(({ id, sourceOnly }) => [id, sourceOnly]), [['70', true]]);
  await assert.rejects(library.download('70'), { status: 404 });
});

test('library: search lists every edition with one direct MIDI without writes, then imports the exact MIDI once', async () => {
  const origin = 'https://www.mutopiaproject.org';
  const file = `${origin}/ftp/Fixture/Study/study`;
  const row = (id, instrument = 'Piano') => `<tr><td>Test &amp; Sohn</td><td><a href="cgibin/piece-info.cgi?id=${id}">Übungsstück</a></td><td>Op. 3</td><td>${instrument}</td></tr>`;
  const requests = [];
  let midiBytes = 'bad file', direct = true, offline = false;
  const libraryFetch = async (input, options) => {
    const url = new URL(input);
    requests.push(url);
    assert.equal(url.origin, origin);
    assert.equal(options.redirect, 'error');
    if (offline) throw new Error('test outage');
    if (url.pathname === '/piece-list.html') return new Response(`<table>${row(20)}${row(21, 'Piano, Violin')}${row(22)}${row(23)}${row(24)}${row(25)}${row(26)}${row(27)}</table>`);
    if (url.pathname === '/cgibin/piece-info.cgi') {
      const id = url.searchParams.get('id');
      assert.notEqual(id, '21');
      if (id === '26') return new Response(null, { status: 404 });
      const midi = !direct ? null : id === '24' ? 'https://other.invalid/ftp/study.mid' : `${file}.mid`;
      const source = id === '27' ? 'Unpublished manuscript, 1850' : `Breitkopf &amp; Härtel, ${id === '22' ? '2000' : '1890'}`;
      return new Response(`<table><tr><td><b>Instrument(s):</b> Piano</td></tr>
        <tr><td><b>Source:</b> ${source}</td>
        <td><b>Copyright:</b> <a href="../legal.html#publicdomain">${id === '23' ? 'CC BY 4.0' : 'Public Domain'}</a></td></tr>
        ${id === '25' ? '<tr><td><b>Arranger:</b> A modern arranger</td></tr>' : ''}
        <tr><td>${midi ? `<a href="${midi}">MIDI file</a>` : ''}</td>
        <td><a href="${file}-a4.pdf">A4 PDF files</a></td></tr></table>`);
    }
    assert.equal(url.href, `${file}.mid`);
    return new Response(midiBytes);
  };
  const { base, dataDir, stop } = await startServer({ libraryFetch });
  const admin = client(base);
  const search = '/api/library?q=ubungsstuck';
  const catalogue = () => admin.call('GET', '/api/music').then(res => res.json());
  const add = id => admin.call('POST', '/api/library', { json: { id } });
  try {
    assert.equal((await admin.call('GET', search)).status, 401);
    assert.equal(requests.length, 0);
    assert.equal((await admin.call('POST', '/api/setup', { json: { username: 'Hendrik', key: ADMIN_KEY } })).status, 200);
    assert.deepEqual(await catalogue(), []);
    assert.equal((await add('21')).status, 404, 'a piece outside the piano index has nothing to import');
    const response = await admin.call('GET', search);
    assert.equal(response.status, 200);
    const results = await response.json();
    assert.deepEqual(results.filter(item => !item.sourceOnly).map(item => item.id).sort(), ['20', '22', '23', '25', '27']);
    assert.deepEqual(results.filter(item => item.sourceOnly), []);
    assert.deepEqual(results.find(item => item.id === '20'), { id: '20', title: 'Übungsstück', composer: 'Test & Sohn', catalogue: 'Op. 3',
      provider: 'Mutopia', edition: 'Breitkopf & Härtel, 1890', license: 'Public Domain',
      sourceUrl: `${origin}/cgibin/piece-info.cgi?id=20`, sheetUrl: `${file}-a4.pdf` });
    assert.equal(results.find(item => item.id === '22').edition, 'Breitkopf & Härtel, 2000');
    assert.equal(results.find(item => item.id === '23').license, 'CC BY 4.0');
    assert.ok(requests.every(url => !url.pathname.endsWith('.mid') && !url.searchParams.has('q')));
    assert.deepEqual(await catalogue(), []);
    assert.equal((await add('https://other.invalid/path')).status, 400);
    assert.equal((await add('24')).status, 404, 'a MIDI link off Mutopia is no direct import');
    assert.equal((await add('20')).status, 422);
    // Valid SMF input that cannot open in the app: the note spans over 1,500 bars.
    midiBytes = Buffer.from('4d546864000000060000000100604d54726b0000000e00903c40ffff7f803c0000ff2f00', 'hex');
    assert.equal((await add('20')).status, 422);
    assert.deepEqual(await catalogue(), []);
    direct = false;
    const count = requests.filter(url => url.pathname.endsWith('.mid')).length;
    assert.equal((await add('20')).status, 404, 'the import revalidates the direct MIDI on the current detail page');
    assert.equal(requests.filter(url => url.pathname.endsWith('.mid')).length, count);
    direct = true;
    midiBytes = TEST_MIDI;
    const added = await add('20');
    assert.equal(added.status, 200);
    const item = await added.json();
    assert.equal(item.name, 'Übungsstück');
    assert.deepEqual(item.source, { provider: 'Mutopia', id: '20', edition: 'Breitkopf & Härtel, 1890',
      license: 'Public Domain', sourceUrl: `${origin}/cgibin/piece-info.cgi?id=20` });
    assert.equal((await (await add('20')).json()).id, item.id);
    assert.deepEqual(await catalogue(), [item]);
    const stored = await admin.call('GET', `/api/music/${item.id}/file`);
    assert.deepEqual(Buffer.from(await stored.arrayBuffer()), TEST_MIDI);
    assert.deepEqual(await (await admin.call('GET', '/api/recent')).json(), []);
    offline = true;
    assert.equal((await admin.call('GET', search)).status, 502);
    assert.deepEqual(await catalogue(), [item]);
    offline = false;
    rmSync(path.join(dataDir, 'music', `${item.id}.mid`));
    assert.equal((await add('20')).status, 503, 'a missing stored file is not a successful duplicate import');
  } finally { await stop(); }
});

test('library: a search slot stays occupied while siblings of a failed detail request finish', async () => {
  const { createMutopia } = await import('../server/mutopia.mjs');
  const row = id => `<tr><td>Test</td><td><a href="cgibin/piece-info.cgi?id=${id}">Miniatur</a></td><td></td><td>Piano</td></tr>`;
  let release, allStarted, held = 0;
  const wait = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { allStarted = resolve; });
  const library = createMutopia(async input => {
    const url = new URL(input);
    if (url.pathname === '/piece-list.html') return new Response(`<table>${row(30)}${row(31)}</table>`);
    if (url.searchParams.get('id') === '30') return new Response(null, { status: 503 });
    if (++held === 2) allStarted();
    await wait;
    return new Response(null, { status: 404 });
  });
  const active = Promise.allSettled([library.search('Miniatur'), library.search('Miniatur')]);
  try {
    await started;
    await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(library.search('Miniatur'), { status: 503 });
    assert.equal(held, 2);
  } finally { release(); await active; }
  assert.deepEqual((await active).map(result => result.reason?.status), [502, 502]);
});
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

test('hosted fingering is private to the catalogue and cached across server restarts', async () => {
  const track = (name, pitch) => {
    const body = Buffer.from([0, 0xff, 3, name.length, ...Buffer.from(name), 0, 0x90, pitch, 80,
      96, 0x80, pitch, 0, 0, 0x90, pitch + 2, 80, 96, 0x80, pitch + 2, 0, 0, 0xff, 0x2f, 0]);
    return Buffer.concat([Buffer.from([77, 84, 114, 107, 0, 0, 0, body.length]), body]);
  };
  const midi = Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96]),
    track('Right Hand', 60), track('Left Hand', 48)]);
  let server = await startServer();
  try {
    let user = await setup(server.base);
    const piece = await upload(user, 'Original.mid', midi);
    const unnamed = await upload(user, 'Ohne Handspuren.mid');
    const url = `/api/music/${piece.id}/fingering`;
    assert.equal((await client(server.base).call('GET', url)).status, 401);
    const response = await user.call('GET', url);
    assert.equal(response.status, 200);
    const first = await response.json();
    assert.match(first.digits, /^[1-5]{4}$/);
    assert.equal((await (await user.call('GET', `/api/music/${unnamed.id}/fingering`)).json()).reason, 'hands');
    const { statSync } = require('node:fs');
    const cache = path.join(server.dataDir, 'fingering', `${piece.id}.json`);
    const inode = statSync(cache).ino;
    const cookie = user.cookie;
    await server.stop({ keep: true });
    server = await startServer({ dataDir: server.dataDir, allowSetup: false });
    user = client(server.base);
    user.cookie = cookie;
    assert.deepEqual(await (await user.call('GET', url)).json(), first);
    assert.equal(statSync(cache).ino, inode, 'unchanged result is not recomputed and rewritten');
    writeFileSync(cache, JSON.stringify({ version: 2, digits: '0000', reason: null }));
    assert.deepEqual(await (await user.call('GET', url)).json(), first, 'a version-2 cache does not hide newer suggestions');
    assert.equal((await user.call('DELETE', `/api/music/${piece.id}`)).status, 200);
    assert.equal(existsSync(cache), false);
    assert.equal((await user.call('GET', url)).status, 404);
  } finally { await server.stop(); }
});

test('personal finger overrides are validated, merged per account and restart-safe', async () => {
  const track = (name, pitch) => {
    const body = Buffer.from([0, 0xff, 3, name.length, ...Buffer.from(name), 0, 0x90, pitch, 80,
      96, 0x80, pitch, 0, 0, 0x90, pitch + 2, 80, 96, 0x80, pitch + 2, 0, 0, 0xff, 0x2f, 0]);
    return Buffer.concat([Buffer.from([77, 84, 114, 107, 0, 0, 0, body.length]), body]);
  };
  const midi = Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96]),
    track('Right Hand', 60), track('Left Hand', 48)]);
  let server = await startServer();
  try {
    let user = await setup(server.base);
    const piece = await upload(user, 'Original.mid', midi);
    const url = `/api/music/${piece.id}/fingering`;
    const first = await (await user.call('GET', url)).json();
    assert.match(first.digits, /^[1-5]{4}$/);
    assert.deepEqual(first.overrides, {});
    assert.equal((await client(server.base).call('POST', url, { json: { index: 0, finger: 4 } })).status, 401);
    for (const body of [{ index: -1, finger: 4 }, { index: 0.5, finger: 4 }, { index: 0, finger: 0 },
      { index: 0, finger: 6 }, { index: 0, finger: '4' }, { index: 99, finger: 4 }, { finger: 4 }, {}]) {
      assert.equal((await user.call('POST', url, { json: body })).status, 400, JSON.stringify(body));
    }
    assert.equal((await user.call('POST', url, { json: { index: 0, finger: 4 } })).status, 200);
    const merged = await (await user.call('GET', url)).json();
    assert.equal(merged.overrides['0'], 4);
    assert.equal(merged.digits, first.digits, 'the algorithm string stays untouched');
    const { statSync } = require('node:fs');
    const cache = path.join(server.dataDir, 'fingering', `${piece.id}.json`);
    const inode = statSync(cache).ino;
    const other = await register(server.base, 'Zweitkonto', await invite(user));
    assert.deepEqual((await (await other.call('GET', url)).json()).overrides, {});
    assert.equal((await other.call('POST', url, { json: { index: 1, finger: 3 } })).status, 200);
    const cookie = user.cookie;
    await server.stop({ keep: true });
    server = await startServer({ dataDir: server.dataDir, allowSetup: false });
    user = client(server.base);
    user.cookie = cookie;
    const restored = await (await user.call('GET', url)).json();
    assert.equal(restored.overrides['0'], 4);
    assert.equal(statSync(cache).ino, inode, 'the shared suggestion cache is not rewritten');
    assert.equal((await user.call('POST', url, { json: { index: 0, finger: null } })).status, 200);
    assert.deepEqual((await (await user.call('GET', url)).json()).overrides, {});
    assert.equal((await user.call('POST', url, { json: { index: 1, finger: 2 } })).status, 200);
    assert.ok(readFileSync(path.join(server.dataDir, 'fingers.json'), 'utf8').includes(piece.id));
    assert.equal((await user.call('DELETE', `/api/music/${piece.id}`)).status, 200);
    assert.equal((await user.call('GET', url)).status, 404);
    assert.equal(readFileSync(path.join(server.dataDir, 'fingers.json'), 'utf8').includes(piece.id), false);
  } finally { await server.stop(); }
});

test('damaged finger overrides are unavailable without blocking hosted practice', async () => {
  let server = await startServer();
  const file = path.join(server.dataDir, 'fingers.json');
  try {
    let user = await setup(server.base);
    const track = (name, pitch) => {
      const body = Buffer.from([0, 0xff, 3, name.length, ...Buffer.from(name), 0, 0x90, pitch, 80,
        96, 0x80, pitch, 0, 0, 0x90, pitch + 2, 80, 96, 0x80, pitch + 2, 0, 0, 0xff, 0x2f, 0]);
      return Buffer.concat([Buffer.from([77, 84, 114, 107, 0, 0, 0, body.length]), body]);
    };
    const labelled = Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96]),
      track('Right Hand', 60), track('Left Hand', 48)]);
    const piece = await upload(user, 'Probe.mid', labelled);
    const url = `/api/music/${piece.id}`;
    const fingering = `${url}/fingering`;
    assert.equal((await user.call('POST', fingering, { json: { index: 0, finger: 4 } })).status, 200);
    const cookie = user.cookie;
    const damaged = '{"incomplete":';
    await server.stop({ keep: true });
    writeFileSync(file, damaged);
    server = await startServer({ dataDir: server.dataDir, allowSetup: false });
    user = client(server.base);
    user.cookie = cookie;

    const health = await user.call('GET', '/api/health');
    assert.equal(health.status, 200, 'optional override storage must not block readiness');
    assert.deepEqual(await health.json(), { ok: true });
    assert.equal((await (await user.call('GET', '/api/session')).json()).authed, true);
    assert.equal((await user.call('GET', '/api/music')).status, 200);
    const download = await user.call('GET', `${url}/file`);
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), labelled);
    assert.equal((await user.call('POST', '/api/plays', { json: { id: piece.id } })).status, 200);
    const take = practiceTake(piece.id, {
      state: { bar: 1, positionMs: 0, loop: null, hand: 'both', mode: 'wait', pace: 'free', rate: 1 },
    });
    assert.equal((await postPractice(user, take)).status, 200);
    assert.equal((await getPractice(user, 'resume')).items[0].pieceId, piece.id);
    for (const [method, options] of [['GET'], ['POST', { json: { index: 0, finger: 5 } }]]) {
      const response = await user.call(method, fingering, options);
      assert.equal(response.status, 503);
      assert.match((await response.json()).error, /Fingersatz.*nicht verfügbar/);
    }
    assert.equal((await user.call('DELETE', url)).status, 200, 'best-effort override cleanup cannot fail an already committed deletion');
    assert.deepEqual(await (await user.call('GET', '/api/music')).json(), []);
    assert.equal(readFileSync(file, 'utf8'), damaged, 'preserve damaged storage exactly');
  } finally { await server.stop(); }
});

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

const PRACTICE = '/api/practice';

test('practice writes are bound to the original immutable account, not its name', async () => {
  const { base, stop } = await startServer();
  try {
    const admin = await setup(base);
    const pupil = await register(base, 'Levi', await invite(admin));
    const session = async user => (await user.call('GET', '/api/session')).json();
    const original = (await session(pupil)).accountId;
    assert.match(original, /^[0-9a-f]{32}$/);
    assert.notEqual((await session(admin)).accountId, original);
    assert.equal(Object.hasOwn(await session(client(base)), 'accountId'), false);
    const piece = await upload(admin);
    const take = practiceTake(piece.id, { events: [[0, 0x90, 60, 90, 2, 'wrong', null]] });
    const legacy = await pupil.call('POST', PRACTICE, { json: { ...take, account: 'Levi' } });
    assert.equal(legacy.status, 409);
    assert.equal((await legacy.json()).code, 'practice_reload');
    assert.equal((await pupil.call('POST', PRACTICE, { json: { ...take, accountId: original } })).status, 200);
    assert.equal((await admin.call('DELETE', '/api/admin/users/Levi')).status, 200);
    const replacement = await register(base, 'Levi', await invite(admin));
    assert.notEqual((await session(replacement)).accountId, original);
    assert.equal((await replacement.call('POST', PRACTICE, { json: { ...take, accountId: original } })).status, 409);
    assert.deepEqual((await getPractice(replacement, 'export')).takes, []);
  } finally { await stop(); }
});

function practiceTake(pieceId, overrides = {}) {
  return {
    id: randomUUID(), pieceId, startedAt: Date.parse('2026-03-01T22:59:55.000Z'), seq: 0,
    state: { bar: 2, positionMs: 1250, loop: [2, 4], hand: 'left', mode: 'wait', pace: 'free', rate: 0.75 },
    events: [], ...overrides,
  };
}
async function postPractice(user, json) {
  user.practiceAccountId ??= (await (await user.call('GET', '/api/session')).json()).accountId;
  return user.call('POST', PRACTICE, { json: { accountId: user.practiceAccountId, ...json } });
}
async function getPractice(user, suffix) {
  const response = await user.call('GET', `${PRACTICE}/${suffix}`);
  assert.equal(response.status, 200);
  return response.json();
}

test('practice resume restores the newest session after retries and restart', async () => {
  let server = await startServer();
  const { dataDir } = server;
  try {
    const user = await setup(server.base);
    const piece = await upload(user, 'Üben.mid');
    const otherPiece = await upload(user, 'Second.mid');
    const older = practiceTake(piece.id, { events: [[0, 0x94, 60, 90, 2, 'advance', 1250]] });
    const newer = practiceTake(piece.id, { startedAt: older.startedAt + 500, state: { ...older.state, bar: 3 } });
    const other = practiceTake(otherPiece.id);
    assert.equal((await postPractice(user, other)).status, 200);
    assert.equal((await postPractice(user, newer)).status, 200);
    assert.equal((await postPractice(user, older)).status, 200);
    const append = { ...older, seq: 1, state: { ...older.state, bar: 4 }, events: [[120, 0x84, 60, 0, 2, null, null]] };
    assert.equal((await postPractice(user, append)).status, 200);
    assert.equal((await postPractice(user, append)).status, 200);
    assert.equal((await postPractice(user, older)).status, 200);

    const previous = await getPractice(user, 'resume');
    assert.deepEqual(previous.items.map(({ pieceId }) => pieceId), [piece.id, otherPiece.id]);
    assert.deepEqual(previous.items[0], { pieceId: piece.id, title: 'Üben', updatedAt: previous.items[0].updatedAt, state: newer.state });
    assert.ok(Number.isSafeInteger(previous.items[0].updatedAt));
    await server.stop({ keep: true });
    server = await startServer({ dataDir, allowSetup: 'false' });
    const restarted = client(server.base);
    restarted.cookie = user.cookie;
    assert.equal((await restarted.call('GET', '/api/health')).status, 200);
    assert.equal((await postPractice(restarted, append)).status, 200);
    assert.deepEqual(await getPractice(restarted, 'resume'), previous);
  } finally { await server.stop(); }
});

test('resume orders different pieces by checkpoint time, even when an older packet commits later', async () => {
  const { base, stop } = await startServer();
  try {
    const user = await setup(base);
    const first = await upload(user, 'First.mid');
    const second = await upload(user, 'Second.mid');
    const earlier = practiceTake(first.id, { events: [[0, 0x90, 60, 90, 2, 'advance', null]] });
    const later = practiceTake(second.id, { startedAt: earlier.startedAt - 100, checkpointMs: 1000 });
    assert.equal((await postPractice(user, earlier)).status, 200);
    assert.equal((await postPractice(user, later)).status, 200);
    assert.equal((await postPractice(user, { ...earlier, seq: 1, events: [[200, 0x80, 60, 0, 2, null, null]] })).status, 200);
    assert.deepEqual((await getPractice(user, 'resume')).items.map(({ pieceId, updatedAt }) => [pieceId, updatedAt]),
      [[second.id, later.startedAt + 1000], [first.id, earlier.startedAt + 200]]);
  } finally { await stop(); }
});

test('practice preserves all 128 expected pitches and rejects out-of-range values and counts', async () => {
  const { base, stop } = await startServer();
  try {
    const user = await setup(base);
    const piece = await upload(user);
    const expected = Array.from({ length: 128 }, (_, pitch) => pitch).join(',');
    const batch = value => practiceTake(piece.id, { events: [[0, 0x90, 60, 90, 2, 'waiting', 1250, value]] });
    const valid = batch(expected);
    assert.equal((await postPractice(user, valid)).status, 200);
    assert.equal((await postPractice(user, valid)).status, 200);
    assert.equal((await postPractice(user, batch(`${expected},127`))).status, 400);
    assert.equal((await postPractice(user, batch('60,128'))).status, 400);
    assert.equal((await postPractice(user, batch('999'))).status, 400);
    assert.deepEqual((await getPractice(user, 'export')).takes.map(take => take.events), [valid.events]);
  } finally { await stop(); }
});

test('practice stats aggregate onsets by piece and split active time across local midnight', async () => {
  const { base, stop } = await startServer();
  try {
    const user = await setup(base);
    const piece = await upload(user, 'Üben.mid');
    const browsing = await upload(user, 'Browse.mid');
    const take = practiceTake(piece.id, { events: [
      [0, 0x94, 60, 90, 2, 'wrong', 1250], [1000, 0x84, 60, 100, 2, null, null],
      [2000, 0xb4, 64, 127, 2, null, null], [10000, 0x95, 62, 100, 2, 'wrong', 1500],
      [40000, 0x95, 64, 100, 3, 'early', 2000], [70001, 0x91, 65, 75, 4, 'waiting', 2250],
      [80000, 0x91, 65, 0, 4, null, null], [81000, 0xb1, 123, 0, 4, null, null],
    ] });
    assert.equal((await postPractice(user, take)).status, 200);
    assert.equal((await postPractice(user, { ...take, seq: 1, state: { ...take.state, mode: 'tempo' }, events: [] })).status, 200);
    assert.equal((await postPractice(user, practiceTake(piece.id, {
      startedAt: take.startedAt + 100000, events: [[0, 0x9f, 60, 75, 4, 'wrong', null]],
    }))).status, 200);
    assert.equal((await postPractice(user, practiceTake(browsing.id))).status, 200);
    const pieces = [{ pieceId: piece.id, title: 'Üben', notes: 5, activeMs: 40000, wrongBars: [{ bar: 2, count: 2 }, { bar: 4, count: 1 }] }];
    assert.deepEqual(await getPractice(user, 'stats?tz=Europe%2FBerlin'), {
      pieces, days: [{ day: '2026-03-02', notes: 4, activeMs: 35000 }, { day: '2026-03-01', notes: 1, activeMs: 5000 }], idleGapMs: 30000,
    });
    assert.deepEqual(await getPractice(user, 'stats'), {
      pieces, days: [{ day: '2026-03-01', notes: 5, activeMs: 40000 }], idleGapMs: 30000,
    });
    for (const tz of ['Invalid/Zone', '%2B01%3A00', 'UTC&tz=UTC']) {
      assert.equal((await user.call('GET', `${PRACTICE}/stats?tz=${tz}`)).status, 400);
    }
  } finally { await stop(); }
});

test('practice export retains exact evidence after restart and is private even from admins', async () => {
  let server = await startServer();
  const { dataDir } = server;
  try {
    const admin = await setup(server.base);
    const user = await register(server.base, 'Levi', await invite(admin));
    const piece = await upload(admin, 'Private evidence.mid');
    const take = practiceTake(piece.id, { events: [[0.5, 0x9f, 60, 90, 2, 'wrong', null]] });
    const append = { ...take, seq: 1, events: [[200, 0xbf, 64, 127, 2, null, null], [300, 0x8f, 60, 4, 2, null, 1260.5]] };
    assert.equal((await postPractice(user, take)).status, 200);
    assert.deepEqual((await Promise.all([postPractice(user, append), postPractice(user, append)])).map(res => res.status), [200, 200]);
    assert.equal((await postPractice(admin, take)).status, 200); // The same UUID is independent for another account.
    assert.deepEqual((await getPractice(admin, 'export')).takes[0].events, take.events);
    assert.equal((await admin.call('DELETE', `/api/music/${piece.id}`)).status, 200);
    assert.deepEqual(await getPractice(user, 'resume'), { items: [] });
    await server.stop({ keep: true });
    server = await startServer({ dataDir, allowSetup: 'false' });
    const restarted = client(server.base);
    restarted.cookie = user.cookie;
    assert.equal((await postPractice(restarted, append)).status, 200); // A committed retry still acknowledges a deleted piece.
    const response = await restarted.call('GET', `${PRACTICE}/export`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition'), /^attachment;.*\.json/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await response.json(), {
      version: 2, eventFields: ['elapsedMs', 'status', 'data1', 'data2', 'bar', 'result', 'scoreMs', 'expected'], idleGapMs: 30000,
      takes: [{ id: take.id, pieceId: piece.id, title: piece.name, startedAt: take.startedAt, state: append.state, events: take.events.concat(append.events) }],
    });
    assert.equal((await getPractice(restarted, 'stats')).pieces[0].title, piece.name);
    const renewedAdmin = client(server.base);
    renewedAdmin.cookie = admin.cookie;
    assert.equal((await renewedAdmin.call('DELETE', '/api/admin/users/Levi')).status, 200);
    const recreated = await register(server.base, 'Levi', await invite(renewedAdmin));
    assert.deepEqual((await getPractice(recreated, 'export')).takes, []);
    for (const suffix of ['resume', 'stats', 'export']) {
      assert.equal((await client(server.base).call('GET', `${PRACTICE}/${suffix}`)).status, 401);
    }
  } finally { await server.stop(); }
});

test('practice validation rejects sequence gaps, mismatched identities and invalid evidence', async () => {
  const { base, stop } = await startServer();
  try {
    const user = await setup(base);
    const piece = await upload(user);
    const otherPiece = await upload(user, 'Other.mid');
    const audio = await upload(user, 'Audio.mp3', Buffer.from([1]));
    const on = [100, 0x9a, 60, 90, 2, 'wrong', null];
    const take = practiceTake(piece.id, { events: [on] });
    assert.equal((await postPractice(client(base), take)).status, 401);
    assert.equal((await postPractice(user, { ...take, accountId: 'do-not-accept' })).status, 409);
    assert.equal((await user.call('POST', PRACTICE, { json: take, headers: { origin: 'https://other.example.invalid' } })).status, 403);
    assert.equal((await user.call('POST', PRACTICE, { body: '{}', headers: { 'content-type': 'text/plain' } })).status, 415);
    assert.equal((await user.call('POST', PRACTICE, { body: Buffer.alloc(128 * 1024 + 1, 0x20), headers: { 'content-type': 'application/json' } })).status, 413);
    assert.equal((await postPractice(user, { ...take, pieceId: audio.id })).status, 404);
    assert.equal((await postPractice(user, { ...take, pieceId: '0123456789ab' })).status, 404);
    assert.equal((await postPractice(user, { ...take, seq: 1 })).status, 409);
    for (const patch of [
      { id: '../../bad' }, { id: `${take.id}\n` }, { pieceId: `${piece.id}\n` }, { startedAt: -1 }, { seq: 0.5 },
      { state: { ...take.state, bar: 0 } }, { state: { ...take.state, loop: [4, 2] } },
      { state: { ...take.state, rate: 0.9 } }, { state: { ...take.state, hand: 'middle' } }, { state: { ...take.state, positionMs: -1 } },
      { events: [[100, 0xf0, 60, 1, 2, null, null]] }, { events: [[100, 0x90, 128, 1, 2, null, null]] },
      { events: [[100, 0x90, 60, 1, 2, 'unknown', null]] }, { events: [[100, 0xb0, 7, 127, 2, null, null]] },
      { events: [on, [99, 0x81, 60, 1, 2, null, null]] }, { events: Array.from({ length: 2049 }, () => on) },
      { events: [[100, 0x9a, 60, 90, 2, 'wrong', null, 'x']] }, { events: [[100, 0x9a, 60, 90, 2, 'wrong', null, 60]] },
      { events: [[100, 0x9a, 60, 90, 2, 'wrong', null, '60,,64']] }, { events: [[100, 0x9a, 60, 90, 2, 'wrong', null, '6'.repeat(65)]] },
      { context: 'no' }, { context: { version: 'v'.repeat(17) } },
      { context: { midi: Array.from({ length: 9 }, () => 'Eingang') } }, { context: { midi: ['x'.repeat(65)] } },
    ]) {
      assert.equal((await postPractice(user, { ...take, ...patch })).status, 400, Object.keys(patch).join('/'));
    }
    assert.deepEqual((await getPractice(user, 'export')).takes, []);
    assert.equal((await postPractice(user, take)).status, 200);
    assert.equal((await postPractice(user, { ...take, pieceId: otherPiece.id })).status, 409);
    assert.equal((await postPractice(user, { ...take, startedAt: take.startedAt + 1 })).status, 409);
    assert.equal((await postPractice(user, { ...take, state: { ...take.state, bar: 3 } })).status, 409);
    assert.equal((await postPractice(user, { ...take, seq: 2 })).status, 409);
    assert.equal((await postPractice(user, { ...take, seq: 1, events: [[99, 0x81, 60, 1, 2, null, null]] })).status, 400);
    assert.deepEqual((await getPractice(user, 'export')).takes[0].events, [on]);
    const detailed = practiceTake(piece.id, {
      events: [[100, 0x9a, 60, 90, 2, 'wrong', 1250, '60,64']],
      context: { version: 'v1.7.0', midi: ['Testpiano'] },
    });
    assert.equal((await postPractice(user, detailed)).status, 200);
    const saved = (await getPractice(user, 'export')).takes.find(entry => entry.id === detailed.id);
    assert.deepEqual(saved.events[0], [100, 0x9a, 60, 90, 2, 'wrong', 1250, '60,64']);
    assert.deepEqual(saved.context, { version: 'v1.7.0', midi: ['Testpiano'] });
  } finally { await stop(); }
});

const DIAGNOSTICS = '/api/diagnostics';
async function sessionAccount(user) {
  const response = await user.call('GET', '/api/session');
  assert.equal(response.status, 200);
  const { accountId } = await response.json();
  assert.match(accountId, /^[a-f0-9]{32}$/);
  return accountId;
}
const postDiagnostics = (user, accountId, events) => user.call('POST', DIAGNOSTICS, { json: { accountId, events } });

test('diagnostics require the authenticated immutable account ID', async () => {
  const { base, stop } = await startServer();
  try {
    const admin = await setup(base);
    const original = await register(base, 'SameName', await invite(admin));
    const originalId = await sessionAccount(original);
    const events = [{ type: 'error', message: 'first account' }];
    assert.equal((await postDiagnostics(original, originalId, events)).status, 200);
    assert.equal((await postDiagnostics(admin, originalId, events)).status, 401);
    assert.equal((await admin.call('DELETE', '/api/admin/users/SameName')).status, 200);
    const replacement = await register(base, 'SameName', await invite(admin));
    const replacementId = await sessionAccount(replacement);
    assert.notEqual(replacementId, originalId);
    assert.equal((await postDiagnostics(replacement, originalId, events)).status, 401);
    assert.equal((await postDiagnostics(replacement, undefined, events)).status, 400);
    assert.deepEqual(await (await replacement.call('GET', DIAGNOSTICS)).json(), { events: [] });
    assert.equal((await postDiagnostics(replacement, replacementId, [{ type: 'audio' }])).status, 200);
  } finally { await stop(); }
});

test('diagnostics accept the practice wait-reset and midi-drop evidence', async () => {
  const { base, stop } = await startServer();
  try {
    const user = await setup(base);
    const accountId = await sessionAccount(user);
    const events = [
      { type: 'wait-reset', detail: '{"from":"scrub","adopted":true,"fresh":1}' },
      { type: 'midi-drop', detail: '{"reason":"hidden","pitch":60,"port":"Piaggero"}' },
    ];
    assert.equal((await postDiagnostics(user, accountId, events)).status, 200);
    assert.deepEqual((await (await user.call('GET', DIAGNOSTICS)).json()).events
      .map(event => [event.type, event.message, event.detail]),
      [['wait-reset', null, events[0].detail], ['midi-drop', null, events[1].detail]]);
    assert.equal((await postDiagnostics(user, accountId, [{ type: 'wait-resett' }])).status, 400,
      'unknown practice evidence types still fail closed');
  } finally { await stop(); }
});

test('diagnostics are validated, capped, private per account and survive restarts', async () => {
  let server = await startServer({ diagnosticsCapBytes: 2048 });
  try {
    const user = await setup(server.base);
    const accountId = await sessionAccount(user);
    assert.equal((await client(server.base).call('POST', '/api/diagnostics', { json: { events: [{ type: 'error', message: 'x' }] } })).status, 401);
    for (const body of [
      {}, { events: [] }, { events: 'x' }, { events: [{ type: 'unknown' }] },
      { events: [{ type: 'error', message: 'x'.repeat(301) }] },
      { events: [{ type: 'error', detail: 'x'.repeat(1001) }] },
      { events: Array.from({ length: 33 }, () => ({ type: 'error' })) },
    ]) {
      assert.equal((await user.call('POST', DIAGNOSTICS, { json: { accountId, ...body } })).status, 400, JSON.stringify(body).slice(0, 60));
    }
    const batch = type => ({ type, message: `m-${type}`, detail: '{"p":1}' });
    assert.equal((await postDiagnostics(user, accountId, [batch('error'), batch('midi-state')])).status, 200);
    const own = await (await user.call('GET', '/api/diagnostics')).json();
    assert.deepEqual(own.events.map(event => [event.type, event.message, event.detail]),
      [['error', 'm-error', '{"p":1}'], ['midi-state', 'm-midi-state', '{"p":1}']]);
    const other = await register(server.base, 'Zweitkonto', await invite(user));
    assert.deepEqual((await (await other.call('GET', '/api/diagnostics')).json()).events, []);
    // Fill past the 2 KiB cap: the oldest lines are dropped, the account stays bounded.
    for (let round = 0; round < 6; round++) {
      assert.equal((await postDiagnostics(user, accountId, [
        { type: 'error', message: `fill-${round}-${'y'.repeat(280)}` },
        { type: 'error', message: `round-${round}-${'x'.repeat(280)}` },
      ])).status, 200);
    }
    let trimmed = await (await user.call('GET', '/api/diagnostics')).json();
    assert.ok(trimmed.events.length < 8, `expected trimming, got ${trimmed.events.length} events`);
    assert.ok(trimmed.events.at(-1).message.startsWith('round-5'));
    const cookie = user.cookie;
    await server.stop({ keep: true });
    server = await startServer({ dataDir: server.dataDir, allowSetup: false, diagnosticsCapBytes: 2048 });
    const after = client(server.base);
    after.cookie = cookie;
    const persisted = await (await after.call('GET', '/api/diagnostics')).json();
    assert.ok(persisted.events.at(-1).message.startsWith('round-5'));
  } finally { await server.stop(); }
});

test('diagnostic storage counts UTF-8 bytes and the final newline at the exact cap', async () => {
  const at = '2026-03-01T22:59:55.000Z';
  const earlier = { at, type: 'error', message: '鍵'.repeat(12), detail: '第一' };
  const latest = { at, type: 'error', message: '鍵'.repeat(12), detail: '第二' };
  const line = event => `${JSON.stringify(event)}\n`;
  const diagnosticsCapBytes = Buffer.byteLength(line(earlier) + line(latest)) - 1;
  const { base, dataDir, stop } = await startServer({ diagnosticsCapBytes });
  try {
    const user = await setup(base);
    const accountId = await sessionAccount(user);
    const logfile = path.join(dataDir, 'diagnostics', `${accountId}.jsonl`);
    await postDiagnostics(user, accountId, [earlier]);
    assert.equal((await postDiagnostics(user, accountId, [latest])).status, 200);
    assert.equal(readFileSync(logfile, 'utf8'), line(latest));
    assert.equal((await postDiagnostics(user, accountId, [earlier, latest])).status, 200);
    assert.equal(readFileSync(logfile, 'utf8'), line(latest), 'an oversized incoming batch is trimmed too');
    const exact = { ...latest, detail: `${latest.detail}${'x'.repeat(diagnosticsCapBytes - Buffer.byteLength(line(latest)))}` };
    assert.equal((await postDiagnostics(user, accountId, [exact])).status, 200);
    assert.equal(readFileSync(logfile).length, diagnosticsCapBytes, 'an exactly fitting event is retained');
    assert.equal((await postDiagnostics(user, accountId, [{ ...exact, detail: `${exact.detail}x` }])).status, 200);
    assert.equal(readFileSync(logfile, 'utf8'), line(exact), 'one nonfitting event does not evict already retained evidence');
  } finally { await stop(); }
});

test('retiring an account archives its private files without changing active accounts or backups', async () => {
  let server = await startServer();
  const { dataDir } = server;
  try {
    const admin = await setup(server.base);
    const user = await register(server.base, 'Retiring', await invite(admin));
    const [adminId, userId] = await Promise.all([sessionAccount(admin), sessionAccount(user)]);
    const track = (name, pitch) => {
      const body = Buffer.from([0, 0xff, 3, name.length, ...Buffer.from(name), 0, 0x90, pitch, 80,
        96, 0x80, pitch, 0, 0, 0x90, pitch + 2, 80, 96, 0x80, pitch + 2, 0, 0, 0xff, 0x2f, 0]);
      return Buffer.concat([Buffer.from([77, 84, 114, 107, 0, 0, 0, body.length]), body]);
    };
    const labelled = Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96]),
      track('Right Hand', 60), track('Left Hand', 48)]);
    const piece = await upload(admin, 'Probe.mid', labelled);
    const fingering = `/api/music/${piece.id}/fingering`;
    assert.equal((await user.call('POST', fingering, { json: { index: 0, finger: 4 } })).status, 200);
    assert.equal((await admin.call('POST', fingering, { json: { index: 1, finger: 3 } })).status, 200);
    const take = practiceTake(piece.id, { events: [[0, 0x90, 60, 90, 2, 'wrong', null]] });
    assert.equal((await postPractice(user, take)).status, 200);
    assert.equal((await postPractice(admin, take)).status, 200);
    assert.equal((await postDiagnostics(user, userId, [{ type: 'error', message: 'retiring' }])).status, 200);
    assert.equal((await postDiagnostics(admin, adminId, [{ type: 'error', message: 'active' }])).status, 200);
    const practiceFile = id => path.join(dataDir, 'practice', id, `${take.id}.json`);
    const diagnosticsFile = id => path.join(dataDir, 'diagnostics', `${id}.jsonl`);
    const ownTake = readFileSync(practiceFile(userId));
    const ownDiagnostics = readFileSync(diagnosticsFile(userId));
    const backup = path.join(dataDir, 'backup');
    mkdirSync(backup);
    const backupFile = path.join(backup, `${userId}.jsonl`);
    writeFileSync(backupFile, ownDiagnostics);
    const archived = path.join(dataDir, 'retired-accounts', userId);
    assert.equal((await admin.call('DELETE', '/api/admin/users/Retiring')).status, 200);
    assert.equal(existsSync(path.dirname(practiceFile(userId))), false);
    assert.equal(existsSync(diagnosticsFile(userId)), false);
    assert.deepEqual(readFileSync(path.join(archived, 'practice', `${take.id}.json`)), ownTake);
    assert.deepEqual(readFileSync(path.join(archived, 'diagnostics.jsonl')), ownDiagnostics);
    assert.deepEqual(readFileSync(backupFile), ownDiagnostics);
    assert.deepEqual(JSON.parse(readFileSync(path.join(archived, 'fingers.json'), 'utf8')),
      { [userId]: { [piece.id]: { 0: 4 } } });
    assert.deepEqual(JSON.parse(readFileSync(path.join(dataDir, 'fingers.json'), 'utf8')),
      { [adminId]: { [piece.id]: { 1: 3 } } });
    assert.equal(existsSync(practiceFile(adminId)), true);
    assert.match(readFileSync(diagnosticsFile(adminId), 'utf8'), /active/);
    assert.equal((await user.call('GET', DIAGNOSTICS)).status, 401);
    assert.equal((await user.call('GET', `${PRACTICE}/export`)).status, 401);
    assert.equal((await admin.call('GET', `/retired-accounts/${userId}/diagnostics.jsonl`)).status, 404);
    await server.stop({ keep: true });
    server = await startServer({ dataDir, allowSetup: false });
    assert.equal((await fetch(`${server.base}/api/health`)).status, 200);
    const replacement = await register(server.base, 'Retiring', await invite(Object.assign(client(server.base), { cookie: admin.cookie })));
    assert.deepEqual((await getPractice(replacement, 'export')).takes, []);
    assert.deepEqual(await (await replacement.call('GET', DIAGNOSTICS)).json(), { events: [] });
    assert.deepEqual(readFileSync(path.join(archived, 'diagnostics.jsonl')), ownDiagnostics);
    assert.deepEqual(readFileSync(path.join(archived, 'fingers.json'), 'utf8'),
      JSON.stringify({ [userId]: { [piece.id]: { 0: 4 } } }));
  } finally { await server.stop(); }
});

test('account retirement drains in-flight practice and diagnostics commits', { timeout: 10000 }, async t => {
  const { base, dataDir, stop } = await startServer();
  const files = require('node:fs/promises');
  const { syncBuiltinESMExports } = require('node:module');
  const { setTimeout: delay } = require('node:timers/promises');
  const writes = [];
  const release = Promise.withResolvers();
  let deletion;
  let rename;
  try {
    const admin = await setup(base);
    const user = await register(base, 'Retiring', await invite(admin));
    const accountId = await sessionAccount(user);
    const piece = await upload(admin);
    const take = practiceTake(piece.id, { events: [[0, 0x90, 60, 90, 2, 'wrong', null]] });
    const practiceFile = path.join(dataDir, 'practice', accountId, `${take.id}.json`);
    const diagnosticsFile = path.join(dataDir, 'diagnostics', `${accountId}.jsonl`);
    const practiceEntered = Promise.withResolvers(), diagnosticsEntered = Promise.withResolvers(), revoked = Promise.withResolvers();
    const original = files.rename;
    rename = t.mock.method(files, 'rename', async (from, to) => {
      if (to === practiceFile || to === diagnosticsFile) {
        (to === practiceFile ? practiceEntered : diagnosticsEntered).resolve();
        await release.promise;
      }
      await original(from, to);
      if (to === path.join(dataDir, 'users.json')) revoked.resolve();
    });
    syncBuiltinESMExports();
    writes.push(postPractice(user, take), postDiagnostics(user, accountId, [{ type: 'error', message: 'in flight' }]));
    await Promise.all([practiceEntered.promise, diagnosticsEntered.promise]);
    deletion = admin.call('DELETE', '/api/admin/users/Retiring');
    await revoked.promise;
    assert.equal((await (await user.call('GET', '/api/session')).json()).authed, false);
    assert.equal(await Promise.race([deletion.then(() => 'early'), delay(100, 'draining')]), 'draining');
    release.resolve();
    const saved = await Promise.all(writes);
    assert.deepEqual(saved.map(response => response.status), [200, 200]);
    assert.equal((await deletion).status, 200);
    const archive = path.join(dataDir, 'retired-accounts', accountId);
    assert.equal(existsSync(practiceFile), false);
    assert.equal(existsSync(diagnosticsFile), false);
    assert.equal(JSON.parse(readFileSync(path.join(archive, 'practice', `${take.id}.json`))).id, take.id);
    assert.equal(JSON.parse(readFileSync(path.join(archive, 'diagnostics.jsonl'))).message, 'in flight');
  } finally {
    release.resolve();
    await Promise.allSettled([...writes, deletion]);
    rename?.mock.restore();
    syncBuiltinESMExports();
    await stop();
  }
});

test('account retirement resumes a partially archived operation on restart', async () => {
  let server = await startServer();
  const { dataDir } = server;
  try {
    const admin = await setup(server.base);
    const user = await register(server.base, 'Retiring', await invite(admin));
    const userId = await sessionAccount(user);
    const piece = await upload(admin);
    const take = practiceTake(piece.id);
    assert.equal((await postPractice(user, take)).status, 200);
    assert.equal((await postDiagnostics(user, userId, [{ type: 'error', message: 'private' }])).status, 200);
    const archive = path.join(dataDir, 'retired-accounts', userId);
    const activeLog = path.join(dataDir, 'diagnostics', `${userId}.jsonl`);
    const logBytes = readFileSync(activeLog);
    // A conflicting destination cannot silently replace retained bytes.
    mkdirSync(archive, { recursive: true });
    const blocked = path.join(archive, 'diagnostics.jsonl');
    writeFileSync(blocked, 'operator file');
    const response = await admin.call('DELETE', '/api/admin/users/Retiring');
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { archivePending: true });
    assert.equal((await user.call('GET', DIAGNOSTICS)).status, 401);
    assert.equal(existsSync(path.join(archive, 'practice', `${take.id}.json`)), true);
    assert.deepEqual(readFileSync(activeLog), logBytes);
    assert.equal(readFileSync(blocked, 'utf8'), 'operator file');
    await server.stop({ keep: true });
    renameSync(blocked, path.join(archive, 'operator-preserved'));
    server = await startServer({ dataDir, allowSetup: false });
    assert.equal((await fetch(`${server.base}/api/health`)).status, 200);
    assert.equal(existsSync(activeLog), false);
    assert.deepEqual(readFileSync(blocked), logBytes);
    assert.equal(readFileSync(path.join(archive, 'operator-preserved'), 'utf8'), 'operator file');
  } finally { await server.stop(); }
});

test('a missing committed practice file fails closed without accepting a replacement take', async () => {
  const { base, dataDir, stop } = await startServer();
  try {
    const user = await setup(base);
    const piece = await upload(user);
    const take = practiceTake(piece.id, { events: [[100, 0x90, 60, 90, 2, 'wrong', null]] });
    assert.equal((await postPractice(user, take)).status, 200);
    const store = path.join(dataDir, 'practice');
    const [account] = readdirSync(store);
    const file = path.join(store, account, `${take.id}.json`);
    renameSync(file, `${file}.saved`);
    assert.equal((await user.call('GET', `${PRACTICE}/export`)).status, 500);
    assert.equal((await postPractice(user, take)).status, 500);
    assert.equal(existsSync(file), false);
    renameSync(`${file}.saved`, file);
    const append = { ...take, seq: 1, events: [[200, 0x80, 60, 0, 2, null, null]] };
    assert.equal((await postPractice(user, append)).status, 200);
    assert.deepEqual((await getPractice(user, 'export')).takes[0].events, take.events.concat(append.events));
  } finally { await stop(); }
});

test('a practice-only installation cannot be reinitialized after losing its accounts', async () => {
  let server = await startServer();
  const { dataDir } = server;
  try {
    const user = await setup(server.base);
    const piece = await upload(user);
    assert.equal((await postPractice(user, practiceTake(piece.id))).status, 200);
    assert.equal((await user.call('DELETE', `/api/music/${piece.id}`)).status, 200);
    await server.stop({ keep: true });
    const users = path.join(dataDir, 'users.json');
    renameSync(users, `${users}.saved`);
    server = await startServer({ dataDir });
    const signedOut = client(server.base);
    assert.equal((await signedOut.call('GET', '/api/health')).status, 503);
    assert.equal((await signedOut.call('POST', '/api/setup', { json: { username: 'Admin', key: ADMIN_KEY } })).status, 503);
    assert.equal(existsSync(users), false);
  } finally { await server.stop(); }
});

test('a take that exceeds its disk limit keeps its last accepted evidence', async () => {
  const { base, stop } = await startServer();
  try {
    const user = await setup(base);
    const piece = await upload(user);
    const take = practiceTake(piece.id);
    const batchSize = 2048;
    let accepted = 0;
    let rejected;
    for (let seq = 0; seq < 32; seq++) {
      const batch = { ...take, seq, events: Array.from({ length: batchSize }, (_, index) => [
        100000000 + seq * batchSize + index, 0x9f, 60, 127, 1234, 'advance', 100000000 + index,
      ]) };
      const response = await postPractice(user, batch);
      if (response.status === 507) {
        assert.equal((await response.json()).code, 'practice_take_full');
        rejected = batch;
        break;
      }
      assert.equal(response.status, 200);
      accepted += batchSize;
    }
    assert.ok(accepted > 0);
    assert.ok(rejected, 'A take may not grow indefinitely');
    const exported = (await getPractice(user, 'export')).takes[0].events;
    assert.equal(exported.length, accepted);
    assert.equal(exported.at(-1)[0], 100000000 + accepted - 1);
    assert.equal((await postPractice(user, { ...rejected, events: [] })).status, 200);
    const firstElapsed = rejected.events[0][0];
    const next = practiceTake(piece.id, { startedAt: take.startedAt + firstElapsed, continuedFrom: take.id,
      events: rejected.events.map(([elapsed, ...midi]) => [elapsed - firstElapsed, ...midi]) });
    assert.equal((await postPractice(user, next)).status, 200);
    const [stats] = (await getPractice(user, 'stats')).pieces;
    assert.equal(stats.notes, accepted + batchSize);
    assert.equal(stats.activeMs, accepted + batchSize - 1);
    assert.equal((await getPractice(user, 'export')).takes[0].continuedFrom, take.id);
  } finally { await stop(); }
});

test('account quota recovery clears only the explicitly exported snapshot and rejects stale writes', async () => {
  let server = await startServer();
  const { dataDir } = server;
  try {
    const user = await setup(server.base);
    const other = await register(server.base, 'Levi', await invite(user));
    const piece = await upload(user);
    const pitchSet = Array.from({ length: 128 }, (_, pitch) => pitch).join(',');
    const events = Array.from({ length: 240 }, (_, i) => [i, 0x90, 60, 90, 2, 'waiting', 1250, pitchSet]);
    const first = practiceTake(piece.id, { events });
    assert.equal((await postPractice(other, first)).status, 200);
    assert.equal((await postPractice(user, first)).status, 200);
    const exportResponse = () => user.call('GET', `${PRACTICE}/export`);
    const earlier = await exportResponse();
    const staleRevision = earlier.headers.get('etag');
    assert.ok(staleRevision);
    await earlier.arrayBuffer();
    let quota;
    for (let i = 0; i < 250; i++) {
      quota = await postPractice(user, practiceTake(piece.id, { events }));
      if (quota.status !== 200) break;
    }
    assert.equal(quota.status, 507);
    assert.equal((await quota.json()).code, 'practice_account_full');
    const clear = (revision, accountId = user.practiceAccountId) => user.call('POST', `${PRACTICE}/clear`, { json: { accountId, revision } });
    assert.equal((await clear(staleRevision)).status, 412, 'new evidence invalidates an earlier export');
    const latest = await exportResponse();
    const revision = latest.headers.get('etag');
    assert.ok((await latest.json()).takes.length > 1);
    assert.equal((await clear(revision, other.practiceAccountId)).status, 409);
    const cleared = await clear(revision);
    assert.equal(cleared.status, 200);
    const { generation } = await cleared.json();
    assert.ok(generation);
    assert.deepEqual((await getPractice(user, 'export')).takes, []);
    assert.equal((await getPractice(other, 'export')).takes.length, 1);
    await server.stop({ keep: true });
    server = await startServer({ dataDir, allowSetup: false });
    const reopened = client(server.base);
    reopened.cookie = user.cookie;
    assert.equal((await getPractice(reopened, 'resume')).generation, generation);
    assert.equal((await postPractice(reopened, first)).status, 409);
    const newTake = practiceTake(piece.id, { generation, events });
    assert.equal((await postPractice(reopened, newTake)).status, 200);
    assert.deepEqual((await getPractice(reopened, 'export')).takes.map(({ id }) => id), [newTake.id]);
  } finally { await server.stop(); }
});
