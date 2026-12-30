// Version the rules AND the score-note ordering used by the stored digit string.
export const FINGERING_VERSION = 1;
export const MAX_FINGER_NOTES = 25000;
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

function solve(phrase, direction, result) {
  if (phrase.length < 2) return;
  const use = (note, finger) => black(note.pitch) && (finger === 1 || finger === 5) ? 1.4 : 0;
  let costs = fingers.map(f => use(phrase[0], f) + (f === 1 || f === 5 ? 0 : .18));
  const parents = new Uint8Array(phrase.length * 5);
  for (let i = 1; i < phrase.length; i++) {
    const prior = costs;
    costs = fingers.map((to, j) => {
      let best = Infinity;
      for (let k = 0; k < 5; k++) {
        const cost = prior[k] + transition(phrase[i - 1], phrase[i], fingers[k], to, direction);
        if (cost < best) { best = cost; parents[i * 5 + j] = k; }
      }
      return best + use(phrase[i], to);
    });
  }
  let state = costs.indexOf(Math.min(...costs));
  const path = new Uint8Array(phrase.length);
  for (let i = phrase.length - 1; i >= 0; i--) {
    path[i] = fingers[state];
    state = parents[i * 5 + state];
  }
  // Don't endorse uncomfortable transitions just to cover every attack.
  for (let i = 0; i < phrase.length; i++) {
    const before = !i || transition(phrase[i - 1], phrase[i], path[i - 1], path[i], direction) < 7;
    const after = i + 1 === phrase.length || transition(phrase[i], phrase[i + 1], path[i], path[i + 1], direction) < 7;
    if (before && after) result[phrase[i].index] = path[i];
  }
}

export function suggestFingers(score) {
  if (!score.explicitFingeringHands || score.timed.length > MAX_FINGER_NOTES) return null;
  const result = Array(score.timed.length).fill(0);
  for (const hand of ['right', 'left']) {
    const notes = score.timed.filter(note => note.hand === hand);
    let phrase = [], heldUntil = -Infinity;
    const flush = () => { solve(phrase, hand === 'right' ? 1 : -1, result); phrase = []; };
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
  return result.some(Boolean) ? result.join('') : null;
}
