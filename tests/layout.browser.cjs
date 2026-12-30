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

async function open(t, viewport = { width: 1180, height: 820 }) {
  const page = await browser.newPage({ viewport });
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

test('a narrow phone screen still fits with about two bars', async t => {
  const page = await open(t, { width: 390, height: 844 });
  const m = await metrics(page);
  assert.ok(m.scrollHeight <= m.innerHeight + 1, `390px portrait must fit, got ${m.scrollHeight} vs ${m.innerHeight}`);
  assert.ok(m.scorePane > 118 && m.keysPane > 96, 'both panes keep their minimum height');
  assert.ok(m.streamHeight <= m.scoreContent + 2, 'stream fits');
  assert.ok(m.visibleBars >= 1 && m.visibleBars <= 4, `about two bars on a phone, got ${m.visibleBars}`);
});
