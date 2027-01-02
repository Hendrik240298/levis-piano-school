(() => {
  const $ = id => document.getElementById(id);
  const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const demo = {
    ppq: 96, tempos: [{ tick: 0, us: 750000 }],
    notes: [
      [0, 1, [60]], [1, 1, [62]], [2, 1, [64]], [3, 1, [65]],
      [4, 2, [67]], [6, 2, [65]],
      [8, 1, [48]], [9, 1, [55]], [10, 2, [48]],
      [12, 2, [48, 60, 64]], [14, 2, [48, 60, 64]],
      [16, 1, [67]], [17, 1, [65]], [18, 1, [64]], [19, 1, [62]],
      [20, 1, [60]], [21, 1, [64]], [22, 1, [62]], [23, 1, [65]],
      [24, 1, [48]], [25, 1, [55]], [26, 1, [48]], [27, 1, [55]],
      [28, 1, [48, 60]], [29, 1, [62]], [30, 1, [55, 64]], [31, 1, [65]],
      [32, 2, [48, 60, 64]], [34, 2, [55, 62, 67]],
      [36, 1, [48, 60]], [37, 1, [55, 62]], [38, 2, [48, 60, 64]],
    ].flatMap(([start, length, pitches]) => pitches.map(pitch => ({ start: start * 96, end: (start + length) * 96, pitch }))),
  };
  const noteName = n => ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'H'][n % 12] + (Math.floor(n / 12) - 1);
  const clockLabel = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  const testKeys = new Map([['q', 48], ['w', 55], ['a', 60], ['s', 62], ['d', 64], ['f', 65], ['g', 67]]);
  const blackKeys = new Set([1, 3, 6, 8, 10]);
  const ports = new Map(), testHeld = new Map(), keys = new Map(), keyDigits = new Map();
  const confirmedMidi = new Set();
  const midiNotes = new Piano.MidiNotes();
  let midiChoice = 'all';
  const elScore = $('score');
  const hosted = document.documentElement.dataset.hosted === '1';
  const defaultProfile = PracticeProfiles.defaults;
  const main = elScore.closest('main');
  const practiceActive = () => !hosted || main.classList.contains('hosted-practice');
  let score, practice, timeline, fileName, importing = 0;
  const pieceCache = new Map();
  let record, practiceAccount, fingeringDigits = null, fingeringCustom = null, fingeringRequest = 0;
  let fingeringEnabled = false, setFingering = () => {};
  let hand = 'both', mode = defaultProfile.mode, page = 0, finished = false, feedback = 'waiting', last = '';
  let rows = [], rowByBar = [], drawnRowBreak, viewWidth = 0, effWidth = 0, zoom = 1, drawn;
  let view = defaultProfile.view, pace = defaultProfile.pace, viewBar = 0, stream;
  let split = defaultProfile.split, keysTop = defaultProfile.keysTop, draggingPanes = false;
  let userZoom = defaultProfile.zoom, paneContent = 0, baseCur = 1;
  let panning = false, panTimer = 0, panWait = null;
  let loop = null, picking = null, span;
  let atMs = 0, origin = 0, running = false, raf = 0;
  let tempoRate = defaultProfile.rate;
  let audio, audioSpan, audioPosition, listening = false, audioOffset = 0, listenRequest = 0;
  const EARLY_WINDOW_MS = 70;
  const FREE_SCROLL_NOISE_PX = 3;
  const PAN_SETTLE_MS = 160;
  // One diagnostics line per hidden/focus episode, not one per dropped stroke.
  let midiDropReason = '';
  let travel = null, travelStart = 0, travelRaf = 0, buffered = false;
  let waitTime = 0, waitRound = 0;
  let midiAccess = null, connecting = false;
  let lastKeys = '', lastCue = '';
  let lastMidiSignal = '';
  const target = () => practice.steps[practice.position];
  const canMatch = () => !picking && !panning && !!target();
  const shown = bar => view === 'scroll' ? bar === viewBar : rowByBar[bar] === page;
  const cursorBar = () => Piano.barAt(score, score.clock.toTick(atMs));
  const currentBar = () => mode === 'wait' && target() ? target().bar : Piano.barAt(score, score.clock.toTick(atMs));
  const rowFirst = () => rows[page][0].bar.index;
  const rowLast = () => rows[page].at(-1).bar.index;
  const rowBreak = () => view === 'page' ? loop?.first : undefined;

  function snapshot(position = atMs, exact = false) {
    const next = !exact && mode === 'wait' && !picking && !panning ? target() : null;
    const bar = next?.bar ?? Piano.barAt(score, score.clock.toTick(position));
    return { bar: bar + 1, positionMs: Math.floor(next ? score.clock.toMs(next.raw) : position),
      loop: loop ? [loop.first + 1, loop.last + 1] : null, hand, mode, pace, rate: tempoRate };
  }

  function checkpoint(position, exact = false) {
    if (hosted && practiceActive()) document.dispatchEvent(new CustomEvent('piano:checkpoint', { detail: snapshot(position, exact) }));
  }

  function drawKeyboard() {
    let low = 36, high = 96;
    for (const n of score.timed) {
      low = Math.min(low, Math.floor(n.pitch / 12) * 12);
      high = Math.min(127, Math.max(high, Math.ceil(n.pitch / 12) * 12));
    }
    let whites = '', sharps = '', labels = '', fingers = '', count = 0;
    for (let p = low; p <= high; p++) {
      if (blackKeys.has(p % 12)) {
        sharps += `<rect data-pitch="${p}" class="piano-key piano-black" x="${count * 24 - 7}" y="0" width="14" height="50" rx="2"/>`;
        fingers += `<text class="piano-finger is-black" data-digit="${p}" x="${count * 24}" y="44" text-anchor="middle"></text>`;
      } else {
        const x = count++ * 24;
        whites += `<rect data-pitch="${p}" class="piano-key piano-white" x="${x}" y="0" width="24" height="80" rx="2"/>`;
        fingers += `<text class="piano-finger" data-digit="${p}" x="${x + 12}" y="60" text-anchor="middle"></text>`;
        if (p % 12 === 0) labels += `<text class="piano-label" x="${x + 12}" y="71" text-anchor="middle">${noteName(p)}</text>`;
      }
    }
    $('keyboard').innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${count * 24} 80" preserveAspectRatio="none" role="img" aria-label="Klaviatur mit ${high - low + 1} Tasten">${whites}${sharps}${labels}${fingers}</svg>`;
    keys.clear();
    keyDigits.clear();
    for (const key of $('keyboard').querySelectorAll('rect[data-pitch]')) keys.set(Number(key.dataset.pitch), key);
    for (const digit of $('keyboard').querySelectorAll('text[data-digit]')) keyDigits.set(Number(digit.dataset.digit), digit);
    lastKeys = '';
    fitKeyboard();
  }

  // Keys keep the proportions of a real piano: their height follows the pane
  // width until the pane itself is the tighter limit, and the block is centred.
  function fitKeyboard() {
    const pane = $('pane-keys');
    const svg = $('keyboard').firstElementChild;
    if (!svg || !svg.viewBox) return;
    const box = svg.viewBox.baseVal;
    const width = pane.clientWidth;
    if (!width || !box.width) return;
    const byAspect = width * box.height / box.width;
    svg.style.height = `${Math.max(44, Math.floor(Math.min(pane.clientHeight, byAspect)))}px`;
  }

  function showKeys(notes) {
    const pitches = [...new Set(notes.map(note => note.pitch))].sort((a, b) => a - b);
    const down = new Set([...midiNotes.heldPitches(), ...testHeld.values()]);
    // The cue digit reaches the key via the timed index, whichever mode built the note.
    const fingers = new Map();
    if (fingeringDigits) for (const note of notes) {
      const at = note.fingerIndex ?? note.index;
      const digit = at == null ? null : fingeringDigits[at];
      if (!digit || !/^[1-5]$/.test(digit)) continue;
      if (!fingers.has(note.pitch)) fingers.set(note.pitch, digit);
      // A shared key cannot choose between different fingers. The score still
      // shows each hand's digit; a null stays ambiguous for this entire cue.
      else if (fingers.get(note.pitch) !== digit) fingers.set(note.pitch, null);
    }
    const signature = `${pitches.join(',')}:${[...down].join(',')}:${JSON.stringify([...fingers])}`;
    if (signature === lastKeys) return;
    lastKeys = signature;
    for (const [pitch, key] of keys) {
      key.classList.toggle('is-target', pitches.includes(pitch));
      key.classList.toggle('is-down', down.has(pitch));
    }
    for (const [pitch, digit] of keyDigits) text(digit, fingers.get(pitch) ?? '');
    text($('key-names'), pitches.length ? pitches.map(noteName).join(' · ') : '—');
  }

  // Notation sizing: the automatic base fits the staff system into the pane
  // height and keeps roughly four bars side by side (width cap), so notes and
  // keys keep sane proportions at any split. A two-finger pinch multiplies
  // that base; the result is clamped to the height fit so notation is never
  // cut off. All stream coordinates stay in unscaled engraving units, so
  // scrolling and anchors are unaffected.
  function paneHeightFit(available) {
    return available > 0 && stream.d.height > 0 ? available / stream.d.height : 1;
  }
  function fitScoreZoom(target) {
    return Math.min(paneHeightFit(paneContent), Math.max(0.3, Math.min(2.6, target)));
  }
  function baseZoom(available) {
    if (!(available > 0) || !(stream.d.height > 0)) return 1;
    const avgExtent = stream.end / Math.max(1, score.bars.length);
    const targetBars = Math.max(2, Math.min(6, Math.round(viewWidth / 300)));
    const widthCap = viewWidth / Math.max(1, targetBars * avgExtent);
    return Math.min(paneHeightFit(available), widthCap);
  }

  function layout(bar, syncPan = true) {
    // A native scroll offset can change before its scroll event is delivered.
    // Capture it against the old engraving, before replacing the scroller.
    if (syncPan && commitPan()) bar = cursorBar();
    const css = getComputedStyle(elScore);
    // Keep measure navigation usable while the staff is hidden from view.
    const w = paneScore.hidden ? panes.clientWidth : elScore.clientWidth;
    const h = paneScore.hidden ? Math.max(118, (panes.clientHeight - divider.offsetHeight) * split) : elScore.clientHeight;
    viewWidth = w - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    paneContent = h - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
    baseCur = baseZoom(paneContent);
    zoom = fitScoreZoom(baseCur * userZoom);
    effWidth = Math.max(180, Math.floor(viewWidth / zoom));
    drawnRowBreak = rowBreak();
    rows = Engraver.systems(score, effWidth, drawnRowBreak);
    rowByBar = [];
    rows.forEach((row, i) => row.forEach(({ bar: b }) => { rowByBar[b.index] = i; }));
    viewBar = bar;
    page = rowByBar[bar];
    draw();
  }

  function draw() {
    cancelPan();
    if (view === 'scroll') {
      const { d } = stream;
      elScore.innerHTML = `<div class="stream-score" style="height:${Math.round(d.height * zoom)}px"><div class="zoomer zoom-stream" style="width:${effWidth}px;height:${d.height}px;transform:scale(${zoom})">${Engraver.backdrop(stream, effWidth, hand)}<div class="stream-pan" tabindex="0" aria-label="Notenzeile horizontal verschieben"><div class="stream-track" style="width:${effWidth + stream.end - stream.start}px;height:${d.height}px"><div class="stream-strip"></div></div></div><div class="stream-guide" style="top:${d.right - 48}px;height:${d.left - d.right + 56}px" aria-hidden="true"></div></div></div>`;
    } else elScore.innerHTML = `<div class="page-score" style="height:${Math.round(stream.d.height * zoom)}px"><div class="zoomer zoom-page" style="width:${effWidth}px;height:${stream.d.height}px;transform:scale(${zoom})">${Engraver.row(rows[page], score, effWidth, hand, null, fingeringDigits, fingeringCustom)}</div></div>`;
    drawn = {
      cursor: elScore.querySelector('.tempo-cursor, .stream-guide'), line: elScore.querySelector('.zoom-page') ?? elScore.firstElementChild,
      strip: elScore.querySelector('.stream-strip'), scroller: elScore.querySelector('.stream-pan'),
      stream, knownLeft: 0, panDrift: 0, lastNudge: -Infinity,
    };
    if (drawn.scroller) {
      const scroller = drawn.scroller;
      scroller.addEventListener('scroll', readPan, { passive: true });
      scroller.addEventListener('scrollend', e => {
        if (e.currentTarget === drawn?.scroller) settlePan();
      });
      mountStrip();
    } else {
      drawn.line.classList.toggle('can-swipe', drawn.line.scrollWidth <= drawn.line.clientWidth + 1);
      indexNotations();
    }
    updateNavigation();
  }

  function mountStrip() {
    drawn.first = Math.max(0, viewBar - 7);
    drawn.last = Math.min(score.bars.length - 1, viewBar + 7);
    drawn.offset = stream.states[drawn.first].offset;
    drawn.strip.style.left = `${effWidth / 2 + drawn.offset - stream.start}px`;
    drawn.strip.innerHTML = Engraver.strip(stream, score, drawn.first, drawn.last, hand);
    indexNotations();
  }

  function indexNotations() {
    const measures = [...elScore.querySelectorAll('.measure-hit')];
    const anchors = new Map(measures.map(node => {
      const bar = score.bars[Number(node.dataset.bar)];
      const points = [{ tick: bar.rawStart, x: Number(node.dataset.xStart) }];
      for (const anchor of node.querySelectorAll('[data-anchor]')) {
        const raw = Number(anchor.dataset.anchor), prior = points.at(-1);
        if (raw > prior.tick) points.push({ tick: raw, x: Number(anchor.dataset.x) });
        else if (raw === prior.tick) prior.x = Number(anchor.dataset.x);
      }
      points.push({ tick: bar.rawEnd, x: Number(node.dataset.xEnd) });
      return [bar.index, points];
    }));
    Object.assign(drawn, { measures, anchors,
      markers: [...elScore.querySelectorAll('.marker')], notes: [...elScore.querySelectorAll('.notes')],
    });
    for (const el of [...drawn.markers, ...drawn.notes]) el.dataset.bar = el.closest('[data-bar]').dataset.bar;
    lastCue = '';
    paintRange();
  }

  function updateNavigation() {
    const scroll = view === 'scroll';
    text($('page-label'), scroll ? `Takt ${viewBar + 1}` : rowFirst() === rowLast() ? `Takt ${rowFirst() + 1}` : `Takt ${rowFirst() + 1}–${rowLast() + 1}`);
    $('page-label').hidden = scroll; // the bar field right beside it already shows the number
    $('prev').disabled = scroll ? viewBar === 0 : page === 0;
    $('next').disabled = scroll ? viewBar === score.bars.length - 1 : page === rows.length - 1;
    for (const [id, label] of [['prev', scroll ? 'Vorheriger Takt' : 'Vorherige Zeile'], ['next', scroll ? 'Nächster Takt' : 'Nächste Zeile']]) {
      $(id).setAttribute('aria-label', label);
      $(id).title = label;
    }
  }

  function showBar(bar) {
    if (shown(bar)) return;
    viewBar = bar;
    page = rowByBar[bar];
    if (drawn.strip) {
      if (bar < drawn.first + (drawn.first ? 4 : 0)
        || bar > drawn.last - (drawn.last === score.bars.length - 1 ? 0 : 4)) mountStrip();
      updateNavigation();
    } else draw();
  }

  function cancelPan() {
    clearTimeout(panTimer);
    panTimer = 0;
    panning = false;
    panWait = null;
    if (drawn) drawn.panDrift = 0;
  }

  function clearPracticeInput() {
    practice?.clearInput();
    buffered = false;
    if (panWait) panWait.ready = panWait.buffered = false;
  }

  function schedulePanEnd() {
    clearTimeout(panTimer);
    panTimer = setTimeout(settlePan, PAN_SETTLE_MS);
  }

  function samplePan(scroller = drawn?.scroller) {
    if (!scroller || scroller !== drawn?.scroller || drawn.stream !== stream
      || !practiceActive() || paneScore.hidden || view !== 'scroll') return;
    const left = scroller.scrollLeft;
    const delta = left - drawn.knownLeft;
    if (Math.abs(delta) < 0.5) return;
    drawn.knownLeft = left;
    // At Free pace the visual cursor can trail behind accepted cues. A tiny
    // displacement must not turn its position into a seek that replays them.
    if (!panning && mode === 'wait' && pace === 'free' && !picking) {
      const now = performance.now();
      // Follow can repaint scrollLeft between user increments. Keep the
      // gesture's signed movement separately, without counting our own writes.
      drawn.panDrift = now - drawn.lastNudge < PAN_SETTLE_MS ? drawn.panDrift + delta : delta;
      drawn.lastNudge = now;
      if (Math.abs(drawn.panDrift) < FREE_SCROLL_NOISE_PX) return;
    }
    if (!panning) {
      panning = true;
      const cue = mode === 'wait' && !picking ? target() : null;
      if (cue) {
        const cueMs = score.clock.toMs(cue.raw);
        // A trailing rest targets the *next* occurrence of the first cue.
        panWait = { practice, cueMs, wraps: !!loop && atMs > cueMs,
          due: travel ? travelStart + travel.duration : -Infinity, buffered, ready: false };
      }
      stop(false);
      finished = false;
      feedback = 'waiting';
    }
    const position = Math.max(stream.start, Math.min(stream.end, stream.start + left));
    const bar = stream.barAtPosition(position);
    showBar(bar);
    const tick = Piano.project(drawn.anchors.get(bar), position - drawn.offset, 'x', 'tick');
    atMs = score.clock.toMs(tick);
    drawn.strip.style.transform = '';
    suppressTapUntil = performance.now() + 300;
    return true;
  }

  function trackPan(scroller) {
    if (!samplePan(scroller)) return false;
    schedulePanEnd();
    return true;
  }

  function readPan(e) {
    if (trackPan(e.currentTarget)) paint();
  }

  function commitPan() {
    samplePan();
    if (!panning) return;
    const attempt = panWait;
    cancelPan();
    if (mode === 'wait' && !picking) reseedWait(cursorBar(), true, true, 'scrub', attempt);
    if (!picking) checkpoint();
    return true;
  }

  function settlePan() {
    if (commitPan()) paint();
  }

  function reveal(x) {
    const line = drawn.line;
    if (line.scrollWidth <= line.clientWidth) return;
    if (x > line.scrollLeft + line.clientWidth - 26) line.scrollLeft = x - line.clientWidth * .65;
    else if (x < line.scrollLeft + 10) line.scrollLeft = Math.max(0, x - 25);
  }

  function showCursor(bar, tick, visible) {
    const points = drawn.anchors.get(bar);
    drawn.cursor.toggleAttribute('hidden', !visible || !points);
    if ((!visible && !drawn.strip) || !points) return;
    const x = Piano.project(points, tick, 'tick', 'x');
    if (drawn.strip) {
      if (panning) return;
      const position = drawn.offset + x - stream.start;
      if (Math.abs(drawn.scroller.scrollLeft - position) >= 0.5) drawn.scroller.scrollLeft = position;
      drawn.knownLeft = drawn.scroller.scrollLeft;
      drawn.strip.style.transform = `translateX(${drawn.knownLeft - position}px)`;
      return;
    }
    drawn.cursor.setAttribute('x1', x);
    drawn.cursor.setAttribute('x2', x);
    reveal(x);
  }

  function paintCue(notes, step) {
    const highlights = new Set(notes.map(n => `${n.bar}:${n.tick}:${n.hand}`));
    const cue = `${mode}:${step?.bar}:${step?.tick}:${[...highlights].join(',')}`;
    if (cue !== lastCue) {
      lastCue = cue;
      for (const mark of drawn.markers) {
        const visible = step && Number(mark.dataset.bar) === step.bar && Number(mark.dataset.tick) === step.tick;
        mark.toggleAttribute('hidden', !visible);

      }
      for (const note of drawn.notes) note.classList.toggle('active', note.hasAttribute('data-attack') && highlights.has(`${note.dataset.bar}:${note.dataset.tick}:${note.dataset.staff}`));
    }
    showKeys(notes);
  }

  function paint() {
    let hint = '', count = '', progress = 0, max = 1;
    const tick = score.clock.toTick(atMs);
    const bar = Piano.barAt(score, tick);
    text($('bpm'), `${Math.round(score.clock.bpmAt(tick) * (mode === 'tempo' ? tempoRate : 1))} BPM`);
    if (mode === 'tempo') {
      showCursor(bar, tick, !picking);
      paintCue(picking || finished ? [] : timeline.at(atMs));
      hint = finished ? 'Am Ende angekommen.' : running ? 'Läuft im MIDI-Tempo.' : 'Starten und im Tempo mitspielen.';
      max = Math.max(1, span.end - span.start);
      progress = Math.max(0, Math.min(max, atMs - span.start));
      count = `${clockLabel(progress)} / ${clockLabel(max)}`;
    } else {
      const step = target();
      const guided = canMatch();
      const visible = guided && drawn.anchors.has(step.bar);
      const notes = guided ? step.notes.filter(n => hand === 'both' || n.hand === hand).map(n => ({ ...n, tick: step.tick, bar: step.bar })) : [];
      showCursor(bar, tick, !picking && !!(guided || finished || travel || panning));
      paintCue(notes, visible ? step : null);
      hint = finished ? 'Geschafft. Du bist am Ende.' : travel && !step ? 'Der Zeiger läuft bis zur letzten Note.' : !guided ? 'Hier gibt es keine Spielstelle für den gewählten Bereich.'
        : feedback === 'wrong' ? 'Diese Taste gehört nicht dazu. Spiel die markierte Note – Extratasten stören nicht.'
        : feedback === 'early' ? (travel ? 'Zu früh. Warte, bis der Zeiger da ist.' : 'Jetzt: Schlag die markierten Tasten noch einmal an.')
        : travel ? (pace === 'free' ? 'Du kannst auch vor dem Zeiger spielen.' : 'Spiel, wenn der Zeiger die Markierung erreicht.')
        : step.pitches.length > 1 ? 'Jetzt: Spiel die markierten Noten gleichzeitig.' : 'Jetzt: Spiel die markierte Note.';
      max = Math.max(1, practice.steps.length);
      progress = practice.position;
      count = `${progress} / ${practice.steps.length}`;
    }
    $('locator').dataset.state = finished ? 'done' : feedback;
    text($('hint'), picking ? 'Wähle die beiden Grenzen der Schleife.' : panning ? 'Position in der Notenzeile wählen.' : hint);
    text($('last'), last ? `Zuletzt: ${last}` : '');
    $('progress').setAttribute('aria-label', mode === 'tempo' ? 'Zeit im Übebereich' : 'Position im Übebereich');
    $('progress').max = max;
    $('progress').value = progress;
    text($('count'), count);
    paintLocator(bar);
  }

  function paintLocator(bar) {
    const value = String(bar + 1);
    if ($('bar-slider').value !== value) $('bar-slider').value = value;
    if (document.activeElement !== $('bar-number') && $('bar-number').value !== value) $('bar-number').value = value;
    text($('bar-touch'), value);
  }

  function paintTransport() {
    $('play').hidden = mode === 'wait';
    $('play').disabled = !!picking;
    $('play-mini').hidden = mode !== 'tempo';
    $('play-mini').disabled = !!picking;
    $('tempo-tools').hidden = mode === 'wait';
    $('pace-tools').hidden = mode === 'tempo';
    $('listen').disabled = !!picking;
    $('listen').setAttribute('aria-pressed', String(listening));
    text($('listen'), listening ? 'Anhören stoppen' : 'Anhören');

    const label = running ? 'Pause' : 'Start';
    text($('play-label'), label);
    const icon = running ? 'M7 5v10m6-10v10' : 'm7 4 9 6-9 6Z';
    $('play-icon').setAttribute('d', icon);
    $('play-mini').setAttribute('aria-label', label);
    $('play-mini').title = label;
    $('play-mini-icon').setAttribute('d', icon);
    $('play-mini').classList.toggle('running', running);
    const resetLabel = loop ? 'Zum Loop-Anfang' : 'Von vorn';
    $('reset').setAttribute('aria-label', resetLabel);
    $('reset').title = resetLabel;
  }

  // Practice input resets are the missing evidence when a held chord stalls:
  // what triggered the reset, which cue it hit, and whether held attacks survived.
  function diagnoseReset(from, prior, adopted) {
    const cue = prior?.steps?.[prior.position];
    const next = practice?.steps[practice.position];
    document.dispatchEvent(new CustomEvent('piano:diagnostic', { detail: { type: 'wait-reset', detail: {
      from, adopted, bar: cue?.bar ?? null, tick: cue?.tick ?? null,
      nextBar: next?.bar ?? null, nextTick: next?.tick ?? null, cursorMs: Math.round(atMs),
      fresh: prior?.fresh.size ?? 0, holding: prior?.holding.size ?? 0,
    } } }));
  }

  function reseedWait(bar, exact = false, animate = true, origin = 'reseed', attempt = null) {
    cancelTravel();
    waitRound = 0;
    const steps = Piano.stepsFor(score, hand).filter(step => !loop || (step.bar >= loop.first && step.bar <= loop.last));
    const tick = score.clock.toTick(atMs);
    let index = steps.findIndex(step => exact ? step.raw + 0.00001 >= tick : step.bar >= bar);
    if (exact && mode === 'wait' && index < 0 && steps.length && loop && atMs < span.end) {
      // The trailing rest belongs to this loop; the next attack belongs to its next round.
      index = 0;
      waitRound = 1;
    }
    const prior = practice, next = index < 0 ? steps.length : index;
    practice = new Piano.Practice(steps, next);
    // Only a scrub can preserve input. A new score, seek, or mode change
    // may have identical cue shapes but starts a fresh attempt.
    const adopted = !!attempt && attempt.practice === prior && next < steps.length && prior.position === next
      && attempt.wraps === (waitRound > 0)
      && prior.steps.length === steps.length
      && prior.steps.every((step, i) => step.bar === steps[i].bar && step.tick === steps[i].tick
        && step.pitches.join() === steps[i].pitches.join());
    if (adopted) practice.adoptInput(prior);
    // Record discarded input as well as a scrub that rewinds credited progress.
    if (mode === 'wait' && !picking && prior && (prior.fresh.size || prior.queued || attempt?.ready
      || (attempt && next < prior.position)))
      diagnoseReset(origin, prior, adopted);
    if (!exact && mode === 'wait' && target()) atMs = score.clock.toMs(target().raw);
    waitTime = atMs;
    const cue = target();
    const needsTravel = animate && exact && mode === 'wait' && cue && (waitRound || tick + 0.00001 < cue.raw);
    const creditAtSettle = adopted && (attempt.ready ? pace === 'free' || !needsTravel : attempt.buffered && !needsTravel);
    if (creditAtSettle) {
      // The complete on-time chord was already proven while moving. Note-off
      // updates the held keys, but must not undo that completed attack.
      const settled = attempt.ready ? practice.advance(cue) : practice.confirmBuffered();
      if (settled === 'advance' || settled === 'done') {
        waitAnswer(settled, performance.now());
        return;
      }
    }
    if (needsTravel) {
      followTarget(performance.now());
      if (adopted) {
        buffered = attempt.buffered || attempt.ready;
        // Even a chord completed on time must wait if the cursor is rewound
        // before settle. Reuse the normal timed latch, including after note-off.
        if (attempt.ready) practice.queued = practice.position;
      }
    }
  }

  function stop(parkWait = true) {
    listenRequest++;
    if (listening) audio.stop();
    listening = false;
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (travel) {
      cancelTravel();
      if (parkWait && mode === 'wait' && target()) atMs = score.clock.toMs(target().raw);
      waitRound = 0;
      waitTime = atMs;
    }
    paintTransport();
  }

  function seek(bar, alignWait = false, exact = false) {
    cancelPan();
    stop();
    atMs = score.clock.toMs(score.bars[bar].rawStart);
    reseedWait(bar, exact, true, 'seek');
    finished = false;
    feedback = 'waiting';
    const displayBar = !exact && (alignWait || view === 'scroll') && mode === 'wait' && target() ? target().bar : bar;
    if (rowBreak() !== drawnRowBreak) layout(displayBar, false);
    else showBar(displayBar);
    paint();
    checkpoint();
  }

  function tempoPosition(now, range = span) {
    const elapsed = listening ? audioOffset + audio.elapsed() : now - origin;
    return Piano.tempoFrame(elapsed, listening ? audioSpan : range, !!loop, tempoRate);
  }

  function sampleTempo(now) {
    const pos = tempoPosition(now);
    if (listening) audioPosition = pos.ms;
    // Let the reference ring out without moving the notation past the last bar.
    atMs = Math.min(pos.ms, span.end);
    finished = pos.ended;
    showBar(Piano.barAt(score, score.clock.toTick(atMs)));
  }

  function frame(now) {
    if (trackPan()) { paint(); return; }
    sampleTempo(now);
    if (finished) stop(); else raf = requestAnimationFrame(frame);
    paint();
  }

  function toggleTransport() {
    if (running) {
      const wasListening = listening;
      if (!commitPan()) {
        sampleTempo(performance.now());
        stop();
        if (!wasListening) checkpoint();
      }
      paint();
      return;
    }
    if (mode !== 'tempo' || picking) return;
    commitPan();
    ++listenRequest;
    startTempo(false);
  }

  function referenceSpan() {
    if (loop) return span;
    const end = score.timed.reduce((end, note) => hand === 'both' || hand === note.hand
      ? Math.max(end, note.soundEnd ?? note.end) : end, span.end);
    return { start: span.start, end };
  }

  function startAudio(position, range = referenceSpan()) {
    audioSpan = range;
    audioPosition = Math.min(position, range.end);
    audioOffset = (audioPosition - range.start) / tempoRate;
    audio.start({ notes: score.timed, span: range, position: audioPosition, rate: tempoRate, loop: !!loop, hand });
  }

  function showAudioError(error) {
    const message = String(error?.message ?? error);
    $('audio-error').hidden = false;
    text($('audio-error'), `Anhören nicht möglich: ${message}. Zum Wiederholen erneut „Anhören“ wählen.`);
    if (hosted) document.dispatchEvent(new CustomEvent('piano:diagnostic', { detail: { type: 'audio', message: message.slice(0, 300) } }));
  }

  function restartAudio() {
    try { startAudio(audioPosition); }
    catch (error) {
      stop();
      showAudioError(error);
    }
  }

  function startTempo(withAudio) {
    cancelPan();
    const range = withAudio ? referenceSpan() : span;
    if (atMs < range.start || atMs >= range.end - 0.00001 || (withAudio && finished && atMs >= span.end - 0.00001)) atMs = range.start;
    finished = false; feedback = 'waiting';
    const now = performance.now();
    origin = Piano.tempoOrigin(now, atMs, span, tempoRate);
    if (withAudio) startAudio(atMs, range);
    listening = withAudio;
    running = true;
    paintTransport();
    frame(now);
  }
  $('play').addEventListener('click', toggleTransport);
  $('play-mini').addEventListener('click', toggleTransport);
  $('listen').addEventListener('click', async () => {
    if (!score || picking) return;
    if (listening) { stop(); paint(); return; }
    let request = ++listenRequest;
    $('audio-error').hidden = true;
    try {
      audio ??= new ReferenceAudio();
      await audio.prepare();
      if (request !== listenRequest) return;
      stop(false);
      request = listenRequest;
      mode = 'tempo';
      for (const button of document.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
      startTempo(true);
      paintProfile();
    } catch (error) {
      if (request !== listenRequest) return;
      audio?.stop();
      showAudioError(error);
      if (drawn) paint();
    }
  });

  for (const button of document.querySelectorAll('[data-rate]')) button.addEventListener('click', () => {
    const next = Number(button.dataset.rate);
    if (next === tempoRate || mode !== 'tempo') return;
    const wasListening = listening;
    if (running) {
      const now = performance.now();
      sampleTempo(now);
      if (finished) stop();
      else origin = Piano.tempoOrigin(now, atMs, span, next);
    }
    tempoRate = next;
    if (listening) restartAudio();
    for (const b of document.querySelectorAll('[data-rate]')) b.setAttribute('aria-pressed', String(b === button));
    paint();
    if (!wasListening) checkpoint();
    paintProfile();
  });

  function paintRange() {
    for (const measure of drawn.measures) {
      const bar = Number(measure.dataset.bar);
      measure.classList.toggle('is-loop', !!loop && bar >= loop.first && bar <= loop.last);
      measure.classList.toggle('is-picked', picking?.first === bar);
    }
  }

  function syncRange() {
    span = Piano.spanFor(score, loop?.first ?? 0, loop?.last ?? score.bars.length - 1);
    $('loop').setAttribute('aria-pressed', String(!!loop));
    $('loop-tools').hidden = !loop;
    $('loop-pick').setAttribute('aria-pressed', String(!!picking));
    text($('loop-pick'), picking ? 'Auswahl abbrechen' : 'Im Notenblatt wählen');
    if (loop) {
      for (const [id, bar] of [['loop-from', loop.first], ['loop-to', loop.last]]) {
        $(id).max = score.bars.length;
        $(id).value = bar + 1;
        text($(`${id}-touch`), bar + 1);
      }
    }
    text($('loop-message'), !picking ? (loop ? 'Der Bereich wird wiederholt.' : '')
      : picking.first === null ? 'Tippe auf den ersten Takt.' : `Start: Takt ${picking.first + 1}. Tippe auf den letzten Takt.`);
    paintTransport();
    if (drawn) paintRange();
  }

  function setRange(a, b) {
    loop = { first: Math.min(a, b), last: Math.max(a, b) };
    picking = null;
    syncRange();
    seek(loop.first, true);
  }
  $('loop').addEventListener('click', () => {
    if (!loop) { setRange(rowFirst(), rowLast()); return; }
    const bar = currentBar();
    loop = picking = null;
    syncRange();
    seek(bar, true);
  });
  function togglePick() {
    stop();
    picking = picking ? null : { first: null };
    if (!picking) showBar(currentBar());
    syncRange(); paint();
  }
  $('loop-pick').addEventListener('click', togglePick);
  function setLoopBoundary(field, value) {
    if (!loop) return;
    const n = Number(value);
    const bar = value && Number.isFinite(n) ? Math.min(score.bars.length - 1, Math.max(0, Math.trunc(n) - 1)) : loop[field];
    if (field === 'first') setRange(bar, Math.max(bar, loop.last));
    else setRange(Math.min(bar, loop.first), bar);
  }
  for (const [id, field] of [['loop-from', 'first'], ['loop-to', 'last']]) {
    $(id).addEventListener('change', e => setLoopBoundary(field, e.target.value));
  }

  function openScore(name, next, resume, fromCatalogue = null) {
    stop();
    if (usingProfile) setProfileValues(chosenProfile());
    score = next;
    record = fromCatalogue;
    fingeringDigits = null;
    fingeringCustom = null;
    fingeringEnabled = false;
    fingeringRequest++;
    $('fingering').setAttribute('aria-pressed', 'false');
    $('fingering').title = 'Fingersatz-Vorschläge einblenden';
    $('fingering').disabled = false;
    $('fingering-status').hidden = true;
    stream = Engraver.stream(score);
    fileName = name;
    hand = 'both'; loop = picking = drawn = null;
    atMs = 0; finished = false; feedback = 'waiting'; last = '';
    if (resume) {
      hand = resume.hand;
      mode = resume.mode;
      pace = resume.pace;
      tempoRate = resume.rate;
      if (resume.loop && resume.loop[1] <= score.bars.length) loop = { first: resume.loop[0] - 1, last: resume.loop[1] - 1 };
      const bar = score.bars[Math.min(resume.bar, score.bars.length) - 1];
      atMs = Math.max(score.clock.toMs(bar.rawStart), Math.min(score.clock.toMs(bar.rawEnd), resume.positionMs));
    }
    timeline = Piano.makeTimeline(score, hand);
    syncChoices({ hand, mode, pace, rate: tempoRate, view });
    $('piece-title').textContent = name || 'Fünf Finger';
    const { num, den } = score.bars[0];
    $('piece-meta').textContent = `${score.bars.length} ${score.bars.length === 1 ? 'Takt' : 'Takte'} · ${num}/${den}${name ? ' · vereinfachte Notation' : ' · zum Ausprobieren'}`;
    $('demo').hidden = !name || hosted;
    $('drawer-aux').hidden = !!name;
    $('file-error').hidden = true;
    $('audio-error').hidden = true;
    $('bar-slider').max = score.bars.length;
    $('bar-slider').disabled = score.bars.length === 1;
    $('bar-number').max = score.bars.length;
    $('bar-number').value = 1;
    text($('bar-total'), `/ ${score.bars.length}`);
    drawKeyboard();
    syncRange();
    reseedWait(cursorBar(), !!resume, true, 'open');
    // Keep restore idle until the user actually plays. The next attack is the saved position.
    cancelTravel();
    layout(mode === 'wait' && target() ? target().bar : cursorBar());
    paint();
    paintProfile();
    if (chosenProfile().fingering) setFingering(true, true);
  }

  function cancelTravel() {
    if (travelRaf) cancelAnimationFrame(travelRaf);
    travel = null;
    travelRaf = 0;
    buffered = false;
  }

  function queueTravel() {
    if (travelRaf) return;
    travelRaf = requestAnimationFrame(now => {
      travelRaf = 0;
      if (!trackPan()) updateTravel(now);
      paint();
    });
  }

  function followTarget(when) {
    const next = score.clock.toMs(target().raw) + (loop ? waitRound * (span.end - span.start) : 0);
    travel = Piano.followLeg(waitTime, next, loop ? span : null);
    travelStart = when;
    buffered = false;
    queueTravel();
  }

  function waitAnswer(result, when) {
    const wraps = result === 'done' && !!loop;
    if (wraps) { practice.position = 0; waitRound++; }
    if (result === 'advance' || wraps) {
      if (wraps && pace === 'free') {
        // A new Free repetition is playable now; show its first cue on both
        // the score and keys. Timed Wait still travels through the loop rests.
        cancelTravel();
        atMs = score.clock.toMs(target().raw);
        waitTime = atMs + waitRound * (span.end - span.start);
        showBar(target().bar);
      } else followTarget(when);
      feedback = 'waiting';
    } else if (result === 'done') {
      if (!travel) { feedback = 'done'; finished = true; }
      buffered = false;
    } else if (result && !(result === 'waiting' && feedback === 'early')) feedback = result;
  }

  function updateTravel(now, followDisplay = true) {
    if (!travel) return 0;
    const pos = Piano.waitFrame(now - travelStart, travel);
    atMs = pos.ms;
    waitTime = travel.to - pos.remaining;
    if (pos.remaining > 0) {
      if (followDisplay) showBar(cursorBar());
      queueTravel();
      return pos.remaining;
    }
    const due = travelStart + travel.duration;
    const pending = buffered;
    cancelTravel();
    const step = target();
    if (followDisplay) showBar(step ? step.bar : cursorBar());
    if (!step) { feedback = 'done'; finished = true; return 0; }
    if (pending) {
      const result = practice.confirmBuffered();
      waitAnswer(result, due);
      if (result === 'advance' || result === 'done') checkpoint();
      if (travel) return updateTravel(now, followDisplay);
    }
    return 0;
  }

  function receive(data, source) {
    if (!practiceActive() || data.length < 3) return;
    const fromMidi = source.startsWith('midi:');
    if (fromMidi) {
      // Web MIDI can deliver the same hardware message to several open tabs, and
      // a hidden or unfocused page must not count it. A silently dropped attack
      // is invisible in the practice log, so say so once per drop episode.
      if (document.hidden || !document.hasFocus()) {
        const reason = document.hidden ? 'hidden' : 'focus';
        if (reason !== midiDropReason) {
          midiDropReason = reason;
          document.dispatchEvent(new CustomEvent('piano:diagnostic', { detail: { type: 'midi-drop', detail: {
            reason, status: data[0], pitch: data[1], port: source.slice('midi:'.length),
          } } }));
        }
        return;
      }
      midiDropReason = '';
      if (midiChoice !== 'all' && source !== `midi:${midiChoice}`) return;
    }
    const kind = data[0] & 0xf0, channel = data[0] & 15;
    const attack = kind === 0x90 && data[2] > 0;
    if (fromMidi && attack) {
      const id = source.slice('midi:'.length);
      if (!confirmedMidi.has(id)) {
        confirmedMidi.add(id);
        paintMidiConnection();
      }
    }
    const now = performance.now();
    const events = fromMidi ? midiNotes.route(data, source, now) : [{ data, source }];
    if (!events.length) return;
    trackPan();
    let result = null;
    const matched = hosted && fromMidi ? new Map() : null;
    // A scroll correction in motion keeps its cue: attacks struck while the
    // notation is still moving are recorded for that cue (never advancing), and
    // a correction settling on the same cue adopts them as its own input.
    if (mode === 'wait' && !picking && target()) {
      // Rewinding during a scrub cannot make the rest disappear, and a
      // forward correction cannot make an originally early attack on time.
      const remaining = panWait ? Math.max(0, panWait.due - now, panWait.cueMs - atMs
        + (panWait.wraps ? span.end - span.start : 0)) : updateTravel(now);
      for (const event of events) if (target()) {
        const bar = target().bar + 1;
        const position = Math.round(atMs);
        const status = event.data[0] & 0xf0;
        if (status === 0xb0 && (event.data[1] === 120 || event.data[1] === 123)) {
          buffered = false;
          if (panWait) panWait.ready = panWait.buffered = false;
        }
        // What the app demanded at this instant; the evidence that lets a
        // later review tell a player's wrong note from a matcher bug.
        const expected = status === 0x90 && event.data[2] > 0 ? target().pitches.slice() : null;
        result = practice.message(event.data, event.source, !panning && (pace === 'free' || remaining === 0));
        matched?.set(event, { bar, result, position, expected });
        if (result === 'early') {
          // A correct overlapping attack is remembered until the cue, even if both keys are released meanwhile.
          const eligible = remaining <= EARLY_WINDOW_MS || practice.hasLegatoOverlap();
          if (panWait) {
            panWait.ready ||= pace === 'free' || remaining === 0;
            panWait.buffered ||= eligible;
            feedback = panWait.ready || panWait.buffered ? 'waiting' : 'early';
          } else {
            buffered ||= eligible;
            feedback = buffered ? 'waiting' : 'early';
          }
        } else waitAnswer(result, now);
      }
    }
    if (matched) {
      const observed = { bar: cursorBar() + 1, result: null, position: mode === 'tempo' && running ? Math.round(atMs) : null, expected: null };
      const logged = events.map(event => ({ data: event.data, ...(matched.get(event) || observed) }));
      document.dispatchEvent(new CustomEvent('piano:midi-practice', { detail: { now, logged, state: snapshot() } }));
    }
    const expected = mode === 'wait' && canMatch() ? target().pitches : [];
    const diag = Piano.midiDiagnostic(data, channel, expected, hand === 'both' ? ['left', 'right'] : [hand]);
    if (attack) {
      if (mode !== 'wait' || picking || panning) diag.reason = 'empfangen';
      else if (result === 'advance' || result === 'done') diag.reason = 'angenommen';
      else if (result === 'wrong') diag.reason = 'nicht erwartet';
      else if (result === 'early') diag.reason = buffered ? 'erkannt · wartet auf den Einsatz' : 'noch zu früh';
      else if (result === 'waiting' && diag.reason === 'erkannt') diag.reason = 'erkannt · Anschlag noch nicht vollständig';
    }
    if (attack) last = `${diag.label} · ${diag.reason}`;
    paint();
  }

  function choosePage(to) {
    if (to < 0 || to >= rows.length) return;
    const bar = rows[to][0].bar.index;
    if (picking) browseBar(bar);
    else seek(bar);
  }
  function navigate(delta) {
    if (view === 'page') { choosePage(page + delta); return; }
    const bar = viewBar + delta;
    if (bar < 0 || bar >= score.bars.length) return;
    if (picking) browseBar(bar);
    else seek(bar);
  }
  function browseBar(bar) {
    cancelPan();
    atMs = score.clock.toMs(score.bars[bar].rawStart);
    showBar(bar); paint();
  }
  $('prev').addEventListener('click', () => navigate(-1));
  $('next').addEventListener('click', () => navigate(1));
  function jumpToBar(value) {
    const bar = Piano.barNumber(value, score.bars.length);
    if (bar === null) return;
    if (picking) browseBar(bar);
    else seek(bar, false, true);
  }
  $('bar-slider').addEventListener('input', e => jumpToBar(e.target.value));
  function commitBarNumber(input) {
    const bar = Piano.barNumber(input.value, score.bars.length);
    input.value = (bar ?? (picking ? viewBar : cursorBar())) + 1;
    if (bar !== null) jumpToBar(input.value);
  }
  let committingBar = false;
  $('bar-number').addEventListener('change', e => {
    if (!committingBar) commitBarNumber(e.currentTarget);
  });
  $('bar-number').addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    committingBar = true;
    commitBarNumber(e.currentTarget);
    e.currentTarget.blur();
    committingBar = false;
  });
  // Use one keypad for measure entry on touch without invoking the system keyboard.
  const barTouch = $('bar-touch'), barPicker = $('bar-picker'), barApply = $('bar-apply');
  let barDraft = '', barEntry;
  function setBarDraft(value) {
    barDraft = value;
    text($('bar-draft'), value || `Takt ${barEntry.current} ${$('bar-total').textContent}`);
    barApply.disabled = !value || Number(value) < 1 || Number(value) > score.bars.length;
  }
  function editBarDraft(key) {
    if (key === 'Backspace') setBarDraft(barDraft.slice(0, -1));
    else if (barDraft.length < String(score.bars.length).length) setBarDraft(barDraft + key);
  }
  function fitBarPicker() {
    const visual = window.visualViewport;
    if (!visual) return;
    const { offsetLeft, offsetTop, width, height } = visual;
    barPicker.style.setProperty('--bar-picker-left', `${offsetLeft + width / 2}px`);
    barPicker.style.setProperty('--bar-picker-top', `${offsetTop + height / 2}px`);
    barPicker.style.setProperty('--bar-picker-width', `${Math.max(1, width - 16)}px`);
    barPicker.style.setProperty('--bar-picker-height', `${Math.max(1, height - 16)}px`);
  }
  function openBarPicker(current, title, action, apply) {
    barEntry = { current, apply };
    text($('bar-picker-title'), title);
    text(barApply, action);
    setBarDraft('');
    fitBarPicker();
    barPicker.showModal();
  }
  function bindBarPicker(input, button, title, action, apply) {
    button.addEventListener('click', () => {
      button.focus({ preventScroll: true });
      openBarPicker(button.textContent, title, action, apply);
    });
    // On hybrids the primary pointer can be a mouse even for a real tap.
    // Catch that tap without making the editable field take focus first.
    for (const target of [input, ...input.labels]) {
      let pointerType;
      target.addEventListener('pointerdown', e => {
        pointerType = e.pointerType;
        if (pointerType === 'touch') e.preventDefault();
      });
      target.addEventListener('click', e => {
        const type = e.pointerType || (e.detail > 0 && pointerType);
        pointerType = null;
        if (type !== 'touch') return;
        e.preventDefault();
        const focused = document.activeElement;
        if (focused?.matches('#loop-from, #loop-to, #bar-number')) focused.blur();
        openBarPicker(input.value, title, action, apply);
      });
    }
  }
  bindBarPicker($('bar-number'), barTouch, 'Zu Takt springen', 'Springen', jumpToBar);
  for (const [id, field] of [['loop-from', 'first'], ['loop-to', 'last']]) {
    bindBarPicker($(id), $(`${id}-touch`), $(`${id}-label`).textContent,
      'Übernehmen', value => setLoopBoundary(field, value));
  }
  $('bar-pad').addEventListener('click', e => {
    const key = e.target.closest('[data-digit]')?.dataset.digit;
    if (key) editBarDraft(key);
  });
  barPicker.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || !/^(?:[0-9]|Backspace)$/.test(e.key)) return;
    e.preventDefault();
    editBarDraft(e.key);
  });
  $('bar-cancel').addEventListener('click', () => barPicker.close());
  barApply.addEventListener('click', () => {
    barPicker.close();
    barEntry.apply(barDraft);
  });
  $('reset').addEventListener('click', () => { picking = null; syncRange(); seek(loop?.first ?? 0, true); });
  let swipe = null, suppressTapUntil = 0, scorePointerType;
  function isScoreTouchClick(e) {
    // Older click events lack pointerType; keyboard activation has no click count.
    return (e.pointerType || (e.detail > 0 && scorePointerType)) === 'touch';
  }
  function pickMeasure(e) {
    // Direct edits and the enlarged touch target do not seek or pick loops.
    if (e.target.closest('[data-note]') || (isScoreTouchClick(e) && e.target.closest('.fingering-stack-hit'))) return;
    const node = e.target.closest('[data-bar].measure-hit');
    if (!node) return;
    const bar = Number(node.dataset.bar);
    if (!picking) seek(bar);
    else if (picking.first === null) { picking.first = bar; syncRange(); }
    else setRange(picking.first, bar);
  }
  elScore.addEventListener('pointerdown', e => {
    scorePointerType = e.pointerType;
    suppressTapUntil = 0;
    swipe = e.pointerType === 'touch' && e.isPrimary && e.target.closest('.can-swipe')
      ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
  });
  window.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' && !e.isPrimary) swipe = null;
  }, true);
  window.addEventListener('pointercancel', e => { if (swipe?.id === e.pointerId) swipe = null; });
  window.addEventListener('pointerup', e => {
    if (swipe?.id !== e.pointerId) return;
    const delta = Piano.swipeDirection(e.clientX - swipe.x, e.clientY - swipe.y);
    swipe = null;
    if (!delta) return;
    suppressTapUntil = performance.now() + 450;
    if (e.cancelable) e.preventDefault();
    if (view === 'scroll' || picking) navigate(delta);
    else {
      const bar = cursorBar() + delta;
      if (bar >= 0 && bar < score.bars.length) seek(bar);
    }
  });

  // ---- pinch zoom on the notation (two fingers, clamped, commit on release) --
  const pinchPointers = new Map();
  let pinch = null;
  const pinchDistance = () => {
    const [a, b] = [...pinchPointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  function applyZoomStyles() {
    if (!drawn || !stream) return;
    const outer = elScore.firstElementChild;
    if (!outer) return;
    outer.style.height = `${Math.round(stream.d.height * zoom)}px`;
    if (outer.firstElementChild) outer.firstElementChild.style.transform = `scale(${zoom})`;
  }
  function commitZoom() {
    userZoom = Math.max(0.4, Math.min(2.5, zoom / (baseCur || 1)));
    savePanes();
    layout(picking ? viewBar : cursorBar());
    paint();
  }
  // Own the two-finger gesture: no native page zoom, no scrub while pinching.
  elScore.addEventListener('touchstart', e => {
    if (e.touches.length >= 2) e.preventDefault();
  }, { passive: false });
  elScore.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return; // pinch is a touch gesture; mouse drags scrub
    pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchPointers.size === 2 && drawn && stream) pinch = { dist: pinchDistance(), zoom0: zoom };
  });
  elScore.addEventListener('pointermove', e => {
    const point = pinchPointers.get(e.pointerId);
    if (!point) return;
    point.x = e.clientX;
    point.y = e.clientY;
    if (!pinch || pinchPointers.size < 2) return;
    const dist = pinchDistance();
    if (pinch.dist > 4 && dist > 4) {
      const target = pinch.zoom0 * dist / pinch.dist;
      zoom = fitScoreZoom(target);
      applyZoomStyles();
    }
  });
  const pinchEnd = e => {
    if (!pinchPointers.delete(e.pointerId)) return;
    if (pinch && pinchPointers.size < 2) {
      pinch = null;
      suppressTapUntil = performance.now() + 600; // the released taps must not seek
      commitZoom();
    }
  };
  elScore.addEventListener('pointerup', pinchEnd);
  elScore.addEventListener('pointercancel', pinchEnd);
  elScore.addEventListener('dblclick', () => {
    if (!stream || userZoom === 1) return;
    userZoom = 1;
    savePanes();
    layout(picking ? viewBar : cursorBar());
    paint();
  });
  elScore.addEventListener('click', e => {
    if (e.detail !== 0 && (panning || performance.now() < suppressTapUntil)) { e.preventDefault(); return; }
    pickMeasure(e);
  });
  elScore.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickMeasure(e); }
  });
  for (const button of document.querySelectorAll('[data-hand]')) button.addEventListener('click', () => {
    if (hand === button.dataset.hand) return;
    const wasListening = listening;
    const bar = currentBar();
    hand = button.dataset.hand;
    for (const b of document.querySelectorAll('[data-hand]')) b.setAttribute('aria-pressed', String(b === button));
    timeline = Piano.makeTimeline(score, hand);
    if (listening) restartAudio();
    reseedWait(bar, false, true, 'hand');
    feedback = 'waiting';
    if (mode === 'wait') {
      finished = false;
      if (!picking && target()) { viewBar = target().bar; page = rowByBar[viewBar]; }
    }
    draw(); paint();
    if (!wasListening) checkpoint();
  });
  for (const button of document.querySelectorAll('[data-mode]')) button.addEventListener('click', () => {
    if (mode === button.dataset.mode) return;
    const bar = currentBar();
    mode = button.dataset.mode;
    picking = null;
    for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b === button));
    syncRange();
    seek(loop && (bar < loop.first || bar > loop.last) ? loop.first : bar, true);
    paintProfile();
  });
  for (const button of document.querySelectorAll('[data-view]')) button.addEventListener('click', () => {
    if (view === button.dataset.view) return;
    const bar = picking ? (view === 'scroll' ? viewBar : rowFirst()) : cursorBar();
    view = button.dataset.view;
    for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b === button));
    layout(bar); paint(); paintProfile();
  });
  for (const button of document.querySelectorAll('[data-pace]')) button.addEventListener('click', () => {
    pace = button.dataset.pace;
    feedback = 'waiting';
    for (const b of document.querySelectorAll('[data-pace]')) b.setAttribute('aria-pressed', String(b === button));
    paint();
    checkpoint();
    paintProfile();
  });
  $('choose').addEventListener('click', () => $('file').click());
  if (hosted) {
    const button = $('fingering'), status = $('fingering-status');
    const unavailable = 'Persönlicher Fingersatz ist nicht verfügbar.';
    const showStatus = message => { text(status, message); status.hidden = false; };
    const resolveFingering = (value, currentScore) => {
      const overrides = value.overrides ?? {};
      const resolved = value.digits && Object.keys(overrides).length
        ? Fingerer.suggestFingers(currentScore, overrides) ?? value.digits : value.digits;
      const chars = resolved ? [...resolved] : null;
      const custom = new Set();
      if (chars) for (const [key, finger] of Object.entries(value.overrides ?? {})) {
        const index = Number(key);
        if (Number.isInteger(index) && index >= 0 && index < chars.length
          && Number.isInteger(finger) && finger >= 1 && finger <= 5) {
          chars[index] = String(finger);
          custom.add(index);
        }
      }
      return { digits: chars ? chars.join('') : null, custom };
    };
    const show = (digits, custom = null) => {
      const bar = view === 'page' ? rowFirst() : viewBar;
      fingeringDigits = digits;
      fingeringCustom = digits ? custom : null;
      button.setAttribute('aria-pressed', String(!!digits));
      button.title = `Fingersatz-Vorschläge ${digits ? 'ausblenden' : 'einblenden'}`;
      stream = Engraver.stream(score, digits, fingeringCustom);
      layout(bar);
      paint();
    };
    setFingering = async (enabled, fromProfile = false) => {
      if (!record) return;
      status.hidden = true;
      if (!enabled) {
        fingeringRequest++;
        fingeringEnabled = false;
        button.disabled = false;
        closeFingerPicker();
        if (fingeringDigits) show(null);
        else {
          button.setAttribute('aria-pressed', 'false');
          button.title = 'Fingersatz-Vorschläge einblenden';
        }
        paintProfile();
        return;
      }
      if (fromProfile) {
        fingeringEnabled = true;
        button.setAttribute('aria-pressed', 'true');
        button.title = 'Fingersatz-Vorschläge ausblenden';
      }
      paintProfile();
      if (fingeringDigits) return;
      const opened = record, request = ++fingeringRequest;
      button.disabled = true;
      try {
        if (!opened.fingering) {
          opened.fingeringRead = request;
          const response = await fetch(`api/music/${encodeURIComponent(opened.id)}/fingering`, { signal: AbortSignal.timeout(10000) });
          if (response.status === 503) {
            if (request === fingeringRequest) showStatus(unavailable);
            return;
          }
          if (!response.ok) throw new Error('Fingersatz konnte nicht geladen werden.');
          const value = await response.json();
          if (value?.account !== practiceAccount) throw new Error('Falsches Konto.');
          if (value?.digits !== null && (typeof value?.digits !== 'string'
            || value.digits.length !== opened.score.timed.length || !/^[0-5]+$/.test(value.digits))) throw new Error('Ungültiger Fingersatz.');
          if (value?.overrides != null && (typeof value.overrides !== 'object' || Array.isArray(value.overrides))) throw new Error('Ungültiger Fingersatz.');
          if (opened.fingeringRead !== request) return;
          opened.fingering = value;
        }
        if (request !== fingeringRequest) return;
        const { digits, reason } = opened.fingering;
        if (digits) {
          const resolved = resolveFingering(opened.fingering, opened.score);
          fingeringEnabled = true;
          show(resolved.digits, resolved.custom);
          paintProfile();
        }
        else showStatus(reason === 'hands' ? 'Kein Fingersatz: Dieses MIDI braucht eindeutig benannte Handspuren (Left Hand und Right Hand).'
          : 'Dieses Stück ist zu groß für die Fingersatz-Funktion.');
      } catch {
        if (request !== fingeringRequest) return;
        showStatus('Fingersatz konnte nicht geladen werden.');
      } finally { if (request === fingeringRequest) button.disabled = false; }
    };
    button.addEventListener('click', () => setFingering(!fingeringEnabled));

    // ---- personal finger overrides --------------------------------------
    const fingerWrites = new Map();
    let fingerPicker = null;
    function closeFingerPicker() {
      fingerPicker?.node.remove();
      fingerPicker = null;
    }
    function saveFinger(index, finger) {
      const opened = record;
      if (!opened?.fingering || !fingeringDigits) return;
      status.hidden = true;
      let pending = fingerWrites.get(opened.id);
      if (!pending) fingerWrites.set(opened.id, pending = { opened, notes: new Map() });
      const latest = { finger, request: fingeringRequest };
      const writing = pending.notes.get(index);
      if (writing) { writing.latest = latest; return; }
      const note = { latest };
      pending.notes.set(index, note);
      flushFinger(pending, index, note);
    }
    async function flushFinger({ opened, notes }, index, note) {
      let choice, confirmed, message;
      // One in-flight write per note. A view change must not abort it or let
      // a newer choice overtake it; keep only the latest waiting choice.
      do {
        choice = note.latest;
        const { finger } = choice;
        message = 'Fingersatz konnte nicht gespeichert werden. Bitte erneut versuchen.';
        try {
          const response = await fetch(`api/music/${encodeURIComponent(opened.id)}/fingering`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ index, finger, account: opened.fingering.account }),
          });
          if (response.ok) { confirmed = finger; message = ''; }
          else if (response.status === 503) message = unavailable;
        } catch { /* The current view can offer a retry below. */ }
      } while (choice !== note.latest);
      notes.delete(index);
      if (!notes.size) fingerWrites.delete(opened.id);
      // Update the cache even when the overlay is hidden or another piece is
      // open, but do not paint another score or re-enable a hidden overlay.
      if (confirmed !== undefined) {
        opened.fingering.overrides ??= {};
        if (confirmed === null) delete opened.fingering.overrides[index];
        else opened.fingering.overrides[index] = confirmed;
        if (record !== opened || !fingeringDigits) return;
        const resolved = resolveFingering(opened.fingering, opened.score);
        show(resolved.digits, resolved.custom);
      }
      if (message && record === opened && fingeringDigits && choice.request === fingeringRequest) showStatus(message);
    }
    function openFingerPicker(target, grip = null, anchor = grip?.querySelector('.fingering-stack-hit') ?? target) {
      const returnFocus = fingerPicker?.returnFocus ?? document.activeElement;
      closeFingerPicker();
      const box = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor;
      const picker = document.createElement('div');
      picker.className = 'finger-picker';
      picker.setAttribute('role', 'dialog');
      picker.setAttribute('aria-label', 'Fingersatz für diese Note');
      if (grip) {
        const label = document.createElement('span');
        label.className = 'finger-pitch';
        label.textContent = 'Note im Akkord wählen';
        picker.append(label);
        const pitches = document.createElement('div');
        pitches.className = 'finger-pitches';
        pitches.setAttribute('role', 'group');
        pitches.setAttribute('aria-label', 'Note im Akkord');
        for (const digit of grip.querySelectorAll('text[data-note]')) {
          const option = document.createElement('button');
          option.type = 'button';
          option.textContent = noteName(Number(digit.dataset.fingeringPitch));
          option.setAttribute('aria-pressed', String(digit === target));
          option.onclick = () => openFingerPicker(digit, grip, box);
          pitches.append(option);
        }
        picker.append(pitches);
      }
      if (target) addFingerChoices(picker, target, !grip);
      document.body.append(picker);
      fingerPicker = { node: picker, box, returnFocus };
      positionFingerPicker();
      const focus = picker.querySelector(target ? ':scope > button' : 'button');
      focus?.focus({ preventScroll: true });
    }
    function positionFingerPicker() {
      if (!fingerPicker) return;
      const { node: picker, box } = fingerPicker;
      const { offsetLeft: left = 0, offsetTop: top = 0, width = innerWidth, height = innerHeight } = window.visualViewport ?? {};
      picker.style.maxWidth = `${Math.max(1, width - 16)}px`;
      picker.style.maxHeight = `${Math.max(1, height - 16)}px`;
      const fit = picker.getBoundingClientRect();
      picker.style.left = `${Math.max(left + 8, Math.min(left + width - fit.width - 8, box.left + box.width / 2 - fit.width / 2))}px`;
      picker.style.top = `${Math.max(top + 8, Math.min(top + height - fit.height - 8, box.bottom + 6))}px`;
    }
    window.visualViewport?.addEventListener('resize', positionFingerPicker);
    window.visualViewport?.addEventListener('scroll', positionFingerPicker);
    window.addEventListener('resize', positionFingerPicker);
    function addFingerChoices(picker, target, showPitch) {
      const index = Number(target.dataset.note);
      const overrides = { ...record.fingering.overrides };
      delete overrides[index];
      const base = Fingerer.suggestFingers(record.score, overrides) ?? '';
      const pending = fingerWrites.get(record.id)?.notes.get(index)?.latest;
      const selected = pending ? (pending.finger === null ? base[index] : String(pending.finger)) : fingeringDigits[index];
      if (showPitch && target.dataset.fingeringPitch !== undefined) {
        const label = document.createElement('span');
        label.className = 'finger-pitch';
        label.textContent = noteName(Number(target.dataset.fingeringPitch));
        picker.append(label);
      }
      const choose = finger => { closeFingerPicker(); saveFinger(index, finger); };
      for (const finger of [1, 2, 3, 4, 5]) {
        const option = document.createElement('button');
        option.type = 'button';
        option.textContent = String(finger);
        option.setAttribute('aria-pressed', String(selected === String(finger)));
        option.onclick = () => choose(finger);
        picker.append(option);
      }
      const revert = document.createElement('button');
      revert.type = 'button';
      revert.className = 'subtle';
      revert.textContent = `Vorschlag${base[index] && base[index] !== '0' ? ` (${base[index]})` : ''}`;
      revert.title = 'Automatische Ziffer wiederherstellen';
      revert.disabled = pending ? pending.finger === null : !fingeringCustom?.has(index);
      revert.onclick = () => choose(null);
      picker.append(revert);
    }
    elScore.addEventListener('click', e => {
      if (e.defaultPrevented || !record?.fingering || !fingeringDigits) return;
      const digit = e.target.closest('[data-note]');
      const grip = isScoreTouchClick(e) && (digit ?? e.target.closest('.fingering-stack-hit'))?.closest('[data-fingering-grip]');
      if (grip) openFingerPicker(null, grip);
      else if (digit) openFingerPicker(digit);
    });
    // The moving score can replace the SVG between touch down and up. Retain
    // the touched note and receive the release on the stable score container.
    let fingerTap;
    const tapMoved = e => Math.hypot(e.clientX - fingerTap.x, e.clientY - fingerTap.y) > 10;
    elScore.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'touch' || !e.isPrimary || !record?.fingering || !fingeringDigits || panning) return;
      const digit = e.target.closest('[data-note]');
      const grip = (digit ?? e.target.closest('.fingering-stack-hit'))?.closest('[data-fingering-grip]');
      const anchor = grip?.querySelector('.fingering-stack-hit') ?? digit;
      if (!anchor) return;
      fingerTap = { id: e.pointerId, x: e.clientX, y: e.clientY, digit, grip, anchor,
        box: anchor.getBoundingClientRect(), request: fingeringRequest, hand, view };
      elScore.setPointerCapture(e.pointerId);
    });
    window.addEventListener('pointermove', e => {
      if (fingerTap?.id === e.pointerId && tapMoved(e)) fingerTap = null;
    });
    window.addEventListener('pointercancel', e => {
      if (fingerTap?.id === e.pointerId) fingerTap = null;
    });
    window.addEventListener('pointerup', e => {
      if (fingerTap?.id !== e.pointerId) return;
      const moved = tapMoved(e);
      const tap = fingerTap;
      fingerTap = null;
      if (moved || panning || performance.now() < suppressTapUntil || !practiceActive() || !fingeringDigits
        || tap.request !== fingeringRequest || tap.hand !== hand || tap.view !== view) return;
      // Suppress the compatibility click so a touch never also selects a bar.
      suppressTapUntil = performance.now() + 450;
      openFingerPicker(tap.grip ? null : tap.digit, tap.grip,
        tap.anchor.isConnected ? tap.anchor : tap.box);
    });
    elScore.addEventListener('keydown', e => {
      if (!['Enter', ' '].includes(e.key) || !record?.fingering || !fingeringDigits) return;
      const digit = e.target.closest('[data-note]');
      if (!digit || digit.dataset.note === undefined) return;
      e.preventDefault();
      openFingerPicker(digit);
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !fingerPicker || barPicker.open) return;
      e.preventDefault();
      e.stopPropagation();
      const { returnFocus } = fingerPicker;
      closeFingerPicker();
      if (elScore.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
    }, true);
    window.addEventListener('pointerdown', e => {
      fingerTap = null;
      if (fingerPicker && !fingerPicker.node.contains(e.target)) closeFingerPicker();
    }, true);
    document.addEventListener('piano:midi-info', ({ detail }) => {
      detail.ports = [...ports.values()].map(port => (port.name || 'Unbenannt').slice(0, 64));
      detail.choice = midiChoice;
    });
    document.addEventListener('piano:open-score', ({ detail }) => {
      try {
        if (detail.bytes.length > 2 * 1024 * 1024) throw new Error('Die Datei ist größer als 2 MB.');
        width = elScore.clientWidth; // Reflow when the catalogue reveals practice, even at the previous width.
        // Keep the same record as its pending writes even after LRU eviction.
        const entry = pieceCache.get(detail.id) ?? fingerWrites.get(detail.id)?.opened
          ?? { id: detail.id, score: Piano.makeScore(Piano.readMidi(detail.bytes)) };
        pieceCache.delete(detail.id);
        pieceCache.set(detail.id, entry);
        if (pieceCache.size > 6) pieceCache.delete(pieceCache.keys().next().value);
        practiceAccount = detail.accountId;
        initializeHostedProfiles(detail.profileData);
        openScore(detail.name, entry.score, detail.resume, entry);
        detail.result = { ok: true };
      } catch (error) { detail.result = { ok: false, error: error.message }; }
    });
    document.addEventListener('piano:save-checkpoint', () => {
      if (!score || !practiceActive() || listening || picking) return;
      // Leaving should save silent practice progress without repainting or
      // turning an idle score or a reference-listening visit into a take.
      const now = performance.now();
      if (running) checkpoint(tempoPosition(now).ms);
      else if (panning) checkpoint();
      else if (travel && buffered && now >= travelStart + travel.duration) updateTravel(now, false);
    });
    document.addEventListener('piano:close-score', () => {
      if (barPicker.open) barPicker.close();
      fingeringRequest++;
      closeFingerPicker();
      fingeringDigits = fingeringCustom = null;
      record = null;
      stop();
      cancelPan();
      midiNotes.clear();
      score = practice = timeline = stream = drawn = null;
      $('piece-title').textContent = '';
      $('piece-meta').textContent = '';
      elScore.replaceChildren();
    });
  }
  $('demo').addEventListener('click', () => {
    importing++;
    $('choose').disabled = false;
    openScore('', Piano.makeScore(demo));
  });
  $('file').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const generation = ++importing;
    $('choose').disabled = true;
    $('file-error').hidden = true;
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('Die Datei ist größer als 2 MB.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (generation !== importing) return;
      openScore(file.name.replace(/\.midi?$/i, '') || 'Unbenannt', Piano.makeScore(Piano.readMidi(bytes)));
    } catch (error) {
      if (generation === importing) {
        $('file-error').textContent = `Datei nicht geöffnet: ${error.message}`;
        $('file-error').hidden = false;
      }
    } finally { if (generation === importing) $('choose').disabled = false; }
  });

  function midiState(verified, hint = '', offerAccess = false) {
    $('midi-status').dataset.state = verified ? 'connected' : 'idle';
    $('midi-status').hidden = offerAccess;
    text($('midi-label'), verified ? 'Verbunden' : 'Nicht verbunden');
    $('midi-tip').hidden = verified || offerAccess || !ports.size;
    $('midi').hidden = !offerAccess;
    text($('midi-help'), hint);
    $('midi-help').hidden = !hint;
  }
  function paintMidiConnection() {
    const verified = midiChoice === 'all' ? confirmedMidi.size > 0 : confirmedMidi.has(midiChoice);
    midiState(verified);
  }
  function refreshMidiInputs() {
    const list = [...ports.values()];
    if (midiChoice !== 'all' && !ports.has(midiChoice)) midiChoice = 'all';
    if (hosted) {
      const signal = { ports: list.map(port => port.name || 'Unbenannt'), choice: midiChoice };
      const encoded = JSON.stringify(signal);
      if (encoded !== lastMidiSignal) {
        lastMidiSignal = encoded;
        document.dispatchEvent(new CustomEvent('piano:diagnostic', { detail: { type: 'midi-state', detail: signal } }));
      }
    }
    paintMidiConnection();
    const box = $('midi-box');
    box.hidden = list.length < 2;
    if (box.hidden) {
      box.open = false;
      return;
    }
    const picker = $('midi-picker');
    const options = [new Option('Automatisch', 'all'),
      ...list.map(port => new Option(port.name || 'Unbenannter MIDI-Eingang', port.id))];
    picker.replaceChildren(...options);
    picker.value = midiChoice;
  }
  function syncInputs() {
    const inputs = new Map([...midiAccess.inputs.values()].filter(p => p.state !== 'disconnected').map(p => [p.id, p]));
    let removed = false;
    for (const [id, port] of ports) if (inputs.get(id) !== port) {
      port.onmidimessage = null;
      ports.delete(id);
      // Remaining ports may be silent mirrors of the same unplugged piano.
      if (confirmedMidi.has(id)) confirmedMidi.clear();
      removed = true;
    }
    if (removed) {
      midiNotes.clear();
      if (practiceActive()) {
        clearPracticeInput();
        if (!finished) feedback = 'waiting';
        paint();
      }
    }
    for (const [id, port] of inputs) if (!ports.has(id)) {
      ports.set(id, port);
      port.onmidimessage = event => {
        if (ports.get(id) === port && port.state !== 'disconnected') receive(event.data, `midi:${id}`);
      };
    }
    refreshMidiInputs();
  }
  $('midi-picker').addEventListener('change', e => {
    midiChoice = e.target.value;
    midiNotes.clear();
    clearPracticeInput();
    last = '';
    if (!finished) feedback = 'waiting';
    refreshMidiInputs();
    if (practiceActive()) paint();
  });
  const midiBox = $('midi-box');
  midiBox.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !midiBox.open) return;
    e.preventDefault();
    e.stopPropagation();
    midiBox.open = false;
    midiBox.querySelector('summary').focus();
  });
  document.addEventListener('pointerdown', e => {
    if (midiBox.open && !midiBox.contains(e.target)) midiBox.open = false;
  });
  function midiAvailable() {
    if (typeof navigator.requestMIDIAccess === 'function') return true;
    midiState(false, window.isSecureContext
      ? 'Dieser Browser unterstützt kein MIDI. Auf dem iPhone oder iPad kannst du die App in MIDIWeb Browser öffnen.'
      : 'Öffne die App über HTTPS, damit der Browser auf dein Klavier zugreifen kann.');
    return false;
  }
  async function connectMidi() {
    if (midiAccess || connecting || !midiAvailable()) return;
    connecting = true;
    $('midi').disabled = true;
    try {
      midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      midiAccess.onstatechange = syncInputs;
      syncInputs();
    } catch (error) {
      midiAccess = null;
      const hint = error.name === 'NotAllowedError' || error.name === 'SecurityError'
        ? 'Der Browser hat MIDI nicht freigegeben. Prüfe die Website-Berechtigungen.'
        : 'Der Browser konnte MIDI nicht öffnen. Prüfe die Verbindung und versuch es erneut.';
      midiState(false, hint, true);
    } finally { connecting = false; $('midi').disabled = false; }
  }
  async function prepareOfflineMidi() {
    if (!midiAvailable()) return;
    let permission;
    try { permission = await navigator.permissions?.query({ name: 'midi', sysex: false }); }
    catch { /* Some MIDI browser apps cannot report the permission. */ }
    // The offline demo opens without a gesture, unlike a catalogue piece.
    if (permission?.state === 'granted') connectMidi();
    else midiState(false, '', true);
  }
  if (hosted) document.addEventListener('piano:request-midi', connectMidi);
  $('midi').addEventListener('click', connectMidi);

  const keyButtons = new Map();
  function testKey(pitch, source, down) {
    if (down) testHeld.set(source, pitch); else testHeld.delete(source);
    keyButtons.get(pitch).classList.toggle('pressed', [...testHeld.values()].includes(pitch));
    receive([down ? 0x90 : 0x80, pitch, down ? 96 : 0], source);
  }
  for (const [key, pitch] of testKeys) {
    const button = document.createElement('button');
    button.type = 'button';
    const shortcut = document.createElement('small');
    shortcut.textContent = key.toUpperCase();
    button.append(noteName(pitch), shortcut);
    const release = e => {
      if (testHeld.has(`touch:${e.pointerId}`)) testKey(pitch, `touch:${e.pointerId}`, false);
    };
    button.addEventListener('pointerdown', e => {
      if (e.button !== 0 || fileName) return;
      button.setPointerCapture(e.pointerId);
      testKey(pitch, `touch:${e.pointerId}`, true);
    });
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    button.addEventListener('click', e => {
      if (e.detail !== 0 || fileName) return;
      testKey(pitch, `assist:${key}`, true); testKey(pitch, `assist:${key}`, false);
    });
    keyButtons.set(pitch, button);
    $('test-keys').append(button);
  }
  document.addEventListener('keydown', e => {
    // Focus can leave the modal's DOM when tabbing into browser chrome.
    if (!practiceActive() || barPicker.open) return;
    if (e.key === 'Escape' && picking) { togglePick(); return; }
    const key = e.key.toLowerCase();
    if (!$('test-box').open || fileName || !testKeys.has(key) || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input,textarea,[contenteditable]')) return;
    testKey(testKeys.get(key), `key:${key}`, true);
  });
  document.addEventListener('keyup', e => {
    const key = e.key.toLowerCase(), source = `key:${key}`;
    if (testHeld.has(source)) testKey(testHeld.get(source), source, false);
  });
  window.addEventListener('blur', () => {
    testHeld.clear(); midiNotes.clear();
    if (pinch) { pinch = null; commitZoom(); } // keep the engraved state consistent with what was shown
    pinchPointers.clear();
    for (const button of keyButtons.values()) button.classList.remove('pressed');
    if (practiceActive()) { diagnoseReset('blur', practice, null); clearPracticeInput(); paint(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !practiceActive()) return;
    diagnoseReset('hidden', practice, null);
    midiNotes.clear();
    clearPracticeInput();
    if (running || travel) {
      const wasTraveling = !!travel;
      stop();
      if (wasTraveling && target()) showBar(target().bar);
    }
    paint();
  });

  // ---- practice screen layout: collapsible chrome, resizable panes --------
  const panes = $('panes'), paneScore = $('pane-score'), paneKeys = $('pane-keys'), divider = $('pane-divider');
  const grip = $('pane-grip'), scoreToggle = $('toggle-score'), keysToggle = $('toggle-keys');
  let visiblePanes = defaultProfile.visiblePanes;
  const clampSplit = value => Math.min(0.85, Math.max(0.15, value));
  function applyPanes() {
    panes.classList.toggle('keys-top', keysTop);
    paneScore.style.flex = `${paneKeys.hidden ? 1 : split} 1 0`;
    paneKeys.style.flex = `${paneScore.hidden ? 1 : 1 - split} 1 0`;
    grip.setAttribute('aria-valuenow', String(Math.round(split * 100)));
  }
  function applyPaneVisibility() {
    const solo = visiblePanes !== 'both';
    paneScore.hidden = visiblePanes === 'keys';
    paneKeys.hidden = visiblePanes === 'score';
    panes.classList.toggle('solo', solo);
    grip.hidden = $('swap').hidden = solo;
    for (const [pane, button] of [[paneScore, scoreToggle], [paneKeys, keysToggle]]) {
      button.setAttribute('aria-pressed', String(!pane.hidden));
      button.disabled = solo && !pane.hidden;
      const name = button.getAttribute('aria-label');
      button.title = button.disabled ? `${name} sichtbar – mindestens ein Bereich bleibt offen` : `${name} ${pane.hidden ? 'einblenden' : 'ausblenden'}`;
    }
    $('loop-pick').disabled = paneScore.hidden;
    $('fingering').hidden = !hosted;
    applyPanes();
  }
  function togglePane(other) {
    const next = visiblePanes === 'both' ? other : 'both';
    const scrubbed = commitPan();
    if (next === 'keys') {
      if (picking) togglePick();
      else if (scrubbed) paint();
    }
    visiblePanes = next;
    applyPaneVisibility();
    savePanes();
    fitKeyboard();
    // The old scroller may expose a stale offset when the score becomes visible.
    // Its position was already read, if visible, before the toggle.
    resize(true, false);
  }
  function savePanes() {
    const key = hosted ? profileAccount && `lps:panes:${profileAccount}` : 'lps:panes';
    try { if (key) localStorage.setItem(key, JSON.stringify({ split, keysTop, zoom: userZoom, visiblePanes })); } catch { /* private mode */ }
    paintProfile();
  }
  function readPaneLayout(key) {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (!saved) return;
      if (Number.isFinite(saved.split)) split = clampSplit(saved.split);
      keysTop = !!saved.keysTop;
      if (Number.isFinite(saved.zoom)) userZoom = Math.min(2.5, Math.max(0.4, saved.zoom));
      if (['both', 'score', 'keys'].includes(saved.visiblePanes)) visiblePanes = saved.visiblePanes;
    } catch { /* fall back to defaults */ }
  }
  readPaneLayout('lps:panes');
  applyPaneVisibility();
  scoreToggle.addEventListener('click', () => togglePane('keys'));
  keysToggle.addEventListener('click', () => togglePane('score'));
  if (typeof ResizeObserver === 'function') new ResizeObserver(fitKeyboard).observe($('pane-keys'));

  divider.addEventListener('pointerdown', e => {
    if (visiblePanes !== 'both' || e.button !== 0 || e.target.closest('button')) return;
    divider.setPointerCapture(e.pointerId);
    draggingPanes = true;
  });
  divider.addEventListener('pointermove', e => {
    if (!draggingPanes) return;
    const rect = panes.getBoundingClientRect();
    if (rect.height <= 0) return;
    let frac = (e.clientY - rect.top) / rect.height;
    if (keysTop) frac = 1 - frac; // split is the notation share, whatever side it is on
    split = clampSplit(frac);
    applyPanes();
  });
  function endPaneDrag() {
    if (!draggingPanes) return;
    draggingPanes = false;
    savePanes();
    resize();
  }
  divider.addEventListener('pointerup', endPaneDrag);
  divider.addEventListener('pointercancel', endPaneDrag);
  grip.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const step = e.key === 'ArrowUp' ? -0.05 : 0.05; // visual divider movement
    split = clampSplit(split + (keysTop ? -step : step));
    applyPanes();
    savePanes();
    resize();
  });
  divider.addEventListener('dblclick', e => {
    if (visiblePanes !== 'both' || e.target.closest('button')) return;
    split = 0.5;
    applyPanes();
    savePanes();
    resize();
  });
  $('swap').addEventListener('click', () => {
    keysTop = !keysTop;
    applyPanes();
    savePanes();
  });

  function setChrome(open, save = true) {
    main.classList.toggle('collapsed', !open);
    $('collapse').setAttribute('aria-expanded', String(open));
    $('expand').hidden = open;
    if (save) { try { localStorage.setItem('lps:chrome', open ? 'open' : 'collapsed'); } catch { /* private mode */ } }
  }
  $('collapse').addEventListener('click', () => setChrome(false));
  $('expand').addEventListener('click', () => setChrome(true));
  try { if (localStorage.getItem('lps:chrome') === 'collapsed') setChrome(false, false); } catch { /* keep default */ }

  const profileButtons = [...document.querySelectorAll('[data-profile]')];
  const profileSave = $('profile-save'), profileStatus = $('profile-status');
  const localProfileKey = slot => `lps:profile:${slot}`;
  let profiles = {}, activeProfile = 1, profileAccount, profileSaving = false, usingProfile = false;
  const activeProfileKey = () => hosted ? `lps:active-profile:${profileAccount}` : 'lps:active-profile';
  const chosenProfile = () => profiles[activeProfile] ?? defaultProfile;
  const captureProfile = () => ({ mode, pace, rate: tempoRate, view, fingering: fingeringEnabled, split, keysTop, zoom: userZoom, visiblePanes });

  function syncChoices(values) {
    for (const [choice, value] of Object.entries(values)) {
      for (const button of document.querySelectorAll(`[data-${choice}]`)) button.setAttribute('aria-pressed', String(String(value) === button.dataset[choice]));
    }
  }

  function paintProfile() {
    if (!score) return;
    const hide = (hosted && !profileAccount) || PracticeProfiles.same(captureProfile(), chosenProfile());
    if (hide && document.activeElement === profileSave) profileButtons[activeProfile - 1].focus();
    profileSave.hidden = hide;
    profileSave.disabled = profileSaving;
  }

  function setProfileValues(value) {
    ({ mode, pace, view, split, keysTop, visiblePanes } = value);
    tempoRate = value.rate;
    userZoom = value.zoom;
    applyPaneVisibility();
  }

  function applyProfile(value) {
    if (!commitPan() && running) sampleTempo(performance.now());
    const modeChanged = mode !== value.mode;
    const timingChanged = modeChanged || pace !== value.pace || tempoRate !== value.rate;
    // Keep an existing Wait cue (including its loop round) when only its settings change.
    if (!modeChanged && mode === 'wait') listenRequest++;
    else stop(false);
    setProfileValues(value);
    if (paneScore.hidden) picking = null;
    syncChoices({ mode, pace, rate: tempoRate, view });
    syncRange();
    if (modeChanged) {
      finished = false;
      feedback = 'waiting';
      reseedWait(cursorBar(), true, false, 'profile');
    }
    fitKeyboard();
    layout(cursorBar());
    paint();
    setFingering(value.fingering, true);
    paintProfile();
    if (timingChanged) checkpoint(atMs, true);
  }

  for (const button of profileButtons) button.addEventListener('click', () => {
    const slot = Number(button.dataset.profile);
    if (!hosted) {
      const saved = readLocalProfile(slot);
      if (saved) profiles[slot] = saved;
    }
    if (usingProfile && slot === activeProfile && PracticeProfiles.same(captureProfile(), chosenProfile())) return;
    selectProfile(slot);
    text(profileStatus, '');
    applyProfile(chosenProfile());
  });

  function selectProfile(slot) {
    usingProfile = true;
    activeProfile = slot;
    syncChoices({ profile: activeProfile });
    try { localStorage.setItem(activeProfileKey(), String(slot)); } catch { /* selection lasts for this page */ }
  }

  profileSave.addEventListener('click', async () => {
    if (profileSaving || (hosted && !profileAccount)) return;
    const slot = activeProfile;
    const value = captureProfile();
    text(profileStatus, '');
    try {
      if (hosted) {
        profileSaving = true;
        paintProfile();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const result = await fetch('api/profiles', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ accountId: profileAccount, slot, profile: value }),
            signal: controller.signal,
          });
          if (!result.ok) throw new Error('Profil nicht gespeichert.');
        } finally { clearTimeout(timer); }
      } else {
        localStorage.setItem(localProfileKey(slot), JSON.stringify(value));
      }
      profiles[slot] = value;
      if (slot === activeProfile) selectProfile(slot);
    } catch { if (slot === activeProfile) text(profileStatus, 'Nicht gespeichert.'); }
    finally { profileSaving = false; paintProfile(); }
  });

  function readLocalProfile(slot) {
    try { return PracticeProfiles.read(JSON.parse(localStorage.getItem(localProfileKey(slot)))); }
    catch { return null; }
  }

  function restoreProfiles(saved) {
    for (const slot of [1, 2, 3]) {
      const value = hosted ? PracticeProfiles.read(saved?.[slot]) : readLocalProfile(slot);
      if (value) profiles[slot] = value;
    }
    let selected;
    try { selected = localStorage.getItem(activeProfileKey()); } catch { /* use the default slot */ }
    if (['1', '2', '3'].includes(selected)) {
      usingProfile = true;
      activeProfile = Number(selected);
      syncChoices({ profile: activeProfile });
    } else usingProfile = Object.keys(profiles).length > 0;
  }

  function initializeHostedProfiles(data) {
    if (profileAccount) return;
    for (const button of profileButtons) button.disabled = !data;
    text(profileStatus, data ? '' : 'Profile nicht geladen.');
    if (!data) return;
    profileAccount = data.accountId;
    readPaneLayout(`lps:panes:${profileAccount}`);
    applyPaneVisibility();
    restoreProfiles(data.slots);
  }

  if (!hosted) restoreProfiles();

  let width = elScore.clientWidth, height = elScore.clientHeight;
  if (!hosted) {
    openScore('', Piano.makeScore(demo));
    prepareOfflineMidi();
  }
  function resize(force = false, syncPan = true) {
    if (!practiceActive() || draggingPanes || paneScore.hidden) return;
    if (!force && width === elScore.clientWidth && height === elScore.clientHeight) return;
    width = elScore.clientWidth;
    height = elScore.clientHeight;
    const browsing = picking || (view === 'page' && mode === 'wait' && !travel);
    layout(browsing ? (view === 'scroll' ? viewBar : rowFirst()) : cursorBar(), syncPan);
    paint();
  }
  if (typeof ResizeObserver === 'function') {
    let queued = 0;
    new ResizeObserver(() => {
      if (queued || (width === elScore.clientWidth && height === elScore.clientHeight)) return;
      // Rebuild outside observer delivery; the new score may resize its own container.
      queued = requestAnimationFrame(() => { queued = 0; resize(); });
    }).observe(elScore);
  } else window.addEventListener('resize', () => resize());

  // Browser zoom, browser chrome and keyboards can change only the visible
  // part of the layout viewport. Size the workbench to that part, letting
  // the existing pane observers reflow the notation and keys without seeking.
  const visual = window.visualViewport;
  if (visual) {
    let frame = 0;
    function fitPracticeViewport() {
      frame = 0;
      if (barPicker.open) fitBarPicker();
      const { offsetLeft: left, offsetTop: top, width, height } = visual;
      const root = document.documentElement;
      const field = document.activeElement;
      const editingMeasure = field?.matches('#loop-from, #loop-to, #bar-number');
      // Below the minimum workbench size, retain native zoom/pan so compact
      // controls keep their touch targets. At native scale, allow a little
      // less room while typing so the focused field can stay above the keyboard.
      const room = width >= 320 && height >= (editingMeasure && visual.scale <= 1.01 ? 220 : 250);
      const fit = room && (Math.abs(left) > 0.5 || Math.abs(top) > 0.5
        || Math.abs(width - root.clientWidth) > 0.5 || Math.abs(height - root.clientHeight) > 0.5);
      if (fit) {
        main.style.setProperty('--practice-top', `${top}px`);
        main.style.setProperty('--practice-left', `${left}px`);
        main.style.setProperty('--practice-width', `${width}px`);
        main.style.setProperty('--practice-height', `${height}px`);
      }
      main.classList.toggle('visual-fit', fit);
      if (fit && editingMeasure && height < root.clientHeight - 0.5) {
        field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      if (typeof ResizeObserver !== 'function') { fitKeyboard(); resize(); }
    }
    const queueViewport = () => { if (!frame) frame = requestAnimationFrame(fitPracticeViewport); };
    visual.addEventListener('resize', queueViewport);
    visual.addEventListener('scroll', queueViewport);
    main.addEventListener('focusin', queueViewport);
    window.addEventListener('resize', queueViewport);
    document.addEventListener('fullscreenchange', queueViewport);
    fitPracticeViewport();
  }
})();
