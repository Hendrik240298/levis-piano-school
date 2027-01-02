const Piano = (() => {
  function readMidi(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    let limit = bytes.length;
    const bad = () => { throw new Error('Das ist keine vollständige Standard-MIDI-Datei.'); };
    const need = n => { if (at + n > limit) bad(); };
    const byte = () => { need(1); return bytes[at++]; };
    const u16 = () => { need(2); const v = view.getUint16(at); at += 2; return v; };
    const u32 = () => { need(4); const v = view.getUint32(at); at += 4; return v; };
    const vlq = () => {
      let value = 0;
      for (let i = 0; i < 4; i++) {
        const b = byte(); value = value * 128 + (b & 127);
        if (b < 128) return value;
      }
      bad();
    };
    if (u32() !== 0x4d546864) bad();
    const header = u32();
    if (header < 6) bad();
    need(header);
    const format = u16(), count = u16(), ppq = u16();
    if (format > 1 || ppq & 0x8000) throw new Error('Unterstützt: MIDI Typ 0 und 1 mit normalem Takt-Raster (PPQ).');
    if (!ppq || !count || (format === 0 && count !== 1)) bad();
    at += header - 6;
    const notes = [], meters = [], tempos = [], keys = [], names = new Map();
    const releases = Array.from({ length: 16 }, () => []);
    let fileEnd = 0;
    const decoder = new TextDecoder();
    for (let track = 0; track < count;) {
      const tag = u32(), size = u32();
      need(size);
      if (tag !== 0x4d54726b) { at += size; continue; }
      limit = at + size;
      let tick = 0, running = 0;
      const open = new Map();
      while (at < limit) {
        tick += vlq();
        let status = byte();
        if (status < 128) {
          if (!running) bad();
          at--; status = running;
        }
        if (status === 0xff) {
          running = 0;
          const kind = byte(), len = vlq();
          need(len);
          if (kind === 0x58 && len === 4 && bytes[at] > 0 && bytes[at + 1] <= 5) {
            meters.push({ tick, num: bytes[at], den: 2 ** bytes[at + 1] });
          }
          if (kind === 0x51 && len === 3) {
            const us = bytes[at] * 65536 + bytes[at + 1] * 256 + bytes[at + 2];
            if (us) tempos.push({ tick, us });
          }
          if (kind === 0x59 && len === 2) {
            const fifths = view.getInt8(at), mode = bytes[at + 1];
            if (fifths >= -7 && fifths <= 7 && mode <= 1) keys.push({ tick, fifths, minor: mode === 1 });
          }
          if (kind === 3 && !names.has(track)) names.set(track, decoder.decode(bytes.subarray(at, at + Math.min(len, 128))));
          at += len;
          if (kind === 0x2f) break;
        } else if (status === 0xf0 || status === 0xf7) {
          running = 0;
          const len = vlq(); need(len); at += len;
        } else if (status < 0xf0) {
          running = status;
          const kind = status >> 4, channel = status & 15;
          const data = byte(), value = kind === 0xc || kind === 0xd ? 0 : byte();
          if (data > 127 || value > 127) bad();
          if (channel === 9) continue;
          if (kind === 0xb && data === 64) releases[channel].push({ tick, down: value >= 64 });
          if (kind !== 8 && kind !== 9) continue;
          const key = channel * 128 + data;
          if (kind === 9 && value > 0) {
            if (!open.has(key)) open.set(key, []);
            open.get(key).push({ start: tick, velocity: value });
          } else if (open.has(key)) {
            const times = open.get(key);
            const { start, velocity } = times.shift();
            if (!times.length) open.delete(key);
            const note = { start, end: Math.max(tick, start + 1), pitch: data, track, velocity };
            notes.push(note);
            releases[channel].push({ tick, note });
            if (notes.length > 20000) throw new Error('Diese MIDI-Datei enthält mehr als 20.000 Noten und wird nicht unterstützt.');
          }
        } else bad();
      }
      fileEnd = Math.max(fileEnd, tick);
      at = limit;
      limit = bytes.length;
      track++;
    }
    if (!notes.length) throw new Error('In der MIDI-Datei wurden keine spielbaren Noten gefunden.');
    // Merge pedal and key releases by channel across tracks. Stable ordering
    // preserves the order of pedal changes and note-offs within each tick.
    for (const events of releases) {
      if (!events.some(event => event.down)) continue;
      const held = [];
      const release = tick => {
        for (const note of held) if (tick > note.end) note.soundEnd = tick;
        held.length = 0;
      };
      let down = false;
      for (const event of events.sort((a, b) => a.tick - b.tick)) {
        if (event.note) {
          if (down) held.push(event.note);
        } else {
          down = event.down;
          if (!down) release(event.tick);
        }
      }
      release(fileEnd);
    }
    notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    return { ppq, notes, meters, tempos, keys, names };
  }

  function lastAt(values, value, key) {
    let lo = 0, hi = values.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (key(values[mid]) <= value) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }

  function makeClock(ppq, tempos) {
    const map = new Map([[0, 500000]]);
    for (const { tick, us } of tempos) map.set(tick, us);
    let ms = 0, prev = 0, usPrev = 500000;
    const entries = [...map].sort(([a], [b]) => a - b).map(([tick, us]) => {
      ms += (tick - prev) * usPrev / (ppq * 1000);
      prev = tick; usPrev = us;
      return { tick, ms, us };
    });
    const forTick = tick => entries[Math.max(0, lastAt(entries, tick, item => item.tick))];
    return {
      toMs(tick) {
        const e = forTick(tick);
        return e.ms + (tick - e.tick) * e.us / (ppq * 1000);
      },
      toTick(time) {
        const e = entries[Math.max(0, lastAt(entries, time, item => item.ms))];
        return e.tick + (time - e.ms) * (ppq * 1000) / e.us;
      },
      bpmAt: tick => 60000000 / forTick(tick).us,
    };
  }

  function makeScore({ ppq, notes, meters = [], tempos = [], keys = [], names = new Map() }) {
    const grid = tick => Math.round(tick * 8 / ppq);
    const meterAt = new Map([[0, { num: 4, den: 4 }]]);
    for (const m of meters) meterAt.set(m.tick, m);
    const changes = [...meterAt].sort(([a], [b]) => a - b);
    const keyChanges = [...new Map(keys.map(key => [key.tick, { ...key, gridTick: grid(key.tick) }])).values()].sort((a, b) => a.tick - b.tick);
    const handOf = new Map();
    const explicitHands = new Map();
    for (const [track, label] of names) {
      if (/^(?:right(?: hand)?|rechte? hand|rh)$/i.test(label.trim())) explicitHands.set(track, 'right');
      if (/^(?:left(?: hand)?|linke? hand|lh)$/i.test(label.trim())) explicitHands.set(track, 'left');
      if (/\b(right(?: hand)?|rechte? hand|rh)\b/i.test(label)) handOf.set(track, 'right');
      if (/\b(left(?: hand)?|linke? hand|lh)\b/i.test(label)) handOf.set(track, 'left');
    }
    // LilyPond piano exports often name the two staves "up:" and "down:".
    // Require the pair on the only two sounding tracks; never guess across an ensemble.
    {
      const tracks = [...new Set(notes.map(note => note.track))];
      if (tracks.length === 2 && tracks.every(track => !handOf.has(track))) {
        const upper = tracks.find(track => /^up:?$/i.test(names.get(track)?.trim() ?? ''));
        const lower = tracks.find(track => /^down:?$/i.test(names.get(track)?.trim() ?? ''));
        if (upper !== undefined && lower !== undefined) {
          handOf.set(upper, 'right');
          handOf.set(lower, 'left');
        }
      }
    }
    const ordered = [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    const hands = new Set(ordered.map(note => explicitHands.get(note.track)));
    const explicitFingeringHands = hands.size === 2 && hands.has('left') && hands.has('right');
    const last = ordered.reduce((end, n) => Math.max(end, n.end), 0);
    const bars = [], events = [], timed = [];
    const clock = makeClock(ppq, tempos);
    for (let rawStart = 0, m = 0, i = 0; rawStart < last;) {
      if (bars.length >= 1500) throw new Error('Diese MIDI-Datei enthält mehr als 1.500 Takte und wird nicht unterstützt.');
      while (m + 1 < changes.length && changes[m + 1][0] <= rawStart) m++;
      const { num, den } = changes[m][1];
      const rawEnd = Math.min(rawStart + num * ppq * 4 / den, changes[m + 1]?.[0] ?? Infinity);
      const start = grid(rawStart), end = Math.max(start + 1, grid(rawEnd));
      const bar = { index: bars.length, start, end, rawStart, rawEnd, num, den, events: [], notated: [] };
      const byTick = new Map();
      while (i < ordered.length && ordered[i].start < rawEnd) {
        const note = ordered[i++];
        const tick = Math.min(end - 1, Math.max(start, grid(note.start)));
        const hand = handOf.get(note.track) ?? (note.pitch >= 60 ? 'right' : 'left');
        const event = byTick.get(tick) ?? { tick, raw: note.start, bar: bar.index, notes: [] };
        if (!byTick.has(tick)) byTick.set(tick, event);
        const noteEnd = Math.max(tick + 1, grid(note.end));
        const same = event.notes.find(n => n.pitch === note.pitch && n.hand === hand);
        if (same) same.end = Math.max(same.end, noteEnd);
        else event.notes.push({ pitch: note.pitch, hand, end: noteEnd, fingerIndex: timed.length });
        const time = { pitch: note.pitch, hand, bar: bar.index, tick, rawEnd: note.end, index: timed.length,
          start: clock.toMs(note.start), end: clock.toMs(note.end), velocity: note.velocity };
        if (note.soundEnd > note.end) time.soundEnd = clock.toMs(note.soundEnd);
        timed.push(time);
      }
      bar.events = [...byTick.values()];
      events.push(...bar.events);
      bars.push(bar);
      rawStart = rawEnd;
    }
    engraveDurations(bars, timed, ordered, grid, ppq);
    return { bars, events, timed, clock, keyChanges, explicitFingeringHands };
  }

  const noteValues = [32, 24, 16, 12, 8, 6, 4, 3, 2, 1];
  const RELEASE_TOLERANCE = 1.05; // engraving grid units, not playback ticks

  function engraveDurations(bars, notes, ordered, grid, ppq) {
    const nextAttack = new Map();
    const starts = { right: Infinity, left: Infinity };
    // Chord members share the next distinct attack of their hand.
    for (let end = notes.length; end > 0;) {
      let first = end - 1;
      while (first > 0 && notes[first - 1].tick === notes[end - 1].tick) first--;
      for (let i = first; i < end; i++) nextAttack.set(notes[i], starts[notes[i].hand]);
      for (let i = first; i < end; i++) starts[notes[i].hand] = notes[i].tick;
      end = first;
    }
    let segments = 0;
    for (const note of notes) {
      let prior = null;
      for (let i = note.bar; i < bars.length && bars[i].rawStart < note.rawEnd; i++) {
        const bar = bars[i], crosses = note.rawEnd > bar.rawEnd;
        let tick = i === note.bar ? note.tick : bar.start;
        let limit = crosses ? bar.end : Math.min(bar.end, Math.max(tick + 1, grid(note.rawEnd)));
        // A representable duration is evidence, not noise. Otherwise look
        // for a simple value within one engraving unit of the release.
        const target = note.rawEnd * 8 / ppq;
        const isOnGrid = Math.abs(Math.round(target) - target) * ppq / 8 <= 1;
        if (i === note.bar && !crosses && !isOnGrid && !noteValues.includes(limit - tick)) {
          const next = nextAttack.get(note);
          const cost = end => Math.abs(end - target) - (end === next || end === bar.end ? .35 : 0);
          let bestCost = Infinity, chosen = limit;
          for (const len of noteValues) {
            const end = tick + len;
            if (end > bar.end || Math.abs(end - target) > RELEASE_TOLERANCE
              || (limit > next ? end < next : end > next)) continue;
            const score = cost(end);
            if (score < bestCost) { bestCost = score; chosen = end; }
          }
          limit = chosen;
        }
        while (tick < limit) {
          if (++segments > 120000) throw new Error('Diese MIDI-Datei enthält zu viele Notenabschnitte und wird nicht unterstützt.');
          const end = tick + noteValues.find(value => value <= limit - tick);
          bar.notated.push({ pitch: note.pitch, hand: note.hand, tick, end, attack: prior === null, sourceIndex: note.index,
            rawAttack: prior === null ? ordered[note.index].start : null,
            fingerIndex: prior === null ? note.index : null,
            tieFrom: prior === null ? null : prior.bar === i ? prior.tick : 'bar', tieOut: end === limit && crosses });
          prior = { bar: i, tick };
          tick = end;
        }
      }
    }
  }

  function makeTimeline(score, hand) {
    let latest = 0;
    const notes = score.timed.filter(n => hand === 'both' || hand === n.hand);
    const prefix = notes.map(n => (latest = Math.max(latest, n.end)));
    return {
      at(ms) {
        const active = [];
        for (let i = lastAt(notes, ms, n => n.start); i >= 0 && prefix[i] > ms; i--) {
          if (notes[i].end > ms) active.push(notes[i]);
        }
        return active.reverse();
      },
    };
  }

  const barAt = (score, tick) => Math.max(0, lastAt(score.bars, tick, b => b.rawStart));

  function spanFor(score, first, last) {
    return { start: score.clock.toMs(score.bars[first].rawStart), end: score.clock.toMs(score.bars[last].rawEnd) };
  }

  function tempoFrame(elapsed, span, loop, rate = 1) {
    const duration = span.end - span.start;
    const age = Math.max(0, elapsed * rate);
    if (loop) return { ms: span.start + (age % duration), ended: false };
    return { ms: span.start + Math.min(age, duration), ended: age >= duration };
  }

  const tempoOrigin = (now, position, span, rate) => now - (position - span.start) / rate;

  function waitLeg(score, previous, next, wrap) {
    const from = score.clock.toMs(previous.raw), to = score.clock.toMs(next.raw);
    return followLeg(from, to + (wrap ? wrap.end - wrap.start : 0), wrap);
  }

  const followLeg = (from, to, wrap) => ({ from, to, wrap, duration: Math.max(0, to - from) });

  function waitFrame(elapsed, leg) {
    const age = Math.max(0, elapsed);
    const remaining = Math.max(0, leg.duration - age);
    const time = remaining ? leg.from + age : leg.to;
    const ms = leg.wrap && time >= leg.wrap.end ? tempoFrame(time - leg.wrap.start, leg.wrap, true).ms : time;
    return { ms, remaining };
  }

  function stepsFor(score, hand) {
    return score.events.map(event => ({ ...event, pitches: [...new Set(event.notes
      .filter(n => hand === 'both' || n.hand === hand).map(n => n.pitch))] }))
      .filter(step => step.pitches.length);
  }

  class Practice {
    constructor(steps, position = 0) {
      this.steps = steps;
      this.position = position;
      this.holding = new Map();
      this.fresh = new Map();
      this.previous = new Set();
      this.acceptedHeld = new Set();
      this.queued = null;
    }
    clearInput() {
      this.holding.clear(); this.fresh.clear(); this.previous.clear(); this.acceptedHeld.clear(); this.queued = null;
    }
    // A reset that lands on the cue the player is still working on must not
    // forget attacks already made for it; copy that live input state over.
    adoptInput(other) {
      this.holding = new Map(other.holding);
      this.fresh = new Map(other.fresh);
      this.previous = new Set(other.previous);
      this.acceptedHeld = new Set(other.acceptedHeld);
      this.queued = other.queued;
    }
    heldAccepted() {
      const held = new Set();
      for (const [key, pitch] of this.holding) {
        if (this.acceptedHeld.has(key)) held.add(pitch);
      }
      return held;
    }
    hasLegatoOverlap() { return this.acceptedHeld.size > 0; }
    message(data, source, accept = true) {
      if (data.length < 3) return null;
      const kind = data[0] & 0xf0, channel = data[0] & 15, key = `${source}:${channel}:${data[1]}`;
      const target = this.steps[this.position];
      if (kind === 0xb0 && (data[1] === 120 || data[1] === 123)) {
        for (const k of this.holding.keys()) if (k.startsWith(`${source}:${channel}:`)) {
          this.holding.delete(k); this.fresh.delete(k); this.acceptedHeld.delete(k);
        }
        this.queued = null;
        return target ? 'waiting' : null;
      }
      if ((kind !== 0x80 && kind !== 0x90) || !target) return null;
      if (kind === 0x80 || data[2] === 0) {
        this.holding.delete(key);
        this.fresh.delete(key);
        this.acceptedHeld.delete(key);
        return 'waiting';
      }
      if (this.holding.has(key)) return 'waiting';
      this.holding.set(key, data[1]);
      this.fresh.set(key, data[1]);
      return this.confirm(accept);
    }
    confirm(accept = true) {
      const target = this.steps[this.position];
      if (!target) return null;
      const played = new Set(this.fresh.values());
      if (!played.size) return 'waiting';
      // Extra keys are tolerated: a step is complete once every expected tone has been attacked.
      if (![...played].some(pitch => target.pitches.includes(pitch))) return 'wrong';
      // Changing chords may share held notes; an identical repeat still needs a fresh attack on every tone.
      const repeat = target.pitches.length === this.previous.size && target.pitches.every(pitch => this.previous.has(pitch));
      const accepted = new Set(played);
      if (!repeat) for (const pitch of this.heldAccepted()) accepted.add(pitch);
      if (!target.pitches.every(pitch => accepted.has(pitch))) return 'waiting';
      if (!accept) {
        if (this.hasLegatoOverlap()) this.queued = this.position;
        return 'early';
      }
      return this.advance(target);
    }
    confirmBuffered() {
      const target = this.steps[this.position];
      return target && this.queued === this.position ? this.advance(target) : this.confirm();
    }
    advance(target) {
      for (const [key, pitch] of this.holding) if (target.pitches.includes(pitch)) this.acceptedHeld.add(key);
      this.previous = new Set(target.pitches);
      this.queued = null;
      this.position++;
      this.fresh.clear();
      return this.position === this.steps.length ? 'done' : 'advance';
    }
  }

  function swipeDirection(dx, dy) {
    const horizontal = Math.abs(dx);
    return horizontal >= 36 && horizontal >= 1.4 * Math.abs(dy) ? (dx < 0 ? 1 : -1) : 0;
  }

  function project(points, value, input, output) {
    const i = lastAt(points, value, point => point[input]);
    if (i < 0) return points[0][output];
    if (i === points.length - 1) return points[i][output];
    const a = points[i], b = points[i + 1];
    return a[output] + (value - a[input]) / (b[input] - a[input]) * (b[output] - a[output]);
  }

  function barNumber(value, length) {
    if (value === '' || !Number.isFinite(Number(value))) return null;
    return Math.max(0, Math.min(length - 1, Math.trunc(Number(value)) - 1));
  }

  class MidiNotes {
    constructor() {
      this.ports = new Map();
      this.presses = new Set();
      this.next = 0;
    }
    clear() { this.ports.clear(); this.presses.clear(); }
    heldPitches() { return Array.from(this.presses, press => press.pitch); }
    route(data, source, now) {
      const kind = data[0] & 0xf0, channel = data[0] & 15, pitch = data[1];
      const prefix = `${JSON.stringify(source)}:${channel}:`, key = prefix + pitch;
      const events = [];
      const release = (key, portReset = false) => {
        const press = this.ports.get(key);
        if (!press) return;
        this.ports.delete(key);
        press.down--;
        // An actual note-off frees the shared key. An all-notes-off reset
        // only withdraws this port's report, not any other still-held copy.
        if (!press.released && (!portReset || press.down === 0)) {
          press.released = true;
          this.presses.delete(press);
          events.push({ data: [0x80 + press.channel, press.pitch, 0], source: press.id });
        }
      };
      if (kind === 0x90 && data[2] > 0) {
        const prior = this.ports.get(key);
        if (prior && !prior.released) return events;
        // Keep a released mapping for late note-off only until a new note-on
        // on that port. MIDI then describes the new strike for that port/key.
        if (prior) prior.down--;
        // Match nearby copies of one attack, but pair every release with its own port and channel.
        let press = [...this.presses].find(p => p.pitch === pitch
          && now - p.at <= 80 && !p.sources.has(source));
        if (!press) {
          press = { id: `midi:press:${this.next++}`, sources: new Set(), at: now, channel, pitch, released: false, down: 0 };
          this.presses.add(press);
          events.push({ data, source: press.id });
        }
        press.sources.add(source);
        press.down++;
        this.ports.set(key, press);
      } else if (kind === 0x80 || kind === 0x90) release(key);
      else if (kind === 0xb0) {
        if (pitch === 120 || pitch === 123) {
          for (const key of this.ports.keys()) if (key.startsWith(prefix)) release(key, true);
        }
        events.push({ data, source });
      }
      return events;
    }
  }

  function midiDiagnostic(data, channel, expected, hands) {
    const kind = data[0] & 0xf0;
    if (kind === 0xb0) {
      const control = data[1] === 64 ? 'Sustain-Pedal' : data[1] === 7 ? 'Keyboard-Verlautstärke' : `MIDI-Regler ${data[1]}`;
      return { label: control, reason: 'kein Tastenanschlag' };
    }
    if (kind !== 0x80 && kind !== 0x90) return { label: `MIDI-Befehl ${data[0].toString(16)}`, reason: 'kein Tastenanschlag' };
    const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'H'];
    const note = pitch => names[pitch % 12] + (Math.floor(pitch / 12) - 1);
    const label = `${note(data[1])} · Kanal ${channel + 1}`;
    if (kind === 0x80 || data[2] === 0) return { label, reason: 'losgelassen' };
    if (!expected.length) return { label, reason: 'wird aufgenommen' };
    if (expected.includes(data[1])) return { label, reason: 'erkannt' };
    const right = hands.includes('right') ? 'Rechts' : '', left = hands.includes('left') ? 'Links' : '';
    return { label, reason: `wartet auf ${expected.map(note).join(' / ')}${right || left ? ` · ${[left, right].filter(Boolean).join(' + ')}` : ''}` };
  }

  return { readMidi, makeScore, makeTimeline, barAt, spanFor, tempoFrame, tempoOrigin, waitLeg, followLeg, waitFrame, stepsFor, swipeDirection, project, barNumber, midiDiagnostic, MidiNotes, Practice };
})();

if (typeof module !== 'undefined') module.exports = Piano;
