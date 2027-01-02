import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import opentype from 'opentype.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src');
const read = file => readFile(path.join(src, file), 'utf8');

const glyphCodes = {
  treble: 0xe050,
  bass: 0xe062,
  whole: 0xe0a2,
  half: 0xe0a3,
  black: 0xe0a4,
  flat: 0xe260,
  sharp: 0xe262,
  natural: 0xe261,
  flagUp1: 0xe240,
  flagDown1: 0xe241,
  flagUp2: 0xe242,
  flagDown2: 0xe243,
  flagUp3: 0xe244,
  flagDown3: 0xe245,
  rest32: 0xe4e3,
  rest16: 0xe4e4,
  rest8: 0xe4e5,
  rest4: 0xe4e6,
  rest2: 0xe4e7,
  rest1: 0xe4e8,
};
for (let digit = 0; digit <= 9; digit++) glyphCodes[`digit${digit}`] = 0xe080 + digit;

const fontBuffer = await readFile(path.join(src, 'assets', 'Bravura.otf'));
const font = opentype.parse(fontBuffer.buffer.slice(fontBuffer.byteOffset, fontBuffer.byteOffset + fontBuffer.byteLength));
const glyphs = {};
for (const [name, code] of Object.entries(glyphCodes)) {
  const glyph = font.charToGlyph(String.fromCodePoint(code));
  if (!glyph.index) throw new Error(`Missing Bravura glyph: ${name} (U+${code.toString(16)})`);
  const outline = glyph.getPath(0, 0, 40);
  const { x1, x2, y1, y2 } = outline.getBoundingBox();
  const round = n => Math.round(n * 100) / 100;
  glyphs[name] = [round(x1), round(x2), outline.toPathData(2), round(y1), round(y2)];
}

const markers = {
  '/* STYLES */': await read('styles.css'),
  '/* CORE */': await read('core.js'),
  '/* FINGERING */': await read('fingering.js'),
  '/* PROFILES */': await read('profiles.js'),
  '/* GLYPHS */': `\nconst GLYPHS = ${JSON.stringify(glyphs)};`,
  '/* SCORE */': await read('score.js'),
  '/* AUDIO */': await read('audio.js'),
  '/* UI */': await read('ui.js'),
  '/* APP */': await read('app.js'),
};
let html = await read('index.html');
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version) || html.split('<!-- APP VERSION -->').length !== 2) {
  throw new Error('Expected a valid package version and one version marker for the hosted gate');
}
html = html.replaceAll('<!-- APP VERSION -->', version);
for (const [marker, content] of Object.entries(markers)) {
  if (html.split(marker).length !== 2) throw new Error(`Expected exactly one template marker: ${marker}`);
  html = html.replace(marker, () => `\n${content}`);
}
const license = (await read('assets/Bravura-LICENSE.txt')).replaceAll('--', '—');
if (!license.includes('SIL OPEN FONT LICENSE')) throw new Error('Bravura license is missing');
if (html.split('<!-- BRAVURA LICENSE -->').length !== 2) throw new Error('Missing license marker');
html = html.replace('<!-- BRAVURA LICENSE -->', () => `<!-- Music symbol outlines from Bravura 1.392.\n${license}\n-->`);

if (/\/\* (STYLES|CORE|FINGERING|PROFILES|GLYPHS|SCORE|AUDIO|UI|APP) \*\//.test(html) || /Prototyp/i.test(html)) {
  throw new Error('Unresolved template content in the built page');
}
if (/<script[^>]+\bsrc=|<link[^>]+rel=["']stylesheet["']/i.test(html)) {
  throw new Error('The published page must remain a self-contained single file');
}

await mkdir(path.join(root, 'dist'), { recursive: true });
const destination = path.join(root, 'dist', 'index.html');
await writeFile(destination, html, 'utf8');
console.log(`Built ${path.relative(root, destination)} (${Buffer.byteLength(html)} bytes)`);
