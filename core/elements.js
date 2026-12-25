/**
 * Justice King v2.0 — Element Table & STALE_REF Guard
 * Adaptasi dari walidboulanouar/freefall (src/freefall/elements.py)
 *
 * Fitur:
 * - Prioritas layer teratas: dialog -> menu -> popover -> sheet -> content
 * - Sanitasi karakter format tak terlihat (Unicode Cf: zero-width space, bidi, dll.)
 *   agar "Se\u200bnd" terbaca "Send" oleh SafetyGate!
 * - Qualified reference (@<snapshotId>:e<N>) & verifikasi ulang fail-closed (STALE_REF).
 */
'use strict';

const crypto = require('crypto');
const { phoneticKey, tokenSimilarity } = require('./ocrMatcher');

const MAX_TEXT = 200;
const MAX_ELEMENTS = 200;
const MAX_SNAPSHOTS = 20;
const QUALIFIED_REF_RE = /^@(s[a-z0-9]{7}):e(\d+)$/i;

const LAYER_PRIORITY = {
  dialog: 0,
  menu: 1,
  popover: 2,
  sheet: 3,
  toolbar: 4,
  content: 5
};

const FORMAT_CHARS_RE = /\p{Cf}/gu;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/g;

/**
 * Bersihkan label elemen dari karakter format tak terlihat (anti-spoofing)
 * dan rapikan whitespace dalam satu baris.
 */
function cleanText(value, maxLen = MAX_TEXT) {
  if (typeof value !== 'string') return '';
  const stripped = value
    .replace(FORMAT_CHARS_RE, '')
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.slice(0, maxLen);
}

function normalizeRole(role) {
  const r = cleanText(String(role || 'unknown'), 48).toLowerCase();
  return r.replace(/^controltype\./, '');
}

function normalizeRect(rect) {
  const r = rect && typeof rect === 'object' ? rect : {};
  const x = Math.round(Number(r.x) || 0);
  const y = Math.round(Number(r.y) || 0);
  const w = Math.max(0, Math.round(Number(r.w) || 0));
  const h = Math.max(0, Math.round(Number(r.h) || 0));
  return {
    x,
    y,
    w,
    h,
    centerX: Math.round(x + w / 2),
    centerY: Math.round(y + h / 2)
  };
}

function rectEqualWithTolerance(a, b, tol = 12) {
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) <= tol &&
    Math.abs(a.y - b.y) <= tol &&
    Math.abs(a.w - b.w) <= tol &&
    Math.abs(a.h - b.h) <= tol
  );
}

function generateSnapshotId() {
  return 's' + crypto.randomBytes(4).toString('hex').slice(0, 7);
}

function parseQualifiedRef(ref) {
  const m = QUALIFIED_REF_RE.exec(String(ref || '').trim());
  if (!m) return null;
  return { snapshotId: m[1].toLowerCase(), index: Number(m[2]) };
}

class ElementStore {
  constructor(maxSnapshots = MAX_SNAPSHOTS) {
    this.maxSnapshots = maxSnapshots;
    this.snapshots = new Map();
    this.latestSnapshotId = null;
    this.latestByHwnd = new Map();
    this.latestByProcess = new Map();
  }

  /**
   * Simpan snapshot UIA mentah dari NativeHost ke tabel terstruktur & terurut layer.
   */
  ingest(rawSnapshot) {
    const snapshotId = generateSnapshotId();
    const rawList = Array.isArray(rawSnapshot.elements) ? rawSnapshot.elements : [];

    const normalized = rawList
      .slice(0, MAX_ELEMENTS)
      .map((item) => {
        const layer = LAYER_PRIORITY[item.layer] !== undefined ? item.layer : 'content';
        return {
          hwnd: Number(rawSnapshot.hwnd) || 0,
          role: normalizeRole(item.role),
          name: cleanText(item.name || ''),
          value: cleanText(item.value || '', 120),
          help: cleanText(item.help || '', 120),
          automationId: cleanText(item.automationId || '', 100),
          className: cleanText(item.className || '', 80),
          layer,
          inDialog: layer === 'dialog' || Boolean(item.inDialog),
          isPassword: Boolean(item.isPassword),
          enabled: item.enabled !== false,
          offscreen: Boolean(item.offscreen),
          patterns: Array.isArray(item.patterns) ? item.patterns.map((p) => cleanText(String(p), 32)).filter(Boolean) : [],
          rect: normalizeRect(item.rect),
          runtimeId: cleanText(item.runtimeId || '', 100),
          rangeMin: item.rangeMin !== undefined ? Number(item.rangeMin) : undefined,
          rangeMax: item.rangeMax !== undefined ? Number(item.rangeMax) : undefined,
          rangeVal: item.rangeVal !== undefined ? Number(item.rangeVal) : undefined
        };
      })
      .sort((a, b) => {
        const lp = (LAYER_PRIORITY[a.layer] ?? 9) - (LAYER_PRIORITY[b.layer] ?? 9);
        if (lp !== 0) return lp;
        if (a.rect.y !== b.rect.y) return a.rect.y - b.rect.y;
        return a.rect.x - b.rect.x;
      })
      .map((el, idx) => ({
        ...el,
        index: idx + 1,
        ref: `@${snapshotId}:e${idx + 1}`
      }));

    const record = {
      snapshotId,
      createdAt: Date.now(),
      timestamp: new Date().toISOString(),
      hwnd: Number(rawSnapshot.hwnd) || 0,
      processName: cleanText(rawSnapshot.processName || 'Desktop', 80),
      windowTitle: cleanText(rawSnapshot.windowTitle || '', 180),
      windowRect: normalizeRect(rawSnapshot.windowRect),
      scannedNodes: Number(rawSnapshot.scannedNodes) || normalized.length,
      elementCount: normalized.length,
      elements: normalized
    };

    this.snapshots.set(snapshotId, record);
    this.latestSnapshotId = snapshotId;
    if (record.hwnd > 0) {
      this.latestByHwnd.set(record.hwnd, snapshotId);
    }
    const procKey = String(record.processName || '').toLowerCase();
    if (procKey) {
      this.latestByProcess.set(procKey, snapshotId);
    }

    while (this.snapshots.size > this.maxSnapshots) {
      const oldestKey = this.snapshots.keys().next().value;
      this.snapshots.delete(oldestKey);
      for (const [h, sid] of this.latestByHwnd) {
        if (sid === oldestKey) this.latestByHwnd.delete(h);
      }
      for (const [p, sid] of this.latestByProcess) {
        if (sid === oldestKey) this.latestByProcess.delete(p);
      }
    }

    return record;
  }

  getLatest() {
    if (!this.latestSnapshotId) return null;
    return this.snapshots.get(this.latestSnapshotId) || null;
  }

  /**
   * Ambil snapshot UIA terakhir milik jendela tertentu (tahan berpindah antar aplikasi!).
   * Fail-closed: kembalikan null bila kedaluwarsa, judul berbeda, atau ukuran/posisi jendela berubah >16px.
   */
  getLatestForWindow(fg, maxAgeMs = 15000) {
    if (!fg || typeof fg !== 'object') return null;
    const hwnd = Number(fg.hwnd) || 0;
    let snap = null;
    if (hwnd > 0 && this.latestByHwnd.has(hwnd)) {
      snap = this.snapshots.get(this.latestByHwnd.get(hwnd)) || null;
    }
    if (!snap && fg.processName) {
      const procKey = cleanText(String(fg.processName), 80).toLowerCase();
      const sid = this.latestByProcess.get(procKey);
      const cand = sid ? this.snapshots.get(sid) : null;
      if (cand) {
        const fgTitle = cleanText(String(fg.windowTitle || ''), 180).toLowerCase();
        const snapTitle = String(cand.windowTitle || '').toLowerCase();
        if (!fgTitle || !snapTitle || fgTitle === snapTitle) {
          snap = cand;
        }
      }
    }
    if (!snap) return null;
    if (maxAgeMs > 0 && (Date.now() - snap.createdAt) > maxAgeMs) return null;
    if (fg.rect && fg.rect.w > 120 && fg.rect.h > 80 && snap.windowRect && snap.windowRect.w > 120 && snap.windowRect.h > 80) {
      if (!rectEqualWithTolerance(normalizeRect(fg.rect), snap.windowRect, 16)) {
        return null;
      }
    }
    return snap;
  }

  resolveRef(ref) {
    const parsed = parseQualifiedRef(ref);
    if (!parsed) {
      return { ok: false, code: 'INVALID_REF', error: `Format referensi tidak valid: "${ref}"` };
    }
    const snap = this.snapshots.get(parsed.snapshotId);
    if (!snap) {
      return { ok: false, code: 'STALE_REF', error: `Snapshot "${parsed.snapshotId}" sudah kedaluwarsa.` };
    }
    const el = snap.elements.find((e) => e.index === parsed.index);
    if (!el) {
      return { ok: false, code: 'STALE_REF', error: `Elemen ${ref} tidak ditemukan di snapshot.` };
    }
    return { ok: true, snapshot: snap, element: el };
  }

  /**
   * Cari elemen berdasarkan indeks singkat (#N) pada snapshot terbaru.
   */
  resolveIndex(index, snapshotId = null) {
    const snap = snapshotId ? this.snapshots.get(snapshotId) : this.getLatest();
    if (!snap) return { ok: false, code: 'NO_SNAPSHOT', error: 'Belum ada snapshot UIA aktif.' };
    const el = snap.elements.find((e) => e.index === Number(index));
    if (!el) return { ok: false, code: 'STALE_REF', error: `Elemen #${index} tidak ada di snapshot terbaru.` };
    return { ok: true, snapshot: snap, element: el };
  }

  /**
   * Cari elemen terbaik secara semantik dengan prioritas layer teratas (dialog/menu > content).
   * Fail-closed: kembalikan null bila tidak ada kecocokan skor layak!
   */
  findBestMatch(targetQuery, snapshot = null, options = {}) {
    const snap = snapshot || this.getLatest();
    if (!snap || !Array.isArray(snap.elements) || snap.elements.length === 0) return null;

    const q = cleanText(String(targetQuery || '')).toLowerCase();
    if (!q) return null;
    const qPhon = phoneticKey(q);
    const tokens = q.split(/\s+/).filter(Boolean);
    const preferredRoles = Array.isArray(options.roles) ? options.roles.map((r) => r.toLowerCase()) : null;

    let best = null;
    let bestScore = 0;

    for (const el of snap.elements) {
      if (el.offscreen || el.rect.w <= 0 || el.rect.h <= 0) continue;
      if (options.enabledOnly !== false && !el.enabled) continue;
      if (preferredRoles && preferredRoles.length > 0 && !preferredRoles.includes(el.role)) continue;

      const name = (el.name || '').toLowerCase();
      const autoId = (el.automationId || '').toLowerCase();
      const help = (el.help || '').toLowerCase();
      const combined = `${name} ${autoId} ${help}`.trim();
      if (!combined) continue;

      const namePhon = phoneticKey(name);
      const combPhon = phoneticKey(combined);
      const combTokens = combined.split(/\s+/).filter(Boolean);

      let score = 0;
      if (name === q) score = 100;
      else if (autoId === q) score = 96;
      else if (qPhon && namePhon === qPhon) score = 94;
      else if (name.startsWith(q)) score = 82;
      else if (name.includes(q)) score = 70;
      else if (qPhon.length >= 3 && namePhon.includes(qPhon)) score = 68;
      else if (autoId.includes(q)) score = 62;
      else if (qPhon.length >= 3 && combPhon.includes(qPhon)) score = 58;
      else if (help.includes(q)) score = 50;
      else {
        let hitCount = 0;
        let sumSim = 0;
        for (const t of tokens) {
          if (t.length < 2) continue;
          if (combined.includes(t)) {
            hitCount++;
            sumSim += 1.0;
          } else {
            let bestTok = 0;
            for (const ct of combTokens) {
              const s = tokenSimilarity(t, ct);
              if (s > bestTok) bestTok = s;
            }
            if (bestTok >= (t.length >= 4 ? 0.68 : 0.78)) {
              hitCount++;
              sumSim += bestTok;
            }
          }
        }
        if (hitCount === tokens.length && tokens.length > 0) {
          score = Math.round(46 + (sumSim / tokens.length) * 14);
        } else if (hitCount > 0 && hitCount >= Math.ceil(tokens.length * 0.6)) {
          score = 35 + hitCount * 5;
        }
      }

      if (score === 0) continue;

      // Bonus prioritas layer atas (modal/dialog/menu diutamakan!)
      const layerBonus = Math.max(0, 15 - (LAYER_PRIORITY[el.layer] ?? 5) * 3);
      // Bonus kecil untuk tombol/edit interaktif
      const roleBonus = ['button', 'menuitem', 'edit', 'tabitem', 'hyperlink', 'checkbox'].includes(el.role) ? 4 : 0;
      const total = score + layerBonus + roleBonus;

      if (total > bestScore) {
        bestScore = total;
        best = el;
      }
    }

    if (!best || bestScore < 40) return null;
    return { element: best, score: bestScore, snapshot: snap };
  }

  /**
   * Verifikasi ulang kecocokan elemen lama vs hasil re-read UIA (STALE_REF guard).
   */
  verifyElementFreshness(expected, fresh) {
    if (!expected || !fresh) {
      return { ok: false, code: 'STALE_REF', reason: 'Elemen sudah tidak ada di pohon aksesibilitas.' };
    }
    if (normalizeRole(expected.role) !== normalizeRole(fresh.role)) {
      return { ok: false, code: 'STALE_REF', reason: `Role berubah: "${expected.role}" -> "${fresh.role}".` };
    }
    const expName = cleanText(expected.name || '').toLowerCase();
    const freshName = cleanText(fresh.name || '').toLowerCase();
    if (expName !== freshName) {
      return { ok: false, code: 'STALE_REF', reason: `Label berubah: "${expected.name}" -> "${fresh.name}".` };
    }
    const expRect = normalizeRect(expected.rect);
    const freshRect = normalizeRect(fresh.rect);
    if (!rectEqualWithTolerance(expRect, freshRect, 16)) {
      return { ok: false, code: 'STALE_REF', reason: 'Posisi/ukuran elemen telah bergeser.' };
    }
    return { ok: true };
  }
}

module.exports = {
  ElementStore,
  cleanText,
  normalizeRole,
  normalizeRect,
  parseQualifiedRef,
  LAYER_PRIORITY
};
