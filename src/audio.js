globalThis.ReferenceAudio = (() => {
  const lead = 0.035, lookahead = 0.1, interval = 25, maxVoices = 48;
  const maxScheduledVoices = 2 * maxVoices;

  return class ReferenceAudio {
    #context;
    #instrument;
    #run;

    async prepare() {
      const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!AudioContext) throw new Error('Web Audio wird von diesem Browser nicht unterstützt.');
      if (!this.#context || this.#context.state === 'closed') {
        this.stop();
        this.#context = new AudioContext();
        this.#instrument = null;
      }
      if (this.#context.state !== 'running') await this.#context.resume();
      if (this.#context.state !== 'running') throw new Error('Web Audio konnte nicht gestartet werden.');
    }

    start({ notes, span, position = span.start, rate = 1, loop = false, hand = 'both' }) {
      this.stop();
      const ctx = this.#context;
      if (ctx?.state !== 'running') throw new Error('Web Audio wurde nicht gestartet.');
      const scale = rate * 1000;
      const duration = (span.end - span.start) / scale;
      if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position)) {
        throw new RangeError('Ungültiger Wiedergabebereich oder ungültiges Tempo.');
      }
      const soundEnd = n => Math.max(n.end, n.soundEnd ?? n.end);
      const entries = notes.filter(n => (hand === 'both' || n.hand === hand) &&
        n.start < span.end && soundEnd(n) > span.start).map(n => ({
        start: (Math.max(n.start, span.start) - span.start) / scale,
        origin: (n.start - span.start) / scale,
        end: (Math.min(soundEnd(n), span.end) - span.start) / scale,
        pitch: n.pitch, velocity: n.velocity,
      })).sort((a, b) => a.start - b.start);
      const bus = ctx.createGain();
      bus.connect(this.#piano().output);
      const anchor = ctx.currentTime + lead;
      const run = { anchor, bus, voices: new Map(), timer: null };
      this.#run = run;
      const offset = (Math.min(span.end, Math.max(span.start, position)) - span.start) / scale;
      const base = anchor - (loop && offset === duration ? 0 : offset);
      let index = 0, cycle = 0;
      const finish = () => {
        clearInterval(run.timer);
        run.timer = null;
        if (!run.voices.size) bus.disconnect();
      };
      const pump = () => {
        if (this.#run !== run) return;
        const now = ctx.currentTime;
        if (!entries.length) return finish();
        // Catch up to the audio clock after a delayed callback, never replay missed loops.
        if (loop) {
          const current = Math.floor((now - base) / duration);
          if (current > cycle) { cycle = current; index = 0; }
        }
        const floor = Math.max(now, anchor), horizon = now + lookahead;
        // Bound each callback's work even for pathological MIDI tempo values.
        for (let passes = 0; passes < 8; passes++) {
          const from = base + cycle * duration, boundary = base + (cycle + 1) * duration;
          while (index < entries.length && from + entries[index].start <= horizon) {
            const n = entries[index];
            const when = Math.max(floor, from + n.start);
            const end = Math.min(boundary, from + n.end);
            if (end - when >= 0.000001 && this.#hasVoiceAt(run, when)) {
              // Keep the original cursor, not a second queue, if Web Audio still
              // owns too many nodes. The next pump can retry after cleanup.
              if (run.voices.size >= maxScheduledVoices) return;
              this.#voice(run, n, when, end, boundary, when - (from + n.origin));
            }
            index++;
          }
          if (index < entries.length) return;
          if (!loop) return finish();
          cycle++; index = 0;
          if (boundary > horizon) return;
        }
      };
      run.timer = setInterval(pump, interval);
      pump();
    }

    elapsed() {
      return this.#run ? Math.max(0, (this.#context.currentTime - this.#run.anchor) * 1000) : 0;
    }

    stop() {
      const run = this.#run;
      if (!run) return;
      this.#run = null;
      clearInterval(run.timer);
      run.timer = null;
      const now = this.#context.currentTime;
      const fade = now + 0.008;
      let ringing = false;
      for (const [voice, { when, end }] of run.voices) {
        if (end <= now) continue;
        const active = this.#context.state === 'running' && when < now;
        ringing ||= active;
        voice.stop(active ? Math.min(fade, end) : now);
      }
      if (ringing) {
        run.bus.gain.setValueAtTime(1, now);
        run.bus.gain.linearRampToValueAtTime(0, fade);
      } else run.bus.disconnect();
    }

    #piano() {
      if (!this.#instrument) {
        const ctx = this.#context;
        const wave = (...partials) => ctx.createPeriodicWave(new Float32Array(partials.length), Float32Array.from(partials));
        const output = ctx.createWaveShaper();
        // A soft output ceiling leaves headroom for chords without limiter latency.
        output.curve = Float32Array.from({ length: 1025 }, (_, i) => 0.97 * Math.tanh((i / 512 - 1) * 1.65));
        output.connect(ctx.destination);
        this.#instrument = { output,
          soft: wave(0, 1, .34, .15, .06, .03, .015), bright: wave(0, 1, .57, .32, .16, .08, .045) };
      }
      return this.#instrument;
    }

    #hasVoiceAt(run, when) {
      if (run.voices.size < maxVoices) return true;
      // Onsets are scheduled in order. Count only voices still sounding at
      // this onset, including their release; onended may not have run yet.
      let active = 0;
      for (const voice of run.voices.values()) {
        if (voice.end > when && ++active >= maxVoices) return false;
      }
      return true;
    }

    #voice(run, note, when, end, boundary, age) {
      const ctx = this.#context, piano = this.#instrument;
      const oscillator = ctx.createOscillator(), envelope = ctx.createGain();
      const velocity = Math.max(1, Math.min(127, note.velocity ?? 80));
      oscillator.setPeriodicWave(velocity >= 85 ? piano.bright : piano.soft);
      oscillator.frequency.setValueAtTime(440 * 2 ** ((note.pitch - 69) / 12), when);
      oscillator.connect(envelope);
      envelope.connect(run.bus);

      const stop = Math.min(end + 0.075, boundary);
      const damp = stop === end ? end - Math.min(0.006, (end - when) / 4) : end;
      const attack = Math.min(when + 0.007, when + (damp - when) / 2);
      const level = 0.14 * (velocity / 127) ** 1.65;
      const tail = 1.7 * 2 ** ((60 - note.pitch) / 90);
      const ageLevel = age => Math.max(0.00001, level * (0.65 * Math.exp(-age / 0.18) + 0.35 * Math.exp(-age / tail)));
      const gain = envelope.gain;
      gain.setValueAtTime(0, when);
      gain.linearRampToValueAtTime(ageLevel(age), attack);
      if (attack + 0.18 < damp) gain.exponentialRampToValueAtTime(ageLevel(age + 0.18), attack + 0.18);
      gain.exponentialRampToValueAtTime(ageLevel(age + damp - attack), damp);
      gain.linearRampToValueAtTime(0, stop);

      run.voices.set(oscillator, { when, end: stop });
      oscillator.onended = () => {
        oscillator.disconnect();
        envelope.disconnect();
        run.voices.delete(oscillator);
        if (run.timer === null && !run.voices.size) run.bus.disconnect();
      };
      oscillator.start(when);
      oscillator.stop(stop);
    }
  };
})();
