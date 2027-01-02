// Layout regression for the full-height practice screen: no page scroll,
// collapsible chrome, draggable divider, swappable panes, notation zoom that
// is capped by pane height (never clipped) and bar count (about four bars),
// piano-proportioned keys, and two-finger pinch zoom. Run after npm run build.
const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function open(t, viewport = { width: 1180, height: 820 }, options = {}) {
  const page = await browser.newPage({ viewport, ...options });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'no uncaught browser errors'));
  await page.goto(pathToFileURL(process.env.PIANO_TEST_HTML || path.resolve(__dirname, '../dist/index.html')).href);
  await page.locator('#piece-title').filter({ hasText: 'Fünf Finger' }).waitFor();
  return page;
}

const metrics = page => page.evaluate(() => {
  const zoomer = document.querySelector('#score .zoomer');
  const score = document.getElementById('score');
  const stream = document.querySelector('#score .stream-score');
  const keys = document.getElementById('keyboard');
  const style = getComputedStyle(zoomer);
  const zoom = Number((style.transform.match(/matrix\(([\d.]+)/) || [0, 1])[1]);
  const visible = [...document.querySelectorAll('#score .measure-hit')].filter(el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.x < innerWidth && r.x + r.width > 0;
  }).length;
  return {
    zoom,
    visibleBars: visible,
    scrollHeight: document.scrollingElement.scrollHeight,
    innerHeight: window.innerHeight,
    scrollWidth: document.scrollingElement.scrollWidth,
    innerWidth: window.innerWidth,
    scorePane: document.getElementById('pane-score').getBoundingClientRect().height,
    keysPane: document.getElementById('pane-keys').getBoundingClientRect().height,
    streamHeight: stream.getBoundingClientRect().height,
    scoreContent: score.clientHeight - 16, // minus #score padding (10 top, 6 bottom)
    keysHeight: keys.getBoundingClientRect().height,
    keysWidth: keys.getBoundingClientRect().width,
    chromeVisible: !!document.querySelector('.chrome').offsetParent,
    expandHidden: document.getElementById('expand').hidden,
    expandX: document.getElementById('expand').getBoundingClientRect().x,
    countText: document.getElementById('count').textContent,
    userZoom: JSON.parse(localStorage.getItem('lps:panes') || '{}').zoom,
  };
});

test('Anhören renders audible score playback locally and stops on pause', async t => {
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  t.after(() => page.close());
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (target, ...args) {
      if (target instanceof AudioDestinationNode) {
        if (!window.referenceMeter) {
          window.referenceMeter = target.context.createAnalyser();
          connect.call(window.referenceMeter, target);
        }
        return connect.call(this, window.referenceMeter, ...args);
      }
      return connect.call(this, target, ...args);
    };
    window.referencePeak = () => {
      if (!window.referenceMeter) return 0;
      const samples = new Float32Array(window.referenceMeter.fftSize);
      window.referenceMeter.getFloatTimeDomainData(samples);
      return Math.max(...samples.map(Math.abs));
    };
  });
  const externalRequests = [];
  page.on('request', request => { if (/^https?:/.test(request.url())) externalRequests.push(request.url()); });
  await page.goto(pathToFileURL(path.resolve(__dirname, '../dist/index.html')).href);
  await page.getByRole('button', { name: 'Anhören', exact: true }).click({ timeout: 2000 });
  await page.waitForFunction(() => window.referencePeak() > 0.005);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.waitForFunction(() => window.referencePeak() < 0.0001);
  assert.deepEqual(externalRequests, []);
});

const pinch = (page, ratio) => page.evaluate(spread => {
  const el = document.getElementById('score');
  const fire = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, {
    pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y, bubbles: true, cancelable: true,
  }));
  const cx = innerWidth / 2, cy = 300, base = 100;
  fire('pointerdown', 1, cx - base, cy);
  fire('pointerdown', 2, cx + base, cy);
  const far = base * spread;
  fire('pointermove', 1, cx - far, cy);
  fire('pointermove', 2, cx + far, cy);
  fire('pointerup', 1, cx - far, cy);
  fire('pointerup', 2, cx + far, cy);
}, ratio);

test('numbered profiles apply defaults and save only on explicit overwrite', async t => {
  const page = await open(t, { width: 390, height: 844 });
  page.setDefaultTimeout(2500);
  const slots = page.getByRole('group', { name: 'Profil', exact: true });
  const slot = n => slots.getByRole('button', { name: `Profil ${n}`, exact: true });
  const save = page.getByRole('button', { name: 'Profil speichern', exact: true });
  const pressed = selector => page.locator(selector).getAttribute('aria-pressed');
  assert.equal(await slot(1).getAttribute('aria-pressed'), 'true');
  assert.equal(await save.isVisible(), false);
  await slot(2).click();
  assert.equal(await pressed('[data-mode="wait"]'), 'true');
  assert.equal(await pressed('[data-view="scroll"]'), 'true');
  await page.locator('[data-mode="tempo"]').click();
  await page.locator('[data-rate="0.5"]').click();
  await page.locator('[data-view="page"]').click();
  await page.locator('#swap').click();
  await page.locator('#toggle-keys').click();
  await save.click();
  await save.waitFor({ state: 'hidden' });
  await page.locator('#toggle-keys').click();
  await slot(3).click();
  assert.equal(await pressed('[data-mode="wait"]'), 'true');
  assert.equal(await pressed('[data-pace="free"]'), 'true');
  assert.equal(await pressed('[data-view="scroll"]'), 'true');
  assert.equal(await page.locator('#pane-keys').isVisible(), true);
  await page.locator('[data-hand="left"]').click();
  await page.locator('#bar-number').fill('4');
  await page.locator('#bar-number').press('Enter');
  await slot(2).click();
  assert.equal(await pressed('[data-rate="0.5"]'), 'true');
  assert.equal(await pressed('[data-view="page"]'), 'true');
  assert.equal(await pressed('[data-hand="left"]'), 'true');
  assert.equal(await page.locator('#bar-number').inputValue(), '4');
  assert.equal(await page.locator('#play-label').textContent(), 'Start');
  assert.equal(await page.locator('#pane-keys').isVisible(), false);
  await page.reload();
  await slot(2).click();
  assert.equal(await pressed('[data-view="page"]'), 'true');
  assert.equal(await page.locator('#pane-keys').isVisible(), false);
  await page.locator('#collapse').click();
  assert.equal(await slots.isVisible(), false);
  const m = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(m[0] <= m[1]);
});

test('standalone tabs cannot overwrite a different profile slot', async t => {
  const context = await browser.newContext();
  t.after(() => context.close());
  const [first, second] = await Promise.all([context.newPage(), context.newPage()]);
  const url = pathToFileURL(process.env.PIANO_TEST_HTML || path.resolve(__dirname, '../dist/index.html')).href;
  await Promise.all([first.goto(url), second.goto(url)]);
  await first.locator('[data-view="page"]').click();
  await first.locator('#profile-save').click();
  await second.getByRole('button', { name: 'Profil 2', exact: true }).click();
  await second.locator('[data-mode="tempo"]').click();
  await second.locator('#profile-save').click();
  await second.reload();
  await second.getByRole('button', { name: 'Profil 1', exact: true }).click();
  assert.equal(await second.locator('[data-view="page"]').getAttribute('aria-pressed'), 'true');
});

test('upgrading keeps the existing pane layout, but untouched slots load factory settings', async t => {
  const page = await open(t);
  await page.locator('#swap').click();
  await page.locator('#pane-grip').press('ArrowUp');
  const split = await page.locator('#pane-grip').getAttribute('aria-valuenow');
  assert.notEqual(split, '50');
  await page.reload();
  assert.equal(await page.locator('#pane-grip').getAttribute('aria-valuenow'), split);
  assert.equal(await page.locator('.panes.keys-top').count(), 1);
  await page.getByRole('button', { name: 'Profil 3', exact: true }).click();
  assert.equal(await page.locator('#pane-grip').getAttribute('aria-valuenow'), '50');
  assert.equal(await page.locator('.panes.keys-top').count(), 0);
});

test('the practice screen fits one page with piano-proportioned panes', async t => {
  const page = await open(t);
  const m = await metrics(page);
  assert.ok(m.scrollHeight <= m.innerHeight + 1, `document must not scroll vertically, got ${m.scrollHeight} > ${m.innerHeight}`);
  assert.ok(m.scrollWidth <= m.innerWidth + 1, 'document must not scroll horizontally');
  assert.ok(m.streamHeight <= m.scoreContent + 2, `stream must never be clipped (${m.streamHeight} vs ${m.scoreContent})`);
  assert.ok(m.zoom > 0.4, `notation must scale with the pane height, got ${m.zoom}`);
  assert.ok(m.visibleBars >= 3 && m.visibleBars <= 6, `about four bars should be visible, got ${m.visibleBars}`);
  assert.ok(m.keysHeight > 40, 'keyboard must stay usable');
  assert.ok(m.keysHeight <= m.keysWidth / 10 + 8, `keys keep piano proportions (height ${m.keysHeight} for width ${m.keysWidth})`);
  assert.match(m.countText, /\d+ \/ \d+/, 'locator carries the position beside the bar scrubber');
  assert.equal(await page.locator('#keyboard svg').isVisible(), true);
});

test('the chrome collapses for practice, restores, and is remembered', async t => {
  const page = await open(t);
  const openMetrics = await metrics(page);
  await page.locator('#collapse').click();
  await page.waitForTimeout(300);
  const collapsed = await metrics(page);
  assert.equal(collapsed.chromeVisible, false, 'bar and settings drawer hide');
  assert.equal(collapsed.expandHidden, false, 'the expand control appears');
  assert.ok(collapsed.expandX > collapsed.innerWidth - 120, 'the expand control sits in the top-right corner');
  assert.ok(collapsed.keysPane > openMetrics.keysPane + 50, 'panes reclaim the chrome height');
  assert.ok(Math.abs(collapsed.zoom - openMetrics.zoom) < 0.02,
    `notation size stays stable while collapsing (width-capped), ${openMetrics.zoom} → ${collapsed.zoom}`);
  assert.equal(await page.locator('#reset').isVisible(), true, 'reset stays reachable in the locator');
  assert.equal(await page.locator('#bar-slider').isVisible(), true, 'bar scrubber stays reachable');
  await page.reload();
  await page.locator('#expand').waitFor();
  assert.equal((await metrics(page)).chromeVisible, false, 'collapse state survives a reload');
  await page.locator('#expand').click();
  await page.locator('#piece-title').filter({ hasText: 'Fünf Finger' }).waitFor();
  const restored = await metrics(page);
  assert.equal(restored.chromeVisible, true, 'expanding brings the chrome back');
  assert.ok(Math.abs(restored.keysPane - openMetrics.keysPane) < 2, 'panes return to their open-chrome size');
});

test('dragging the divider resizes the panes without changing notation size', async t => {
  const page = await open(t);
  const before = await metrics(page);
  const divider = await page.locator('#pane-divider').boundingBox();
  await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
  await page.mouse.down();
  await page.mouse.move(divider.x + divider.width / 2, divider.y + 160, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const after = await metrics(page);
  assert.ok(after.scorePane > before.scorePane + 120, `the pane above the divider grows (${before.scorePane} → ${after.scorePane})`);
  assert.ok(after.keysPane < before.keysPane - 120, 'the pane below shrinks accordingly');
  assert.ok(Math.abs(after.zoom - before.zoom) < 0.02, 'notation zoom follows the width cap, not the pane height');
  assert.ok(after.streamHeight <= after.scoreContent + 2, 'no clipping after resizing');
  await page.reload();
  await page.locator('#piece-title').filter({ hasText: 'Fünf Finger' }).waitFor();
  const reloaded = await metrics(page);
  assert.ok(Math.abs(reloaded.scorePane - after.scorePane) < 2, 'the chosen split survives a reload');
  await page.locator('#pane-divider').dblclick();
  const centred = await metrics(page);
  assert.ok(Math.abs(centred.scorePane - centred.keysPane) < 4, 'double-tap restores the even split');
});

test('a small score pane shrinks the notation instead of clipping it', async t => {
  const page = await open(t);
  const divider = await page.locator('#pane-divider').boundingBox();
  await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
  await page.mouse.down();
  await page.mouse.move(divider.x + divider.width / 2, divider.y - 240, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const m = await metrics(page);
  assert.ok(m.scorePane <= 200, `the divider drag shrinks the score pane (got ${m.scorePane})`);
  assert.ok(m.streamHeight <= m.scoreContent + 2, `notation must fit, ${m.streamHeight} vs ${m.scoreContent}`);
});

test('swap puts the keyboard above the score and is remembered', async t => {
  const page = await open(t);
  const normal = await page.evaluate(() => ({
    direction: getComputedStyle(document.getElementById('panes')).flexDirection,
    keysY: document.getElementById('pane-keys').getBoundingClientRect().y,
    scoreY: document.getElementById('pane-score').getBoundingClientRect().y,
  }));
  assert.equal(normal.direction, 'column');
  await page.locator('#swap').click();
  const swapped = await page.evaluate(() => ({
    direction: getComputedStyle(document.getElementById('panes')).flexDirection,
    keysY: document.getElementById('pane-keys').getBoundingClientRect().y,
    scoreY: document.getElementById('pane-score').getBoundingClientRect().y,
  }));
  assert.equal(swapped.direction, 'column-reverse');
  assert.ok(swapped.keysY < swapped.scoreY, 'keyboard renders above the score');
  await page.reload();
  await page.locator('#piece-title').filter({ hasText: 'Fünf Finger' }).waitFor();
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('panes')).flexDirection), 'column-reverse',
    'the order survives a reload');
  await page.locator('#swap').click();
  assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('panes')).flexDirection), 'column');
});

for (const viewport of [{ width: 1180, height: 820 }, { width: 390, height: 844 }]) {
  test(`compact pane toggles persist both solo views and restore the split (${viewport.width}px)`, async t => {
    const page = await open(t, viewport);
    const score = page.locator('#pane-score'), keys = page.locator('#pane-keys'), rail = page.locator('#pane-divider');
    const scoreToggle = page.getByRole('button', { name: 'Notenblatt', exact: true });
    const keysToggle = page.getByRole('button', { name: 'Klaviatur', exact: true });
    const position = page.locator('#bar-number');
    const height = async pane => (await pane.boundingBox()).height;
    const fills = async pane => {
      const area = await pane.boundingBox(), controls = await rail.boundingBox();
      assert.ok(Math.abs(area.height + controls.height - await height(page.locator('#panes'))) < 2);
      assert.ok(controls.y >= area.y + area.height - 1, 'solo controls stay below the pane, away from the expand button');
    };
    await page.locator('#collapse').click();
    const bar = '3';
    await position.fill(bar);
    await position.press('Enter');
    const splitScoreHeight = await height(score);

    await keysToggle.click({ timeout: 2000 });
    assert.equal(await keys.isVisible(), false);
    assert.equal(await keysToggle.getAttribute('aria-pressed'), 'false');
    assert.equal(await scoreToggle.isDisabled(), true, 'the last visible pane cannot be hidden');
    assert.equal(await page.locator('#swap').isVisible(), false);
    await fills(score);
    await page.reload();
    await keysToggle.waitFor();
    assert.equal(await keys.isVisible(), false);
    await fills(score);
    await keysToggle.press('Space');
    await keys.waitFor();
    assert.ok(Math.abs(await height(score) - splitScoreHeight) < 2, 'restoring both restores the split');

    await position.fill(bar);
    await position.press('Enter');
    await scoreToggle.click();
    assert.equal(await score.isVisible(), false);
    assert.equal(await scoreToggle.getAttribute('aria-pressed'), 'false');
    assert.equal(await keysToggle.isDisabled(), true);
    await fills(keys);
    assert.equal(await position.inputValue(), bar, 'hiding the score does not jump');
    await position.fill('4');
    await position.press('Enter');
    await scoreToggle.click();
    await score.waitFor();
    assert.equal(await position.inputValue(), '4', 'restoring the score keeps the current bar');
    const restored = await metrics(page);
    assert.ok(restored.streamHeight <= restored.scoreContent + 2, 'restored notation still fits');
    assert.ok(restored.scrollWidth <= restored.innerWidth, 'the toggles do not force horizontal scrolling');

    await scoreToggle.click();
    await page.reload();
    await scoreToggle.waitFor();
    assert.equal(await score.isVisible(), false);
    await fills(keys);
    await scoreToggle.click();
    await score.waitFor();
    assert.ok(Math.abs(await height(score) - splitScoreHeight) < 2);
  });
}

test('pinch zoom enlarges the notation within the pane and double-tap resets', async t => {
  const page = await open(t);
  const before = await metrics(page);
  await pinch(page, 1.6);
  await page.waitForTimeout(200);
  const pinched = await metrics(page);
  assert.ok(pinched.zoom > before.zoom + 0.05, `pinch out must enlarge notation, ${before.zoom} → ${pinched.zoom}`);
  assert.ok(pinched.streamHeight <= pinched.scoreContent + 2, 'pinched notation still fits its pane');
  assert.ok(pinched.streamHeight > before.streamHeight, 'the staff system itself grows');
  assert.ok(pinched.visibleBars <= before.visibleBars, 'zooming in never adds visible bars');
  assert.ok(pinched.userZoom > 1, 'the pinch factor is persisted');
  await page.reload();
  await page.locator('#piece-title').filter({ hasText: 'Fünf Finger' }).waitFor();
  const reloaded = await metrics(page);
  assert.ok(Math.abs(reloaded.zoom - pinched.zoom) < 0.02, `the zoom level survives a reload (${pinched.zoom} → ${reloaded.zoom})`);
  await page.locator('#score').dblclick();
  await page.waitForTimeout(200);
  const reset = await metrics(page);
  assert.ok(Math.abs(reset.zoom - before.zoom) < 0.02, 'double-tap returns to the automatic size');
});

test('pinch in shrinks the notation and never seeks through stray taps', async t => {
  const page = await open(t);
  const before = await metrics(page);
  const barBefore = await page.locator('#bar-slider').inputValue();
  await pinch(page, 0.7);
  await page.waitForTimeout(200);
  const after = await metrics(page);
  assert.ok(after.zoom < before.zoom - 0.05, `pinch in must shrink notation, ${before.zoom} → ${after.zoom}`);
  assert.ok(after.visibleBars > before.visibleBars, 'zooming out shows more bars');
  assert.equal(await page.locator('#bar-slider').inputValue(), barBefore, 'the pinch must not move the practice position');
});

test('page view zooms its single system into the pane without page scroll', async t => {
  const page = await open(t);
  await page.locator('[data-view="page"]').click();
  const m = await page.evaluate(() => {
    const score = document.getElementById('score');
    const zoomer = document.querySelector('#score .zoomer');
    const zoom = Number((getComputedStyle(zoomer).transform.match(/matrix\(([\d.]+)/) || [0, 1])[1]);
    return {
      zoom,
      scrollHeight: document.scrollingElement.scrollHeight,
      innerHeight: window.innerHeight,
      zoomerHeight: zoomer.getBoundingClientRect().height,
      scoreContent: score.clientHeight - 16,
      rows: document.querySelectorAll('#score .measure-hit').length,
      pageLabelHidden: document.getElementById('page-label').hidden,
    };
  });
  assert.ok(m.rows > 0, 'page view renders a system');
  assert.ok(m.zoom > 0.4, `page view must scale with its pane, got ${m.zoom}`);
  assert.ok(m.zoomerHeight <= m.scoreContent + 2, 'the system fits its pane');
  assert.ok(m.scrollHeight <= m.innerHeight + 1, 'no vertical page scroll in page view');
  assert.equal(m.pageLabelHidden, false, 'page view shows its row range');
});

test('collapsed tempo mode keeps start and pause reachable in the locator', async t => {
  const page = await open(t);
  await page.locator('[data-mode="tempo"]').click();
  await page.locator('#play').waitFor();
  assert.equal(await page.locator('#play-mini').isVisible(), false, 'with the chrome open, the drawer holds the transport');
  await page.locator('#collapse').click();
  await page.waitForTimeout(250);
  await page.locator('#play-mini').waitFor();
  assert.equal(await page.locator('#play').isVisible(), false, 'the drawer transport is hidden with the chrome');
  await page.locator('#play-mini').click();
  assert.equal(await page.locator('#play-mini').getAttribute('aria-label'), 'Pause');
  assert.equal(await page.locator('#play-mini-icon').getAttribute('d'), 'M7 5v10m6-10v10');
  const position = await page.locator('#progress').getAttribute('value');
  await page.waitForTimeout(150);
  assert.notEqual(await page.locator('#progress').getAttribute('value'), position, 'playback runs while collapsed');
  await page.locator('#play-mini').click();
  assert.equal(await page.locator('#play-mini').getAttribute('aria-label'), 'Start', 'pause returns to the collapsed control');
  await page.locator('#expand').click();
  await page.locator('[data-mode="wait"]').click();
  await page.locator('#collapse').click();
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#play-mini').isVisible(), false, 'wait mode has no transport, even collapsed');
});

const settleLayout = page => page.evaluate(() => new Promise(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}));

const practiceGeometry = page => page.evaluate(() => {
  const { offsetLeft: left, offsetTop: top, width, height, scale } = visualViewport;
  const viewport = { left, top, right: left + width, bottom: top + height, scale };
  const boxes = {};
  for (const selector of ['main.app', '.chrome', '#expand', '#pane-score', '#score', '#pane-divider', '#pane-keys', '#keyboard', '#locator', '#bar-number', '#bar-touch', '#next', '#reset']) {
    const el = document.querySelector(selector);
    if (!el.getClientRects().length) continue;
    const { left, top, right, bottom } = el.getBoundingClientRect();
    boxes[selector] = { left, top, right, bottom };
  }
  const root = document.scrollingElement, main = document.querySelector('main.app');
  return { viewport, boxes, layout: [innerWidth, innerHeight],
    documentScroll: [scrollX, scrollY, root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight],
    practiceScroll: [main.scrollWidth - main.clientWidth, main.scrollHeight - main.clientHeight] };
});

function assertPracticeFits(geometry, label) {
  const { viewport, boxes, documentScroll, practiceScroll } = geometry;
  const detail = `${label}: ${JSON.stringify(geometry)}`;
  for (const edge of ['left', 'top', 'right', 'bottom']) {
    assert.ok(Math.abs(boxes['main.app'][edge] - viewport[edge]) <= 1, `${edge} of practice must match the visible viewport; ${detail}`);
  }
  for (const [selector, box] of Object.entries(boxes)) {
    assert.ok(box.left >= viewport.left - 1 && box.top >= viewport.top - 1
      && box.right <= viewport.right + 1 && box.bottom <= viewport.bottom + 1
      && box.right > box.left && box.bottom > box.top, `${selector} must be fully visible; ${detail}`);
  }
  assert.ok([...documentScroll, ...practiceScroll].every(n => Math.abs(n) <= 1), `no external scroll range; ${detail}`);
}

test('mobile practice fits the visible viewport across fullscreen entry and exit without changing practice state', async t => {
  const normal = { width: 1024, height: 696 }, full = { width: 1024, height: 768 };
  const page = await open(t, normal, { isMobile: true, hasTouch: true });
  const cdp = await page.context().newCDPSession(page);
  const resizeViewport = viewport => cdp.send('Emulation.setDeviceMetricsOverride', {
    ...viewport, mobile: true, deviceScaleFactor: 1,
  });
  await page.locator('[data-hand="left"]').click();
  await page.locator('#swap').click();
  await page.locator('#pane-grip').press('ArrowUp');
  await pinch(page, 0.75);
  await page.locator('#bar-touch').tap();
  const barPicker = page.getByRole('dialog', { name: 'Zu Takt springen' });
  await barPicker.getByRole('button', { name: '4', exact: true }).tap();
  await barPicker.getByRole('button', { name: 'Springen', exact: true }).tap();
  await page.locator('#collapse').click();
  const state = () => page.evaluate(() => ({
    bar: document.getElementById('bar-number').value,
    progress: document.getElementById('progress').value,
    cue: [...document.querySelectorAll('.piano-key.is-target')].map(key => key.dataset.pitch),
    hand: document.querySelector('[data-hand][aria-pressed=true]').dataset.hand,
    panes: JSON.parse(localStorage.getItem('lps:panes')),
    collapsed: document.querySelector('main.app').classList.contains('collapsed'),
  }));
  const before = await state();
  assert.equal(before.bar, '4');
  assert.ok(before.panes.zoom < 0.95, 'use a non-default score pinch factor');
  const normalGeometry = await practiceGeometry(page);
  assertPracticeFits(normalGeometry, 'before fullscreen');
  await page.evaluate(() => {
    document.addEventListener('keydown', event => {
      if (event.key === 'F4') document.documentElement.requestFullscreen();
    });
  });
  const setScale = pageScaleFactor => cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor });
  const captures = [];
  const capture = async label => {
    await settleLayout(page);
    const geometry = await practiceGeometry(page);
    captures.push({ label, geometry, state: await state() });
    return geometry;
  };
  await setScale(1.5);
  await page.waitForFunction(() => visualViewport.width < innerWidth && visualViewport.height < innerHeight, null, { timeout: 2000 });
  const scaled = await capture('at browser scale 1.5 before fullscreen');
  assert.deepEqual(scaled.layout, normalGeometry.layout, 'pinch scale changes the visual viewport, not the layout viewport');
  // Pan the actual browser viewport via touch on the keyboard pane, not the score.
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y }] });
  await touch('touchStart', 510, 25);
  for (let i = 1; i <= 8; i++) await touch('touchMove', 510 - i * 18, 25);
  await touch('touchEnd');
  await page.waitForFunction(() => visualViewport.offsetLeft > 10, null, { timeout: 2000 });
  await capture('after panning the visual viewport');

  // Browser-window fullscreen is separate from the page's Fullscreen API.
  // Its chrome resize can leave page scale in place without fullscreenchange.
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  const setWindowState = async windowState => {
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState } });
    const { bounds } = await cdp.send('Browser.getWindowBounds', { windowId });
    assert.equal(bounds.windowState, windowState);
  };
  await setWindowState('fullscreen');
  await resizeViewport(full);
  const windowFull = await capture('browser-window fullscreen at the retained scale');
  assert.deepEqual(windowFull.layout, [full.width, full.height]);
  assert.equal(windowFull.viewport.scale, 1.5);
  assert.equal(await page.evaluate(() => document.fullscreenElement), null);
  await setWindowState('normal');
  await resizeViewport(normal);
  assert.equal((await capture('after browser-window fullscreen exit')).viewport.scale, 1.5);
  assertPracticeFits(windowFull, 'browser-window fullscreen at the retained scale');

  await page.keyboard.press('F4');
  await page.waitForFunction(() => document.fullscreenElement === document.documentElement, null, { timeout: 2000 });
  await resizeViewport(full);
  const fullscreen = await capture('inside DOM fullscreen after device resize');
  assert.deepEqual(fullscreen.layout, [full.width, full.height]);

  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 2000 });
  await resizeViewport(normal);
  // Chromium DOM fullscreen resets pinch; browser-chrome fullscreen or a
  // native wrapper need not. Explicitly exercise a shifted size on exit too.
  await setScale(1.5);
  await page.waitForFunction(() => visualViewport.width < innerWidth, null, { timeout: 2000 });
  await capture('outside fullscreen at browser scale 1.5');
  await setScale(1);
  await page.waitForFunction(() => visualViewport.scale === 1 && visualViewport.height === innerHeight, null, { timeout: 2000 });
  const restored = await capture('after normal scale is restored');
  for (const sample of captures) {
    assertPracticeFits(sample.geometry, sample.label);
    assert.deepEqual(sample.state, before, `practice state must be preserved ${sample.label}`);
  }
  assert.deepEqual(restored.boxes, normalGeometry.boxes, 'normal pane geometry returns');
});

test('a loop starts a new notation row at its first measure', async t => {
  const page = await open(t);
  const firstBar = () => page.locator('#score .measure-hit').first().getAttribute('data-bar');
  await page.getByRole('button', { name: 'Zeilen', exact: true }).click();
  assert.equal(await firstBar(), '0');
  await page.locator('#loop').click();
  await page.locator('#loop-to').fill('6');
  await page.locator('#loop-to').press('Tab');
  await page.locator('#loop-from').fill('2');
  await page.locator('#loop-from').press('Tab');
  assert.equal(await page.locator('#bar-number').inputValue(), '2');
  assert.equal(await firstBar(), '1', 'no measure before the loop leads its first row');
  await page.locator('#prev').click();
  assert.equal(await firstBar(), '0', 'earlier measures remain accessible');
  await page.locator('#reset').click();
  assert.equal(await firstBar(), '1');
  await page.getByRole('button', { name: 'Mitlaufend', exact: true }).click();
  await page.getByRole('button', { name: 'Zeilen', exact: true }).click();
  assert.equal(await firstBar(), '1');
  await page.locator('#loop').click();
  assert.equal(await page.locator('#bar-number').inputValue(), '2');
  assert.equal(await firstBar(), '0', 'turning off the loop restores the normal row breaks');
});

test('touching the collapsed bar locator opens a picker without shrinking notation', async t => {
  const page = await open(t, { width: 1024, height: 768 }, { isMobile: true, hasTouch: true });
  await page.locator('#collapse').tap();
  await settleLayout(page);
  const before = await practiceGeometry(page);
  const trigger = page.locator('#bar-number, #bar-touch').filter({ visible: true });
  await trigger.tap();
  // Chromium cannot open the iPad keyboard. Model its occlusion only when the
  // tap would actually invoke it, and wait for the real layout to settle.
  await page.evaluate(() => {
    if (document.activeElement.matches('input:not([readonly])')) {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: 320 });
      visualViewport.dispatchEvent(new Event('resize'));
    }
  });
  await settleLayout(page);
  const during = await practiceGeometry(page);
  for (const selector of ['#score', '#keyboard', '#locator']) {
    assert.deepEqual(during.boxes[selector], before.boxes[selector], `${selector} does not move or shrink on tap`);
  }
  const picker = page.getByRole('dialog', { name: 'Zu Takt springen' });
  await picker.waitFor({ timeout: 1500 });
  await picker.getByRole('button', { name: '5', exact: true }).tap();
  await picker.getByRole('button', { name: 'Abbrechen' }).tap();
  assert.equal(await page.locator('#bar-slider').inputValue(), '1', 'cancel leaves the cursor alone');
  assert.equal(await trigger.evaluate(node => document.activeElement === node), true, 'focus returns to the locator');
  await trigger.tap();
  await picker.getByRole('button', { name: '3', exact: true }).tap();
  await picker.getByRole('button', { name: 'Springen', exact: true }).tap();
  assert.equal(await page.locator('#bar-slider').inputValue(), '3', 'confirm seeks to the selected bar');
  assert.equal(await trigger.textContent(), '3', 'the locator shows the new bar');
  assert.equal(await picker.isVisible(), false);
  assert.deepEqual((await practiceGeometry(page)).boxes['#score'], before.boxes['#score']);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await page.waitForFunction(() => visualViewport.width === 512);
  await settleLayout(page);
  await trigger.tap();
  const zoomed = await practiceGeometry(page);
  const pickerFits = await picker.evaluate(el => {
    const r = el.getBoundingClientRect(), v = visualViewport;
    return r.left >= v.offsetLeft && r.right <= v.offsetLeft + v.width
      && r.top >= v.offsetTop && r.bottom <= v.offsetTop + v.height;
  });
  assert.ok(pickerFits, `the touch picker fits within the zoomed viewport: ${JSON.stringify(zoomed.viewport)}`);
  await picker.getByRole('button', { name: 'Abbrechen' }).tap();
});

test('touch edits both loop boundaries without opening the system keyboard', async t => {
  const page = await open(t, { width: 1024, height: 768 }, { isMobile: true, hasTouch: true });
  await page.locator('#loop').tap();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await page.waitForFunction(() => visualViewport.width === 512);
  await settleLayout(page);
  const before = await practiceGeometry(page);
  const from = page.locator('#loop-from, #loop-from-touch').filter({ visible: true });
  const to = page.locator('#loop-to, #loop-to-touch').filter({ visible: true });
  const picker = page.locator('#bar-picker');
  const loop = () => Promise.all(['#loop-from', '#loop-to'].map(selector => page.locator(selector).inputValue()));
  const initial = await loop();
  await from.tap();
  assert.equal(await page.evaluate(() => document.activeElement.matches('input:not([readonly])')), false,
    'tapping the loop start must not focus a native number input');
  await picker.waitFor({ timeout: 1500 });
  assert.equal(await picker.getByRole('heading', { name: 'Von Takt', exact: true }).count(), 1);
  assert.ok(await picker.evaluate(el => {
    const r = el.getBoundingClientRect(), v = visualViewport;
    return r.left >= v.offsetLeft && r.right <= v.offsetLeft + v.width
      && r.top >= v.offsetTop && r.bottom <= v.offsetTop + v.height;
  }), 'the keypad fits at retained browser zoom');
  await picker.getByRole('button', { name: '2', exact: true }).tap();
  await picker.getByRole('button', { name: 'Abbrechen' }).tap();
  assert.deepEqual(await loop(), initial);
  assert.equal(await from.evaluate(el => el === document.activeElement), true, 'cancel restores focus');

  for (const [trigger, name, digit] of [[to, 'Bis Takt', '6'], [from, 'Von Takt', '2']]) {
    await trigger.tap();
    await picker.getByRole('heading', { name, exact: true }).waitFor();
    const during = await practiceGeometry(page);
    for (const selector of ['#score', '#keyboard', '#locator']) assert.deepEqual(during.boxes[selector], before.boxes[selector]);
    await picker.getByRole('button', { name: digit, exact: true }).tap();
    await picker.getByRole('button', { name: 'Übernehmen' }).tap();
    assert.equal(await trigger.textContent(), digit);
  }
  assert.deepEqual(await loop(), ['2', '6']);
  assert.equal(await page.locator('#bar-slider').inputValue(), '2');
});

const hybridBarEntries = [['loop-to', 'Bis Takt', 'Übernehmen'], ['bar-number', 'Zu Takt springen', 'Springen']];
for (const [id, title, action] of hybridBarEntries) test(`with a fine primary pointer, touch uses the keypad for ${title} but the mouse still edits natively`, async t => {
  const page = await open(t);
  if (id === 'loop-to') await page.locator('#loop').click();
  const field = page.locator(`#${id}`);
  const picker = page.getByRole('dialog', { name: title, exact: true });
  const cdp = await page.context().newCDPSession(page);
  assert.equal(await page.evaluate(() => matchMedia('(pointer: fine)').matches), true);
  await field.evaluate(input => {
    window.touchedBar = false;
    window.focusedBar = false;
    input.addEventListener('pointerdown', e => { window.touchedBar = e.pointerType === 'touch'; });
    input.addEventListener('focus', () => { window.focusedBar = true; });
  });
  const { x, y, width, height } = await field.boundingBox();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  assert.equal(await page.evaluate(() => window.touchedBar), true, 'the field got a real touch with a fine primary pointer');
  await picker.waitFor({ timeout: 1500 });
  assert.equal(await page.evaluate(() => window.focusedBar), false, 'the native field never takes focus on touch');
  await picker.getByRole('button', { name: '5', exact: true }).click();
  await picker.getByRole('button', { name: action, exact: true }).click();
  assert.equal(await field.inputValue(), '5');
  await field.click();
  assert.equal(await field.evaluate(node => node === document.activeElement), true, 'a real mouse click still focuses the field');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('6');
  await page.keyboard.press('Tab');
  assert.equal(await field.inputValue(), '6');
  assert.equal(await picker.isVisible(), false);
});

test('escaping the touch bar picker leaves loop boundary selection active', async t => {
  const page = await open(t, { width: 390, height: 570 }, { isMobile: true, hasTouch: true });
  await page.locator('#loop').tap();
  const loopPick = page.locator('#loop-pick');
  await loopPick.tap();
  await page.locator('#bar-touch').tap();
  const picker = page.getByRole('dialog', { name: 'Zu Takt springen' });
  await picker.waitFor();
  const bounds = await picker.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 570);
  const apply = picker.getByRole('button', { name: 'Springen', exact: true });
  await page.keyboard.type('11');
  assert.equal(await apply.isDisabled(), true, 'out-of-range bar cannot be applied');
  await picker.getByRole('button', { name: 'Letzte Ziffer löschen' }).tap();
  await picker.getByRole('button', { name: '0', exact: true }).tap();
  assert.equal(await picker.locator('output').textContent(), '10');
  assert.equal(await apply.isEnabled(), true, 'two-digit last bar is selectable');
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  assert.equal(await loopPick.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#bar-slider').inputValue(), '1');

  await page.locator('#bar-touch').tap();
  await picker.waitFor();
  // The browser may move focus out of the dialog while tabbing, so a key
  // handler on the dialog alone cannot protect the workbench's shortcuts.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  assert.equal(await loopPick.getAttribute('aria-pressed'), 'true', 'Tab then Escape must not cancel the underlying selection');
});

test('a short visual viewport keeps practice panes and focused controls usable with the drawer open', async t => {
  const page = await open(t, { width: 1024, height: 768 }, { isMobile: true });
  const cdp = await page.context().newCDPSession(page);
  await page.locator('#loop').click();
  await page.locator('#bar-number').click();
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await page.waitForFunction(() => visualViewport.width === 512 && visualViewport.height === 384, null, { timeout: 2000 });
  await settleLayout(page);
  assertPracticeFits(await practiceGeometry(page), 'at scale 2 with open Loop controls');
  const title = await page.locator('#piece-title').boundingBox();
  assert.ok(title.width > 100, 'the practice header wraps instead of squeezing the title');
  const m = await metrics(page);
  assert.ok(m.streamHeight <= m.scoreContent + 2, 'the resized notation still fits around its padding');
  assert.ok(m.keysHeight >= 44 && m.keysHeight <= m.keysPane + 2, 'usable keys fit fully inside their pane');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'bar-number', 'focus stays in the locator');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('3');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#bar-slider').inputValue(), '3', 'the numeric locator still seeks');
  await page.locator('#loop-to').scrollIntoViewIfNeeded();
  await page.locator('#loop-to').fill('6');
  await page.locator('#loop-to').press('Enter');
  assert.equal(await page.locator('#loop-to').inputValue(), '6', 'the scrollable drawer still allows editing');
  assertPracticeFits(await practiceGeometry(page), 'after using both forms');
});

test('native measure fields remain visible while typing above a short visual viewport', async t => {
  const page = await open(t, { width: 1024, height: 768 }, { isMobile: true });
  await page.locator('#loop').click();
  const resizeVisualHeight = async height => {
    await page.evaluate(height => {
      // Model keyboard occlusion without changing the layout viewport or zoom.
      if (height === null) delete visualViewport.height;
      else Object.defineProperty(visualViewport, 'height', { configurable: true, value: height });
      visualViewport.dispatchEvent(new Event('resize'));
    }, height);
    await settleLayout(page);
  };
  for (const [id, height, value] of [['loop-from', 310, '2'], ['loop-to', 260, '6']]) {
    const field = page.locator(`#${id}`);
    await field.click();
    await resizeVisualHeight(height);
    await page.keyboard.press('Control+a');
    await page.keyboard.type(value);
    const geometry = await field.evaluate(input => {
      const owner = input.closest('.chrome') ?? input.closest('main');
      const { top, bottom } = input.getBoundingClientRect();
      return { top, bottom, clipTop: Math.max(owner.getBoundingClientRect().top, visualViewport.offsetTop),
        clipBottom: Math.min(owner.getBoundingClientRect().bottom, visualViewport.offsetTop + visualViewport.height),
        focused: document.activeElement === input, value: input.value };
    });
    assert.ok(geometry.focused && geometry.top >= geometry.clipTop - 1 && geometry.bottom <= geometry.clipBottom + 1,
      `#${id} remains visible without manual scrolling: ${JSON.stringify(geometry)}`);
    assert.equal(geometry.value, value);
    await field.press('Tab');
    await resizeVisualHeight(null);
    assert.equal(await field.inputValue(), value);
  }
  assert.equal(await page.locator('#bar-slider').inputValue(), '2', 'editing loop boundaries still seeks to the loop start');
  assertPracticeFits(await practiceGeometry(page), 'after the visual viewport returns to full height');
});

test('a narrow phone screen still fits with about two bars', async t => {
  const page = await open(t, { width: 390, height: 844 });
  const m = await metrics(page);
  assert.ok(m.scrollHeight <= m.innerHeight + 1, `390px portrait must fit, got ${m.scrollHeight} vs ${m.innerHeight}`);
  assert.ok(m.scorePane > 118 && m.keysPane > 96, 'both panes keep their minimum height');
  assert.ok(m.streamHeight <= m.scoreContent + 2, 'stream fits');
  assert.ok(m.visibleBars >= 1 && m.visibleBars <= 4, `about two bars on a phone, got ${m.visibleBars}`);
});

test('ordinary browser panning still reaches the page controls at extreme phone zoom', async t => {
  const page = await open(t, { width: 390, height: 570 }, { isMobile: true, hasTouch: true });
  const cdp = await page.context().newCDPSession(page);
  await page.getByRole('button', { name: 'Zeilen', exact: true }).click();
  await page.locator('#collapse').click();
  await page.locator('#next').tap();
  const bar = () => page.locator('#bar-number').inputValue();
  assert.notEqual(await bar(), '1');
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await page.waitForFunction(() => visualViewport.width === 195, null, { timeout: 2000 });
  await settleLayout(page);
  const rightEdges = await page.evaluate(() => ['main.app', '#locator', '#next', '#reset']
    .map(selector => document.querySelector(selector).getBoundingClientRect().right));
  assert.ok(rightEdges.slice(2).every(right => right <= rightEdges[0] && right <= rightEdges[1]),
    `the zoomed controls must not be clipped inside the workbench: ${rightEdges}`);
  const pan = async (x, y, dx, dy) => {
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y }] });
    await touch('touchStart', x, y);
    for (let i = 1; i <= 12; i++) await touch('touchMove', x + dx * i / 12, y + dy * i / 12);
    await touch('touchEnd');
  };
  await pan(155, 510, 0, -470);
  await pan(155, 450, 0, -390);
  await pan(365, 250, -330, 0);
  await pan(365, 250, -330, 0);
  await settleLayout(page);
  const { viewport, boxes } = await practiceGeometry(page);
  for (const id of ['#next', '#reset']) {
    const r = boxes[id];
    assert.ok(r.left >= viewport.left && r.right <= viewport.right && r.top >= viewport.top && r.bottom <= viewport.bottom,
      `${id} can be reached by touch panning at 2×: ${JSON.stringify({ r, viewport })}`);
    assert.equal(await page.locator(id).evaluate(el => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return document.elementFromPoint((left + right) / 2, (top + bottom) / 2)?.closest('button') === el;
    }), true, `${id} has a reachable hit target`);
  }
  await page.locator('#reset').press('Enter');
  await page.waitForFunction(() => document.getElementById('bar-number').value === '1', null, { timeout: 2000 });
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await settleLayout(page);
  assertPracticeFits(await practiceGeometry(page), 'after zooming the phone back out');
});
