const Fingerer = (() => {
  // Version the rules AND the score-note ordering used by the stored digit string.
  const FINGERING_VERSION = 1;
  const MAX_FINGER_NOTES = 25000;
  const fingers = [1, 2, 3, 4, 5];
  const keyPosition = [0, .5, 1, 1.5, 2, 3, 3.5, 4, 4.5, 5, 5.5, 6];
  const position = pitch => Math.floor(pitch / 12) * 7 + keyPosition[pitch % 12];
  const black = pitch => !Number.isInteger(position(pitch));

  // A five-state shortest path over a single-note phrase. Mirror motion for LH.
  function transition(a, b, from, to, direction) {
    const step = (position(b.pitch) - position(a.pitch)) * direction;
    if (!step) return from === to ? 0 : 4;
    if (from === to) return 7 + (a.end >= b.start ? 2 : 0);
    const move = to - from;
    if (Math.sign(step) !== Math.sign(move)) {
      const thumbCrossing = step > 0 ? to === 1 : from === 1;
      if (!thumbCrossing) return 13;
      const other = step > 0 ? from : to;
      const thumbPitch = step > 0 ? b.pitch : a.pitch;
      return 2.5 + (other === 3 ? 0 : other === 4 ? .35 : 2) + 2 * Math.max(0, Math.abs(step) - 1) + (black(thumbPitch) ? 2 : 0);
    }
    return .72 * (Math.abs(step) - Math.abs(move)) ** 2;
  }

  function solve(phrase, direction, result, custom) {
    if (phrase.length < 2) return;
    const use = (note, finger) => black(note.pitch) && (finger === 1 || finger === 5) ? 1.4 : 0;
    const run = (from, to, startFinger = null) => {
      const length = to - from + 1;
      if (length < 2) return;
      let costs = fingers.map(f => startFinger && f !== startFinger ? Infinity
        : use(phrase[from], f) + (f === 1 || f === 5 ? 0 : .18));
      const parents = new Uint8Array(length * 5);
      for (let i = 1; i < length; i++) {
        const prior = costs;
        costs = fingers.map((toFinger, j) => {
          let best = Infinity;
          for (let k = 0; k < 5; k++) {
            const cost = prior[k] + transition(phrase[from + i - 1], phrase[from + i], fingers[k], toFinger, direction);
            if (cost < best) { best = cost; parents[i * 5 + j] = k; }
          }
          return best + use(phrase[from + i], toFinger);
        });
      }
      let state = costs.indexOf(Math.min(...costs));
      const path = new Uint8Array(length);
      for (let i = length - 1; i >= 0; i--) {
        path[i] = fingers[state];
        state = parents[i * 5 + state];
      }
      // Don't endorse uncomfortable transitions just to cover every attack.
      for (let i = 0; i < length; i++) {
        const before = !i || transition(phrase[from + i - 1], phrase[from + i], path[i - 1], path[i], direction) < 7;
        const after = i + 1 === length || transition(phrase[from + i], phrase[from + i + 1], path[i], path[i + 1], direction) < 7;
        if (before && after) result[phrase[from + i].index] = path[i];
      }
    };

    run(0, phrase.length - 1);
    const anchored = phrase.map((note, i) => custom.has(note.index) ? i : -1).filter(i => i >= 0);
    for (const from of anchored) {
      const to = phrase.length - 1;
      for (let j = from; j <= to; j++) result[phrase[j].index] = 0;
      run(from, to, custom.get(phrase[from].index));
    }
  }

  function suggestFingers(score, overrides = {}) {
    if (!score.explicitFingeringHands || score.timed.length > MAX_FINGER_NOTES) return null;
    const custom = new Map();
    for (const [key, finger] of Object.entries(overrides)) {
      const index = Number(key);
      if (Number.isInteger(index) && index >= 0 && index < score.timed.length
        && Number.isInteger(finger) && finger >= 1 && finger <= 5) custom.set(index, finger);
    }
    const result = Array(score.timed.length).fill(0);
    for (const hand of ['right', 'left']) {
      const notes = score.timed.filter(note => note.hand === hand);
      let phrase = [], heldUntil = -Infinity;
      const flush = () => { solve(phrase, hand === 'right' ? 1 : -1, result, custom); phrase = []; };
      for (let i = 0; i < notes.length;) {
        const first = notes[i];
        let j = i + 1, end = first.end;
        while (j < notes.length && ((notes[j].bar === first.bar && notes[j].tick === first.tick) || notes[j].start - first.start < 30)) {
          end = Math.max(end, notes[j++].end);
        }
        const prior = phrase.at(-1);
        if (j > i + 1 || first.start + 65 < heldUntil) flush();
        else {
          if (prior && (first.start - prior.end > 650 || Math.abs(first.pitch - prior.pitch) > 7)) flush();
          phrase.push(first);
        }
        heldUntil = Math.max(heldUntil, end);
        i = j;
      }
      flush();
    }
    for (const [index, finger] of custom) result[index] = finger;
    return result.some(Boolean) ? result.join('') : null;
  }

  return { suggestFingers, FINGERING_VERSION, MAX_FINGER_NOTES };
})();

if (typeof module !== 'undefined') module.exports = Fingerer;
