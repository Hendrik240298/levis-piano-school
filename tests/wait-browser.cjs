// Optional standalone regression: after npm run build, run with Playwright and
// Chromium installed (e.g. on NODE_PATH): node --test tests/wait-browser.cjs
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

function fixture(notes) {
  const varint = value => {
    const bytes = [value & 127];
    while ((value >>= 7) > 0) bytes.unshift((value & 127) | 128);
    return bytes;
  };
  const events = notes.flatMap(([tick, pitch]) => [[tick, 0x90, pitch, 72], [tick + 24, 0x80, pitch, 0]])
    .sort(([a], [b]) => a - b);
  let previous = 0;
  const track = events.flatMap(([tick, ...message]) => {
    const delta = tick - previous;
    previous = tick;
    return [...varint(delta), ...message];
  });
  track.push(0, 0xff, 0x2f, 0);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(track.length);
  return Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 77, 84, 114, 107]),
    length, Buffer.from(track)]);
}

async function open(t, notes, width = 1280, context) {
  const page = context ? await context.newPage() : await browser.newPage({ viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: width === 390 });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(() => {
    const inputs = new Map(['A', 'B'].map(id => [id, { id, name: `Port ${id}`, state: 'connected' }]));
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs }) });
    window.stroke = (port, ...data) => inputs.get(port).onmidimessage({ data: Uint8Array.from(data) });
  });
  await page.goto(pathToFileURL(process.env.PIANO_TEST_HTML || path.resolve(__dirname, '../dist/index.html')).href);
  await page.locator('#file').setInputFiles({ name: 'Synthetic.mid', mimeType: 'audio/midi', buffer: fixture(notes) });
  await page.locator('#piece-title').filter({ hasText: 'Synthetic' }).waitFor();
  await page.locator('#midi').click();
  await page.locator('#midi-label').filter({ hasText: 'MIDI-Eingänge verbunden' }).waitFor();
  // Freeze time after loading, then deliver exact, deterministic RAF timestamps.
  const time = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));
  return page;
}

const stroke = (page, port, ...data) => page.evaluate(args => window.stroke(...args), [port, ...data]);
const down = (page, pitch, port = 'A', channel = 0) => stroke(page, port, 0x90 + channel, pitch, 72);
const up = (page, pitch, port = 'A', channel = 0) => stroke(page, port, 0x80 + channel, pitch, 0);
const count = page => page.locator('#count').textContent();
const bar = page => page.locator('#bar-slider').inputValue();
const scroll = page => page.locator('.stream-pan').evaluate(node => node.scrollLeft);
const held = (page, pitch) => page.locator(`#keyboard [data-pitch="${pitch}"].is-down`).count();
const jump = async (page, value) => {
  const number = page.locator('#bar-number');
  await number.fill(String(value));
  await number.press('Enter');
};
const loopTo = async (page, value) => {
  await page.locator('#loop').click();
  const end = page.locator('#loop-to');
  await end.fill(String(value));
  await end.press('Tab');
};

for (const width of [1280, 390]) test(`mirrored releases, repeated notes and single-port selection (${width}px)`, async t => {
  const page = await open(t, [[0, 60], [48, 60], [96, 64], [96, 67]], width);
  assert.equal(await page.locator('#midi-picker').inputValue(), 'all');
  await down(page, 60);
  await down(page, 60, 'B', 1);
  assert.equal(await count(page), '1 / 3');
  assert.equal(await held(page, 60), 1);
  await stroke(page, 'B', 0x91, 60, 0);
  await up(page, 60);
  assert.equal(await held(page, 60), 0);
  await down(page, 60, 'B', 1);
  await down(page, 60);
  assert.equal(await count(page), '2 / 3');
  assert.match(await page.locator('#last').textContent(), /C4 · Kanal 2 · angenommen/);
  await page.locator('#midi-box summary').click();
  await page.locator('#midi-picker').selectOption('A');
  await down(page, 64, 'B');
  assert.equal(await held(page, 64), 0);
  await down(page, 61);
  await down(page, 64);
  await down(page, 67);
  assert.equal(await count(page), '3 / 3');
});

test('only the focused practice tab advances on a shared MIDI stroke', async t => {
  // Full Chromium provides real tab focus and visibility; headless shell keeps both pages active.
  const tabBrowser = await chromium.launch({ channel: 'chromium' });
  t.after(() => tabBrowser.close());
  const context = await tabBrowser.newContext();
  const notes = [[0, 60], [48, 62]];
  const first = await open(t, notes, 1280, context);
  const second = await open(t, notes, 1280, context);
  for (const page of [first, second]) {
    const cdp = await page.context().newCDPSession(page);
    // Playwright otherwise emulates focus on every page, unlike normal tabs.
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  }
  await second.bringToFront();
  await second.waitForFunction(() => document.hasFocus() && !document.hidden);
  assert.ok(await first.evaluate(() => !document.hasFocus() || document.hidden));
  await down(first, 60);
  await down(second, 60);
  assert.equal(await count(second), '1 / 2');
  assert.equal(await count(first), '0 / 2');
  await first.bringToFront();
  await first.waitForFunction(() => document.hasFocus() && !document.hidden);
  assert.equal(await held(second, 60), 0, 'leaving the tab clears its stale held keys');
  await up(first, 60);
  await up(second, 60);
  await down(second, 60);
  await down(first, 60);
  assert.equal(await count(first), '1 / 2');
  assert.equal(await held(second, 60), 0, 'a background tab cannot light a shared key');
});

test('timed exact seek into a same-bar rest waits for the real onset', async t => {
  const page = await open(t, [[0, 61], [384 + 192, 65], [768, 67]]);
  await page.locator('[data-pace="timed"]').click();
  await jump(page, 2);
  assert.equal(await bar(page), '2');
  const start = await scroll(page);
  await down(page, 65);
  assert.equal(await count(page), '1 / 3');
  assert.match(await page.locator('#last').textContent(), /noch zu früh/);
  await up(page, 65);
  await page.clock.runFor(400);
  assert.ok(await scroll(page) > start);
  assert.equal(await bar(page), '2');
  await page.clock.runFor(640);
  assert.equal(await count(page), '1 / 3');
  await down(page, 65);
  assert.equal(await count(page), '2 / 3');
});

test('a far timed cue stays eligible even while its bar is not mounted', async t => {
  const page = await open(t, [[0, 60], [384 * 12 + 96, 67], [384 * 13, 69]], 390);
  await page.locator('[data-pace="timed"]').click();
  await jump(page, 2);
  assert.equal(await page.locator('.measure-hit[data-bar="12"]').count(), 0);
  assert.equal(await page.locator('#key-names').textContent(), 'G4');
  await down(page, 67);
  assert.match(await page.locator('#last').textContent(), /noch zu früh/);
  assert.equal(await count(page), '1 / 3');
  await up(page, 67);
  await page.clock.fastForward(11000);
  assert.equal(await bar(page), '7');
  await page.locator('[data-view="page"]').click();
  assert.equal(await page.locator('.measure-hit[data-bar="12"]').count(), 0);
  await page.clock.fastForward(12000);
  assert.equal(await bar(page), '13');
  assert.equal(await count(page), '1 / 3');
  await down(page, 67);
  assert.equal(await count(page), '2 / 3');
});

test('free seek can accept an off-window target without jumping the clock', async t => {
  const page = await open(t, [[0, 60], [384 * 12, 67], [384 * 13, 69]]);
  await jump(page, 2);
  assert.equal(await page.locator('.measure-hit[data-bar="12"]').count(), 0);
  const start = await scroll(page);
  await down(page, 67);
  assert.equal(await count(page), '2 / 3');
  assert.equal(await scroll(page), start);
  await page.clock.fastForward(2000);
  assert.equal(await bar(page), '3');
});

test('manual scrolling pauses matching and resumes timed Wait from the scrubbed position', async t => {
  const page = await open(t, [[0, 60], [288, 65], [384, 67]], 390);
  await page.locator('[data-pace="timed"]').click();
  await down(page, 60);
  await up(page, 60);
  await page.clock.runFor(250);
  const scroller = page.locator('.stream-pan');
  const pan = await scroller.evaluate(node => {
    const before = node.scrollLeft;
    node.scrollLeft += 12;
    // MIDI arrives before the browser delivers this native scroll event.
    window.stroke('A', 0x90, 65, 72);
    window.stroke('A', 0x80, 65, 0);
    return { before, left: node.scrollLeft, hint: document.getElementById('hint').textContent,
      count: document.getElementById('count').textContent };
  });
  assert.ok(pan.left > pan.before);
  assert.match(pan.hint, /Position in der Notenzeile wählen/);
  assert.equal(pan.count, '1 / 3');
  assert.equal(await scroll(page), pan.left);
  await scroller.evaluate(node => node.dispatchEvent(new Event('scrollend')));
  assert.equal(await scroll(page), pan.left);
  await page.clock.runFor(150);
  assert.ok(await scroll(page) > pan.left);
  await down(page, 65);
  assert.match(await page.locator('#last').textContent(), /noch zu früh/);
  await up(page, 65);
  await page.clock.fastForward(1500);
  await down(page, 65);
  assert.equal(await count(page), '2 / 3');
});

test('a keyboard-pane redraw before the native scroll event preserves the exact Tempo start at 390px', async t => {
  const page = await open(t, [[0, 60], [384, 65], [768, 67], [1152, 69]], 390);
  await page.locator('[data-mode="tempo"]').click();
  const { insideThird, scrubbed } = await page.evaluate(() => {
    const scroller = document.querySelector('.stream-pan');
    const third = document.querySelector('.measure-hit[data-bar="2"]');
    const px = Number(third.dataset.xStart) + (Number(third.dataset.xEnd) - Number(third.dataset.xStart)) * .4;
    const guide = document.querySelector('.stream-guide').getBoundingClientRect();
    const zoom = scroller.getBoundingClientRect().width / scroller.clientWidth;
    scroller.scrollLeft += (third.getBoundingClientRect().left - guide.left) / zoom + px - Number(third.dataset.xStart);
    // Commit a native scroll offset and redraw in the same task, before the queued scroll event.
    const scrubbed = scroller.scrollLeft;
    document.getElementById('toggle-keys').click();
    document.getElementById('play').click();
    return { insideThird: Number(document.getElementById('progress').value), scrubbed };
  });
  assert.ok(scrubbed > 0);
  assert.equal(await bar(page), '3');
  assert.ok(insideThird > 4000 && insideThird < 6000, `keep the within-bar position, got ${insideThird} ms`);
});

test('timed legato still buffers a changing chord through release and ignores extra keys', async t => {
  const page = await open(t, [[0, 60], [0, 64], [96, 60], [96, 67], [192, 69]]);
  await page.locator('[data-pace="timed"]').click();
  await down(page, 61);
  await down(page, 60);
  await down(page, 64);
  assert.equal(await count(page), '1 / 3');
  await up(page, 64);
  await down(page, 67);
  assert.match(await page.locator('#last').textContent(), /wartet auf den Einsatz/);
  await up(page, 60);
  await up(page, 67);
  await page.clock.runFor(460);
  assert.equal(await count(page), '1 / 3');
  await page.clock.runFor(80);
  assert.equal(await count(page), '2 / 3');
  await page.clock.runFor(490);
  await down(page, 69);
  assert.equal(await count(page), '3 / 3');
});

test('timed exact seek in a loop preserves the leading and trailing rests at the wrap', async t => {
  const page = await open(t, [[96, 60], [288, 65], [384, 67]]);
  await page.locator('[data-pace="timed"]').click();
  await loopTo(page, 1);
  await jump(page, 1);
  const start = await scroll(page);
  await down(page, 60);
  assert.equal(await count(page), '0 / 2');
  await up(page, 60);
  await page.clock.runFor(520);
  await down(page, 60);
  await up(page, 60);
  await page.clock.runFor(1030);
  await down(page, 65);
  await up(page, 65);
  assert.equal(await count(page), '0 / 2');
  const last = await scroll(page);
  await page.clock.runFor(480);
  assert.ok(await scroll(page) > last);
  await page.clock.runFor(80);
  assert.ok(await scroll(page) < last);
  assert.ok(await scroll(page) >= start);
  await down(page, 60);
  assert.equal(await count(page), '0 / 2');
  await up(page, 60);
  await page.clock.runFor(490);
  await down(page, 60);
  assert.equal(await count(page), '1 / 2');
});

test('switching Wait profiles preserves the remaining loop travel', async t => {
  const page = await open(t, [[96, 60], [288, 65], [384, 67]]);
  await page.getByRole('button', { name: 'Profil 2', exact: true }).click();
  await page.locator('[data-pace="timed"]').click();
  await page.locator('#profile-save').click();
  await page.getByRole('button', { name: 'Profil 1', exact: true }).click();
  await loopTo(page, 1);
  await down(page, 60);
  await up(page, 60);
  await page.clock.runFor(1040);
  await down(page, 65);
  await up(page, 65);
  await page.clock.runFor(100);
  await page.getByRole('button', { name: 'Profil 2', exact: true }).click();
  const tail = await scroll(page);
  await down(page, 60);
  await up(page, 60);
  assert.equal(await count(page), '0 / 2', 'a note in the trailing rest is still early');
  assert.ok(await scroll(page) >= tail);
  await page.clock.runFor(1000);
  await down(page, 60);
  assert.equal(await count(page), '1 / 2');
});

test('a timed seek into the loop’s trailing rest reaches the next repetition', async t => {
  const page = await open(t, [[96, 60], [288, 65], [768, 67]]);
  await page.locator('[data-pace="timed"]').click();
  await loopTo(page, 2);
  assert.equal(await page.locator('#loop-to').inputValue(), '2');
  assert.equal(await page.locator('.measure-hit.is-loop[data-bar="1"]').count(), 1);
  assert.equal(await count(page), '0 / 2');
  await jump(page, 2);
  assert.equal(await bar(page), '2');
  assert.equal(await count(page), '0 / 2', await page.locator('#hint').textContent());
  assert.equal(await page.locator('#key-names').textContent(), 'C4');
  await down(page, 60);
  assert.match(await page.locator('#last').textContent(), /noch zu früh/);
  await up(page, 60);
  await page.clock.fastForward(2040);
  assert.equal(await bar(page), '1');
  assert.equal(await count(page), '0 / 2');
  await page.clock.fastForward(535);
  await down(page, 60);
  assert.equal(await count(page), '1 / 2');
});
