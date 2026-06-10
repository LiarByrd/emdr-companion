/* EMDR Companion, bilateral stimulation audio engine
 *
 * The clinical "stimulus" is a soft tone panned left<->right through a
 * StereoPannerNode. The pan position oscillates as a sine wave whose
 * FREQUENCY is the "Pace" (Hz) and whose AMPLITUDE is the "Width" (0..1).
 *
 * An assigned MP3 (the emotion's resource "anchor") is routed through the
 * SAME panner, so the anchor music sweeps in time with the cue.
 *
 * YouTube / Spotify URLs cannot be panned (cross-origin), so they are stored
 * as metadata only; the panning tone still provides the bilateral cue.
 *
 * onTick(pos) is called every animation frame with pos = sin(phase) * width,
 * i.e. the normalized stereo position in [-1, 1]. Drive the orb from this so
 * the visual and the audio are the SAME signal.
 */
(function () {
  class BilateralEngine {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.panner = null;

      // bilateral cue tone chain
      this.osc = null;
      this.osc2 = null;
      this.toneFilter = null;
      this.toneGain = null;
      this.started = false; // oscillators started once

      // assigned-media chain (track / upload via media element, with progress + seek)
      this.mediaEl = null;
      this.mediaSrc = null;
      this.mediaGain = null;
      this._mediaObjUrl = null;
      this._currentKey = null;
      this._positions = {};
      this._progRaf = null;
      this.onPreviewEnded = null;
      this.onProgress = null;

      // generated ambient bed chain
      this.bedOscs = [];
      this.bedFilter = null;
      this.bedGain = null;
      this.bedLfo = null;
      this.bedLfoGain = null;
      this.bedLevel = 0.7; // 0..1

      // parameters
      this.rate = 0.8;        // Hz
      this.width = 0.7;       // 0..1
      this.panScale = 1.0;    // full L/R swing
      this.source = "music";  // 'music' | 'tone', only ONE pans at a time
      this.toneOn = true;
      this.toneVolume = 0.5;  // 0..1
      this.toneFreq = 174.61;  // base cue-tone pitch (Hz)
      this.masterVolume = 0.8;// 0..1

      this.running = false;
      this.phase = 0;
      this._raf = null;
      this._last = 0;

      this.onTick = null;     // (pos:-1..1) => void
      this.onSet = null;      // () => void  fired each L<->R crossing (a "set")
      this._lastSign = 0;
    }

    _ensure() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();

      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);

      this.panner = this.ctx.createStereoPanner();
      this.panner.pan.value = 0;
      // Soft limiter on the master bus: catches bed/tone summing peaks so they
      // never clip into crackle. Transparent at normal levels.
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -3;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.2;
      this.panner.connect(this.limiter);
      this.limiter.connect(this.master);

      // Bilateral pan is driven at AUDIO RATE by a dedicated LFO (sine -> depth -> pan),
      // not by per-frame JS writes. Per-frame writes cause zipper/crackle on steady
      // tones; an audio-rate signal is glassy-smooth. The orb visual is still derived
      // from the same rate in JS so what you see matches what you hear.
      this.panLfo = this.ctx.createOscillator();
      this.panLfo.type = "sine";
      this.panLfo.frequency.value = this.rate;
      this.panDepth = this.ctx.createGain();
      this.panDepth.gain.value = this.width * this.panScale;
      this.panLfo.connect(this.panDepth);
      this.panDepth.connect(this.panner.pan);
      // Tap the SAME signal that drives the pan, so the orb reflects the actual audio
      // position (phase-locked) instead of a separate JS counter that drifts.
      this.panAnalyser = this.ctx.createAnalyser();
      this.panAnalyser.fftSize = 256;
      this._panBuf = new Float32Array(this.panAnalyser.fftSize);
      this.panDepth.connect(this.panAnalyser);

      // soft, warm cue tone: low sine + gentle 5th, lowpassed
      this.toneFilter = this.ctx.createBiquadFilter();
      this.toneFilter.type = "lowpass";
      this.toneFilter.frequency.value = 900;
      this.toneFilter.Q.value = 0.6;

      this.toneGain = this.ctx.createGain();
      this.toneGain.gain.value = 0;
      this.toneFilter.connect(this.toneGain);
      this.toneGain.connect(this.panner);

      this.osc = this.ctx.createOscillator();
      this.osc.type = "sine";
      this.osc.frequency.value = 174.6; // F3, calm
      this.osc2 = this.ctx.createOscillator();
      this.osc2.type = "sine";
      this.osc2.frequency.value = 261.6; // C4, soft 5th-ish overtone
      const o2g = this.ctx.createGain();
      o2g.gain.value = 0.35;
      this.osc.connect(this.toneFilter);
      this.osc2.connect(o2g);
      o2g.connect(this.toneFilter);

      this.mediaGain = this.ctx.createGain();
      this.mediaGain.gain.value = 0;
      this.mediaGain.connect(this.panner);

      // Generated convolution reverb, adds space and removes the dry, synthetic
      // quality. Beds get a wet send; the cue tone stays dry so L<->R stays crisp.
      this.reverb = this.ctx.createConvolver();
      this.reverb.buffer = this._makeIR(2.8, 2.6);
      this.reverbDamp = this.ctx.createBiquadFilter();
      this.reverbDamp.type = "lowpass";
      this.reverbDamp.frequency.value = 3200; // tame fizz -> warm tail
      this.reverbReturn = this.ctx.createGain();
      this.reverbReturn.gain.value = 0;
      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 1;
      this.reverbSend.connect(this.reverb);
      this.reverb.connect(this.reverbDamp);
      this.reverbDamp.connect(this.reverbReturn);
      this.reverbReturn.connect(this.master);
    }

    async _resume() {
      this._ensure();
      if (this.ctx.state === "suspended") {
        try { await this.ctx.resume(); } catch (e) {}
      }
      if (!this.started) {
        try { this.osc.start(); this.osc2.start(); this.panLfo.start(); } catch (e) {}
        this.started = true;
      }
    }

    async start() {
      await this._resume();
      this.running = true;
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.masterVolume, now, 0.08);
      this._applyTone();
      this._applyMusic();
      this._last = performance.now();
      this._loop();
    }

    stop() {
      this.running = false;
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = null;
      if (this.ctx) {
        const now = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setTargetAtTime(0, now, 0.12);
      }
      if (this.mediaEl) { this._savePos(); try { this.mediaEl.pause(); } catch (e) {} }
      this._stopProgressLoop();
      this.phase = 0;
      if (this.onTick) this.onTick(0);
    }

    _applyTone() {
      if (!this.toneGain) return;
      const now = this.ctx.currentTime;
      const target = (this.running && this.source === "tone") ? this.toneVolume * 0.22 : 0;
      this.toneGain.gain.setTargetAtTime(target, now, 0.1);
    }

    // music = the resource bed OR an uploaded file; only sounds in 'music' source mode
    _applyMusic() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const on = this.running && this.source === "music";
      // Beds: push the DRY (panned) signal up and keep the centered reverb low, so the
      // L<->R movement reads as strongly as the dry MP3s instead of being washed out.
      if (this.bedGain) this.bedGain.gain.setTargetAtTime(on ? this.bedLevel * 0.42 : 0, now, 0.25);
      if (this.reverbReturn) this.reverbReturn.gain.setTargetAtTime(on ? (this.bedWet || 0) * this.bedLevel * 0.45 : 0, now, 0.3);
      if (this.mediaGain) this.mediaGain.gain.setTargetAtTime(on ? this.bedLevel : 0, now, 0.2);
      if (on) {
        if (this.mediaEl) { this.mediaEl.play().catch(function () {}); this._startProgressLoop(); }
      } else {
        if (this.mediaEl) { try { this.mediaEl.pause(); } catch (e) {} }
        this._savePos();
        this._stopProgressLoop();
      }
    }

    setSource(s) {
      this.source = (s === "tone") ? "tone" : "music";
      this._applyTone();
      this._applyMusic();
    }

    // build a generated, royalty-free ambient bed (a soft evolving chord)
    _makeIR(seconds, decay) {
      const rate = this.ctx.sampleRate;
      const len = Math.floor(rate * seconds);
      const ir = this.ctx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        let last = 0;
        for (let i = 0; i < len; i++) {
          const env = Math.pow(1 - i / len, decay);
          const w = Math.random() * 2 - 1;
          last = last * 0.55 + w * 0.45; // one-pole smoothing -> warmer, less metallic
          d[i] = last * env;
        }
      }
      return ir;
    }

    loadBed(preset) {
      this._ensure();
      this.clearBed();
      if (!preset) return;

      // keep the very bottom clean; lowpass shapes warmth/brightness
      this.bedHP = this.ctx.createBiquadFilter();
      this.bedHP.type = "highpass";
      this.bedHP.frequency.value = 42;

      this.bedFilter = this.ctx.createBiquadFilter();
      this.bedFilter.type = "lowpass";
      this.bedFilter.frequency.value = preset.cutoff;
      this.bedFilter.Q.value = 0.5;
      this.bedFilter.connect(this.bedHP);

      this.bedGain = this.ctx.createGain();
      this.bedGain.gain.value = 0;
      this.bedHP.connect(this.bedGain);
      this.bedGain.connect(this.panner);    // dry path, pans L<->R
      this.bedHP.connect(this.reverbSend);  // wet send, stays centred = space

      this.bedOscs = [];
      const ints = preset.intervals;
      const n = ints.length;
      const detune = preset.detune != null ? preset.detune : 6;
      const baseType = preset.type || "sine";

      ints.forEach((semi, i) => {
        const freq = preset.root * Math.pow(2, semi / 12);
        const vGain = this.ctx.createGain();
        vGain.gain.value = 0.85 / (n + i * 0.7); // lower partials louder
        vGain.connect(this.bedFilter);

        // two slightly detuned oscillators per note = natural chorus / warmth
        [-detune, detune].forEach((dt) => {
          const o = this.ctx.createOscillator();
          o.type = baseType;
          o.frequency.value = freq;
          o.detune.value = dt;
          o.connect(vGain);
          o.start();
          this.bedOscs.push(o);
        });

        // slow per-voice amplitude shimmer so the pad breathes (not a static drone)
        const shimmer = this.ctx.createOscillator();
        shimmer.type = "sine";
        shimmer.frequency.value = (preset.lfo || 0.05) * (0.7 + i * 0.45);
        const sg = this.ctx.createGain();
        sg.gain.value = vGain.gain.value * 0.22;
        shimmer.connect(sg);
        sg.connect(vGain.gain);
        shimmer.start();
        this.bedOscs.push(shimmer);
      });

      // optional sub-octave for body / grounding
      if (preset.sub) {
        const sub = this.ctx.createOscillator();
        sub.type = "sine";
        sub.frequency.value = preset.root / 2;
        const sgn = this.ctx.createGain();
        sgn.gain.value = 0.5;
        sub.connect(sgn); sgn.connect(this.bedFilter);
        sub.start();
        this.bedOscs.push(sub);
      }

      // very slow filter "breath"
      this.bedLfo = this.ctx.createOscillator();
      this.bedLfo.type = "sine";
      this.bedLfo.frequency.value = preset.lfo || 0.05;
      this.bedLfoGain = this.ctx.createGain();
      this.bedLfoGain.gain.value = preset.cutoff * 0.28;
      this.bedLfo.connect(this.bedLfoGain);
      this.bedLfoGain.connect(this.bedFilter.frequency);
      this.bedLfo.start();

      this.bedWet = preset.wet != null ? preset.wet : 0.22;
      this._applyMusic();
    }

    clearBed(immediate) {
      const ctx = this.ctx;
      // capture the current bed's nodes so we can fade them out independently while a
      // new bed builds on fresh nodes (a short crossfade instead of an abrupt cut).
      const oscs = this.bedOscs; this.bedOscs = [];
      const lfo = this.bedLfo; this.bedLfo = null;
      const lfoGain = this.bedLfoGain; this.bedLfoGain = null;
      const filter = this.bedFilter; this.bedFilter = null;
      const hp = this.bedHP; this.bedHP = null;
      const gain = this.bedGain; this.bedGain = null;
      this.bedWet = 0;
      if (this.reverbReturn && ctx) this.reverbReturn.gain.setTargetAtTime(0, ctx.currentTime, immediate ? 0.04 : 0.18);

      const teardown = () => {
        oscs.forEach((o) => { try { o.stop(); o.disconnect(); } catch (e) {} });
        if (lfo) { try { lfo.stop(); lfo.disconnect(); } catch (e) {} }
        if (lfoGain) { try { lfoGain.disconnect(); } catch (e) {} }
        if (filter) { try { filter.disconnect(); } catch (e) {} }
        if (hp) { try { hp.disconnect(); } catch (e) {} }
        if (gain) { try { gain.disconnect(); } catch (e) {} }
      };

      if (immediate || !ctx || !gain) { teardown(); return; }
      // fade the dry path down smoothly, then stop the oscillators once silent (no click)
      try { gain.gain.cancelScheduledValues(ctx.currentTime); gain.gain.setTargetAtTime(0, ctx.currentTime, 0.07); } catch (e) {}
      setTimeout(teardown, 300);
    }

    setBedLevel(v) { this.bedLevel = Math.max(0, Math.min(1, v)); this._applyMusic(); }

    _loop() {
      const tick = () => {
        if (!this.running) return;
        // Read the ACTUAL pan signal (panLfo -> panDepth) so the orb is phase-locked
        // to what the audio is doing. Fall back to the JS phase if the analyser is empty.
        let pos;
        if (this.panAnalyser) {
          this.panAnalyser.getFloatTimeDomainData(this._panBuf);
          const measured = this._panBuf[this._panBuf.length - 1]; // most recent sample
          pos = (this.panScale ? measured / this.panScale : measured); // back to [-width, width]
        } else {
          const t = performance.now();
          const dt = Math.min(0.05, (t - this._last) / 1000);
          this._last = t;
          this.phase += 2 * Math.PI * this.rate * dt;
          if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
          pos = Math.sin(this.phase) * this.width;
        }
        if (this.onTick) this.onTick(pos);
        // count a "set" each time we cross center moving left->right (one full sweep)
        const sign = pos >= 0 ? 1 : -1;
        if (sign !== this._lastSign && this._lastSign === -1 && this.onSet) this.onSet();
        this._lastSign = sign;
        this._raf = requestAnimationFrame(tick);
      };
      this._raf = requestAnimationFrame(tick);
    }

    setRate(hz) {
      this.rate = Math.max(0.05, hz);
      if (this.panLfo && this.ctx) this.panLfo.frequency.setTargetAtTime(this.rate, this.ctx.currentTime, 0.03);
    }
    setWidth(w) {
      this.width = Math.max(0, Math.min(1, w));
      if (this.panDepth && this.ctx) this.panDepth.gain.setTargetAtTime(this.width * this.panScale, this.ctx.currentTime, 0.03);
    }
    setToneOn(on) { this.toneOn = !!on; this._applyTone(); }
    setToneVolume(v) { this.toneVolume = Math.max(0, Math.min(1, v)); this._applyTone(); }
    setToneFreq(hz) {
      this.toneFreq = Math.max(60, Math.min(900, hz));
      if (this.osc && this.ctx) {
        this.osc.frequency.setTargetAtTime(this.toneFreq, this.ctx.currentTime, 0.03);
        this.osc2.frequency.setTargetAtTime(this.toneFreq * 1.5, this.ctx.currentTime, 0.03); // soft fifth above
      }
    }
    setMasterVolume(v) {
      this.masterVolume = Math.max(0, Math.min(1, v));
      if (this.running && this.ctx) {
        this.master.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.08);
      }
    }

    // ---- track / upload audio via a media element routed through the panner ----
    // Same-origin (file:// or hosted) pans correctly and gives native seek + position.
    _emitProgress() {
      if (this.onProgress && this.mediaEl) {
        this.onProgress(this.mediaEl.currentTime || 0, this.mediaEl.duration || 0);
      }
    }
    _savePos() {
      if (this.mediaEl && this._currentKey != null && this._currentKey !== "__preview") {
        try { this._positions[this._currentKey] = this.mediaEl.currentTime || 0; } catch (e) {}
      }
    }
    _stopProgressLoop() {
      if (this._progRaf) { cancelAnimationFrame(this._progRaf); this._progRaf = null; }
    }
    _startProgressLoop() {
      this._stopProgressLoop();
      const tick = () => {
        if (!this.mediaEl) return;
        this._savePos();
        this._emitProgress();
        this._progRaf = requestAnimationFrame(tick);
      };
      this._progRaf = requestAnimationFrame(tick);
    }
    _teardownMediaEl() {
      this._stopProgressLoop();
      this._savePos();
      if (this.mediaEl) {
        try { this.mediaEl.pause(); } catch (e) {}
        this.mediaEl.onended = null;
      }
      if (this.mediaSrc) { try { this.mediaSrc.disconnect(); } catch (e) {} }
      if (this._mediaObjUrl) { try { URL.revokeObjectURL(this._mediaObjUrl); } catch (e) {} this._mediaObjUrl = null; }
      this.mediaEl = null; this.mediaSrc = null;
    }

    _makeMediaEl(src, loop) {
      const el = new Audio();
      el.loop = !!loop;
      el.preload = "auto";
      if (src instanceof Blob) { this._mediaObjUrl = URL.createObjectURL(src); el.src = this._mediaObjUrl; }
      else { el.src = src; }
      try {
        this.mediaSrc = this.ctx.createMediaElementSource(el);
        this.mediaSrc.connect(this.mediaGain);
      } catch (e) {}
      this.mediaEl = el;
      return el;
    }

    // load a track / upload. `key` lets us remember & restore position per track.
    async loadMedia(src, key) {
      this._ensure();
      this._teardownMediaEl();
      this._currentKey = key != null ? key : src;
      const el = this._makeMediaEl(src, true);
      const resume = this._positions[this._currentKey] || 0;
      el.addEventListener("loadedmetadata", () => {
        if (resume > 0 && el.duration && resume < el.duration - 0.3) {
          try { el.currentTime = resume; } catch (e) {}
        }
        this._emitProgress();
      });
      if (this.running && this.source === "music") {
        try { await el.play(); } catch (e) {}
        this._startProgressLoop();
      }
    }
    clearMedia() {
      this._teardownMediaEl();
      this._currentKey = null;
    }

    // True crossfade to a new track: the new track starts on its OWN gain node and
    // fades up while the current one fades down, so they overlap (no hard cut, no gap).
    // Used by the sequencer so the per-step "fade" actually blends one clip into the next.
    async crossfadeTo(src, key, startAt, fadeSec) {
      this._ensure();
      const ctx = this.ctx;
      const fade = Math.max(0.04, fadeSec || 0);
      // capture the outgoing chain
      const outEl = this.mediaEl, outSrc = this.mediaSrc, outGain = this.mediaGain, outUrl = this._mediaObjUrl;
      this._savePos();

      // build the incoming chain on a fresh gain (starts silent)
      const inGain = ctx.createGain();
      inGain.gain.value = 0;
      inGain.connect(this.panner);
      const inEl = new Audio();
      inEl.loop = true; inEl.preload = "auto";
      let inUrl = null;
      if (src instanceof Blob) { inUrl = URL.createObjectURL(src); inEl.src = inUrl; } else { inEl.src = src; }
      let inSrc = null;
      try { inSrc = ctx.createMediaElementSource(inEl); inSrc.connect(inGain); } catch (e) {}
      const seek = () => { try { inEl.currentTime = startAt || 0; } catch (e) {} };
      if (inEl.readyState >= 1) seek(); else inEl.addEventListener("loadedmetadata", seek, { once: true });
      try { await inEl.play(); } catch (e) {}

      // overlap the ramps
      const now = ctx.currentTime;
      if (outGain) {
        outGain.gain.cancelScheduledValues(now);
        outGain.gain.setValueAtTime(outGain.gain.value, now);
        outGain.gain.linearRampToValueAtTime(0, now + fade);
      }
      inGain.gain.setValueAtTime(0, now);
      inGain.gain.linearRampToValueAtTime(this.bedLevel, now + fade);

      // promote the incoming chain to be the current one
      this.mediaEl = inEl; this.mediaSrc = inSrc; this.mediaGain = inGain; this._mediaObjUrl = inUrl;
      this._currentKey = key;
      this._startProgressLoop();

      // tear the outgoing chain down once it's silent
      setTimeout(() => {
        try { if (outEl) outEl.pause(); } catch (e) {}
        try { if (outSrc) outSrc.disconnect(); } catch (e) {}
        try { if (outGain) outGain.disconnect(); } catch (e) {}
        if (outUrl) { try { URL.revokeObjectURL(outUrl); } catch (e) {} }
      }, fade * 1000 + 150);
    }

    // seek current track to a fraction [0,1] of its duration
    seekFraction(frac) {
      if (!this.mediaEl || !this.mediaEl.duration) return;
      const t = Math.max(0, Math.min(1, frac)) * this.mediaEl.duration;
      try { this.mediaEl.currentTime = t; } catch (e) {}
      this._savePos();
      this._emitProgress();
    }

    // preview a track / upload (not looped) for the assignment dialog
    async previewMedia(src) {
      await this._resume();
      this.master.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.05);
      this._teardownMediaEl();
      this._currentKey = "__preview";
      const el = this._makeMediaEl(src, false);
      el.onended = () => { if (this.onPreviewEnded) this.onPreviewEnded(); };
      if (this.mediaGain) this.mediaGain.gain.setTargetAtTime(this.bedLevel || 0.7, this.ctx.currentTime, 0.1);
      try { await el.play(); } catch (e) {}
    }
    stopPreview() {
      this._currentKey = null;
      this._teardownMediaEl();
      if (this.mediaGain && this.ctx) this.mediaGain.gain.setTargetAtTime(this.running && this.source === "music" ? this.bedLevel : 0, this.ctx.currentTime, 0.1);
      if (!this.running && this.ctx) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
    }
    // preview an ambient bed (without starting the full session loop)
    async previewBed(preset) {
      await this._resume();
      this.master.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.05);
      this.loadBed(preset);
      const now = this.ctx.currentTime;
      if (this.bedGain) this.bedGain.gain.setTargetAtTime(this.bedLevel * 0.28, now, 0.2);
      if (this.reverbReturn) this.reverbReturn.gain.setTargetAtTime((this.bedWet || 0) * this.bedLevel, now, 0.3);
    }
    stopBedPreview() {
      this.clearBed();
      if (!this.running && this.ctx) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
    }

    // Estimate the tempo (BPM) of a track from its audio. Decodes a window of the
    // file, builds an onset/energy envelope, and autocorrelates over a musical BPM
    // range. Returns a number (BPM) or null. Heavy-ish but one-shot and offline.
    async detectBPM(src) {
      try {
        this._ensure();
        const ab = (src instanceof Blob) ? await src.arrayBuffer() : await (await fetch(src)).arrayBuffer();
        const tmp = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 44100, 44100);
        const decoded = await tmp.decodeAudioData(ab);
        const sr = decoded.sampleRate;
        const ch = decoded.getChannelData(0);
        // analyse up to 40s from 10s in (skip intros), downsample to envelope at ~200Hz
        const startS = Math.min(ch.length, Math.floor(10 * sr));
        const endS = Math.min(ch.length, startS + 40 * sr);
        const env = [];
        const win = Math.floor(sr / 200) || 220;
        let acc = 0, c = 0, prev = 0;
        for (let i = startS; i < endS; i++) {
          const v = Math.abs(ch[i]);
          acc += v; c++;
          if (c >= win) {
            const e = acc / c;
            env.push(Math.max(0, e - prev)); // positive flux = onset emphasis
            prev = e; acc = 0; c = 0;
          }
        }
        if (env.length < 100) return null;
        const fps = sr / win; // envelope samples per second (~200)
        const minBPM = 60, maxBPM = 180;
        let best = 0, bestLag = 0;
        for (let bpm = minBPM; bpm <= maxBPM; bpm += 1) {
          const lag = Math.round((60 / bpm) * fps);
          let sum = 0;
          for (let i = 0; i + lag < env.length; i++) sum += env[i] * env[i + lag];
          if (sum > best) { best = sum; bestLag = lag; }
        }
        if (!bestLag) return null;
        return Math.round((60 * fps) / bestLag);
      } catch (e) { return null; }
    }
  }

  window.BilateralEngine = BilateralEngine;

  /* Royalty-free generated ambient beds, one per emotion.
   * Mapped to music-&-emotion evidence: AROUSAL -> brightness (cutoff), movement
   * (lfo) and register; VALENCE -> mode (major = positive, minor = tender/pensive).
   * Every bed is consonant, slow and instrumental (resource-focused, never agitated).
   * Voices get chorus + per-voice shimmer + reverb in the engine, so the chord here
   * is just the harmonic skeleton.
   *   root = base pitch (Hz) · intervals = semitones from root · cutoff = warmth/brightness
   *   lfo = breath/movement rate (Hz) · wet = reverb amount · detune = chorus cents · sub = octave below */
  window.BEDS = {
    // --- Low arousal · positive (cool): low, dark, slow, minimal movement ---
    calm:       { name: "Still-water pad",    root: 130.81, type: "sine",     intervals: [0, 7, 12, 16],    cutoff: 760,  lfo: 0.045, wet: 0.30, detune: 5,           note: "C major, open & airy (no low third), soft, restful, gently positive." },
    safe:       { name: "Warm shelter chord", root: 110.00, type: "sine",     intervals: [0, 4, 7, 12],     cutoff: 600,  lfo: 0.035, wet: 0.26, detune: 7, sub: true, note: "Low, full A-major triad + sub-octave, resolved and enveloping, not searching." },
    grounded:   { name: "Earth drone",        root: 98.00,  type: "sine",     intervals: [0, 7, 12],        cutoff: 460,  lfo: 0.026, wet: 0.18, detune: 3, sub: true, note: "Deep G root + fifth + sub-octave, dark, stable, almost still. An anchor." },

    // --- High arousal · positive (warm): brighter, higher, more movement ---
    hopeful:    { name: "Rising major pad",   root: 146.83, type: "sine",     intervals: [0, 4, 7, 14],     cutoff: 1300, lfo: 0.085, wet: 0.34, detune: 6,           note: "D major add-9, bright, open and lifting (clearer optimism than a bittersweet maj7)." },
    curious:    { name: "Open wonder",        root: 164.81, type: "triangle", intervals: [0, 2, 7, 14],     cutoff: 1450, lfo: 0.12,  wet: 0.34, detune: 7,           note: "E sus2 + 9, fresh, unresolved 'question' that feels playful, not tense." },
    energised:  { name: "Warm shimmer",       root: 174.61, type: "triangle", intervals: [0, 4, 7, 12, 16], cutoff: 1650, lfo: 0.15,  wet: 0.24, detune: 8,           note: "F major spread to a high tenth, brightest, most-moving bed; warm energy, no agitation." },

    // --- Low arousal · neutral (soft): minor warmth, soft, introspective ---
    tender:     { name: "Intimate warmth",    root: 138.59, type: "sine",     intervals: [0, 3, 7, 14],     cutoff: 900,  lfo: 0.055, wet: 0.32, detune: 6,           note: "C# minor add-9, soft, close and consoling; the 'tender / longing' colour." },
    reflective: { name: "Quiet space",        root: 123.47, type: "sine",     intervals: [0, 3, 10, 14],    cutoff: 720,  lfo: 0.05,  wet: 0.40, detune: 5,           note: "B minor-7 (no fifth), sparse, open and pensive, with the longest reverb tail." },
  };

  /* Evidence-aligned "what to look for" music guidance per state. General guidance
   * from music & emotion-regulation research (tempo, mode, timbre), not specific tracks. */
  window.MUSIC_SUGGESTIONS = {
    calm:       ["Slow ambient or drone, ≤60 BPM", "Soft piano or strings, no percussion", "Nature beds, rain, gentle water"],
    safe:       ["Warm low strings or cello", "Steady, predictable, repetitive", "Wordless / hummed vocals"],
    grounded:   ["Deep drones, low frequencies", "Slow ~60 BPM pulse, heartbeat-like", "Singing bowls, sustained tones"],
    hopeful:    ["Major-key acoustic with a gentle lift", "Unhurried piano, rising line", "Soft uplifting strings"],
    curious:    ["Light, open, playful instrumental", "Suspended chords, gentle movement", "Sparse harp or music-box"],
    energised:  ["Warm major key, ~80 BPM", "Bright acoustic, not driving", "Avoid heavy beats / percussion"],
    tender:     ["Intimate solo piano or guitar", "Slow, minor-7 warmth", "Soft wordless vocals"],
    reflective: ["Spacious ambient, long reverb", "Slow minor-key piano", "Contemplative and sparse"],
  };
})();
