// Run after npm run build: node --test tests/hosted.browser.cjs
// Requires Playwright (resolvable via NODE_PATH if installed outside the project)
// and Chromium (playwright install chromium, or set CHROMIUM_EXECUTABLE_PATH).
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const http = require('node:http');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { after, before, test } = require('node:test');
const { chromium } = require('playwright');
const buildVersion = `v${require('../package.json').version}`;

const artifact = path.resolve(__dirname, '../dist/index.html');
const activeSession = { mode: 'hosted', authed: true, setup: false, username: 'fixture', role: 'user' };
const guestSession = { mode: 'hosted', authed: false, setup: false, username: null, role: null };
const empty = route => json(route, []);
let browser, server, origin;

before(async () => {
  const html = await readFile(artifact, 'utf8');
  assert.match(html, /<html lang="de">/, 'offline shell must not carry the hosted marker');
  const hosted = html.replace('<html lang="de">', '<html lang="de" data-hosted="1">');
  server = http.createServer((req, res) => {
    if (req.url === '/') res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(hosted);
    else res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function pageFor(t, options) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(2000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, [], 'no uncaught browser errors');
  });
  return page;
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
const json = (route, value, status = 200) => route.fulfill({ json: value, status });
const practiceView = page => page.locator('main.app');

async function focused(page, locator) {
  await page.waitForFunction(selector => document.activeElement.matches(selector), locator);
}

test('hosted shell hides practice during delayed session and offers a retry after failure', async t => {
  const page = await pageFor(t);
  const started = deferred(), release = deferred();
  t.after(() => release.resolve());
  let requests = 0;
  await page.route('**/api/session', async route => {
    if (++requests === 1) {
      started.resolve();
      await release.promise;
      await json(route, { error: 'Offline' }, 503);
    } else await json(route, guestSession);
  });
  await page.goto(origin);
  await started.promise;
  try {
    assert.equal(await practiceView(page).isVisible(), false, 'no pre-session practice flash');
    await page.getByText('Sitzung wird geprüft …', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'MIDI öffnen' }).count(), 0);
  } finally { release.resolve(); }
  await page.getByRole('alert').getByText(/Sitzung konnte nicht geprüft werden/).waitFor();
  assert.equal(await practiceView(page).isVisible(), false);
  await focused(page, '#retry-session');
  await page.keyboard.press('Enter');
  await page.getByLabel('Benutzername').waitFor();
  await focused(page, '#login-user');
  assert.equal(await page.locator('.gate form').count(), 1);
  assert.equal(await practiceView(page).isVisible(), false);
});

test('hosted HTML presents only the loading gate without JavaScript', async t => {
  const page = await pageFor(t, { javaScriptEnabled: false });
  await page.goto(origin);
  await page.getByText('Sitzung wird geprüft …', { exact: true }).waitFor();
  await page.locator('#hosted-gate').getByText(buildVersion, { exact: true }).waitFor();
  assert.equal(await practiceView(page).isVisible(), false);
});

test('standalone file opens practice without a session request at 390px', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 844 } });
  const sessionRequests = [];
  page.on('request', request => { if (request.url().endsWith('/api/session')) sessionRequests.push(request.url()); });
  await page.goto(pathToFileURL(artifact).href);
  await page.getByRole('button', { name: 'MIDI öffnen' }).waitFor();
  await page.locator('#file').setInputFiles({ name: 'Offline.mid', mimeType: 'audio/midi', buffer: midi(65) });
  await currentTitle(page, 'Offline').waitFor();
  assert.deepEqual(sessionRequests, []);
  assert.equal(await page.locator('html').getAttribute('data-hosted'), null);
  assert.equal(await page.locator('.gate:visible').count(), 0);
});

const piece = (id, name, extra = {}) => ({
  id, name, kind: 'midi', bytes: 42, uploadedBy: 'fixture', uploadedAt: '2025-02-01T10:00:00Z', ...extra,
});

// Two isolated synthetic attacks, with a long interval for transport checks.
function midi(pitch) {
  const track = [0, 0x90, pitch, 80, 48, 0x80, pitch, 0,
    0x8e, 0x50, 0x90, pitch + 2, 80, 48, 0x80, pitch + 2, 0, 0, 0xff, 0x2f, 0];
  return Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96,
    77, 84, 114, 107, 0, 0, 0, track.length, ...track]);
}
const midiFile = (route, body) => route.fulfill({ contentType: 'audio/midi', body });
const tileButton = (page, name) => page.getByRole('button', { name: `${name} üben`, exact: true });
const back = page => page.getByRole('button', { name: '← Katalog', exact: true });
const currentTitle = (page, name) => practiceView(page).getByRole('heading', { name, exact: true });

async function catalogue(page, items, recordPlay = async route => json(route, { ok: true })) {
  await page.route('**/api/session', route => json(route, activeSession));
  await page.route('**/api/music', route => json(route, items));
  await page.route('**/api/recent', empty);
  await page.route('**/api/plays', recordPlay);
}

test('malformed MIDI after a successful score stays in catalogue without a play record', async t => {
  const page = await pageFor(t);
  const recorded = [];
  await catalogue(page, [piece('valid', 'Gültig'), piece('bad', 'Defekt')], route => {
    recorded.push(route.request().postDataJSON().id);
    return json(route, { ok: true });
  });
  await page.route('**/api/music/valid/file', route => midiFile(route, midi(65)));
  await page.route('**/api/music/bad/file', route => midiFile(route, Buffer.from('not MIDI')));
  await page.goto(origin);
  await tileButton(page, 'Gültig').click();
  await currentTitle(page, 'Gültig').waitFor();
  await back(page).click();
  await tileButton(page, 'Defekt').click();
  await page.getByRole('status').getByText(/Defekt.*Datei nicht geöffnet/).waitFor();
  assert.equal(await practiceView(page).isVisible(), false);
  assert.equal(await practiceView(page).locator('#piece-title').textContent(), '');
  assert.deepEqual(recorded, ['valid']);
});

test('a failed MIDI download reports its tile and never records a play', async t => {
  const page = await pageFor(t);
  const recorded = [];
  await catalogue(page, [piece('missing', 'Fehlt')], route => {
    recorded.push(route.request().postDataJSON().id);
    return json(route, { ok: true });
  });
  await page.route('**/api/music/missing/file', route => route.fulfill({ status: 404 }));
  await page.goto(origin);
  await tileButton(page, 'Fehlt').click();
  await page.getByRole('status').getByText(/Fehlt.*HTTP 404/).waitFor();
  assert.equal(await practiceView(page).isVisible(), false);
  assert.deepEqual(recorded, []);
});

test('practice is visible before a delayed or failed play-history write finishes', async t => {
  const page = await pageFor(t);
  const started = deferred(), release = deferred();
  t.after(() => release.resolve());
  await catalogue(page, [piece('valid', 'Gültig')], async route => {
    started.resolve();
    await release.promise;
    await json(route, { error: 'Offline' }, 503);
  });
  await page.route('**/api/music/valid/file', route => midiFile(route, midi(65)));
  await page.goto(origin);
  await tileButton(page, 'Gültig').click();
  await started.promise;
  try {
    await currentTitle(page, 'Gültig').waitFor();
    assert.equal(await page.getByRole('button', { name: 'MIDI öffnen' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Demo öffnen' }).count(), 0);
  } finally { release.resolve(); }
  await back(page).click();
  await tileButton(page, 'Gültig').waitFor();
});

test('latest MIDI choice wins even if an earlier download finishes later', async t => {
  const page = await pageFor(t);
  const slowStarted = deferred(), release = deferred();
  t.after(() => release.resolve());
  const recorded = [];
  await catalogue(page, [piece('slow', 'Langsam'), piece('fast', 'Schnell')], route => {
    recorded.push(route.request().postDataJSON().id);
    return json(route, { ok: true });
  });
  await page.route('**/api/music/slow/file', async route => {
    slowStarted.resolve();
    await release.promise;
    await midiFile(route, midi(68));
  });
  await page.route('**/api/music/fast/file', route => midiFile(route, midi(65)));
  await page.goto(origin);
  await tileButton(page, 'Langsam').click();
  await slowStarted.promise;
  await tileButton(page, 'Schnell').click();
  await currentTitle(page, 'Schnell').waitFor();
  const slowResponse = page.waitForResponse('**/api/music/slow/file');
  release.resolve();
  await (await slowResponse).finished();
  await back(page).click();
  await tileButton(page, 'Schnell').waitFor();
  assert.equal(await practiceView(page).isVisible(), false);
  assert.deepEqual(recorded, ['fast']);
});

test('back stops tempo immediately instead of running the hidden practice view', async t => {
  const page = await pageFor(t);
  await catalogue(page, [piece('valid', 'Gültig')]);
  await page.route('**/api/music/valid/file', route => midiFile(route, midi(65)));
  await page.goto(origin);
  await tileButton(page, 'Gültig').click();
  await page.getByRole('button', { name: 'Tempo', exact: true }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  const label = await back(page).evaluate(button => {
    button.click();
    return document.getElementById('play-label').textContent;
  });
  assert.equal(await practiceView(page).isVisible(), false);
  assert.equal(label, 'Start');
  const progress = page.locator('#progress');
  const position = await progress.getAttribute('value');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await progress.getAttribute('value'), position);
});

test('keyboard focus moves from the catalogue to practice and back to the originating tile', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 844 } });
  await catalogue(page, [piece('valid', 'Gültig')]);
  await page.route('**/api/music/valid/file', route => midiFile(route, midi(65)));
  await page.goto(origin);
  await focused(page, '.screen-head h2');
  await tileButton(page, 'Gültig').waitFor();
  for (const name of ['Hochladen', 'Übestatistik', 'Feedback', 'Abmelden', 'Gültig üben']) {
    await page.keyboard.press('Tab');
    assert.equal(await page.getByRole('button', { name, exact: true }).evaluate(button => button === document.activeElement), true, name);
  }
  await page.keyboard.press('Enter');
  await focused(page, '#piece-title');
  await page.keyboard.press('Tab');
  assert.equal(await back(page).evaluate(button => button === document.activeElement), true);
  const updated = page.waitForResponse('**/api/music');
  await page.keyboard.press('Enter');
  await (await updated).finished();
  await focused(page, '.tile[data-id="valid"] .tile-action');
  assert.equal(await practiceView(page).isVisible(), false);
});

// Three seconds of silent PCM, no music or external asset.
function silentWav() {
  const data = Buffer.alloc(44 + 48000);
  data.write('RIFF', 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(data.length - 44, 40);
  return data;
}

test('audio tile clicks start native playback without opening practice', async t => {
  const page = await pageFor(t);
  await catalogue(page, [piece('audio', 'Stille', { kind: 'audio' })]);
  await page.route('**/api/music/audio/file', route => route.fulfill({ contentType: 'audio/wav', body: silentWav() }));
  await page.goto(origin);
  const play = page.getByRole('button', { name: 'Stille anhören', exact: true });
  await play.click();
  await page.waitForFunction(() => {
    const audio = document.querySelector('.tile audio');
    return audio?.controls && !audio.paused && audio.currentTime > 0;
  }, null, { timeout: 2000 });
  assert.equal(await practiceView(page).isVisible(), false);
  await play.click();
  assert.equal(await page.locator('.tile audio').count(), 0);
});

test('native tile and delete buttons respond separately to keyboard', async t => {
  const page = await pageFor(t);
  await catalogue(page, [piece('audio', 'Stille', { kind: 'audio', canDelete: true })]);
  await page.route('**/api/music/audio/file', route => route.fulfill({ contentType: 'audio/wav', body: silentWav() }));
  await page.goto(origin);
  const play = page.getByRole('button', { name: 'Stille anhören', exact: true });
  assert.equal(await play.evaluate(button => button.tagName), 'BUTTON');
  await play.press('Space');
  const audio = page.locator('.tile audio');
  await audio.waitFor();
  const deleting = page.getByRole('button', { name: 'Löschen', exact: true });
  const dialog = page.waitForEvent('dialog');
  const press = deleting.press('Enter');
  await (await dialog).dismiss();
  await press;
  assert.equal(await audio.count(), 1, 'delete did not toggle playback');
});

test('key reset errors are announced inside the administration dialog', async t => {
  const page = await pageFor(t);
  await catalogue(page, []);
  await page.route('**/api/session', route => json(route, { ...activeSession, role: 'admin' }));
  await page.route('**/api/admin/invites', empty);
  await page.route('**/api/admin/users', route => json(route, [{ username: 'test-user', role: 'user' }]));
  await page.route('**/api/admin/users/test-user/reset-key', route => json(route, { error: 'Testfehler beim Zurücksetzen' }, 409));
  await page.goto(origin);
  await page.getByRole('button', { name: 'Verwaltung' }).click();
  const modal = page.getByRole('dialog');
  const confirm = page.waitForEvent('dialog');
  const resetting = modal.getByRole('button', { name: 'Neuer Schlüssel' }).click();
  await (await confirm).accept();
  await resetting;
  await modal.getByRole('alert').getByText(/Testfehler beim Zurücksetzen/).waitFor();
  assert.equal(await modal.locator('.key-reveal').count(), 0);
});

test('feedback labels its field and clears failed reporting on retry', async t => {
  const page = await pageFor(t);
  await catalogue(page, []);
  const release = deferred(), started = deferred();
  t.after(() => release.resolve());
  let requests = 0;
  await page.route('**/api/feedback', async route => {
    if (++requests === 1) return json(route, { error: 'Testfehler beim Senden' }, 503);
    started.resolve();
    await release.promise;
    return json(route, { ok: true });
  });
  await page.goto(origin);
  await page.getByRole('button', { name: 'Feedback' }).click();
  const modal = page.getByRole('dialog');
  const message = modal.getByLabel('Deine Nachricht');
  await message.fill('Test-Nachricht');
  const submit = modal.getByRole('button', { name: 'Abschicken' });
  await submit.click();
  await modal.getByText('Testfehler beim Senden').waitFor();
  assert.equal(await message.inputValue(), 'Test-Nachricht');
  await submit.click();
  await started.promise;
  assert.equal(await modal.getByText('Testfehler beim Senden').isVisible(), false);
  release.resolve();
  await modal.getByText('Danke! Dein Feedback ist angekommen.').waitFor();
  assert.equal(await message.inputValue(), '');
});

test('real loopback server saves only the successfully opened score to recents', async t => {
  const { createServer } = await import('../server/server.mjs');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'lps-browser-'));
  const local = createServer({ dataDir, allowSetup: true });
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => local.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${local.address().port}/`;
  const page = await pageFor(t, { viewport: { width: 390, height: 844 } });
  await fakeKeyboard(page);
  const servedHtml = await (await fetch(base)).text();
  assert.match(servedHtml, /<html\b[^>]*\bdata-hosted="1"/);
  await page.goto(base);
  await page.getByLabel('Benutzername').fill('BrowserTest');
  await page.locator('#hosted-gate').getByText(buildVersion, { exact: true }).waitFor();
  await page.getByLabel('Schlüssel', { exact: true }).fill(randomUUID());
  await page.getByRole('button', { name: 'Admin-Konto anlegen' }).click();
  await page.getByRole('heading', { name: 'Katalog', level: 2 }).waitFor();
  await page.locator('.screen-top').getByText(buildVersion, { exact: true }).waitFor();
  await page.locator('.screen input[type=file]').setInputFiles([
    { name: 'Gültig.mid', mimeType: 'audio/midi', buffer: midi(65) },
    { name: 'Defekt.mid', mimeType: 'audio/midi', buffer: Buffer.from('not MIDI') },
  ]);
  await tileButton(page, 'Gültig').click();
  await currentTitle(page, 'Gültig').waitFor();
  await back(page).click();
  await tileButton(page, 'Defekt').click();
  await page.getByRole('status').getByText(/Defekt.*Datei nicht geöffnet/).waitFor();
  await page.locator('.screen .tile-grid').first().getByRole('button', { name: 'Gültig üben' }).waitFor();
  const recent = await page.request.get(`${base}api/recent`);
  assert.equal(recent.ok(), true);
  assert.deepEqual((await recent.json()).map(item => item.name), ['Gültig']);

  // Two visits to one piece collapse into one piece row and one day row.
  for (const [visit, pitches] of [[0, [65, 67]], [1, [65]]]) {
    if (visit === 0) {
      await tileButton(page, 'Gültig').first().click();
      await page.getByRole('button', { name: 'MIDI verbinden' }).click();
      await page.getByText('2 MIDI-Eingänge verbunden').waitFor();
    } else await page.getByRole('button', { name: /Weiterüben.*Gültig/ }).click();
    await currentTitle(page, 'Gültig').waitFor();
    await page.evaluate(values => {
      for (const pitch of values) {
        window.testMidi([0x90, pitch, 83], true);
        window.testMidi([0x80, pitch, 0], true);
      }
    }, pitches);
    const saved = page.waitForResponse(response => response.url() === `${base}api/practice` && response.request().method() === 'POST');
    await back(page).click();
    assert.equal((await saved).status(), 200);
  }
  await page.getByRole('button', { name: 'Übestatistik', exact: true }).click();
  const stats = page.getByRole('dialog', { name: 'Übestatistik' });
  await stats.getByRole('heading', { name: 'Pro Stück' }).waitFor();
  assert.equal(await stats.getByText(/3 Anschläge/).count(), 2);
  const pendingDownload = page.waitForEvent('download');
  await stats.getByRole('link', { name: 'Übungsdaten exportieren (JSON)' }).click();
  const download = await pendingDownload;
  assert.equal(download.suggestedFilename(), 'practice-journal.json');
  const journal = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(journal.takes.length, 2);
  assert.deepEqual(journal.takes.flatMap(take => take.events).filter(event => (event[1] & 0xf0) === 0x90).map(event => event[7]),
    // The resumed take expects 67 where the fixture strikes 65: played ≠ expected, now provable.
     ['67', '65', '67'], 'wait mode journals what the app expected at each attack');
  assert.ok(journal.takes.every(take => take.context?.version === buildVersion));
  assert.ok(journal.takes.some(take => take.context?.midi?.includes('Testpiano')));
  assert.deepEqual(journal.takes.flatMap(take => take.events).filter(event => event[1] === 0x90).map(event => event[2]).sort(), [65, 65, 67]);
});

async function fakeKeyboard(page) {
  await page.addInitScript(() => {
    const make = id => ({ id, name: id, state: 'connected', onmidimessage: null });
    const input = make('Testpiano'), mirror = make('Spiegel');
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map([[input.id, input], [mirror.id, mirror]]) }) });
    window.testMidi = (data, both = false) => {
      input.onmidimessage({ data: new Uint8Array(data) });
      if (both) mirror.onmidimessage({ data: new Uint8Array(data) });
    };
  });
}

test('hosted takes capture real MIDI once and resume the chosen passage and settings', async t => {
  const page = await pageFor(t);
  await fakeKeyboard(page);
  const id = 'fixture-midi';
  const written = [];
  const diagnostics = [];
  await catalogue(page, [piece(id, 'Eigenes Stück')]);
  await page.route(`**/api/music/${id}/file`, route => midiFile(route, midi(65)));
  await page.route('**/api/practice/resume', route => json(route, { items: written.length ? [{ pieceId: id, title: 'Eigenes Stück', state: written.at(-1).state }] : [] }));
  await page.route('**/api/practice', route => {
    written.push(route.request().postDataJSON());
    return json(route, { ok: true });
  });
  await page.route('**/api/diagnostics', route => {
    diagnostics.push(...(route.request().postDataJSON().events ?? []));
    return json(route, { ok: true });
  });
  await page.goto(origin);
  await tileButton(page, 'Eigenes Stück').click();
  await page.getByRole('button', { name: 'MIDI verbinden' }).click();
  await page.getByText('2 MIDI-Eingänge verbunden').waitFor();
  // The browser batches diagnostics; the port inventory arrives with the next flush.
  await page.waitForResponse(response => response.url().endsWith('/api/diagnostics') && response.request().method() === 'POST', { timeout: 9000 });
  assert.ok(diagnostics.some(event => event.type === 'midi-state' && event.detail.includes('Testpiano')),
    'the port inventory reaches the diagnostics log');
  await page.getByRole('button', { name: 'Tempo', exact: true }).click();
  await page.getByRole('button', { name: '50 %', exact: true }).click();
  await page.getByRole('button', { name: 'Rechts', exact: true }).click();
  await page.getByRole('button', { name: 'Loop', exact: true }).click();
  await page.locator('#loop-to').fill('2');
  await page.locator('#loop-from').fill('2');
  await page.locator('#loop-from').press('Tab');
  await page.evaluate(() => {
    window.testMidi([0x92, 65, 81], true);
    window.testMidi([0x82, 65, 0], true);
    window.testMidi([0xb2, 64, 127], true);
  });
  await back(page).click();
  await page.getByRole('button', { name: /Weiterüben.*Eigenes Stück/ }).waitFor();
  assert.deepEqual(written.flatMap(batch => batch.events).map(event => event.slice(1, 4)), [[0x92, 65, 81], [0x82, 65, 0], [0xb2, 64, 127]]);
  assert.deepEqual(written.flatMap(batch => batch.events).map(event => [event.length, event[7]]),
    [[8, null], [8, null], [8, null]], 'tempo mode records no expectation, but the tuple carries the field');
  assert.deepEqual(written.at(-1).context, { version: buildVersion, midi: [] },
    'the take names the app version even when the keyboard connects after opening');
  assert.deepEqual(written.at(-1).state.loop, [2, 2]);
  assert.equal(written.at(-1).state.hand, 'right');
  assert.equal(written.at(-1).state.rate, 0.5);
  await page.reload();
  await page.getByRole('button', { name: /Weiterüben.*Eigenes Stück/ }).click();
  await currentTitle(page, 'Eigenes Stück').waitFor();
  assert.equal(await page.locator('#bar-number').inputValue(), '2');
  assert.equal(await page.locator('#loop-from').inputValue(), '2');
  assert.equal(await page.getByRole('button', { name: 'Rechts', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('button', { name: '50 %', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByRole('button', { name: 'Start', exact: true }).isVisible(), true);
  await back(page).click();
  await focused(page, '.practice-resume button');
});

test('Weiterüben uses the readable primary button colors and wraps on a phone', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 844 } });
  await catalogue(page, []);
  await page.route('**/api/practice/resume', route => json(route, { items: [{ pieceId: 'fixture',
    title: 'Eine lange MIDI-Aufnahme mit einem ausführlichen Namen für die schmale Katalogansicht', state: { loop: [2, 5], bar: 2 } }] }));
  await page.goto(origin);
  const resume = page.getByRole('button', { name: /^Weiterüben ·/ });
  const upload = page.getByRole('button', { name: 'Hochladen', exact: true });
  const colors = button => button.evaluate(node => {
    const { color, backgroundColor } = getComputedStyle(node);
    return { color, backgroundColor };
  });
  assert.deepEqual(await colors(resume), await colors(upload), 'resume text needs the same dark fill as upload');
  await upload.hover();
  const hoverColors = await colors(upload);
  await resume.hover();
  assert.deepEqual(await colors(resume), hoverColors);
  assert.equal(await resume.evaluate(button => button.scrollWidth <= button.clientWidth), true, 'long title must wrap inside the button');
});

test('hosted fingering is opt-in, follows both score views and reuses the piece result', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 844 } });
  let requests = 0;
  await catalogue(page, [piece('labelled', 'Eigenes Stück'), piece('unknown', 'Andere Datei')]);
  await page.route('**/api/music/labelled/file', route => midiFile(route, midi(65)));
  await page.route('**/api/music/unknown/file', route => midiFile(route, midi(65)));
  const overrides = {};
  await page.route('**/api/music/labelled/fingering', async route => {
    if (route.request().method() === 'POST') {
      const { index, finger } = route.request().postDataJSON();
      if (finger === null) delete overrides[index];
      else overrides[index] = finger;
      return json(route, { ok: true });
    }
    requests++;
    return json(route, { digits: '23', reason: null, overrides: { ...overrides } });
  });
  await page.route('**/api/music/unknown/fingering', route => json(route, { digits: null, reason: 'hands' }));
  await page.goto(origin);
  await tileButton(page, 'Eigenes Stück').click();
  const toggle = page.getByRole('button', { name: 'Fingersatz', exact: true });
  const numbers = page.locator('#score .fingering-number');
  await toggle.waitFor();
  assert.equal(await numbers.count(), 0);
  assert.equal(requests, 0);
  await toggle.click();
  await numbers.first().waitFor();
  assert.deepEqual(await numbers.allTextContents(), ['2', '3']);
  const keyDigits = page.locator('#keyboard text[data-digit]');
  const visibleDigits = () => keyDigits.evaluateAll(nodes => nodes.filter(node => node.textContent).map(node => node.textContent));
  assert.deepEqual(await visibleDigits(), ['2'], 'the cued target key carries its finger digit');
  await page.getByRole('button', { name: 'Zeilen', exact: true }).click();
  assert.deepEqual(await numbers.allTextContents(), ['2']);
  await page.locator('#bar-number').fill('6');
  await page.locator('#bar-number').press('Enter');
  assert.deepEqual(await numbers.allTextContents(), ['3']);
  await toggle.click();
  assert.equal(await numbers.count(), 0);
  assert.deepEqual(await visibleDigits(), []);
  await back(page).click();
  await tileButton(page, 'Eigenes Stück').click();
  await toggle.click();
  await numbers.first().waitFor();
  assert.equal(requests, 1);
  await back(page).click();
  await tileButton(page, 'Andere Datei').click();
  await toggle.click();
  await page.getByText(/eindeutig benannte Handspuren/).waitFor();
  assert.equal(await numbers.count(), 0);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await back(page).click();
  await tileButton(page, 'Eigenes Stück').click();
  await page.getByRole('button', { name: 'Fingersatz', exact: true }).click();
  await numbers.first().waitFor();
  const firstDigit = page.locator('#score .fingering-number[data-note="0"]');
  await firstDigit.click();
  const picker = page.locator('.finger-picker');
  await picker.waitFor();
  await picker.getByRole('button', { name: '4', exact: true }).click();
  await firstDigit.filter({ hasText: '4' }).waitFor();
  assert.equal(await firstDigit.getAttribute('class'), 'fingering-number is-custom');
  assert.deepEqual(await visibleDigits(), ['4']);
  await page.reload();
  await tileButton(page, 'Eigenes Stück').click();
  await page.getByRole('button', { name: 'Fingersatz', exact: true }).click();
  await page.locator('#score .fingering-number.is-custom').first().waitFor();
  assert.deepEqual(await visibleDigits(), ['4']);
  const restored = page.locator('#score .fingering-number[data-note="0"]');
  await restored.click();
  await picker.getByRole('button', { name: /Vorschlag/ }).click();
  await restored.filter({ hasText: '2' }).waitFor();
  assert.equal(await restored.getAttribute('class'), 'fingering-number');
  assert.deepEqual(await visibleDigits(), ['2']);
});

test('practice journal presents days and pieces, not sessions, with an explicit export', async t => {
  const page = await pageFor(t, { timezoneId: 'Europe/Berlin' });
  let tz;
  await catalogue(page, []);
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  await page.route('**/api/practice/stats?*', route => {
    tz = new URL(route.request().url()).searchParams.get('tz');
    return json(route, { idleGapMs: 30000, days: [{ day: '2026-12-29', notes: 12, activeMs: 61000 }],
      pieces: [{ pieceId: 'a', title: 'Eigenes Stück', notes: 12, activeMs: 61000, wrongBars: [{ bar: 2, count: 3 }] }] });
  });
  await page.route('**/api/practice/export', route => route.fulfill({ json: { version: 1, takes: [{ id: 'a' }] },
    headers: { 'content-disposition': 'attachment; filename="uebungsdaten.json"' } }));
  await page.goto(origin);
  await page.getByRole('button', { name: 'Übestatistik', exact: true }).click();
  const journal = page.getByRole('dialog', { name: 'Übestatistik' });
  await journal.getByRole('heading', { name: 'Pro Tag' }).waitFor();
  await journal.getByRole('heading', { name: 'Pro Stück' }).waitFor();
  await journal.getByText('29.12.2026', { exact: true }).waitFor();
  assert.equal(tz, 'Europe/Berlin');
  await journal.getByText('Eigenes Stück', { exact: false }).waitFor();
  await journal.getByText(/Takt 2.*3/).waitFor();
  const download = page.waitForEvent('download');
  await journal.getByRole('link', { name: 'Übungsdaten exportieren (JSON)' }).click();
  assert.equal((await download).suggestedFilename(), 'uebungsdaten.json');
});
