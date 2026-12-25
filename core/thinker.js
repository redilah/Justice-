/**
 * Justice King — Otak Pemikir & Penjawab Lokal (core/thinker.js)
 * 100% Patuh Zero Cloud LLM Policy & Zero Paid Token Policy:
 * - Menjawab instan pertanyaan lokal (kalkulator, waktu/hari/tanggal, aplikasi aktif, memori).
 * - Otomatis memakai Ollama lokal (http://127.0.0.1:11434) bila sedang berjalan (100% lokal, $0).
 */
'use strict';

const OLLAMA_URL = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

function trySolveMath(text) {
  let s = String(text || '').toLowerCase();
  if (!/(?:berapa|hitung|hasil|akar|persen|[\d]+\s*[+\-*/x×÷:]\s*[\d]+)/i.test(s)) return null;

  // Persentase: "20 persen dari 500000"
  const pct = s.match(/(\d+(?:[.,]\d+)?)\s*(?:%|persen)\s*(?:dari|of)\s*(\d+(?:[.,]\d+)?)/i);
  if (pct) {
    const a = Number(pct[1].replace(',', '.'));
    const b = Number(pct[2].replace(',', '.'));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const val = (a / 100) * b;
      return `${a}% dari ${b.toLocaleString('id-ID')} adalah ${val.toLocaleString('id-ID')}.`;
    }
  }

  // Akar kuadrat: "akar 144"
  const sqrt = s.match(/akar(?:\s+kuadrat)?(?:\s+dari)?\s*(\d+(?:[.,]\d+)?)/i);
  if (sqrt) {
    const n = Number(sqrt[1].replace(',', '.'));
    if (Number.isFinite(n) && n >= 0) {
      return `Akar dari ${n} adalah ${Number(Math.sqrt(n).toFixed(4))}.`;
    }
  }

  // Ubah kata operator Bahasa Indonesia/Inggris menjadi ekspresi aritmatika aman
  let expr = s
    .replace(/^(?:berapa|hitung|hasil(?:\s+dari)?)\s+/i, '')
    .replace(/\b(?:ditambah|tambah|plus)\b/g, '+')
    .replace(/\b(?:dikurang(?:i)?|kurang|minus)\b/g, '-')
    .replace(/\b(?:dikali|kali|times|x|×)\b/g, '*')
    .replace(/\b(?:dibagi|bagi|divided\s+by|÷)\b/g, '/')
    .replace(/,/g, '.')
    .replace(/[^0-9+\-*/().\s]/g, '')
    .trim();

  if (!/\d/.test(expr) || !/[+\-*/]/.test(expr)) return null;
  if (expr.length > 60) return null;

  try {
    // Evaluasi ekspresi murni angka & operator +-*/()
    // eslint-disable-next-line no-new-func
    const res = Function(`"use strict"; return (${expr});`)();
    if (typeof res === 'number' && Number.isFinite(res)) {
      const clean = Number.isInteger(res) ? res.toLocaleString('id-ID') : Number(res.toFixed(4)).toLocaleString('id-ID');
      return `Hasilnya ${clean}.`;
    }
  } catch (_) {}
  return null;
}

function tryTimeDate(text) {
  const s = String(text || '').toLowerCase();
  const now = new Date();
  if (/(?:jam\s+berapa|pukul\s+berapa|what\s+time)/i.test(s)) {
    return `Sekarang pukul ${now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}.`;
  }
  if (/(?:hari\s+apa|tanggal\s+berapa|what\s+day|today'?s?\s+date)/i.test(s)) {
    return `Hari ini ${now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`;
  }
  return null;
}

async function queryLocalOllama(prompt) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1800);
  let modelName = null;
  try {
    const tagRes = await fetch(`${OLLAMA_URL}/api/tags`, { signal: ctrl.signal });
    if (!tagRes.ok) return null;
    const tagData = await tagRes.json();
    const models = Array.isArray(tagData?.models) ? tagData.models : [];
    if (!models.length) return null;
    modelName = models[0].name;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }

  const genCtrl = new AbortController();
  const genTimer = setTimeout(() => genCtrl.abort(), 10000);
  try {
    const res = await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: genCtrl.signal,
      body: JSON.stringify({
        model: modelName,
        stream: false,
        prompt: `Jawab singkat (1-2 kalimat) dalam Bahasa Indonesia yang jelas dan ramah.\nPertanyaan: ${prompt}`
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const answer = String(data?.response || '').trim();
    return answer ? { answer, source: `ollama:${modelName}` } : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(genTimer);
  }
}

async function think(question, context = {}) {
  const q = String(question || '').trim();
  if (!q) return null;

  // 1. Matematika cepat 0ms
  const mathAns = trySolveMath(q);
  if (mathAns) return { answer: mathAns, source: 'local-math' };

  // 2. Waktu / Hari / Tanggal 0ms
  const timeAns = tryTimeDate(q);
  if (timeAns) return { answer: timeAns, source: 'local-clock' };

  // 3. Pertanyaan konteks layar / jendela aktif
  if (/(?:lagi\s+buka\s+apa|jendela\s+aktif|aplikasi\s+aktif|what\s+(?:app|window))/i.test(q) && context.getForeground) {
    try {
      const fg = await context.getForeground();
      if (fg && fg.ok) {
        return {
          answer: `Sekarang sedang membuka ${fg.processName || 'aplikasi'}${fg.windowTitle ? ` (${fg.windowTitle})` : ''}.`,
          source: 'local-window'
        };
      }
    } catch (_) {}
  }

  // 4. Cari di memori lokal (data/memory.md)
  if (/(?:apa\s+yang\s+aku\s+suka|ingatanku|catatan\s+ku|memori)/i.test(q) && context.memory) {
    const entries = context.memory.listEntries();
    if (entries.length > 0) {
      return {
        answer: `Dari memorimu (${entries.length} catatan), terbaru: ${entries[0].text}.`,
        source: 'local-memory'
      };
    }
  }

  // 5. Coba Ollama lokal (jika user menyalakannya di komputer)
  if (context.allowOllama !== false) {
    const ollama = await queryLocalOllama(q);
    if (ollama) return ollama;
  }

  // 6. Singkat & tegas bila di luar kemampuan lokal
  return {
    answer: 'Tidak bisa.',
    source: 'local-fallback'
  };
}

module.exports = { think, trySolveMath, tryTimeDate };
