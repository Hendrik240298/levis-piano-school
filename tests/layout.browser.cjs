// Layout regression for the full-height practice screen: no page scroll,
// collapsible chrome, draggable divider, swappable panes and notation zoom
// that follows the pane height. Run after npm run build (see test:browser).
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
  const style = getComputedStyle(zoomer);
  const zoom = Number((style.transform.match(/matrix\(([\d.]+)/) || [0, 1])[1]);
  return {
    zoom,
    scrollHeight: document.scrollingElement.scrollHeight,
    innerHeight: window.innerHeight,
    scrollWidth: document.scrollingElement.scrollWidth,
    innerWidth: window.innerWidth,
    scorePane: document.getElementById('pane-score').getBoundingClientRect().height,
    keysPane: document.getElementById('pane-keys').getBoundingClientRect().height,
    streamHeight: stream.getBoundingClientRect().height,
    scoreContent: score.clientHeight - 14, // minus #score padding (10 top, 4 bottom)
    panWidth: score.clientWidth - 2 * Math.round(parseFloat(getComputedStyle(score).paddingLeft)),
    panClient: document.querySelector('#score .stream-pan').clientWidth,
    chromeVisible: !!document.querySelector('.chrome').offsetParent,
    expandHidden: document.getElementById('expand').hidden,
    countText: document.getElementById('count').textContent,
  };
});

test('the practice screen fits one page with panes sharing the height', async t => {
  const page = await open(t);
  const m = await metrics(page);
  assert.ok(m.scrollHeight <= m.innerHeight + 1, `document must not scroll vertically, got ${m.scrollHeight} > ${m.innerHeight}`);
  assert.ok(m.scrollWidth <= m.innerWidth + 1, 'document must not scroll horizontally');
  assert.ok(m.scorePane > 150 && m.keysPane > 120, `panes must fill the screen (score ${m.scorePane}, keys ${m.keysPane})`);
  assert.ok(Math.abs(m.streamHeight - m.scoreContent) <= 2, `stream must fill its pane (${m.streamHeight} vs ${m.scoreContent})`);
  assert.ok(m.zoom > 0.4, `notation must scale with the pane height, got ${m.zoom}`);
  assert.ok(Math.abs(m.panClient * m.zoom - m.panWidth) <= 3, 'scaled notation must span the pane width');
  assert.match(m.countText, /\d+ \/ \d+/, 'locator carries the position beside the bar scrubber');
  assert.equal(await page.locator('#keyboard svg').isVisible(), true);
  const keysBox = await page.locator('#keyboard').boundingBox();
  assert.ok(keysBox.height > 100, `keyboard must fill its pane, got ${keysBox.height}`);
});

test('the chrome collapses for practice, restores, and is remembered', async t => {
  const page = await open(t);
  const openMetrics = await metrics(page);
  await page.locator('#collapse').click();
  await page.waitForFunction(from => Math.round(document.querySelector('#score .stream-score').getBoundingClientRect().height) > from,
    Math.round(openMetrics.streamHeight));
  const collapsed = await metrics(page);
  assert.equal(collapsed.chromeVisible, false, 'bar and settings drawer hide');
  assert.equal(collapsed.expandHidden, false, 'rail offers to expand');
  assert.ok(collapsed.keysPane > openMetrics.keysPane + 50, 'panes reclaim the chrome height');
  assert.ok(collapsed.zoom > openMetrics.zoom, 'notation grows with the reclaimed height');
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

test('dragging the divider resizes the panes and persists', async t => {
  const page = await open(t);
  const before = await metrics(page);
  const divider = await page.locator('#pane-divider').boundingBox();
  await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
  await page.mouse.down();
  await page.mouse.move(divider.x + divider.width / 2, divider.y + 160, { steps: 8 });
  await page.mouse.up();
  const after = await metrics(page);
  assert.ok(after.scorePane > before.scorePane + 120, `the pane above the divider grows (${before.scorePane} → ${after.scorePane})`);
  assert.ok(after.keysPane < before.keysPane - 120, 'the pane below shrinks accordingly');
  assert.ok(after.zoom > before.zoom, 'notation zoom follows the larger score pane');
  await page.reload();
  await page.locator('#piece-title').filter({ hasText: 'Fünf Finger' }).waitFor();
  const reloaded = await metrics(page);
  assert.ok(Math.abs(reloaded.scorePane - after.scorePane) < 2, 'the chosen split survives a reload');
  await page.locator('#pane-divider').dblclick();
  const centred = await metrics(page);
  assert.ok(Math.abs(centred.scorePane - centred.keysPane) < 4, 'double-tap restores the even split');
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
      scoreContent: score.clientHeight - 14,
      rows: document.querySelectorAll('#score .measure-hit').length,
    };
  });
  assert.ok(m.rows > 0, 'page view renders a system');
  assert.ok(m.zoom > 0.4, `page view must scale with its pane, got ${m.zoom}`);
  assert.ok(m.zoomerHeight <= m.scoreContent + 2, 'the system fits its pane');
  assert.ok(m.scrollHeight <= m.innerHeight + 1, 'no vertical page scroll in page view');
});

test('a narrow phone screen still fits without scrolling', async t => {
  const page = await open(t, { width: 390, height: 844 });
  const m = await metrics(page);
  assert.ok(m.scrollHeight <= m.innerHeight + 1, `390px portrait must fit, got ${m.scrollHeight} vs ${m.innerHeight}`);
  assert.ok(m.scorePane > 118 && m.keysPane > 86, 'both panes keep their minimum height');
  assert.ok(m.streamHeight <= m.scoreContent + 2, 'stream fits');
});
