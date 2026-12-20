/**
 * Justice King v2.0 — ChangeGate (Deteksi Perubahan Frame Hemat CPU)
 * Adaptasi dari walidboulanouar/freefall (src/freefall/capture/gate.py)
 *
 * Membandingkan thumbnail grayscale kecil (default 96x60 = 5760 byte)
 * menggunakan Mean Absolute Difference (0..255). Frame hanya disimpan/diproses
 * bila perubahan >= threshold atau sudah melewati heartbeatMs.
 */
'use strict';

function meanAbsDiff(bufA, bufB) {
  if (!bufA || !bufB || bufA.length === 0 || bufB.length === 0) return 255.0;
  const len = Math.min(bufA.length, bufB.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += Math.abs(bufA[i] - bufB[i]);
  }
  return sum / len;
}

class ChangeGate {
  constructor(options = {}) {
    this.threshold = typeof options.threshold === 'number' ? options.threshold : 1.5;
    this.heartbeatMs = typeof options.heartbeatMs === 'number' ? options.heartbeatMs : 2000;
    this.lastThumb = null;
    this.lastKeptAt = null;
    this.lastScore = 255.0;
    this.keptCount = 0;
    this.skippedCount = 0;
  }

  /**
   * Evaluasi apakah frame baru perlu disimpan.
   * @param {Buffer|Uint8Array} thumbBytes Byte grayscale 96x60
   * @param {number} nowMs Timestamp dalam milidetik
   * @returns {{ keep: boolean, changed: boolean, heartbeat: boolean, score: number }}
   */
  check(thumbBytes, nowMs = Date.now()) {
    const score = meanAbsDiff(this.lastThumb, thumbBytes);
    const changed = score >= this.threshold;
    const heartbeat = this.lastKeptAt === null || (nowMs - this.lastKeptAt) >= this.heartbeatMs;
    const keep = changed || heartbeat;

    this.lastScore = Number(score.toFixed(2));
    if (keep) {
      this.lastThumb = thumbBytes ? Buffer.from(thumbBytes) : null;
      this.lastKeptAt = nowMs;
      this.keptCount += 1;
    } else {
      this.skippedCount += 1;
    }

    return { keep, changed, heartbeat, score: this.lastScore };
  }

  reset() {
    this.lastThumb = null;
    this.lastKeptAt = null;
    this.lastScore = 255.0;
  }

  getStats() {
    return {
      threshold: this.threshold,
      heartbeatMs: this.heartbeatMs,
      lastScore: this.lastScore,
      keptCount: this.keptCount,
      skippedCount: this.skippedCount
    };
  }
}

module.exports = { ChangeGate, meanAbsDiff };
