/**
 * Justice King — Local Saved YouTube Subscriptions Database (core/youtubeChannels.js)
 *
 * Membaca & menyimpan daftar channel YouTube langganan pengguna dari `data/youtube_channels.json`
 * (masuk `.gitignore`, zero-leak!). Dilengkapi normalizer fonetik bilingual ID<->EN + alias
 * typo Whisper untuk seluruh 107 channel sehingga ucapan Bahasa Indonesia/Inggris yang salah eja
 * di STT tetap terpetakan akurat dalam 0ms (fail-closed skor >= 80).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeText, phoneticKey, tokenSimilarity, levenshtein } = require('./ocrMatcher');

const DEFAULT_FILE = path.resolve(__dirname, '..', 'data', 'youtube_channels.json');
const STAT_TTL_MS = 2500;

let cache = { mtimeMs: -1, checkedAt: 0, path: '', items: [], exactMap: null, phonMap: null };
const BI_PHON_CACHE = new Map();
const MAX_BI_PHON_CACHE = 4096;

function buildFastIndexes(items) {
  const exactMap = new Map();
  const phonMap = new Map();
  for (const item of items) {
    for (const km of item.keyMeta) {
      if (km.k && !exactMap.has(km.k)) exactMap.set(km.k, item);
      if (km.noSpace.length >= 3 && !exactMap.has(km.noSpace)) exactMap.set(km.noSpace, item);
      if (km.phonNoSpace.length >= 4 && !phonMap.has(km.phonNoSpace)) phonMap.set(km.phonNoSpace, item);
      if (km.biPhonNoSpace.length >= 4 && !phonMap.has(km.biPhonNoSpace)) phonMap.set(km.biPhonNoSpace, item);
    }
  }
  return { exactMap, phonMap };
}

/**
 * Kunci fonetik bilingual Indonesia <-> Inggris khusus untuk mengantisipasi salah eja STT Whisper:
 * - "mister bis" / "mr bist" -> "mrbeast"
 * - "gajet in" / "gadgetin" -> "gajetin"
 * - "dedi korbuser" / "deddy corbuzier" -> "dedikorbuser"
 * - "reimon cin" / "raymond chin" -> "reimoncin"
 * - "dip main" / "deepmind" -> "dipmain"
 * - "antropik" / "anthropic" -> "antropik"
 * - "tu minit pepers" / "two minute papers" -> "tuminitpepers"
 */
function enIdPhoneticKey(raw) {
  const keyStr = String(raw || '');
  if (!keyStr) return '';
  const hit = BI_PHON_CACHE.get(keyStr);
  if (hit !== undefined) return hit;
  let s = normalizeText(keyStr);
  if (!s) return '';
  s = s
    .replace(/\b(?:sio|cio|seo|c\s*e\s*o|see\s*o|si\s*o)\b/g, 'sio')
    .replace(/\b(?:a\s*i|e\s*ai|e\s*i|al)\b/g, 'ai')
    .replace(/\b(?:mr|mister|mistar)\b/g, 'mr')
    .replace(/\b(?:dr|dokter|doctor)\b/g, 'dr')
    .replace(/\b(?:tv|tivi)\b/g, 'tv')
    .replace(/\b(?:two|tu)\b/g, 'tu')
    .replace(/\b(?:three|tri)\b/g, 'tri')
    .replace(/\b(?:thirty|tirti|terty)\b/g, '30')
    .replace(/sch/g, 'sk')
    .replace(/tion|sion/g, 'sen')
    .replace(/ght/g, 't')
    .replace(/ph/g, 'f')
    .replace(/kh/g, 'k')
    .replace(/th/g, 't')
    .replace(/sh|sy/g, 's')
    .replace(/zh/g, 's')
    .replace(/dj|dg/g, 'j')
    .replace(/tj|ch/g, 'c')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'kw')
    .replace(/x/g, 'ks')
    .replace(/ee|ea|ie/g, 'i')
    .replace(/oo|oe|ou/g, 'u')
    .replace(/au|aw/g, 'o')
    .replace(/ei|ey/g, 'ai')
    .replace(/wh/g, 'w')
    .replace(/gh/g, 'g')
    .replace(/[cq]/g, 'k')
    .replace(/v/g, 'f')
    .replace(/z/g, 's')
    .replace(/y/g, 'i')
    .replace(/([a-z0-9])\1+/g, '$1')
    .trim();
  if (BI_PHON_CACHE.size >= MAX_BI_PHON_CACHE) BI_PHON_CACHE.clear();
  BI_PHON_CACHE.set(keyStr, s);
  return s;
}

function stringSim(a, b, minNeeded = 0) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen <= 2) return 0;
  const maxDist = minNeeded > 0 ? Math.floor(maxLen * (1 - minNeeded) + 1e-9) : maxLen;
  if (Math.abs(a.length - b.length) > maxDist) return 0;
  const d = levenshtein(a, b, maxDist);
  if (d > maxDist) return 0;
  return Math.max(0, 1 - d / maxLen);
}

function normalizeChannelQuery(raw) {
  return normalizeText(raw)
    .replace(/\b(?:channel|chanel|canel|chenel|cennel|chanl|channal|youtuber|yutuber|youtube\s*channel|akun|milik|dari|di\s+youtube|youtube|yutub|yu\s*tub|yt)\b/g, ' ')
    .replace(/\b(?:mr\.?\s*beast|mister\s*bist|mister\s*bis|mister\s*beast|mr\s*bist|mr\s*bis)\b/g, 'mrbeast')
    .replace(/\b(?:open\s*a\.?i\.?|open\s*al|open\s*e\s*ai|open\s*ei)\b/g, 'openai')
    .replace(/\b(?:anti\s*graffiti|antigraffiti|anti\s*grafitti|anti\s*grafiti|antigrafiti|anti\s*krabiti|antikrabiti|anti\s*kraviti|anti\s*grabiti|anti\s*graviti)\b/g, 'antigravity')
    .replace(/\b(?:gadget\s*in|gajet\s*in|gajetin|gadget\s*ln)\b/g, 'gadgetin')
    .replace(/\b(?:c\s*n\s*b\s*c|si\s*en\s*bi\s*si)\b/g, 'cnbc')
    .replace(/\b(?:s\s*b\s*30|es\s*bi\s*30)\b/g, 'sb30')
    .replace(/\b(?:w\s*3\s*schools?|we\s*tri\s*skul|w\s*three\s*schools?)\b/g, 'w3schools')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildChannelItem(raw) {
  if (!raw) return null;
  const name = typeof raw === 'string' ? raw.trim() : String(raw.name || '').trim();
  const handle = typeof raw === 'object' && raw.handle ? String(raw.handle).trim() : '';
  const subscribers = typeof raw === 'object' && raw.subscribers ? String(raw.subscribers).trim() : '';
  const aliases = typeof raw === 'object' && Array.isArray(raw.aliases)
    ? raw.aliases.map((a) => String(a || '').trim()).filter(Boolean)
    : [];
  if (!name && !handle) return null;
  const displayName = name || handle.replace(/^@/, '');
  const cleanHandle = handle ? (handle.startsWith('@') ? handle : `@${handle}`) : '';
  const handleText = cleanHandle.replace(/^@/, '').replace(/[_.\-]+/g, ' ');
  const keys = Array.from(new Set([
    normalizeChannelQuery(displayName),
    normalizeText(displayName),
    handleText ? normalizeChannelQuery(handleText) : '',
    ...aliases.map((a) => normalizeChannelQuery(a))
  ].filter(Boolean)));
  const keyMeta = keys.map((k) => {
    const noSpace = k.replace(/\s+/g, '');
    const phon = phoneticKey(k);
    const phonNoSpace = phon.replace(/\s+/g, '');
    const biPhon = enIdPhoneticKey(k);
    const biPhonNoSpace = biPhon.replace(/\s+/g, '');
    const tokens = k.split(' ').filter(Boolean);
    return {
      k,
      noSpace,
      phon,
      phonNoSpace,
      biPhon,
      biPhonNoSpace,
      tokens,
      tokenPhons: tokens.map(phoneticKey),
      tokenBiPhons: tokens.map(enIdPhoneticKey)
    };
  });
  return {
    name: displayName,
    normLen: normalizeChannelQuery(displayName).length,
    handle: cleanHandle,
    subscribers,
    aliases,
    keys,
    keyMeta
  };
}

function loadSavedYoutubeChannels(filePath = DEFAULT_FILE) {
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
    const rawText = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const raw = JSON.parse(rawText);
    const arr = Array.isArray(raw?.channels) ? raw.channels : (Array.isArray(raw) ? raw : []);
    const seen = new Set();
    const items = [];
    for (const entry of arr) {
      const item = buildChannelItem(entry);
      if (!item) continue;
      const dedupe = (item.handle || item.name).toLowerCase();
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      items.push(item);
    }
    cache = { mtimeMs: stat.mtimeMs, checkedAt: now, path: filePath, items, ...buildFastIndexes(items) };
    return items;
  } catch (err) {
    console.warn(`[youtubeChannels] Gagal memuat ${filePath}: ${err.message}`);
    return [];
  }
}

function saveYoutubeChannels(channels, filePath = DEFAULT_FILE) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const normalized = [];
  const seen = new Set();
  for (const ch of (channels || [])) {
    const item = buildChannelItem(ch);
    if (!item) continue;
    const dedupe = (item.handle || item.name).toLowerCase();
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    normalized.push({
      name: item.name,
      handle: item.handle,
      subscribers: item.subscribers,
      ...(item.aliases.length > 0 ? { aliases: item.aliases } : {}),
      source: typeof ch === 'object' && ch.source ? ch.source : 'manual'
    });
  }
  fs.writeFileSync(filePath, JSON.stringify({
    updatedAt: new Date().toISOString(),
    total: normalized.length,
    channels: normalized
  }, null, 2), 'utf8');
  cache = { mtimeMs: -1, checkedAt: 0, path: '', items: [], exactMap: null, phonMap: null };
  return normalized;
}

/**
 * Cari channel YouTube langganan terbaik dari ucapan pengguna (fail-closed skor >= 80).
 * Mengembalikan `{ name, handle, searchQuery, displayQuery, score, alts, subscribers }` atau `null`.
 */
function findSavedYoutubeChannel(rawQuery, opts = {}) {
  const qNorm = normalizeChannelQuery(rawQuery);
  if (!qNorm || qNorm.length < 2) return null;
  const qNoSpace = qNorm.replace(/\s+/g, '');
  const qPhon = phoneticKey(qNorm);
  const qPhonNoSpace = qPhon.replace(/\s+/g, '');
  const qBiPhon = enIdPhoneticKey(qNorm);
  const qBiPhonNoSpace = qBiPhon.replace(/\s+/g, '');
  const qTokens = qNorm.split(' ').filter(Boolean);
  const qTokenPhons = qTokens.map(phoneticKey);
  const qTokenBiPhons = qTokens.map(enIdPhoneticKey);

  const useCache = !Array.isArray(opts.overrideItems);
  const items = useCache
    ? loadSavedYoutubeChannels(opts.filePath || DEFAULT_FILE)
    : opts.overrideItems.map(buildChannelItem).filter(Boolean);

  // Fast-path O(1) (<0.1ms): exact match -> exact no-space -> exact phonetic index
  if (useCache && cache.exactMap) {
    const fastHit =
      cache.exactMap.get(qNorm) ||
      (qNoSpace.length >= 3 ? cache.exactMap.get(qNoSpace) : null) ||
      (cache.phonMap && qPhonNoSpace.length >= 4 ? cache.phonMap.get(qPhonNoSpace) : null) ||
      (cache.phonMap && qBiPhonNoSpace.length >= 4 ? cache.phonMap.get(qBiPhonNoSpace) : null);
    if (fastHit) {
      const isExact = cache.exactMap.get(qNorm) === fastHit || cache.exactMap.get(qNoSpace) === fastHit;
      const alts = Array.from(new Set([
        fastHit.name,
        fastHit.handle,
        fastHit.handle ? fastHit.handle.replace(/^@/, '') : '',
        ...fastHit.aliases,
        String(rawQuery || '').trim()
      ].filter(Boolean)));
      return {
        name: fastHit.name,
        handle: fastHit.handle,
        subscribers: fastHit.subscribers,
        searchQuery: fastHit.handle || fastHit.name,
        displayQuery: fastHit.name,
        score: isExact ? 100 : 96,
        alts
      };
    }
  }

  let best = null;
  for (const item of items) {
    let score = 0;
    for (const km of item.keyMeta) {
      if (km.k === qNorm) {
        score = Math.max(score, 100);
        break;
      }
      if (qNoSpace.length >= 3 && km.noSpace === qNoSpace) score = Math.max(score, 98);
      else if (qPhon && km.phon === qPhon) score = Math.max(score, 96);
      else if (qBiPhon && km.biPhon === qBiPhon) score = Math.max(score, 96);
      else if (qPhonNoSpace.length >= 4 && km.phonNoSpace === qPhonNoSpace) score = Math.max(score, 95);
      else if (qBiPhonNoSpace.length >= 4 && km.biPhonNoSpace === qBiPhonNoSpace) score = Math.max(score, 94);
      else if (qNorm.length >= 4 && km.k.startsWith(qNorm)) score = Math.max(score, 89);
      else if (qNoSpace.length >= 4 && km.noSpace.startsWith(qNoSpace)) score = Math.max(score, 87);
      else if (qNoSpace.length >= 5 && km.noSpace.length >= 5) {
        // Full-phrase Levenshtein di ruang teks polos & ruang fonetik bilingual ID<->EN (dengan early-exit 0.78)
        const simRaw = stringSim(qNoSpace, km.noSpace, 0.78);
        const simBi = stringSim(qBiPhonNoSpace, km.biPhonNoSpace, Math.max(0.78, simRaw));
        const bestSim = Math.max(simRaw, simBi);
        if (bestSim >= 0.78) {
          score = Math.max(score, Math.round(78 + bestSim * 15));
        }
      }

      if (score < 86 && qNorm.length >= 4) {
        for (let ti = 0; ti < km.tokens.length; ti++) {
          if (km.tokens[ti] === qNorm || (qPhon.length >= 4 && km.tokenPhons[ti] === qPhon) || (qBiPhon.length >= 4 && km.tokenBiPhons[ti] === qBiPhon)) {
            score = Math.max(score, 86);
            break;
          }
        }
      }

      if (score < 86 && qTokens.length >= 2) {
        let allHit = true;
        let sumSim = 0;
        for (let qi = 0; qi < qTokens.length; qi++) {
          const qt = qTokens[qi];
          const qtp = qTokenPhons[qi];
          const qtBi = qTokenBiPhons[qi];
          const thresh = qt.length >= 4 ? 0.70 : 0.82;
          let bt = 0;
          for (let ti = 0; ti < km.tokens.length; ti++) {
            const need = Math.max(bt, thresh);
            const s1 = tokenSimilarity(qt, km.tokens[ti], qtp, km.tokenPhons[ti], need);
            const s2 = stringSim(qtBi, km.tokenBiPhons[ti], Math.max(need, s1) / 0.96) * 0.96;
            const s = s1 >= s2 ? s1 : s2;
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
          score = Math.max(score, Math.round(78 + (sumSim / qTokens.length) * 14));
        }
      } else if (score < 84 && qNorm.length >= 4) {
        let bt = 0;
        for (let ti = 0; ti < km.tokens.length; ti++) {
          const need = Math.max(bt, 0.82);
          const s1 = tokenSimilarity(qNorm, km.tokens[ti], qPhon, km.tokenPhons[ti], need);
          const s2 = stringSim(qBiPhon, km.tokenBiPhons[ti], Math.max(need, s1) / 0.96) * 0.96;
          const s = s1 >= s2 ? s1 : s2;
          if (s > bt) {
            bt = s;
            if (bt >= 1.0) break;
          }
        }
        if (bt >= 0.82) score = Math.max(score, Math.round(bt * 94));
      }
    }

    if (score < 80) continue;
    const lenDiff = Math.abs(item.normLen - qNorm.length);
    const rank = score * 10 - Math.min(lenDiff, 25);
    if (!best || rank > best.rank) {
      best = { item, score, rank };
    }
  }

  if (!best) return null;
  const alts = Array.from(new Set([
    best.item.name,
    best.item.handle,
    best.item.handle ? best.item.handle.replace(/^@/, '') : '',
    ...best.item.aliases,
    String(rawQuery || '').trim()
  ].filter(Boolean)));
  return {
    name: best.item.name,
    handle: best.item.handle,
    subscribers: best.item.subscribers,
    searchQuery: best.item.handle || best.item.name,
    displayQuery: best.item.name,
    score: best.score,
    alts
  };
}

/**
 * Resolusi query channel: cocokkan dulu ke database langganan lokal; bila belum terdaftar,
 * tetap kembalikan nama bersih agar Justice King tetap bisa mencarinya di YouTube secara umum!
 */
function resolveYoutubeChannel(rawQuery, opts = {}) {
  const rawClean = String(rawQuery || '')
    .replace(/^(?:channel|chanel|canel|chenel|cennel|chanl|youtuber|yutuber|akun|milik|dari|si)\s+/i, '')
    .replace(/\s+(?:di\s+youtube|youtube|yutub|dong|ya|lah|sekarang|itu|ini)$/i, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
  if (!rawClean) return null;
  const hit = findSavedYoutubeChannel(rawClean, opts);
  if (hit) {
    return {
      ...hit,
      fromDatabase: true
    };
  }
  return {
    name: rawClean,
    handle: rawClean.startsWith('@') ? rawClean : '',
    subscribers: '',
    searchQuery: rawClean,
    displayQuery: rawClean,
    score: 0,
    alts: [rawClean],
    fromDatabase: false
  };
}

function addChannelAlias(channelQuery, alias, opts = {}) {
  const filePath = opts.filePath || DEFAULT_FILE;
  const cleanAlias = String(alias || '').trim();
  if (!cleanAlias || cleanAlias.length < 2) {
    return { ok: false, error: 'Alias terlalu pendek.' };
  }
  const hit = findSavedYoutubeChannel(channelQuery, { filePath });
  if (!hit) {
    return { ok: false, error: `Channel "${channelQuery}" belum ada di database.` };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
    const channels = Array.isArray(raw?.channels) ? raw.channels : [];
    const targetKey = (hit.handle || hit.name).toLowerCase();
    let updated = null;
    for (const ch of channels) {
      const k = String(ch?.handle || ch?.name || '').toLowerCase();
      if (k !== targetKey) continue;
      const prev = Array.isArray(ch.aliases) ? ch.aliases : [];
      if (!prev.some((a) => String(a).toLowerCase() === cleanAlias.toLowerCase())) {
        ch.aliases = [...prev, cleanAlias];
      }
      updated = ch;
      break;
    }
    if (!updated) return { ok: false, error: `Channel "${hit.name}" tidak ditemukan di file.` };
    fs.writeFileSync(filePath, JSON.stringify({
      updatedAt: new Date().toISOString(),
      total: channels.length,
      channels
    }, null, 2), 'utf8');
    cache = { mtimeMs: -1, checkedAt: 0, path: '', items: [], exactMap: null, phonMap: null };
    return { ok: true, name: updated.name, handle: updated.handle, alias: cleanAlias };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = {
  DEFAULT_FILE,
  normalizeChannelQuery,
  enIdPhoneticKey,
  loadSavedYoutubeChannels,
  saveYoutubeChannels,
  findSavedYoutubeChannel,
  resolveYoutubeChannel,
  addChannelAlias
};
