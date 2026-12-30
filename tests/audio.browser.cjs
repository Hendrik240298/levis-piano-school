// After npm run build, run with Playwright's Chromium:
// node --test tests/audio.browser.cjs
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

function midi(events) {
  const vlq = n => { const bytes = [n & 127]; while ((n >>= 7)) bytes.unshift((n & 127) | 128); return bytes; };
  let tick = 0;
  const track = Buffer.from([...events, [events.at(-1)[0], 0xff, 0x2f, 0]].flatMap(([at, ...message]) => {
    const delta = at - tick;
    tick = at;
    return [...vlq(delta), ...message];
  }));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(track.length);
  return Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 100, 77, 84, 114, 107]), length, track]);
}

const pedal = midi([[0, 0xff, 0x51, 3, 0x03, 0xd0, 0x90], [360, 0xb0, 64, 127], [360, 0x90, 60, 127],
  [380, 0x80, 60, 0], [640, 0xb0, 64, 0]]);

async function audioPage(t, options) {
  const page = await browser.newPage(options);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => page.close());
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...args) {
      if (target instanceof AudioDestinationNode) {
        window.meter = target.context.createAnalyser();
        connect.call(window.meter, target);
        target = window.meter;
      }
      return connect.call(this, target, ...args);
    };
    window.attacks = [];
    window.releases = [];
    const start = OscillatorNode.prototype.start, stop = OscillatorNode.prototype.stop;
    OscillatorNode.prototype.start = function (at) { window.attacks.push(at); return start.call(this, at); };
    OscillatorNode.prototype.stop = function (at) { window.releases.push(at); return stop.call(this, at); };
    window.peak = () => {
      const samples = new Float32Array(window.meter.fftSize);
      window.meter.getFloatTimeDomainData(samples);
      return samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    };
  });
  return { page, errors };
}

async function open(t, buffer) {
  const { page, errors } = await audioPage(t, { offline: true });
  await page.goto(pathToFileURL(path.resolve(__dirname, '../dist/index.html')).href);
  await page.locator('#file').setInputFiles({ name: 'Synthetic.mid', mimeType: 'audio/midi', buffer });
  await page.locator('#piece-title').filter({ hasText: 'Synthetic' }).waitFor();
  return { page, errors };
}

const wait = (page, condition) => page.waitForFunction(condition, null, { timeout: 5000 });
const pressed = page => page.locator('#listen').getAttribute('aria-pressed');

test('full reference stays audible until pedal-up beyond the last engraved bar', async t => {
  const { page, errors } = await open(t, pedal);
  assert.equal(await page.locator('#bar-total').textContent(), '/ 1');
  assert.equal(await page.locator('#count').textContent(), '0 / 1', 'Wait still has one attack');
  await page.locator('#listen').click();
  await wait(page, () => window.releases.length > 0);
  const duration = await page.evaluate(() => window.releases[0] - window.attacks[0]);
  assert.ok(Math.abs(duration - 0.7) < 0.01, `pedal release must be scheduled 0.7 s after attack, got ${duration}`);
  await wait(page, () => window.meter.context.currentTime > window.attacks[0] + 0.25);
  assert.equal(await pressed(page), 'true');
  assert.ok(await page.evaluate(() => window.peak()) > 0.005, 'native audio remains audible after the last bar');
  assert.equal(await page.locator('#bar-slider').inputValue(), '1');
  await page.locator('#listen[aria-pressed="false"]').waitFor();
  await wait(page, () => window.peak() < 0.0001);
  const attack = await page.evaluate(() => window.attacks[0]);
  await page.locator('#listen').click();
  await wait(page, () => window.attacks.length === 2);
  assert.ok(await page.evaluate(at => window.attacks[1] > at, attack), 'listening restarts after completion');
  assert.deepEqual(errors, []);
});

test('a selected last-bar loop still damps at the engraving boundary', async t => {
  const { page, errors } = await open(t, pedal);
  await page.locator('#loop').click();
  await page.locator('#listen').click();
  await wait(page, () => window.releases.length >= 2);
  const timing = await page.evaluate(() => [window.releases[0] - window.attacks[0], window.attacks[1] - window.attacks[0]]);
  assert.ok(Math.abs(timing[0] - 0.1) < 0.01, `release stays at the bar line: ${timing}`);
  assert.ok(Math.abs(timing[1] - 1) < 0.01, `the loop is exactly one bar: ${timing}`);
  await page.locator('#listen').click();
  assert.equal(await pressed(page), 'false');
  await wait(page, () => window.peak() < 0.0001);
  assert.deepEqual(errors, []);
});

for (const control of ['[data-rate="0.5"]', '[data-hand="right"]']) {
  test(`an interrupted reference can be retried after changing ${control}`, async t => {
    const { page, errors } = await open(t, midi([[0, 0x90, 60, 127], [1000, 0x80, 60, 0]]));
    await page.locator('#listen').click();
    await wait(page, () => window.meter && window.peak() > 0.005);
    await page.evaluate(() => window.meter.context.suspend());
    await page.locator(control).click();
    assert.deepEqual(errors, [], 'changing a control cannot throw from a suspended context');
    assert.equal(await pressed(page), 'false', 'listening is no longer stuck on');
    assert.equal(await page.locator('#play-label').textContent(), 'Start');
    assert.equal(await page.locator(control).getAttribute('aria-pressed'), 'true');
    assert.ok(await page.locator('#audio-error').isVisible());
    assert.match(await page.locator('#audio-error').textContent(), /erneut.*Anhören/);
    // Silent tempo practice is available without resuming the audio context.
    await page.locator('#play').click();
    assert.equal(await page.locator('#play-label').textContent(), 'Pause');
    assert.equal(await page.evaluate(() => window.meter.context.state), 'suspended');
    await page.locator('#listen').click();
    await wait(page, () => window.attacks.length === 2 && window.peak() > 0.005);
    assert.equal(await pressed(page), 'true');
    assert.ok(await page.locator('#audio-error').isHidden());
    assert.deepEqual(errors, []);
  });
}

test('hosted reference listening alone does not write a practice take', async t => {
  const { createServer } = await import('../server/server.mjs');
  const dataDir = await mkdtemp(path.join(tmpdir(), 'lps-reference-'));
  const server = createServer({ dataDir, allowSetup: true });
  const { page, errors } = await audioPage(t);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await page.goto(origin);
  await page.getByLabel('Benutzername').fill('BrowserTest');
  await page.getByLabel('Schlüssel', { exact: true }).fill(randomUUID());
  await page.getByRole('button', { name: 'Admin-Konto anlegen' }).click();
  await page.getByRole('heading', { name: 'Katalog', level: 2 }).waitFor();
  await page.locator('.screen input[type=file]').setInputFiles({ name: 'Synthetic.mid', mimeType: 'audio/midi',
    buffer: midi([[0, 0x90, 60, 127], [1000, 0x80, 60, 0]]) });
  await page.getByRole('button', { name: 'Synthetic üben' }).click();
  const writes = [];
  page.on('request', request => {
    if (request.url() === `${origin}/api/practice` && request.method() === 'POST') writes.push(request.postData());
  });
  await page.locator('#listen').click();
  await wait(page, () => window.meter && window.peak() > 0.005);
  for (const [control, count] of [['[data-rate="0.5"]', 2], ['[data-hand="right"]', 3]]) {
    await page.locator(control).click();
    await page.waitForFunction(count => window.attacks.length === count && window.peak() > 0.005, count);
    assert.equal(await pressed(page), 'true');
  }
  await page.getByRole('button', { name: '← Katalog' }).click();
  await page.getByRole('heading', { name: 'Katalog', level: 2 }).waitFor();
  await wait(page, () => window.peak() < 0.0001);
  const exported = await page.request.get(`${origin}/api/practice/export`);
  assert.equal(exported.ok(), true);
  assert.deepEqual((await exported.json()).takes, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
});
