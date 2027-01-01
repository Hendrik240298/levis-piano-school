const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const app = path.join(root, 'dist', 'index.html');
const lib = () => {
  assert.ok(fs.existsSync(app), 'The app has not been built yet; run npm run build first');
  const content = fs.readFileSync(app, 'utf8');
  const script = content.match(/<script id="piano-core">([\s\S]*?)<\/script>/)[1];
  return vm.runInNewContext(`${script}\nPiano`, { Uint8Array, DataView, TextDecoder, Error, Map, Set });
};
const midi = (tracks, format = tracks.length - 1) => new Uint8Array([
  77, 84, 104, 100, 0, 0, 0, 6, 0, format, 0, tracks.length, 0, 96,
  ...tracks.flatMap(track => [77, 84, 114, 107, 0, 0, 0, track.length, ...track]),
]);
const end = [0, 0xff, 0x2f, 0];
const pianoTrack = [0, 0x90, 60, 80, 2, 64, 80, 94, 60, 0, 0, 64, 0,
  96, 0x90, 48, 80, 96, 0x80, 48, 0, ...end];
const json = value => JSON.parse(JSON.stringify(value));

test('fingering preserves both named-hand scales before a compact triad', async () => {
  const Piano = lib();
  const { suggestFingers } = await import('../server/fingering.mjs');
  const keys = [60, 62, 64, 65, 67, 69, 71, 72];
  const notes = keys.flatMap((pitch, i) => [
    { track: 0, pitch, start: 96 * i, end: 96 * (i + 1) },
    { track: 1, pitch: pitch - 12, start: 96 * i, end: 96 * (i + 1) },
  ]);
  const chord = [60, 64, 67].map(pitch => ({ track: 0, pitch, start: 1000, end: 1050 }));
  const names = new Map([[0, 'Right Hand'], [1, 'Linke Hand']]);
  const score = Piano.makeScore({ ppq: 96, notes: [...notes, ...chord], names });
  assert.equal(score.events[0].notes[0].fingerIndex, 0, 'event notes carry their timed index for key digits');
  const digits = suggestFingers(score);
  for (const [hand, expected] of [['right', '12312345'], ['left', '54321321']]) {
    assert.equal(score.timed.slice(0, 16).map((n, i) => n.hand === hand ? digits[i] : '').join(''), expected);
  }
  assert.equal(digits.slice(-3), '135');
  const ambiguous = Piano.makeScore({ ppq: 96, notes, names: new Map([[0, 'Right Hand'], [1, 'Piano']]) });
  assert.equal(suggestFingers(ambiguous), null);
});

test('fingering orders staggered double stops by pitch within each hand without reordering score indices', async () => {
  const { suggestFingers } = await import('../server/fingering.mjs');
  const score = lib().makeScore({ ppq: 96, notes: [
    { track: 0, pitch: 64, start: 0, end: 96 }, { track: 0, pitch: 60, start: 2, end: 96 },
    { track: 1, pitch: 48, start: 0, end: 96 }, { track: 1, pitch: 52, start: 2, end: 96 },
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  const digits = suggestFingers(score);
  assert.equal(score.timed.map(note => note.pitch).join(','), '48,64,52,60');
  assert.match(digits ?? '', /^[1-5]{4}$/);
  assert.ok(digits[0] > digits[2], 'left-hand fingers descend as pitch rises');
  assert.ok(digits[3] < digits[1], 'right-hand fingers ascend as pitch rises');
});

test('grip lookahead reserves a lower finger when the held common tone must stay down', async () => {
  const { suggestFingers } = await import('../server/fingering.mjs');
  const score = lib().makeScore({ ppq: 96, notes: [
    { track: 0, pitch: 60, start: 0, end: 288 }, { track: 0, pitch: 64, start: 0, end: 84 },
    { track: 0, pitch: 55, start: 96, end: 192 },
    { track: 1, pitch: 48, start: 0, end: 96 },
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  const digits = suggestFingers(score);
  const hand = score.timed.filter(note => note.hand === 'right').map(note => digits?.[note.index]).join('');
  assert.match(hand, /^[1-5]{3}$/);
  assert.ok(hand[2] < hand[0] && hand[0] < hand[1], 'the held C uses the same finger between the two attacks');
});

test('a comfortably reattacked common tone favors the same finger but permits a different manual digit', async () => {
  const { suggestFingers } = await import('../server/fingering.mjs');
  const score = lib().makeScore({ ppq: 96, notes: [
    { track: 0, pitch: 60, start: 0, end: 80 }, { track: 0, pitch: 64, start: 0, end: 80, soundEnd: 180 },
    { track: 0, pitch: 64, start: 96, end: 192 }, { track: 0, pitch: 69, start: 96, end: 192 },
    { track: 1, pitch: 48, start: 0, end: 96 },
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  const base = suggestFingers(score);
  assert.match(base, /^3[1-5]{4}$/);
  assert.equal(base[2], base[3], 'prefer an unchanged finger on the repeated E when a viable grip permits it');
  assert.match(suggestFingers(score, { 2: 3, 3: 2 }), /^3[12]32[345]$/, 'pedal sustain does not hold a finger');
});

test('a polyphonic override constrains the neighboring automatic chord digits', async () => {
  const { suggestFingers } = await import('../server/fingering.mjs');
  const score = lib().makeScore({ ppq: 96, notes: [
    ...[60, 62, 65].map(pitch => ({ track: 0, pitch, start: 0, end: 96 })),
    { track: 1, pitch: 48, start: 0, end: 96 },
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  assert.equal(suggestFingers(score, { 1: 3 }), '3345');
});

test('a left-hand chord edit reflows its grip and following mixed attacks without changing the prefix', async () => {
  const { suggestFingers } = await import('../server/fingering.mjs');
  const groups = [[52], [48, 52], [52], [48, 52]];
  const score = lib().makeScore({ ppq: 96, notes: [
    ...groups.flatMap((pitches, i) => pitches.map(pitch => ({ track: 1, pitch, start: 96 * i, end: 96 * (i + 1) }))),
    ...[60, 62, 64, 65].map((pitch, i) => ({ track: 0, pitch, start: 96 * i, end: 96 * (i + 1) })),
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  const left = score.timed.filter(note => note.hand === 'left');
  const forHand = (digits, hand) => score.timed.filter(note => note.hand === hand).map(note => digits[note.index]).join('');
  const base = suggestFingers(score);
  assert.equal(forHand(base, 'left'), '131131');
  const upper = left[2].index;
  const adjusted = suggestFingers(score, { [upper]: 3 });
  assert.match(forHand(adjusted, 'left'), /^1[45]33[45]3$/);
  assert.equal(forHand(adjusted, 'right'), forHand(base, 'right'));
  const laterLower = left[4].index;
  const twoEdits = suggestFingers(score, { [upper]: 3, [laterLower]: 4 });
  assert.equal(forHand(twoEdits, 'left').slice(0, 4), forHand(adjusted, 'left').slice(0, 4));
  assert.equal(twoEdits[laterLower], '4');
  assert.equal(suggestFingers(score, { [upper]: 3 }), adjusted, 'reverting the later edit restores the earlier edit’s suffix');
  assert.equal(suggestFingers(score, {}), base, 'reverting the last edit restores automatic digits');
});

test('conflicting explicit chord digits leave no contradictory automatic digit in the grip', async () => {
  const { suggestFingers } = await import('../server/fingering.mjs');
  const score = lib().makeScore({ ppq: 96, notes: [
    ...[60, 64, 67].map(pitch => ({ track: 0, pitch, start: 0, end: 96 })),
    { track: 1, pitch: 48, start: 0, end: 96 },
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  assert.equal(suggestFingers(score, { 1: 2, 2: 2 }), '3220');
});

test('fingering abstains at an over-wide grip but recovers on both sides within the same phrase', async () => {
  const { suggestFingers } = await import('../server/fingering.mjs');
  const score = lib().makeScore({ ppq: 96, notes: [
    ...[[0, [60, 64]], [96, [60, 77]], [192, [62, 65]]].flatMap(([start, pitches]) =>
      pitches.map(pitch => ({ track: 0, pitch, start, end: start + 96 }))),
    { track: 1, pitch: 48, start: 0, end: 96 },
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  assert.match(suggestFingers(score), /^3[1-5]{2}00[1-5]{2}$/);
});

test('an unsolved six-pitch grip blanks its held component without blanking other grips', async () => {
  const { suggestFingers } = await import('../server/fingering.mjs');
  const score = lib().makeScore({ ppq: 96, notes: [
    ...[[0, 96, [60, 64]], [96, 288, [60, 62]], [192, 288, [64, 65, 67, 69]], [288, 384, [60, 64]]]
      .flatMap(([start, end, pitches]) => pitches.map(pitch => ({ track: 0, pitch, start, end }))),
    { track: 1, pitch: 48, start: 0, end: 96 },
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  assert.match(suggestFingers(score) ?? '', /^3[1-5]{2}000000[1-5]{2}$/);
});

test('a known held finger restarts suggestions after an unplayable grip becomes reachable', async () => {
  const { suggestFingers } = await import('../server/fingering.mjs');
  const score = lib().makeScore({ ppq: 96, notes: [
    { track: 0, pitch: 60, start: 0, end: 288 },
    { track: 0, pitch: 84, start: 0, end: 96 },
    { track: 0, pitch: 64, start: 96, end: 192 },
    { track: 0, pitch: 65, start: 192, end: 288 },
    { track: 1, pitch: 48, start: 0, end: 96 },
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  assert.equal(suggestFingers(score), '30000', 'do not guess a held finger that was never assigned');
  assert.equal(suggestFingers(score, { 1: 1 }), '31034', 'use the held thumb once the wide note is released');
  assert.equal(suggestFingers(score, { 1: 5 }), '35000', 'do not invent a crossing grip above a held little finger');
});

test('blank fingering placeholders address every attacked pitch of a chord', () => {
  const Piano = lib();
  const score = Piano.makeScore({ ppq: 96, notes: [
    { track: 0, pitch: 60, start: 0, end: 96 }, { track: 0, pitch: 64, start: 0, end: 96 },
    { track: 1, pitch: 48, start: 0, end: 96 }, { track: 0, pitch: 62, start: 96, end: 192 },
    { track: 1, pitch: 50, start: 96, end: 192 },
  ], names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  const scoreScript = fs.readFileSync(path.join(root, 'src', 'score.js'), 'utf8');
  const glyphs = new Proxy({}, { get: () => [0, 10, 'M0 0'] });
  const engraver = vm.runInNewContext(`${scoreScript}\nEngraver`, { GLYPHS: glyphs });
  const markup = engraver.row(engraver.systems(score, 1000)[0], score, 1000, 'both', null, '00000', null);
  const targets = [...markup.matchAll(/class="fingering-number[^"]*" data-note="(\d+)"/g)].map(match => Number(match[1])).sort((a, b) => a - b);
  assert.deepEqual(targets, [0, 1, 2, 3, 4]);
  assert.equal((markup.match(/class="fingering-number is-empty"/g) ?? []).length, 5);
  assert.match(markup, /<rect class="fingering-hit fingering-editable" data-note="1" data-fingering-pitch="60"/);
  assert.match(markup, /<rect class="fingering-hit fingering-editable" data-note="2" data-fingering-pitch="64"/);
});

test('fingering editing follows the attacking voice beside a tied continuation', () => {
  const Piano = lib();
  const score = Piano.makeScore({ ppq: 96, notes: [
    { track: 0, pitch: 60, start: 0, end: 768 },
    { track: 0, pitch: 64, start: 384, end: 480 },
  ], names: new Map([[0, 'Right Hand']]) });
  const scoreScript = fs.readFileSync(path.join(root, 'src', 'score.js'), 'utf8');
  const glyphs = new Proxy({}, { get: () => [0, 10, 'M0 0'] });
  const engraver = vm.runInNewContext(`${scoreScript}\nEngraver`, { GLYPHS: glyphs });
  const secondBar = engraver.systems(score, 1000)[0][1];
  assert.equal(secondBar.bar.index, 1);
  const markup = engraver.row([secondBar], score, 1000, 'both', null, '00', null);
  const groups = markup.match(/<g class="notes[^>]*>[\s\S]*?<\/g>/g) ?? [];
  assert.equal(groups.length, 2, 'the continuation and shorter attack remain separate duration voices');
  const continuation = groups.find(group => group.includes('data-continuation') && !group.includes('data-attack'));
  assert.ok(continuation, 'the tied note has a continuation-only voice');
  assert.doesNotMatch(continuation, /fingering-editable|data-note|fingering-hit|role="button"|tabindex="0"/);
  const editable = groups.filter(group => group.includes('fingering-editable'));
  assert.equal(editable.length, 1, 'only the attacking voice is editable');
  assert.match(editable[0], /data-attack/);
  assert.doesNotMatch(editable[0], /data-continuation/);
  assert.match(editable[0], /data-note="1" role="button" tabindex="0"/);
  assert.equal((editable[0].match(/class="fingering-hit"/g) ?? []).length, 1);
  assert.equal((markup.match(/class="fingering-number/g) ?? []).length, 1);
  assert.match(markup, /<text class="fingering-number is-empty" data-note="1"[^>]*>\+<\/text>/);
});

test('a finger override anchors only the following notes in its hand and phrase', async () => {
  const Piano = lib();
  const { suggestFingers } = await import('../server/fingering.mjs');
  const right = [64, 62, 60, 59, 57, 55, 53, 52, 50];
  const left = [48, 50, 52, 53, 55, 57, 59, 60, 62];
  const notes = [0, 1].flatMap(track => (track ? left : right)
    .map((pitch, i) => ({ track, pitch, start: 96 * i, end: 96 * (i + 1) })));
  const names = new Map([[0, 'Right Hand'], [1, 'Left Hand']]);
  const score = Piano.makeScore({ ppq: 96, notes, names });
  const digitsFor = (digits, hand) => score.timed.filter(note => note.hand === hand).map(note => digits[note.index]).join('');
  const base = suggestFingers(score);
  assert.equal(digitsFor(base, 'right'), '543214321');
  const anchor = score.timed.find(note => note.hand === 'right' && note.pitch === 62);
  const adjusted = suggestFingers(score, { [anchor.index]: 2 });
  assert.equal(digitsFor(adjusted, 'right'), '521321321');
  assert.equal(digitsFor(adjusted, 'left'), digitsFor(base, 'left'));
});

test('a later finger override leaves the already resolved prefix untouched', async () => {
  const Piano = lib();
  const { suggestFingers } = await import('../server/fingering.mjs');
  const right = [64, 62, 60, 59, 57, 55, 53, 52, 50];
  const left = [48, 50, 52, 53, 55, 57, 59, 60, 62];
  const notes = [0, 1].flatMap(track => (track ? left : right)
    .map((pitch, i) => ({ track, pitch, start: 96 * i, end: 96 * (i + 1) })));
  const score = Piano.makeScore({ ppq: 96, notes, names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  const hand = score.timed.filter(note => note.hand === 'right');
  const digits = suggestFingers(score, { [hand[1].index]: 2, [hand[5].index]: 4 });
  assert.equal(hand.map(note => digits[note.index]).join(''), '521324321');
});

test('a later anchor preserves the prefix resolved with full-suffix lookahead', async () => {
  const Piano = lib();
  const { suggestFingers } = await import('../server/fingering.mjs');
  const right = [69, 67, 72, 69];
  const left = [48, 50, 52, 53];
  const notes = right.flatMap((pitch, i) => [
    { track: 1, pitch: left[i], start: 96 * i, end: 96 * (i + 1) },
    { track: 0, pitch, start: 96 * i, end: 96 * (i + 1) },
  ]);
  const score = Piano.makeScore({ ppq: 96, notes, names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  const hand = score.timed.filter(note => note.hand === 'right');
  const digitsFor = digits => hand.map(note => digits[note.index]).join('');
  assert.equal(hand.map(note => note.index).join(','), '1,3,5,7');
  const anchored = suggestFingers(score, { 1: 4 });
  assert.equal(digitsFor(anchored), '4253');
  const adjusted = suggestFingers(score, { 1: 4, 5: 1 });
  assert.equal(digitsFor(adjusted), '4213');
});

test('a finger anchor does not cross an existing phrase break', async () => {
  const Piano = lib();
  const { suggestFingers } = await import('../server/fingering.mjs');
  const right = [[62, 0], [60, 96], [64, 384], [65, 480], [67, 576]];
  const left = [[50, 0], [48, 96], [52, 384], [53, 480], [55, 576]];
  const notes = [0, 1].flatMap(track => (track ? left : right)
    .map(([pitch, start]) => ({ track, pitch, start, end: start + 96 })));
  const score = Piano.makeScore({ ppq: 96, notes, names: new Map([[0, 'Right Hand'], [1, 'Left Hand']]) });
  const hand = score.timed.filter(note => note.hand === 'right');
  const base = suggestFingers(score);
  const adjusted = suggestFingers(score, { [hand[0].index]: 2 });
  assert.equal(hand.slice(0, 2).map(note => adjusted[note.index]).join(''), '21');
  assert.equal(hand.slice(2).map(note => adjusted[note.index]).join(''), hand.slice(2).map(note => base[note.index]).join(''));
});

test('loads format 0 running status and preserves durations', () => {
  const parsed = lib().readMidi(midi([pianoTrack]));
  assert.equal(parsed.ppq, 96);
  assert.deepEqual(json(parsed.notes.map(n => [n.start, n.end, n.pitch])), [[0, 96, 60], [2, 96, 64], [192, 288, 48]]);
});
test('keeps individual attack velocities through overlapping same-pitch notes', () => {
  const p = lib();
  const parsed = p.readMidi(midi([[0, 0x90, 60, 36, 12, 60, 100,
    12, 0x80, 60, 127, 24, 0x90, 60, 0, ...end]]));
  assert.deepEqual(json(parsed.notes.map(n => [n.start, n.end, n.velocity])), [[0, 24, 36], [12, 48, 100]]);
  assert.deepEqual(json(p.makeScore(parsed).timed.map(n => n.velocity)), [36, 100]);
});
test('reads meter from format 1 conductor track and ignores percussion', () => {
  const parsed = lib().readMidi(midi([[0, 0xff, 0x58, 4, 3, 2, 24, 8, ...end], pianoTrack,
    [0, 0x99, 35, 100, 96, 0x89, 35, 0, ...end]], 1));
  assert.deepEqual(json(parsed.meters), [{tick: 0, num: 3, den: 4}]);
  assert.deepEqual(json(parsed.notes.map(n => n.pitch)), [60, 64, 48]);
});
test('applies channel sustain across tracks without moving note-off, notation, or Wait cues', () => {
  const p = lib();
  const keys = [0, 0x90, 60, 85, 0, 0x91, 61, 75, 96, 0x80, 60, 0,
    0, 0x81, 61, 0, 48, 0x90, 60, 95, 48, 0x80, 60, 0, ...end];
  const pedals = [48, 0xb0, 64, 64, 40, 64, 127, 0x82, 0x28, 64, 63, ...end];
  const tempos = [96, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, ...end];
  const parsed = p.readMidi(midi([keys, pedals, tempos], 1));
  assert.deepEqual(json(parsed.notes.map(n => [n.start, n.end, n.soundEnd ?? n.end])), [[0, 96, 384], [0, 96, 96], [144, 192, 384]]);
  const score = p.makeScore(parsed), dry = p.makeScore(p.readMidi(midi([keys, tempos], 1)));
  assert.deepEqual(json(score.timed.map(n => [n.start, n.end, n.soundEnd ?? n.end])), [[0, 500, 3500], [0, 500, 500], [1000, 1500, 3500]]);
  assert.deepEqual(json(score.bars), json(dry.bars));
  assert.deepEqual(json(p.stepsFor(score, 'both')), json(p.stepsFor(dry, 'both')));
  assert.deepEqual(json(p.makeTimeline(score, 'both').at(600)), []);
});

test('respects same-tick pedal order and holds an open pedal until the file ends', () => {
  const p = lib();
  const keys = [0, 0x90, 60, 80, 0, 62, 80, 48, 0x80, 60, 0,
    0, 0xb0, 64, 127, 0, 0x80, 62, 0, 96, ...end.slice(1)];
  const otherTrack = [0x81, 0x40, ...end.slice(1)];
  const { notes } = p.readMidi(midi([keys, otherTrack], 1));
  assert.deepEqual(json(notes.map(n => [n.end, n.soundEnd ?? n.end])), [[48, 48], [48, 192]]);
});
test('rejects broken MIDI instead of reading beyond a track', () => {
  const p = lib();
  assert.throws(() => p.readMidi(midi([[0, 0x90, 60]])), /MIDI/);
  assert.throws(() => p.readMidi(new Uint8Array([0, 1, 2])), /MIDI/);
});
test('groups nearby onsets, separates hands, and filters practice steps', () => {
  const p = lib();
  const score = p.makeScore(p.readMidi(midi([pianoTrack])));
  assert.deepEqual(json(p.stepsFor(score, 'both').map(step => [...step.pitches])), [[60, 64], [48]]);
  assert.deepEqual(json(p.stepsFor(score, 'left').map(step => [...step.pitches])), [[48]]);
  assert.deepEqual(json(p.stepsFor(score, 'right').map(step => [...step.pitches])), [[60, 64]]);
});
test('waits for held chord notes and ignores extra keys once the chord is complete', () => {
  const p = lib();
  const session = new p.Practice([{ pitches: [60, 64] }, { pitches: [60] }]);
  assert.equal(session.message([0x90, 61, 90], 'A'), 'wrong');
  assert.equal(session.message([0x90, 60, 90], 'A'), 'waiting');
  assert.equal(session.message([0x90, 64, 90], 'A'), 'advance');
  assert.equal(session.position, 1);
  assert.equal(session.message([0x90, 60, 90], 'A'), 'waiting');
  session.message([0x90, 60, 0], 'A');
  assert.equal(session.message([0x90, 60, 90], 'A'), 'done');
});
test('accepts the next note even while a wrong key stays held', () => {
  const s = new (lib().Practice)([{ pitches: [60] }, { pitches: [62] }, { pitches: [64] }]);
  assert.equal(s.message([0x90, 60, 90], 'A'), 'advance');
  assert.equal(s.message([0x90, 61, 90], 'A'), 'wrong');
  assert.equal(s.message([0x90, 62, 90], 'A'), 'advance');
  assert.equal(s.position, 2);
  assert.equal(s.message([0x80, 61, 0], 'A'), 'waiting');
  assert.equal(s.message([0x90, 64, 90], 'A'), 'done');
});
test('completes a chord while an unrelated key is still held', () => {
  const s = new (lib().Practice)([{ pitches: [60, 64] }]);
  assert.equal(s.message([0x90, 59, 90], 'A'), 'wrong');
  assert.equal(s.message([0x90, 60, 90], 'A'), 'waiting');
  assert.equal(s.message([0x90, 64, 90], 'A'), 'done');
});
test('partial chords do not count notes already released', () => {
  const s = new (lib().Practice)([{ pitches: [60, 64] }]);
  s.message([0x90, 60, 90], 'A');
  s.message([0x80, 60, 0], 'A');
  assert.equal(s.message([0x90, 64, 90], 'A'), 'waiting');
  assert.equal(s.position, 0);
});

test('a changing chord can keep a shared tone while a new tone is articulated', () => {
  const s = new (lib().Practice)([{ pitches: [60, 64] }, { pitches: [60, 67] }]);
  s.message([0x90, 60, 90], 'A');
  assert.equal(s.message([0x90, 64, 90], 'A'), 'advance');
  assert.equal(s.message([0x90, 67, 90], 'A'), 'done');
});

test('repeating a chord requires fresh attacks even when its tones are still down', () => {
  const s = new (lib().Practice)([{ pitches: [60, 64] }, { pitches: [60, 64] }]);
  s.message([0x90, 60, 90], 'A');
  s.message([0x90, 64, 90], 'A');
  assert.equal(s.confirm(), 'waiting');
  s.message([0x80, 60, 0], 'A');
  assert.equal(s.message([0x90, 60, 90], 'A'), 'waiting');
  s.message([0x80, 64, 0], 'A');
  assert.equal(s.message([0x90, 64, 90], 'A'), 'done');
});

test('a held previous note identifies a genuine overlap, not a released or re-struck note', () => {
  const s = new (lib().Practice)([{ pitches: [60] }, { pitches: [62] }]);
  assert.equal(s.message([0x90, 60, 90], 'A'), 'advance');
  assert.equal(s.hasLegatoOverlap(), true);
  assert.equal(s.message([0x90, 62, 90], 'A', false), 'early');
  assert.equal(s.hasLegatoOverlap(), true);
  s.message([0x80, 60, 0], 'A');
  assert.equal(s.hasLegatoOverlap(), false);
  assert.equal(s.confirm(), 'done');
});

test('reads MIDI tempo changes and maps original ticks to milliseconds', () => {
  const p = lib();
  const conductor = [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 96, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, ...end];
  const parsed = p.readMidi(midi([conductor, pianoTrack], 1));
  assert.deepEqual(json(parsed.tempos), [{ tick: 0, us: 500000 }, { tick: 96, us: 1000000 }]);
  const { clock } = p.makeScore(parsed);
  assert.equal(clock.toMs(48), 250);
  assert.equal(clock.toMs(144), 1000);
  assert.equal(clock.toTick(1000), 144);
  assert.equal(clock.bpmAt(96), 60);
});

test('activates keys at exact note-on and clears them at exact note-off', () => {
  const p = lib();
  const score = p.makeScore({ ppq: 100, notes: [
    { start: 9, end: 31, pitch: 60 }, { start: 11, end: 55, pitch: 64 }, { start: 20, end: 26, pitch: 48 },
  ] });
  const timeline = p.makeTimeline(score, 'both');
  const keys = time => json(timeline.at(time).map(note => note.pitch)).sort();
  assert.deepEqual(keys(44), []);
  assert.deepEqual(keys(45), [60]);
  assert.deepEqual(keys(55), [60, 64]);
  assert.deepEqual(keys(100), [48, 60, 64]);
  assert.deepEqual(keys(130), [60, 64]);
  assert.deepEqual(keys(155), [64]);
  assert.deepEqual(keys(275), []);
  assert.deepEqual(json(p.makeTimeline(score, 'left').at(110).map(note => note.pitch)), [48]);
});

test('loops a selected whole bar including leading/trailing rests and tempo changes', () => {
  const p = lib();
  const score = p.makeScore({ ppq: 96, tempos: [{ tick: 480, us: 1000000 }],
    notes: [{ start: 470, end: 550, pitch: 60 }] });
  const span = p.spanFor(score, 1, 1);
  assert.deepEqual(json(span), { start: 2000, end: 5500 });
  assert.deepEqual(json(p.tempoFrame(3499, span, true)), { ms: 5499, ended: false });
  assert.deepEqual(json(p.tempoFrame(3500, span, true)), { ms: 2000, ended: false });
  assert.deepEqual(json(p.tempoFrame(7200, span, true)), { ms: 2200, ended: false });
  assert.deepEqual(json(p.tempoFrame(3500, span, false)), { ms: 5500, ended: true });
});

test('does not move the musical boundary when a new meter lands between notation slots', () => {
  const p = lib();
  const score = p.makeScore({ ppq: 100, meters: [{ tick: 337, num: 3, den: 4 }],
    notes: [{ start: 336, end: 351, pitch: 60 }, { start: 339, end: 361, pitch: 62 }] });
  assert.equal(p.barAt(score, 336), 0);
  assert.equal(p.barAt(score, 337), 1);
  assert.deepEqual(json(score.events.map(note => note.bar)), [0, 1]);
  assert.equal(p.spanFor(score, 1, 1).start, 1685);
});

test('a wait cursor follows original tempo across a change and stops at the next onset', () => {
  const p = lib();
  const score = p.makeScore({ ppq: 96, tempos: [{ tick: 96, us: 1000000 }], notes: [
    { start: 48, end: 64, pitch: 60 }, { start: 144, end: 168, pitch: 64 },
  ] });
  const [a, b] = p.stepsFor(score, 'both');
  const leg = p.waitLeg(score, a, b);
  assert.equal(leg.duration, 750);
  assert.deepEqual(json(p.waitFrame(250, leg)), { ms: 500, remaining: 500 });
  assert.deepEqual(json(p.waitFrame(749, leg)), { ms: 999, remaining: 1 });
  assert.deepEqual(json(p.waitFrame(2000, leg)), { ms: 1000, remaining: 0 });
});

test('a wait loop preserves the rests before and after the selected barline', () => {
  const p = lib();
  const score = p.makeScore({ ppq: 96, notes: [
    { start: 96, end: 144, pitch: 60 }, { start: 288, end: 336, pitch: 62 },
  ] });
  const [first, last] = p.stepsFor(score, 'both');
  const leg = p.waitLeg(score, last, first, p.spanFor(score, 0, 0));
  assert.equal(leg.duration, 1000);
  assert.deepEqual(json(p.waitFrame(499, leg)), { ms: 1999, remaining: 501 });
  assert.deepEqual(json(p.waitFrame(500, leg)), { ms: 0, remaining: 500 });
  assert.deepEqual(json(p.waitFrame(1000, leg)), { ms: 500, remaining: 0 });
});

test('a correct chord can be detected before it is due without advancing', () => {
  const p = lib();
  const practice = new p.Practice([{ pitches: [60, 64] }, { pitches: [62] }]);
  assert.equal(practice.message([0x90, 60, 90], 'A', false), 'waiting');
  assert.equal(practice.message([0x90, 64, 90], 'A', false), 'early');
  assert.equal(practice.position, 0);
  assert.equal(practice.confirm(), 'advance');
  assert.equal(practice.position, 1);
});

test('a buffered chord cannot be confirmed after a key was released', () => {
  const p = lib();
  const practice = new p.Practice([{ pitches: [60, 64] }]);
  practice.message([0x90, 60, 90], 'A', false);
  practice.message([0x90, 64, 90], 'A', false);
  practice.message([0x80, 64, 0], 'A', false);
  assert.equal(practice.confirm(), 'waiting');
  assert.equal(practice.position, 0);
  assert.equal(practice.message([0x90, 64, 90], 'A'), 'done');
});

test('a freely played early note can extend the cue without moving the visual clock', () => {
  const p = lib();
  const next = p.followLeg(310, 1500);
  assert.deepEqual(json(p.waitFrame(0, next)), { ms: 310, remaining: 1190 });
  assert.deepEqual(json(p.waitFrame(500, next)), { ms: 810, remaining: 690 });
  assert.deepEqual(json(p.waitFrame(1190, next)), { ms: 1500, remaining: 0 });
});

test('advancing ahead of a loop can preserve a pending repeat boundary', () => {
  const p = lib();
  const leg = p.followLeg(3350, 8500, { start: 2000, end: 4000 });
  assert.deepEqual(json(p.waitFrame(649, leg)), { ms: 3999, remaining: 4501 });
  assert.deepEqual(json(p.waitFrame(650, leg)), { ms: 2000, remaining: 4500 });
  assert.deepEqual(json(p.waitFrame(5150, leg)), { ms: 2500, remaining: 0 });
});

test('a scrub position before a loop travels continuously into its first bar', () => {
  const p = lib();
  const leg = p.followLeg(1500, 2500, { start: 2000, end: 4000 });
  assert.deepEqual(json(p.waitFrame(200, leg)), { ms: 1700, remaining: 800 });
  assert.deepEqual(json(p.waitFrame(500, leg)), { ms: 2000, remaining: 500 });
  assert.deepEqual(json(p.waitFrame(1000, leg)), { ms: 2500, remaining: 0 });
});

test('scrolling bars use the same coordinates on both sides of a barline and after a redraw', () => {
  const p = lib();
  const score = p.makeScore({ ppq: 96, notes: [
    { start: 0, end: 96, pitch: 60 }, { start: 384, end: 480, pitch: 62 }, { start: 768, end: 864, pitch: 64 },
  ] });
  const scoreScript = fs.readFileSync(path.join(root, 'src', 'score.js'), 'utf8');
  const glyphs = new Proxy({}, { get: () => [0, 10, 'M0 0'] });
  const engraver = vm.runInNewContext(`${scoreScript}\nEngraver`, { GLYPHS: glyphs });
  const scroll = engraver.stream(score);
  const fragment = (first, last) => [...engraver.strip(scroll, score, first, last, 'both')
    .matchAll(/data-bar="(\d+)" data-x-start="([\d.]+)" data-x-end="([\d.]+)"/g)]
    .map(([, bar, start, end]) => ({ bar: Number(bar), start: +start, end: +end }));
  const a = fragment(0, 1), b = fragment(1, 2);
  assert.equal(a[0].end, a[1].start);
  assert.equal(a[1].start, b[0].start + scroll.states[1].offset);
  assert.equal(b[0].end, b[1].start);
});

test('horizontal finger swipes browse one bar; taps, vertical scrolls and diagonals do not', () => {
  const p = lib();
  assert.equal(p.swipeDirection(-90, 12), 1);
  assert.equal(p.swipeDirection(90, -10), -1);
  assert.equal(p.swipeDirection(6, 0), 0);
  assert.equal(p.swipeDirection(20, 120), 0);
  assert.equal(p.swipeDirection(-64, 54), 0);
});

test('a scrubbed pixel maps back to fractional score time without snapping to a bar', () => {
  const p = lib();
  const points = [{ tick: 0, x: 50 }, { tick: 96, x: 100 }, { tick: 192, x: 205 }];
  assert.equal(p.project(points, 75.5, 'x', 'tick'), 48.96);
  assert.equal(p.project(points, 48.96, 'tick', 'x'), 75.5);
  assert.equal(p.project(points, 1000, 'x', 'tick'), 192);
  assert.equal(p.project(points, -50, 'x', 'tick'), 0);
});

test('bar-number entry is 1-based, bounds checked, and does not jump on empty input', () => {
  const p = lib();
  assert.equal(p.barNumber('7', 10), 6);
  assert.equal(p.barNumber('99', 10), 9);
  assert.equal(p.barNumber('0', 10), 0);
  assert.equal(p.barNumber('', 10), null);
  assert.equal(p.barNumber('abc', 10), null);
});

test('tempo playback scales score time and loop length by the selected percentage', () => {
  const p = lib();
  const span = { start: 2000, end: 6000 };
  for (const [speed, ms] of [[.25, 3000], [.5, 4000], [.75, 5000], [1, 6000]]) {
    assert.equal(p.tempoFrame(4000, span, false, speed).ms, ms);
  }
  assert.equal(p.tempoFrame(7999, span, true, .5).ms, 5999.5);
  assert.equal(p.tempoFrame(8000, span, true, .5).ms, span.start);
});

test('re-anchoring a speed change preserves the current score position', () => {
  const p = lib();
  const span = { start: 1000, end: 9000 };
  const now = 4000;
  const current = p.tempoFrame(now - 1000, span, false, .5).ms;
  assert.equal(current, 2500);
  const fasterOrigin = p.tempoOrigin(now, current, span, .75);
  assert.equal(p.tempoFrame(now - fasterOrigin, span, false, .75).ms, current);
  assert.equal(p.tempoFrame(now + 1000 - fasterOrigin, span, false, .75).ms, 3250);
});

test('a held note crossing a barline is engraved as a tie without another practice attack', () => {
  const p = lib();
  const score = p.makeScore({ ppq: 96, notes: [
    { start: 288, end: 480, pitch: 60 }, { start: 384, end: 480, pitch: 64 },
    { start: 288, end: 384, pitch: 48 },
  ] });
  assert.deepEqual(json(score.bars.flatMap(b => b.notated.filter(n => n.pitch === 60)
    .map(n => [b.index, n.tick, n.end, n.attack, n.tieFrom, n.tieOut]))),
  [[0, 24, 32, true, null, true], [1, 32, 40, false, 'bar', false]]);
  assert.equal(score.bars[1].notated.some(n => n.pitch === 48), false);
  assert.deepEqual(json(p.stepsFor(score, 'both').map(n => n.pitches)), [[48, 60], [64]]);
});

test('a legato attack remains queued even if the overlap ends before the cue', () => {
  const p = lib();
  const s = new p.Practice([{ pitches: [60] }, { pitches: [62] }]);
  assert.equal(s.message([0x90, 60, 90], 'A'), 'advance');
  assert.equal(s.message([0x90, 62, 90], 'A', false), 'early');
  assert.equal(s.position, 1);
  s.message([0x80, 60, 0], 'A');
  s.message([0x80, 62, 0], 'A');
  assert.equal(s.confirmBuffered(), 'done');
});

test('a sustained earlier voice still makes a new strike legato after another voice has changed', () => {
  const p = lib();
  const s = new p.Practice([{ pitches: [48, 60] }, { pitches: [62] }, { pitches: [64] }]);
  s.message([0x90, 48, 90], 'A');
  s.message([0x90, 60, 90], 'A');
  s.message([0x80, 60, 0], 'A');
  s.message([0x90, 62, 90], 'A');
  s.message([0x80, 62, 0], 'A');
  assert.equal(s.hasLegatoOverlap(), true);
  s.message([0x90, 64, 90], 'A', false);
  s.message([0x80, 64, 0], 'A');
  assert.equal(s.confirmBuffered(), 'done');
});

test('accepts a key-on from every non-percussion channel, including zero MIDI velocity mapping', () => {
  for (let ch = 0; ch < 16; ch++) {
    if (ch === 9) continue;
    const s = new (lib().Practice)([{ pitches: [72] }]);
    assert.equal(s.message([0x90 + ch, 72, 1], 'midi:keyboard'), 'done');
  }
});

test('counts a chord whichever way its simultaneous notes arrive and keeps the previous chord fresh', () => {
  const s = new (lib().Practice)([{ pitches: [60, 64] }, { pitches: [64, 67] }, { pitches: [64, 67] }]);
  s.message([0x90, 60, 80], 'midi:x');
  s.message([0x90, 64, 40], 'midi:x');
  assert.equal(s.position, 1);
  assert.equal(s.message([0x90, 67, 86], 'midi:x'), 'advance');
  assert.equal(s.message([0x90, 64, 30], 'midi:x'), 'waiting');
  s.message([0x80, 64, 0], 'midi:x');
  s.message([0x90, 64, 78], 'midi:x');
  assert.equal(s.message([0x80, 67, 0], 'midi:x'), 'waiting');
  assert.equal(s.message([0x90, 67, 60], 'midi:x'), 'done');
});

test('a diagnostic reports unsupported messages, wrong pitches and unexpected channels', () => {
  const p = lib();
  assert.deepEqual(json(p.midiDiagnostic([0xb0, 7, 100], 0, [72], ['right'])), {label: 'Keyboard-Verlautstärke', reason: 'kein Tastenanschlag'});
  assert.deepEqual(json(p.midiDiagnostic([0x90, 71, 60], 1, [72], ['right'])), {label: 'H4 · Kanal 2', reason: 'wartet auf C5 · Rechts'});
  assert.deepEqual(json(p.midiDiagnostic([0x91, 72, 50], 1, [72], ['right'])), {label: 'C5 · Kanal 2', reason: 'erkannt'});
});

test('ignores the same keyboard event arriving concurrently over several MIDI input ports', () => {
  const input = new (lib().MidiNotes)();
  const [attack] = input.route([0x90, 60, 72], 'midi:A', 100);
  assert.equal(input.route([0x90, 60, 72], 'midi:B', 101).length, 0);
  assert.equal(input.route([0x90, 60, 72], 'midi:C', 102).length, 0);
  assert.equal(input.route([0x80, 60, 0], 'midi:A', 550)[0].source, attack.source);
  assert.equal(input.heldPitches().length, 0);
  assert.equal(input.route([0x80, 60, 0], 'midi:B', 551).length, 0);
  assert.equal(input.route([0x80, 60, 0], 'midi:C', 552).length, 0);
  assert.equal(input.route([0x90, 62, 72], 'midi:B', 600).length, 1);
  assert.equal(input.route([0x90, 60, 72], 'midi:A', 601).length, 1);
  assert.equal(input.route([0x90, 60, 72], 'midi:B', 700).length, 1);
});

test('a mirrored release in reverse port order frees the pitch for a repeated note', () => {
  const p = lib();
  const s = new p.Practice([{ pitches: [60] }, { pitches: [60] }]);
  const input = new p.MidiNotes();
  const send = (data, source, at) => input.route(data, source, at).forEach(event => s.message(event.data, event.source));
  send([0x90, 60, 72], 'midi:A', 100);
  send([0x91, 60, 72], 'midi:B', 101);
  assert.equal(s.position, 1);
  send([0x91, 60, 0], 'midi:B', 130);
  send([0x80, 60, 0], 'midi:A', 131);
  assert.equal(s.hasLegatoOverlap(), false);
  send([0x91, 60, 72], 'midi:B', 150);
  send([0x90, 60, 72], 'midi:A', 151);
  assert.equal(s.position, 2);
});

test('one port preserves distinct channels and a rapid same-channel re-strike', () => {
  const input = new (lib().MidiNotes)();
  const [first] = input.route([0x90, 60, 72], 'midi:A', 100);
  const [other] = input.route([0x91, 60, 72], 'midi:A', 101);
  assert.notEqual(other.source, first.source);
  assert.equal(input.route([0x80, 60, 0], 'midi:A', 110)[0].source, first.source);
  assert.deepEqual([...input.heldPitches()], [60]);
  const [repeat] = input.route([0x90, 60, 72], 'midi:A', 120);
  assert.notEqual(repeat.source, other.source);
  assert.equal(input.route([0xb1, 123, 0], 'midi:A', 130)[0].source, other.source);
  assert.deepEqual([...input.heldPitches()], [60]);
  assert.equal(input.route([0x90, 60, 0], 'midi:A', 140)[0].source, repeat.source);
  assert.deepEqual([...input.heldPitches()], []);
});

test('a late mirror release cannot clear a newer strike from another port', () => {
  const input = new (lib().MidiNotes)();
  const [first] = input.route([0x90, 60, 72], 'midi:A', 100);
  input.route([0x90, 60, 72], 'midi:B', 101);
  assert.equal(input.route([0x80, 60, 0], 'midi:B', 120)[0].source, first.source);
  const [repeat] = input.route([0x90, 60, 72], 'midi:B', 140);
  assert.notEqual(repeat.source, first.source);
  assert.equal(input.route([0x80, 60, 0], 'midi:A', 141).length, 0);
  assert.equal(input.route([0x90, 60, 72], 'midi:A', 142).length, 0);
  assert.deepEqual([...input.heldPitches()], [60]);
  assert.equal(input.route([0x80, 60, 0], 'midi:A', 150)[0].source, repeat.source);
  assert.equal(input.route([0x80, 60, 0], 'midi:B', 151).length, 0);
});

for (const [first, mirror] of [['midi:A', 'midi:B'], ['midi:B', 'midi:A']]) {
  test(`another attack on ${mirror} recovers from its missing mirror release`, () => {
    const input = new (lib().MidiNotes)();
    const on = (source, at) => input.route([0x90, 60, 72], source, at);
    const off = (source, at) => input.route([0x80, 60, 0], source, at);
    const [old] = on(first, 100);
    assert.equal(on(mirror, 101).length, 0);
    assert.equal(off(first, 150)[0]?.source, old.source);
    const [repeat] = on(first, 170);
    assert.notEqual(repeat.source, old.source);
    assert.equal(on(mirror, 171).length, 0);
    assert.equal(off(mirror, 190)[0]?.source, repeat.source, 'the other port can supply the next release');
    assert.equal(input.heldPitches().length, 0);

    const [only] = on(first, 200);
    assert.notEqual(only.source, repeat.source, 'a strike only delivered on the stale port still counts');
    assert.equal(off(first, 250)[0]?.source, only.source);
  });
}

for (const control of [120, 123]) test(`CC${control} resets only its own mirror`, () => {
  const p = lib();
  const input = new p.MidiNotes();
  const practice = new p.Practice([{ pitches: [60] }, { pitches: [60, 67] }, { pitches: [60, 74] }]);
  const send = (data, source, at) => input.route(data, source, at).forEach(event => practice.message(event.data, event.source));
  send([0x90, 60, 72], 'midi:A', 100);
  send([0x90, 60, 72], 'midi:B', 101);
  send([0xb0, control, 0], 'midi:A', 140);
  assert.deepEqual([...input.heldPitches()], [60]);
  send([0x90, 67, 72], 'midi:B', 160);
  assert.equal(practice.position, 2, 'the key is still held through the healthy mirror');
  send([0x80, 60, 0], 'midi:B', 180);
  send([0x90, 74, 72], 'midi:B', 200);
  assert.equal(practice.position, 2, 'the healthy mirror’s later release really frees the key');
});
