/**
 * Justice King — Dynamic Windows Desktop Launcher (core/desktopLauncher.js)
 *
 * Memindai shortcut (.lnk/.url) dan folder nyata di Desktop pengguna & Common Desktop
 * secara dinamis, lalu mencocokkan nama secara toleran typo & simbol khusus (mis. SMADΔV -> smadav,
 * Blender 5.2 -> blender, IBM SPSS Statistics 27 -> spss, Puncak App -> puncak).
 * 100% lokal, tanpa hardcode path pengguna, fail-closed jika tidak ada kecocokan kuat.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { normalizeText, phoneticKey, tokenSimilarity } = require('./ocrMatcher');

const SPECIAL_DESKTOP_ITEMS = [
  {
    key: 'this_pc',
    label: 'This PC',
    isFolder: true,
    launchTarget: 'shell:MyComputerFolder',
    aliases: ['this pc', 'my computer', 'computer', 'komputer saya', 'komputer']
  },
  {
    key: 'recycle_bin',
    label: 'Recycle Bin',
    isFolder: true,
    launchTarget: 'shell:RecycleBinFolder',
    aliases: ['recycle bin', 'tempat sampah', 'sampah', 'trash', 'bin']
  }
];

let cache = { items: [], expiresAt: 0, exactMap: null, phonMap: null };
const CACHE_TTL_MS = 60000;
let _refreshInFlight = false;
let _cachedDesktopDirs = null;

function buildDesktopIndexes(items) {
  const exactMap = new Map();
  const phonMap = new Map();
  for (const item of items) {
    const names = [item.norm, ...(Array.isArray(item.aliases) ? item.aliases.map(normalizeDesktopName) : [])].filter(Boolean);
    for (const n of names) {
      if (!exactMap.has(n)) exactMap.set(n, item);
      const np = phoneticKey(n);
      if (np && np.length >= 4 && !phonMap.has(np)) phonMap.set(np, item);
    }
  }
  return { exactMap, phonMap };
}

function appendSpecialItems(found) {
  for (const sp of SPECIAL_DESKTOP_ITEMS) {
    found.push({
      label: sp.label,
      norm: normalizeDesktopName(sp.label),
      phon: phoneticKey(sp.label),
      isFolder: sp.isFolder,
      fullPath: sp.launchTarget,
      launchTarget: sp.launchTarget,
      aliases: sp.aliases
    });
  }
  return found;
}

function pushDesktopEntries(dir, entries, seen, found) {
  for (const ent of entries) {
    const name = ent.name;
    if (!name || name.startsWith('.') || /^desktop\.ini$/i.test(name)) continue;
    const fullPath = path.join(dir, name);
    const isDir = ent.isDirectory();
    const ext = path.extname(name).toLowerCase();
    if (!isDir && !['.lnk', '.url', '.exe', '.bat', '.cmd'].includes(ext)) continue;

    const label = isDir ? name : path.basename(name, ext);
    const key = `${label.toLowerCase()}|${isDir ? 'd' : 'f'}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const norm = normalizeDesktopName(label);
    found.push({
      label,
      norm,
      phon: phoneticKey(norm),
      isFolder: isDir,
      fullPath,
      launchTarget: fullPath
    });
  }
}

function refreshDesktopItemsAsync() {
  if (_refreshInFlight) return;
  _refreshInFlight = true;
  (async () => {
    try {
      const dirs = getDesktopDirs();
      const found = [];
      const seen = new Set();
      for (const dir of dirs) {
        let entries = [];
        try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (_) { continue; }
        pushDesktopEntries(dir, entries, seen, found);
      }
      appendSpecialItems(found);
      cache = { items: found, expiresAt: Date.now() + CACHE_TTL_MS, ...buildDesktopIndexes(found) };
    } catch (_) {}
    finally { _refreshInFlight = false; }
  })();
}

function normalizeDesktopName(raw) {
  return normalizeText(
    String(raw || '')
      .replace(/[Δ∆]/g, 'a')
      .replace(/\.(?:lnk|url|exe|bat|cmd)$/i, '')
  );
}

function getDesktopDirs(force = false) {
  if (!force && Array.isArray(_cachedDesktopDirs)) return _cachedDesktopDirs;
  const dirs = [];
  const home = os.homedir();
  if (home) dirs.push(path.join(home, 'Desktop'));
  if (process.env.OneDrive) dirs.push(path.join(process.env.OneDrive, 'Desktop'));
  if (process.env.PUBLIC) dirs.push(path.join(process.env.PUBLIC, 'Desktop'));
  _cachedDesktopDirs = Array.from(new Set(dirs.filter((d) => {
    try { return fs.existsSync(d) && fs.statSync(d).isDirectory(); } catch (_) { return false; }
  })));
  return _cachedDesktopDirs;
}

function listDesktopItems(options = {}) {
  const now = Date.now();
  if (!options.force && Array.isArray(options.overrideItems)) {
    return options.overrideItems;
  }
  if (!options.force && cache.items.length > 0) {
    if (cache.expiresAt <= now) {
      // Stale-while-revalidate: kembalikan cache sekarang (0ms), refresh di latar belakang secara async!
      refreshDesktopItemsAsync();
    }
    return cache.items;
  }

  const found = [];
  const seen = new Set();

  for (const dir of getDesktopDirs(Boolean(options.force))) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
    pushDesktopEntries(dir, entries, seen, found);
  }

  appendSpecialItems(found);

  cache = { items: found, expiresAt: now + CACHE_TTL_MS, ...buildDesktopIndexes(found) };
  return found;
}

/**
 * Cari shortcut/folder Desktop terbaik dengan toleransi fonetik & fail-closed ketat.
 */
function findDesktopItem(rawQuery, options = {}) {
  const qNorm = normalizeDesktopName(rawQuery);
  if (!qNorm || qNorm.length < 2) return null;
  const qPhon = phoneticKey(qNorm);
  const qTokens = qNorm.split(' ').filter(Boolean);
  if (qTokens.length === 0) return null;

  const useCache = !Array.isArray(options.overrideItems);
  const items = listDesktopItems(options);
  if (useCache && cache.exactMap) {
    const fastHit = cache.exactMap.get(qNorm) || (qPhon.length >= 4 && cache.phonMap ? cache.phonMap.get(qPhon) : null);
    if (fastHit) {
      return {
        ...fastHit,
        score: cache.exactMap.get(qNorm) === fastHit ? 100 : 96
      };
    }
  }
  let best = null;

  for (const item of items) {
    const names = [item.norm, ...(Array.isArray(item.aliases) ? item.aliases.map(normalizeDesktopName) : [])].filter(Boolean);
    let itemBestScore = 0;

    for (const n of names) {
      const nPhon = phoneticKey(n);
      const nTokens = n.split(' ').filter(Boolean);
      let score = 0;

      if (n === qNorm) score = 100;
      else if (qPhon && nPhon === qPhon) score = 96;
      else if (qNorm.length >= 3 && n.startsWith(qNorm)) score = 90;
      else if (qNorm.length >= 4 && n.includes(qNorm)) score = 86;
      else if (qPhon.length >= 4 && nPhon.includes(qPhon)) score = 84;
      else if (qTokens.length >= 2 || (qTokens.length === 1 && qTokens[0].length >= 4)) {
        // Token matching fonetik untuk nama multi-kata (mis. "spss 27" -> "IBM SPSS Statistics 27")
        let hits = 0;
        let sumSim = 0;
        for (const qt of qTokens) {
          let bestTok = 0;
          for (const nt of nTokens) {
            const s = tokenSimilarity(qt, nt);
            if (s > bestTok) bestTok = s;
          }
          sumSim += bestTok;
          if (bestTok >= (qt.length >= 4 ? 0.72 : 0.85)) hits++;
        }
        if (hits === qTokens.length) {
          score = Math.round(78 + (sumSim / qTokens.length) * 14);
        }
      }

      if (score > itemBestScore) itemBestScore = score;
    }

    if (itemBestScore <= 0) continue;
    // Prioritaskan nama yang lebih dekat panjangnya (mis. "SPSS 27" menang atas "SPSS" bila ditanya 27)
    const lenDiff = Math.abs(item.norm.length - qNorm.length);
    const rank = itemBestScore * 10 - Math.min(lenDiff, 30);

    if (!best || rank > best.rank) {
      best = { item, score: itemBestScore, rank };
    }
  }

  // Fail-closed ketat agar kalimat acak ("tombol gaib tidak ada") tidak pernah salah membuka file/app!
  if (!best || best.score < 82) return null;
  return {
    ...best.item,
    score: best.score
  };
}

module.exports = {
  listDesktopItems,
  findDesktopItem,
  normalizeDesktopName,
  SPECIAL_DESKTOP_ITEMS
};
