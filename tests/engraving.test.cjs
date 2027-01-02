const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const Piano = require('../src/core.js');

const html = readFileSync(join(__dirname, '../dist/index.html'), 'utf8');
const glyphs = html.match(/^const GLYPHS = (.+);<\/script>$/m)[1];
const renderer = readFileSync(join(__dirname, '../src/score.js'), 'utf8');
const svg = vm.runInNewContext(`${renderer}\nEngraver`, { GLYPHS: JSON.parse(glyphs) });
const note = (pitch, start, end, track = 0) => ({ pitch, start, end, track, velocity: 80 });
const fixture = (notes, extra = {}) => Piano.makeScore({ ppq: 480, notes, ...extra });
const strip = score => svg.strip(svg.stream(score), score, 0, score.bars.length - 1, 'both');
const count = (text, pattern) => [...text.matchAll(pattern)].length;

// Synthetic material only. Private repertoire is checked outside the repository.
test('engraves small note-off deviations without fake ties or lost attacks', () => {
  const score = fixture([note(60, 0, 418), note(64, 480, 1018), note(67, 1440, 1680)]);
  assert.deepEqual(score.bars[0].notated.map(n => [n.tick, n.end, n.attack]),
    [[0, 8, true], [8, 16, true], [24, 28, true]]);
  assert.deepEqual(score.events.map(e => e.raw), [0, 480, 1440]);
  assert.deepEqual(score.timed.map(n => n.rawEnd), [418, 1018, 1680]);
  const exact = fixture([note(60, 0, 420)]);
  assert.equal(exact.bars[0].notated.at(-1).end, 7, 'preserve an exact written short gap');
  // An intentional gap and an actual crossing must not be tidied away.
  const separated = fixture([note(60, 0, 360), note(67, 480, 720), note(69, 1680, 1980)]);
  assert.ok(separated.bars[0].notated.some(n => n.end === 6));
  assert.ok(separated.bars[1].notated.some(n => !n.attack && n.tieFrom === 'bar'));
});

test('groups short notes within a beat, not over beats or rests', () => {
  const score = fixture([note(60, 0, 240), note(62, 240, 480), note(64, 480, 600),
    note(65, 600, 720), note(67, 840, 960), note(69, 960, 1200), note(71, 1200, 1440)]);
  const markup = strip(score);
  assert.equal(count(markup, /class="note-beam"/g), 4, 'three primary and one secondary beam');
  assert.equal(count(markup, /class="glyph note-flag"/g), 1, 'isolated sixteenth must keep its flag');
  const compound = fixture([note(60, 0, 240), note(62, 240, 480), note(64, 480, 720),
    note(65, 720, 960), note(67, 960, 1200), note(69, 1200, 1440)], { meters: [{ tick: 0, num: 6, den: 8 }] });
  assert.equal(count(strip(compound), /class="note-beam"/g), 2);
  const waltz = fixture(Array.from({ length: 6 }, (_, i) => note(60 + i, 240 * i, 240 * (i + 1))),
    { meters: [{ tick: 0, num: 3, den: 4 }] });
  assert.equal(count(strip(waltz), /class="note-beam"/g), 1, 'a uniform six-eighth waltz figure reads as one gesture');
});

test('preserves a paired upper and lower LilyPond staff across middle C', () => {
  const names = new Map([[0, 'control track'], [1, 'up:'], [2, 'down:']]);
  const notes = [note(55, 0, 240, 1), note(64, 0, 240, 2)];
  assert.deepEqual(fixture(notes, { names }).timed.map(n => n.hand), ['right', 'left']);
  assert.deepEqual(fixture(notes, { names: new Map([...names, [3, 'Right Hand']]) }).timed.map(n => n.hand), ['right', 'left']);
  assert.deepEqual(fixture([...notes, note(62, 480, 720, 3)], { names }).timed.map(n => n.hand), ['left', 'right', 'right']);
  assert.equal(fixture(notes, { names }).explicitFingeringHands, false, 'staff names alone do not enable the fingering solver');
});

test('explicit MIDI keys determine spelling, accidental memory and system headers', () => {
  const payload = [0, 255, 89, 2, 255, 0, 0, 144, 70, 80, 60, 128, 70, 0, 0, 255, 47, 0];
  const bytes = Buffer.concat([Buffer.from('4d546864000000060000000101e04d54726b','hex'),
    Buffer.from([0, 0, 0, payload.length]), Buffer.from(payload)]);
  assert.deepEqual(Piano.readMidi(bytes).keys, [{ tick: 0, fifths: -1, minor: false }]);
  const score = fixture([note(70, 0, 240), note(71, 240, 480), note(71, 480, 720), note(70, 720, 960),
    note(70, 1920, 2400), note(71, 3840, 4200)], { keys: [{ tick: 0, fifths: -1 }, { tick: 3840, fifths: 0 }] });
  const markup = strip(score);
  assert.equal(count(markup, /data-accidental="natural"/g), 3, 'two key cancellations plus one local B natural');
  assert.equal(count(markup, /data-accidental="flat"/g), 1, 'restore B flat only within the affected bar');
  const systems = svg.systems(score, 210);
  const second = svg.row(systems[1], score, 210, 'both');
  assert.equal(count(second, /data-key-sign="flat"/g), 2, 'key repeated on both staves of the new system');
  assert.equal(count(second, /data-accidental=/g), 0);
});

test('uses engraving widths for close accidentals without moving stream strip coordinates', () => {
  const score = fixture([note(61, 0, 60), note(63, 0, 60), note(66, 0, 60), note(68, 0, 60),
    note(60, 60, 120), note(64, 1920, 2160), note(72, 3840, 4080)]);
  const model = svg.stream(score);
  const full = svg.strip(model, score, 0, 2, 'both');
  const partial = svg.strip(model, score, 1, 2, 'both');
  assert.match(full, /data-accidental-column="2"/);
  const starts = s => [...s.matchAll(/data-x-start="([\d.]+)"/g)].map(m => +m[1]);
  assert.deepEqual(starts(full).slice(1), starts(partial).map(x => x + model.states[1].offset));
});

test('positions an inline key in raw order even in truncated bars and shared grid slots', () => {
  const keys = [{ tick: 1220, fifths: 1 }];
  const notes = [note(66, 1218, 1318), note(66, 1220, 1360), note(72, 2050, 2300)];
  for (const meters of [[], [{ tick: 1711, num: 3, den: 4 }]]) {
    const markup = strip(fixture(notes, { keys, meters }));
    const sign = markup.indexOf('data-key-sign="sharp"');
    const chromatic = markup.indexOf('data-accidental="sharp"');
    assert.ok(chromatic >= 0 && chromatic < sign, 'only the attack before the key change needs a sharp');
    assert.equal(count(markup, /data-accidental="sharp"/g), 1);
    assert.ok(markup.indexOf('data-anchor="1218"') < sign);
  }
  const truncated = strip(fixture([note(66, 1220, 1360), note(72, 2050, 2300)],
    { keys, meters: [{ tick: 1711, num: 3, den: 4 }] }));
  assert.equal(count(truncated, /data-accidental="sharp"/g), 0);
});

test('retains the incoming tie when another part reattacks the same pitch', () => {
  const markup = strip(fixture([note(60, 1680, 2160), note(60, 1920, 2160, 1)]));
  assert.equal(count(markup, /class="note-tie"/g), 2);
});

test('a rest in a split column never invalidates its following attack anchor', () => {
  const score = fixture([note(48, 0, 1200), note(66, 1195, 1440)], { keys: [{ tick: 1190, fifths: 1 }] });
  const raw = [...strip(score).matchAll(/data-anchor="([\d.]+)"/g)].map(m => Number(m[1]));
  assert.ok(raw.includes(1195));
  assert.ok(raw.every((tick, i) => i === 0 || raw[i - 1] <= tick), 'visual anchors follow raw chronology');
});

test('repeating the active key does not separate the heads of a chord', () => {
  const score = fixture([note(66, 1195, 1440), note(69, 1205, 1440)],
    { keys: [{ tick: 0, fifths: 1 }, { tick: 1200, fifths: 1 }] });
  assert.equal(count(strip(score), /data-tick="20" data-staff="right"/g), 1);
});

test('includes the full beam over a large melodic leap in both SVG frames', () => {
  const score = fixture([note(60, 0, 240), note(79, 240, 480)]);
  const row = svg.row(svg.systems(score, 600)[0], score, 600, 'both');
  for (const markup of [row, strip(score)]) {
    const path = markup.match(/class="note-beam"[^>]+d="M[\d.]+ (-?[\d.]+)L[\d.]+ (-?[\d.]+)/);
    assert.ok(path);
    const height = +markup.match(/viewBox="0 0 [\d.]+ ([\d.]+)"/)[1];
    assert.ok(path.slice(1).map(Number).every(y => y >= 4 && y <= height - 4), 'beam and stroke must fit');
  }
});
