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

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandQueries(rawTarget, altTargets = []) {
  const base = [rawTarget, ...(Array.isArray(altTargets) ? altTargets : [])]
    .map(normalizeText)
    .filter(Boolean);

  const expanded = new Set(base);
  for (const q of base) {
    for (const group of SYNONYM_GROUPS) {
      if (group.some((term) => term === q || q.includes(term))) {
        for (const term of group) {
          expanded.add(term);
        }
      }
    }
  }
  return Array.from(expanded);
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function tokenSimilarity(a, b) {
  if (a === b) return 1.0;
  if (a.length >= 3 && b.includes(a)) return 0.9;
  if (b.length >= 3 && a.includes(b)) return 0.85;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen <= 2) return 0;
  const dist = levenshtein(a, b);
  return Math.max(0, 1 - dist / maxLen);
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

  // Buat kandidat termasuk baris tunggal + gabungan 2 baris berdekatan vertikal (untuk judul video YouTube 2 baris!)
  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln || !ln.text || !ln.rect || ln.rect.w < 4 || ln.rect.h < 4) continue;
    candidates.push({
      text: ln.text,
      norm: normalizeText(ln.text),
      rect: ln.rect,
      words: Array.isArray(ln.words) ? ln.words : []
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
            candidates.push({
              text: combinedText,
              norm: normalizeText(combinedText),
              rect: combinedRect,
              words: [...(ln.words || []), ...(next.words || [])],
              isMerged: true
            });
          }
        }
      }
    }
  }

  for (const cand of candidates) {
    if (!cand.norm) continue;
    const candTokens = cand.norm.split(' ').filter(Boolean);

    for (const q of queries) {
      const qTokens = q.split(' ').filter(Boolean);
      if (qTokens.length === 0) continue;

      let score = 0;
      let targetRect = cand.rect;

      if (cand.norm === q) {
        score = 100;
      } else if (cand.norm.includes(q)) {
        // Jika baris lebih panjang daripada query (mis. satu baris punya beberapa menu),
        // arahkan klik tepat ke kata-kata yang cocok!
        score = cand.isMerged ? 86 : 90;
        if (qTokens.length <= 2 && cand.words.length > qTokens.length) {
          const hitWords = cand.words.filter((w) => {
            const wn = normalizeText(w.text);
            return wn && qTokens.some((qt) => tokenSimilarity(qt, wn) >= 0.78);
          });
          if (hitWords.length > 0) {
            targetRect = unionRect(hitWords) || cand.rect;
          }
        }
      } else {
        // Fuzzy token matching untuk judul video panjang & typo STT
        let sumSim = 0;
        let strongHits = 0;
        const matchedWords = [];
        for (const qt of qTokens) {
          let bestSim = 0;
          let bestWord = null;
          for (let wi = 0; wi < candTokens.length; wi++) {
            const sim = tokenSimilarity(qt, candTokens[wi]);
            if (sim > bestSim) {
              bestSim = sim;
              bestWord = cand.words[wi] || null;
            }
          }
          sumSim += bestSim;
          if (bestSim >= 0.72) {
            strongHits += 1;
            if (bestWord) matchedWords.push(bestWord);
          }
        }
        const coverage = strongHits / qTokens.length;
        const avgSim = sumSim / qTokens.length;
        if (coverage >= 0.6 || (qTokens.length === 1 && avgSim >= 0.72)) {
          score = Math.round(avgSim * 78 + coverage * 16);
          if (qTokens.length === 1 && matchedWords.length > 0 && cand.words.length > 1) {
            targetRect = unionRect(matchedWords) || cand.rect;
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

module.exports = { findBestOcrMatch, normalizeText, expandQueries };
