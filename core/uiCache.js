/**
 * Justice King — Self-Learning UI Cache (core/uiCache.js)
 *
 * Menyimpan posisi relatif (rx, ry, rw, rh) tombol/ikon/elemen yang BERHASIL
 * ditemukan & terverifikasi mengubah layar (dari UIA, OCR, atau Vision Grounder).
 *
 * Manfaat:
 * - Sekali ditemukan lewat Vision/OCR -> pemakaian berikutnya langsung 0ms & 0 kuota API!
 * - Menyimpan rasio terhadap jendela aktif (tahan geser & resize proporsional).
 * - Untuk browser (Chrome/Edge/Firefox/Brave/Opera), ikut mengikat konteks situs
 *   agar tombol di YouTube tidak bertabrakan dengan tombol di Gmail/GitHub.
 * - Self-healing: bila klik dari cache gagal terverifikasi 2x berturut-turut,
 *   entri otomatis dihapus agar dicari ulang lewat UIA -> OCR -> Vision.
 * - Hemat RAM & disk (maks 300 entri, JSON ringkas).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');
const { normalizeText, phoneticKey } = require('./ocrMatcher');

const MAX_ENTRIES = 300;
const MAX_FAILS = 2;
const BROWSER_RE = /^(chrome|msedge|firefox|brave|opera|applicationframehost)$/i;

function normalizeProcess(proc) {
  return String(proc || 'desktop')
    .replace(/\.exe$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'desktop';
}

function extractWindowScope(procName, windowTitle) {
  const proc = normalizeProcess(procName);
  if (!BROWSER_RE.test(proc)) return proc;

  const title = String(windowTitle || '').trim().toLowerCase();
  if (!title) return proc;

  // Ambil segmen situs paling stabil (biasanya setelah " - " terakhir sebelum nama browser)
  const stripped = title
    .replace(/\s*[-–—|]\s*(google chrome|microsoft edge|mozilla firefox|brave|opera|personal|work).*$/i, '')
    .trim();
  const knownSites = [
    ['youtube', /\byoutube\b/i],
    ['whatsapp', /\bwhatsapp\b/i],
    ['github', /\bgithub\b/i],
    ['gmail', /\bgmail\b/i],
    ['instagram', /\binstagram\b/i],
    ['tiktok', /\btiktok\b/i],
    ['chatgpt', /\bchatgpt\b/i],
    ['canva', /\bcanva\b/i],
    ['spotify', /\bspotify\b/i],
    ['telegram', /\btelegram\b/i],
    ['discord', /\bdiscord\b/i],
    ['google_drive', /\bgoogle drive\b/i],
    ['google_docs', /\bgoogle docs\b/i],
    ['google_sheets', /\bgoogle sheets\b/i]
  ];
  for (const [slug, re] of knownSites) {
    if (re.test(stripped)) return `${proc}:${slug}`;
  }
  const tokens = normalizeText(stripped).split(' ').filter((t) => t.length >= 3).slice(-2);
  return tokens.length > 0 ? `${proc}:${tokens.join('_')}` : proc;
}

function getAspectBucket(rect) {
  if (!rect || rect.w <= 120 || rect.h <= 120) return 'screen';
  const r = rect.w / rect.h;
  if (r < 0.85) return 'tall';
  if (r < 1.35) return 'square';
  if (r < 2.1) return 'wide';
  return 'ultrawide';
}

function makeCacheKey(fg, target) {
  const scope = extractWindowScope(fg?.processName, fg?.windowTitle);
  const tNorm = normalizeText(target);
  if (!tNorm) return null;
  const bucket = getAspectBucket(fg?.rect);
  return `${scope}::${bucket}::${tNorm}`;
}

function isValidWinRect(rect) {
  return Boolean(rect && Number(rect.w) > 120 && Number(rect.h) > 120);
}

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

class UiCache {
  constructor(options = {}) {
    this.enabled = options.enabled !== undefined ? Boolean(options.enabled) : Boolean(config.UI_CACHE_ENABLED);
    this.filePath = options.filePath || config.UI_CACHE_FILE;
    this.persist = options.persist !== false;
    this.maxEntries = Number(options.maxEntries) || MAX_ENTRIES;
    this.debounceMs = Math.max(0, Number(options.debounceMs) || 0);
    this.entries = {};
    this._loaded = false;
    this._saveTimer = null;
    this._dirty = false;
    this._writing = false;
    this._dirReady = false;
    if (this.persist && this.enabled) {
      this._load();
    } else {
      this._loaded = true;
    }
  }

  _load() {
    this._loaded = true;
    try {
      if (!this.filePath || !fs.existsSync(this.filePath)) {
        this.entries = {};
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(raw || '{}');
      if (parsed && typeof parsed.entries === 'object' && parsed.entries !== null) {
        this.entries = parsed.entries;
      } else {
        this.entries = {};
      }
    } catch (err) {
      if (process.env.DEBUG_JUSTICE) console.warn('[UiCache] Gagal load cache:', err.message);
      this.entries = {};
    }
  }

  _serialize() {
    this._prune();
    return JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), entries: this.entries });
  }

  _saveSync() {
    if (!this.persist || !this.filePath) return;
    try {
      if (!this._dirReady) {
        const dir = path.dirname(this.filePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        this._dirReady = true;
      }
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, this._serialize(), 'utf8');
      fs.renameSync(tmp, this.filePath);
      this._dirty = false;
    } catch (err) {
      if (process.env.DEBUG_JUSTICE) console.warn('[UiCache] Gagal simpan cache:', err.message);
    }
  }

  async _saveAsync() {
    if (!this.persist || !this.filePath || !this._dirty) return;
    if (this._writing) return;
    this._writing = true;
    try {
      while (this._dirty) {
        this._dirty = false;
        const payload = this._serialize();
        if (!this._dirReady) {
          await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
          this._dirReady = true;
        }
        const tmp = `${this.filePath}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, payload, 'utf8');
        await fs.promises.rename(tmp, this.filePath);
      }
    } catch (err) {
      if (process.env.DEBUG_JUSTICE) console.warn('[UiCache] Gagal async save cache:', err.message);
    } finally {
      this._writing = false;
    }
  }

  _save() {
    if (!this.persist || !this.filePath) return;
    if (this.debounceMs <= 0) {
      this._saveSync();
      return;
    }
    this._dirty = true;
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this._saveAsync().catch(() => {});
    }, this.debounceMs);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }

  flush() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    if (this._dirty) {
      this._saveSync();
    }
  }

  _prune() {
    const keys = Object.keys(this.entries);
    if (keys.length <= this.maxEntries) return;
    keys.sort((a, b) => (this.entries[a].lastOkAt || 0) - (this.entries[b].lastOkAt || 0));
    const removeCount = keys.length - this.maxEntries;
    for (let i = 0; i < removeCount; i++) {
      delete this.entries[keys[i]];
    }
  }

  /**
   * Cari target terverifikasi di cache untuk jendela aktif.
   * Mengembalikan { key, entry, rect, x, y } atau null bila belum ada / tidak valid.
   */
  lookup(fg, target, options = {}) {
    if (!this.enabled || !fg || !target) return null;
    if (!this._loaded) this._load();

    const exactKey = makeCacheKey(fg, target);
    if (!exactKey) return null;

    let key = exactKey;
    let entry = this.entries[key];

    // Fallback toleransi fonetik ringan (mis. "seting" -> "setting") dalam scope + bucket yang sama
    if (!entry) {
      const scope = extractWindowScope(fg?.processName, fg?.windowTitle);
      const bucket = getAspectBucket(fg?.rect);
      const prefix = `${scope}::${bucket}::`;
      const qPhon = phoneticKey(target);
      if (qPhon && qPhon.length >= 4) {
        for (const [k, v] of Object.entries(this.entries)) {
          if (!k.startsWith(prefix)) continue;
          if (v && v.phon === qPhon && (v.fails || 0) < MAX_FAILS && (v.hits || 0) >= 1) {
            key = k;
            entry = v;
            break;
          }
        }
      }
    }

    if (!entry) return null;
    if ((entry.fails || 0) >= MAX_FAILS || (entry.hits || 0) < 1) return null;

    const minAgeMs = options.maxAgeMs || (30 * 24 * 60 * 60 * 1000);
    if (entry.lastOkAt && (Date.now() - entry.lastOkAt) > minAgeMs) return null;

    const winRect = fg?.rect;
    let baseRect = null;
    if (entry.coordScope === 'window' && isValidWinRect(winRect)) {
      baseRect = winRect;
    } else if (entry.coordScope === 'screen' && options.screenWidth > 0 && options.screenHeight > 0) {
      baseRect = { x: 0, y: 0, w: options.screenWidth, h: options.screenHeight };
    } else if (entry.coordScope === 'window') {
      return null;
    } else {
      return null;
    }

    const cx = Math.round(baseRect.x + clamp01(entry.rx) * baseRect.w);
    const cy = Math.round(baseRect.y + clamp01(entry.ry) * baseRect.h);
    const rw = Math.max(16, Math.round(clamp01(entry.rw || 0.03) * baseRect.w));
    const rh = Math.max(16, Math.round(clamp01(entry.rh || 0.03) * baseRect.h));
    const x = Math.max(baseRect.x, Math.round(cx - rw / 2));
    const y = Math.max(baseRect.y, Math.round(cy - rh / 2));

    // Pastikan koordinat tetap berada di dalam jendela/layar aktif
    if (cx < baseRect.x || cx > baseRect.x + baseRect.w || cy < baseRect.y || cy > baseRect.y + baseRect.h) {
      return null;
    }

    return {
      key,
      entry,
      source: 'cache',
      x: cx,
      y: cy,
      label: entry.label || target,
      rect: { x, y, w: rw, h: rh, centerX: cx, centerY: cy }
    };
  }

  /**
   * Simpan atau perkuat posisi tombol/ikon yang BERHASIL & terverifikasi.
   */
  recordSuccess(fg, target, rect, meta = {}) {
    if (!this.enabled || !fg || !target || !rect) return null;
    const key = makeCacheKey(fg, target);
    if (!key) return null;

    const winRect = fg?.rect;
    let coordScope = 'window';
    let baseRect = null;
    if (isValidWinRect(winRect)) {
      coordScope = 'window';
      baseRect = winRect;
    } else if (meta.screenWidth > 0 && meta.screenHeight > 0) {
      coordScope = 'screen';
      baseRect = { x: 0, y: 0, w: meta.screenWidth, h: meta.screenHeight };
    } else {
      return null;
    }

    const cx = rect.centerX !== undefined ? rect.centerX : (rect.x + rect.w / 2);
    const cy = rect.centerY !== undefined ? rect.centerY : (rect.y + rect.h / 2);
    const rx = Number(clamp01((cx - baseRect.x) / baseRect.w).toFixed(4));
    const ry = Number(clamp01((cy - baseRect.y) / baseRect.h).toFixed(4));
    const rw = Number(clamp01((rect.w || 32) / baseRect.w).toFixed(4));
    const rh = Number(clamp01((rect.h || 32) / baseRect.h).toFixed(4));

    const prev = this.entries[key];
    const now = Date.now();
    this.entries[key] = {
      key,
      scope: extractWindowScope(fg?.processName, fg?.windowTitle),
      processName: String(fg?.processName || 'Desktop').slice(0, 60),
      target: String(target).trim().slice(0, 80),
      phon: phoneticKey(target),
      label: String(meta.label || target).trim().slice(0, 80),
      coordScope,
      aspectBucket: getAspectBucket(fg?.rect),
      rx,
      ry,
      rw,
      rh,
      source: String(meta.source || 'vision'),
      hits: (prev?.hits || 0) + 1,
      fails: 0,
      createdAt: prev?.createdAt || now,
      lastOkAt: now
    };

    this._save();
    return this.entries[key];
  }

  /**
   * Tandai kegagalan verifikasi untuk entri cache; hapus otomatis bila gagal >= MAX_FAILS.
   */
  recordFailure(fg, target, explicitKey = null) {
    if (!this.enabled) return { removed: false };
    const key = explicitKey || makeCacheKey(fg, target);
    if (!key || !this.entries[key]) return { removed: false };

    const entry = this.entries[key];
    entry.fails = (entry.fails || 0) + 1;
    entry.lastFailAt = Date.now();
    let removed = false;
    if (entry.fails >= MAX_FAILS) {
      delete this.entries[key];
      removed = true;
    }
    this._save();
    return { removed, fails: entry.fails, key };
  }

  list() {
    if (!this._loaded) this._load();
    return Object.values(this.entries).sort((a, b) => (b.lastOkAt || 0) - (a.lastOkAt || 0));
  }

  clear() {
    this.entries = {};
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    this._dirty = false;
    this._saveSync();
    return { ok: true, count: 0 };
  }

  getStats() {
    if (!this._loaded) this._load();
    const values = Object.values(this.entries);
    return {
      enabled: this.enabled,
      count: values.length,
      maxEntries: this.maxEntries,
      filePath: this.persist ? this.filePath : '(in-memory)'
    };
  }
}

module.exports = {
  UiCache,
  extractWindowScope,
  getAspectBucket,
  makeCacheKey,
  normalizeProcess
};
