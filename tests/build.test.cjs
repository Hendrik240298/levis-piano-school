const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'dist', 'index.html'), 'utf8');
const { version } = require('../package.json');

test('keeps the package version on the hosted gate, not in the practice drawer', () => {
  const lock = require('../package-lock.json');
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.ok(html.includes(`<small class="hosted-version" id="hosted-version">v${version}</small>`));
  assert.equal(/id="practice-version"|Deine MIDI-Datei bleibt auf diesem Gerät\./.test(html), false, 'no metadata footer in practice');
});

test('ships one self-contained page with the expected branding', () => {
  assert.ok(html.startsWith('<!doctype html>'));
  assert.match(html, /<title>Levi's Piano School — MIDI am Klavier üben<\/title>/);
  assert.match(html, /<html lang="de">/);
  assert.match(html, /rel="icon" href="data:image\/svg\+xml/);
  assert.doesNotMatch(html, /Prototyp/i);
  assert.doesNotMatch(html, /<script[^>]+\bsrc=/i);
  assert.doesNotMatch(html, /<link[^>]+rel=["']stylesheet["']/i);
});

test('embeds the notation font notices and complete runtime code', () => {
  assert.match(html, /Music symbol outlines from Bravura 1\.392/);
  assert.match(html, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(html, /<script id="piano-core">[\s\S]*function readMidi\(/);
  assert.match(html, /<script id="piano-fingering">[\s\S]*const Fingerer = /);
  assert.match(html, /<script>[\s\S]*const GLYPHS = \{/);
  assert.match(html, /const Engraver = /);
  assert.match(html, /<div id="keyboard" class="keyboard"/);
});

test('leaves no build markers or local paths in the artifact', () => {
  for (const marker of ['/* STYLES */', '/* CORE */', '/* FINGERING */', '/* GLYPHS */', '/* SCORE */', '/* UI */', '/* APP */', '<!-- APP VERSION -->', '<!-- BRAVURA LICENSE -->']) {
    assert.equal(html.includes(marker), false, marker);
  }
  assert.doesNotMatch(html, /["'(](?:\/home\/|\/Users\/|\/opt\/|[A-Za-z]:\\)/i);
  assert.doesNotMatch(html, /file:\/\//i);
});
