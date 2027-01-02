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
const activeSession = { mode: 'hosted', authed: true, setup: false, username: 'fixture', role: 'user', accountId: '4'.repeat(32) };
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

test('hosted catalogue opens without AbortSignal.timeout', async t => {
  const page = await pageFor(t);
  await page.addInitScript(() => { AbortSignal.timeout = undefined; });
  await catalogue(page, [piece('probe', 'Älterer Browser')]);
  await page.route('**/api/music/probe/file', route => midiFile(route, midi(65)));
  await page.route('**/api/profiles', route => json(route, { accountId: activeSession.accountId, slots: {} }));
  await page.goto(origin);
  await tileButton(page, 'Älterer Browser').click();
  await currentTitle(page, 'Älterer Browser').waitFor();
  await page.getByRole('button', { name: 'Profil 2', exact: true }).click();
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

test('opening a piece starts MIDI on the same tap even if the permission query is unavailable', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.addInitScript(() => {
    const port = { id: 'key', name: 'Testpiano', state: 'connected', onmidimessage: null };
    window.midiRequests = [];
    navigator.permissions.query = async () => { throw new TypeError('Unknown permission'); };
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async options => {
      const active = navigator.userActivation.isActive;
      window.midiRequests.push({ options, active });
      if (!active) throw new DOMException('Gesture required', 'NotAllowedError');
      return { inputs: new Map([[port.id, port]]) };
    } });
    window.playNote = () => port.onmidimessage({ data: Uint8Array.of(0x90, 65, 80) });
  });
  await catalogue(page, [piece('piano', 'Direkt spielen')]);
  await page.route('**/api/profiles', route => json(route, { accountId: activeSession.accountId, slots: {} }));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  await page.route('**/api/practice', route => json(route, { ok: true }));
  await page.route('**/api/diagnostics', route => json(route, { ok: true }));
  const started = deferred(), release = deferred();
  t.after(() => release.resolve());
  let first = true;
  await page.route('**/api/music/piano/file', async route => {
    if (first) {
      first = false;
      started.resolve();
      await release.promise;
    }
    await midiFile(route, midi(65));
  });

  const tile = tileButton(page, 'Direkt spielen');
  const requests = () => page.evaluate(() => window.midiRequests);
  const oneRequest = [{ options: { sysex: false }, active: true }];
  const play = async () => {
    await currentTitle(page, 'Direkt spielen').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Klavier freigeben' }).count(), 0);
    assert.equal(await page.locator('#midi-help').isVisible(), false);
    assert.equal(await page.locator('#midi-label').textContent(), 'Nicht verbunden');
    const tip = page.locator('#midi-status #midi-tip');
    assert.ok(await tip.isVisible(), 'the quiet hint sits next to the connection status');
    assert.equal(await tip.textContent(), 'Taste spielen');
    await page.evaluate(() => window.playNote());
    assert.equal(await page.locator('#midi-label').textContent(), 'Verbunden');
    assert.equal(await tip.isVisible(), false);
    assert.equal(await page.locator('#count').textContent(), '1 / 2');
    assert.equal(await page.locator('#drawer-aux').isVisible(), false, 'a single input needs no extra row');
    assert.equal(await page.locator('.drawer-foot').count(), 0);
  };
  await page.goto(origin);
  await tile.waitFor();
  assert.deepEqual(await requests(), [], 'the catalogue does not request access');
  await tile.tap();
  await started.promise;
  try { assert.deepEqual(await requests(), oneRequest, 'request access before the piece download resolves'); }
  finally { release.resolve(); }
  await play();
  await back(page).tap();
  await tile.tap();
  await currentTitle(page, 'Direkt spielen').waitFor();
  assert.deepEqual(await requests(), oneRequest, 'reopening reuses the already open MIDI access');
  await page.reload();
  await tile.tap();
  await play();
  assert.deepEqual(await requests(), oneRequest, 'a page reload still needs no separate button');
});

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
  for (const name of ['Datei hochladen', 'MIDI suchen', 'Übestatistik', 'Feedback', 'Abmelden', 'Gültig üben']) {
    await page.keyboard.press('Tab');
    assert.equal(await page.getByRole('button', { name, exact: true }).evaluate(control => control === document.activeElement), true, name);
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

test('library dialog keeps its controls visible while a long result list scrolls', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 560 }, hasTouch: true });
  await catalogue(page, []);
  await page.route(/\/api\/library\?q=Miniatur$/, route => json(route, Array.from({ length: 8 }, (_, index) => ({
    id: String(index + 1), title: `Miniatur ${index + 1}`, composer: 'Test', edition: 'Testausgabe', license: 'Public Domain',
    sourceUrl: `https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=${index + 1}`,
  }))));
  await page.goto(origin);
  await page.getByRole('button', { name: 'MIDI suchen' }).click();
  const dialog = page.getByRole('dialog', { name: 'MIDI suchen' });
  const input = dialog.getByRole('searchbox');
  await input.fill('Miniatur');
  await input.press('Enter');
  const results = dialog.getByRole('region', { name: 'Suchtreffer' });
  await results.getByText('Miniatur 8').waitFor();
  assert.ok(await results.evaluate(node => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop > 0;
  }));
  const close = dialog.getByRole('button', { name: 'Schließen' });
  for (const control of [input, close]) {
    const box = await control.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 560);
  }
  await page.setViewportSize({ width: 390, height: 160 });
  const reachable = await dialog.evaluate(node => {
    const pane = node.querySelector('.sheet-inner');
    pane.scrollTop = pane.scrollHeight;
    return pane.scrollTop > 0 && node.querySelector('.library-results').clientHeight > 0;
  });
  assert.ok(reachable, 'on a very short viewport the whole sheet scrolls');
  const closeBox = await close.boundingBox();
  assert.ok(closeBox && closeBox.y >= 0 && closeBox.y + closeBox.height <= 160);
  await close.tap();
  await dialog.waitFor({ state: 'detached' });
});

test('catalogue gives file upload and MIDI search the same visual weight on a phone', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 560 } });
  await catalogue(page, []);
  await page.goto(origin);
  const styles = name => page.getByRole('button', { name, exact: true }).evaluate(button => {
    const style = getComputedStyle(button);
    return [style.backgroundColor, style.color, style.borderColor, style.borderRadius, style.fontWeight, button.offsetHeight];
  });
  assert.deepEqual(await styles('MIDI suchen'), await styles('Datei hochladen'));
  assert.notDeepEqual(await styles('MIDI suchen'), await styles('Übestatistik'));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('library imports CC-licensed Mutopia editions and keeps archive-only sources openable', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 560 } });
  await catalogue(page, []);
  const sourceUrl = 'https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=656';
  const archiveUrl = 'https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=100';
  await page.route(/\/api\/library\?q=Lace$/, route => json(route, [
    { id: '656', title: 'Lace', provider: 'Mutopia', edition: 'Original composition', license: 'CC BY-SA 3.0', sourceUrl },
    { id: '100', title: 'French Suite no. 3', provider: 'Mutopia', edition: 'Bach-Gesellschaft', license: 'Public Domain',
      sourceOnly: true, sourceUrl: archiveUrl },
  ]));
  await page.route(/\/api\/library$/, route => json(route, { id: 'cc-1', name: 'Lace' }));
  await page.goto(origin);
  await page.getByRole('button', { name: 'MIDI suchen' }).click();
  const dialog = page.getByRole('dialog', { name: 'MIDI suchen' });
  const input = dialog.getByRole('searchbox');
  await input.fill('Lace');
  await input.press('Enter');
  await dialog.getByText('Lace', { exact: true }).waitFor();
  const cc = dialog.getByRole('listitem').filter({ has: page.getByText('Lace', { exact: true }) });
  await cc.getByText('CC BY-SA 3.0').waitFor();
  assert.equal(await cc.getByRole('link', { name: 'Notenblatt (PDF)' }).count(), 0);
  assert.equal(await cc.getByRole('link', { name: 'Quelle' }).getAttribute('href'), sourceUrl);
  const archive = dialog.getByRole('listitem').filter({ hasText: 'French Suite no. 3' });
  assert.equal(await archive.getByRole('link', { name: 'Quelle öffnen' }).getAttribute('href'), archiveUrl);
  assert.equal(await archive.getByRole('button', { name: 'Hinzufügen' }).count(), 0);
  await cc.getByRole('button', { name: 'Hinzufügen' }).click();
  await cc.getByText('Im Katalog', { exact: true }).waitFor();
});

test('a late announcement waits for the current dialog and shows plain text once', async t => {
  const page = await pageFor(t);
  await catalogue(page, []);
  const release = deferred(), started = deferred();
  t.after(() => release.resolve());
  let claims = 0;
  await page.route('**/api/announcement', async route => {
    assert.equal(route.request().method(), 'POST');
    if (++claims !== 1) return json(route, null);
    started.resolve();
    await release.promise;
    return json(route, { id: 'note', title: 'Neues Update', text: 'Erste Zeile\n\n<strong>Nur Text</strong>' });
  });
  await page.goto(origin);
  await page.getByRole('button', { name: 'MIDI suchen' }).click();
  const search = page.getByRole('dialog', { name: 'MIDI suchen' });
  const announcement = page.getByRole('dialog', { name: 'Neues Update' });
  await started.promise;
  const response = page.waitForResponse('**/api/announcement');
  release.resolve();
  await (await response).finished();
  assert.equal(await announcement.count(), 0);
  await search.getByRole('button', { name: 'Schließen' }).click();
  await announcement.getByText('<strong>Nur Text</strong>', { exact: false }).waitFor();
  assert.equal(await announcement.locator('strong').count(), 0);
  await announcement.getByRole('button', { name: 'Schließen' }).click();
  await announcement.waitFor({ state: 'detached' });
  const nextClaim = page.waitForResponse('**/api/announcement');
  await page.reload();
  assert.equal(await (await nextClaim).json(), null);
  await page.getByRole('button', { name: 'MIDI suchen' }).waitFor();
  assert.equal(await announcement.count(), 0);
});

test('library dialog protects the catalogue scroll position behind its backdrop', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 560 } });
  await catalogue(page, Array.from({ length: 20 }, (_, i) => piece(`item${i}`, `Übung ${i}`)));
  await page.goto(origin);
  await tileButton(page, 'Übung 19').waitFor();
  const launch = page.getByRole('button', { name: 'MIDI suchen' });
  await page.evaluate(() => scrollTo(0, 24));
  const start = await page.evaluate(() => scrollY);
  assert.ok(start > 0);
  await launch.click();
  await page.mouse.move(2, 4);
  await page.mouse.wheel(0, 450);
  const after = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(scrollY)))));
  assert.equal(after, start);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'MIDI suchen' }).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => scrollY), start);
  assert.equal(await launch.evaluate(node => node === document.activeElement), true);
});

test('library import reports a failure even if its dialog closes before the reply', async t => {
  const page = await pageFor(t);
  await catalogue(page, []);
  const started = deferred(), release = deferred();
  t.after(() => release.resolve());
  await page.route(/\/api\/library(?:\?q=Miniatur)?$/, async route => {
    if (route.request().method() === 'GET') return json(route, [{ id: '31', title: 'Miniatur' }]);
    started.resolve();
    await release.promise;
    return json(route, { error: 'Testfehler beim Import' }, 503);
  });
  await page.goto(origin);
  await page.getByRole('button', { name: 'MIDI suchen' }).click();
  const dialog = page.getByRole('dialog', { name: 'MIDI suchen' });
  const input = dialog.getByRole('searchbox');
  await input.fill('Miniatur');
  await input.press('Enter');
  await dialog.getByRole('button', { name: 'Hinzufügen' }).click();
  await started.promise;
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await dialog.waitFor({ state: 'detached' });
  release.resolve();
  await page.getByRole('status').getByText(/Miniatur.*Testfehler beim Import/).waitFor();
});

async function loopback(t, options) {
  const { createServer } = await import('../server/server.mjs');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'lps-browser-'));
  const local = createServer({ dataDir, allowSetup: true, ...options });
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => local.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  return `http://127.0.0.1:${local.address().port}/`;
}

test('real library search stays in its own dialog and imports without entering practice on a phone', async t => {
  const remote = 'https://www.mutopiaproject.org';
  const file = `${remote}/ftp/Test/mini`;
  const row = (id, name) => `<tr><td>Test</td><td><a href="cgibin/piece-info.cgi?id=${id}">${name}</a></td><td></td><td>Piano</td></tr>`;
  let downloadCount = 0;
  const base = await loopback(t, { libraryFetch: async input => {
    const url = new URL(input);
    if (url.pathname === '/piece-list.html') return new Response(`<table>${row(30, 'Miniatur')}${row(31, 'Miniatur ohne Blatt')}</table>`);
    if (url.pathname === '/cgibin/piece-info.cgi') return new Response(`<table>
      <tr><td><b>Instrument(s):</b> Piano</td><td><b>Source:</b> Breitkopf &amp; Härtel, 1890</td><td><b>Copyright:</b> Public Domain</td></tr>
      <tr><td><a href="${file}.mid">MIDI</a></td>
      ${url.searchParams.get('id') === '30' ? `<td><a href="${file}-a4.pdf">PDF</a></td>` : ''}</tr></table>`);
    assert.equal(url.href, `${file}.mid`);
    downloadCount++;
    return new Response(midi(65));
  } });
  const page = await pageFor(t, { viewport: { width: 390, height: 844 } });
  await page.context().route(`${file}-a4.pdf`, route => route.fulfill({ contentType: 'text/html', body: 'PDF fixture' }));
  await page.goto(base);
  await page.getByLabel('Benutzername').fill('LibraryTest');
  await page.getByLabel('Schlüssel', { exact: true }).fill(randomUUID());
  await page.getByRole('button', { name: 'Admin-Konto anlegen' }).click();
  const searchButton = page.getByRole('button', { name: 'MIDI suchen', exact: true });
  await searchButton.waitFor();
  assert.equal(await page.locator('.screen input[type=search]').count(), 0, 'home has no inline search');
  await searchButton.click();
  const dialog = page.getByRole('dialog', { name: 'MIDI suchen' });
  const input = dialog.getByRole('searchbox', { name: 'Stücktitel' });
  await input.waitFor();
  assert.equal(await input.evaluate(control => control === document.activeElement), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await searchButton.evaluate(control => control === document.activeElement), true);
  await page.keyboard.press('Enter');
  await input.fill('Miniatur');
  await input.press('Enter');
  const results = dialog.getByRole('region', { name: 'Suchtreffer' });
  const mainResult = results.getByRole('listitem').filter({ has: page.getByText('Miniatur', { exact: true }) });
  const withoutSheet = results.getByRole('listitem').filter({ hasText: 'Miniatur ohne Blatt' });
  await withoutSheet.getByRole('link', { name: 'Quelle' }).waitFor();
  assert.equal(await withoutSheet.getByRole('link', { name: 'Notenblatt (PDF)' }).count(), 0);
  const pdf = mainResult.getByRole('link', { name: 'Notenblatt (PDF)' });
  assert.equal(await pdf.getAttribute('href'), `${file}-a4.pdf`);
  assert.equal(await mainResult.getByRole('link', { name: 'Quelle' }).getAttribute('href'), `${remote}/cgibin/piece-info.cgi?id=30`);
  const popup = page.waitForEvent('popup');
  await pdf.click();
  const sheet = await popup;
  await sheet.getByText('PDF fixture').waitFor();
  await sheet.close();
  assert.equal(await input.inputValue(), 'Miniatur');
  assert.equal(downloadCount, 0);
  assert.deepEqual(await (await page.request.get(`${base}api/music`)).json(), []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  await mainResult.getByRole('button', { name: 'Hinzufügen' }).click();
  await mainResult.getByText('Im Katalog', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await searchButton.evaluate(control => control === document.activeElement), true);
  await tileButton(page, 'Miniatur').waitFor();
  const sourceLink = page.getByRole('link', { name: 'Mutopia · Public Domain' });
  assert.equal(await sourceLink.getAttribute('href'), `${remote}/cgibin/piece-info.cgi?id=30`);
  assert.equal(await sourceLink.getAttribute('title'), 'Breitkopf & Härtel, 1890');
  assert.equal(downloadCount, 1);
  assert.equal(await practiceView(page).isVisible(), false);
  assert.deepEqual(await (await page.request.get(`${base}api/recent`)).json(), []);
  await tileButton(page, 'Miniatur').click();
  await currentTitle(page, 'Miniatur').waitFor();
});

test('real loopback server saves only the successfully opened score to recents', async t => {
  const base = await loopback(t);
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
      await page.locator('#midi-box').waitFor();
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

test('real hosted journal saves a 128-pitch chord on exact retry and rejects a different signed-in account', async t => {
  const base = await loopback(t);
  const page = await pageFor(t);
  await fakeKeyboard(page);
  const adminKey = randomUUID();
  const call = (path, data) => page.request.post(`${base}api/${path}`, { data });
  assert.equal((await call('setup', { username: 'WideTest', key: adminKey })).status(), 200);
  const { key } = await (await call('admin/invites', { note: 'Synthetic account' })).json();
  await page.goto(base);
  const session = () => page.request.get(`${base}api/session`).then(response => response.json());
  const original = (await session()).accountId;
  const pitches = Array.from({ length: 128 }, (_, pitch) => pitch);
  const track = Buffer.from([...pitches.flatMap(pitch => [0, 0x90, pitch, 90]),
    ...pitches.flatMap((pitch, i) => [i === 0 ? 48 : 0, 0x80, pitch, 0]), 0, 0xff, 0x2f, 0]);
  const header = Buffer.from(midi(65).subarray(0, 22));
  header.writeUInt32BE(track.length, 18);
  await page.locator('.screen input[type=file]').setInputFiles({ name: 'Alle Töne.mid', mimeType: 'audio/midi', buffer: Buffer.concat([header, track]) });
  const packets = [];
  let outage = true;
  await page.route('**/api/practice', route => {
    packets.push(route.request().postDataJSON());
    if (!outage) return route.continue();
    outage = false;
    return json(route, { error: 'Testweise nicht verfügbar' }, 503);
  });
  await tileButton(page, 'Alle Töne').click();
  await page.locator('#midi-box').waitFor();
  const time = new Date();
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  const status = code => page.waitForResponse(response => response.url().endsWith('/api/practice') && response.status() === code, { timeout: 5000 });
  await page.evaluate(() => window.testMidi([0x90, 60, 81]));
  let rejected = status(503);
  await back(page).click();
  await rejected;
  await page.locator('.screen').getByText(/versucht es erneut/).waitFor();
  const saved = status(200);
  await page.clock.runFor(5000);
  await saved;
  assert.equal(packets[0].events[0][7], pitches.join(','));
  assert.equal(packets[0].accountId, original);
  assert.deepEqual(packets[1], packets[0]);
  const journal = () => page.request.get(`${base}api/practice/export`).then(response => response.json());
  assert.deepEqual((await journal()).takes[0].events, packets[0].events);

  await page.getByRole('button', { name: /Weiterüben.*Alle Töne/ }).click();
  await currentTitle(page, 'Alle Töne').waitFor();
  await page.evaluate(() => window.testMidi([0x90, 61, 81]));
  outage = true;
  rejected = status(503);
  await back(page).click();
  await rejected;
  await page.locator('.screen').getByText(/versucht es erneut/).waitFor();
  assert.equal((await call('register', { username: 'SecondTest', key })).status(), 200);
  assert.notEqual((await session()).accountId, original);
  const mismatch = status(409);
  await page.clock.runFor(5000);
  assert.equal((await (await mismatch).json()).code, 'practice_reload');
  assert.deepEqual(packets[3], packets[2]);
  assert.deepEqual((await journal()).takes, []);
  await page.clock.runFor(6000);
  assert.equal(packets.length, 4);
});

test('a practice-save retry stays out of the score and appears in the catalogue until saved', async t => {
  const base = await loopback(t);
  const page = await pageFor(t);
  await fakeKeyboard(page);
  assert.equal((await page.request.post(`${base}api/setup`, { data: { username: 'QuietSave', key: randomUUID() } })).status(), 200);
  await page.goto(base);
  await page.locator('.screen input[type=file]').setInputFiles({ name: 'Quiet.mid', mimeType: 'audio/midi', buffer: midi(65) });
  const packets = [];
  let outage = true;
  await page.route('**/api/practice', route => {
    packets.push(route.request().postDataJSON());
    return outage ? json(route, { error: 'Testweise nicht verfügbar' }, 503) : route.continue();
  });
  await tileButton(page, 'Quiet').click();
  await page.locator('#midi-box').waitFor();
  const time = new Date();
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  const warning = page.getByText(/Übungsdaten noch nicht gespeichert/);
  const response = code => page.waitForResponse(item => item.url() === `${base}api/practice` && item.status() === code);
  const before = await page.locator('#score').boundingBox();
  const failed = response(503);
  await page.evaluate(() => window.testMidi([0x90, 65, 81]));
  await page.clock.runFor(5000);
  await failed;
  await warning.first().waitFor({ state: 'attached' });
  assert.equal(await warning.filter({ visible: true }).count(), 0, 'no save warning interrupts practice');
  assert.deepEqual(await page.locator('#score').boundingBox(), before, 'the score does not reflow');

  const stillFailed = response(503);
  await back(page).click();
  await stillFailed;
  await page.locator('.screen').getByText(/versucht es erneut/).waitFor();
  outage = false;
  const saved = response(200);
  await page.clock.runFor(5000);
  await saved;
  await warning.first().waitFor({ state: 'hidden' });
  assert.deepEqual(packets, [packets[0], packets[0], packets[0]], 'the same unsaved batch is retried');
  const journal = await (await page.request.get(`${base}api/practice/export`)).json();
  assert.deepEqual(journal.takes[0].events, packets[0].events);
});

test('hosted exit immediately after a timed cue resumes at the next attack', async t => {
  const page = await pageFor(t);
  await fakeKeyboard(page);
  const id = 'fixture-midi';
  const written = [];
  await catalogue(page, [piece(id, 'Timed')]);
  const score = midi(65);
  // Shorten the first gap and insert a third attack.
  const track = Buffer.from([0, 0x90, 65, 80, 48, 0x80, 65, 0, 48, 0x90, 67, 80, 48, 0x80, 67, 0,
    48, 0x90, 69, 80, 48, 0x80, 69, 0, 0, 0xff, 0x2f, 0]);
  score.writeUInt32BE(track.length, 18);
  await page.route(`**/api/music/${id}/file`, route => midiFile(route, Buffer.concat([score.subarray(0, 22), track])));
  await page.route('**/api/practice/resume', route => json(route, { items: written.length ? [{ pieceId: id, title: 'Timed', state: written.at(-1).state }] : [] }));
  await page.route('**/api/practice', route => {
    written.push(route.request().postDataJSON());
    return json(route, {});
  });
  await page.goto(origin);
  await tileButton(page, 'Timed').click();
  await page.locator('#midi-box').waitFor();
  const time = new Date();
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  await page.getByRole('button', { name: 'Im Takt', exact: true }).click();
  await page.evaluate(() => window.testMidi([0x90, 65, 81]));
  await page.clock.runFor(100);
  await page.evaluate(() => window.testMidi([0x90, 67, 81]));
  assert.equal(await page.locator('#count').textContent(), '1 / 3');
  await page.clock.runFor(450);
  // The early attack completes only at its cue; no release or later MIDI event follows.
  assert.equal(await page.locator('#count').textContent(), '2 / 3');
  await back(page).click();
  await page.getByRole('button', { name: /Weiterüben.*Timed/ }).waitFor();
  assert.ok(written.at(-1).state.positionMs >= 500);
  await page.getByRole('button', { name: /Weiterüben.*Timed/ }).click();
  await currentTitle(page, 'Timed').waitFor();
  assert.equal(await page.locator('#key-names').textContent(), 'A4');
});

async function fakeKeyboard(page) {
  await page.addInitScript(() => {
    const make = id => ({ id, name: id, state: 'connected', onmidimessage: null });
    const input = make('Testpiano'), mirror = make('Spiegel');
    navigator.permissions.query = async () => ({ state: 'granted' });
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map([[input.id, input], [mirror.id, mirror]]) }) });
    window.testMidi = (data, both = false) => {
      input.onmidimessage({ data: new Uint8Array(data) });
      if (both) mirror.onmidimessage({ data: new Uint8Array(data) });
    };
  });
}

test('a permanently rejected practice batch does not retry or discard subsequent attacks', async t => {
  const page = await pageFor(t);
  await fakeKeyboard(page);
  await catalogue(page, [piece('fixture-midi', 'Teststück')]);
  await page.route('**/api/music/fixture-midi/file', route => midiFile(route, midi(65)));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  const packets = [];
  await page.route('**/api/practice', route => {
    packets.push(route.request().postDataJSON());
    return packets.length === 1 ? json(route, { error: 'Testfehler' }, 400) : json(route, {});
  });
  await page.goto(origin);
  await tileButton(page, 'Teststück').click();
  await page.locator('#midi-box').waitFor();
  const time = new Date();
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  const post = () => page.waitForResponse(response => response.url().endsWith('/api/practice'), { timeout: 5000 });
  const rejected = post();
  await page.evaluate(() => window.testMidi([0x90, 65, 81]));
  await page.clock.runFor(5000);
  assert.equal((await rejected).status(), 400);
  const next = post();
  await page.evaluate(() => window.testMidi([0x90, 66, 81]));
  await back(page).click();
  assert.equal((await next).status(), 200);
  assert.deepEqual(packets.map(packet => packet.events.map(event => event[2])), [[65], [66]]);
  assert.ok(packets.every(packet => packet.accountId === activeSession.accountId));
  await page.clock.runFor(6000);
  assert.equal(packets.length, 2);
});

test('a take limit rolls the unsaved attacks to a new take without changing their practice times', async t => {
  const page = await pageFor(t);
  await fakeKeyboard(page);
  await catalogue(page, [piece('fixture-midi', 'Teststück')]);
  await page.route('**/api/music/fixture-midi/file', route => midiFile(route, midi(65)));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  const packets = [];
  await page.route('**/api/practice', route => {
    packets.push(route.request().postDataJSON());
    return packets.length === 2 ? json(route, { error: 'Durchlauf voll', code: 'practice_take_full' }, 507) : json(route, {});
  });
  await page.goto(origin);
  await tileButton(page, 'Teststück').click();
  await page.locator('#midi-box').waitFor();
  const time = new Date();
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  const saved = () => page.waitForResponse(response => response.url().endsWith('/api/practice') && response.status() === 200, { timeout: 5000 });
  let success = saved();
  await page.evaluate(() => window.testMidi([0x90, 65, 81]));
  await page.clock.runFor(5000);
  await success;
  success = saved();
  await page.evaluate(() => window.testMidi([0x90, 67, 81]));
  await back(page).click();
  await success;
  assert.equal(packets.length, 3);
  const [first, rejected, rolled] = packets;
  assert.equal(rejected.id, first.id);
  assert.equal(rejected.seq, 1);
  assert.equal(rolled.seq, 0);
  assert.notEqual(rolled.id, first.id);
  assert.equal(rolled.continuedFrom, first.id);
  assert.deepEqual(rolled.events.map(([ms, ...midi]) => [ms + rolled.startedAt, ...midi]),
    rejected.events.map(([ms, ...midi]) => [ms + rejected.startedAt, ...midi]));
});

test('a full account waits for explicit export and clear before saving its pending attacks', async t => {
  const page = await pageFor(t);
  await fakeKeyboard(page);
  await catalogue(page, [piece('fixture-midi', 'Teststück')]);
  await page.route('**/api/music/fixture-midi/file', route => midiFile(route, midi(65)));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  await page.route('**/api/practice/stats?*', route => json(route, { days: [], pieces: [], idleGapMs: 30000 }));
  const revision = '"' + 'a'.repeat(64) + '"';
  let exported = 0, cleared = 0;
  const packets = [];
  await page.route('**/api/practice/export', route => {
    exported++;
    assert.equal(route.request().headers()['x-practice-account'], activeSession.accountId);
    return route.fulfill({ json: { version: 2, takes: [] }, headers: { etag: revision } });
  });
  await page.route('**/api/practice/clear', route => {
    cleared++;
    assert.deepEqual(route.request().postDataJSON(), { accountId: activeSession.accountId, revision });
    return json(route, { generation: '7c555555-5555-4555-8555-555555555555' });
  });
  await page.route('**/api/practice', route => {
    packets.push(route.request().postDataJSON());
    return cleared ? json(route, {}) : json(route, { error: 'Dein Übungsspeicher ist voll.', code: 'practice_account_full' }, 507);
  });
  await page.goto(origin);
  await tileButton(page, 'Teststück').click();
  await page.locator('#midi-box').waitFor();
  await page.evaluate(() => window.testMidi([0x90, 65, 81]));
  await back(page).click();
  await page.getByText(/Dein Übungsspeicher ist voll/, { exact: false }).filter({ visible: true }).waitFor();
  await page.getByRole('button', { name: 'Übestatistik', exact: true }).click();
  const stats = page.getByRole('dialog', { name: 'Übestatistik' });
  const clear = stats.getByRole('button', { name: 'Gespeicherte Übungsdaten leeren', exact: true });
  assert.equal(await clear.isDisabled(), true);
  const download = page.waitForEvent('download');
  await stats.getByRole('button', { name: 'Sicherung herunterladen', exact: true }).click();
  assert.equal((await download).suggestedFilename(), 'practice-journal.json');
  assert.equal(exported, 1);
  assert.equal(cleared, 0);
  page.once('dialog', dialog => dialog.dismiss());
  await clear.click();
  assert.equal(cleared, 0);
  const saved = page.waitForResponse(response => response.url().endsWith('/api/practice') && response.status() === 200);
  page.once('dialog', dialog => dialog.accept());
  await clear.click();
  await saved;
  assert.equal(cleared, 1);
  assert.deepEqual(packets.map(packet => packet.events.map(event => event[2])), [[65], [65]]);
  assert.notEqual(packets[0].id, packets[1].id);
  assert.equal(packets[1].seq, 0);
  assert.match(packets[1].generation, /^7c55/);
});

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
  const diagnosticsSaved = page.waitForResponse(response => response.url().endsWith('/api/diagnostics') && response.request().method() === 'POST', { timeout: 9000 });
  await tileButton(page, 'Eigenes Stück').click();
  await page.locator('#midi-box').waitFor();
  // The browser batches diagnostics; the port inventory arrives with the next flush.
  await diagnosticsSaved;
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
  assert.deepEqual(written.at(-1).context, { version: buildVersion, midi: ['Testpiano', 'Spiegel'] },
    'already available inputs are recorded when the take opens');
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
  const upload = page.getByRole('button', { name: 'Datei hochladen', exact: true });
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

test('hosted keys-only view can toggle cue fingering with the score hidden', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 844 } });
  await catalogue(page, [piece('probe', 'Probe')]);
  await page.route('**/api/music/probe/file', route => midiFile(route, midi(65)));
  await page.route('**/api/music/probe/fingering', route => json(route, { digits: '23', reason: null, account: activeSession.accountId }));
  await page.goto(origin);
  await tileButton(page, 'Probe').click();
  await page.getByRole('button', { name: 'Notenblatt', exact: true }).click();
  await page.locator('#pane-score').waitFor({ state: 'hidden' });
  const toggle = page.getByRole('button', { name: 'Fingersatz', exact: true });
  const digit = page.locator('#keyboard text[data-digit="65"]');
  await toggle.click();
  await digit.filter({ hasText: '2' }).waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await toggle.click();
  assert.equal(await digit.textContent(), '');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
});

function handSequenceMidi(right, left) {
  const track = (name, pitches) => {
    const body = Buffer.from([0, 0xff, 3, name.length, ...Buffer.from(name),
      ...pitches.flatMap(pitch => [0, 0x90, pitch, 80, 96, 0x80, pitch, 0]), 0, 0xff, 0x2f, 0]);
    return Buffer.concat([Buffer.from([77, 84, 114, 107, 0, 0, 0, body.length]), body]);
  };
  return Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96]),
    track('Right Hand', right), track('Left Hand', left)]);
}

function handsMidi(right = 60, left = 48) {
  const track = (name, first, next) => {
    const body = Buffer.from([0, 0xff, 3, name.length, ...Buffer.from(name), 0, 0x90, first, 80,
      96, 0x80, first, 0, 0, 0x90, next, 80, 96, 0x80, next, 0, 0, 0xff, 0x2f, 0]);
    return Buffer.concat([Buffer.from([77, 84, 114, 107, 0, 0, 0, body.length]), body]);
  };
  return Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96]),
    track('Right Hand', right, right + 2), track('Left Hand', left, left - 2)]);
}

test('conflicting hand digits stay in the score and leave the shared cue key unnumbered', async t => {
  const page = await pageFor(t);
  await catalogue(page, [piece('unison', 'Probe')]);
  await page.route('**/api/music/unison/file', route => midiFile(route, handsMidi(60, 60)));
  await page.route('**/api/music/unison/fingering', route => json(route, { digits: '2413', reason: null, account: activeSession.accountId }));
  await page.goto(origin);
  await tileButton(page, 'Probe').click();
  await page.getByRole('button', { name: 'Fingersatz', exact: true }).click();
  const right = page.locator('#score .fingering-number[data-note="0"]');
  const left = page.locator('#score .fingering-number[data-note="1"]');
  await right.filter({ hasText: '2' }).waitFor();
  await left.filter({ hasText: '4' }).waitFor();
  const targetKey = page.locator('#keyboard rect[data-pitch="60"].is-target');
  const digit = page.locator('#keyboard text[data-digit="60"]');
  await targetKey.waitFor();
  assert.equal(await digit.textContent(), '', 'Wait cue must not silently choose one hand');
  await page.getByRole('button', { name: 'Tempo', exact: true }).click();
  await targetKey.waitFor();
  assert.equal(await digit.textContent(), '', 'Tempo cue must not silently choose one hand');
  await page.getByRole('button', { name: 'Rechts', exact: true }).click();
  await digit.filter({ hasText: '2' }).waitFor();
  await page.getByRole('button', { name: 'Beide', exact: true }).click();
  assert.equal(await digit.textContent(), '');
});

async function realFingering(t, withOverlay = true, bytes = handsMidi(), options) {
  const { createServer } = await import('../server/server.mjs');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'lps-fingering-'));
  const local = createServer({ dataDir, allowSetup: true });
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => {
      local.close(resolve);
      local.closeAllConnections();
    });
    await rm(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${local.address().port}/`;
  const page = await pageFor(t, options);
  const credentials = { username: 'Probe', key: randomUUID() };
  assert.equal((await page.request.post(`${base}api/setup`, { data: credentials })).status(), 200);
  const a = await page.request.post(`${base}api/music`, { multipart: {
    file: { name: 'Probe A.mid', mimeType: 'audio/midi', buffer: bytes },
  } });
  assert.equal(a.status(), 200);
  const b = await page.request.post(`${base}api/music`, { multipart: {
    file: { name: 'Probe B.mid', mimeType: 'audio/midi', buffer: handsMidi(67, 55) },
  } });
  assert.equal(b.status(), 200);
  const url = `${base}api/music/${(await a.json()).id}/fingering`;
  const toggle = page.getByRole('button', { name: 'Fingersatz', exact: true });
  const scoreDigits = page.locator('#score .fingering-number');
  const keyDigits = page.locator('#keyboard text[data-digit]:not(:empty)');
  const firstDigit = scoreDigits.and(page.locator('[data-note="0"]'));
  const open = async name => {
    if (await back(page).isVisible()) await back(page).click();
    await tileButton(page, name).first().click();
    await currentTitle(page, name).waitFor();
  };
  const choose = async (finger, index = 0) => {
    await scoreDigits.and(page.locator(`[data-note="${index}"]`)).click();
    await page.getByRole('dialog', { name: 'Fingersatz für diese Note' })
      .getByRole('button', { name: String(finger), exact: true }).click();
  };
  const nextSave = finger => page.waitForResponse(response => response.url() === url
    && response.request().method() === 'POST' && response.request().postDataJSON().finger === finger);
  const overrides = async () => {
    const result = await page.request.get(url);
    assert.equal(result.status(), 200);
    return (await result.json()).overrides;
  };
  await page.goto(base);
  await open('Probe A');
  if (withOverlay) {
    await toggle.click();
    await firstDigit.waitFor();
  }
  return { page, base, credentials, url, toggle, scoreDigits, keyDigits, firstDigit, open, choose, nextSave, overrides };
}

function gripMidi(right, left) {
  const track = (name, frames) => {
    const body = Buffer.from([0, 0xff, 3, name.length, ...Buffer.from(name),
      ...frames.flatMap(pitches => [...pitches.flatMap(p => [0, 0x90, p, 80]),
        ...pitches.flatMap((p, i) => [i ? 0 : 96, 0x80, p, 0])]), 0, 0xff, 0x2f, 0]);
    return Buffer.concat([Buffer.from([77, 84, 114, 107, 0, 0, 0, body.length]), body]);
  };
  return Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96]),
    track('Right Hand', right), track('Left Hand', left)]);
}

test('a plausible fallback is displayed like any other editable suggestion', async t => {
  const { page, toggle, url, scoreDigits, choose, nextSave } = await realFingering(t, false, gripMidi([[60, 74]], [[48]]));
  await toggle.click();
  const digit = scoreDigits.and(page.locator('[data-note="1"]'));
  const key = page.locator('#keyboard text[data-digit="60"]');
  await digit.waitFor();
  const value = await (await page.request.get(url)).json();
  assert.equal(value.digits, '315');
  assert.equal(await digit.textContent(), '1');
  assert.equal(await key.textContent(), '1');
  assert.equal(await digit.getAttribute('class'), 'fingering-number');
  assert.equal(await key.getAttribute('class'), 'piano-finger');
  const saved = nextSave(1);
  await choose(1, 1);
  assert.equal((await saved).status(), 200);
  await digit.and(page.locator('.is-custom')).waitFor();
  assert.equal(await key.getAttribute('class'), 'piano-finger');
  assert.equal(await scoreDigits.and(page.locator('[data-note="2"]')).textContent(), '5');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await digit.click();
  const reset = nextSave(null);
  await page.getByRole('dialog').getByRole('button', { name: 'Vorschlag (1)', exact: true }).click();
  assert.equal((await reset).status(), 200);
  await digit.and(page.locator(':not(.is-custom)')).waitFor();
  assert.equal(await digit.textContent(), '1');
});

test('a double stop without automatic digits can be annotated note by note', async t => {
  const { page, toggle, url, scoreDigits, choose, nextSave, overrides, open } =
    await realFingering(t, false, gripMidi([[60, 84]], [[48]]));
  const lower = scoreDigits.and(page.locator('[data-note="1"]'));
  const upper = scoreDigits.and(page.locator('[data-note="2"]'));
  assert.equal(await scoreDigits.count(), 0, 'overlay remains opt-in');
  await toggle.click();
  await lower.waitFor();
  assert.equal((await (await page.request.get(url)).json()).digits, '300');
  assert.equal(await lower.textContent(), '+');
  assert.equal(await upper.textContent(), '+');
  assert.ok(Number(await upper.getAttribute('y')) < Number(await lower.getAttribute('y')));
  const highTarget = page.locator('#score .notes [data-note="2"][role="button"]');
  await highTarget.press('Enter');
  assert.equal(await page.getByRole('dialog').getByText('C6', { exact: true }).count(), 1);
  let saved = nextSave(5);
  await page.getByRole('dialog').getByRole('button', { name: '5', exact: true }).click();
  assert.equal((await saved).status(), 200);
  await upper.filter({ hasText: '5' }).waitFor();
  saved = nextSave(1);
  await choose(1, 1);
  assert.equal((await saved).status(), 200);
  await lower.filter({ hasText: '1' }).waitFor();
  for (const [pitch, finger] of [[60, '1'], [84, '5']]) {
    await page.locator(`#keyboard text[data-digit="${pitch}"]`).filter({ hasText: finger }).waitFor();
  }
  assert.deepEqual(await overrides(), { 1: 1, 2: 5 });
  await page.reload();
  await open('Probe A');
  await toggle.click();
  await upper.filter({ hasText: '5' }).waitFor();
  await lower.click();
  saved = nextSave(null);
  await page.getByRole('dialog').getByRole('button', { name: 'Vorschlag', exact: true }).click();
  assert.equal((await saved).status(), 200);
  await lower.filter({ hasText: '+' }).waitFor();
  assert.deepEqual(await overrides(), { 2: 5 });
});

test('a saved grip correction reflows the paired tone and later left-hand notes', async t => {
  const bytes = gripMidi([[62], [63], [64], [65]], [[53], [48, 52], [44], [43, 45]]);
  const { page, scoreDigits, choose, nextSave, overrides } = await realFingering(t, true, bytes);
  const digit = index => scoreDigits.and(page.locator(`[data-note="${index}"]`));
  async function shown(indices) { return Promise.all(indices.map(i => digit(i).textContent())); }
  const left = [0, 2, 3, 5, 7, 8], right = [1, 4, 6, 9];
  const before = await shown(left), other = await shown(right);
  assert.equal(before[2], '1');
  assert.match(before[1], /^[23]$/);
  let saved = nextSave(3);
  await choose(3, 3);
  assert.equal((await saved).status(), 200);
  await digit(3).and(page.locator('.is-custom')).waitFor();
  const after = await shown(left);
  assert.equal(after[0], before[0]);
  assert.match(after[1], /^[45]$/);
  assert.equal(after[2], '3');
  assert.notEqual(after[3], before[3], 'the following single note reflows');
  assert.notDeepEqual(after.slice(4), before.slice(4), 'the following grip reflows');
  assert.ok(Number(after[4]) > Number(after[5]));
  assert.deepEqual(await shown(right), other);
  assert.deepEqual(await overrides(), { 3: 3 }, 'only the edited finger is persisted');
  await digit(3).click();
  saved = nextSave(null);
  await page.getByRole('dialog').getByRole('button', { name: 'Vorschlag (1)', exact: true }).click();
  assert.equal((await saved).status(), 200);
  await digit(3).filter({ hasText: '1' }).waitFor();
  assert.deepEqual(await shown(left), before);
});

test('compact four- and five-tone grips display one ordered digit per pitch', async t => {
  const left = [43, 45, 47, 48, 50], right = [60, 62, 64, 65];
  const { page, toggle, scoreDigits, url, choose, nextSave, overrides } =
    await realFingering(t, false, gripMidi([right], [left]));
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await scoreDigits.count(), 0);
  await toggle.click();
  await scoreDigits.first().waitFor();
  const read = () => scoreDigits.evaluateAll(nodes => nodes.map(n => ({ pitch: Number(n.dataset.fingeringPitch),
    finger: Number(n.textContent), y: Number(n.getAttribute('y')) })));
  const digits = (await (await page.request.get(url)).json()).digits;
  assert.match(digits, /^54321[1-5]{4}$/);
  async function checkView() {
    const stack = await read();
    assert.deepEqual(stack.map(n => n.pitch), [...right].reverse().concat([...left].reverse()));
    for (const [first, last] of [[0, 4], [4, 9]]) {
      assert.ok(stack.slice(first, last).every((n, i) => !i || n.y > stack[first + i - 1].y));
    }
    for (const { pitch, finger } of stack) {
      assert.equal(await page.locator(`#keyboard text[data-digit="${pitch}"]`).textContent(), String(finger));
    }
    assert.equal(await scoreDigits.evaluateAll(nodes => nodes.every(n => {
      const box = n.getBBox(), { width, height } = n.ownerSVGElement.viewBox.baseVal;
      return box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width;
    })), true);
    return stack;
  }
  const initial = await checkView();
  const selected = initial[0].finger === 4 ? 5 : 4;
  const saved = nextSave(selected);
  await choose(selected, 8);
  assert.equal((await saved).status(), 200);
  await scoreDigits.and(page.locator('[data-note="8"].is-custom')).filter({ hasText: String(selected) }).waitFor();
  const corrected = await checkView();
  assert.notDeepEqual(corrected.slice(0, 4).map(n => n.finger), initial.slice(0, 4).map(n => n.finger));
  assert.ok(corrected.slice(0, 4).every((n, i) => !i || n.finger < corrected[i - 1].finger));
  assert.deepEqual(corrected.slice(4), initial.slice(4));
  assert.deepEqual(await overrides(), { 8: selected });
  await page.getByRole('button', { name: 'Zeilen', exact: true }).click();
  await checkView();
  await toggle.click();
  assert.equal(await scoreDigits.count(), 0);
});

test('the open fingering picker follows a shrinking visual viewport without losing its note', async t => {
  const solo = [60, 64], bass = [48, 52];
  const { page, scoreDigits, nextSave, overrides } = await realFingering(t, true, gripMidi([solo, solo, solo, solo], [bass, bass, bass, bass]));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: true });
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await page.waitForFunction(() => visualViewport.width === 512 && document.querySelector('main.app').clientWidth === 512);
  await page.getByRole('button', { name: 'Zeilen', exact: true }).click();
  const target = scoreDigits.and(page.locator('[data-note="15"]'));
  await target.click();
  const picker = page.getByRole('dialog', { name: 'Fingersatz für diese Note' });
  await picker.waitFor();
  const inside = el => {
    const r = el.getBoundingClientRect(), v = visualViewport;
    return r.left >= v.offsetLeft && r.right <= v.offsetLeft + v.width
      && r.top >= v.offsetTop && r.bottom <= v.offsetTop + v.height;
  };
  assert.equal(await picker.evaluate(inside), true);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 820, height: 360, deviceScaleFactor: 1, mobile: true });
  await page.waitForFunction(() => visualViewport.height <= 180);
  await page.waitForFunction(inside, await picker.elementHandle(), { timeout: 1500 });
  const saved = nextSave(5);
  await picker.getByRole('button', { name: '5', exact: true }).click();
  assert.equal((await saved).status(), 200);
  assert.deepEqual(await overrides(), { 15: 5 });
});

test('Escape dismisses the keyboard-opened finger picker without cancelling loop selection', async t => {
  const { page, firstDigit, overrides } = await realFingering(t);
  await page.locator('#loop').click();
  const loopPick = page.locator('#loop-pick');
  await loopPick.click();
  const note = page.locator('#score .notes[data-note="0"]');
  await note.press('Enter');
  const picker = page.getByRole('dialog', { name: 'Fingersatz für diese Note' });
  await picker.waitFor({ timeout: 1500 });
  await page.keyboard.press('Escape');
  assert.equal(await picker.count(), 0);
  assert.equal(await loopPick.getAttribute('aria-pressed'), 'true');
  assert.equal(await note.evaluate(el => document.activeElement === el), true);
  await page.keyboard.press('Enter');
  await picker.waitFor({ timeout: 1500 });
  await loopPick.click();
  assert.equal(await picker.count(), 0, 'an outside click dismisses the picker');
  assert.equal(await firstDigit.evaluate(el => el.classList.contains('is-custom')), false);
  assert.deepEqual(await overrides(), {}, 'dismissal does not write an override');
});

test('five-tone finger stacks remain tappable in a short score pane', async t => {
  const bytes = gripMidi([[72, 74, 76, 77, 79]], [[31, 33, 35, 36, 38]]);
  const { page, toggle, scoreDigits, choose, nextSave } = await realFingering(t, false, bytes);
  await page.setViewportSize({ width: 390, height: 570 });
  for (let i = 0; i < 7; i++) await page.locator('#pane-grip').press('ArrowUp');
  await toggle.click();
  await scoreDigits.first().waitFor();
  const checkStack = async () => {
    assert.equal(await scoreDigits.count(), 10);
    const clipped = await scoreDigits.evaluateAll(nodes => {
      const score = document.querySelector('#score').getBoundingClientRect();
      return nodes.flatMap(n => {
        const r = n.getBoundingClientRect();
        const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        return r.top >= score.top && r.bottom <= score.bottom && hit === n ? [] :
          [{ note: n.dataset.note, rect: [r.left, r.top, r.right, r.bottom], pane: [score.top, score.bottom], hit: hit?.id || hit?.getAttribute('class') }];
      });
    });
    assert.deepEqual(clipped, [], 'each digit fits and receives taps inside the actual score pane');
  };
  await checkStack();
  await page.getByRole('button', { name: 'Zeilen', exact: true }).click();
  await checkStack();
  const saved = nextSave(5);
  await choose(5, 0);
  assert.equal((await saved).status(), 200);
  await scoreDigits.and(page.locator('[data-note="0"].is-custom')).waitFor();
});

test('mouse clicks beside stacked fingering digits select the measure', async t => {
  const chord = [60, 64, 67];
  const bytes = gripMidi([chord, [62], [64], [65], chord], [[48]]);
  const { page } = await realFingering(t, true, bytes);
  await page.getByRole('button', { name: 'Zeilen', exact: true }).click();
  const barNumber = page.locator('#bar-number');
  const picker = page.getByRole('dialog', { name: 'Fingersatz für diese Note' });
  const clickBesideDigits = async bar => {
    const stack = page.locator(`.measure-hit[data-bar="${bar - 1}"] .fingering-stack-hit`);
    const point = await stack.evaluate(rect => {
      const box = rect.getBoundingClientRect();
      const x = Math.round(box.left + box.width / 5), y = Math.round(box.top + box.height / 2);
      return { x, y, hitsBackdrop: document.elementFromPoint(x, y) === rect };
    });
    assert.equal(point.hitsBackdrop, true, `click lands on blank space beside the digits in bar ${bar}`);
    await page.mouse.click(point.x, point.y);
  };

  assert.equal(await barNumber.inputValue(), '1');
  await clickBesideDigits(2);
  assert.equal(await barNumber.inputValue(), '2', 'off-glyph mouse click navigates to the second bar');
  assert.equal(await picker.count(), 0);

  await page.locator('#loop').click();
  const from = page.locator('#loop-from'), to = page.locator('#loop-to');
  await to.fill('1');
  await to.press('Tab');
  assert.deepEqual([await from.inputValue(), await to.inputValue()], ['1', '1']);
  const loopPick = page.locator('#loop-pick');
  await loopPick.click();
  await clickBesideDigits(1);
  assert.match(await page.locator('#loop-message').textContent(), /Start: Takt 1/);
  await clickBesideDigits(2);
  assert.equal(await loopPick.getAttribute('aria-pressed'), 'false');
  assert.deepEqual([await from.inputValue(), await to.inputValue()], ['1', '2']);
  assert.equal(await picker.count(), 0);
});

test('touch selects a chord tone in the picker instead of requiring a precise score tap', async t => {
  const bytes = gripMidi([[72, 74, 76, 77, 79]], [[31, 33, 35, 36, 38]]);
  const { page, toggle, scoreDigits, nextSave, overrides } = await realFingering(t, false, bytes, {
    viewport: { width: 390, height: 570 }, isMobile: true, hasTouch: true,
  });
  for (let i = 0; i < 7; i++) await page.locator('#pane-grip').press('ArrowUp');
  await toggle.tap();
  const high = scoreDigits.and(page.locator('[data-fingering-pitch="79"]'));
  const picker = page.getByRole('dialog', { name: 'Fingersatz für diese Note' });
  const notes = picker.getByRole('group', { name: 'Note im Akkord' });
  for (const [view, name, finger, index, stored] of [
    ['Mitlaufend', 'C5', 1, 5, { 5: 1 }], ['Zeilen', 'D5', 2, 6, { 5: 1, 6: 2 }],
  ]) {
    await page.getByRole('button', { name: view, exact: true }).tap();
    if (view === 'Mitlaufend') await high.tap();
    else {
      const { x, y, width, height } = await high.boundingBox();
      await page.touchscreen.tap(x - width * .15, y + height / 2);
    }
    await notes.waitFor();
    assert.deepEqual(await notes.getByRole('button').allTextContents(), ['G5', 'F5', 'E5', 'D5', 'C5']);
    assert.equal(await picker.getByRole('button', { name: '1', exact: true }).count(), 0, 'choose a pitch before a finger');
    const option = notes.getByRole('button', { name, exact: true });
    const box = await option.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, 'pitch buttons are touch sized');
    await notes.getByRole('button', { name: 'G5', exact: true }).tap();
    await option.tap();
    assert.equal(await option.getAttribute('aria-pressed'), 'true');
    const saved = nextSave(finger);
    await picker.getByRole('button', { name: String(finger), exact: true }).tap();
    assert.equal((await saved).status(), 200);
    assert.deepEqual(await overrides(), stored);
    await scoreDigits.and(page.locator(`[data-note="${index}"].is-custom`)).waitFor();
    assert.equal(await page.locator('#bar-number').inputValue(), '1', 'editing is not navigation');
  }
});

test('one touch on a notehead or its digit works after scrubbing and reopening a piece', async t => {
  const phrase = Array.from({ length: 16 }, (_, i) => [60 + i % 5]);
  const { page, toggle, nextSave, overrides, open } = await realFingering(t, false, gripMidi(phrase, [[48]]), {
    viewport: { width: 1024, height: 640 }, isMobile: true, hasTouch: true,
  });
  for (let i = 0; i < 7; i++) await page.locator('#pane-grip').press('ArrowUp');
  await toggle.tap();
  await page.locator('.fingering-number').first().waitFor();
  const picker = page.getByRole('dialog', { name: 'Fingersatz für diese Note' });
  const bar = page.locator('#bar-touch');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y }] });
  const visibleTarget = target => page.locator(target).evaluateAll(nodes => {
    for (const node of nodes) {
      const { left, top, width, height } = node.getBoundingClientRect();
      const x = left + width / 2, y = top + height / 2;
      const note = node.closest('[data-note]');
      if (document.elementFromPoint(x, y)?.closest('[data-note]') === note) return { x, y, index: Number(note.dataset.note) };
    }
  });
  const start = await visibleTarget('.fingering-number');
  assert.ok(start && start.x > 216, 'an editable digit is visible before swiping');
  await touch('touchStart', start.x, start.y);
  for (let i = 1; i <= 12; i++) await touch('touchMove', start.x - i * 18, start.y);
  await touch('touchEnd');
  await page.waitForFunction(() => Number(document.querySelector('#bar-touch').textContent) > 1
    && !document.querySelector('#hint').textContent.includes('Position in der Notenzeile wählen'), null, { timeout: 3000 });
  assert.equal(await picker.count(), 0, 'a swipe beginning on a fingering digit still scrolls instead of editing');

  const saveFromVisibleTarget = async (target, finger) => {
    const position = await bar.textContent();
    const point = await visibleTarget(target);
    assert.ok(point, `at least one ${target} is directly tappable`);
    await page.touchscreen.tap(point.x, point.y);
    await picker.waitFor({ timeout: 1500 });
    assert.equal(await bar.textContent(), position, 'the first tap edits without seeking');
    const saved = nextSave(finger);
    await picker.getByRole('button', { name: String(finger), exact: true }).tap();
    const result = await saved;
    assert.equal(result.status(), 200);
    assert.equal(result.request().postDataJSON().index, point.index);
    await page.locator(`.fingering-number.is-custom[data-note="${point.index}"]`).waitFor();
    return point.index;
  };
  const note = await saveFromVisibleTarget('.notes[data-note] .fingering-hit', 4);
  await open('Probe A');
  await page.getByRole('button', { name: 'Zeilen', exact: true }).tap();
  await toggle.tap();
  await page.locator('.fingering-number').first().waitFor();
  const digit = await saveFromVisibleTarget('.fingering-number', 5);
  assert.deepEqual(await overrides(), { [note]: 4, [digit]: 5 });
});

for (const [source, finger] of [['.notes[data-note] .fingering-hit', 4], ['.fingering-number', 5]]) {
  test(`one tablet tap on ${source} opens the fingering picker through a score redraw`, async t => {
    const phrase = Array.from({ length: 16 }, (_, i) => [60 + i % 5]);
    const { page, base, open, nextSave, overrides } = await realFingering(t, false, gripMidi(phrase, [[48]]), {
      viewport: { width: 1024, height: 768 }, isMobile: true, hasTouch: true,
    });
    const profiles = `${base}api/profiles`;
    const { accountId } = await (await page.request.get(profiles)).json();
    const profile = { mode: 'wait', pace: 'free', rate: 1, view: 'scroll', fingering: true,
      split: .72, keysTop: false, zoom: .69, visiblePanes: 'both' };
    assert.equal((await page.request.post(profiles, { data: { accountId, slot: 1, profile } })).status(), 200);
    await page.reload();
    await open('Probe A');
    assert.equal(await page.getByRole('button', { name: 'Profil 1', exact: true }).getAttribute('aria-pressed'), 'true');
    await page.locator('#score .fingering-number').first().waitFor();
    const point = await page.locator(source).evaluateAll(nodes => {
      for (const node of nodes) {
        const { left, top, width, height } = node.getBoundingClientRect();
        const x = left + width / 2, y = top + height / 2;
        const note = node.closest('[data-note]');
        if (document.elementFromPoint(x, y)?.closest('[data-note]') === note) return { x, y, index: Number(note.dataset.note) };
      }
    });
    assert.ok(point, 'a visible edit target must be tappable');
    const oldScore = await page.locator('.stream-pan').elementHandle();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y }] });
    const picker = page.getByRole('dialog', { name: 'Fingersatz für diese Note' });
    const bar = await page.locator('#bar-touch').textContent();

    await touch('touchStart', point.x, point.y);
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 680 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await oldScore.waitForElementState('hidden', { timeout: 1500 });
    assert.equal(await oldScore.evaluate(node => node.isConnected), false, 'the tap started on the previous engraving');
    await touch('touchEnd');
    await picker.waitFor({ timeout: 1500 });
    assert.equal(await page.locator('#bar-touch').textContent(), bar, 'editing is not a seek');
    const saved = nextSave(finger);
    await picker.getByRole('button', { name: String(finger), exact: true }).tap();
    const response = await saved;
    assert.equal(response.status(), 200);
    assert.equal(response.request().postDataJSON().index, point.index);
    assert.deepEqual(await overrides(), { [point.index]: finger });
  });
}

test('hosted profiles restore on a fresh browser, including fingering, and stay private', async t => {
  const { page, base, credentials, toggle, firstDigit, open } = await realFingering(t, false);
  const url = `${base}api/profiles`;
  const read = async browserPage => {
    const response = await browserPage.request.get(url);
    assert.equal(response.status(), 200);
    return response.json();
  };
  const original = await read(page);
  assert.deepEqual(original.slots, {});
  await page.getByRole('button', { name: 'Profil 2', exact: true }).click();
  await toggle.click();
  await firstDigit.waitFor();
  await page.locator('[data-view="page"]').click();
  const save = page.getByRole('button', { name: 'Profil speichern', exact: true });
  await save.click();
  await save.waitFor({ state: 'hidden' });
  const stored = await read(page);
  assert.deepEqual(Object.keys(stored.slots), ['2']);
  assert.equal(stored.slots[2].fingering, true);
  assert.equal(stored.slots[2].view, 'page');

  const fresh = await pageFor(t);
  assert.equal((await fresh.request.post(`${base}api/login`, { data: credentials })).status(), 200);
  await fresh.goto(base);
  await tileButton(fresh, 'Probe A').first().click();
  await fresh.getByRole('button', { name: 'Profil 2', exact: true }).click();
  await fresh.locator('#score .fingering-number').first().waitFor();
  assert.equal(await fresh.locator('[data-view="page"]').getAttribute('aria-pressed'), 'true');
  await fresh.getByRole('button', { name: 'Fingersatz', exact: true }).click();
  await fresh.locator('#score .fingering-number').first().waitFor({ state: 'hidden' });
  assert.deepEqual(await read(fresh), stored, 'temporary edit did not change the snapshot');
  await page.locator('[data-view="scroll"]').click();
  await open('Probe B');
  await page.locator('#score .fingering-number').first().waitFor();
  assert.equal(await page.locator('[data-view="page"]').getAttribute('aria-pressed'), 'true', 'a new piece starts with the selected saved profile');

  const other = await pageFor(t);
  const invitation = await page.request.post(`${base}api/admin/invites`);
  assert.equal(invitation.status(), 200);
  const { key } = await invitation.json();
  assert.equal((await other.request.post(`${base}api/register`, { data: { username: 'Andere', key } })).status(), 200);
  const theirs = await read(other);
  assert.deepEqual(theirs.slots, {});
  assert.notEqual(theirs.accountId, stored.accountId);
  const wrongAccount = await other.request.post(url, { data: { accountId: stored.accountId, slot: 2, profile: stored.slots[2] } });
  assert.equal(wrongAccount.status(), 401);
  const invalid = await page.request.post(url, { data: { accountId: stored.accountId, slot: 4, profile: stored.slots[2] } });
  assert.equal(invalid.status(), 400);
  assert.deepEqual(await read(page), stored);
});

test('a profile never displays another account’s personal fingering after a cookie switch', async t => {
  const { page, base, toggle, firstDigit, open } = await realFingering(t, false);
  await page.getByRole('button', { name: 'Profil 2', exact: true }).click();
  await toggle.click();
  await firstDigit.waitFor();
  const save = page.getByRole('button', { name: 'Profil speichern', exact: true });
  await save.click();
  await save.waitFor({ state: 'hidden' });
  const { key } = await (await page.request.post(`${base}api/admin/invites`)).json();
  assert.equal((await page.context().request.post(`${base}api/register`, { data: { username: 'Andere', key } })).status(), 200);
  const items = await (await page.request.get(`${base}api/music`)).json();
  const url = `${base}api/music/${items.find(item => item.name === 'Probe B').id}/fingering`;
  const identity = await (await page.request.get(url)).json();
  assert.equal((await page.request.post(url, { data: { index: 0, finger: 5, account: identity.account } })).status(), 200);
  const loaded = page.waitForResponse(response => response.url() === url);
  await open('Probe B');
  assert.equal((await loaded).status(), 200);
  await page.waitForFunction(() => !document.getElementById('fingering').disabled);
  assert.equal(await page.locator('#score .fingering-number').count(), 0);
});

for (const switchPiece of [false, true]) {
  test(`a committed fingering reply cannot ${switchPiece ? 'paint a different score' : 'reopen a hidden overlay'}`, async t => {
    const { page, url, toggle, scoreDigits, keyDigits, firstDigit, open, choose, nextSave, overrides } = await realFingering(t);
    const committed = deferred(), release = deferred();
    t.after(() => release.resolve());
    await page.route(url, async route => {
      if (route.request().method() !== 'POST') return route.continue();
      const response = await route.fetch();
      committed.resolve(response.status());
      await release.promise;
      await json(route, await response.json(), response.status());
    });
    await choose(4);
    try {
      assert.equal(await committed.promise, 200);
      if (switchPiece) await open('Probe B');
      else await toggle.click();
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
      assert.equal(await scoreDigits.count(), 0);
      const reply = nextSave(4);
      release.resolve();
      await (await reply).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
      assert.equal(await scoreDigits.count(), 0);
      assert.equal(await keyDigits.count(), 0);
      assert.deepEqual(await overrides(), { 0: 4 });
      await open('Probe A');
      await toggle.click();
      await firstDigit.filter({ hasText: '4' }).waitFor();
      assert.match(await firstDigit.getAttribute('class'), /is-custom/);
    } finally { release.resolve(); }
  });
}

test('a late suggestions response cannot overwrite a newer piece cache', { timeout: 10000 }, async t => {
  const { page, url, toggle, firstDigit, open, choose } = await realFingering(t, false);
  const captured = deferred(), release = deferred(), delivered = deferred();
  t.after(() => release.resolve());
  let reads = 0;
  await page.route(url, async route => {
    if (route.request().method() !== 'GET' || ++reads !== 1) return route.continue();
    const response = await route.fetch();
    const old = await response.json();
    captured.resolve(old.overrides);
    await release.promise;
    await json(route, old, response.status());
    delivered.resolve();
  });
  await toggle.click();
  try {
    assert.deepEqual(await captured.promise, {});
    await open('Probe A');
    await toggle.click();
    await firstDigit.waitFor();
    await choose(4);
    await firstDigit.filter({ hasText: '4' }).waitFor();
  } finally { release.resolve(); }
  await delivered.promise;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await toggle.click();
  await toggle.click();
  assert.equal(await firstDigit.textContent(), '4');
  assert.match(await firstDigit.getAttribute('class'), /is-custom/);
  assert.equal(reads, 2);
});

test('newest choice wins for one note across catalogue reopen without blocking another note', { timeout: 10000 }, async t => {
  const { page, url, toggle, firstDigit, open, choose, nextSave, overrides } = await realFingering(t);
  const firstArrived = deferred(), releaseFirst = deferred();
  t.after(() => releaseFirst.resolve());
  const committed = [];
  await page.route(url, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const { finger } = route.request().postDataJSON();
    if (finger === 4) {
      firstArrived.resolve();
      await releaseFirst.promise;
    }
    const response = await route.fetch();
    committed.push(finger);
    await json(route, await response.json(), response.status());
  });
  const first = nextSave(4), latest = nextSave(5), independent = nextSave(3);
  try {
    await choose(4);
    await firstArrived.promise;
    await open('Probe A');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    await toggle.click();
    await choose(5);
    await choose(3, 1);
    assert.equal((await independent).status(), 200, 'a different note is independently writable');
  } finally { releaseFirst.resolve(); }
  for (const reply of await Promise.all([first, latest])) {
    assert.equal(reply.status(), 200);
    await reply.finished();
  }
  assert.deepEqual(await overrides(), { 0: 5, 1: 3 });
  assert.deepEqual(committed, [3, 4, 5]);
  await firstDigit.filter({ hasText: '5' }).waitFor();
  assert.match(await firstDigit.getAttribute('class'), /is-custom/);
});

test('a finger override re-anchors later suggestions without saving propagated digits', async t => {
  const bytes = handSequenceMidi([64, 62, 60, 59, 57, 55, 53, 52, 50], [48, 50, 52, 53, 55, 57, 59, 60, 62]);
  const { page, scoreDigits, choose, nextSave, overrides } = await realFingering(t, true, bytes);
  const indexes = [1, 3, 5, 7, 9, 10, 12, 14, 16];
  const visible = () => Promise.all(indexes.map(async index => scoreDigits.and(page.locator(`[data-note="${index}"]`)).textContent()));
  assert.deepEqual(await visible(), [...'543214321']);
  const saved = nextSave(2);
  await choose(2, 3);
  await saved;
  await page.locator('#score .fingering-number.is-custom[data-note="3"]').waitFor();
  await scoreDigits.and(page.locator('[data-note="5"]')).filter({ hasText: '1' }).waitFor();
  assert.deepEqual(await visible(), [...'521321321']);
  assert.deepEqual(await overrides(), { 3: 2 });
  assert.deepEqual(await page.locator('#score .fingering-number.is-custom').evaluateAll(nodes => nodes.map(node => node.dataset.note)), ['3']);
});

test('a failed fingering save leaves the suggestion intact and can be retried', async t => {
  const { page, firstDigit, choose, nextSave, overrides, url } = await realFingering(t);
  const original = await firstDigit.textContent();
  const finger = original === '5' ? 1 : 5;
  let rejectOnce = true;
  await page.route(url, async route => {
    if (rejectOnce && route.request().method() === 'POST') {
      rejectOnce = false;
      await route.fulfill({ status: 500, json: { error: 'Test failure' } });
    } else await route.continue();
  });
  const rejected = nextSave(finger);
  await choose(finger);
  assert.equal((await rejected).status(), 500);
  const status = page.locator('#fingering-status');
  await status.filter({ hasText: 'Fingersatz konnte nicht gespeichert werden' }).waitFor();
  assert.equal(await firstDigit.textContent(), original);
  assert.deepEqual(await overrides(), {});

  const saved = nextSave(finger);
  await choose(finger);
  assert.equal((await saved).status(), 200);
  await firstDigit.and(page.locator('.is-custom')).waitFor();
  assert.equal(await firstDigit.textContent(), String(finger));
  assert.equal(await status.isVisible(), false);
  assert.deepEqual(await overrides(), { 0: finger });
});

test('later anchors preserve prefixes and reverting restores derived suggestions', async t => {
  const bytes = handSequenceMidi([64, 62, 60, 59, 57, 55, 53, 52, 50], [48, 50, 52, 53, 55, 57, 59, 60, 62]);
  const { page, scoreDigits, choose, nextSave, overrides } = await realFingering(t, true, bytes);
  const indexes = [1, 3, 5, 7, 9, 10, 12, 14, 16];
  const visible = () => Promise.all(indexes.map(async index => scoreDigits.and(page.locator(`[data-note="${index}"]`)).textContent()));
  let saved = nextSave(2);
  await choose(2, 3);
  await saved;
  await scoreDigits.and(page.locator('[data-note="5"]')).filter({ hasText: '1' }).waitFor();
  saved = nextSave(4);
  await choose(4, 10);
  await saved;
  await scoreDigits.and(page.locator('[data-note="12"]')).filter({ hasText: '3' }).waitFor();
  assert.deepEqual(await visible(), [...'521324321']);
  assert.deepEqual(await overrides(), { 3: 2, 10: 4 });
  await scoreDigits.and(page.locator('[data-note="10"]')).click();
  const picker = page.getByRole('dialog', { name: 'Fingersatz für diese Note' });
  saved = nextSave(null);
  await picker.getByRole('button', { name: 'Vorschlag (1)', exact: true }).click();
  await saved;
  await scoreDigits.and(page.locator('[data-note="10"]')).filter({ hasText: '1' }).waitFor();
  assert.deepEqual(await visible(), [...'521321321']);
  assert.deepEqual(await overrides(), { 3: 2 });
  await scoreDigits.and(page.locator('[data-note="3"]')).click();
  saved = nextSave(null);
  await picker.getByRole('button', { name: 'Vorschlag (4)', exact: true }).click();
  await saved;
  await scoreDigits.and(page.locator('[data-note="5"]')).filter({ hasText: '3' }).waitFor();
  assert.deepEqual(await visible(), [...'543214321']);
  assert.deepEqual(await overrides(), {});
});

test('an isolated single note gets an editable middle-finger suggestion', async t => {
  const bytes = handSequenceMidi([60, 61, 84, 62, 64], [48, 50, 52, 53, 55]);
  const { page, url, scoreDigits, nextSave, overrides } = await realFingering(t, true, bytes);
  const initial = await (await page.request.get(url)).json();
  assert.equal(initial.digits[5], '3');
  const digit = scoreDigits.and(page.locator('[data-note="5"]'));
  await digit.waitFor();
  assert.equal(await digit.textContent(), '3');
  await digit.click();
  const picker = page.getByRole('dialog', { name: 'Fingersatz für diese Note' });
  await picker.waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#score .notes[data-note="5"] .fingering-hit').click();
  await picker.waitFor();
  const saved = nextSave(1);
  await picker.getByRole('button', { name: '1', exact: true }).click();
  await saved;
  await digit.filter({ hasText: '1' }).waitFor();
  assert.match(await digit.getAttribute('class'), /is-custom/);
  assert.deepEqual(await overrides(), { 5: 1 });
  await digit.click();
  const reverted = nextSave(null);
  await picker.getByRole('button', { name: 'Vorschlag (3)', exact: true }).click();
  await reverted;
  await digit.filter({ hasText: '3' }).waitFor();
  assert.equal(await digit.getAttribute('class'), 'fingering-number');
  assert.deepEqual(await overrides(), {});
  await page.locator('#score .notes[data-note="5"]').press('Enter');
  await picker.waitFor();
  await page.keyboard.press('Escape');
});

test('a queued finger choice cannot be saved under a different account cookie', { timeout: 10000 }, async t => {
  const { page, base, credentials, url, choose, nextSave, overrides } = await realFingering(t);
  const committed = deferred(), release = deferred();
  t.after(() => release.resolve());
  await page.route(url, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    if (route.request().postDataJSON().finger === 4) {
      committed.resolve(response.status());
      await release.promise;
    }
    await json(route, await response.json(), response.status());
  });
  const latest = nextSave(5);
  try {
    await choose(4);
    assert.equal(await committed.promise, 200);
    await choose(5);
    const invitation = await page.request.post(`${base}api/admin/invites`, { data: {} });
    assert.equal(invitation.status(), 200);
    const key = (await invitation.json()).key;
    assert.equal((await page.request.post(`${base}api/register`, { data: { username: 'Andere', key } })).status(), 200);
  } finally { release.resolve(); }
  assert.equal((await latest).status(), 401);
  assert.deepEqual(await overrides(), {});
  assert.equal((await page.request.post(`${base}api/login`, { data: credentials })).status(), 200);
  assert.deepEqual(await overrides(), { 0: 4 });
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
    return json(route, { digits: '23', reason: null, overrides: { ...overrides }, account: activeSession.accountId });
  });
  await page.route('**/api/music/unknown/fingering', route => json(route, { digits: null, reason: 'hands', account: activeSession.accountId }));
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

test('hosted diagnostics split escaped and multibyte events at the real HTTP limit', async t => {
  const { createServer } = await import('../server/server.mjs');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'lps-diagnostics-browser-'));
  const local = createServer({ dataDir, allowSetup: true });
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => local.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${local.address().port}/`;
  const page = await pageFor(t);
  const ownerKey = randomUUID();
  const invite = await (async () => {
    assert.equal((await page.request.post(`${base}api/setup`, { data: { username: 'Owner', key: ownerKey } })).status(), 200);
    return (await (await page.request.post(`${base}api/admin/invites`, { data: {} })).json()).key;
  })();
  const { accountId } = await (await page.request.get(`${base}api/session`)).json();
  assert.match(accountId, /^[a-f0-9]{32}$/);
  await page.goto(base);
  await page.getByRole('heading', { name: 'Katalog', level: 2 }).waitFor();
  const url = `${base}api/diagnostics`;
  const received = [], sizes = [];
  const first = page.waitForResponse(response => response.url() === url && response.request().method() === 'POST');
  const complete = deferred();
  await page.route(url, async route => {
    const request = route.request();
    const body = request.postDataJSON();
    const response = await route.fetch();
    await route.fulfill({ response });
    if (!response.ok()) return;
    assert.equal(body.accountId, accountId);
    sizes.push(request.postDataBuffer().length);
    received.push(...body.events);
    if (received.length >= 42) complete.resolve();
  });
  await page.evaluate(() => {
    for (let i = 0; i < 42; i++) document.dispatchEvent(new CustomEvent('piano:diagnostic', { detail: {
      type: 'error', message: `${i}: ${'鍵'.repeat(296)}`, detail: '界\\"\n'.repeat(240),
    } }));
  });
  assert.equal((await first).status(), 200);
  const allSaved = page.waitForResponse(async response => {
    if (response.url() !== url || response.request().method() !== 'POST' || !response.ok()) return false;
    return response.request().postDataJSON().events.at(-1).message.startsWith('41:');
  }, { timeout: 8000 });
  if (received.length < 42) await allSaved;
  else void allSaved.catch(() => {});
  await complete.promise;
  assert.ok(sizes.length > 2 && sizes.every(bytes => bytes <= 16 * 1024));
  assert.deepEqual(received.map(event => Number(event.message.split(':', 1)[0])), Array.from({ length: 42 }, (_, i) => i));
  assert.equal((await (await page.request.get(url)).json()).events.length, 42);

  // A cookie switch in another tab must not make this tab's queued event belong to the new account.
  await page.unroute(url);
  await page.clock.install();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('piano:diagnostic', { detail: { type: 'error', message: 'old tab' } })));
  assert.equal((await page.request.post(`${base}api/register`, { data: { username: 'SecondOwner', key: invite } })).status(), 200);
  const stale = page.waitForResponse(response => response.url() === url && response.request().method() === 'POST');
  await page.clock.fastForward(4100);
  const rejection = await stale;
  assert.equal(rejection.request().postDataJSON().accountId, accountId);
  assert.equal(rejection.status(), 401);
  assert.deepEqual(await (await page.request.get(url)).json(), { events: [] });
});


test('MIDI diagnostics log empty inventories and reconnection without duplicate callbacks', async t => {
  const page = await pageFor(t);
  await catalogue(page, [piece('ports', 'Anschlusstest')]);
  await page.route('**/api/session', route => json(route, { ...activeSession, accountId: '4'.repeat(32) }));
  await page.route('**/api/music/ports/file', route => midiFile(route, midi(65)));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  await page.route('**/api/diagnostics', route => json(route, {}));
  await page.addInitScript(() => {
    const port = { id: 'key', name: 'Testpiano', state: 'connected', onmidimessage: null };
    const access = { inputs: new Map() };
    window.midiRequests = 0;
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => {
      if (++window.midiRequests !== 1) return access;
      return new Promise((_, reject) => {
        window.denyMidi = () => reject(new DOMException('Denied', 'NotAllowedError'));
      });
    } });
    window.testMidiInventory = connected => {
      access.inputs = connected ? new Map([[port.id, port]]) : new Map();
      access.onstatechange();
    };
  });
  await page.clock.install();
  await page.goto(origin);
  await tileButton(page, 'Anschlusstest').click();
  await currentTitle(page, 'Anschlusstest').waitFor();
  const enable = page.getByRole('button', { name: 'Klavier freigeben' });
  assert.deepEqual([await page.evaluate(() => window.midiRequests), await enable.count()], [1, 0],
    'a pending browser request does not block the score or show a second permission action');
  await page.evaluate(() => window.denyMidi());
  await enable.waitFor();
  assert.equal(await page.evaluate(() => window.midiRequests), 1, 'manual fallback only after automatic access fails');
  await enable.click();
  await enable.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#midi-help').isVisible(), false, 'no connection notice for an empty inventory');
  assert.equal(await page.locator('#midi-tip').isVisible(), false, 'no playing hint without an input');
  await page.evaluate(() => {
    for (const connected of [false, true, true, false, false, true]) window.testMidiInventory(connected);
  });
  const sent = page.waitForRequest(request => request.url().endsWith('/api/diagnostics') && request.method() === 'POST', { timeout: 1500 });
  await page.clock.fastForward(4100);
  const { events } = (await sent).postDataJSON();
  assert.deepEqual(events.filter(event => event.type === 'midi-state').map(event => JSON.parse(event.detail)),
    [[], ['Testpiano'], [], ['Testpiano']].map(ports => ({ ports, choice: 'all' })));
});

test('hosted score scrubbing at 390px keeps the bar through keyboard toggle and Start', async t => {
  const page = await pageFor(t, { viewport: { width: 390, height: 844 }, hasTouch: true });
  const id = 'scrub-fixture';
  await catalogue(page, [piece(id, 'Wischtest')]);
  await page.route(`**/api/music/${id}/file`, route => midiFile(route, midi(65)));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  await page.route('**/api/practice', route => json(route, { ok: true }));
  await page.goto(origin);
  await tileButton(page, 'Wischtest').tap();
  await currentTitle(page, 'Wischtest').waitFor();
  await page.getByRole('button', { name: 'Tempo', exact: true }).tap();
  const scroller = page.locator('.stream-pan');
  await scroller.waitFor();
  // The pane observer can replace the scroller on the next frame after changing mode.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.waitForFunction(() => {
    const node = document.querySelector('.stream-pan');
    return node && node.scrollWidth > node.clientWidth;
  });
  await scroller.evaluate(node => {
    node.scrollLeft += 900;
    node.dispatchEvent(new Event('scroll'));
  });
  await page.waitForFunction(() => Number(document.getElementById('bar-number').value) > 1);
  await page.waitForFunction(() => !document.getElementById('hint').textContent.includes('Position in der Notenzeile wählen'));
  const time = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  const scrubbed = await page.locator('#bar-number').inputValue();
  const elapsed = await page.locator('#progress').evaluate(node => node.value);
  await page.locator('#toggle-keys').tap();
  assert.equal(await page.locator('#keyboard').isVisible(), false);
  await page.getByRole('button', { name: 'Start', exact: true }).tap();
  assert.equal(await page.locator('#bar-number').inputValue(), scrubbed);
  assert.equal(await page.locator('#progress').evaluate(node => node.value), elapsed);
});

test('pausing silent Tempo saves the exact time between animation frames', async t => {
  const page = await pageFor(t);
  const id = 'tempo-fixture', written = [];
  await catalogue(page, [piece(id, 'Tempotest')]);
  await page.route(`**/api/music/${id}/file`, route => midiFile(route, midi(65)));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  await page.route('**/api/practice', route => {
    written.push(route.request().postDataJSON());
    return json(route, { ok: true });
  });
  await page.goto(origin);
  await tileButton(page, 'Tempotest').click();
  await page.getByRole('button', { name: 'Tempo', exact: true }).click();
  const time = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.clock.runFor(251);
  const lastFrame = await page.locator('#progress').evaluate(node => node.value);
  assert.ok(lastFrame > 0 && lastFrame < 251, `pause between frames, last frame at ${lastFrame} ms`);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const saved = page.waitForResponse(response => response.url().endsWith('/api/practice') && response.request().method() === 'POST');
  await back(page).click();
  assert.equal((await saved).status(), 200);
  assert.equal(written.at(-1).state.positionMs, 251);
  assert.deepEqual(written.at(-1).events, []);
});

test('switching a running Tempo exercise to a Wait profile saves its exact cursor', async t => {
  const page = await pageFor(t);
  const id = 'profile-cursor', written = [];
  await catalogue(page, [piece(id, 'Profilposition')]);
  await page.route(`**/api/music/${id}/file`, route => midiFile(route, midi(65)));
  await page.route('**/api/profiles', route => json(route, { accountId: activeSession.accountId, slots: {} }));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  await page.route('**/api/practice', route => {
    written.push(route.request().postDataJSON());
    return json(route, { ok: true });
  });
  await page.goto(origin);
  await tileButton(page, 'Profilposition').click();
  await page.locator('[data-mode="tempo"]').click();
  const time = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  await page.locator('#play').click();
  await page.clock.runFor(251);
  await page.getByRole('button', { name: 'Profil 2', exact: true }).click();
  const saved = page.waitForResponse(response => response.url().endsWith('/api/practice') && response.request().method() === 'POST');
  await back(page).click();
  assert.equal((await saved).status(), 200);
  assert.equal(written.at(-1).state.mode, 'wait');
  assert.equal(written.at(-1).state.positionMs, 251);
});

test('returning to the catalogue samples running silent Tempo without changing the displayed frame', async t => {
  const page = await pageFor(t);
  const id = 'tempo-return', written = [];
  await catalogue(page, [piece(id, 'Tempotest')]);
  await page.route(`**/api/music/${id}/file`, route => midiFile(route, midi(65)));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  await page.route('**/api/practice', route => {
    written.push(route.request().postDataJSON());
    return json(route, { ok: true });
  });
  await page.goto(origin);
  await tileButton(page, 'Tempotest').click();
  await page.getByRole('button', { name: 'Tempo', exact: true }).click();
  const time = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.clock.runFor(251);
  const lastFrame = await page.locator('#progress').evaluate(node => node.value);
  assert.ok(lastFrame > 0 && lastFrame < 251);
  await page.evaluate(() => {
    window.checkpointFrames = [];
    document.addEventListener('piano:checkpoint', () => window.checkpointFrames.push(document.getElementById('progress').value));
  });
  const saved = page.waitForResponse(response => response.url().endsWith('/api/practice') && response.request().method() === 'POST');
  await back(page).click();
  assert.equal((await saved).status(), 200);
  assert.equal(written.at(-1).state.positionMs, 251);
  assert.deepEqual(await page.evaluate(() => window.checkpointFrames), [lastFrame]);
});

test('opening a score or listening to its reference does not stage a checkpoint on return', async t => {
  const page = await pageFor(t);
  const id = 'reference-fixture';
  await catalogue(page, [piece(id, 'Hörtest')]);
  await page.route(`**/api/music/${id}/file`, route => midiFile(route, midi(65)));
  await page.route('**/api/practice/resume', route => json(route, { items: [] }));
  await page.route('**/api/practice', route => json(route, { ok: true }));
  await page.goto(origin);
  await page.evaluate(() => {
    window.checkpoints = [];
    document.addEventListener('piano:checkpoint', event => window.checkpoints.push(event.detail));
  });
  for (const reference of [false, true]) {
    await tileButton(page, 'Hörtest').click();
    await currentTitle(page, 'Hörtest').waitFor();
    if (reference) {
      await page.getByRole('button', { name: 'Anhören', exact: true }).click();
      await page.getByRole('button', { name: 'Anhören stoppen', exact: true }).waitFor();
    }
    await back(page).click();
    await tileButton(page, 'Hörtest').waitFor();
  }
  assert.deepEqual(await page.evaluate(() => window.checkpoints), []);
});

test('real loopback resumes after a timer-confirmed early attack without further MIDI', async t => {
  const { createServer } = await import('../server/server.mjs');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'lps-wait-resume-'));
  const local = createServer({ dataDir, allowSetup: true });
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => { local.close(resolve); local.closeAllConnections(); });
    await rm(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${local.address().port}/`;
  const page = await pageFor(t, { viewport: { width: 390, height: 844 } });
  await fakeKeyboard(page);
  assert.equal((await page.request.get(`${base}api/health`)).status(), 200);
  const response = await page.goto(base);
  assert.match(await response.text(), /<html\b[^>]*\bdata-hosted="1"/);
  await page.getByLabel('Benutzername').fill('WaitTest');
  await page.getByLabel('Schlüssel', { exact: true }).fill(randomUUID());
  await page.getByRole('button', { name: 'Admin-Konto anlegen' }).click();
  const threeNotes = midi(65);
  const tail = Buffer.from([0x83, 0x00, 0x90, 69, 80, 48, 0x80, 69, 0]);
  const fixture = Buffer.concat([threeNotes.subarray(0, -4), tail, threeNotes.subarray(-4)]);
  fixture.writeUInt32BE(fixture.length - 22, 18);
  await page.locator('.screen input[type=file]').setInputFiles({ name: 'Einsatz.mid', mimeType: 'audio/midi', buffer: fixture });
  await tileButton(page, 'Einsatz').click();
  await page.locator('#midi-box').waitFor();
  const time = new Date();
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  await page.getByRole('button', { name: 'Im Takt', exact: true }).click();
  await page.evaluate(() => {
    window.testMidi([0x90, 65, 80]);
    window.testMidi([0x80, 65, 0]);
  });
  // The G4 cue is at 10000 ms. Its attack is accepted by the timer, not another MIDI message.
  await page.clock.fastForward(9950);
  await page.evaluate(() => window.testMidi([0x90, 67, 80]));
  assert.match(await page.locator('#last').textContent(), /wartet auf den Einsatz/);
  assert.equal(await page.locator('#count').textContent(), '1 / 3');
  await page.clock.runFor(90);
  assert.equal(await page.locator('#count').textContent(), '2 / 3', await page.locator('#hint').textContent());
  const saved = page.waitForResponse(response => response.url() === `${base}api/practice` && response.request().method() === 'POST');
  await back(page).click();
  assert.equal((await saved).status(), 200);
  await page.getByRole('button', { name: /Weiterüben.*Einsatz/ }).click();
  await currentTitle(page, 'Einsatz').waitFor();
  assert.equal(await page.locator('#key-names').textContent(), 'A4');
});
