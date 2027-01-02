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

function fixture(notes, tempo) {
  const varint = value => {
    const bytes = [value & 127];
    while ((value >>= 7) > 0) bytes.unshift((value & 127) | 128);
    return bytes;
  };
  const events = notes.flatMap(([tick, pitch]) => [[tick, 0x90, pitch, 72], [tick + 24, 0x80, pitch, 0]])
    .sort(([a], [b]) => a - b);
  let previous = 0;
  const tempoEvent = tempo ? [0, 0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255] : [];
  const track = events.flatMap(([tick, ...message]) => {
    const delta = tick - previous;
    previous = tick;
    return [...varint(delta), ...message];
  });
  track.push(0, 0xff, 0x2f, 0);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(tempoEvent.length + track.length);
  return Buffer.concat([Buffer.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 77, 84, 114, 107]),
    length, Buffer.from([...tempoEvent, ...track])]);
}

async function open(t, notes, width = 1280, context) {
  const page = context ? await context.newPage() : await browser.newPage({ viewport: { width, height: 900 }, isMobile: width === 390, hasTouch: width === 390 });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(() => {
    const inputs = new Map(['A', 'B'].map(id => [id, { id, name: `Port ${id}`, state: 'connected' }]));
    navigator.permissions.query = async () => ({ state: 'granted' });
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({ inputs }) });
    window.stroke = (port, ...data) => inputs.get(port).onmidimessage({ data: Uint8Array.from(data) });
  });
  await page.goto(pathToFileURL(process.env.PIANO_TEST_HTML || path.resolve(__dirname, '../dist/index.html')).href);
  await page.locator('#file').setInputFiles({ name: 'Synthetic.mid', mimeType: 'audio/midi', buffer: fixture(notes) });
  await page.locator('#piece-title').filter({ hasText: 'Synthetic' }).waitFor();
  await page.locator('#midi-box').waitFor();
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

async function openMidiStatus(t, permission, width = 390, mobile = true) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile });
  page.setDefaultTimeout(2500);
  t.after(() => page.close());
  await page.addInitScript(permission => {
    const port = (id, name) => ({ id, name, state: 'connected' });
    const through = port('through', 'Through Port 0');
    const piano = port('piano', 'MIDI bridge');
    const other = port('other', 'Virtual MIDI');
    const access = { inputs: new Map(permission === 'granted' ? [[through.id, through]] : []) };
    const byId = { through, piano, other };
    window.midiRequests = [];
    navigator.permissions.query = async ({ name }) => {
      if (name !== 'midi' || permission === 'unknown') throw new TypeError('Unknown permission');
      return { state: permission };
    };
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: async options => {
      window.midiRequests.push(options);
      if (permission === 'prompt' && window.midiRequests.length === 1) throw new DOMException('Denied', 'NotAllowedError');
      return access;
    } });
    window.stroke = (id, ...data) => access.inputs.get(id).onmidimessage({ data: Uint8Array.from(data) });
    window.inventory = (...ports) => {
      for (const id of ports) access.inputs.set(id, byId[id]);
      for (const [id, input] of access.inputs) input.state = ports.includes(id) ? 'connected' : 'disconnected';
      access.onstatechange();
    };
  }, permission);
  await page.goto(pathToFileURL(process.env.PIANO_TEST_HTML || path.resolve(__dirname, '../dist/index.html')).href);
  return page;
}

test('granted MIDI listens automatically and the first played note confirms the connection', async t => {
  const page = await openMidiStatus(t, 'granted');
  const label = page.locator('#midi-label');
  const picker = page.locator('#midi-picker');
  const help = page.locator('#midi-help');
  await page.waitForFunction(() => window.midiRequests.length === 1);
  assert.deepEqual(await page.evaluate(() => window.midiRequests), [{ sysex: false }]);
  assert.equal(await page.getByRole('button', { name: 'Klavier freigeben' }).count(), 0);
  assert.equal(await label.textContent(), 'Nicht verbunden', 'a system port alone is not a piano');
  assert.equal(await help.isVisible(), false, 'waiting for a first note is not an error');
  await page.locator('#test-box summary').tap();
  await page.locator('#test-keys button').first().press('Enter');
  assert.equal(await label.textContent(), 'Nicht verbunden', 'demo keys do not verify MIDI');

  await page.locator('#file').setInputFiles({ name: 'Synthetic.mid', mimeType: 'audio/midi', buffer: fixture([[0, 60], [48, 62]]) });
  await page.locator('#piece-title').filter({ hasText: 'Synthetic' }).waitFor();
  assert.equal(await page.locator('#midi-box').isVisible(), false, 'one input is automatic');
  await page.evaluate(() => window.inventory('through', 'piano', 'other'));
  const chooser = page.locator('#midi-box summary');
  assert.equal(await chooser.getAttribute('aria-label'), 'Eingang wählen');
  assert.ok(await chooser.isVisible());
  assert.equal(await page.locator('.bar #midi-box').count(), 1, 'input selection shares the connection header');
  assert.equal(await page.locator('#drawer-aux').isVisible(), false, 'no input row in the drawer');
  assert.equal(await picker.isVisible(), false, 'the selector is disclosed only on demand');
  await stroke(page, 'piano', 0xf8);
  await stroke(page, 'piano', 0xb0, 64, 127);
  await up(page, 60, 'piano');
  await stroke(page, 'piano', 0x90, 60, 0);
  assert.equal(await label.textContent(), 'Nicht verbunden', 'ports, clock, pedal and releases do not verify MIDI');
  await down(page, 60, 'piano');
  assert.equal(await label.textContent(), 'Verbunden');
  assert.equal(await help.isVisible(), false);
  assert.equal(await count(page), '1 / 2', 'the confirming note also counts in practice');
  await up(page, 60, 'piano');

  const chrome = page.locator('#chrome');
  const originalHeight = await chrome.evaluate(node => node.offsetHeight);
  await chooser.tap();
  assert.ok(await picker.isVisible());
  assert.equal(await chrome.evaluate(node => node.offsetHeight), originalHeight, 'opening the menu does not shrink the score');
  const bounds = await page.locator('.midi-panel').boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390, 'the menu fits on a phone');
  assert.deepEqual(await picker.locator('option').allTextContents(), ['Automatisch', 'Through Port 0', 'MIDI bridge', 'Virtual MIDI']);
  await picker.selectOption('other');
  await down(page, 62, 'piano');
  assert.equal(await label.textContent(), 'Nicht verbunden', 'an excluded input cannot verify the selected one');
  assert.equal(await count(page), '1 / 2');
  await picker.selectOption('piano');
  assert.equal(await label.textContent(), 'Verbunden', 'the previously verified input is still present');
  await picker.press('Escape');
  assert.equal(await picker.isVisible(), false);
  assert.ok(await chooser.evaluate(node => document.activeElement === node));
  await page.evaluate(() => window.inventory('through', 'other'));
  assert.equal(await label.textContent(), 'Nicht verbunden', 'system ports do not hide the loss of the piano');
  await page.evaluate(() => window.inventory('through', 'piano', 'other'));
  assert.equal(await label.textContent(), 'Nicht verbunden', 'the reappearing input must deliver a new note');
  await down(page, 62, 'piano');
  assert.equal(await label.textContent(), 'Verbunden');
  assert.equal(await count(page), '2 / 2');
  await page.evaluate(() => window.inventory('piano'));
  assert.equal(await chooser.isVisible(), false, 'the extra control disappears when only one input remains');
  assert.equal(await label.textContent(), 'Verbunden');
});

for (const width of [480, 621]) test(`MIDI header fits before the first note at ${width}px`, async t => {
  const page = await openMidiStatus(t, 'granted', width, false);
  const title = page.locator('#piece-title');
  const chooser = page.locator('#midi-box summary');
  const picker = page.locator('#midi-picker');
  const header = page.locator('.bar');
  await page.locator('#file').setInputFiles({ name: 'Synthetic.mid', mimeType: 'audio/midi', buffer: fixture([[0, 60], [48, 62]]) });
  await title.filter({ hasText: 'Synthetic' }).waitFor({ state: 'attached' });
  await page.locator('#midi-tip').waitFor();
  assert.equal(await chooser.isVisible(), false);

  const layout = () => header.evaluate(bar => {
    const bounds = selector => bar.querySelector(selector).getBoundingClientRect().toJSON();
    const text = selector => {
      const range = document.createRange();
      range.selectNodeContents(bar.querySelector(selector));
      return range.getBoundingClientRect().toJSON();
    };
    return { bar: bar.getBoundingClientRect().toJSON(), title: bounds('#piece-title'),
      titleText: text('#piece-title'), status: bounds('#midi-status'), tip: text('#midi-tip'),
      chooser: bounds('#midi-box summary'), collapse: bounds('#collapse'), openFile: bounds('#choose') };
  });
  const contains = (outer, inner) => inner.width > 0 && inner.height > 0 &&
    outer.left <= inner.left && outer.right >= inner.right && outer.top <= inner.top && outer.bottom >= inner.bottom;
  const sharesRow = (a, b) => a.top < b.bottom && b.top < a.bottom;
  const one = await layout();
  await page.evaluate(() => window.inventory('through', 'other'));
  await chooser.waitFor();
  const two = await layout();

  assert.equal(two.bar.height, one.bar.height, 'adding the chevron must not add a header row');
  for (const [ports, geometry] of [[1, one], [2, two]]) {
    assert.ok(contains(geometry.bar, geometry.title) && contains(geometry.title, geometry.titleText), `${ports} input(s): piece title must fit (box ${geometry.title.width}px, text ${geometry.titleText.width}px)`);
    assert.ok(contains(geometry.status, geometry.tip), `${ports} input(s): first-note hint fits within the status`);
    assert.ok(sharesRow(geometry.status, geometry.openFile) && sharesRow(geometry.status, geometry.collapse),
      `${ports} input(s): MIDI status and collapse stay on the file-control row`);
  }
  assert.equal(await page.locator('#midi-label').textContent(), 'Nicht verbunden');
  assert.equal(await page.locator('#midi-tip').textContent(), 'Taste spielen');
  assert.ok(contains(two.bar, two.chooser) && sharesRow(two.status, two.chooser) &&
    two.status.right <= two.chooser.left && two.chooser.right <= two.collapse.left, 'chevron fits between status and collapse');
  await chooser.click();
  await picker.waitFor();
  assert.equal((await layout()).bar.height, one.bar.height, 'opening the picker must not resize the header');
  const panel = await page.locator('.midi-panel').boundingBox();
  assert.ok(panel.x >= 0 && panel.x + panel.width <= width, 'the picker panel fits the viewport');
  await picker.selectOption('other');
  assert.equal(await picker.inputValue(), 'other');
  await picker.press('Escape');
  assert.equal(await picker.isVisible(), false);
  assert.ok(await chooser.evaluate(node => document.activeElement === node));
});

for (const [first, second] of [['piano', 'other'], ['other', 'piano']]) test(`mirrored MIDI needs a fresh note after unplugging (${first} first)`, async t => {
  const page = await openMidiStatus(t, 'granted');
  const label = page.locator('#midi-label');
  await page.waitForFunction(() => window.midiRequests.length === 1);
  await page.locator('#file').setInputFiles({ name: 'Synthetic.mid', mimeType: 'audio/midi', buffer: fixture([[0, 60], [48, 60]]) });
  await page.locator('#piece-title').filter({ hasText: 'Synthetic' }).waitFor();
  const time = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(+time + 1000));

  await page.evaluate(() => window.inventory('piano', 'other'));
  await down(page, 60, first);
  await down(page, 60, second, 1);
  assert.equal(await label.textContent(), 'Verbunden');
  assert.equal(await count(page), '1 / 2', 'the mirrored first note counts once');
  assert.match(await page.locator('#last').textContent(), /Kanal 1 · angenommen/);
  await up(page, 60, second, 1);
  await up(page, 60, first);

  await page.evaluate(() => window.inventory('piano', 'other', 'through'));
  assert.equal(await label.textContent(), 'Verbunden', 'adding an unconfirmed port preserves confirmation');
  await page.evaluate(() => window.inventory('piano', 'other'));
  assert.equal(await label.textContent(), 'Verbunden', 'removing an unconfirmed port preserves confirmation');

  await page.evaluate(() => window.inventory('other'));
  assert.equal(await label.textContent(), 'Nicht verbunden', 'the silent mirror cannot keep the connection confirmed');
  await page.evaluate(() => window.inventory('piano', 'other'));
  assert.equal(await label.textContent(), 'Nicht verbunden', 'reconnecting alone does not confirm the connection');
  assert.equal(await count(page), '1 / 2');
  await down(page, 60, first);
  assert.equal(await label.textContent(), 'Verbunden');
  assert.equal(await count(page), '2 / 2');
});

for (const permission of ['prompt', 'unknown']) test(`MIDI waits for a user action when permission is ${permission}`, async t => {
  const page = await openMidiStatus(t, permission, 320);
  const enable = page.getByRole('button', { name: 'Klavier freigeben' });
  await enable.waitFor();
  const { button, text, width, height } = await enable.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return {
      button: element.getBoundingClientRect().toJSON(), text: range.getBoundingClientRect().toJSON(),
      width: document.documentElement.clientWidth, height: document.documentElement.clientHeight,
    };
  });
  assert.equal(width, 320);
  assert.ok(button.left >= 0 && button.top >= 0 && button.right <= width && button.bottom <= height,
    'the MIDI permission button is inside the viewport');
  assert.ok(text.width > 0 && text.left >= button.left && text.top >= button.top &&
    text.right <= button.right && text.bottom <= button.bottom,
    `the MIDI permission label must fit its button (text right: ${text.right}, button right: ${button.right})`);
  assert.deepEqual(await page.evaluate(() => window.midiRequests), []);
  await enable.tap();
  if (permission === 'prompt') {
    await page.getByText('Der Browser hat MIDI nicht freigegeben.', { exact: false }).waitFor();
    assert.ok(await enable.isEnabled());
    await enable.tap();
  }
  await enable.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#midi-help').isVisible(), false);
  assert.equal(await page.locator('#midi-label').textContent(), 'Nicht verbunden');
  await page.evaluate(() => window.inventory('piano'));
  await down(page, 60, 'piano');
  assert.equal(await page.locator('#midi-label').textContent(), 'Verbunden');
  assert.equal(await page.evaluate(() => window.midiRequests.length), permission === 'prompt' ? 2 : 1);
});

const bar = page => page.locator('#bar-slider').inputValue();
const scroll = page => page.locator('.stream-pan').evaluate(node => node.scrollLeft);
const held = (page, pitch) => page.locator(`#keyboard [data-pitch="${pitch}"].is-down`).count();
const jump = async (page, value) => {
  const touch = page.locator('#bar-touch');
  if (await touch.isVisible()) {
    await touch.tap();
    const picker = page.getByRole('dialog', { name: 'Zu Takt springen' });
    for (const digit of String(value)) await picker.getByRole('button', { name: digit, exact: true }).tap();
    await picker.getByRole('button', { name: 'Springen', exact: true }).tap();
    return;
  }
  const number = page.locator('#bar-number');
  await number.fill(String(value));
  await number.press('Enter');
};
const loopTo = async (page, value) => {
  await page.locator('#loop').click();
  const touch = page.locator('#loop-to-touch');
  if (await touch.isVisible()) {
    await touch.tap();
    const picker = page.getByRole('dialog', { name: 'Bis Takt', exact: true });
    for (const digit of String(value)) await picker.getByRole('button', { name: digit, exact: true }).tap();
    await picker.getByRole('button', { name: 'Übernehmen', exact: true }).tap();
    return;
  }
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

test('a small scroll correction at the same cue does not lose the first chord attack', async t => {
  const page = await open(t, [[0, 53], [192, 60], [192, 69], [384, 74]], 1024);
  await page.locator('[data-pace="free"]').click();
  await down(page, 53);
  await up(page, 53);
  await page.clock.runFor(875);
  await down(page, 60);
  assert.equal(await count(page), '1 / 3');
  await page.clock.runFor(28);

  const offset = await page.locator('.stream-pan').evaluate(scroller => {
    const before = scroller.scrollLeft;
    scroller.scrollLeft -= 7;
    scroller.dispatchEvent(new Event('scrollend'));
    return scroller.scrollLeft - before;
  });
  assert.ok(offset < 0, 'the scroll offset really changed');
  assert.equal(await count(page), '1 / 3', 'the same chord is still cued');
  assert.equal(await held(page, 60), 1, 'the first key has not been released');
  await down(page, 69);
  assert.equal(await count(page), '2 / 3', 'the complete held chord advances on the second attack');
});

test('wait resets while keys are held are diagnosed with their cause', async t => {
  const page = await open(t, [[0, 53], [192, 60], [192, 69], [384, 74]], 1024);
  await page.locator('[data-pace="free"]').click();
  await page.evaluate(() => {
    window.resets = [];
    document.addEventListener('piano:diagnostic', event => {
      if (event.detail.type === 'wait-reset') window.resets.push(event.detail.detail);
    });
  });
  await down(page, 53);
  await up(page, 53);
  await page.clock.runFor(875);
  await down(page, 60);
  assert.equal(await count(page), '1 / 3');

  // A scroll back to the piece start lands on an earlier cue: the held attack is lost.
  await page.locator('.stream-pan').evaluate(scroller => {
    scroller.scrollLeft = 0;
    scroller.dispatchEvent(new Event('scrollend'));
  });
  assert.equal(await count(page), '0 / 3', 'the piece-start cue is waited for again');
  assert.deepEqual(await page.evaluate(() => window.resets.map(reset =>
    [reset.from, reset.adopted, reset.bar, reset.fresh, reset.holding])), [['scrub', false, 0, 1, 1]],
    'a reset that loses an uncredited attack is logged');

  // Scrub forward into the chord cue again; nothing uncredited is held, so no new line.
  await page.locator('.stream-pan').evaluate(scroller => {
    const hit = document.querySelector('.measure-hit[data-bar="0"]');
    const px = Number(hit.dataset.xStart) + (Number(hit.dataset.xEnd) - Number(hit.dataset.xStart)) * .4;
    const guide = document.querySelector('.stream-guide').getBoundingClientRect();
    const zoom = scroller.getBoundingClientRect().width / scroller.clientWidth;
    scroller.scrollLeft += (hit.getBoundingClientRect().left - guide.left) / zoom + px - Number(hit.dataset.xStart);
    scroller.dispatchEvent(new Event('scrollend'));
  });
  assert.equal(await count(page), '1 / 3', 'the chord cue is cued again');
  // A held key cannot be re-attacked; a real player releases and strikes again.
  // The input layer rightly ignores the duplicate stroke of the still-held key.
  await up(page, 60);
  await down(page, 60);

  // The same-cue scroll correction from the incident: held attacks survive.
  await page.locator('.stream-pan').evaluate(scroller => {
    scroller.scrollLeft -= 7;
    scroller.dispatchEvent(new Event('scrollend'));
  });
  await down(page, 69);
  assert.equal(await count(page), '2 / 3');

  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.deepEqual(await page.evaluate(() => window.resets.map(reset =>
    [reset.from, reset.adopted, reset.bar, reset.fresh, reset.holding])), [
    ['scrub', false, 0, 1, 1],
    ['scrub', true, 0, 1, 1],
    ['blur', null, 1, 0, 2],
    ['hidden', null, 1, 0, 0],
  ], 'scrub, blur and hide each name their cause');
  assert.ok(await page.evaluate(() => window.resets.every(reset => typeof reset.tick === 'number')),
    'each reset names the cue it hit');
});

test('MIDI dropped while hidden or unfocused is diagnosed once per episode', async t => {
  const page = await open(t, [[0, 53], [192, 60], [192, 69], [384, 74]], 1024);
  await page.locator('[data-pace="free"]').click();
  await page.evaluate(() => {
    window.drops = [];
    document.addEventListener('piano:diagnostic', event => {
      if (event.detail.type === 'midi-drop') window.drops.push(event.detail.detail);
    });
  });
  await down(page, 53);
  await up(page, 53);
  await page.clock.runFor(875);
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
  await down(page, 60);
  await up(page, 60);
  await down(page, 60);
  assert.equal(await count(page), '1 / 3', 'hidden strokes never reach the matcher');
  assert.deepEqual(await page.evaluate(() => window.drops), [{ reason: 'hidden', status: 144, pitch: 60, port: 'A' }],
    'one line per episode, not one per stroke');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false });
  });
  await down(page, 60);
  assert.deepEqual(await page.evaluate(() => window.drops.map(drop => [drop.reason, drop.pitch])),
    [['hidden', 60], ['focus', 60]], 'a different drop cause is its own episode');
  await page.evaluate(() => Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true }));
  await down(page, 60);
  await down(page, 69);
  assert.equal(await count(page), '2 / 3', 'after recovery the matcher accepts the chord again');
});

test('opening a different score with the same cue shapes does not inherit held attacks', async t => {
  const notes = [[0, 60], [0, 69], [192, 74]];
  const page = await open(t, notes, 390);
  await page.locator('[data-pace="free"]').click();
  await down(page, 60);
  assert.equal(await count(page), '0 / 2');

  await page.locator('#file').setInputFiles({ name: 'Other.mid', mimeType: 'audio/midi', buffer: fixture(notes, 600000) });
  await page.locator('#piece-title').filter({ hasText: 'Other' }).waitFor();
  await down(page, 69);
  assert.equal(await count(page), '0 / 2', 'the other score requires its own first attack');
  await up(page, 60);
  await down(page, 60);
  assert.equal(await count(page), '1 / 2');
});

test('a scroll correction between chord attacks completes the chord at the settle', async t => {
  const page = await open(t, [[0, 53], [192, 60], [192, 69], [384, 74]], 1024);
  await page.locator('[data-pace="free"]').click();
  await down(page, 53);
  await up(page, 53);
  await page.clock.runFor(875);
  await down(page, 60);
  assert.equal(await count(page), '1 / 3');
  // The correction moves the notation while the player completes the chord.
  await page.evaluate(() => {
    const scroller = document.querySelector('.stream-pan');
    scroller.scrollLeft -= 7;
    scroller.dispatchEvent(new Event('scroll'));   // the correction is now in progress
    window.stroke('A', 0x90, 69, 72);              // second chord tone, struck mid-correction
    scroller.dispatchEvent(new Event('scrollend')); // the correction settles
  });
  assert.equal(await held(page, 60), 1);
  assert.equal(await held(page, 69), 1, 'both keys are down');
  assert.equal(await count(page), '2 / 3', 'the settled cue credits the mid-correction attack');
  await down(page, 74);
  assert.equal(await count(page), '3 / 3');
});

const scrollChord = [[0, 53], [192, 60], [192, 69], [384, 74]];

async function scrollDuringChord(page, strokes, outcome = 'same cue', pixels = 7) {
  return page.evaluate(({ strokes, outcome, pixels }) => {
    const scroller = document.querySelector('.stream-pan');
    const before = scroller.scrollLeft;
    scroller.scrollLeft -= pixels;
    const offset = scroller.scrollLeft - before;
    scroller.dispatchEvent(new Event('scroll'));
    for (const data of strokes) window.stroke('A', ...data);
    const midCount = document.getElementById('count').textContent;
    const midHeld = document.querySelectorAll('#keyboard .is-down').length;
    // Keep this synchronous so native scrollend cannot overtake the focus change.
    if (outcome === 'different cue') scroller.scrollLeft = 0;
    if (outcome === 'focus lost') window.dispatchEvent(new Event('blur'));
    scroller.dispatchEvent(new Event('scrollend'));
    return { offset, midCount, midHeld };
  }, { strokes, outcome, pixels });
}

test('a same-cue scroll cannot credit a timed chord played too early', async t => {
  const page = await open(t, scrollChord, 1024);
  await page.locator('[data-pace="timed"]').click();
  await down(page, 53);
  await up(page, 53);
  await page.clock.runFor(875); // The next cue is at 1000 ms, outside the 70 ms grace window.
  await down(page, 60);
  assert.ok((await scrollDuringChord(page, [[0x90, 69, 72]])).offset < 0);
  assert.equal(await count(page), '1 / 3');
  await page.clock.runFor(350);
  assert.equal(await count(page), '1 / 3', 'an overly early chord is not latched for the cue');
  await up(page, 69);
  await down(page, 69);
  assert.equal(await count(page), '2 / 3', 'an on-time attack can still complete the chord');
});

test('a timed chord played within the grace window during a scroll waits for its cue', async t => {
  const page = await open(t, scrollChord, 1024);
  await page.locator('[data-pace="timed"]').click();
  await down(page, 53);
  await up(page, 53);
  await page.clock.runFor(975);
  await down(page, 60);
  assert.ok((await scrollDuringChord(page, [[0x90, 69, 72]], 'same cue', 1)).offset < 0);
  assert.equal(await count(page), '1 / 3');
  await page.clock.runFor(250);
  assert.equal(await count(page), '2 / 3');
});

for (const pace of ['timed', 'free']) {
  test(`a same-cue rewind keeps the cursor at the scrubbed position (${pace})`, async t => {
    const page = await open(t, scrollChord, 1024);
    await page.locator(`[data-pace="${pace}"]`).click();
    await down(page, 53);
    await up(page, 53);
    await page.clock.runFor(1100);
    const { left, settled } = await page.locator('.stream-pan').evaluate(scroller => {
      scroller.scrollLeft = 10;
      const left = scroller.scrollLeft;
      scroller.dispatchEvent(new Event('scroll'));
      window.stroke('A', 0x90, 60, 72);
      window.stroke('A', 0x90, 69, 72);
      window.stroke('A', 0x80, 60, 0);
      window.stroke('A', 0x80, 69, 0);
      scroller.dispatchEvent(new Event('scrollend'));
      return { left, settled: scroller.scrollLeft };
    });
    assert.equal(await count(page), pace === 'timed' ? '1 / 3' : '2 / 3');
    assert.equal(settled, left, 'settling must not skip the preceding rest');
    if (pace === 'timed') {
      await page.clock.runFor(1100);
      assert.equal(await count(page), '1 / 3', 'the rewound chord was too early');
      await down(page, 60);
      await down(page, 69);
      assert.equal(await count(page), '2 / 3');
    }
  });
}

test('a scrub into the trailing rest cannot credit the next loop iteration', async t => {
  const page = await open(t, [[96, 60], [192, 65], [384, 67]], 1024);
  await page.locator('[data-pace="timed"]').click();
  await loopTo(page, 1);
  await page.clock.runFor(600);
  await page.locator('.stream-pan').evaluate(scroller => {
    const hit = document.querySelector('.measure-hit[data-bar="0"]');
    const start = Number(hit.dataset.xStart);
    const px = start + (Number(hit.dataset.xEnd) - start) * .85;
    const guide = document.querySelector('.stream-guide').getBoundingClientRect();
    const zoom = scroller.getBoundingClientRect().width / scroller.clientWidth;
    scroller.scrollLeft += (hit.getBoundingClientRect().left - guide.left) / zoom + px - start;
    scroller.dispatchEvent(new Event('scroll'));
    window.stroke('A', 0x90, 60, 72);
    window.stroke('A', 0x80, 60, 0);
    scroller.dispatchEvent(new Event('scrollend'));
  });
  assert.equal(await count(page), '0 / 2');
  await page.clock.runFor(1800);
  await down(page, 60);
  assert.equal(await count(page), '1 / 2', await page.locator('#last').textContent());
});

test('changing MIDI input discards early attacks buffered on the old port', async t => {
  const page = await open(t, [[0, 60], [0, 64], [96, 60], [96, 67], [192, 69]]);
  await page.locator('[data-pace="timed"]').click();
  await down(page, 60);
  await down(page, 64);
  await up(page, 64);
  await down(page, 67);
  assert.match(await page.locator('#last').textContent(), /wartet auf den Einsatz/);
  await page.locator('#midi-box summary').click();
  await page.locator('#midi-picker').selectOption('B');
  await down(page, 60, 'B');
  await down(page, 67, 'B');
  await page.clock.runFor(550);
  assert.equal(await count(page), '1 / 3');
});

for (const outcome of ['same cue', 'different cue', 'focus lost']) {
  test(`a chord released during scrolling is credited only on the same live cue (${outcome})`, async t => {
    const page = await open(t, scrollChord, 1024);
    await page.locator('[data-pace="free"]').click();
    await down(page, 53);
    await up(page, 53);
    await page.clock.runFor(875);
    await down(page, 60);
    const { offset, midCount, midHeld } = await scrollDuringChord(page, [[0x90, 69, 72], [0x80, 60, 0], [0x80, 69, 0]], outcome);
    assert.ok(offset < 0);
    assert.equal(midCount, '1 / 3', 'nothing advances while the notation is moving');
    assert.equal(midHeld, 0);
    assert.equal(await count(page), outcome === 'same cue' ? '2 / 3' : outcome === 'different cue' ? '0 / 3' : '1 / 3');
  });
}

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

for (const view of ['scroll', 'page']) test(`Free Wait wraps keyboard and notation together while the final key is held (${view})`, async t => {
  const page = await open(t, [[96, 60], [2976, 65], [3072, 67]], 390);
  await page.locator('[data-pace="free"]').tap();
  await page.locator(`[data-view="${view}"]`).tap();
  await loopTo(page, 8);
  await jump(page, 8);
  assert.equal(await bar(page), '8');
  if (view === 'page') assert.equal(await page.locator('#score .measure-hit[data-bar="0"]').count(), 0);
  const end = view === 'scroll' ? await scroll(page) : null;
  await down(page, 65);
  assert.equal(await count(page), '0 / 2', 'the last note is accepted');
  assert.equal(await held(page, 65), 1);
  assert.equal(await page.locator('#key-names').textContent(), 'C4', 'the keys cue the first note');
  assert.equal(await bar(page), '1', 'the score moves to the first cue at the same time');
  await page.locator('#score .marker[data-bar="0"]:not([hidden])').waitFor({ timeout: 1000 });
  if (view === 'scroll') assert.ok(await scroll(page) < end, 'the note strip has returned to the start');
  await down(page, 60);
  assert.equal(await count(page), '1 / 2', 'the first note counts without releasing the previous one');
  await up(page, 60);
  await up(page, 65);
  await page.clock.fastForward(16000);
  assert.equal(await bar(page), '8', 'the cursor still travels normally inside the next round');
  await down(page, 65);
  assert.equal(await bar(page), '1', 'a second round also wraps immediately');
});

test('Timed Wait observes the loop rests even while the last key is held', async t => {
  const page = await open(t, [[96, 60], [672, 65], [768, 67]], 390);
  await page.locator('[data-pace="timed"]').tap();
  await loopTo(page, 2);
  await jump(page, 1);
  await page.clock.runFor(520);
  await down(page, 60);
  await up(page, 60);
  await page.clock.runFor(3020);
  assert.equal(await bar(page), '2');
  await down(page, 65);
  assert.equal(await count(page), '0 / 2', 'the last note was accepted');
  assert.equal(await held(page, 65), 1);
  assert.equal(await page.locator('#key-names').textContent(), 'C4', 'the next cue is already the first note');
  await page.clock.runFor(350);
  assert.equal(await bar(page), '2', 'the cursor still travels through the trailing rest');
  await page.clock.runFor(800);
  assert.equal(await bar(page), '1', 'the cursor wraps without any MIDI release');
  assert.equal(await held(page, 65), 1);
  await down(page, 60);
  assert.equal(await count(page), '1 / 2', 'the first note counts while the last key is still held');
  await up(page, 65);
  assert.equal(await held(page, 65), 0);
});

test('switching Wait profiles preserves the remaining loop travel', async t => {
  const page = await open(t, [[96, 60], [288, 65], [384, 67]]);
  await page.getByRole('button', { name: 'Profil 2', exact: true }).click();
  await page.locator('[data-pace="timed"]').click();
  await page.locator('#profile-save').click();
  await loopTo(page, 1);
  await down(page, 60);
  await up(page, 60);
  await page.clock.runFor(1040);
  await down(page, 65);
  await up(page, 65);
  await page.clock.runFor(100);
  await page.getByRole('button', { name: 'Profil 1', exact: true }).click();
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

for (const movement of [0, -2, 2, 3, 12, 'slow']) test(`Free Wait keeps credited loop progress only through incidental scroll (${movement})`, async t => {
  const page = await open(t, [[0, 52], [2688, 60], [3072, 65], [3456, 70]]);
  await page.locator('[data-pace="free"]').click();
  await loopTo(page, 10);
  const first = page.locator('#loop-from');
  await first.fill('8');
  await first.press('Tab');
  await jump(page, 8);
  assert.equal(await count(page), '0 / 3');
  await down(page, 60);
  await up(page, 60);
  await page.clock.runFor(450);
  await down(page, 65);
  await up(page, 65);
  assert.equal(await count(page), '2 / 3');
  assert.equal(await bar(page), '8', 'the display is still travelling to the credited cue');

  if (movement === 'slow') {
    await page.locator('.stream-pan').evaluate(node => {
      node.scrollLeft += 2;
      node.dispatchEvent(new Event('scroll'));
    });
    await page.clock.runFor(64);
    assert.equal(await count(page), '2 / 3', 'one tiny displacement has not started a seek');
  }
  const replay = await page.locator('.stream-pan').evaluate((node, movement) => {
    const resets = [];
    document.addEventListener('piano:diagnostic', event => {
      if (event.detail.type === 'wait-reset') resets.push(event.detail.detail);
    });
    const before = node.scrollLeft;
    node.scrollLeft += movement;
    const moved = node.scrollLeft - before;
    node.dispatchEvent(new Event('scroll'));
    node.dispatchEvent(new Event('scrollend'));
    const currentCount = () => document.getElementById('count').textContent;
    const settled = currentCount();
    window.stroke('A', 0x90, 70, 72);
    return { moved, settled, progress: currentCount(), feedback: document.getElementById('last').textContent, resets };
  }, movement === 'slow' ? 2 : movement);
  assert.equal(replay.moved, movement === 'slow' ? 2 : movement);
  if (movement === 3 || movement === 12 || movement === 'slow') {
    assert.equal(replay.settled, '1 / 3', 'meaningful scrub uses the selected position');
    assert.equal(replay.progress, '1 / 3');
    assert.match(replay.feedback, /nicht erwartet/);
    assert.deepEqual(replay.resets.map(r => [r.from, r.adopted, r.bar, r.nextBar, r.fresh]), [['scrub', false, 9, 8, 0]]);
  } else {
    assert.equal(replay.settled, '2 / 3');
    assert.equal(replay.progress, '0 / 3', 'the last cue wraps the loop once');
    assert.match(replay.feedback, /angenommen/);
    assert.deepEqual(replay.resets, []);
  }
});

test('an explicit bar jump still starts a fresh Free Wait attempt', async t => {
  const page = await open(t, [[0, 60], [384, 65], [768, 70]]);
  await page.locator('[data-pace="free"]').click();
  await loopTo(page, 3);
  await down(page, 60);
  await up(page, 60);
  await down(page, 65);
  await up(page, 65);
  assert.equal(await count(page), '2 / 3');

  await jump(page, 1);
  assert.equal(await count(page), '0 / 3');
  await down(page, 70);
  assert.equal(await count(page), '0 / 3', 'the previous next cue may not advance after the jump');
  await down(page, 60);
  assert.equal(await count(page), '1 / 3', 'the new attempt needs a fresh matching note');
});

test('a changing chord does not reuse a released key when a mirror misses note-off', async t => {
  const page = await open(t, [[0, 60], [96, 60], [96, 67], [192, 74]]);
  await page.locator('[data-pace="free"]').click();
  await down(page, 60);
  await down(page, 60, 'B', 1);
  await up(page, 60);
  await down(page, 67);
  assert.equal(await count(page), '1 / 3', 'only the new pitch is physically held');
  await down(page, 60);
  assert.equal(await count(page), '2 / 3', 'the real re-strike completes the chord');
  await up(page, 60, 'B', 1);
  assert.equal(await held(page, 60), 1, 'a stale mirror release does not release the newer strike');
  await up(page, 60);
  assert.equal(await held(page, 60), 0);
});
