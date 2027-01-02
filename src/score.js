const Engraver = (() => {
  const Y_STEP = 5, GAP = 10;
  const staffs = ['right', 'left'];
  const base = { right: 37, left: 25 }; // E4 and G2 in diatonic steps (MIDI C-1 = 0).
  const naturalPitch = [0, 2, 4, 5, 7, 9, 11];
  const sharpOrder = [3, 0, 4, 1, 5, 2, 6], flatOrder = [6, 2, 5, 1, 4, 0, 3];
  const keyPositions = {
    sharp: { right: [8, 5, 9, 6, 3, 7, 4], left: [6, 3, 7, 4, 1, 5, 2] },
    flat: { right: [4, 7, 3, 6, 2, 5, 1], left: [2, 5, 1, 4, 0, 3, -1] },
  };
  const signName = alteration => alteration < 0 ? 'flat' : alteration > 0 ? 'sharp' : 'natural';
  const letterAt = step => (step % 7 + 7) % 7;
  const keyAlterations = Array.from({ length: 15 }, (_, i) => {
    const fifths = i - 7;
    const signs = (fifths < 0 ? flatOrder : sharpOrder).slice(0, Math.abs(fifths));
    return naturalPitch.map((_, letter) => signs.includes(letter) ? Math.sign(fifths) : 0);
  });
  const spellings = keyAlterations.map((key, idx) => Array.from({ length: 128 }, (_, pitch) => {
    const octave = Math.floor(pitch / 12);
    const candidates = [];
    for (let oct = octave - 1; oct <= octave + 1; oct++) for (let letter = 0; letter < 7; letter++) {
      const alteration = pitch - (oct * 12 + naturalPitch[letter]);
      if (Math.abs(alteration) > 1) continue;
      const cost = alteration === key[letter] ? 0 : alteration === 0 ? 1 : Math.sign(alteration) === (idx < 7 ? -1 : 1) ? 2 : 3;
      candidates.push({ step: oct * 7 + letter, alteration, cost });
    }
    return candidates.sort((a, b) => a.cost - b.cost)[0];
  }));
  const posOf = (note, hand) => note.spelling.step - base[hand];
  const line = (x1, y1, x2, y2, cls = 'engrave-line') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${cls}"/>`;
  function glyph(name, x, y, centered = false, attrs = '', cls = '') {
    const [left, right, path] = GLYPHS[name];
    return `<path class="glyph${cls ? ` ${cls}` : ''}" d="${path}" transform="translate(${centered ? x - (left + right) / 2 : x} ${y})"${attrs}/>`;
  }
  const glyphWidth = name => GLYPHS[name][1] - GLYPHS[name][0];
  const rhythm = [32, 24, 16, 12, 8, 6, 4, 3, 2, 1];
  const dotted = new Map([[24, 16], [12, 8], [6, 4], [3, 2]]);
  const flagCount = value => Math.max(0, 3 - Math.log2(dotted.get(value) ?? value));
  const beatSize = bar => 32 / bar.den * (bar.den >= 8 && bar.num >= 6 && bar.num % 3 === 0 ? 3 : 1);
  const prepared = new WeakMap();
  const MUSIC_START = 63, PAD = 12, COLUMN_GAP = 25, SIGN_GAP = 4;
  function rest(value, x, y) {
    const baseVal = dotted.get(value) ?? value;
    return glyph(`rest${baseVal}`, x, y - (baseVal === 32 ? 30 : 20), true, ` data-rest="${value}"`)
      + (dotted.has(value) ? `<circle cx="${x + 10}" cy="${y - 25}" r="1.7" fill="currentColor"/>` : '');
  }
  function chord(group, hand, x, bottom, beam, hit) {
    const { unique, len: value, offset } = group;
    x += offset;
    const positions = unique.map(n => posOf(n, hand));
    const ys = positions.map(p => bottom - p * Y_STEP);
    const up = beam?.up ?? group.up;
    const baseVal = dotted.get(value) ?? value;
    const head = baseVal >= 32 ? 'whole' : baseVal >= 16 ? 'half' : 'black';
    const headWidth = glyphWidth(head);
    const notesX = [];
    const ledger = new Map();
    let body = '', hits = '';
    for (let i = 0; i < unique.length; i++) {
      const p = unique[i].pitch, pos = positions[i], y = ys[i];
      const shift = i && pos - positions[i - 1] <= 1 && notesX[i - 1] === x ? (up ? 1 : -1) * (headWidth - 1) : 0;
      const nx = x + shift;
      notesX.push(nx);
      body += glyph(head, nx, y, true);
      if (hit) hits += hit(p, nx, y, headWidth);
      if (dotted.has(value)) body += `<circle cx="${nx + headWidth / 2 + 5}" cy="${y - (pos % 2 === 0 ? 5 : 0)}" r="1.8" fill="currentColor"/>`;

      const addLedger = n => {
        const limits = ledger.get(n) ?? [nx, nx];
        ledger.set(n, [Math.min(limits[0], nx), Math.max(limits[1], nx)]);
      };
      for (let n = -2; n >= pos; n -= 2) addLedger(n);
      for (let n = 10; n <= pos; n += 2) addLedger(n);
    }
    let result = [...ledger].map(([n, [from, to]]) => line(from - headWidth / 2 - 3, bottom - n * 5, to + headWidth / 2 + 3, bottom - n * 5)).join('');
    if (baseVal < 32) {
      const stemX = x + (up ? 1 : -1) * (headWidth / 2 - .65);
      const from = up ? ys[0] : ys.at(-1);
      const to = beam ? beam.yAt(stemX) : up ? Math.min(ys.at(-1) - 30, bottom - 20) : Math.max(ys[0] + 30, bottom - 20);
      result += line(stemX, from, stemX, to);
      if (!beam && baseVal <= 4) result += glyph(`flag${up ? 'Up' : 'Down'}${flagCount(value)}`, stemX, to, false, '', 'note-flag');
    }
    return result + body + hits;
  }

  function slots(bar) {
    const values = new Map();
    function column(tick) {
      if (!values.has(tick)) values.set(tick, { notes: [], rests: [] });
      return values.get(tick);
    }
    for (const ev of bar.events) column(ev.tick).ev = ev;
    for (const note of bar.notated) column(note.tick).notes.push(note);
    const sounding = [...values].sort(([a], [b]) => a - b);
    const wholeRests = [];
    for (const hand of ['right', 'left']) {
      const sounds = sounding.map(([tick, item]) => [tick, item.notes.filter(n => n.hand === hand)]).filter(([, ns]) => ns.length);
      if (!sounds.length) { wholeRests.push(hand); continue; }
      let at = bar.start;
      function pause(until) {
        while (at < until) {
          const beat = beatSize(bar), phase = (at - bar.start) % beat;
          const available = phase ? Math.min(until - at, beat - phase) : until - at;
          const len = rhythm.find(n => n <= available);
          column(at).rests.push({ hand, len });
          at += len;
        }
      }
      for (const [tick, ns] of sounds) {
        pause(tick);
        at = Math.max(at, ...ns.map(n => n.end));
      }
      pause(bar.end);
    }
    return { wholeRests, values, column };
  }
  function keyMarks(previous, next) {
    const symbols = [];
    const add = (fifths, first, cancelled) => {
      const type = signName(fifths);
      for (let i = first; i < Math.abs(fifths); i++) symbols.push({ type, i, name: cancelled ? 'natural' : type, cancelled });
    };
    if (previous && previous !== next && (Math.sign(previous) !== Math.sign(next) || Math.abs(previous) > Math.abs(next))) {
      add(previous, Math.sign(previous) === Math.sign(next) ? Math.abs(next) : 0, true);
    }
    if (next) add(next, 0, false);
    return { symbols, width: symbols.reduce((w, { name }) => w + glyphWidth(name) + SIGN_GAP, 0) };
  }
  function drawKey(marks, x, bottom, hand) {
    return marks.symbols.map(({ type, i, name, cancelled }) => {
      const y = bottom - keyPositions[type][hand][i] * Y_STEP;
      const svg = glyph(name, x - GLYPHS[name][0], y, false,
        cancelled ? ' data-accidental="natural" data-key-cancellation' : ` data-key-sign="${name}"`, 'note-accidental');
      x += glyphWidth(name) + SIGN_GAP;
      return svg;
    }).join('');
  }

  function noteGroups(notes, hand, tick) {
    const groups = new Map();
    for (const n of notes) if (n.hand === hand) {
      const len = n.end - tick;
      if (!groups.has(len)) groups.set(len, []);
      groups.get(len).push(n);
    }
    return [...groups].sort(([a], [b]) => b - a).map(([len, ns], i) => {
      const unique = [...new Map(ns.map(n => [n.pitch, n])).values()]
        .sort((a, b) => a.spelling.step - b.spelling.step || a.pitch - b.pitch);
      const low = posOf(unique[0], hand), high = posOf(unique.at(-1), hand);
      const up = groups.size > 1 ? i % 2 !== 0 : (low + high) / 2 < 4;
      const head = len === 32 ? 'whole' : len >= 16 ? 'half' : 'black';
      const width = glyphWidth(head);
      const adjacent = unique.some((n, k) => k && posOf(n, hand) - posOf(unique[k - 1], hand) <= 1);
      return { tick, len, ns, unique, up, low, high, width, adjacent, offset: groups.size > 1 ? i * 7 : 0 };
    });
  }

  function accidentalLayout(notes, hand, fifths, memory, leftEdge) {
    const signs = [], lanes = [], seen = new Set();
    const attacks = notes.filter(n => n.attack && n.hand === hand)
      .sort((a, b) => b.spelling.step - a.spelling.step || a.pitch - b.pitch);
    for (const n of attacks) {
      const { step, alteration } = n.spelling;
      if (seen.has(n.pitch)) continue;
      seen.add(n.pitch);
      const previous = memory.get(step) ?? keyAlterations[fifths + 7][letterAt(step)];
      memory.set(step, alteration);
      if (previous === alteration) continue;
      const name = signName(alteration), y = -posOf(n, hand) * Y_STEP;
      const [, , , low, high] = GLYPHS[name];
      const top = y + low, bottom = y + high;
      let lane = lanes.findIndex(l => l.boxes.every(b => bottom + 2 <= b.top || top >= b.bottom + 2));
      if (lane < 0) { lane = lanes.length; lanes.push({ width: 0, boxes: [] }); }
      lanes[lane].boxes.push({ top, bottom });
      lanes[lane].width = Math.max(lanes[lane].width, glyphWidth(name));
      signs.push({ name, y, lane });
    }
    const ends = [];
    let left = leftEdge;
    for (const lane of lanes) { left -= SIGN_GAP; ends.push(left); left -= lane.width; }
    return { signs: signs.map(s => ({ ...s, x: ends[s.lane] - GLYPHS[s.name][1] })), left };
  }

  function beamGroups(columns, bar, hand) {
    const sounds = columns.filter(([, c]) => c.groups[hand].length);
    const runs = [], beats = beatSize(bar);
    if (bar.num === 3 && bar.den === 4 && sounds.length === 6 && !columns.some(([, c]) => c.inlineKey)
      && sounds.every(([tick, c], i) => tick === bar.start + i * 4 && c.groups[hand].length === 1 && c.groups[hand][0].len === 4)) {
      return [sounds.map(([, c]) => c.groups[hand][0])];
    }
    let run = [], occupiedUntil = bar.start;
    const flush = () => { if (run.length > 1) runs.push(run); run = []; };
    for (const [tick, c] of columns) {
      if (c.inlineKey || c.rests.some(r => r.hand === hand)) flush();
      const groups = c.groups[hand];
      if (!groups.length) continue;
      const [group] = groups;
      const end = tick + group.len;
      const beat = Math.floor((tick - bar.start) / beats);
      if (groups.length !== 1 || !flagCount(group.len) || tick < occupiedUntil || end > bar.start + (beat + 1) * beats) flush();
      else {
        const last = run.at(-1);
        if (last && (last.tick + last.len !== tick || Math.floor((last.tick - bar.start) / beats) !== beat)) flush();
        run.push(group);
      }
      occupiedUntil = Math.max(occupiedUntil, ...groups.map(g => tick + g.len));
    }
    flush();
    return runs;
  }

  // Split a shared grid slot only at actual key changes. The raw attacks and
  // original practice cue keep their order and the cue retains its identity.
  function orderKeyColumns(values) {
    return [...values].sort(([a], [b]) => a - b).flatMap(([tick, original]) => {
      const changes = original.keys;
      if (!changes) return [[tick, original]];
      const columns = [{ notes: [], rests: original.rests }, ...changes.map(key => ({ notes: [], rests: [], key: key.fifths, raw: key.tick }))];
      const at = raw => {
        let left = 0, right = changes.length;
        while (left < right) {
          const middle = (left + right) >>> 1;
          if (changes[middle].tick <= raw) left = middle + 1;
          else right = middle;
        }
        return columns[left];
      };
      for (const note of original.notes) at(note.rawAttack ?? -Infinity).notes.push(note);
      if (original.ev) at(original.ev.raw).ev = original.ev;
      return columns.filter(c => c.key !== undefined || c.ev || c.notes.length || c.rests.length).map(c => [tick, c]);
    });
  }

  function setAnchors(bar, columns) {
    // Raw MIDI anchors take priority over projected notation rests or ties.
    // A projected time can otherwise hide a later visual slot's earlier cue.
    let nearest = bar.rawEnd;
    for (let i = columns.length - 1; i >= 0; i--) {
      const [tick, c] = columns[i];
      const raw = c.ev?.raw ?? c.raw;
      if (raw !== undefined) { c.anchor = raw; nearest = raw; }
      else {
        const projected = bar.rawStart + (bar.rawEnd - bar.rawStart) * (tick - bar.start) / (bar.end - bar.start);
        if (projected < nearest) c.anchor = projected;
      }
    }
    let previous = bar.rawStart;
    for (const [, c] of columns) {
      if (c.anchor < previous) delete c.anchor;
      if (c.anchor !== undefined) previous = c.anchor;
    }
  }

  function prepare(score) {
    if (prepared.has(score)) return prepared.get(score);
    const keys = score.keyChanges ?? [], originalSpellings = new Map();
    let keyIndex = 0, fifths = 0;
    const states = score.bars.map(bar => {
      const priorKey = fifths;
      while (keyIndex < keys.length && keys[keyIndex].tick <= bar.rawStart) fifths = keys[keyIndex++].fifths;
      const initialKey = fifths, { wholeRests, column, values } = slots(bar);
      let queuedKey = initialKey;
      while (keyIndex < keys.length && keys[keyIndex].tick < bar.rawEnd) {
        const key = keys[keyIndex++];
        if (key.fifths === queuedKey) continue;
        queuedKey = key.fifths;
        const tick = Math.min(bar.end - 1, Math.max(bar.start, key.gridTick));
        (column(tick).keys ??= []).push(key);
      }
      const columns = orderKeyColumns(values);
      setAnchors(bar, columns);
      const memory = { right: new Map(), left: new Map() };
      let cursor = 0, prevRight = 0;
      for (let i = 0; i < columns.length; i++) {
        const [tick, c] = columns[i];
        if (c.key !== undefined && c.key !== fifths) {
          c.inlineKey = keyMarks(fifths, c.key);
          fifths = c.key;
          for (const m of Object.values(memory)) m.clear();
        }
        c.notes = c.notes.map(note => {
          const spelling = (note.attack ? null : originalSpellings.get(note.sourceIndex)) ?? spellings[fifths + 7][note.pitch];
          if (note.attack && note.sourceIndex !== undefined) originalSpellings.set(note.sourceIndex, spelling);
          return { ...note, spelling };
        });
        c.groups = Object.fromEntries(staffs.map(h => [h, noteGroups(c.notes, h, tick)]));
        for (const h of staffs) for (const group of c.groups[h]) group.column = c;
        c.accidentals = {};
        let left = 8, right = 8;
        for (const h of staffs) {
          let edge = -8;
          for (const group of c.groups[h]) {
            const displacement = group.adjacent ? group.width - 1 : 0;
            edge = Math.min(edge, group.offset - group.width / 2 - displacement - 2);
            const shapeRight = group.width / 2 + displacement + (dotted.has(group.len) ? 7 : 0);
            right = Math.max(right, group.offset + Math.max(shapeRight, flagCount(group.len) ? 22 : 0));
          }
          for (const r of c.rests) if (r.hand === h) {
            const half = glyphWidth(`rest${dotted.get(r.len) ?? r.len}`) / 2;
            edge = Math.min(edge, -half);
            right = Math.max(right, half, dotted.has(r.len) ? 12 : 0);
          }
          const layout = accidentalLayout(c.notes, h, fifths, memory[h], edge);
          c.accidentals[h] = layout.signs;
          left = Math.max(left, -layout.left);
        }
        c.keyOffset = -left - (c.inlineKey?.width ?? 0) - 5;
        if (c.inlineKey?.width) left = -c.keyOffset;
        cursor += i === 0 ? left : Math.max(COLUMN_GAP, prevRight + left + SIGN_GAP);
        c.x = cursor;
        prevRight = right;
      }
      const beams = Object.fromEntries(staffs.map(h => [h, beamGroups(columns, bar, h)]));
      return { bar, columns, wholeRests, initialKey, priorKey, beams, body: cursor + prevRight + 10 };
    });
    prepared.set(score, states);
    return states;
  }

  const beamClimb = value => 30 + (flagCount(value) - 1) * 4;
  const beamDirection = run => (Math.min(...run.map(g => g.low)) + Math.max(...run.map(g => g.high))) / 2 < 4;
  const MAX_BEAM_RISE = 10;

  function drawBeams(runs, positions, bottom) {
    const byGroup = new Map();
    let graphic = '';
    for (const run of runs) {
      const up = beamDirection(run), side = up ? 1 : -1;
      const xs = run.map(g => positions.get(g.column) + g.offset + side * (g.width / 2 - .65));
      const ys = run.map(g => bottom - (up ? g.high : g.low) * Y_STEP);
      const rise = Math.max(-MAX_BEAM_RISE, Math.min(MAX_BEAM_RISE, (ys.at(-1) - ys[0]) * .35));
      const slope = rise / (xs.at(-1) - xs[0]);
      const bounds = ys.map((y, i) => y - slope * (xs[i] - xs[0]) - side * beamClimb(run[i].len));
      const origin = up ? Math.min(bottom - 20, ...bounds) : Math.max(bottom - 20, ...bounds);
      const yAt = x => origin + slope * (x - xs[0]);
      for (const group of run) byGroup.set(group, { up, yAt });
      for (let level = 1; level <= 3; level++) {
        for (let i = 0; i < run.length;) {
          if (flagCount(run[i].len) < level) { i++; continue; }
          let last = i;
          while (last + 1 < run.length && flagCount(run[last + 1].len) >= level) last++;
          const x1 = xs[i], x2 = last === i ? x1 + (i === 0 ? 1 : -1) * Math.min(10, (i === 0 ? xs[1] - x1 : x1 - xs[i - 1]) / 2) : xs[last];
          const y1 = yAt(x1) + side * (level - 1) * 6, y2 = yAt(x2) + side * (level - 1) * 6;
          graphic += `<path class="note-beam" fill="currentColor" d="M${x1} ${y1}L${x2} ${y2}v${side * 3.5}L${x1} ${y1 + side * 3.5}Z"/>`;
          i = last + 1;
        }
      }
    }
    return { byGroup, graphic };
  }

  function dimensions(states) {
    let top = 26, gap = 90, bottom = 23;
    for (const state of states) {
      const treble = [], bass = [];
      for (const [, { notes }] of state.columns) for (const note of notes) {
        (note.hand === 'right' ? treble : bass).push(-posOf(note, note.hand) * Y_STEP);
      }
      for (const h of staffs) for (const run of state.beams[h]) {
        const up = beamDirection(run), side = up ? 1 : -1, bounds = h === 'right' ? treble : bass;
        for (const group of run) bounds.push(-(up ? group.high : group.low) * Y_STEP - side * (beamClimb(group.len) + MAX_BEAM_RISE - 12));
      }
      top = Math.max(top, -Math.min(-40, ...treble) - 40 + 22);
      gap = Math.max(gap, Math.max(0, ...treble) - Math.min(-40, ...bass) + 32);
      bottom = Math.max(bottom, Math.max(0, ...bass) + 18);
    }
    const right = top + 44, left = right + gap;
    return { right, left, height: left + bottom };
  }

  const fingeringStep = 16, laneSizes = new WeakMap();
  function attacksFor(notes, hand) {
    const unique = new Map();
    for (const note of notes) {
      if (note.hand === hand && note.attack && !unique.has(note.pitch)) unique.set(note.pitch, note);
    }
    return [...unique.values()].sort((a, b) => b.pitch - a.pitch);
  }
  function withFingering(d, digits, score) {
    if (!digits) return d;
    if (!laneSizes.has(score)) {
      const max = { right: 1, left: 1 };
      for (const state of prepare(score)) for (const [, { notes }] of state.columns) {
        for (const h of ['right', 'left']) max[h] = Math.max(max[h], attacksFor(notes, h).length);
      }
      laneSizes.set(score, max);
    }
    const { right, left } = laneSizes.get(score);
    const top = 18 + (right - 1) * fingeringStep, bottom = 18 + (left - 1) * fingeringStep;
    return { right: d.right + top, left: d.left + top, height: d.height + top + bottom };
  }
  function meterGlyph(v, x, y) {
    const digits = [...String(v)];
    return digits.map((d, i) => glyph(`digit${d}`, x + (i - (digits.length - 1) / 2) * 11, y, true)).join('');
  }

  function plan(state, previous, systemStart = false) {
    const { bar, priorKey, initialKey } = state;
    const signature = !previous || previous.bar.num !== bar.num || previous.bar.den !== bar.den;
    const key = systemStart || initialKey !== priorKey ? keyMarks(priorKey, initialKey) : keyMarks(0, 0);
    const meterWidth = 12 * Math.max(String(bar.num).length, String(bar.den).length) + 10;
    const prefix = 12 + key.width + (signature ? meterWidth + 8 : 0);
    return { ...state, signature, meterWidth, key, prefix, minimum: Math.max(151, prefix + state.body) };
  }

  function systems(score, width, breakBefore) {
    const states = prepare(score);
    const rows = [];
    for (let i = 0; i < score.bars.length;) {
      let total = MUSIC_START + PAD;
      const row = [];
      while (i < score.bars.length && row.length < 4) {
        if (row.length && i === breakBefore) break;
        const next = plan(states[i], row.at(-1), row.length === 0);
        if (row.length && total + next.minimum > width) break;
        total += next.minimum;
        row.push(next);
        i++;
      }
      rows.push(row);
    }
    return rows;
  }

  const style = (hand, h) => hand !== 'both' && h !== hand ? 'muted-staff' : '';
  const leadIn = state => state ? state.prefix + (state.columns[0]?.[1].x ?? 0) : 0;

  function staff(d, width, hand) {
    const staffTop = d.right - 40, staffStart = 12, staffEnd = width - PAD;
    let graphic = '';
    for (const h of ['right', 'left']) {
      const y = d[h];
      graphic += `<g class="${style(hand, h)}">${Array.from({ length: 5 }, (_, i) => line(staffStart, y - i * GAP, staffEnd, y - i * GAP, 'staff')).join('')}`
        + glyph(h === 'right' ? 'treble' : 'bass', staffStart + 10, y - (h === 'right' ? 10 : 30)) + '</g>';
    }
    graphic += line(staffStart, staffTop, staffStart, d.left, 'barline');
    const braceMid = (staffTop + d.left) / 2;
    graphic += `<path fill="currentColor" d="M10 ${staffTop} C-3 ${staffTop + 12} 12 ${braceMid - 13} 2 ${braceMid} C12 ${braceMid + 13} -3 ${d.left - 12} 10 ${d.left} C0 ${d.left - 13} 16 ${braceMid + 10} 6 ${braceMid} C16 ${braceMid - 10} 0 ${staffTop + 13} 10 ${staffTop}Z"/>`;
    return graphic;
  }

  function stream(score, digits = null, custom = null) {
    let offset = 0;
    const baseStates = prepare(score);
    const states = baseStates.map((s, i) => {
      const state = plan(s, baseStates[i - 1]);
      const { bar } = state;
      const extent = Math.max(180, state.minimum + 3 * (bar.end - bar.start));
      const result = { ...state, extent, offset };
      offset += extent;
      return result;
    });
    const start = leadIn(states[0]);
    function barAtPosition(x) {
      let a = 0, b = states.length;
      while (a + 1 < b) {
        const mid = (a + b) >>> 1, state = states[mid];
        if (state.offset + leadIn(state) <= x) a = mid;
        else b = mid;
      }
      return a;
    }
    return { states, d: withFingering(dimensions(states), digits, score), start, end: offset, barAtPosition, digits, custom };
  }

  function backdrop(scroll, width, hand) {
    const d = scroll.d;
    return `<svg class="stream-staff" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${d.height}" aria-hidden="true">${staff(d, width, hand)}</svg>`;
  }

  function strip(scroll, score, first, last, hand) {
    return row(scroll.states.slice(first, last + 1), score, 0, hand, scroll);
  }

  function tie(from, to, y, side, edge = '') {
    if (to - from < 3) return '';
    const start = y + side * (edge === 'in' ? 9 : 5), end = y + side * (edge === 'out' ? 9 : 5);
    const lift = 8 + Math.min((to - from) * .10, 9);
    return `<path class="note-tie" d="M${from} ${start} Q${(from + to) / 2} ${y + side * lift} ${to} ${end}" fill="none" stroke="currentColor" stroke-width="1.25"/>`;
  }

  function row(states, score, width, hand, scroll = null, digits = scroll?.digits, custom = scroll?.custom) {
    const d = scroll?.d ?? withFingering(dimensions(states), digits, score), staffTop = d.right - 40;
    const minimum = scroll ? states.reduce((sum, s) => sum + s.extent, 0) : MUSIC_START + PAD + states.reduce((sum, s) => sum + s.minimum, 0);
    const svgWidth = Math.max(Math.floor(width), minimum);
    const extra = (svgWidth - minimum) / states.length;
    const styleFor = h => style(hand, h);
    let graphic = scroll ? '' : staff(d, svgWidth, hand);
    let x = scroll ? 0 : MUSIC_START;
    for (const state of states) {
      const { bar, minimum: min, signature, columns, wholeRests, prefix, body, key, meterWidth } = state;
      const size = scroll ? state.extent : min + extra;
      const end = x + size;
      const start = x + leadIn(state);
      const cueEnd = end + (scroll ? leadIn(scroll.states[bar.index + 1]) : 0);
      const stretch = Math.max(0, size - prefix - body);
      const firstTick = columns[0]?.[0] ?? bar.start;
      const positions = new Map(columns.map(([tick, c]) => [c, x + prefix + c.x + stretch * (tick - firstTick) / (bar.end - firstTick)]));
      const beams = Object.fromEntries(staffs.map(h => [h, drawBeams(state.beams[h], positions, d[h])]));
      const previousHeads = new Map();
      const drawnTies = new Set();
      graphic += `<g class="measure-hit" data-bar="${bar.index}" data-x-start="${start}" data-x-end="${cueEnd}" role="button" tabindex="0" aria-label="Takt ${bar.index + 1}"><rect class="measure-box" x="${x}" y="3" width="${size}" height="${d.height - 6}" rx="3" fill="transparent"/>`
        + `<text x="${x + 3}" y="${staffTop - 14}" class="measure-number">${String(bar.index + 1).padStart(2, '0')}</text>`;
      for (const h of staffs) {
        const meterX = x + 10 + key.width + meterWidth / 2;
        graphic += `<g class="${styleFor(h)}">${drawKey(key, x + 9, d[h], h)}`
          + (signature ? meterGlyph(bar.num, meterX, d[h] - 30) + meterGlyph(bar.den, meterX, d[h] - 10) : '') + '</g>';
      }
      for (const h of wholeRests) graphic += `<g class="${styleFor(h)}">${rest(32, (start + end) / 2, d[h])}</g>`;
      columns.forEach(([tick, c]) => {
        const { ev, rests, notes, groups, accidentals, inlineKey, keyOffset } = c;
        const at = positions.get(c);
        if (c.anchor !== undefined) graphic += `<g hidden data-anchor="${c.anchor}" data-x="${at}"></g>`;
        if (ev) {
          graphic += `<g class="marker" data-tick="${tick}" hidden><rect class="highlight" x="${at - 14}" y="${staffTop - 7}" width="28" height="${d.left - staffTop + 14}" rx="5" opacity=".77"/></g>`;
        }
        for (const r of rests) graphic += `<g class="${styleFor(r.hand)}">${rest(r.len, at, d[r.hand])}</g>`;
        for (const h of staffs) {
          if (inlineKey) graphic += `<g class="${styleFor(h)}">${drawKey(inlineKey, at + keyOffset, d[h], h)}</g>`;
          const attacks = digits && (hand === 'both' || hand === h) ? attacksFor(notes, h) : [];
          const noteIndex = attacks.length === 1 ? attacks[0].fingerIndex : null;
          const stacked = attacks.length > 1;
          const digitTop = h === 'right' ? 14 : d.height - 6 - (attacks.length - 1) * fingeringStep;
          if (stacked) {
            graphic += `<g data-fingering-grip><rect class="fingering-stack-hit" aria-hidden="true" x="${at - COLUMN_GAP / 2}" y="${digitTop - 14}" width="${COLUMN_GAP}" height="${attacks.length * fingeringStep}" fill="transparent"/>`;
          }
          for (const group of groups[h]) {
            const { ns, offset } = group;
            const nx = at + offset;
            const beam = beams[h].byGroup.get(group);
            const voiceEditable = noteIndex != null && ns.some(n => n.attack && n.fingerIndex === noteIndex);
            graphic += `<g class="notes ${styleFor(h)}${voiceEditable ? ' fingering-editable' : ''}" data-tick="${tick}" data-staff="${h}"${ns.some(n => n.attack) ? ' data-attack' : ''}${ns.some(n => !n.attack) ? ' data-continuation' : ''}${voiceEditable ? ` data-note="${noteIndex}" role="button" tabindex="0" aria-label="Fingersatz für diese Note ändern"` : ''}>`;
            if (group === groups[h][0]) for (const a of accidentals[h]) {
              graphic += glyph(a.name, at + a.x, d[h] + a.y, false,
                ` data-accidental="${a.name}" data-accidental-column="${a.lane}"`, 'note-accidental');
            }
            graphic += chord(group, h, at, d[h], beam, stacked ? (pitch, x, y, width) => {
              const attack = attacks.find(n => n.pitch === pitch);
              if (!attack || !ns.includes(attack)) return '';
              return `<rect class="fingering-hit fingering-editable" data-note="${attack.fingerIndex}" data-fingering-pitch="${pitch}" role="button" tabindex="0" aria-label="Fingersatz für diese Note ändern" x="${x - width / 2}" y="${y - 4}" width="${width}" height="8" fill="transparent"/>`;
            } : null);
            if (voiceEditable) {
              const ys = ns.map(n => d[h] - posOf(n, h) * Y_STEP);
              graphic += `<rect class="fingering-hit" x="${nx - 16}" y="${Math.min(...ys) - 16}" width="32" height="${Math.max(...ys) - Math.min(...ys) + 32}" fill="transparent"/>`;
            }
            for (const n of ns) {
              const y = d[h] - posOf(n, h) * Y_STEP, side = (beam?.up ?? group.up) ? 1 : -1;
              const addTie = (from, to, edge) => {
                const id = `${from}:${to}:${y}:${side}:${edge}`;
                if (!drawnTies.has(id)) { drawnTies.add(id); graphic += tie(from, to, y, side, edge); }
              };
              if (n.tieFrom === 'bar') addTie(x + prefix - 4, nx - 6, 'in');
              else if (n.tieFrom !== null && previousHeads.has(n.sourceIndex)) addTie(previousHeads.get(n.sourceIndex) + 6, nx - 6, '');
              if (n.tieOut) addTie(nx + 6, end, 'out');
              previousHeads.set(n.sourceIndex, nx);
            }
            graphic += '</g>';
          }
          for (let i = 0; i < attacks.length; i++) {
            const { fingerIndex: noteIndex, pitch } = attacks[i];
            const digit = digits[noteIndex], suggested = /^[1-5]$/.test(digit);
            const y = digitTop + i * fingeringStep;
            graphic += `<text class="fingering-number${custom?.has(noteIndex) ? ' is-custom' : ''}${suggested ? '' : ' is-empty'}" data-note="${noteIndex}"${stacked ? ` data-fingering-pitch="${pitch}"` : ''} x="${at}" y="${y}" text-anchor="middle">${suggested ? digit : '+'}</text>`;
          }
          if (stacked) graphic += '</g>';
        }
      });
      for (const h of staffs) graphic += `<g class="${styleFor(h)}">${beams[h].graphic}</g>`;
      graphic += line(end, staffTop, end, d.left, 'barline');
      if (bar.index === score.bars.length - 1) graphic += line(end - 4, staffTop, end - 4, d.left, 'barline');
      graphic += '</g>';
      x = end;
    }
    if (!scroll) graphic += `<line class="tempo-cursor" x1="0" x2="0" y1="${staffTop - 8}" y2="${d.left + 8}" hidden/>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" role="group" aria-label="Notensystem" viewBox="0 0 ${svgWidth} ${d.height}" width="${svgWidth}" height="${d.height}">${graphic}</svg>`;
    return scroll ? svg : `<div class="score-line">${svg}</div>`;
  }
  return { systems, row, stream, backdrop, strip };
})();
