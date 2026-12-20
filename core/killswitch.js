/**
 * Justice King v2.0 — KillSwitch Global
 * Adaptasi dari walidboulanouar/freefall (src/freefall/safety/killswitch.py)
 *
 * Tekan Esc dua kali dalam jendela `windowMs` (default 1000ms) untuk langsung
 * menghentikan seluruh aksi aktif, membatalkan antrean, dan melepas tombol tertahan.
 */
'use strict';

class KillSwitch {
  constructor(windowMs = 1000) {
    this.windowMs = windowMs;
    this._lastEscMs = null;
    this._stopped = false;
    this._reason = null;
    this._listeners = new Set();
    this._abortController = new AbortController();
  }

  /**
   * Masukkan timestamp key-down tombol Esc (ms).
   * Mengembalikan true bila kombinasi Esc 2x memicu penghentian darurat.
   */
  onEscape(nowMs = Date.now()) {
    if (this._lastEscMs !== null && nowMs >= this._lastEscMs && (nowMs - this._lastEscMs) <= this.windowMs) {
      this._lastEscMs = null;
      this.trigger('Esc ditekan 2 kali');
      return true;
    }
    this._lastEscMs = nowMs;
    return false;
  }

  trigger(reason = 'Dihentikan oleh pengguna') {
    if (this._stopped) return false;
    this._stopped = true;
    this._reason = String(reason || 'Dihentikan');
    try {
      this._abortController.abort(new Error(this._reason));
    } catch (_) {}
    for (const cb of this._listeners) {
      try {
        cb(this._reason);
      } catch (_) {}
    }
    return true;
  }

  reset() {
    this._stopped = false;
    this._reason = null;
    this._lastEscMs = null;
    this._abortController = new AbortController();
  }

  get stopped() {
    return this._stopped;
  }

  get reason() {
    return this._reason;
  }

  get signal() {
    return this._abortController.signal;
  }

  onStop(callback) {
    if (typeof callback !== 'function') return () => {};
    this._listeners.add(callback);
    return () => this._listeners.delete(callback);
  }
}

module.exports = { KillSwitch };
