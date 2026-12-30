const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = path.join(__dirname, '..', 'src', 'audio.js');
function load(globals = {}) {
  const scope = vm.createContext(globals);
  if (fs.existsSync(source)) vm.runInContext(fs.readFileSync(source, 'utf8'), scope);
  assert.equal(typeof scope.ReferenceAudio, 'function', 'ReferenceAudio must be installed as a browser global');
  return scope.ReferenceAudio;
}

test('prepare resumes and reuses the context across user gestures', async () => {
  const instances = [];
  class AudioContext {
    constructor() { instances.push(this); this.state = 'suspended'; this.resumes = 0; }
    async resume() { this.resumes++; this.state = 'running'; }
  }
  const audio = new (load({ AudioContext }))();
  assert.equal(instances.length, 0, 'construction alone must not open audio');
  await audio.prepare();
  await audio.prepare();
  assert.equal(instances.length, 1);
  assert.equal(instances[0].resumes, 1);
  instances[0].state = 'interrupted';
  await audio.prepare();
  assert.equal(instances[0].resumes, 2);
});

test('prepare rejects unavailable Web Audio or a context that cannot resume', async () => {
  await assert.rejects(new (load())().prepare(), /Audio/);
  class AudioContext {
    state = 'suspended';
    async resume() {}
  }
  await assert.rejects(new (load({ AudioContext }))().prepare(), /Audio/);
});

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`);
const note = (pitch, start, end, extra = {}) => ({ pitch, start, end, velocity: 80, hand: 'right', ...extra });
const frequency = pitch => 440 * 2 ** ((pitch - 69) / 12);

async function fixture() {
  const voices = [], timers = new Map();
  let context, timerId = 0;
  const param = () => ({ events: [], setValueAtTime(value, at) { this.events.push(['set', value, at]); },
    linearRampToValueAtTime(value, at) { this.events.push(['linear', value, at]); },
    exponentialRampToValueAtTime(value, at) { this.events.push(['exponential', value, at]); } });
  const node = () => ({ connect(target) { this.target = target; }, disconnect() { this.target = null; } });
  class AudioContext {
    state = 'running';
    currentTime = 10;
    destination = {};
    constructor() { context = this; }
    createPeriodicWave(real, imag) { return { imag }; }
    createGain() { return { ...node(), gain: param() }; }
    createWaveShaper() { return node(); }
    createOscillator() {
      const voice = { ...node(), frequency: param(), setPeriodicWave(wave) { this.wave = wave; },
        start(at) { this.on = at; }, stop(at) { this.off = at; } };
      voices.push(voice);
      return voice;
    }
  }
  const audio = new (load({ AudioContext,
    setInterval(fn) { timers.set(++timerId, fn); return timerId; },
    clearInterval(id) { timers.delete(id); } }))();
  await audio.prepare();
  return { audio, voices, timers, context,
    tick(time) {
      context.currentTime = time;
      for (const voice of voices) if (voice.off <= time && !voice.ended) { voice.ended = true; voice.onended?.(); }
      for (const fn of [...timers.values()]) fn();
    } };
}

test('advances with the audio clock and queues only nearby exact MIDI onsets', async () => {
  const { audio, voices, timers, context, tick } = await fixture();
  audio.start({ notes: [note(60, 0, 130), note(64, 500, 530)], span: { start: 0, end: 1000 },
    position: 0, rate: 1, loop: false, hand: 'both' });
  assert.equal(voices.length, 1);
  const anchor = voices[0].on;
  assert.ok(anchor > context.currentTime);
  assert.equal(audio.elapsed(), 0);
  tick(anchor + 0.39);
  assert.equal(voices.length, 1);
  near(audio.elapsed(), 390);
  tick(anchor + 0.45);
  assert.equal(voices.length, 2);
  near(voices[1].on, anchor + 0.5);
  tick(anchor + 1);
  near(audio.elapsed(), 1000);
  assert.equal(timers.size, 0);
});

test('clips a hand-filtered seek and each repeat to the exact tempo-scaled loop boundaries', async () => {
  const { audio, voices, tick } = await fixture();
  audio.start({ notes: [note(59, 80, 135), note(48, 120, 280, { hand: 'left' }),
    note(60, 180, 195, { soundEnd: 280 }), note(65, 255, 315), note(67, 300, 370)],
  span: { start: 100, end: 300 }, position: 220, rate: .5, loop: true, hand: 'right' });
  assert.equal(voices.length, 1);
  const anchor = voices[0].on;
  near(voices[0].frequency.events[0][1], frequency(60));
  // A note already sustained by the pedal still damps at its MIDI sound end.
  near(voices[0].target.gain.events.at(-2)[2], anchor + .12);
  tick(anchor + .04);
  assert.equal(voices.length, 2);
  near(voices[1].on, anchor + .07);
  near(voices[1].off, anchor + .16);
  tick(anchor + .11);
  assert.equal(voices.length, 3);
  near(voices[2].frequency.events[0][1], frequency(59));
  near(voices[2].on, anchor + .16);
  tick(anchor + .5);
  // A late scheduler may resume a live note; it must not fire an expired one.
  assert.equal(voices.length, 6);
  near(voices[3].on, anchor + .5);
  near(voices[4].on, anchor + .5);
  near(voices[5].on, anchor + .56);
  near(audio.elapsed(), 500);
});

test('a higher MIDI velocity yields a louder, brighter attack', async () => {
  const { audio, voices } = await fixture();
  audio.start({ notes: [note(60, 0, 100, { velocity: 39 }), note(60, 0, 100, { velocity: 120 })],
    span: { start: 0, end: 1000 } });
  const peaks = voices.map(voice => voice.target.gain.events[1][1]);
  assert.ok(peaks[0] > 0);
  assert.ok(peaks[1] > peaks[0] * 2);
  assert.ok(voices[1].wave.imag[3] > voices[0].wave.imag[3]);
});

test('bounds simultaneous and queued voices even with a very dense chord', async () => {
  const { audio, voices, tick } = await fixture();
  const chord = Array.from({ length: 200 }, (_, i) => note(21 + i % 88, 0, 30));
  audio.start({ notes: [...chord, note(60, 250, 300)], span: { start: 0, end: 500 } });
  const count = voices.length;
  assert.ok(count >= 16 && count <= 64, `${count} voices created at once`);
  tick(voices[0].on + .19);
  assert.equal(voices.length, count + 1, 'ended voices leave room for the next note');
});

test('admits a queued onset after scheduled releases without admitting a real overlap', async () => {
  const { audio, voices, tick } = await fixture();
  const chord = Array.from({ length: 48 }, (_, i) => note(21 + i, 0, 30));
  audio.start({ notes: [...chord, note(70, 90, 150), note(71, 120, 150)], span: { start: 0, end: 500 } });
  assert.equal(voices.length, 48);
  const anchor = voices[0].on;
  tick(anchor + .03);
  assert.equal(voices.length, 49, 'only the non-overlapping onset fits');
  near(voices[48].on, anchor + .12);
  near(voices[48].frequency.events[0][1], frequency(71));
  assert.ok(voices.slice(0, 48).every(voice => !voice.ended && voice.off <= voices[48].on));
});

test('a fast repeating chord bounds pending nodes without discarding the next available onset', async () => {
  const { audio, voices, context, tick } = await fixture();
  const chord = Array.from({ length: 48 }, (_, i) => note(21 + i, 0, 2));
  audio.start({ notes: chord, span: { start: 0, end: 2 }, loop: true });
  const anchor = voices[0].on;
  assert.equal(voices.length, 96, 'two non-overlapping chords fit in the bounded queue');
  for (let i = 0; i < 10; i++) tick(context.currentTime);
  assert.equal(voices.length, 96, 'do not keep adding nodes while the audio clock is stalled');
  tick(anchor + .0021);
  assert.equal(voices.length, 144, 'ended graph nodes free room to schedule the next chord');
  near(voices[96].on, anchor + .004);
});

test('stop cancels queued attacks immediately and gently releases active voices', async () => {
  const { audio, voices, timers, tick, context } = await fixture();
  audio.start({ notes: [note(60, 0, 220), note(64, 45, 70)], span: { start: 0, end: 240 }, loop: true });
  tick(voices[0].on + .01);
  assert.equal(voices.length, 2);
  const oldPump = [...timers.values()][0];
  audio.stop();
  assert.equal(timers.size, 0);
  assert.equal(audio.elapsed(), 0);
  assert.ok(voices[0].off > context.currentTime && voices[0].off < context.currentTime + 0.02);
  near(voices[1].off, context.currentTime);
  assert.ok(voices[1].off < voices[1].on);
  audio.start({ notes: [note(67, 0, 100)], span: { start: 0, end: 500 } });
  tick(context.currentTime + 1);
  oldPump();
  assert.equal(voices.length, 3);
  assert.ok(voices.every(voice => voice.ended && voice.target === null));
});

test('embeds the audio browser global inline ahead of the practice script', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'dist', 'index.html'), 'utf8');
  const match = html.match(/<script id="piano-reference-audio">([\s\S]*?)<\/script>\s*<script>/);
  assert.ok(match, 'missing inline reference audio script');
  const scope = vm.createContext({});
  vm.runInContext(match[1], scope);
  assert.equal(typeof scope.ReferenceAudio, 'function');
  assert.doesNotMatch(html, /\/\* AUDIO \*\//);
});
