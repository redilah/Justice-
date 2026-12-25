/**
 * Justice King — Local Saved WhatsApp Contacts Directory (core/waContacts.js)
 *
 * Membaca daftar kontak tersimpan lokal dari `data/wa_contacts.json` (gitignored, zero-leak!).
 * Digunakan oleh `resolveWaContact()` untuk mencocokkan nama panggilan/typo Whisper secara instan 0ms.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeText, phoneticKey, tokenSimilarity } = require('./ocrMatcher');

const DEFAULT_FILE = path.resolve(__dirname, '..', 'data', 'wa_contacts.json');
const STAT_TTL_MS = 2500;

let cache = { mtimeMs: -1, checkedAt: 0, path: '', items: [], exactMap: null, phonMap: null };

function buildIndexes(items) {
  const exactMap = new Map();
  const phonMap = new Map();
  for (const item of items) {
    if (item.norm && !exactMap.has(item.norm)) exactMap.set(item.norm, item);
    if (item.phon && item.phon.length >= 4 && !phonMap.has(item.phon)) phonMap.set(item.phon, item);
  }
  return { exactMap, phonMap };
}

function normalizeContactQuery(raw) {
  return normalizeText(raw)
    .replace(/\b(?:sio|cio|seo|zio|see\s+o|si\s+o|c\s+e\s+o)\b/g, 'ceo')
    .replace(/\b(?:ka|kakak|ck)\b/g, 'kak')
    .replace(/\b(?:bg|abang|abng)\b/g, 'bang')
    .replace(/\b(?:buk|ibu)\b/g, 'bu')
    .replace(/\b(?:bapak|pk)\b/g, 'pak')
    .replace(/\b(?:presiden|pres)\b/g, 'president')
    .replace(/\s+/g, ' ')
    .trim();
}

function loadSavedWaContacts(filePath = DEFAULT_FILE) {
  try {
    const now = Date.now();
    if (filePath === DEFAULT_FILE && cache.path === filePath && cache.mtimeMs >= 0 && (now - cache.checkedAt) < STAT_TTL_MS) {
      return cache.items;
    }
    if (!fs.existsSync(filePath)) return [];
    const stat = fs.statSync(filePath);
    if (cache.path === filePath && cache.mtimeMs === stat.mtimeMs) {
      cache.checkedAt = now;
      return cache.items;
    }
    // Strip UTF-8 BOM agar file hasil PowerShell Export/Out-File tetap valid JSON!
    const rawText = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const raw = JSON.parse(rawText);
    const arr = Array.isArray(raw?.contacts)
      ? raw.contacts.map((c) => (typeof c === 'string' ? c : String(c?.name || '').trim())).filter(Boolean)
      : [];
    const seen = new Set();
    const items = [];
    for (const name of arr) {
      const norm = normalizeContactQuery(name);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      const tokens = norm.split(' ').filter(Boolean);
      items.push({
        name,
        norm,
        phon: phoneticKey(norm),
        tokens,
        tokenPhons: tokens.map(phoneticKey)
      });
    }
    cache = { mtimeMs: stat.mtimeMs, checkedAt: now, path: filePath, items, ...buildIndexes(items) };
    return items;
  } catch (err) {
    console.warn(`[waContacts] Gagal memuat ${filePath}: ${err.message}`);
    return [];
  }
}

/**
 * Cari kontak tersimpan terbaik dari ucapan pengguna (fail-closed skor >= 82).
 * Mengembalikan `{ name, score, alts }` atau `null` bila tidak ada kecocokan kuat.
 */
function findSavedWaContact(rawQuery, opts = {}) {
  const qNorm = normalizeContactQuery(rawQuery);
  if (!qNorm || qNorm.length < 2) return null;
  const qPhon = phoneticKey(qNorm);
  const qTokens = qNorm.split(' ').filter(Boolean);
  const qTokenPhons = qTokens.map(phoneticKey);
  const useCache = !Array.isArray(opts.overrideItems);
  const items = useCache
    ? loadSavedWaContacts(opts.filePath || DEFAULT_FILE)
    : opts.overrideItems.map((n) => {
        const name = typeof n === 'string' ? n : String(n?.name || '');
        const norm = normalizeContactQuery(name);
        const tokens = norm.split(' ').filter(Boolean);
        return { name, norm, phon: phoneticKey(norm), tokens, tokenPhons: tokens.map(phoneticKey) };
      });

  // Fast-path O(1): exact & exact phonetic map lookup
  if (useCache && cache.exactMap) {
    const exactHit = cache.exactMap.get(qNorm) || (qPhon.length >= 4 && cache.phonMap ? cache.phonMap.get(qPhon) : null);
    if (exactHit) {
      return {
        name: exactHit.name,
        score: cache.exactMap.get(qNorm) === exactHit ? 100 : 96,
        alts: exactHit.name.toLowerCase() !== String(rawQuery || '').toLowerCase()
          ? [exactHit.name, String(rawQuery || '').trim()]
          : [exactHit.name]
      };
    }
  }

  let best = null;
  for (const item of items) {
    let score = 0;
    if (item.norm === qNorm) score = 100;
    else if (qPhon && item.phon === qPhon) score = 96;
    else if (qNorm.length >= 4 && item.norm.startsWith(qNorm)) score = 88;
    else if (qNorm.length >= 4 && item.tokens.some((t, ti) => t === qNorm || (qPhon.length >= 4 && item.tokenPhons[ti] === qPhon))) score = 86;
    else if (qTokens.length >= 2) {
      let allHit = true;
      let sumSim = 0;
      for (let qi = 0; qi < qTokens.length; qi++) {
        const qt = qTokens[qi];
        const qtp = qTokenPhons[qi];
        const thresh = qt.length >= 4 ? 0.72 : 0.85;
        let bt = 0;
        for (let ti = 0; ti < item.tokens.length; ti++) {
          const s = tokenSimilarity(qt, item.tokens[ti], qtp, item.tokenPhons[ti], Math.max(bt, thresh));
          if (s > bt) {
            bt = s;
            if (bt >= 1.0) break;
          }
        }
        if (bt < thresh) {
          allHit = false;
          break;
        }
        sumSim += bt;
      }
      if (allHit) {
        score = Math.round(78 + (sumSim / qTokens.length) * 14);
      }
    } else if (qNorm.length >= 5) {
      // Hanya izinkan fuzzy 1-kata bila cukup panjang (>=5 huruf) & sangat mirip agar "Budi" TIDAK pernah berubah jadi "Bude"!
      let bt = 0;
      for (let ti = 0; ti < item.tokens.length; ti++) {
        const s = tokenSimilarity(qNorm, item.tokens[ti], qPhon, item.tokenPhons[ti], Math.max(bt, 0.88));
        if (s > bt) {
          bt = s;
          if (bt >= 1.0) break;
        }
      }
      if (bt >= 0.88) score = Math.round(bt * 94);
    }

    if (score < 82) continue;
    const lenDiff = Math.abs(item.norm.length - qNorm.length);
    const rank = score * 10 - Math.min(lenDiff, 25);
    if (!best || rank > best.rank) {
      best = { item, score, rank };
    }
  }

  if (!best) return null;
  return {
    name: best.item.name,
    score: best.score,
    alts: best.item.name.toLowerCase() !== String(rawQuery || '').toLowerCase()
      ? [best.item.name, String(rawQuery || '').trim()]
      : [best.item.name]
  };
}

module.exports = {
  loadSavedWaContacts,
  findSavedWaContact,
  DEFAULT_FILE
};
