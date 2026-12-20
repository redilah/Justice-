/**
 * Justice King v2.0 — AdaptiveEnergyVAD (UMD: Browser & Node.js)
 * Adaptasi langsung dari walidboulanouar/freefall (src/freefall/audio/vad.py)
 *
 * Fitur:
 * - Adaptive noise floor (kalibrasi otomatis saat hening)
 * - Hangover 500ms (mencegah kata akhir terpotong)
 * - Noise Escape 750ms (suara kipas/AC stabil tidak menahan rekaman terbuka!)
 * - Pre-roll buffer (~300ms) agar suku kata pertama tidak hilang
 * - Early Pause trigger (220ms) untuk Early Transcription
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.JusticeVAD = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  function rmsDbfs(samples) {
    if (!samples || samples.length === 0) return -120.0;
    let acc = 0;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      acc += x * x;
    }
    const mean = acc / samples.length;
    if (mean <= 0) return -120.0;
    return 20 * Math.log10(Math.sqrt(mean));
  }

  class AdaptiveEnergyVAD {
    constructor(opts = {}) {
      this.rate = opts.rate || 16000;
      this.marginDb = opts.marginDb !== undefined ? opts.marginDb : 12.0;
      this.minDb = opts.minDb !== undefined ? opts.minDb : -45.0;
      this.startMs = opts.startMs !== undefined ? opts.startMs : 90;
      this.hangoverMs = opts.hangoverMs !== undefined ? opts.hangoverMs : 500;
      this.noiseEscapeMs = opts.noiseEscapeMs !== undefined ? opts.noiseEscapeMs : 750;
      this.noiseEscapeDb = opts.noiseEscapeDb !== undefined ? opts.noiseEscapeDb : 10.0;
      this.noiseSteadyDb = opts.noiseSteadyDb !== undefined ? opts.noiseSteadyDb : 6.0;
      this.earlyPauseMs = opts.earlyPauseMs !== undefined ? opts.earlyPauseMs : 220;
      this.maxUtteranceS = opts.maxUtteranceS !== undefined ? opts.maxUtteranceS : 16.0;
      this.preRollChunks = opts.preRollChunks || 10;

      this.noiseDb = -60.0;
      this._active = false;
      this._voicedSamples = 0;
      this._silentSamples = 0;
      this._steadySamples = 0;
      this._steadyLo = 0;
      this._steadyHi = 0;
      this._peakDb = -120.0;
      this._pre = [];
      this._buf = [];
      this._bufSamples = 0;
      this._earlyFired = false;
    }

    get thresholdDb() {
      return Math.max(this.minDb, this.noiseDb + this.marginDb);
    }

    get isActive() {
      return this._active;
    }

    feed(floatSamples) {
      if (!floatSamples || floatSamples.length === 0) return [];
      const chunk = floatSamples instanceof Float32Array ? floatSamples : Float32Array.from(floatSamples);
      const samples = chunk.length;
      const db = rmsDbfs(chunk);
      const voiced = db >= this.thresholdDb;
      const events = [];

      if (!voiced && !this._active) {
        this.noiseDb = 0.95 * this.noiseDb + 0.05 * db;
      }

      if (!this._active) {
        this._pre.push(chunk);
        if (this._pre.length > this.preRollChunks) this._pre.shift();

        this._voicedSamples = voiced ? this._voicedSamples + samples : 0;
        this._peakDb = voiced ? Math.max(this._peakDb, db) : -120.0;

        if (this._voicedSamples * 1000 >= this.startMs * this.rate) {
          this._active = true;
          this._silentSamples = 0;
          this._steadySamples = 0;
          this._earlyFired = false;
          this._buf = this._pre.slice();
          this._bufSamples = this._buf.reduce((s, a) => s + a.length, 0);
          events.push({ kind: 'start', db });
        }
        return events;
      }

      // Sedang merekam ucapan
      this._buf.push(chunk);
      this._bufSamples += samples;

      if (voiced) {
        this._peakDb = Math.max(this._peakDb, db);
        if (this._earlyFired) {
          this._earlyFired = false;
          events.push({ kind: 'early-cancel' });
        }
        this._silentSamples = 0;
      } else {
        this._silentSamples += samples;
      }

      this._trackSteadyNoise(db, voiced, samples);

      // Early pause trigger (untuk memulai STT lokal sebelum hangover berakhir!)
      if (
        !this._earlyFired &&
        this.earlyPauseMs > 0 &&
        this._silentSamples * 1000 >= this.earlyPauseMs * this.rate &&
        this._silentSamples * 1000 < this.hangoverMs * this.rate &&
        this._bufSamples >= Math.floor(this.rate * 0.35)
      ) {
        this._earlyFired = true;
        events.push({ kind: 'early', samples: this._mergeBuffer(), sampleCount: this._bufSamples });
      }

      const escaped = this.noiseEscapeMs > 0 && this._steadySamples * 1000 >= this.noiseEscapeMs * this.rate;
      if (escaped) {
        // Noise steady dianggap lantai ruangan baru
        this.noiseDb = Math.max(this.noiseDb, this._steadyHi);
      }

      const hangoverHit = this._silentSamples * 1000 >= this.hangoverMs * this.rate;
      const maxHit = this._bufSamples / this.rate >= this.maxUtteranceS;

      if (hangoverHit || escaped || maxHit) {
        const merged = this._mergeBuffer();
        const reason = escaped ? 'noise-escape' : maxHit ? 'max-length' : 'hangover';
        this._resetUtterance();
        events.push({ kind: 'end', reason, samples: merged, sampleCount: merged.length });
      }

      return events;
    }

    _trackSteadyNoise(db, voiced, samples) {
      if (!voiced) return;
      if (db > this._peakDb - this.noiseEscapeDb) {
        this._steadySamples = 0;
        return;
      }
      const lo = this._steadySamples ? Math.min(this._steadyLo, db) : db;
      const hi = this._steadySamples ? Math.max(this._steadyHi, db) : db;
      if (this._steadySamples && (hi - lo) <= this.noiseSteadyDb) {
        this._steadyLo = lo;
        this._steadyHi = hi;
        this._steadySamples += samples;
      } else {
        this._steadyLo = db;
        this._steadyHi = db;
        this._steadySamples = samples;
      }
    }

    _mergeBuffer() {
      const out = new Float32Array(this._bufSamples);
      let off = 0;
      for (let i = 0; i < this._buf.length; i++) {
        out.set(this._buf[i], off);
        off += this._buf[i].length;
      }
      return out;
    }

    _resetUtterance() {
      this._active = false;
      this._voicedSamples = 0;
      this._silentSamples = 0;
      this._steadySamples = 0;
      this._peakDb = -120.0;
      this._buf = [];
      this._bufSamples = 0;
      this._pre = [];
      this._earlyFired = false;
    }

    flush() {
      if (!this._active || this._bufSamples === 0) return [];
      const merged = this._mergeBuffer();
      this._resetUtterance();
      return [{ kind: 'end', reason: 'flush', samples: merged, sampleCount: merged.length }];
    }
  }

  return { AdaptiveEnergyVAD, rmsDbfs };
});
