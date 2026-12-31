const Fingerer = (() => {
  // Version the rules AND the score-note ordering used by the stored digit string.
  const FINGERING_VERSION = 3;
  const MAX_FINGER_NOTES = 25000;
  const fingers = [1, 2, 3, 4, 5];
  const keyPosition = [0, .5, 1, 1.5, 2, 3, 3.5, 4, 4.5, 5, 5.5, 6];
  const position = pitch => Math.floor(pitch / 12) * 7 + keyPosition[pitch % 12];
  const black = pitch => !Number.isInteger(position(pitch));
  const use = (note, finger) => black(note.pitch) && (finger === 1 || finger === 5) ? 1.4 : 0;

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

  function solveMelody(phrase, direction, result, custom) {
    const run = (from, to, startFinger = null) => {
      const length = to - from + 1;
      if (length === 1) {
        // After a break or a leap, a neutral middle finger needs no assumed hand position.
        result[phrase[from].index] = startFinger ?? 3;
        return;
      }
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
      for (let i = 0; i < length; i++) result[phrase[from + i].index] = path[i];
    };

    run(0, phrase.length - 1);
    const anchored = phrase.map((note, i) => custom.has(note.index) ? i : -1).filter(i => i >= 0);
    for (const from of anchored) {
      const to = phrase.length - 1;
      run(from, to, custom.get(phrase[from].index));
    }
  }

  // Each finger subset gives one pitch-ordered grip (at most ten per size).
  const grips = Array.from({ length: 1 << fingers.length }, (_, mask) => fingers.filter(f => mask & (1 << (f - 1))))
    .reduce((bySize, grip) => { bySize[grip.length].push(grip); return bySize; }, [[], [], [], [], [], []]);

  // Conservative white-key-width caps, not measurements of individual hands.
  // Row i lists the maximum spans from finger i+1 to each greater finger.
  const maxSpan = [[4, 5.5, 6.5, 7], [2.5, 4, 5], [2.5, 3.75], [2.5]];

  function gripCost(keys, grip) {
    let cost = 0;
    for (let i = 0; i < grip.length; i++) {
      cost += use(keys[i], grip[i]);
      for (let j = 0; j < i; j++) {
        const span = keys[i].place - keys[j].place;
        const excess = span - maxSpan[grip[j] - 1][grip[i] - grip[j] - 1];
        if (excess > 0) {
          // Prefer the comfortable range; allow a small fallback without ever
          // reusing a finger, crossing simultaneous notes or dropping held keys.
          const extra = grip[j] === 1 && grip[i] === 5 ? 1 : .5;
          if (excess > extra) return Infinity;
          cost += 20 + 10 * excess;
        }
      }
      if (i) cost += (keys[i].place - keys[i - 1].place - (grip[i] - grip[i - 1])) ** 2;
    }
    return cost;
  }

  function gripMovement(from, to, links) {
    let cost = .55 * (from.center - to.center) ** 2;
    for (const [a, b, held] of links) {
      if (from.grip[a] === to.grip[b]) continue;
      if (held) return Infinity;
      cost += 1.6; // Prefer the same finger on a released and reattacked key.
    }
    return cost;
  }

  // Grip-state shortest path (Al Kasimi, Nichols & Raphael, 2007, §2). The
  // vertical and movement weights here are protective heuristics, not fitted.
  function solveGrips(phrase, result, custom) {
    for (let i = 0; i < phrase.length; i++) {
      const frame = phrase[i];
      const { keys } = frame;
      const prior = phrase[i - 1]?.keys ?? [];
      frame.links = [];
      frame.states = [];
      if (keys.length > fingers.length) continue;
      keys.forEach((key, k) => {
        const prev = prior.findIndex(other => other.pitch === key.pitch);
        if (prev >= 0) frame.links.push([prev, k, prior[prev] === key]);
      });
      for (const grip of grips[keys.length]) {
        const cost = gripCost(keys, grip);
        if (!Number.isFinite(cost)) continue;
        const center = keys.reduce((sum, key, k) => sum + key.place - grip[k], 0) / keys.length;
        frame.states.push({ grip, center, cost });
      }
    }
    // Unanchored cost-to-go lets each edit re-anchor its full suffix without
    // rerunning the DP per edit or letting later edits rewrite earlier attacks.
    for (let i = phrase.length - 2; i >= 0; i--) {
      const next = phrase[i + 1];
      for (const state of phrase[i].states) {
        let best = Infinity;
        for (const following of next.states) best = Math.min(best, following.cost + gripMovement(state, following, next.links));
        // An impossible grip blanks its connected set of held attacks, not
        // every preceding or following grip in the phrase.
        if (next.held || Number.isFinite(best)) state.cost += best;
      }
    }
    let prior;
    const heldAnchors = new WeakMap();
    for (const frame of phrase) {
      const { keys, attacks } = frame;
      const activeAnchors = new Map();
      for (const note of attacks) if (custom.has(note.index)) {
        const k = keys.findIndex(key => key.pitch === note.pitch), finger = custom.get(note.index);
        // Duplicated MIDI pitches with conflicting choices do not establish
        // a known finger, either at this attack or for its continuation.
        activeAnchors.set(k, !activeAnchors.has(k) || activeAnchors.get(k) === finger ? finger : undefined);
      }
      const recovery = frame.held && !prior ? frame.links.filter(([, , held]) => held)
        .map(([, k]) => [k, heldAnchors.get(keys[k])]) : [];
      for (const [k, finger] of activeAnchors) heldAnchors.set(keys[k], finger);
      if (recovery.some(([, finger]) => finger === undefined)) continue;
      const anchors = [...activeAnchors, ...recovery];
      let chosen, best = Infinity;
      for (const state of frame.states) {
        if (anchors.some(([k, finger]) => state.grip[k] !== finger)) continue;
        const cost = state.cost + (prior ? gripMovement(prior, state, frame.links) : 0);
        if (cost < best) { chosen = state; best = cost; }
      }
      // Incompatible explicit digits are returned separately. A later grip
      // can start again when remaining held keys have explicit assignments.
      prior = chosen;
      if (chosen) for (const note of attacks) result[note.index] = chosen.grip[keys.findIndex(key => key.pitch === note.pitch)];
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
      const direction = hand === 'right' ? 1 : -1;
      const active = new Map();
      let phrase = [], poly = false;
      const flush = () => {
        if (poly) solveGrips(phrase, result, custom);
        else solveMelody(phrase.map(frame => frame.attacks[0]), direction, result, custom);
        phrase = [];
        poly = false;
      };
      for (let i = 0; i < notes.length;) {
        const first = notes[i];
        let j = i + 1;
        while (j < notes.length && ((notes[j].bar === first.bar && notes[j].tick === first.tick) || notes[j].start - first.start < 30)) j++;
        // Keep clear overlaps, not short legato timing differences or sustain
        // pedal tails (note.end is the physical MIDI release, not soundEnd).
        for (const [pitch, key] of active) if (key.end <= first.start + 65) active.delete(pitch);
        const held = active.size > 0;
        const attacks = notes.slice(i, j);
        for (const note of attacks) {
          const key = active.get(note.pitch);
          if (key) key.end = Math.max(key.end, note.end);
          else active.set(note.pitch, { pitch: note.pitch, place: direction * position(note.pitch), end: note.end });
        }
        const keys = [...active.values()].sort((a, b) => direction * (a.pitch - b.pitch));
        const prior = phrase.at(-1);
        if (prior && !held && (first.start - prior.end > 650 ||
          (prior.keys.length === 1 && keys.length === 1 && Math.abs(first.pitch - prior.keys[0].pitch) > 7))) flush();
        poly ||= held || attacks.length > 1;
        phrase.push({ keys, attacks, held, end: Math.max(...keys.map(key => key.end)) });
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
