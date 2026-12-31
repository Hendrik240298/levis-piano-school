const Engraver = (() => {
  const Y_STEP = 5, GAP = 10;
  const letters = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
  const sharp = new Set([1, 3, 6, 8, 10]);
  const diatonic = pitch => Math.floor(pitch / 12) * 7 + letters[pitch % 12];
  const base = { right: diatonic(64), left: diatonic(43) };
  const lines = (hands, bar, hand) => bar.notated.filter(n => n.hand === hand)
    .map(n => hands[hand] + (base[hand] - diatonic(n.pitch)) * Y_STEP);
  const line = (x1, y1, x2, y2, cls = 'engrave-line') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${cls}"/>`;
  function glyph(name, x, y, centered = false) {
    const [left, right, path] = GLYPHS[name];
    return `<path class="glyph" d="${path}" transform="translate(${centered ? x - (left + right) / 2 : x} ${y})"/>`;
  }
  const rhythm = [32, 24, 16, 12, 8, 6, 4, 3, 2, 1];
  const dotted = new Map([[24, 16], [12, 8], [6, 4], [3, 2]]);
  const cachedSlots = new WeakMap();
  const MUSIC_START = 63, PAD = 12, COLUMN_GAP = 25;
  function rest(value, x, y) {
    const baseVal = dotted.get(value) ?? value;
    return glyph(`rest${baseVal}`, x, y - (baseVal === 32 ? 30 : 20), true)
      + (dotted.has(value) ? `<circle cx="${x + 10}" cy="${y - 25}" r="1.7" fill="currentColor"/>` : '');
  }
  function chord(notes, value, hand, x, bottom, accidentals, hit) {
    const pitches = [...new Set(notes.map(note => note.pitch))].sort((a, b) => a - b);
    const positions = pitches.map(p => diatonic(p) - base[hand]);
    const ys = positions.map(p => bottom - p * Y_STEP);
    const up = (positions[0] + positions.at(-1)) / 2 < 4;
    const baseVal = dotted.get(value) ?? value;
    const head = baseVal >= 32 ? 'whole' : baseVal >= 16 ? 'half' : 'black';
    const headWidth = GLYPHS[head][1] - GLYPHS[head][0];
    const notesX = [];
    const ledger = new Map();
    let body = '', hits = '', marks = 0;
    for (let i = 0; i < pitches.length; i++) {
      const p = pitches[i], pos = positions[i], y = ys[i];
      const offset = i && pos - positions[i - 1] <= 1 && notesX[i - 1] === x ? (up ? 1 : -1) * (headWidth - 1) : 0;
      const nx = x + offset;
      notesX.push(nx);
      body += glyph(head, nx, y, true);
      if (hit) hits += hit(p, nx, y, headWidth);
      if (dotted.has(value)) body += `<circle cx="${nx + headWidth / 2 + 5}" cy="${y - (pos % 2 === 0 ? 5 : 0)}" r="1.8" fill="currentColor"/>`;
      const current = sharp.has(p % 12);
      if (notes.some(n => n.pitch === p && n.attack)) {
        if (Boolean(accidentals.get(pos)) !== current) {
          body += glyph(current ? 'sharp' : 'natural', x - headWidth / 2 - 7 - (marks++ % 2) * 8, y, true);
        }
        accidentals.set(pos, current);
      }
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
      const to = up ? Math.min(ys.at(-1) - 30, bottom - 20) : Math.max(ys[0] + 30, bottom - 20);
      result += line(stemX, from, stemX, to);
      if (baseVal <= 4) result += glyph(`flag${up ? 'Up' : 'Down'}${baseVal === 4 ? 1 : baseVal === 2 ? 2 : 3}`, stemX, to);
    }
    return result + body + hits;
  }

  function slots(bar) {
    if (cachedSlots.has(bar)) return cachedSlots.get(bar);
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
          const len = rhythm.find(n => n <= until - at);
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
    const result = { wholeRests, columns: [...values].sort(([a], [b]) => a - b) };
    cachedSlots.set(bar, result);
    return result;
  }
  function dimensions(bars) {
    let top = 26, gap = 90, bottom = 23;
    for (const bar of bars) {
      const treble = lines({ right: 0 }, bar, 'right');
      const bass = lines({ left: 0 }, bar, 'left');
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
      for (const bar of score.bars) for (const [, { notes }] of slots(bar).columns) {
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

  function plan(bar, previous) {
    const signature = !previous || previous.num !== bar.num || previous.den !== bar.den;
    const s = slots(bar);
    return { bar, signature, ...s, minimum: Math.max(151, s.columns.length * COLUMN_GAP + (signature ? 53 : 20)) };
  }

  function systems(score, width, breakBefore) {
    const rows = [];
    for (let i = 0; i < score.bars.length;) {
      let total = MUSIC_START + PAD;
      const row = [];
      while (i < score.bars.length && row.length < 4) {
        if (row.length && i === breakBefore) break;
        const next = plan(score.bars[i], row.at(-1)?.bar);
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
  const leadIn = state => state?.signature ? 50 : state ? 23 : 0;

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
    const states = score.bars.map((bar, i) => {
      const state = plan(bar, score.bars[i - 1]);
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
    return { states, d: withFingering(dimensions(score.bars), digits, score), start, end: offset, barAtPosition, digits, custom };
  }

  function backdrop(scroll, width, hand) {
    const d = scroll.d;
    return `<svg class="stream-staff" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${d.height}" aria-hidden="true">${staff(d, width, hand)}</svg>`;
  }

  function strip(scroll, score, first, last, hand) {
    return row(scroll.states.slice(first, last + 1), score, 0, hand, scroll);
  }

  function tie(from, to, y, edge = '') {
    if (to - from < 3) return '';
    const start = y + (edge === 'in' ? 10 : 5), end = y + (edge === 'out' ? 10 : 5);
    return `<path class="note-tie" d="M${from} ${start} Q${(from + to) / 2} ${y + 13} ${to} ${end}" fill="none" stroke="currentColor" stroke-width="1.25"/>`;
  }

  function row(states, score, width, hand, scroll = null, digits = scroll?.digits, custom = scroll?.custom) {
    const d = scroll?.d ?? withFingering(dimensions(states.map(s => s.bar)), digits, score), staffTop = d.right - 40;
    const minimum = scroll ? states.reduce((sum, s) => sum + s.extent, 0) : MUSIC_START + PAD + states.reduce((sum, s) => sum + s.minimum, 0);
    const svgWidth = Math.max(Math.floor(width), minimum);
    const extra = (svgWidth - minimum) / states.length;
    const styleFor = h => style(hand, h);
    let graphic = scroll ? '' : staff(d, svgWidth, hand);
    let x = scroll ? 0 : MUSIC_START;
    for (const state of states) {
      const { bar, minimum: min, signature, columns, wholeRests } = state;
      const size = scroll ? state.extent : min + extra;
      const end = x + size;
      const start = x + leadIn(state);
      const cueEnd = end + (scroll ? leadIn(scroll.states[bar.index + 1]) : 0);
      const stretch = Math.max(0, end - 17 - start - Math.max(0, columns.length - 1) * COLUMN_GAP);
      const positions = new Map(columns.map(([tick], i) => [tick, start + i * COLUMN_GAP + stretch * (tick - bar.start) / (bar.end - bar.start)]));
      graphic += `<g class="measure-hit" data-bar="${bar.index}" data-x-start="${start}" data-x-end="${cueEnd}" role="button" tabindex="0" aria-label="Takt ${bar.index + 1}"><rect class="measure-box" x="${x}" y="3" width="${size}" height="${d.height - 6}" rx="3" fill="transparent"/>`
        + `<text x="${x + 3}" y="${staffTop - 14}" class="measure-number">${String(bar.index + 1).padStart(2, '0')}</text>`;
      const acc = { right: new Map(), left: new Map() };
      if (signature) for (const h of ['right', 'left']) {
        graphic += `<g class="${styleFor(h)}">${meterGlyph(bar.num, x + 17, d[h] - 30)}${meterGlyph(bar.den, x + 17, d[h] - 10)}</g>`;
      }
      for (const h of wholeRests) graphic += `<g class="${styleFor(h)}">${rest(32, (start + end) / 2, d[h])}</g>`;
      columns.forEach(([tick, { ev, rests, notes }]) => {
        const at = positions.get(tick);
        const raw = ev?.raw ?? (bar.rawStart + (bar.rawEnd - bar.rawStart) * (tick - bar.start) / (bar.end - bar.start));
        graphic += `<g hidden data-anchor="${raw}" data-x="${at}"></g>`;
        if (ev) {
          graphic += `<g class="marker" data-tick="${tick}" hidden><rect class="highlight" x="${at - 14}" y="${staffTop - 7}" width="28" height="${d.left - staffTop + 14}" rx="5" opacity=".77"/></g>`;
        }
        for (const r of rests) graphic += `<g class="${styleFor(r.hand)}">${rest(r.len, at, d[r.hand])}</g>`;
        for (const h of ['right', 'left']) {
          const attacks = digits && (hand === 'both' || hand === h) ? attacksFor(notes, h) : [];
          const noteIndex = attacks.length === 1 ? attacks[0].fingerIndex : null;
          const stacked = attacks.length > 1;
          const digitTop = h === 'right' ? 14 : d.height - 6 - (attacks.length - 1) * fingeringStep;
          if (stacked) {
            graphic += `<g data-fingering-grip><rect class="fingering-stack-hit" aria-hidden="true" x="${at - COLUMN_GAP / 2}" y="${digitTop - 14}" width="${COLUMN_GAP}" height="${attacks.length * fingeringStep}" fill="transparent"/>`;
          }
          const voices = new Map();
          for (const note of notes) if (note.hand === h) {
            const len = note.end - tick;
            if (!voices.has(len)) voices.set(len, []);
            voices.get(len).push(note);
          }
          let voice = 0;
          for (const [len, ns] of voices) {
            const nx = at + Math.min(voice++, 2) * 4;
            const voiceEditable = noteIndex != null && ns.some(n => n.attack && n.fingerIndex === noteIndex);
            graphic += `<g class="notes ${styleFor(h)}${voiceEditable ? ' fingering-editable' : ''}" data-tick="${tick}" data-staff="${h}"${ns.some(n => n.attack) ? ' data-attack' : ''}${ns.some(n => !n.attack) ? ' data-continuation' : ''}${voiceEditable ? ` data-note="${noteIndex}" role="button" tabindex="0" aria-label="Fingersatz für diese Note ändern"` : ''}>`;
            graphic += chord(ns, len, h, nx, d[h], acc[h], stacked ? (pitch, x, y, width) => {
              const attack = attacks.find(n => n.pitch === pitch);
              if (!attack || !ns.includes(attack)) return '';
              return `<rect class="fingering-hit fingering-editable" data-note="${attack.fingerIndex}" data-fingering-pitch="${pitch}" role="button" tabindex="0" aria-label="Fingersatz für diese Note ändern" x="${x - width / 2}" y="${y - 4}" width="${width}" height="8" fill="transparent"/>`;
            } : null);
            if (voiceEditable) {
              const ys = ns.map(n => d[h] - (diatonic(n.pitch) - base[h]) * Y_STEP);
              graphic += `<rect class="fingering-hit" x="${nx - 16}" y="${Math.min(...ys) - 16}" width="32" height="${Math.max(...ys) - Math.min(...ys) + 32}" fill="transparent"/>`;
            }
            for (const n of ns) {
              const y = d[h] - (diatonic(n.pitch) - base[h]) * Y_STEP;
              if (n.tieFrom === 'bar') graphic += tie(x, nx - 6, y, 'in');
              else if (n.tieFrom !== null) graphic += tie(positions.get(n.tieFrom) + 6, nx - 6, y);
              if (n.tieOut) graphic += tie(nx + 6, end, y, 'out');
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
