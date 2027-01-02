const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

// A crowded opening, two connected sixteenths and a later written note.
const raw = [0, 0xff, 0x59, 2, 0xff, 0];
for (const pitch of [61, 63, 66, 68]) raw.push(0, 0x90, pitch, 72);
for (const [i, pitch] of [61, 63, 66, 68].entries()) raw.push(i ? 0 : 120, 0x80, pitch, 0);
raw.push(0, 0x90, 70, 72, 120, 0x80, 70, 0, 120, 0x90, 74, 72, 120, 0x80, 74, 0, 0, 0xff, 0x2f, 0);
const midi = Buffer.concat([Buffer.from('4d546864000000060000000101e04d54726b', 'hex'), Buffer.from([0, 0, 0, raw.length]), Buffer.from(raw)]);

test('engraves dense chromatic chords and connected stems in both practice views', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const width of [390, 1180]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(path.resolve(__dirname, '../dist/index.html')).href);
    await page.locator('#file').setInputFiles({ name: 'Satzprobe.mid', mimeType: 'audio/midi', buffer: midi });
    await page.locator('#piece-title').filter({ hasText: 'Satzprobe' }).waitFor();
    for (const view of ['scroll', 'page']) {
      await page.locator(`[data-view="${view}"]`).click();
      const metrics = await page.locator('#score .measure-hit[data-bar="0"]').evaluate(el => {
        const signs = [...el.querySelectorAll('.notes[data-tick="0"] [data-accidental]')].map(e => e.getBoundingClientRect());
        const overlap = signs.some((a, i) => signs.slice(i + 1).some(b =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
        const beam = el.querySelector('.note-beam')?.getBoundingClientRect();
        return {
          signature: el.querySelectorAll('[data-key-sign="flat"]').length,
          brackets: el.querySelectorAll('.note-beam').length,
          flagsAtStart: el.querySelectorAll('.notes[data-tick="0"] .note-flag').length,
          signs: signs.length, overlap,
          withinSystem: !!beam && beam.top >= el.getBoundingClientRect().top && beam.bottom <= el.getBoundingClientRect().bottom,
          viewportOverflow: document.scrollingElement.scrollWidth > innerWidth,
        };
      });
      assert.deepEqual(metrics, { signature: 2, brackets: 2, flagsAtStart: 0, signs: 4, overlap: false, withinSystem: true, viewportOverflow: false }, `${view} at ${width}px`);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});
