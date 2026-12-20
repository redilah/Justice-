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
          runtimeId: cleanText(item.runtimeId || '', 100)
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

    while (this.snapshots.size > this.maxSnapshots) {
      const oldestKey = this.snapshots.keys().next().value;
      this.snapshots.delete(oldestKey);
    }

    return record;
  }

  getLatest() {
    if (!this.latestSnapshotId) return null;
    return this.snapshots.get(this.latestSnapshotId) || null;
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

      let score = 0;
      if (name === q) score = 100;
      else if (autoId === q) score = 96;
      else if (name.startsWith(q)) score = 82;
      else if (name.includes(q)) score = 70;
      else if (autoId.includes(q)) score = 62;
      else if (help.includes(q)) score = 50;
      else {
        const hitCount = tokens.filter((t) => t.length >= 2 && combined.includes(t)).length;
        if (hitCount === tokens.length && tokens.length > 0) {
          score = 55;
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
