/**
 * Justice King — Universal Local OCR Fuzzy Matcher (core/ocrMatcher.js)
 *
 * Mencocokkan ucapan user (judul video YouTube, tombol, menu, pengaturan, teks bebas)
 * dengan baris & kata hasil Windows.Media.Ocr (100% lokal, gratis, tanpa cloud!).
 * Mendukung:
 * - Pencocokan judul sebagian & multi-kata (urutan kata fleksibel)
 * - Sinonim UI Indonesia <-> Inggris (pengaturan/settings, kualitas/quality, beranda/home, dll.)
 * - Skor kemiripan karakter sederhana (toleransi typo kecil hasil STT/OCR)
 * - Pemilihan kandidat terbaik & fail-closed bila skor terlalu rendah.
 */
'use strict';

const SYNONYM_GROUPS = [
  ['pengaturan', 'setting', 'settings', 'setelan', 'gear'],
  ['kualitas', 'quality', 'resolusi', 'resolution'],
  ['beranda', 'home'],
  ['langganan', 'subscribe', 'subscribed', 'subscription', 'subscriptions'],
  ['suka', 'like', 'liked'],
  ['tidak suka', 'dislike'],
  ['bagikan', 'share'],
  ['simpan', 'save'],
  ['lewati', 'skip', 'skip ad', 'skip ads', 'lewati iklan'],
  ['cari', 'search'],
  ['riwayat', 'history'],
  ['koleksi', 'library', 'you', 'anda'],
  ['putaran otomatis', 'autoplay'],
  ['kecepatan', 'playback speed', 'speed'],
  ['subtitle', 'subtitles', 'caption', 'captions', 'cc', 'terjemahan'],
  ['komentar', 'comment', 'comments'],
  ['deskripsi', 'description', 'lainnya', 'more'],
  ['tonton nanti', 'watch later'],
  ['playlist', 'daftar putar'],
  ['live', 'siaran langsung'],
  ['shorts', 'short'],
  ['tutup', 'close', 'keluar'],
  ['batal', 'cancel'],
  ['izinkan', 'allow', 'setuju', 'accept', 'proceed', 'continue', 'lanjutkan']
];

const PHONETIC_CACHE = new Map();
const MAX_PHONETIC_CACHE = 4096;

function normalizeText(str) {
  return String(str || '')
    .replace(/[Δ∆]/g, 'a')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Kunci fonetik universal bilingual (Indonesia <-> Inggris) untuk mengatasi typo STT Whisper:
 * - "Monica" === "Monika" ("monika")
 * - "Jessica" === "Jesika" ("jesika")
 * - "Lucas" === "Lukas" ("lukas")
 * - "Vicky" === "Fiki" ("fiki")
 * - "Channel" === "Canel" ("kanel")
 * - "Status" === "Statuz" ("status")
 * - Huruf dobel & digraf (ph->f, ch->c, ck->k, kh->k, sy/sh->s, dj->j, tj->c, oe->u, v->f, c/q->k, z->s, y->i)
 */
function phoneticKey(str) {
  const s = String(str || '');
  if (!s) return '';
  const cached = PHONETIC_CACHE.get(s);
  if (cached !== undefined) return cached;
  const norm = normalizeText(s);
  if (!norm) return '';
  const out = norm
    .replace(/ph/g, 'f')
    .replace(/kh/g, 'k')
    .replace(/sh/g, 's')
    .replace(/sy/g, 's')
    .replace(/zh/g, 'z')
    .replace(/dj/g, 'j')
    .replace(/tj/g, 'c')
    .replace(/oe/g, 'u')
    .replace(/ck/g, 'k')
    .replace(/ch/g, 'c')
    .replace(/qu/g, 'kw')
    .replace(/x/g, 'ks')
    .replace(/[cq]/g, 'k')
    .replace(/v/g, 'f')
    .replace(/z/g, 's')
    .replace(/y/g, 'i')
    .replace(/([a-z0-9])\1+/g, '$1')
    .trim();
  if (PHONETIC_CACHE.size >= MAX_PHONETIC_CACHE) {
    PHONETIC_CACHE.clear();
  }
  PHONETIC_CACHE.set(s, out);
  return out;
}

function expandQueries(rawTarget, altTargets = []) {
  const base = [rawTarget, ...(Array.isArray(altTargets) ? altTargets : [])]
    .map(normalizeText)
    .filter(Boolean);

  const expanded = new Set(base);
  for (const q of base) {
    const qWordCount = q.split(' ').filter(Boolean).length;
    for (const group of SYNONYM_GROUPS) {
      if (group.some((term) => term === q || (qWordCount <= 2 && q.includes(term)))) {
        for (const term of group) {
          expanded.add(term);
        }
      }
    }
  }
  return Array.from(expanded);
}

// Reusable 1D rolling buffer untuk Levenshtein tanpa alokasi matriks 2D berulang
let _levBuf = new Int32Array(256);

function levenshtein(a, b, maxDist = Infinity) {
  if (a === b) return 0;
  let al = a.length;
  let bl = b.length;
  if (!al) return bl;
  if (!bl) return al;
  if (Math.abs(al - bl) > maxDist) return maxDist + 1;
  // Pastikan b lebih pendek agar memori & iterasi inner loop minimal
  if (bl > al) {
    const t = a; a = b; b = t;
    const tl = al; al = bl; bl = tl;
  }
  if (_levBuf.length <= bl) {
    _levBuf = new Int32Array(Math.max(bl + 16, _levBuf.length * 2));
  }
  const dp = _levBuf;
  for (let j = 0; j <= bl; j++) dp[j] = j;
  for (let i = 1; i <= al; i++) {
    let prev = dp[0];
    dp[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j++) {
      const tmp = dp[j];
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      let v = dp[j] + 1;
      const ins = dp[j - 1] + 1;
      const sub = prev + cost;
      if (ins < v) v = ins;
      if (sub < v) v = sub;
      dp[j] = v;
      if (v < rowMin) rowMin = v;
      prev = tmp;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[bl];
}

function tokenSimilarity(a, b, paOverride, pbOverride, minNeeded = 0) {
  if (!a || !b) return 0;
  if (a === b) return 1.0;

  const pa = paOverride !== undefined ? paOverride : phoneticKey(a);
  const pb = pbOverride !== undefined ? pbOverride : phoneticKey(b);
  if (pa && pb && pa === pb) return 0.96;

  if (a.length >= 3 && b.includes(a)) return 0.9;
  if (b.length >= 3 && a.includes(b)) return 0.85;
  if (pa.length >= 3 && pb.includes(pa)) return 0.88;
  if (pb.length >= 3 && pa.includes(pb)) return 0.84;

  const maxLen = Math.max(a.length, b.length);
  if (maxLen <= 2) return 0;

  let simRaw = 0;
  const minRawAllowed = Math.max(minNeeded, 0);
  const rawMaxDist = minRawAllowed > 0 ? Math.floor(maxLen * (1 - minRawAllowed) + 1e-9) : maxLen;
  if (Math.abs(a.length - b.length) <= rawMaxDist) {
    const dRaw = levenshtein(a, b, rawMaxDist);
    if (dRaw <= rawMaxDist) {
      simRaw = Math.max(0, 1 - dRaw / maxLen);
    }
  }

  let simPhon = 0;
  if (pa && pb) {
    const pMax = Math.max(pa.length, pb.length);
    if (pMax > 2) {
      const needPhonSim = Math.max(minNeeded, simRaw) / 0.96;
      if (needPhonSim < 1) {
        const pMaxDist = needPhonSim > 0 ? Math.floor(pMax * (1 - needPhonSim) + 1e-9) : pMax;
        if (Math.abs(pa.length - pb.length) <= pMaxDist) {
          const dPhon = levenshtein(pa, pb, pMaxDist);
          if (dPhon <= pMaxDist) {
            simPhon = Math.max(0, 1 - dPhon / pMax) * 0.96;
          }
        }
      }
    }
  }
  return Math.max(simRaw, simPhon);
}

function unionRect(words) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const w of words) {
    if (!w || !w.rect) continue;
    minX = Math.min(minX, w.rect.x);
    minY = Math.min(minY, w.rect.y);
    maxX = Math.max(maxX, w.rect.x + w.rect.w);
    maxY = Math.max(maxY, w.rect.y + w.rect.h);
  }
  if (!Number.isFinite(minX)) return null;
  const x = Math.round(minX);
  const y = Math.round(minY);
  const width = Math.max(8, Math.round(maxX - minX));
  const height = Math.max(8, Math.round(maxY - minY));
  return { x, y, w: width, h: height, centerX: Math.round(x + width / 2), centerY: Math.round(y + height / 2) };
}

/**
 * Cari kecocokan terbaik dari hasil OCR (`lines`: [{ text, rect, words: [{ text, rect }] }]).
 * Mengembalikan { text, rect, score, matchedQuery } atau null bila fail-closed.
 */
function findBestOcrMatch(lines, rawTarget, altTargets = [], options = {}) {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const queries = expandQueries(rawTarget, altTargets);
  if (queries.length === 0) return null;

  // Abaikan teks milik overlay buddy sendiri atau sangat pendek di pinggir ekstrim
  const minScore = options.minScore !== undefined ? options.minScore : 52;
  let best = null;

  // Precompute metadata untuk setiap query SEKALI di luar loop kandidat
  const queryMetas = [];
  for (const q of queries) {
    const qTokens = q.split(' ').filter(Boolean);
    if (qTokens.length === 0) continue;
    const qPhon = phoneticKey(q);
    queryMetas.push({
      q,
      qTokens,
      qTokenPhons: qTokens.map(phoneticKey),
      qPhon,
      qNoSpace: qPhon.replace(/\s+/g, '')
    });
  }
  if (queryMetas.length === 0) return null;

  // Buat kandidat termasuk baris tunggal + gabungan 2 baris berdekatan vertikal (untuk judul video YouTube 2 baris!)
  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln || !ln.text || !ln.rect || ln.rect.w < 4 || ln.rect.h < 4) continue;
    const lnNorm = normalizeText(ln.text);
    const lnPhon = phoneticKey(lnNorm);
    candidates.push({
      text: ln.text,
      norm: lnNorm,
      phon: lnPhon,
      noSpace: lnPhon.replace(/\s+/g, ''),
      rect: ln.rect,
      words: Array.isArray(ln.words) ? ln.words : [],
      tokens: null,
      tokenPhons: null
    });

    if (i + 1 < lines.length) {
      const next = lines[i + 1];
      if (next && next.text && next.rect) {
        const yGap = next.rect.y - (ln.rect.y + ln.rect.h);
        const xOverlap = Math.abs(next.rect.x - ln.rect.x) < 120;
        if (yGap >= -6 && yGap <= 26 && xOverlap) {
          const combinedText = `${ln.text} ${next.text}`;
          const combinedRect = unionRect([ln, next]);
          if (combinedRect) {
            const cNorm = normalizeText(combinedText);
            const cPhon = phoneticKey(cNorm);
            candidates.push({
              text: combinedText,
              norm: cNorm,
              phon: cPhon,
              noSpace: cPhon.replace(/\s+/g, ''),
              rect: combinedRect,
              words: [...(ln.words || []), ...(next.words || [])],
              tokens: null,
              tokenPhons: null,
              isMerged: true
            });
          }
        }
      }
    }
  }

  for (const cand of candidates) {
    if (!cand.norm) continue;
    const candNoSpace = cand.noSpace;

    for (const qm of queryMetas) {
      const { q, qTokens, qTokenPhons, qPhon, qNoSpace } = qm;
      let score = 0;
      let targetRect = cand.rect;

      if (cand.norm === q) {
        score = 100;
      } else if (qPhon && cand.phon === qPhon) {
        score = 96;
      } else if (qNoSpace.length >= 4 && candNoSpace === qNoSpace) {
        score = 92;
      } else if (cand.norm.includes(q) || (qPhon.length >= 3 && cand.phon.includes(qPhon))) {
        // Jika baris lebih panjang daripada query (mis. satu baris punya beberapa menu),
        // arahkan klik tepat ke kata-kata yang cocok!
        const isExactSub = cand.norm.includes(q);
        score = cand.isMerged ? (isExactSub ? 86 : 84) : (isExactSub ? 90 : 88);
        if (qTokens.length <= 2 && cand.words.length > qTokens.length) {
          const hitWords = cand.words.filter((w) => {
            const wn = normalizeText(w.text);
            if (!wn) return false;
            const wnp = phoneticKey(wn);
            return qTokens.some((qt, qi) => tokenSimilarity(qt, wn, qTokenPhons[qi], wnp, 0.78) >= 0.78);
          });
          if (hitWords.length > 0) {
            targetRect = unionRect(hitWords) || cand.rect;
          }
        }
      } else {
        // Jika sudah ada exact/near-exact match (>=94), fuzzy tidak mungkin menang (maks fuzzy = 94)!
        if (best && best.total >= 94) continue;

        if (!cand.tokens) {
          cand.tokens = cand.norm.split(' ').filter(Boolean);
          cand.tokenPhons = cand.tokens.map(phoneticKey);
        }
        const candTokens = cand.tokens;
        const candTokenPhons = cand.tokenPhons;
        const qLen = qTokens.length;
        const minHitsNeeded = Math.ceil(qLen * 0.6);

        // Fuzzy + phonetic token matching untuk judul video panjang & typo STT (mis. "Monica" <-> "Monika")
        let sumSim = 0;
        let strongHits = 0;
        const matchedWords = [];
        let aborted = false;
        for (let qi = 0; qi < qLen; qi++) {
          const qt = qTokens[qi];
          const qtp = qTokenPhons[qi];
          const hitThreshold = qt.length >= 4 ? 0.68 : 0.74;
          let bestSim = 0;
          let bestWord = null;
          for (let wi = 0; wi < candTokens.length; wi++) {
            const sim = tokenSimilarity(qt, candTokens[wi], qtp, candTokenPhons[wi], Math.max(bestSim, 0.5));
            if (sim > bestSim) {
              bestSim = sim;
              bestWord = cand.words[wi] || null;
              if (bestSim >= 1.0) break;
            }
          }
          sumSim += bestSim;
          if (bestSim >= hitThreshold) {
            strongHits += 1;
            if (bestWord) matchedWords.push(bestWord);
          } else if (qLen > 1 && (strongHits + (qLen - 1 - qi)) < minHitsNeeded) {
            aborted = true;
            break;
          }
        }
        if (!aborted) {
          const coverage = strongHits / qLen;
          const avgSim = sumSim / qLen;
          if (coverage >= 0.6 || (qLen === 1 && avgSim >= 0.68)) {
            score = Math.round(avgSim * 78 + coverage * 16);
            if (qLen === 1 && matchedWords.length > 0 && cand.words.length > 1) {
              targetRect = unionRect(matchedWords) || cand.rect;
            }
          }
        }
      }

      if (score <= 0) continue;
      // Sedikit prioritaskan target yang lebih ringkas saat skor imbang (tombol/judul spesifik)
      const bonus = cand.isMerged ? -2 : 0;
      const total = score + bonus;

      if (!best || total > best.total || (total === best.total && cand.norm.length < best.normLen)) {
        best = {
          text: cand.text,
          rect: targetRect,
          score,
          total,
          normLen: cand.norm.length,
          matchedQuery: q
        };
      }
    }
  }

  if (!best || best.score < minScore) return null;
  return {
    text: best.text,
    rect: best.rect,
    score: best.score,
    matchedQuery: best.matchedQuery
  };
}

module.exports = { findBestOcrMatch, normalizeText, phoneticKey, tokenSimilarity, expandQueries, levenshtein };
