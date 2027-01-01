// Rebuild the public docs gallery against the real, isolated hosted app.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../server/server.mjs';
import Piano from '../src/core.js';

const output = fileURLToPath(new URL('../docs/showcase/', import.meta.url));
const exercises = [
  { title: 'Morgenlicht', file: 'morgenlicht.mid', root: 60, bpm: 76, shape: [0, 4, 2, 7, 5, 4, 2, 0] },
  { title: 'Kleine Wellen', file: 'kleine-wellen.mid', root: 67, bpm: 84, shape: [0, 2, 4, 2, -2, 0, 2, 0] },
  { title: 'Abendspaziergang', file: 'abendspaziergang.mid', root: 57, bpm: 68, shape: [0, 3, 5, 7, 5, 3, 2, 0] },
];

// Original two-hand exercises for the showcase; the MIDI files are CC0-1.0.
const ppq = 96;
function vlq(value) {
  const bytes = [value & 127];
  while ((value >>= 7)) bytes.unshift((value & 127) | 128);
  return bytes;
}
function chunk(tag, bytes) {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(bytes.length);
  return Buffer.concat([Buffer.from(tag), size, Buffer.from(bytes)]);
}
function track(name, notes, channel) {
  const events = notes.flatMap(({ at, length, pitch }) => [
    { at, data: [0x90 | channel, pitch, 78] },
    { at: at + length, data: [0x80 | channel, pitch, 0] },
  ]).sort((a, b) => a.at - b.at);
  let tick = 0;
  const messages = events.flatMap(({ at, data }) => {
    const delta = at - tick;
    tick = at;
    return [...vlq(delta), ...data];
  });
  return chunk('MTrk', [0, 0xff, 3, name.length, ...Buffer.from(name), ...messages, 0, 0xff, 0x2f, 0]);
}
function exerciseMidi({ root, bpm, shape }) {
  const tempo = Math.round(60000000 / bpm);
  const conductor = chunk('MTrk', [0, 0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255,
    0, 0xff, 0x58, 4, 4, 2, 24, 8, 0, 0xff, 0x2f, 0]);
  const right = [], left = [];
  const bass = [0, 0, 5, 7, 0, 5, 7, 0, 5, 0, 7, 0];
  for (const [bar, offset] of bass.entries()) {
    const at = bar * ppq * 4;
    const first = shape[(2 * bar) % shape.length];
    const second = shape[(2 * bar + 1) % shape.length];
    const phrase = bar === 11 ? [[0, 4, 0]] : bar % 3 === 1
      ? [[0, 1, first], [1, 0.5, second], [1.5, 0.5, first], [2, 2, second]]
      : [[0, 2, first], [2, 1, second], [3, 1, shape[(bar + 3) % shape.length]]];
    right.push(...phrase.map(([beat, beats, step]) => ({ at: at + beat * ppq, length: beats * ppq, pitch: root + step })));
    left.push({ at, length: ppq * 2, pitch: root - 24 + offset },
      { at: at + ppq * 2, length: ppq * 2, pitch: root - 24 + offset + 7 });
  }
  return Buffer.concat([chunk('MThd', [0, 1, 0, 3, 0, ppq]), conductor,
    track('Right Hand', right, 0), track('Left Hand', left, 1)]);
}

// A small snapshot of real Mutopia result metadata; no score or MIDI is fetched.
const editions = new Map([['37', 1], ['38', 2], ['39', 3]]);
async function libraryFetch(input) {
  const url = new URL(input);
  assert.equal(url.origin, 'https://www.mutopiaproject.org');
  if (url.pathname === '/piece-list.html') return new Response(`<table>${[...editions].map(([id, n]) =>
    `<tr><td>E. Satie</td><td><a href="cgibin/piece-info.cgi?id=${id}">Gymnopédie No. ${n}</a></td><td></td><td>Piano</td></tr>`).join('')}</table>`);
  const n = editions.get(url.searchParams.get('id'));
  assert.ok(url.pathname === '/cgibin/piece-info.cgi' && n, 'only Mutopia metadata is allowed in the showcase');
  const stem = `/ftp/SatieE/gymnopedie_${n}/gymnopedie_${n}`;
  return new Response(`<table><tr><td><b>Instrument(s):</b> Piano</td><td><b>Source:</b> Dover Edition</td>
    <td><b>Copyright:</b> Public Domain</td></tr><tr><td><a href="${stem}.mid">MIDI</a></td>
    <td><a href="${stem}-a4.pdf">PDF</a></td></tr></table>`);
}

const screenshotNames = ['uebepult', 'uebepult-vollbild', 'katalog', 'midi-suche', 'weiterueben', 'uebestatistik'];
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const dataDir = await mkdtemp(join(tmpdir(), 'lps-showcase-'));
// Stay close to wall time so real browser and server session clocks can coexist.
const today = new Date();
today.setUTCHours(14, 0, 0, 0);
const demoDate = daysAgo => new Date(+today - daysAgo * 86400_000);
let server, browser;
try {
  server = createServer({ dataDir, allowSetup: true, publicOrigin: '', cookieSecure: false,
    maxMediaBytes: 2 * 1024 * 1024, maxMediaFiles: exercises.length, libraryFetch });
  mock.timers.enable({ apis: ['Date'], now: demoDate(2) });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  const page = await browser.newPage({ viewport: { width: 1120, height: 700 }, timezoneId: 'Europe/Berlin' });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const capture = (name, clip) => page.screenshot({ path: join(dataDir, `${name}.png`), animations: 'disabled', clip });

  await page.context().route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.addInitScript(() => {
    const input = { id: 'showcase', name: 'Demo-Klavier', state: 'connected', onmidimessage: null };
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs: new Map([[input.id, input]]) }) });
    window.demoNote = pitch => {
      input.onmidimessage({ data: Uint8Array.of(0x90, pitch, 78) });
      input.onmidimessage({ data: Uint8Array.of(0x80, pitch, 0) });
    };
  });

  const setup = await page.request.post(`${base}api/setup`, { data: { username: 'Demo', key: randomUUID() } });
  assert.equal(setup.status(), 200);
  assert.equal((await page.request.get(`${base}api/health`)).status(), 200);
  await page.clock.install({ time: demoDate(2) });
  await page.goto(base);
  assert.equal(await page.locator('html').getAttribute('data-hosted'), '1');
  const catalogue = page.locator('.screen');
  const buildVersion = catalogue.locator('.hosted-version');
  await buildVersion.waitFor();
  assert.equal(await buildVersion.textContent(), `v${version}`, 'run npm run build before capturing the showcase');
  const files = exercises.map(exercise => {
    const buffer = exerciseMidi(exercise);
    assert.equal(Piano.makeScore(Piano.readMidi(buffer)).bars.length, 12);
    return { name: `${exercise.title}.mid`, mimeType: 'audio/midi', buffer };
  });
  await page.locator('.screen input[type=file]').setInputFiles(files);
  await page.getByText('Hochgeladen: 3 Dateien.', { exact: true }).waitFor();
  await page.reload(); // Dismiss the transient upload status before photography.

  const visits = [
    { piece: 1, daysAgo: 2, attacks: 18 }, { piece: 2, daysAgo: 1, attacks: 24 }, { piece: 0, daysAgo: 0, attacks: 36 },
  ];
  for (const { piece, daysAgo, attacks } of visits) {
    const { title } = exercises[piece];
    mock.timers.setTime(+demoDate(daysAgo));
    await page.clock.setSystemTime(demoDate(daysAgo));
    await button(`${title} üben`).click();
    await page.locator('main.app').getByRole('heading', { name: title, exact: true }).waitFor();
    await button('Tempo').click();
    await button('50 %').click();
    await button('Rechts').click();
    if (piece === 0) {
      await button('Loop').click();
      await page.locator('#loop-to').fill('8');
      await page.locator('#loop-from').fill('5');
      await page.locator('#loop-from').press('Tab');
      await page.locator('#bar-number').fill('6');
      await page.locator('#bar-number').press('Tab');
    }
    const score = Piano.makeScore(Piano.readMidi(files[piece].buffer));
    const pitches = score.timed.filter(note => note.hand === 'right').map(note => note.pitch);
    assert.ok(pitches.length);
    for (let i = 0; i < attacks; i++) {
      await page.clock.fastForward(1650);
      await page.evaluate(pitch => window.demoNote(pitch), pitches[i % pitches.length]);
    }
    await page.getByText('Verbunden', { exact: true }).waitFor();
    await button('← Katalog').click();
    await page.getByRole('button', { name: new RegExp(`^Weiterüben · ${title} ·`) }).waitFor();
  }

  const resume = button('Weiterüben · Morgenlicht · Takte 5–8');
  const recents = catalogue.locator('.tile-grid').first();
  for (const { title } of exercises) await recents.getByRole('button', { name: `${title} üben`, exact: true }).waitFor();
  await capture('katalog', { x: 0, y: 0, width: 1120, height: 540 });
  await page.setViewportSize({ width: 650, height: 700 });
  const { y, height } = await resume.boundingBox();
  await capture('weiterueben', { x: 0, y: 0, width: 650, height: Math.ceil(y + height + 12) });
  await page.setViewportSize({ width: 1120, height: 700 });
  await resume.click();
  await page.locator('#bar-number').waitFor();
  assert.equal(await page.locator('#bar-number').inputValue(), '6');
  assert.equal(await button('Rechts').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('50 %').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#loop-from').inputValue(), '5');
  assert.equal(await page.locator('#loop-to').inputValue(), '8');
  assert.ok(await button('Start').isVisible(), 'resuming must not start playback');
  await button('Beide').click();
  await button('Warten').click();
  await button('Fingersatz').click();
  await page.locator('#score [data-note]').first().waitFor();
  await capture('uebepult');
  const scorePane = page.locator('#pane-score');
  const openHeight = (await scorePane.boundingBox()).height;
  await button('Bedienfeld einklappen').click();
  await page.locator('#drawer').waitFor({ state: 'hidden' });
  assert.ok((await scorePane.boundingBox()).height > openHeight, 'collapsed chrome leaves more room for notation');
  assert.ok(await page.locator('#pane-keys').isVisible());
  await capture('uebepult-vollbild');
  await button('Bedienfeld ausklappen').click();
  await button('← Katalog').click();
  await page.setViewportSize({ width: 820, height: 700 });

  await button('MIDI suchen').click();
  const search = page.getByRole('dialog', { name: 'MIDI suchen' });
  await search.getByRole('searchbox').fill('Gymnopédie');
  await search.getByRole('searchbox').press('Enter');
  await search.getByText('3 Fassungen gefunden.', { exact: true }).waitFor();
  assert.equal(await search.getByRole('link', { name: 'Notenblatt (PDF)' }).count(), 3);
  await capture('midi-suche');
  await search.getByRole('button', { name: 'Schließen' }).click();

  await button('Übestatistik').click();
  const stats = page.getByRole('dialog', { name: 'Übestatistik' });
  await stats.getByRole('heading', { name: 'Pro Stück' }).waitFor();
  for (const { attacks } of visits) assert.equal(await stats.getByText(`· ${attacks} Anschläge`, { exact: false }).count(), 2);
  const pending = page.waitForEvent('download');
  await stats.getByRole('link', { name: 'Übungsdaten exportieren (JSON)' }).click();
  const journal = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  assert.equal(journal.takes.flatMap(take => take.events).filter(event => event[1] === 0x90).length, 78);
  await capture('uebestatistik');
  assert.deepEqual(errors, []);

  await mkdir(output, { recursive: true });
  for (const name of screenshotNames) await writeFile(join(output, `${name}.png`), await readFile(join(dataDir, `${name}.png`)));
  for (const [i, { file }] of exercises.entries()) await writeFile(join(output, file), files[i].buffer);
  console.log(`Captured ${screenshotNames.length} screenshots and ${exercises.length} example MIDIs; verified ${journal.takes.length} takes.`);
} finally {
  try { await browser?.close(); }
  finally {
    mock.timers.reset();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
}
