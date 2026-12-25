/**
 * Justice King v2.0 — Unified Instant Command Grammar (Single Source of Truth)
 * Adaptasi dari walidboulanouar/freefall (src/freefall/instant.py & commands.py)
 *
 * Satu parser deterministik 0ms untuk perintah Bahasa Indonesia & Inggris:
 * - Tanpa duplikasi regex di frontend (cursor.js tidak lagi menebak perintah!)
 * - Normalisasi fonetik hasil Whisper ("anti gravity", "antikrabiti", "we a", "yu tub", dll.)
 * - Mendukung pengulangan kontekstual ("lagi", "sedikit lagi", "again", "a little more") dalam 15 detik.
 */
'use strict';

const REPEAT_WINDOW_MS = 15000;
const NOTCH_PX = 120;
const DEFAULT_NOTCHES = 3;
const { findDesktopItem } = require('./desktopLauncher');
const { findSavedWaContact } = require('./waContacts');
const { findSavedYoutubeChannel, resolveYoutubeChannel } = require('./youtubeChannels');
const { parseInlineDictationStart, parseEditCommand, parseDictationControl, parseSymbolOrEmojiInsert } = require('./dictation');
const { phoneticKey } = require('./ocrMatcher');
const { APP_MAP, WA_CONTACT_ALIASES, APP_ALIASES } = require('./grammarData');

// Regex & helper pengenalan konfirmasi "Ya atau batal?" yang toleran typo Whisper ID + EN (fail-closed: tolak menang!)
const CONFIRM_YES_RE = /^(?:ya+|yah|y|iya+|iyah|ia+|iy|iyh|yoi|yes+|yep|yup|yap|yeah|yea|ye|ok+|oke+|okey|okay|okeh|okelah|setuju+|setujuh|konfirmasi|konfirm|confirm|confirmed|kirim\s+(?:aja|saja|sekarang)|lanjut(?:kan)?(?:\s+(?:ya|aja|saja|dong))?|boleh|bener|benar|betul|gas+|proceed(?:\s+now)?|allow(?:\s+it)?|siap|betul\s+ya|ya\s+(?:kirim|hapus|lanjut|oke?)|iya\s+(?:kirim|hapus|lanjut|oke?)|oke?\s+(?:kirim|hapus|lanjut))$/i;
const CONFIRM_NO_RE = /^(?:tidak|tdk|tak|no+|nope|nah|batal+|bata|batel|batalkan|batalin|patal|batall|batal\s+(?:aja|saja|dong|dulu|ya)|cancel+|cancle|cansel|kensel|cencel|kansel|kancel|ga\s*jadi|gak\s*jadi|nggak\s*jadi|enggak\s*jadi|ndak\s*jadi|tidak\s*jadi|gajadi|tolak|deny|jangan(?:\s+(?:dulu|kirim|hapus|lanjut|ya|dong))?|jgn|jngn|jagan|ga|gak|ngga+|nggak|enggak|ndak|ga\s*usah|gak\s*usah|gausah|stop+|stob|setop|berhenti|tunda|skip|nanti\s+(?:aja|saja|dulu))$/i;
const CONFIRM_HAS_NEG_RE = /\b(?:tidak|tdk|batal\w*|patal|batel|cancel\w*|kensel|cencel|kansel|jangan|jgn|jagan|ga|gak|ngga\w*|enggak|ndak|no|nope|tolak|deny|stop\w*|stob|setop|gajadi|gausah)\b/i;

function parseConfirmationReply(rawText) {
  const clean = String(rawText || '')
    .trim()
    .replace(/^[.,!?\s"'“”]+|[.,!?\s"'“”]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  const words = clean.split(' ').filter(Boolean);
  if (words.length > 4) return null;

  const low = clean.toLowerCase();
  // Fail-closed: bila ada kata penolakan sedikit pun (mis. "ya batal" / "ya tidak"), prioritaskan BATAL!
  if (CONFIRM_NO_RE.test(low) || CONFIRM_HAS_NEG_RE.test(low)) {
    return 'deny';
  }
  if (CONFIRM_YES_RE.test(low)) {
    return 'confirm';
  }
  // Toleransi fonetik 1 kata tambahan untuk salah dengar Whisper ringan (mis. "patel"->"batal", "konfirme"->"konfirmasi", "lanjud"->"lanjut")
  if (words.length === 1) {
    const p = phoneticKey(low);
    if (p) {
      if (['btl', 'batal', 'btel', 'ptl', 'knsel', 'kansel', 'kensel', 'jngn', 'tdak', 'stob', 'setop'].includes(p)) {
        return 'deny';
      }
      if (['iya', 'iyh', 'ok', 'oke', 'yes', 'yup', 'yap', 'lanjt', 'lanjud', 'stuju', 'stju', 'knfrm', 'konfrm'].includes(p)) {
        return 'confirm';
      }
    }
  }
  return null;
}

// Kata kerja perintah kuat untuk memutuskan apakah sebuah klausa setelah koma/"lalu"/"terus"/"dan" adalah langkah baru
const STEP_CMD_LEAD_RE = /^(?:buka|open|tutup|close|kecilkan|minimize|perbesar|besarkan|maximize|fokus(?:kan)?|pindah(?:\s+ke)?|switch\s+to|cari|search|temukan|klik|click|pencet|tekan|pilih|select|tulis|ketik|type|balas|reply|react|reaksi|copy|salin|forward|teruskan|pin|sematkan|edit|ubah|hapus|delete|star|bintangi|play|putar|tonton|watch|pause|jeda|stop|lanjut(?:kan)?|resume|mute|bisukan|fullscreen|layar\s+penuh|theater|teater|miniplayer|subtitle|cc|maju|mundur|percepat|perlambat|kecepatan|speed|kualitas|resolusi|quality|scroll|skrol|geser|gulir|turun|naik|kembali|balik|lewati|skip|like|suka|dislike|simpan|save|tab|urutkan|sort(?:ir)?|ganti|pindai|scan|kirim(?:kan)?|send|enter|submit|share|bagikan|baris\s+baru|paragraf\s+baru|tambah(?:kan)?|mode|reset|naikkan|turunkan|atur|zoom|flip|balikkan|efek|effect|spasi|spacing|new|buat|undo|ingat|simpan\s+memori|dashboard|pusat\s+kendali)\b/i;

const MULTI_STRONG_SEP_RE = /\s*(?:;|,(?:\s*(?:lalu|terus|kemudian|habis\s+itu|abis\s+itu|setelah\s+itu|selanjutnya|then|and\s+then|dan))?|\b(?:lalu|terus|kemudian|habis\s+itu|abis\s+itu|setelah\s+itu|selanjutnya|and\s+then|then)\b)\s*/i;

/**
 * Pecah 1 kalimat multi-tahap menjadi daftar klausa secara aman:
 * - Tidak pernah memotong teks di dalam tanda kutip ("...", '...', “...”, ‘...’).
 * - Tidak pernah memotong isi pesan di belakang `tulis`/`ketik`/`type` kecuali bagian sesudahnya
 *   dimulai kata kerja perintah jelas (mis. "kirim", "tutup", "play", dll.).
 * - Tidak memotong kata "dan" di dalam judul lagu ("Dari Pulau dan Benua") atau single "tulis ... dan kirim".
 */
function splitMultiStepCommand(rawText) {
  const src = String(rawText || '').trim();
  if (!src) return [];

  // Masking string dalam tanda kutip agar koma/"lalu"/"terus" di dalam pesan tidak ikut terpotong!
  const quotes = [];
  const masked = src.replace(/(?:"[^"]*"|'[^']*'|“[^”]*”|‘[^’]*’)/g, (m) => {
    const token = `__JKQ${quotes.length}__`;
    quotes.push(m);
    return token;
  });
  const restoreQuotes = (s) => s.replace(/__JKQ(\d+)__/g, (_, i) => quotes[Number(i)] || '');

  // Cek apakah ada separator kuat (koma, titik koma, lalu, terus, kemudian, habis itu, setelah itu, then)
  // atau kata "dan" yang langsung diikuti kata kerja perintah kuat selain single "tulis ... dan kirim"
  const rawParts = [];
  const sepGlobal = new RegExp(
    '(?:;|,(?:\\s*(?:lalu|terus|kemudian|habis\\s+itu|abis\\s+itu|setelah\\s+itu|selanjutnya|then|and\\s+then|dan))?|\\b(?:lalu|terus|kemudian|habis\\s+itu|abis\\s+itu|setelah\\s+itu|selanjutnya|and\\s+then|then)\\b|\\bdan\\b)',
    'gi'
  );

  let lastIdx = 0;
  let m;
  while ((m = sepGlobal.exec(masked)) !== null) {
    const sepText = m[0].toLowerCase().trim();
    const before = masked.slice(lastIdx, m.index).trim();
    const after = masked.slice(m.index + m[0].length).trim();

    if (!before || !after) continue;
    // Abaikan koma pengantar sapaan/kata kerja di awal kalimat ("Tulis, halo", "Hei, buka WA")
    if (sepText === ',' && /^(?:hei|hey|halo|ok|oke|tolong|mohon|bisa|please|justice(?:\s+king)?|tulis|ketik|type|klik|click|pencet|buka|open|tutup|close|play|pause|stop|jeda|cari|search)$/i.test(before)) {
      continue;
    }
    // Abaikan koma antara "komen, github" (artefak Whisper)
    if (sepText === ',' && /\b(?:komen|komit)$/i.test(before) && /^git\s*hub\b/i.test(after)) {
      continue;
    }
    // Biarkan single one-shot "tulis ... dan kirim" (termasuk "Tulis, komen, github, dan kirim.") tetap ditangani jalur one-shot lama!
    if (
      (sepText === 'dan' || /^,\s*dan$/i.test(sepText)) &&
      rawParts.length === 0 &&
      /^(?:tulis|ketik|type)\b/i.test(before) &&
      /^(?:kirim(?:kan)?|send|enter|submit)\b/i.test(after)
    ) {
      continue;
    }
    // Untuk kata "dan" polos: HANYA pecah bila setelah "dan" benar-benar dimulai kata kerja perintah baru!
    // (Sehingga "cari lagu Dari Pulau dan Benua" tetap utuh 1 perintah!)
    if (sepText === 'dan') {
      if (!STEP_CMD_LEAD_RE.test(after)) continue;
    }

    // Jika klausa `before` adalah `tulis/ketik/type ...` tanpa tanda kutip penutup,
    // jangan pecah KECUALI `after` dimulai kata kerja perintah jelas!
    if (/^(?:tulis|ketik|type)\b/i.test(before) && !/__JKQ\d+__\s*$/.test(before) && !STEP_CMD_LEAD_RE.test(after)) {
      continue;
    }

    rawParts.push(restoreQuotes(before));
    lastIdx = m.index + m[0].length;
  }

  const tail = masked.slice(lastIdx).trim();
  if (tail) rawParts.push(restoreQuotes(tail));
  return rawParts.filter((p) => p && p.trim().length > 0);
}

function resolveWaContact(rawName, opts = {}) {
  const clean = String(rawName || '')
    .replace(/^(?:nya|si|milik|ke|dengan|kontak|chat|nama|nomor|akun)\s+/i, '')
    .replace(/\s+(?:dong|ya|lah|sekarang|itu|ini)$/i, '')
    .trim();
  if (!clean) return { contact: '', searchQuery: '', label: '', alts: [] };
  for (const entry of WA_CONTACT_ALIASES) {
    if (entry.re.test(clean)) {
      return {
        contact: entry.primary,
        searchQuery: entry.searchQuery,
        label: entry.label,
        alts: entry.alts
      };
    }
  }
  if (!opts.skipSavedDirectory) {
    const savedHit = findSavedWaContact(clean);
    if (savedHit) {
      return {
        contact: savedHit.name,
        searchQuery: savedHit.name,
        label: savedHit.name,
        alts: savedHit.alts
      };
    }
  }
  return { contact: clean, searchQuery: clean, label: clean, alts: [] };
}

function normalizeSpeech(input) {
  let s = String(input || '').trim();
  // Hapus sapaan & kata pengantar sopan di awal/akhir
  s = s
    .replace(/^(?:hei|hey|halo|ok|oke|tolong|mohon|bisa|please|can you|could you|justice(?:\s+ai|\s+king)?)[,\s]+/i, '')
    .replace(/\s+(?:please|tolong|ya|dong|lah)[.!?]*$/i, '')
    .replace(/[.!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Normalisasi fonetik Whisper umum & kata kerja santai
  s = s
    .replace(/\b(?:anti\s*gravity|anti\s*graviti|anti\s*gravitty|anti\s*graffiti|antigraffiti|anti\s*grafitti|anti\s*grafiti|antigrafiti|anti\s*grafity|antigrafity|anti\s*grafitty|anti\s*krabiti|antikrabiti|anti\s*kravity|anti\s*kraviti|anti\s*grabiti|anti\s*grabity|anti\s*grovity)\b/gi, 'antigravity')
    .replace(/\byou\s*tube\b|\byu\s*tub\b|\byou\s+too\b/gi, 'youtube')
    .replace(/\bwhats\s*app(?:[\s-]*nya)?\b|\bwe\s*a(?:[\s-]*nya)?\b|\bw\.a\.?(?:[\s-]*nya)?(?=\s|$)|\bwa[\s-]+nya\b|\bwanya\b/gi, 'whatsapp')
    .replace(/\bpower\s*shell\b/gi, 'powershell')
    .replace(/\bdash\s*board\b/gi, 'dashboard')
    .replace(/\b(?:mini\s*mize|minimise|minimais|mini\s*mais)\b/gi, 'minimize')
    .replace(/\b(?:maxi\s*mize|maximise|maksimais|maksi\s*mais)\b/gi, 'maximize')
    .replace(/\b(?:kecilin|kecil\s+in)\b/gi, 'kecilkan')
    .replace(/\b(?:besarin|besar\s+in)\b/gi, 'besarkan')
    .replace(/\b(?:skrol|skroll|sekrol|scrol|scoll|skrul)\b/gi, 'scroll')
    .replace(/\b(?:paus|pouse|paws|paos|pausee|pausing)\b/gi, 'pause')
    .replace(/\b(?:stob|setop|istop|shtop|stopp|stopin)\b/gi, 'stop')
    .replace(/\b(?:jedah|jedda|jida)\b/gi, 'jeda')
    .replace(/\b(?:statuz|statos|setatus|satus)\b/gi, 'status')
    .replace(/\b(?:stori)\b/gi, 'story')
    .replace(/\b(?:canel|chenel|cennel|chanel)\b/gi, 'channel')
    .replace(/\b(?:pencat|pencit|penyet)\b/gi, 'pencet')
    .replace(/\bsmad[Δ∆]v\b|\bsmadaf\b|\bsemadaf\b/gi, 'smadav')
    .replace(/\b(?:blander|blendr)\b/gi, 'blender')
    .replace(/\b(?:es\s*pss|ess\s*pss)\b/gi, 'spss')
    .replace(/\b(?:komen|komit)[,\s]+(git\s*hub|github)\b/gi, 'commit GitHub')
    .replace(/\bgit\s+hub\b/gi, 'GitHub')
    .replace(/\bbukain\b/gi, 'buka')
    .replace(/\btutupin\b/gi, 'tutup')
    .replace(/\bpencetin\b/gi, 'pencet')
    .replace(/\bklikin\b/gi, 'klik')
    .replace(/\bgeserin\b/gi, 'geser')
    // Hapus koma yang sering disisipkan Whisper tepat setelah kata kerja perintah (ID & EN)
    .replace(/^(tulis|ketik|type|klik|click|pencet|press|buka|open|tutup|close|minimize|maximize|kecilkan|perbesar|besarkan|scroll|geser|play|pause|stop|jeda|cari|search|launch|start)\s*,\s*/i, '$1 ');

  return s.trim();
}

function resolveAppSpec(name) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  for (const entry of APP_ALIASES) {
    if (entry.re.test(clean)) {
      return APP_MAP[entry.key];
    }
  }
  return null;
}

function parseNumberWord(token) {
  if (!token) return null;
  const map = {
    a: 1, one: 1, satu: 1,
    two: 2, dua: 2,
    three: 3, tiga: 3,
    four: 4, empat: 4,
    five: 5, lima: 5,
    half: 0.5, setengah: 0.5
  };
  const low = String(token).toLowerCase();
  if (map[low] !== undefined) return map[low];
  const n = Number(low);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 20) : null;
}

class CommandGrammar {
  constructor() {
    this.lastScroll = null; // { direction, amountPx, atMs }
    this.lastYtSearch = null; // { query, atMs }
  }

  recordScroll(direction, amountPx, nowMs = Date.now(), zone = 'default') {
    this.lastScroll = { direction, amountPx, atMs: nowMs, zone };
  }

  recordYtSearch(query, nowMs = Date.now()) {
    const q = String(query || '').trim();
    if (!q) return;
    this.lastYtSearch = { query: q, atMs: nowMs };
  }

  clearYtSearch() {
    this.lastYtSearch = null;
  }

  getFreshYtSearch(nowMs = Date.now(), maxAgeMs = 120000) {
    if (!this.lastYtSearch) return null;
    if (nowMs - this.lastYtSearch.atMs > maxAgeMs) return null;
    return this.lastYtSearch;
  }

  /**
   * Parse kalimat perintah menjadi aksi terstruktur deterministik.
   * Mengembalikan { kind: 'action' | 'chat', action?: object, normalized: string }
   */
  parse(rawText, context = {}) {
    const nowMs = context.nowMs || Date.now();
    const rawStr = String(rawText || '').trim();
    if (!rawStr) {
      return { kind: 'empty', normalized: '' };
    }

    // 0. Jika mode dikte berkelanjutan sedang aktif, prioritaskan parser dikte (tanpa membuang sapaan/tanda baca!)
    if (context.isDictating) {
      const dictAction = parseDictationControl(rawStr);
      if (!dictAction) return { kind: 'empty', normalized: '' };
      return { kind: 'action', normalized: rawStr, action: dictAction };
    }

    const normalized = normalizeSpeech(rawStr);
    const lower = normalized.toLowerCase();

    if (!normalized) {
      return { kind: 'empty', normalized: '' };
    }

    // 1. Matikan diri sendiri (Justice King shutdown) — dibedakan dari "stop" (jeda aksi) & "tutup dashboard"
    if (/^(?:(?:matikan|matiin|mati\s+kan|non\s*-?\s*aktifkan|nonaktifkan|matikanlah|tutup|close|quit|exit|shut\s*down|turn\s+off|power\s+off|keluar(?:\s+dari)?)\s+(?:aplikasi\s+)?(?:justice(?:\s+king)?|jastis(?:\s+king)?|justis(?:\s+king)?|jastice(?:\s+king)?|justise(?:\s+king)?|jatis(?:\s+king)?|dirimu|diri\s+sendiri)|(?:justice(?:\s+king)?|jastis(?:\s+king)?|justis(?:\s+king)?)\s+(?:mati|offline|keluar|shutdown|off))$/i.test(lower)) {
      return { kind: 'action', normalized, isUrgent: true, action: { type: 'quit_app', label: 'Mematikan…' } };
    }

    // 1b. Darurat STOP asisten (barge-in) — dibedakan dari "stop/jeda video"!
    if (/^(?:stop\s+asisten|berhenti\s+asisten|halt|abort|batalkan\s+semua|cancel\s+all|diam|hening)$/i.test(lower)) {
      return { kind: 'action', normalized, isUrgent: true, action: { type: 'stop', label: 'Berhenti' } };
    }

    // 2. Konfirmasi / penolakan untuk SafetyGate yang menunggu (toleran typo Whisper ID + EN!)
    if (context.hasPendingConfirmation) {
      const conf = parseConfirmationReply(rawStr);
      if (conf === 'confirm') {
        return { kind: 'action', normalized, action: { type: 'confirm_pending', label: 'Konfirmasi Aksi' } };
      }
      if (conf === 'deny') {
        return { kind: 'action', normalized, action: { type: 'deny_pending', label: 'Batalkan Aksi' } };
      }
    }

    // 3. Dashboard / Pusat Kendali Justice King
    if (/^(?:buka|open|show|tampilkan)\s+(?:dashboard|pusat\s+kendali|panel\s+kendali|control\s+center|panel\s+justice)$/i.test(lower) || /^(?:dashboard|pusat\s+kendali|panel\s+kendali)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'dashboard_open', label: 'Buka Dashboard' } };
    }
    if (/^(?:tutup|close|hide|sembunyikan|keluar(?:\s+dari)?)\s+(?:dashboard|pusat\s+kendali|panel\s+kendali|control\s+center|panel\s+justice|jendela\s+pusat\s+kendali)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'dashboard_close', label: 'Tutup Dashboard' } };
    }

    // 4. Mode Live / Dry-Run
    if (/^(?:mode\s+(?:dry[\s-]*run|latihan|simulasi)|enable\s+dry[\s-]*run|dry[\s-]*run\s+on|aktifkan\s+dry[\s-]*run)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'mode_set', mode: 'dry-run', label: 'Mode Dry-Run' } };
    }
    if (/^(?:mode\s+(?:live|aktif|nyata)|disable\s+dry[\s-]*run|dry[\s-]*run\s+off|aktifkan\s+mode\s+live)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'mode_set', mode: 'live', label: 'Mode Live' } };
    }

    // 5. Memori persisten
    const memMatch = normalized.match(/^(?:ingat(?:lah)?(?:\s+bahwa)?|simpan\s+memori|remember(?:\s+that)?)\s+(.+)$/i);
    if (memMatch && memMatch[1].trim().length >= 3) {
      return {
        kind: 'action',
        normalized,
        action: { type: 'memory_save', category: 'Catatan Pengguna', text: memMatch[1].trim(), label: 'Simpan Memori' }
      };
    }
    if (/^(?:apa\s+yang\s+kamu\s+ingat|tampilkan\s+memori|cek\s+memori|show\s+memory|list\s+memory)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'memory_search', query: '', label: 'Daftar Memori' } };
    }

    // 6. Scroll & pengulangan kontekstual (adaptasi instant.py Freefall)
    if (/^(?:(?:geser|scroll|gulir|lanjut|turun|naik)\s+lagi|lagi|again|one\s+more|another(?:\s+(?:one|page|screen))?|satu\s+halaman\s+lagi|halaman\s+berikutnya)$/i.test(lower)) {
      const explicitDir = /^turun/i.test(lower) ? 'down' : /^naik/i.test(lower) ? 'up' : null;
      const dir = explicitDir || (this.lastScroll ? this.lastScroll.direction : 'down');
      const amt = this.lastScroll && (nowMs - this.lastScroll.atMs) <= 60000
        ? Math.abs(this.lastScroll.amountPx)
        : NOTCH_PX * 5;
      const zone = this.lastScroll?.zone || 'default';
      this.recordScroll(dir, amt, nowMs, zone);
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'scroll',
          direction: dir,
          zone,
          deltaY: dir === 'down' ? -amt : amt,
          notches: Math.max(1, Math.round(amt / NOTCH_PX)),
          label: `Scroll ${dir === 'down' ? 'bawah' : 'atas'} lagi`
        }
      };
    }
    if (/^(?:(?:geser|scroll|gulir)\s+)?(?:sedikit\s+lagi|dikit\s+lagi|a\s+little\s+more)$/i.test(lower) && this.lastScroll) {
      const halfNotches = Math.max(1, Math.round(Math.abs(this.lastScroll.amountPx) / NOTCH_PX / 2));
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'scroll',
          direction: this.lastScroll.direction,
          zone: this.lastScroll.zone || 'default',
          deltaY: this.lastScroll.direction === 'down' ? -halfNotches * NOTCH_PX : halfNotches * NOTCH_PX,
          notches: halfNotches,
          label: 'Scroll sedikit lagi'
        }
      };
    }

    const pageScroll = lower.match(/^(?:scroll|gulir|page)\s+(up|down|atas|bawah)(?:\s+(half|setengah|a|one|two|three|satu|dua|tiga|\d{1,2})\s+(?:full\s+)?(?:page|screen|halaman|layar))?$/i);
    if (pageScroll) {
      const dir = /up|atas/i.test(pageScroll[1]) ? 'up' : 'down';
      const isPage = Boolean(pageScroll[2]);
      const mult = isPage ? (parseNumberWord(pageScroll[2]) || 1) : 1;
      const notches = isPage ? Math.max(1, Math.round(mult * 6)) : DEFAULT_NOTCHES;
      const deltaY = dir === 'down' ? -notches * NOTCH_PX : notches * NOTCH_PX;
      this.recordScroll(dir, notches * NOTCH_PX, nowMs);
      return {
        kind: 'action',
        normalized,
        action: { type: 'scroll', direction: dir, deltaY, notches, label: `Scroll ${dir === 'down' ? 'bawah' : 'atas'}` }
      };
    }

    // Scroll kontekstual berbasis zona aplikasi (mis. "scroll kontak", "scroll percakapan", "scroll komentar", "scroll kiri")
    const zoneScroll = lower.match(/^(?:scroll|gulir|geser)\s+(?:ke\s+)?(kontak|daftar(?:\s+(?:chat|kontak|orang|nomor|grup|file|channel))?|nomor(?:\s+orang)?|orang|grup|sidebar|folder|file|playlist|channel|kiri|chat|percakapan|pesan|tengah|utama|komentar|kanan)(?:\s+(?:ke\s+)?(up|down|atas|bawah))?$/i);
    if (zoneScroll) {
      const zRaw = zoneScroll[1];
      let zone = 'default';
      if (/^(kontak|daftar|nomor|orang|grup|sidebar|folder|file|playlist|channel|kiri)/.test(zRaw)) zone = 'list';
      else if (/^(komentar|kanan)/.test(zRaw)) zone = 'comments';
      else zone = 'main';
      const dir = zoneScroll[2] && /up|atas/i.test(zoneScroll[2]) ? 'up' : 'down';
      this.recordScroll(dir, 5 * NOTCH_PX, nowMs, zone);
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'scroll',
          zone,
          direction: dir,
          deltaY: dir === 'down' ? -5 * NOTCH_PX : 5 * NOTCH_PX,
          notches: 5,
          label: `Scroll ${zRaw}`
        }
      };
    }

    // Pola arah dulu lalu zona (mis. "scroll atas daftar kontak", "scroll ke bawah percakapan", "scroll ke atas nomor orang")
    const dirZoneScroll = lower.match(/^(?:scroll|gulir|geser)\s+(?:ke\s+)?(up|down|atas|bawah)\s+(?:di\s+)?(kontak|daftar(?:\s+(?:chat|kontak|orang|nomor|grup|file|channel))?|nomor(?:\s+orang)?|orang|grup|sidebar|folder|file|playlist|channel|kiri|chat|percakapan|pesan|tengah|utama|komentar|kanan)$/i);
    if (dirZoneScroll) {
      const dir = /up|atas/i.test(dirZoneScroll[1]) ? 'up' : 'down';
      const zRaw = dirZoneScroll[2];
      let zone = 'default';
      if (/^(kontak|daftar|nomor|orang|grup|sidebar|folder|file|playlist|channel|kiri)/.test(zRaw)) zone = 'list';
      else if (/^(komentar|kanan)/.test(zRaw)) zone = 'comments';
      else zone = 'main';
      this.recordScroll(dir, 5 * NOTCH_PX, nowMs, zone);
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'scroll',
          zone,
          direction: dir,
          deltaY: dir === 'down' ? -5 * NOTCH_PX : 5 * NOTCH_PX,
          notches: 5,
          label: `Scroll ${zRaw} ${dir === 'down' ? 'bawah' : 'atas'}`
        }
      };
    }

    const simpleScroll = lower.match(/^(?:scroll|gulir|geser)(?:\s+(?:ke\s+)?(up|down|atas|bawah))?(?:\s+(?:by\s+)?(\d{1,2}))?$/i);
    if (simpleScroll) {
      const dir = simpleScroll[1] && /up|atas/i.test(simpleScroll[1]) ? 'up' : 'down';
      const notches = simpleScroll[2] ? Math.min(30, Math.max(1, Number(simpleScroll[2]))) : 5;
      this.recordScroll(dir, notches * NOTCH_PX, nowMs);
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'scroll',
          direction: dir,
          deltaY: dir === 'down' ? -notches * NOTCH_PX : notches * NOTCH_PX,
          notches,
          label: `Scroll ${dir === 'down' ? 'bawah' : 'atas'}`
        }
      };
    }

    if (/^(?:ke\s+bawah|turun|scroll\s+ke\s+bawah|geser\s+ke\s+bawah|next\s+short|short\s+berikutnya)$/i.test(lower)) {
      this.recordScroll('down', 5 * NOTCH_PX, nowMs);
      return { kind: 'action', normalized, action: { type: 'scroll', direction: 'down', deltaY: -5 * NOTCH_PX, notches: 5, label: 'Scroll bawah' } };
    }
    if (/^(?:ke\s+atas|naik|scroll\s+ke\s+atas|geser\s+ke\s+atas|prev(?:ious)?\s+short|short\s+sebelumnya)$/i.test(lower)) {
      this.recordScroll('up', 5 * NOTCH_PX, nowMs);
      return { kind: 'action', normalized, action: { type: 'scroll', direction: 'up', deltaY: 5 * NOTCH_PX, notches: 5, label: 'Scroll atas' } };
    }

    // 7. Shortcut cepat produktivitas (tab, zoom, find, back, forward, reload, undo, enter, submit, allow)
    if (/^(?:tab\s+(?:berikutnya|selanjutnya)|next\s+tab)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+tab', label: 'Tab Berikutnya' } };
    }
    if (/^(?:tab\s+sebelumnya|prev(?:ious)?\s+tab)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+shift+tab', label: 'Tab Sebelumnya' } };
    }
    if (/^(?:tab\s+baru|new\s+tab)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+t', label: 'Tab Baru' } };
    }
    if (/^(?:tutup\s+tab|close\s+tab)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+w', label: 'Tutup Tab' } };
    }
    if (/^(?:zoom\s+in|perbesar\s+tampilan)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+=', label: 'Zoom In' } };
    }
    if (/^(?:zoom\s+out|perkecil\s+tampilan)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+-', label: 'Zoom Out' } };
    }
    if (/^(?:find|cari\s+di\s+halaman|open\s+find\s+bar)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+f', label: 'Cari (Ctrl+F)' } };
    }
    if (/^(?:go\s+back|kembali|back)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'alt+left', label: 'Kembali' } };
    }
    if (/^(?:go\s+forward|maju|forward)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'alt+right', label: 'Maju' } };
    }
    if (/^(?:reload|refresh|muat\s+ulang)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+r', label: 'Muat Ulang' } };
    }
    if (/^(?:undo|urungkan)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+z', label: 'Undo' } };
    }
    if (/^(?:kirim|kirim\s+pesan|send|send\s+message|tekan\s+kirim|pencet\s+kirim|klik\s+kirim)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_send', label: 'Kirim Pesan' } };
    }
    if (/^(?:press\s+enter|tekan\s+enter|enter|submit|kirim\s+enter)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'return', label: 'Tekan Enter' } };
    }
    if (/^(?:press\s+escape|tekan\s+esc(?:ape)?)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'escape', label: 'Tekan Esc' } };
    }
    const comboMatch = lower.match(/^(?:press|tekan)\s+((?:ctrl|control|alt|option|shift|win|cmd)(?:\s*\+\s*[a-z0-9]+)+)$/i);
    if (comboMatch) {
      const combo = comboMatch[1].replace(/\s+/g, '');
      return { kind: 'action', normalized, action: { type: 'press_key', combo, label: `Tekan ${combo}` } };
    }

    // 8. Aksi Persetujuan Dialog (Allow / Proceed / Deny) — langsung pakai UIA semantic click!
    if (/^(?:allow(?:\s+terminal)?|proceed|approve|setujui|lanjutkan|izinkan)$/i.test(lower)) {
      return {
        kind: 'action',
        normalized,
        action: { type: 'semantic_click', target: 'Allow', altTargets: ['Proceed', 'Approve', 'Continue', 'Accept', 'Run', 'Yes'], label: 'Setujui Dialog' }
      };
    }
    if (/^(?:deny|reject|tolak|jangan\s+izinkan)$/i.test(lower)) {
      return {
        kind: 'action',
        normalized,
        action: { type: 'semantic_click', target: 'Deny', altTargets: ['Reject', 'Cancel', 'No', 'Close'], label: 'Tolak Dialog' }
      };
    }

    // 8b1. Aksi Pesan WhatsApp (Reply, Reply privately, React emoji, Forward, Edit, Copy, Pin, Star, Select, Info, Ask Meta AI, Report, Delete)
    const parseWaTargetMeta = (raw) => {
      const s = String(raw || '').trim()
        .replace(/^(?:ke|pada|di)\s+/i, '')
        .replace(/^(?:pesan|chat|gelembung|kotak\s+chat)\s+/i, '')
        .replace(/\s+(?:di\s+(?:wa|whatsapp)|dong|ya|lah)$/i, '')
        .trim();
      if (!s || /^(?:terakhir|paling\s+bawah|bawah|ini|itu|barusan|tadi|last|latest)$/i.test(s)) {
        return { target: '', fromBottomIndex: 1 };
      }
      const ordMatch = s.match(/^(?:ke[- ]?)?(kedua|ketiga|keempat|kelima|2|3|4|5)\s+dari\s+bawah$/i);
      if (ordMatch) {
        const map = { kedua: 2, '2': 2, ketiga: 3, '3': 3, keempat: 4, '4': 4, kelima: 5, '5': 5 };
        return { target: '', fromBottomIndex: map[ordMatch[1].toLowerCase()] || 1 };
      }
      if (/^(?:sebelumnya|di\s+atasnya)$/i.test(s)) return { target: '', fromBottomIndex: 2 };
      return { target: s, fromBottomIndex: 1 };
    };

    // React / Reaksi / Reaction ke pesan (6 cepat: 👍 ❤️ 😂 😮 😢 🙏 + '+' untuk emoji lain!)
    const waReactFull = normalized.match(/^(?:(?:kasih|beri|berikan|tambahkan|tambah|pasang|tekan)\s+)?(?:reaksi|reaction|react)(?:\s+(?:emoji|emot|emote|emmet))?\s+(.+?)\s+(?:ke|pada|di|untuk)\s+(?:pesan|chat)\s+(.+)$/i);
    if (waReactFull && waReactFull[1].trim()) {
      const meta = parseWaTargetMeta(waReactFull[2]);
      return {
        kind: 'action',
        normalized,
        action: { type: 'wa_message_action', op: 'react', emoji: waReactFull[1].trim(), ...meta, label: `React ${waReactFull[1].trim().slice(0, 12)}` }
      };
    }
    const waReactShort = normalized.match(/^(?:(?:kasih|beri|berikan|pasang)\s+)?(?:reaksi|reaction|react)(?:\s+(?:emoji|emot|emote|emmet))?\s+(.+)$/i);
    if (waReactShort && waReactShort[1].trim()) {
      const body = waReactShort[1].trim();
      const splitPesan = body.match(/^(.+?)\s+(?:pesan|chat)\s+(.+)$/i);
      if (splitPesan && splitPesan[1].trim()) {
        const meta = parseWaTargetMeta(splitPesan[2]);
        return {
          kind: 'action',
          normalized,
          action: { type: 'wa_message_action', op: 'react', emoji: splitPesan[1].trim(), ...meta, label: `React ${splitPesan[1].trim().slice(0, 12)}` }
        };
      }
      return {
        kind: 'action',
        normalized,
        action: { type: 'wa_message_action', op: 'react', emoji: body, target: '', fromBottomIndex: 1, label: `React ${body.slice(0, 12)}` }
      };
    }

    // Reply privately / Message sender
    const waReplyPriv = normalized.match(/^(?:reply|balas)\s+(?:secara\s+)?pribadi(?:\s+(?:pesan|chat)\s+(.+))?$/i);
    if (waReplyPriv) {
      const meta = parseWaTargetMeta(waReplyPriv[1] || '');
      return { kind: 'action', normalized, action: { type: 'wa_message_action', op: 'reply_privately', ...meta, label: 'Reply Privately' } };
    }

    // Reply / Balas pesan (opsional dengan "bilang <teks>" dan "dan kirim")
    const waReplyWithText = normalized.match(/^(?:reply|balas)(?:\s+(?:pesan|chat)\s+(.+?))?\s+(?:bilang|tulis|ketik|jawab|:)\s+(.+)$/i);
    if (waReplyWithText && waReplyWithText[2].trim()) {
      const meta = parseWaTargetMeta(waReplyWithText[1] || '');
      let replyTxt = waReplyWithText[2].trim();
      const sendEnd = replyTxt.match(/^(.+?)[,\s]+(?:dan\s+|lalu\s+)?(?:kirim(?:kan)?|send|enter)$/i);
      const shouldSend = Boolean(sendEnd);
      if (sendEnd) replyTxt = sendEnd[1].trim();
      return { kind: 'action', normalized, action: { type: 'wa_message_action', op: 'reply', ...meta, text: replyTxt, send: shouldSend, label: 'Reply Pesan' } };
    }
    const waReplyOnly = normalized.match(/^(?:reply|balas)(?:\s+(?:pesan|chat)(?:\s+(.+))?|\s+(terakhir|paling\s+bawah|ini|itu|barusan|kedua\s+dari\s+bawah|ketiga\s+dari\s+bawah))$/i);
    if (waReplyOnly) {
      const meta = parseWaTargetMeta(waReplyOnly[1] || waReplyOnly[2] || '');
      return { kind: 'action', normalized, action: { type: 'wa_message_action', op: 'reply', ...meta, label: 'Reply Pesan' } };
    }

    // Edit pesan (opsional "jadi <teks baru>")
    const waEditWithText = normalized.match(/^(?:edit|ubah)\s+(?:pesan|chat)(?:\s+(.+?))?\s+(?:jadi|menjadi|ke|:)\s+(.+)$/i);
    if (waEditWithText && waEditWithText[2].trim()) {
      const meta = parseWaTargetMeta(waEditWithText[1] || '');
      let newTxt = waEditWithText[2].trim();
      const sendEnd = newTxt.match(/^(.+?)[,\s]+(?:dan\s+|lalu\s+)?(?:kirim(?:kan)?|send|enter|simpan)$/i);
      const shouldSend = Boolean(sendEnd);
      if (sendEnd) newTxt = sendEnd[1].trim();
      return { kind: 'action', normalized, action: { type: 'wa_message_action', op: 'edit', ...meta, text: newTxt, send: shouldSend, label: 'Edit Pesan' } };
    }
    const waEditOnly = normalized.match(/^(?:edit|ubah)\s+(?:pesan|chat)(?:\s+(.+))?$/i);
    if (waEditOnly) {
      const meta = parseWaTargetMeta(waEditOnly[1] || '');
      return { kind: 'action', normalized, action: { type: 'wa_message_action', op: 'edit', ...meta, label: 'Edit Pesan' } };
    }

    // Forward / Copy / Pin / Unpin / Star / Unstar / Select / Info / Ask Meta AI / Report
    const waSimpleOp = normalized.match(/^(forward|teruskan|copy|salin|pin|unpin|sematkan|lepas\s+sematan|star|unstar|bintangi|hapus\s+bintang|select|pilih|report|laporkan|info|ask\s+meta\s+ai|tanya\s+meta\s+ai)\s+(?:pesan|chat)(?:\s+(.+))?$/i);
    if (waSimpleOp) {
      const v = waSimpleOp[1].toLowerCase().replace(/\s+/g, ' ');
      let op = 'copy';
      if (/^(?:forward|teruskan)$/.test(v)) op = 'forward';
      else if (/^(?:copy|salin)$/.test(v)) op = 'copy';
      else if (/^(?:pin|unpin|sematkan|lepas sematan)$/.test(v)) op = 'pin';
      else if (/^(?:star|unstar|bintangi|hapus bintang)$/.test(v)) op = 'star';
      else if (/^(?:select|pilih)$/.test(v)) op = 'select';
      else if (/^(?:report|laporkan)$/.test(v)) op = 'report';
      else if (v === 'info') op = 'info';
      else if (/meta\s+ai/.test(v)) op = 'ask_meta_ai';
      const meta = parseWaTargetMeta(waSimpleOp[2] || '');
      return { kind: 'action', normalized, action: { type: 'wa_message_action', op, ...meta, label: `${op} pesan` } };
    }

    // Delete / Hapus pesan (WAJIB konfirmasi SafetyGate! Dibedakan dari "hapus semua"/"kosongkan pesan"!)
    const waDeleteMsg = normalized.match(/^(?:hapus|delete)\s+(?:pesan|chat)(?:\s+(.+?))?(?:\s+untuk\s+(saya|semua(?:\s+orang)?))?$/i);
    if (waDeleteMsg && !/^(?:semua(?:nya)?|all)$/i.test(String(waDeleteMsg[1] || '').trim())) {
      const meta = parseWaTargetMeta(waDeleteMsg[1] || '');
      const scopeRaw = String(waDeleteMsg[2] || '').toLowerCase();
      const deleteScope = /semua/.test(scopeRaw) ? 'everyone' : (scopeRaw === 'saya' ? 'me' : '');
      return { kind: 'action', normalized, action: { type: 'wa_message_action', op: 'delete', ...meta, deleteScope, label: 'Hapus Pesan' } };
    }

    // 8b. Kembali / Keluar dari video, status, & Toggle Media (HARUS di atas window_control agar tidak menutup aplikasi!)
    if (/^(?:tutup\s+status(?:nya)?|keluar(?:\s+dari)?\s+status(?:nya)?|close\s+status|tutup\s+story(?:nya)?|close\s+story|keluar\s+story)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_status_close', label: 'Tutup Status' } };
    }
    if (/^(?:keluar\s+chat|tutup\s+chat)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'escape', label: 'Tutup Chat' } };
    }
    if (/^(?:geser\s+status(?:nya)?|status\s+(?:berikutnya|selanjutnya)|next\s+status|lanjut\s+status|pindah\s+status|story\s+berikutnya|next\s+story)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_status_step', direction: 'next', label: 'Status Berikutnya' } };
    }
    if (/^(?:status\s+sebelumnya|prev(?:ious)?\s+status|mundur\s+status|kembali\s+status|story\s+sebelumnya|prev\s+story)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_status_step', direction: 'prev', label: 'Status Sebelumnya' } };
    }
    if (/^(?:jeda\s+status(?:nya)?|pause\s+status|tahan\s+status(?:nya)?|stop\s+status(?:nya)?|berhentikan\s+status(?:nya)?|lanjut(?:kan)?\s+status(?:nya)?|play\s+status)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_status_pause', label: 'Jeda / Putar Status' } };
    }
    const waStatusPerson = normalized.match(/^(?:buka|open|pencet|tekan|klik|click|lihat|tonton|watch|cek)\s+(?:status|story)(?:\s+(?:nya|si|dari|milik))?\s+(.+)$/i);
    if (waStatusPerson && waStatusPerson[1].trim() && !/^(?:wa|whatsapp|berikutnya|selanjutnya|sebelumnya)$/i.test(waStatusPerson[1].trim())) {
      return {
        kind: 'action',
        normalized,
        action: { type: 'wa_nav', section: 'status', target: waStatusPerson[1].trim(), label: `Status ${waStatusPerson[1].trim().slice(0, 18)}` }
      };
    }
    if (/^(?:(?:buka|open|pencet|klik|click|lihat|show|masuk(?:\s+ke)?|ke|go\s+to|switch\s+to|tab|pindah\s+ke)\s+)?(?:status(?:\s+(?:wa|whatsapp))?|pembaruan(?:\s+(?:wa|whatsapp))?|updates?(?:\s+wa)?|story\s+wa)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_nav', section: 'status', label: 'Status WA' } };
    }
    if (/^(?:(?:buka|open|pencet|klik|click|lihat|show|masuk(?:\s+ke)?|go\s+to|switch\s+to|tab|pindah\s+ke)\s+)(?:saluran|channels?)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_nav', section: 'channels', label: 'Saluran WA' } };
    }
    if (/^(?:(?:buka|open|pencet|klik|click|lihat|show|masuk(?:\s+ke)?|go\s+to|switch\s+to|tab|pindah\s+ke)\s+)(?:komunitas|communities)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_nav', section: 'communities', label: 'Komunitas WA' } };
    }
    if (/^(?:(?:buka|open|pencet|klik|click|lihat|show|masuk(?:\s+ke)?|go\s+to|switch\s+to|tab|pindah\s+ke)\s+)(?:panggilan|calls?|telepon|telpon)(?:\s+(?:wa|whatsapp))?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_nav', section: 'calls', label: 'Panggilan WA' } };
    }
    if (/^(?:(?:buka|open|pencet|klik|click|lihat|show|masuk(?:\s+ke)?|go\s+to|switch\s+to|tab|pindah\s+ke)\s+)(?:arsip|archived|diarsipkan)(?:\s+(?:wa|whatsapp|chat))?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_nav', section: 'archived', label: 'Arsip WA' } };
    }
    if (/^(?:(?:buka|open|pencet|klik|click|lihat|show|masuk(?:\s+ke)?|go\s+to|switch\s+to|tab|pindah\s+ke)\s+)(?:obrolan|chat(?:\s+(?:wa|whatsapp))?|daftar\s+chat)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_nav', section: 'chats', label: 'Chat WA' } };
    }
    if (/^(?:pindah\s+)?chat\s+(?:berikutnya|selanjutnya|bawah)|^next\s+chat$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+shift+]', label: 'Chat Berikutnya' } };
    }
    if (/^(?:pindah\s+)?chat\s+(?:sebelumnya|atas)|^prev(?:ious)?\s+chat$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+shift+[', label: 'Chat Sebelumnya' } };
    }

    // Antigravity Mastery (0ms): navigasi sidebar, proyek, percakapan, model, voice, cancel, & aksi pesan
    const isAgCtx = context.profileId === 'antigravity';
    const hasAgSuffix = /\s+(?:di\s+)?antigravity$/i.test(lower);
    const agClean = normalized.replace(/\s+(?:di\s+)?antigravity$/i, '').trim();
    const agCleanLower = agClean.toLowerCase();

    if (/^(?:(?:buka|mulai|buat|new|start)\s+)?(?:percakapan\s+baru|obrolan\s+baru|new\s+conversation|new\s+chat)$/i.test(agCleanLower)
      || ((isAgCtx || hasAgSuffix) && /^(?:(?:buka|mulai|buat)\s+)?chat\s+baru$/i.test(agCleanLower))) {
      return { kind: 'action', normalized, action: { type: 'ag_nav', target: 'new_conversation', label: 'Percakapan Baru' } };
    }
    const agNewInProj = agClean.match(/^(?:(?:buka|mulai|buat)\s+)?(?:chat|percakapan|obrolan)\s+baru\s+(?:di|dalam|untuk)\s+(?:proyek|project)\s+["'“”]?(.+?)["'“”]?$/i);
    if (agNewInProj && agNewInProj[1].trim()) {
      return { kind: 'action', normalized, action: { type: 'ag_new_conversation_in_project', target: agNewInProj[1].trim(), label: `Chat Baru ${agNewInProj[1].trim().slice(0, 14)}` } };
    }
    const agProjMatch = agClean.match(/^(?:buka|open|klik|click|pencet|tekan|pilih|lihat)\s+(?:proyek|project)\s+["'“”]?(.+?)["'“”]?$/i);
    if (agProjMatch && agProjMatch[1].trim() && !/^(?:baru|new)$/i.test(agProjMatch[1].trim())) {
      return { kind: 'action', normalized, action: { type: 'ag_open_project', target: agProjMatch[1].trim(), label: `Proyek ${agProjMatch[1].trim().slice(0, 16)}` } };
    }
    const agConvMatch = agClean.match(/^(?:buka|open|klik|click|pencet|tekan|pilih|lihat)\s+(?:percakapan|conversation|obrolan)\s+["'“”]?(.+?)["'“”]?$/i);
    if (agConvMatch && agConvMatch[1].trim() && !/^(?:baru|new)$/i.test(agConvMatch[1].trim())) {
      return { kind: 'action', normalized, action: { type: 'ag_open_conversation', target: agConvMatch[1].trim(), label: `Chat ${agConvMatch[1].trim().slice(0, 16)}` } };
    }
    if (isAgCtx) {
      const agChatInCtx = agClean.match(/^(?:buka|open|klik|click|pencet|tekan|pilih|lihat)\s+chat\s+["'“”]?(.+?)["'“”]?$/i);
      if (agChatInCtx && agChatInCtx[1].trim() && !/^(?:baru|new|wa|whatsapp|berikutnya|selanjutnya|sebelumnya)$/i.test(agChatInCtx[1].trim())) {
        return { kind: 'action', normalized, action: { type: 'ag_open_conversation', target: agChatInCtx[1].trim(), label: `Chat ${agChatInCtx[1].trim().slice(0, 16)}` } };
      }
      if (/^(?:(?:buka|open|pencet|klik|click)\s+)?(?:pengaturan|settings?|setelan)$/i.test(agCleanLower)) {
        return { kind: 'action', normalized, action: { type: 'ag_nav', target: 'settings', label: 'Settings' } };
      }
    }
    if (/^(?:(?:buka|open|pencet|klik|click|lihat)\s+)?(?:automations?|otomasi)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_nav', target: 'automations', label: 'Automations' } };
    }
    if (/^(?:(?:buka|open|pencet|klik|click|lihat)\s+)?plugins?$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_nav', target: 'plugins', label: 'Plugins' } };
    }
    if (/^(?:(?:buka|buat|create)\s+)?(?:proyek\s+baru|new\s+project)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_nav', target: 'new_project', label: 'Proyek Baru' } };
    }
    if (/^(?:atur|customize|customise)\s+sidebar$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_nav', target: 'customize_sidebar', label: 'Atur Sidebar' } };
    }
    if (/^(?:(?:buka|tutup|toggle|lihat|klik|pencet)\s+)?(?:panel\s+)?overview(?:\s+panel)?$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_nav', target: 'overview', label: 'Overview Panel' } };
    }
    if (/^(?:(?:buka|klik|pencet|open|lihat)\s+)?review$/i.test(agCleanLower) && (isAgCtx || hasAgSuffix || /^(?:buka|klik|pencet|open)\s+review$/i.test(agCleanLower))) {
      return { kind: 'action', normalized, action: { type: 'ag_nav', target: 'review', label: 'Review' } };
    }
    // Ganti / pilih model spesifik + upaya (low/medium/high/xhigh) dengan toleransi typo Whisper untuk semua model
    const agModelNorm = agCleanLower
      .replace(/^(?:kmt|kanti|gati|gnati|gantiin)\b/i, 'ganti')
      .replace(/\b(?:cloud|klod|kloud|clot|claud|clode|clau|clowd|klawd|klaud)\b/gi, 'claude')
      .replace(/\b(?:oppus|opes|obus|opuz|opas|ohpus)\b/gi, 'opus')
      .replace(/\b(?:sonet|sonnit|sanet|zonnet|somet)\b/gi, 'sonnet')
      .replace(/\b(?:jemini|geminy|geminai|jimin|gimin|jeminai|gemeni)\b/gi, 'gemini')
      .replace(/\b(?:hellium|helum|heliom|helyum|hellyum)\b/gi, 'helium')
      .replace(/\b(?:karbon|carbun|karbun|carben|carboon)\b/gi, 'carbon')
      .replace(/\b(?:neom|nion|neyon)\b/gi, 'neon')
      .replace(/\b(?:hidrogen|hydorgen|hydrojen|hidrojen)\b/gi, 'hydrogen')
      .replace(/\b(?:orkestrator|orkestra|orchestra|orkester|orchestrater)\b/gi, 'orchestrator')
      .replace(/\b(?:dipsek|dipsik|deep\s+seek)\b/gi, 'deepseek')
      .replace(/\b(?:kuen|kwen|quen|kwin)\b/gi, 'qwen');

    const agSelectModelExplicit = agModelNorm.match(/^(?:ganti|ubah|pindah|pilih|pakai|pake|gunakan|switch|change|set|select|use)\s+(?:model(?:\s+ai)?)(?:\s+(?:ke|to|menjadi|jadi))?\s+(.+)$/i);
    const agSelectModelNamed = agModelNorm.match(/^(?:(?:ganti|ubah|pindah|pilih|pakai|pake|gunakan|switch|change|set|select|use)\s+(?:ke\s+|to\s+)?)?((?:claude|gemini|orchestrator|gpt|deepseek|qwen|opus|sonnet|haiku|helium|carbon|neon|hydrogen)\b.*)$/i);
    const agSelectModelRaw = agSelectModelExplicit ? agSelectModelExplicit[1] : ((isAgCtx || hasAgSuffix || /^(?:ganti|ubah|pindah|pilih|pakai|pake|gunakan|switch|change|set|select|use)\s+/i.test(agModelNorm)) && agSelectModelNamed ? agSelectModelNamed[1] : null);
    if (agSelectModelRaw && !/^(?:lagi|dong|aja|saja|ya)$/i.test(agSelectModelRaw.trim())) {
      const { parseModelRequest } = require('./antigravityActions');
      const parsedModel = parseModelRequest(agSelectModelRaw);
      if (parsedModel.model || parsedModel.effort) {
        const lbl = [parsedModel.model, parsedModel.effort].filter(Boolean).join(' ');
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'ag_select_model',
            model: parsedModel.model,
            effort: parsedModel.effort,
            label: `Model ${lbl.slice(0, 18)}`
          }
        };
      }
    }
    if (/^(?:(?:buka|klik|pencet|pilih|ganti|ubah|select|change)\s+)?(?:model(?:\s+ai)?|pilih\s+model|ganti\s+model)$/i.test(agModelNorm)) {
      return { kind: 'action', normalized, action: { type: 'ag_composer_action', op: 'select_model', label: 'Pilih Model' } };
    }
    if (/^(?:tambah(?:kan)?|add|klik|pencet)\s+(?:konteks|context)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_composer_action', op: 'add_context', label: 'Add Context' } };
    }
    if (/^(?:(?:atur|buka|ubah|klik|pencet)\s+)?(?:izin\s+agent|permissions?(?:\s+preset)?|preset\s+izin)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_composer_action', op: 'permissions', label: 'Izin Agent' } };
    }
    if (/^(?:(?:mulai|buka|start|klik|pencet)\s+)?(?:voice\s+mode|mode\s+suara)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_composer_action', op: 'voice_mode', label: 'Start Voice mode' } };
    }
    if (/^(?:(?:mulai|rekam|record|klik)\s+)?(?:voice\s+memo|rekam\s+suara|memo\s+suara)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_composer_action', op: 'voice_memo', label: 'Record voice memo' } };
    }
    if (/^(?:batalkan|cancel|stop|hentikan)\s+(?:agent|proses|generasi|jawaban)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_composer_action', op: 'cancel', label: 'Cancel Agent' } };
    }
    if (/^(?:fokus(?:\s+ke)?|klik|pencet)\s+(?:kolom\s+(?:pesan|chat|input)|message\s+input|input(?:\s+pesan)?)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_focus_input', label: 'Message input' } };
    }
    if (/^(?:salin|copy)\s+(?:jawaban|respons(?:e)?)(?:\s+terakhir)?$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_message_action', op: 'copy', label: 'Salin Jawaban' } };
    }
    if (/^(?:fork|cabangkan)\s+(?:chat|percakapan|conversation|obrolan)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_message_action', op: 'fork', label: 'Fork Conversation' } };
    }
    if (/^(?:good\s+response|jawaban\s+bagus|like\s+jawaban|respons\s+bagus)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_message_action', op: 'good', label: 'Good response' } };
    }
    if (/^(?:bad\s+response|jawaban\s+buruk|dislike\s+jawaban|respons\s+buruk)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_message_action', op: 'bad', label: 'Bad response' } };
    }
    if (/^(?:undo\s+to\s+this\s+point|undo\s+(?:ke|sampai)\s+(?:titik\s+)?(?:ini|sini)|kembali\s+ke\s+titik\s+ini)$/i.test(agCleanLower)) {
      return { kind: 'action', normalized, action: { type: 'ag_message_action', op: 'undo', label: 'Undo to this point' } };
    }

    // Canva: Daftar Tab, Pindah Tab berdasarkan Nama Desain / Urutan, Tab Baru, & Mode (Editing/Commenting/Viewing)
    if (/^(?:(?:ada|lihat|sebutkan|tampilkan|daftar|cek|apa(?:\s+saja)?(?:\s+nama)?)\s+(?:semua\s+)?tabs?(?:\s+yang\s+terbuka)?(?:\s+apa\s+saja)?(?:\s+di\s+(?:atas|canva)|\s+canva)?|tabs?\s+(?:apa\s+saja|yang\s+terbuka)(?:\s+di\s+(?:atas|canva))?|list\s+(?:canva\s+)?tabs?)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_list_tabs', label: 'Daftar Tab Canva' } };
    }
    if (/^(?:tab\s+baru(?:\s+(?:di\s+)?canva)?|buka\s+tab\s+baru(?:\s+(?:di\s+)?canva)?|new\s+canva\s+tab)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_new_tab', label: 'Tab Baru Canva' } };
    }
    const canvaModeMatch = lower.match(/^(?:(?:ubah|ganti|pindah|set)\s+(?:ke\s+)?)?mode\s+(editing|edit|commenting|comment|komentar|viewing|view|lihat)(?:\s+(?:di\s+)?canva)?$/i);
    if (canvaModeMatch) {
      const mRaw = canvaModeMatch[1].toLowerCase();
      const mode = /comment|komentar/.test(mRaw) ? 'commenting' : (/view|lihat/.test(mRaw) ? 'viewing' : 'editing');
      return { kind: 'action', normalized, action: { type: 'canva_mode', mode, label: `Mode ${mode}` } };
    }
    const canvaTabMatch = normalized.match(/^(?:buka|open|pindah(?:\s+ke)?|ganti(?:\s+ke)?|switch(?:\s+to)?|ke|tampilkan|lihat)\s+tab\s+["'“”]?(.+?)["'“”]?$/i);
    if (
      canvaTabMatch &&
      canvaTabMatch[1].trim() &&
      !/^(?:baru|new|berikutnya|selanjutnya|sebelumnya|next|prev|previous|ditutup|closed)$/i.test(canvaTabMatch[1].trim()) &&
      (context.profileId === 'canva' || /\bcanva$/i.test(canvaTabMatch[1].trim()) || !/^(?:beranda|home|videos?|shorts|live|playlists?|postingan|posts?|komunitas|community|podcasts?|rilis|releases)(?:\s+channel)?$/i.test(canvaTabMatch[1].trim()))
    ) {
      const tabQuery = canvaTabMatch[1]
        .replace(/\s+(?:di\s+)?canva$/i, '')
        .trim();
      if (tabQuery) {
        return { kind: 'action', normalized, action: { type: 'canva_switch_tab', target: tabQuery, label: `Tab "${tabQuery.slice(0, 18)}"` } };
      }
    }

    // Canva: Cari & Pilih Elemen (WAJIB di atas wa_search agar "cari elemen/foto ..." tidak pernah memicu Ctrl+F!)
    const canvaPickMatch = lower.match(/^(?:pilih|klik|click|pencet|tekan|masukkan|sisipkan|ambil|insert|add|pick)\s+(?:elemen|element|gambar|foto|photo|grafik|grafis|stiker|sticker|yang)\s+(?:ke[- ]?|nomor\s+|no\.?\s*)?(pertama|kedua|ketiga|keempat|kelima|keenam|first|second|third|fourth|fifth|1|2|3|4|5|6|7|8|9)$/i);
    if (canvaPickMatch) {
      const ordMap = { pertama: 1, first: 1, '1': 1, kedua: 2, second: 2, '2': 2, ketiga: 3, third: 3, '3': 3, keempat: 4, fourth: 4, '4': 4, kelima: 5, fifth: 5, '5': 5, keenam: 6, '6': 6, '7': 7, '8': 8, '9': 9 };
      const idx = ordMap[canvaPickMatch[1].toLowerCase()] || 1;
      return { kind: 'action', normalized, action: { type: 'canva_pick_element', index: idx, label: `Elemen #${idx}` } };
    }
    const canvaElPrefixMatch = normalized.match(/^buka\s+(?:menu\s+|panel\s+)?(?:elements?|elemen)(?:\s+(?:dan|lalu|terus))?\s+(?:cari|search|temukan|find)\s+(?:(elements?|elemen|fotos?|photos?|grafik|grafis|graphics?|stikers?|stickers?|bentuk|shapes?|bingkai|frames?|videos?|audio)\s+)?["'“”]?(.+?)["'“”]?$/i);
    const canvaElDirectMatch = normalized.match(/^(?:cari|search|temukan|find)\s+(elements?|elemen|fotos?|photos?|grafik|grafis|graphics?|stikers?|stickers?|bentuk|shapes?|bingkai|frames?|videos?|audio)\s+["'“”]?(.+?)["'“”]?$/i);
    const canvaElRaw = canvaElPrefixMatch || canvaElDirectMatch;
    if (canvaElRaw && canvaElRaw[2].trim()) {
      const rawCat = String(canvaElRaw[1] || '').toLowerCase();
      const rawBody = canvaElRaw[2].trim();
      const hasCanvaSuffix = /\s+di\s+(?:canva|elements?|elemen)$/i.test(rawBody);
      // Jaga agar "cari video belajar python" tetap ke youtube_search_inline kecuali user eksplisit menyebut elemen/Canva!
      const isAmbiguousMedia = /^(?:videos?|audio)$/.test(rawCat) && !canvaElPrefixMatch && !hasCanvaSuffix;
      if (!isAmbiguousMedia) {
        const catMap = { foto: 'photos', fotos: 'photos', photo: 'photos', photos: 'photos', grafik: 'graphics', grafis: 'graphics', graphic: 'graphics', graphics: 'graphics', stiker: 'stickers', stikers: 'stickers', sticker: 'stickers', stickers: 'stickers', bentuk: 'shapes', shape: 'shapes', shapes: 'shapes', bingkai: 'frames', frame: 'frames', frames: 'frames', video: 'videos', videos: 'videos', audio: 'audio' };
        const category = catMap[rawCat] || null;
        const query = rawBody
          .replace(/\s+di\s+(?:canva|elements?|elemen)$/i, '')
          .replace(/\s+(?:dan|lalu|terus)\s+(?:enter|kirim|cari|search)$/i, '')
          .trim();
        if (query) {
          return {
            kind: 'action',
            normalized,
            action: { type: 'canva_search_elements', query, category, label: `Cari "${query.slice(0, 18)}"` }
          };
        }
      }
    }

    // Search WA EKSPLISIT (HANYA boleh menyentuh kotak Search / Ctrl+F bila user eksplisit minta search/cari DI WA!)
    const isYtActive = context.profileId === 'youtube' || context.profileId === 'youtube_shorts';
    const explicitSearch = normalized.match(/^(?:(?:ketik|tulis|type)\s+di\s+(?:kolom\s+|kotak\s+|bilah\s+)?(?:search|pencarian|cari)|(?:search|cari)(?:\s+di\s+(?:kolom\s+|kotak\s+|bilah\s+)?(?:search|pencarian|wa|whatsapp))?|cari\s+(?:chat|kontak|nomor|orang|grup))\s+["'“”]?(.+?)["'“”]?$/i);
    if (
      explicitSearch &&
      explicitSearch[1].trim() &&
      !(isYtActive && !/\b(?:wa|whatsapp|kontak|chat|grup)\b/i.test(normalized)) &&
      !/^(?:video|lagu|musik|music|song|podcast|film|movie|anime|tutorial|terbaru|terbarunya|di\s+youtube|youtube|channel|chanel|canel|youtuber|di\s+halaman|elements?|elemen|fotos?|photos?|grafik|grafis|stikers?|stickers?|bentuk|shapes?|bingkai|frames?)\b/i.test(explicitSearch[1].trim())
    ) {
      const rawQuery = explicitSearch[1].trim();
      const sendMatch = rawQuery.match(/^(.+?)\s*,?\s+(?:dan\s+|lalu\s+|terus\s+)?(?:kirim(?:kan)?|enter|submit|search|cari)$/i);
      const queryText = (sendMatch ? sendMatch[1] : rawQuery).trim();
      const mapped = resolveWaContact(queryText, { skipSavedDirectory: true });
      const query = mapped.searchQuery || queryText;
      if (query) {
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'wa_search',
            query,
            send: Boolean(sendMatch),
            label: `Search "${(mapped.label || query).slice(0, 18)}"`
          }
        };
      }
    }

    // "buka wa <nama>" / "klik wa <nama>" / "buka whatsapp <nama>" -> fokus/buka WA dulu lalu cari kontak cepat di Chats!
    const waAppAndContact = normalized.match(/^(?:buka|open|klik|click|pencet|tekan|pilih|lihat|cek|masuk(?:\s+ke)?|ke|tampilkan)\s+(?:whatsapp|wa)\s+(.+)$/i);
    if (waAppAndContact && waAppAndContact[1].trim()) {
      const rawName = waAppAndContact[1].trim();
      if (!/^(?:web|desktop|app|aplikasi|bisnis|business)$/i.test(rawName)) {
        const mapped = resolveWaContact(rawName);
        if (mapped.contact) {
          return {
            kind: 'action',
            normalized,
            action: {
              type: 'wa_open_chat',
              contact: mapped.contact,
              altTargets: mapped.alts,
              ensureApp: 'whatsapp',
              label: `WA ${(mapped.label || mapped.contact).slice(0, 18)}`
            }
          };
        }
      }
    }

    // Buka chat / kontak langsung (TANPA Ctrl+F — klik langsung di daftar kontak kiri!)
    const waOpenChat = normalized.match(/^(?:buka\s+chat|chat\s+dengan)\s+(.+)$/i);
    if (waOpenChat && waOpenChat[1].trim()) {
      const mapped = resolveWaContact(waOpenChat[1].trim());
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'wa_open_chat',
          contact: mapped.contact,
          altTargets: mapped.alts,
          label: `Chat ${(mapped.label || mapped.contact).slice(0, 18)}`
        }
      };
    }
    const waSendMsg = normalized.match(/^(?:kirim\s+pesan\s+ke|chat\s+ke)\s+(.+?)\s+(?:bilang|tulis|ketik|isi|pesan|kata|:)\s+(.+)$/i);
    if (waSendMsg && waSendMsg[1].trim() && waSendMsg[2].trim()) {
      const mapped = resolveWaContact(waSendMsg[1].trim());
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'wa_send_message',
          contact: mapped.contact,
          altTargets: mapped.alts,
          text: waSendMsg[2].trim(),
          label: `Kirim ke ${(mapped.label || mapped.contact).slice(0, 16)}`
        }
      };
    }

    // 8b2. File Explorer: Buka Folder, Pilih File/Gambar (single-click!), Share, & Kirim ke WA / Telegram (nama/alias/nomor!)
    const fileOpenFolder = normalized.match(/^(?:buka|open|masuk(?:\s+ke)?|lihat)\s+folder\s+["'“”]?(.+?)["'“”]?$/i);
    if (fileOpenFolder && fileOpenFolder[1].trim()) {
      const folder = fileOpenFolder[1].trim();
      return { kind: 'action', normalized, action: { type: 'file_open_folder', folder, label: `Folder "${folder.slice(0, 16)}"` } };
    }

    const fileShareBtn = normalized.match(/^(?:(?:tekan|klik|click|pencet|buka|open)\s+)?(?:(?:tombol|menu)\s+)?(share|bagikan)(?:\s+(?:file|gambar|foto|dokumen|folder|ini|itu))?(?:\s+ke\s+(whatsapp|wa|telegram|tg))?$/i);
    if (fileShareBtn && !/^(?:screen|layar)$/i.test(fileShareBtn[1])) {
      const appRaw = (fileShareBtn[2] || '').toLowerCase();
      if (appRaw) {
        const targetApp = /telegram|tg/.test(appRaw) ? 'telegram' : 'whatsapp';
        return { kind: 'action', normalized, action: { type: 'file_send_to_app', targetApp, label: `Kirim ke ${targetApp === 'telegram' ? 'Telegram' : 'WA'}` } };
      }
      return { kind: 'action', normalized, action: { type: 'file_share', label: 'Tombol Share' } };
    }

    const cleanRecipientText = (raw) => String(raw || '')
      .replace(/^(?:nomor\s+(?:dengan\s+nama|yang\s+bernama|bernama|atas\s+nama)|orang\s+(?:dengan\s+nama|yang\s+bernama|bernama)|kontak\s+(?:bernama)?|nomor(?:\s+telepon|\s+hp|\s+wa)?|nama|orang|si|ke)\s+/i, '')
      .replace(/\s+(?:dong|ya|lah|sekarang|itu|ini)$/i, '')
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .trim();

    const fileSendWithFileAndApp = normalized.match(/^(?:kirim(?:kan)?|send|share|bagikan)\s+(?:(gambar|foto|photo|image|file|berkas|dokumen|doc|folder)\s+)?["'“”]?(.+?)["'“”]?\s+ke\s+(whatsapp|wa|telegram|tg)(?:\s+(.+))?$/i);
    if (fileSendWithFileAndApp && !/\s+(?:bilang|tulis|ketik|isi|pesan|kata)\s+/i.test(normalized)) {
      const rawKind = (fileSendWithFileAndApp[1] || '').toLowerCase();
      const rawFile = fileSendWithFileAndApp[2].trim();
      const isGenericThis = /^(?:ini|itu|file|gambar|foto|dokumen|folder|file\s+ini|gambar\s+ini|foto\s+ini|dokumen\s+ini|folder\s+ini|yang\s+dipilih|lampiran)$/i.test(rawFile);
      const targetApp = /telegram|tg/i.test(fileSendWithFileAndApp[3]) ? 'telegram' : 'whatsapp';
      const recipient = cleanRecipientText(fileSendWithFileAndApp[4] || '');
      if (!(rawFile.toLowerCase() === 'pesan' && !rawKind)) {
        const kind = /gambar|foto|photo|image/.test(rawKind) ? 'image' : (/dokumen|doc/.test(rawKind) ? 'doc' : (/folder/.test(rawKind) ? 'dir' : 'any'));
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'file_send_to_app',
            fileQuery: isGenericThis ? '' : rawFile,
            kind,
            targetApp,
            recipient,
            label: `Kirim ke ${targetApp === 'telegram' ? 'Telegram' : 'WA'}`
          }
        };
      }
    }

    const fileSendToAppOnly = normalized.match(/^(?:kirim(?:kan)?|send|share|bagikan)\s+(?:(?:gambar|foto|file|dokumen|folder)\s+)?(?:ini\s+)?ke\s+(whatsapp|wa|telegram|tg)(?:\s+(.+))?$/i);
    if (fileSendToAppOnly) {
      const targetApp = /telegram|tg/i.test(fileSendToAppOnly[1]) ? 'telegram' : 'whatsapp';
      const recipient = cleanRecipientText(fileSendToAppOnly[2] || '');
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'file_send_to_app',
          targetApp,
          recipient,
          label: `Kirim ke ${targetApp === 'telegram' ? 'Telegram' : 'WA'}`
        }
      };
    }

    const fileSendToRecipient = normalized.match(/^(?:kirim(?:kan)?|send)\s+(?:(?:ini|itu|file\s+ini|gambar\s+ini|foto\s+ini)\s+)?ke\s+(?:(nomor\s+(?:dengan\s+nama|yang\s+bernama|bernama|atas\s+nama)|orang\s+(?:dengan\s+nama|yang\s+bernama|bernama)|kontak|nomor(?:\s+telepon|\s+hp|\s+wa)?|nama|orang)\s+)?["'“”]?(.+?)["'“”]?$/i);
    if (
      fileSendToRecipient &&
      fileSendToRecipient[2].trim() &&
      !/^(?:enter|pesan|sini|situ|atas|bawah|kiri|kanan)$/i.test(fileSendToRecipient[2].trim()) &&
      !/\s+(?:bilang|tulis|ketik|isi|pesan|kata)\s+/i.test(normalized)
    ) {
      const recipient = cleanRecipientText(`${fileSendToRecipient[1] || ''} ${fileSendToRecipient[2]}`);
      if (recipient) {
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'file_send_to_app',
            targetApp: null,
            recipient,
            label: `Kirim ke ${recipient.slice(0, 16)}`
          }
        };
      }
    }

    const fileSelectMatch = normalized.match(/^(?:pilih|tandai|select)\s+(gambar|foto|photo|image|file|berkas|dokumen|doc|folder)\s+["'“”]?(.+?)["'“”]?$/i);
    if (fileSelectMatch && fileSelectMatch[2].trim()) {
      const rawKind = fileSelectMatch[1].toLowerCase();
      const target = fileSelectMatch[2].trim();
      const kind = /gambar|foto|photo|image/.test(rawKind) ? 'image' : (/dokumen|doc/.test(rawKind) ? 'doc' : (/folder/.test(rawKind) ? 'dir' : 'file'));
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'file_select',
          target,
          kind,
          label: `Pilih "${target.slice(0, 16)}"`
        }
      };
    }

    if (/^(?:keluar(?:\s+dari)?\s+video(?:nya)?|close\s+video|tutup\s+video(?:nya)?|keluar\s+dari\s+sini|balik(?:\s+ke)?\s+(?:beranda|home|awal|depan)|kembali\s+ke\s+(?:beranda|home|awal|depan))$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'go_back', label: 'Kembali ke Beranda' } };
    }
    if (/^(?:(?:eh|nah|oke?)\s+)?(?:play|pause|jeda|stop|berhenti|hentikan|tahan)(?:\s+(?:dulu|sebentar|bentar|sementara|it|now|video(?:nya)?|lagu(?:nya)?|musik(?:nya)?))*$/i.test(lower) || /^(?:lanjutkan\s+video(?:nya)?|putar\s+video(?:nya)?|mulai\s+video(?:nya)?|matikan\s+sementara|toggle\s+play|pos)$/i.test(lower)) {
      const intentHint = /^(?:(?:eh|nah|oke?)\s+)?(?:play|lanjutkan|putar|mulai)\b/i.test(lower)
        ? 'play'
        : (/^(?:(?:eh|nah|oke?)\s+)?(?:pause|jeda|stop|berhenti|hentikan|tahan|matikan|pos)\b/i.test(lower) ? 'pause' : 'toggle');
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'media_toggle',
          intentHint,
          label: intentHint === 'play' ? 'Play' : (intentHint === 'pause' ? 'Pause' : 'Play / Pause')
        }
      };
    }

    // 8c. Kontrol & Matriks Lengkap Canva (0ms, tanpa hardcode piksel!)
    const canvaAdjustMap = {
      temperature: 'temperature', suhu: 'temperature', hangat: 'temperature',
      tint: 'tint', rona: 'tint',
      brightness: 'brightness', kecerahan: 'brightness', terang: 'brightness',
      contrast: 'contrast', kontras: 'contrast',
      highlights: 'highlights', highlight: 'highlights', sorotan: 'highlights',
      shadows: 'shadows', bayangan: 'shadows',
      whites: 'whites', white: 'whites',
      blacks: 'blacks', black: 'blacks',
      vibrance: 'vibrance',
      saturation: 'saturation', saturasi: 'saturation',
      sharpness: 'sharpness', ketajaman: 'sharpness', tajam: 'sharpness',
      clarity: 'clarity', kejernihan: 'clarity', jernih: 'clarity',
      vignette: 'vignette', vinyet: 'vignette',
      blur: 'blur', buram: 'blur',
      fade: 'fade', pudar: 'fade'
    };
    if (/^(?:reset\s+adjust(?:ments?)?|atur\s+ulang\s+(?:adjust|penyesuaian|warna))$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_adjust', reset: true, label: 'Reset Adjust' } };
    }
    const adjSet = lower.match(/^(?:(?:atur|set|ubah|ganti|bikin|buat)\s+)?(temperature|suhu|tint|rona|brightness|kecerahan|contrast|kontras|highlights?|sorotan|shadows?|bayangan|whites?|blacks?|vibrance|saturation|saturasi|sharpness|ketajaman|clarity|kejernihan|vignette|vinyet|blur|buram|fade|pudar)(?:\s+(?:ke|jadi|di|to|=|sebesar))?\s+(-?\d+(?:[.,]\d+)?)\s*(?:%|persen)?$/i);
    if (adjSet && canvaAdjustMap[adjSet[1].toLowerCase()]) {
      const mKey = canvaAdjustMap[adjSet[1].toLowerCase()];
      const val = Number(adjSet[2].replace(',', '.'));
      return { kind: 'action', normalized, action: { type: 'canva_adjust', metric: mKey, value: val, label: `${mKey} ${val}` } };
    }
    const adjDelta = lower.match(/^(naikkan|tambah(?:kan)?|turunkan|kurangi|tingkatkan|increase|decrease)\s+(temperature|suhu|tint|rona|brightness|kecerahan|terang|contrast|kontras|highlights?|sorotan|shadows?|bayangan|whites?|blacks?|vibrance|saturation|saturasi|sharpness|ketajaman|clarity|kejernihan|vignette|vinyet|blur|buram|fade|pudar)(?:\s+(?:sebesar|sebanyak|by))?(?:\s+(\d+(?:[.,]\d+)?)\s*(?:%|persen)?)?$/i);
    if (adjDelta && canvaAdjustMap[adjDelta[2].toLowerCase()]) {
      const mKey = canvaAdjustMap[adjDelta[2].toLowerCase()];
      const up = /^(?:naik|tambah|tingkat|increase)/i.test(adjDelta[1]);
      const mag = adjDelta[3] ? Number(adjDelta[3].replace(',', '.')) : 15;
      return { kind: 'action', normalized, action: { type: 'canva_adjust', metric: mKey, delta: up ? mag : -mag, label: `${mKey} ${up ? '+' : '-'}${mag}` } };
    }

    // Transparansi / Opacity (%)
    const opSet = lower.match(/^(?:(?:atur|set|ubah|ganti|bikin|buat)\s+)?(?:transparansi|transparency|opacity|opasitas)(?:\s+(?:ke|jadi|di|to|=|sebesar))?\s+(\d+(?:[.,]\d+)?)\s*(?:%|persen)?$/i);
    if (opSet) {
      const val = Math.min(100, Math.max(0, Number(opSet[1].replace(',', '.'))));
      return { kind: 'action', normalized, action: { type: 'canva_opacity', value: val, label: `Transparansi ${val}%` } };
    }
    const opDelta = lower.match(/^(naikkan|tambah(?:kan)?|turunkan|kurangi|increase|decrease)\s+(?:transparansi|transparency|opacity|opasitas)(?:\s+(\d+(?:[.,]\d+)?)\s*(?:%|persen)?)?$/i);
    if (opDelta) {
      const up = /^(?:naik|tambah|increase)/i.test(opDelta[1]);
      const mag = opDelta[2] ? Number(opDelta[2].replace(',', '.')) : 15;
      return { kind: 'action', normalized, action: { type: 'canva_opacity', delta: up ? mag : -mag, label: `Transparansi ${up ? '+' : '-'}${mag}%` } };
    }

    // Position / Layers / Arrange / Align / Transform X,Y,W,H,Rotate
    if (/^(?:buka\s+|open\s+|tampilkan\s+|lihat\s+|show\s+)?(?:layer|layers|lapisan)(?:\s+canva)?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_position', tab: 'layers', label: 'Buka Layers' } };
    }
    if (/^(?:buka\s+|open\s+|tampilkan\s+|lihat\s+)?(?:posisi|position|arrange)(?:\s+canva)?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_position', tab: 'arrange', label: 'Buka Position' } };
    }
    if (/^(?:taruh|pindah(?:kan)?|bawa|bring|send)\s+(?:ke\s+)?(?:paling\s+depan|terdepan|to\s+front|front)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_position', op: 'front', label: 'Paling Depan' } };
    }
    if (/^(?:taruh|pindah(?:kan)?|bawa|bring|send)\s+(?:ke\s+)?(?:paling\s+belakang|terbelakang|to\s+back|back)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_position', op: 'back', label: 'Paling Belakang' } };
    }
    if (/^(?:maju(?:kan)?(?:\s+selapis|\s+satu\s+layer)?|bring\s+forward|layer\s+up)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_position', op: 'forward', label: 'Maju Selapis' } };
    }
    if (/^(?:mundur(?:kan)?(?:\s+selapis|\s+satu\s+layer)?|send\s+backward|layer\s+down)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_position', op: 'backward', label: 'Mundur Selapis' } };
    }
    if (/^(?:tengahin|ratakan\s+tengah|rata\s+tengah(?:\s+halaman)?|align\s+center|center\s+element)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_position', op: 'center', label: 'Rata Tengah' } };
    }
    const alignMatch = lower.match(/^(?:rata|ratakan|align)\s+(kiri|kanan|atas|bawah|middle|left|right|top|bottom|center|tengah)$/i);
    if (alignMatch) {
      const amap = { kiri: 'left', kanan: 'right', atas: 'top', bawah: 'bottom', tengah: 'center', left: 'left', right: 'right', top: 'top', bottom: 'bottom', middle: 'middle', center: 'center' };
      const op = amap[alignMatch[1].toLowerCase()];
      return { kind: 'action', normalized, action: { type: 'canva_position', op, label: `Align ${op}` } };
    }
    if (/^(?:tidy\s+up|rapikan(?:\s+elemen|\s+posisi)?)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_position', op: 'tidy', label: 'Tidy Up' } };
    }
    const tfMatch = lower.match(/^(?:(?:atur|set|ubah|ganti)\s+)?(width|lebar|height|tinggi|rotate|rotasi|sudut|posisi\s+x|posisi\s+y)\s+(?:ke\s+|jadi\s+|to\s+)?(-?\d+(?:[.,]\d+)?)\s*(?:px|°|deg|derajat)?$/i);
    if (tfMatch) {
      const fMap = { width: 'width', lebar: 'width', height: 'height', tinggi: 'height', rotate: 'rotate', rotasi: 'rotate', sudut: 'rotate', 'posisi x': 'x', 'posisi y': 'y' };
      const field = fMap[tfMatch[1].toLowerCase().replace(/\s+/g, ' ')];
      const value = Number(tfMatch[2].replace(',', '.'));
      return { kind: 'action', normalized, action: { type: 'canva_position', field, value, label: `${field} ${value}` } };
    }

    // Flip, Insert cepat (T/R/C/L), Duplicate, Group/Ungroup, Lock, Rulers, Quick Actions, Zoom %
    const flipMatch = lower.match(/^(?:flip|balik)\s+(?:elemen\s+|gambar\s+)?(horizontal|vertikal|vertical|mendatar|tegak)$/i);
    if (flipMatch) {
      const dir = /vert|tegak/i.test(flipMatch[1]) ? 'vertical' : 'horizontal';
      return { kind: 'action', normalized, action: { type: 'canva_flip', direction: dir, label: `Flip ${dir}` } };
    }
    if (/^(?:tambah(?:kan)?|insert|add|bikin|buat)\s+(?:kotak\s+teks|text\s*box|teks|text)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 't', label: 'Tambah Teks' } };
    }
    if (/^(?:tambah(?:kan)?|insert|add|bikin|buat)\s+(?:kotak|persegi|rectangle|square)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'r', label: 'Tambah Kotak' } };
    }
    if (/^(?:tambah(?:kan)?|insert|add|bikin|buat)\s+(?:lingkaran|bulatan|circle)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'c', label: 'Tambah Lingkaran' } };
    }
    if (/^(?:tambah(?:kan)?|insert|add|bikin|buat)\s+(?:garis|line)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'l', label: 'Tambah Garis' } };
    }
    if (/^(?:duplikat(?:kan)?|duplicate)(?:\s+(?:elemen|ini|desain|layer))?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+d', label: 'Duplikat' } };
    }
    if (/^(?:grup(?:kan)?|group|gabung(?:kan)?\s+elemen)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+g', label: 'Group' } };
    }
    if (/^(?:ungrup|ungroup|pisah(?:kan)?\s+(?:grup|elemen))$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+shift+g', label: 'Ungroup' } };
    }
    if (/^(?:kunci|lock)(?:\s+(?:elemen|layer|ini))?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'alt+shift+l', label: 'Lock Element' } };
    }
    if (/^(?:penggaris|rulers?(?:\s+and\s+guides)?|tampilkan\s+garis\s+bantu)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'shift+r', label: 'Rulers & Guides' } };
    }
    if (/^(?:quick\s+actions?|aksi\s+cepat|magic\s+command)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+/', label: 'Quick Actions' } };
    }
    if (/^(?:fit\s+(?:kanvas|canvas|screen|layar)|pas(?:kan)?\s+(?:kanvas|layar))$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'canva_zoom', op: 'fit', label: 'Fit Kanvas' } };
    }
    const zoomPct = lower.match(/^(?:zoom(?:\s+kanvas)?|atur\s+zoom)\s+(?:ke\s+|jadi\s+)?(\d{2,3})\s*(?:%|persen)?$/i);
    if (zoomPct) {
      const val = Math.min(500, Math.max(10, Number(zoomPct[1])));
      return { kind: 'action', normalized, action: { type: 'canva_zoom', value: val, label: `Zoom ${val}%` } };
    }

    // Text Effects & Spacing (Canva)
    const fxMatch = lower.match(/^(?:efek|effect|kasih\s+efek|pakai\s+efek)\s+(shadow|bayangan|lift|hollow|splice|outline|garis\s+luar|echo|glitch|neon|background|latar|curve|lengkung|none)$/i);
    if (fxMatch) {
      const fMap = { shadow: 'shadow', bayangan: 'shadow', lift: 'lift', hollow: 'hollow', splice: 'splice', outline: 'outline', 'garis luar': 'outline', echo: 'echo', glitch: 'glitch', neon: 'neon', background: 'background', latar: 'background', curve: 'curve', lengkung: 'curve', none: 'none' };
      const ef = fMap[fxMatch[1].toLowerCase().replace(/\s+/g, ' ')];
      return { kind: 'action', normalized, action: { type: 'canva_text_effect', effect: ef, label: `Efek ${ef}` } };
    }
    const spMatch = lower.match(/^(?:(?:atur|set|ubah)\s+)?(?:spasi\s+(huruf|baris)|(letter|line)\s+spacing)\s+(?:ke\s+|jadi\s+)?(-?\d+(?:[.,]\d+)?)$/i);
    if (spMatch) {
      const field = /baris|line/i.test(spMatch[1] || spMatch[2]) ? 'line' : 'letter';
      const val = Number(spMatch[3].replace(',', '.'));
      return { kind: 'action', normalized, action: { type: 'canva_spacing', field, value: val, label: `Spacing ${field} ${val}` } };
    }

    // Nudge elemen dengan arrow / Shift+Arrow
    const nudgeMatch = lower.match(/^(?:geser\s+(?:elemen|kotak|teks|gambar|objek|layer)|nudge)\s+(kiri|kanan|atas|bawah|left|right|up|down)(?:\s+(dikit|sedikit|banyak|jauh|\d+)\s*(?:px)?)?$/i);
    if (nudgeMatch) {
      const dMap = { kiri: 'left', kanan: 'right', atas: 'up', bawah: 'down', left: 'left', right: 'right', up: 'up', down: 'down' };
      const dir = dMap[nudgeMatch[1].toLowerCase()];
      const amt = nudgeMatch[2] || '';
      const isBig = /banyak|jauh/i.test(amt) || (Number(amt) >= 10);
      const repeat = /^\d+$/.test(amt) ? Math.min(20, Math.max(1, Math.round(Number(amt) / (isBig ? 10 : 1)))) : (isBig ? 3 : 1);
      return {
        kind: 'action',
        normalized,
        action: { type: 'press_key', combo: isBig ? `shift+${dir}` : dir, repeat, label: `Geser ${dir}` }
      };
    }

    // Format teks cepat (Bold / Italic / Underline / Uppercase)
    if (/^(?:bold|tebalkan(?:\s+teks)?)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+b', label: 'Bold' } };
    }
    if (/^(?:italic|miringkan(?:\s+teks)?)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+i', label: 'Italic' } };
    }
    if (/^(?:underline|garis\s+bawah(?:i)?)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+u', label: 'Underline' } };
    }
    if (/^(?:uppercase|huruf\s+kapital|huruf\s+besar(?:\s+semua)?)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'ctrl+shift+k', label: 'Uppercase' } };
    }

    // Panel Canva eksplisit (tanpa "catatan" agar tidak bentrok dengan Notepad!)
    const canvaPanelMatch = lower.match(/^(?:buka|open|tampilkan|lihat|pilih|show)\s+(?:panel\s+|menu\s+|tab\s+)?(templates?|templat|elements?|elemen|brand|uploads?|unggahan|tools?|alat|projects?|proyek|apps|adjust|sesuaikan|filters?|effects?|efek|transparency|transparansi|opacity|animate|animasi|crop|pangkas|border|resize|magic\s+switch|spacing|spasi|notes|catatan\s+halaman)$/i);
    if (canvaPanelMatch) {
      const pMap = {
        template: 'templates', templates: 'templates', templat: 'templates',
        element: 'elements', elements: 'elements', elemen: 'elements',
        brand: 'brand', upload: 'uploads', uploads: 'uploads', unggahan: 'uploads',
        tool: 'tools', tools: 'tools', alat: 'tools',
        project: 'projects', projects: 'projects', proyek: 'projects',
        apps: 'apps', adjust: 'adjust', sesuaikan: 'adjust',
        filter: 'filters', filters: 'filters', effect: 'effects', effects: 'effects', efek: 'effects',
        transparency: 'transparency', transparansi: 'transparency', opacity: 'transparency',
        animate: 'animate', animasi: 'animate', crop: 'crop', pangkas: 'crop',
        border: 'border', resize: 'resize', 'magic switch': 'resize',
        spacing: 'spacing', spasi: 'spacing', notes: 'notes', 'catatan halaman': 'notes'
      };
      const panel = pMap[canvaPanelMatch[1].toLowerCase().replace(/\s+/g, ' ')];
      if (panel) {
        return { kind: 'action', normalized, action: { type: 'canva_panel', panel, label: `Panel ${panel}` } };
      }
    }

    // 9. Kontrol Jendela (Minimize / Maximize / Close)
    const cleanWinTarget = (raw) => String(raw || '').replace(/[\s-]+nya$/i, '').replace(/[.!?]+$/g, '').trim();
    const minMatch = lower.match(/^(?:kecilkan|minimize)(?:\s+(?:aplikasi|jendela|window|app))?(?:\s+(.+))?$/i);
    if (minMatch) {
      const targetStr = cleanWinTarget(minMatch[1]);
      const appSpec = targetStr ? resolveAppSpec(targetStr) : null;
      return {
        kind: 'action',
        normalized,
        action: { type: 'window_control', op: 'minimize', app: appSpec, target: appSpec ? appSpec.label : (targetStr || 'aktif'), label: `Kecilkan ${appSpec ? appSpec.label : (targetStr || 'jendela')}` }
      };
    }
    const maxMatch = lower.match(/^(?:perbesar|besarkan|maximize)(?:\s+(?:aplikasi|jendela|window|app))?(?:\s+(.+))?$/i);
    if (maxMatch) {
      const targetStr = cleanWinTarget(maxMatch[1]);
      const appSpec = targetStr ? resolveAppSpec(targetStr) : null;
      return {
        kind: 'action',
        normalized,
        action: { type: 'window_control', op: 'maximize', app: appSpec, target: appSpec ? appSpec.label : (targetStr || 'aktif'), label: `Perbesar ${appSpec ? appSpec.label : (targetStr || 'jendela')}` }
      };
    }
    const closeMatch = lower.match(/^(?:tutup|close|keluar\s+dari)(?:\s+(?:aplikasi|jendela|window|app))?(?:\s+(.+))?$/i);
    if (closeMatch) {
      const targetStr = cleanWinTarget(closeMatch[1]);
      const appSpec = targetStr ? resolveAppSpec(targetStr) : null;
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'window_control',
          op: 'close',
          app: appSpec,
          target: appSpec ? appSpec.label : (targetStr || 'aktif'),
          label: `Tutup ${appSpec ? appSpec.label : (targetStr || 'jendela aktif')}`
        }
      };
    }

    // 10. Kontrol YouTube & Media Lengkap (Lapis 1 — 0ms langsung di tab YouTube/Spotify aktif!)
    if (/^(?:buka\s+|open\s+|pencet\s+|klik\s+|click\s+|tekan\s+|tutup\s+|close\s+)?(?:garis\s+tiga|menu(?:\s+(?:youtube|garis\s+tiga|kiri(?:\s+atas)?|sidebar|samping))?|hamburger(?:\s+menu)?|ikon\s+menu|sidebar\s+youtube)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'youtube_menu', label: 'Menu YouTube' } };
    }
    const ytDirectNavMatch = lower.match(/^(?:(?:langsung|cepat|turbo|instan)\s+(?:buka|open|ke)|(?:buka|open)\s+(?:cepat|langsung|turbo|instan))\s*(beranda|home|shorts|subscriptions?|langganan|history|histori|riwayat(?:\s+tontonan)?|tonton\s+nanti|watch\s+later|video\s+yang\s+disukai|liked\s+videos?|playlist|playlists|daftar\s+putar|koleksi|library|anda|you|unduhan|downloads?|trending|jelajahi|explore)$/i);
    if (ytDirectNavMatch) {
      const target = ytDirectNavMatch[1].trim();
      // Tetap arahkan ke aplikasi YouTube PWA (bukan tab Microsoft Edge!)
      return { kind: 'action', normalized, action: { type: 'youtube_nav', target, directUrl: false, label: `Buka ${target}` } };
    }
    const ytNavMatch = lower.match(/^(?:buka|open|pencet|klik|click|tekan|masuk\s+ke|lihat|show|pergi\s+ke|go\s+to|ke)?\s*(beranda|home|shorts|subscriptions?|langganan|history|histori|riwayat(?:\s+tontonan)?|tonton\s+nanti|watch\s+later|video\s+yang\s+disukai|liked\s+videos?|playlist|playlists|daftar\s+putar|koleksi|library|anda|you|unduhan|downloads?|trending|jelajahi|explore)$/i);
    if (ytNavMatch) {
      const target = ytNavMatch[1].trim();
      return { kind: 'action', normalized, action: { type: 'youtube_nav', target, label: `Buka ${target}` } };
    }
    if (/^(?:mute|unmute|bisukan|matikan\s+suara|nyalakan\s+suara|suara\s+mati|suara\s+nyala)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'm', label: 'Mute / Unmute' } };
    }
    if (/^(?:fullscreen|full\s*screen|layar\s+penuh|mode\s+layar\s+penuh|keluar\s+layar\s+penuh|exit\s+fullscreen)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'f', label: 'Layar Penuh' } };
    }
    if (/^(?:theater(?:\s+mode)?|mode\s+(?:teater|bioskop)|wide\s+screen|layar\s+lebar)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 't', label: 'Mode Teater' } };
    }
    if (/^(?:miniplayer|mini\s+player|pemutar\s+mini)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'i', label: 'Miniplayer' } };
    }
    if (/^(?:subtitle|subtitles|captions?|cc|teks|nyalakan\s+subtitle|matikan\s+subtitle|nyalakan\s+teks|matikan\s+teks)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'c', label: 'Subtitle / CC' } };
    }
    if (/^(?:maju\s+10(?:\s+detik)?|forward\s+10|skip\s+10|lompat\s+maju|percepat\s+10)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'l', label: 'Maju 10 detik' } };
    }
    if (/^(?:mundur\s+10(?:\s+detik)?|rewind\s+10|back\s+10|ulang\s+10\s+detik)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'j', label: 'Mundur 10 detik' } };
    }
    if (/^(?:maju(?:\s+5(?:\s+detik)?)?|forward|skip\s+5)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'right', label: 'Maju 5 detik' } };
    }
    if (/^(?:mundur(?:\s+5(?:\s+detik)?)?|rewind)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'left', label: 'Mundur 5 detik' } };
    }
    if (/^(?:volume\s+(?:naik|up|tinggi)|keraskan|kerasin|besarkan\s+suara|naikkan\s+volume|louder)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'up', repeat: 2, label: 'Volume Naik' } };
    }
    if (/^(?:volume\s+(?:turun|down|rendah)|pelankan|pelanin|kecilkan\s+suara|turunkan\s+volume|quieter)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'down', repeat: 2, label: 'Volume Turun' } };
    }
    if (/^(?:percepat|lebih\s+cepat|speed\s+up|faster)(?:\s+video)?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'shift+.', label: 'Percepat Video' } };
    }
    if (/^(?:perlambat|lebih\s+lambat|slow\s+down|slower)(?:\s+video)?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'shift+,', label: 'Perlambat Video' } };
    }
    const ytSpeedMatch = lower.match(/^(?:kecepatan|speed|putar\s+di\s+kecepatan)(?:\s+video)?(?:\s+(?:ke|di))?\s*(0[.,]25|0[.,]5|0[.,]75|1[.,]25|1[.,]5|1[.,]75|2|1|normal)x?$/i);
    if (ytSpeedMatch) {
      const rawSp = ytSpeedMatch[1].replace(',', '.');
      const speed = (rawSp === '1' || rawSp === 'normal') ? 'Normal' : `${rawSp}x`;
      return { kind: 'action', normalized, action: { type: 'youtube_speed', speed, label: `Kecepatan ${speed}` } };
    }
    if (/^(?:video\s+(?:berikutnya|selanjutnya)|next\s+video|ganti\s+video)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'shift+n', label: 'Video Berikutnya' } };
    }
    if (/^(?:video\s+sebelumnya|prev(?:ious)?\s+video)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'shift+p', label: 'Video Sebelumnya' } };
    }
    if (/^(?:ulang(?:i)?\s+dari\s+awal|start\s+over|dari\s+awal|restart\s+video)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: '0', label: 'Ulang dari Awal' } };
    }
    const seekPct = lower.match(/^(?:lompat\s+ke|skip\s+to|go\s+to)\s+(\d{1,2})\s*(?:%|persen)$/i);
    if (seekPct) {
      const digit = String(Math.min(9, Math.max(0, Math.round(Number(seekPct[1]) / 10))));
      return { kind: 'action', normalized, action: { type: 'press_key', combo: digit, label: `Lompat ke ${Number(digit) * 10}%` } };
    }
    if (/^(?:lewati\s+iklan|skip\s+ads?|skip\s+iklan|tutup\s+iklan)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'youtube_skip_ad', label: 'Lewati Iklan' } };
    }
    const ytQuality = lower.match(/(?:kualitas|resolusi|quality|resolution)(?:\s+video)?(?:\s+ke)?\s*(2160p|1440p|1080p|720p|480p|360p|240p|144p|auto|4k|hd)/i);
    if (ytQuality) {
      const qVal = ytQuality[1].toLowerCase() === '4k' ? '2160p' : ytQuality[1];
      return { kind: 'action', normalized, action: { type: 'youtube_quality', quality: qVal, label: `Kualitas ${qVal}` } };
    }
    // Aksi video & komentar YouTube
    if (/^(?:like|suka)(?:\s+(?:video(?:\s+ini)?|videonya|ini))?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'youtube_video_action', op: 'like', label: 'Like Video' } };
    }
    if (/^(?:dislike|tidak\s+suka)(?:\s+(?:video(?:\s+ini)?|videonya|ini))?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'youtube_video_action', op: 'dislike', label: 'Dislike Video' } };
    }
    if (/^(?:simpan(?:\s+video)?\s+ke\s+tonton\s+nanti|save\s+to\s+watch\s+later|simpan\s+video(?:\s+ini)?)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'youtube_video_action', op: 'save', label: 'Simpan Video' } };
    }
    if (/^(?:buka|lihat|tampilkan|expand)\s+deskripsi(?:\s+video)?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'youtube_video_action', op: 'description', label: 'Buka Deskripsi' } };
    }
    if (/^(?:buka|lihat|tampilkan)\s+komentar(?:\s+video)?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'youtube_video_action', op: 'comments', label: 'Buka Komentar' } };
    }
    if (/^(?:kirim\s+komentar|submit\s+comment|post\s+comment)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'youtube_video_action', op: 'comment_submit', label: 'Kirim Komentar' } };
    }
    const ytCommentWrite = normalized.match(/^(?:tulis|ketik|tambah(?:kan)?)\s+komentar\s+["'“”]?(.+?)["'“”]?$/i);
    if (ytCommentWrite && ytCommentWrite[1].trim()) {
      return { kind: 'action', normalized, action: { type: 'youtube_video_action', op: 'comment_write', text: ytCommentWrite[1].trim(), label: 'Tulis Komentar' } };
    }
    // Tab & sortir halaman channel YouTube + chip topik Beranda
    const ytTabMatch = lower.match(/^(?:buka|open|pindah(?:\s+ke)?|klik|click|pilih|lihat)?\s*tab\s+(beranda|home|videos?|shorts|live|playlists?|postingan|posts?|komunitas|community|podcasts?|rilis|releases)(?:\s+channel)?$/i);
    if (ytTabMatch) {
      const tabRaw0 = ytTabMatch[1].toLowerCase();
      const tabRaw = tabRaw0 === 'shorts' ? 'shorts' : (tabRaw0 === 'rilis' ? 'rilis' : tabRaw0.replace(/s$/, ''));
      const tab = tabRaw === 'post' ? 'postingan' : (tabRaw === 'home' ? 'beranda' : tabRaw);
      return { kind: 'action', normalized, action: { type: 'youtube_channel_tab', tab, label: `Tab ${tab}` } };
    }
    const ytSortMatch = lower.match(/^(?:urutkan|sort(?:ir)?)(?:\s+(?:video|berdasarkan))?\s+(terbaru|latest|populer|terpopuler|popular|terlama|oldest)$/i);
    if (ytSortMatch) {
      const oRaw = ytSortMatch[1].toLowerCase();
      const order = /populer|popular/.test(oRaw) ? 'popular' : (/lama|oldest/.test(oRaw) ? 'oldest' : 'latest');
      return { kind: 'action', normalized, action: { type: 'youtube_sort', order, label: `Urut ${order}` } };
    }
    const ytTopicMatch = normalized.match(/^(?:pilih|klik|buka)\s+(?:topik|kategori)\s+["'“”]?(.+?)["'“”]?$/i);
    if (ytTopicMatch && ytTopicMatch[1].trim()) {
      return { kind: 'action', normalized, action: { type: 'youtube_topic', topic: ytTopicMatch[1].trim(), label: `Topik ${ytTopicMatch[1].trim().slice(0, 16)}` } };
    }
    // Alias panggilan pendek channel YouTube ("sebut Kok Bisa sebagai kobe")
    const ytAliasMatch = normalized.match(/^(?:sebut|alias(?:kan)?|panggil)\s+(?:channel\s+)?(.+?)\s+(?:sebagai|jadi|adalah|=)\s+["'“”]?(.+?)["'“”]?$/i);
    if (ytAliasMatch && ytAliasMatch[1].trim() && ytAliasMatch[2].trim()) {
      return { kind: 'action', normalized, action: { type: 'youtube_add_alias', channel: ytAliasMatch[1].trim(), alias: ytAliasMatch[2].trim(), label: `Alias ${ytAliasMatch[2].trim().slice(0, 14)}` } };
    }
    // Combo 1-kalimat: "buka channel Kok Bisa lalu putar video terbaru" / "buka GadgetIn cari video iPhone"
    const ytComboMatch = normalized.match(/^(?:(?:langsung|cepat|turbo)\s+)?(?:buka|open)\s+(?:channel\s+)?(.+?)\s+(?:lalu|terus|dan|kemudian|,)\s+(?:(putar|tonton|pencet|klik|buka)\s+video(?:\s+(?:dengan\s+judul|berjudul))?\s+(.+)|(cari|search)\s+video\s+(.+))$/i);
    if (ytComboMatch) {
      const isDirect = /^(?:langsung|cepat|turbo)\s+/i.test(normalized);
      const chInfo = resolveYoutubeChannel(ytComboMatch[1].trim());
      if (chInfo && (chInfo.fromDatabase || /\bchannel\b/i.test(normalized))) {
        if (ytComboMatch[4] && ytComboMatch[5]) {
          return {
            kind: 'action',
            normalized,
            action: { type: 'youtube_combo', channel: chInfo.name, directUrl: false, searchQuery: ytComboMatch[5].trim(), label: `Combo ${chInfo.name.slice(0, 14)}` }
          };
        }
        const tail = String(ytComboMatch[3] || '').trim();
        const isLatest = /^(?:terbaru|paling\s+baru|latest|newest)$/i.test(tail);
        const ordMap = { pertama: 1, first: 1, '1': 1, kedua: 2, second: 2, '2': 2, ketiga: 3, third: 3, '3': 3, keempat: 4, '4': 4, kelima: 5, '5': 5 };
        const ordIdx = ordMap[tail.toLowerCase().replace(/^ke[- ]?/, '')] || 0;
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'youtube_combo',
            channel: chInfo.name,
            directUrl: false,
            latest: isLatest,
            videoIndex: ordIdx || 0,
            videoTitle: (!isLatest && !ordIdx) ? tail : '',
            label: `Combo ${chInfo.name.slice(0, 14)}`
          }
        };
      }
    }
    // Video terbaru/ordinal dengan urutan channel DULU: "cari video Kok Bisa yang terbaru", "putar video GadgetIn pertama"
    const ytChannelThenOrd = normalized.match(/^(?:(?:(?:langsung|cepat|turbo)\s+)?(?:pencet|klik|click|tekan|putar|tonton|buka|cari|search|play|watch|pilih)\s+)?video(?:nya)?\s+["'“”]?([^"'“”]+?)["'“”]?\s+(?:yang\s+)?(terbaru(?:nya)?|paling\s+baru(?:nya)?|latest|newest|pertama(?:nya)?|kedua(?:nya)?|ketiga(?:nya)?|keempat|kelima|first|second|third|fourth|fifth)(?:\s+di\s+youtube)?$/i);
    if (ytChannelThenOrd && ytChannelThenOrd[1].trim() && !/^(?:terbaru|paling\s+baru|yang)$/i.test(ytChannelThenOrd[1].trim())) {
      const chRaw = ytChannelThenOrd[1].replace(/\s+(?:di\s+youtube|youtube|dong|ya|lah)$/i, '').trim();
      const chInfo = resolveYoutubeChannel(chRaw);
      const ordTok = ytChannelThenOrd[2].toLowerCase().replace(/\s+/g, ' ');
      const isLatest = /^(?:terbaru(?:nya)?|paling baru(?:nya)?|latest|newest)$/.test(ordTok);
      const ordMap = { pertama: 1, pertamanya: 1, first: 1, kedua: 2, keduanya: 2, second: 2, ketiga: 3, ketiganya: 3, third: 3, keempat: 4, fourth: 4, kelima: 5, fifth: 5 };
      if (chInfo && (chInfo.fromDatabase || (isLatest && chRaw.split(/\s+/).length <= 4))) {
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'youtube_combo',
            channel: chInfo.name,
            directUrl: false,
            latest: isLatest,
            videoIndex: isLatest ? 0 : (ordMap[ordTok] || 1),
            label: isLatest ? `Terbaru ${chInfo.name.slice(0, 12)}` : `Video #${ordMap[ordTok] || 1} ${chInfo.name.slice(0, 10)}`
          }
        };
      }
    }

    // Video terbaru/ordinal milik channel tertentu (kata kerja opsional + dukung "-nya": "video terbaru GadgetIn", "video terbarunya GadgetIn", "buka video terbarunya dari Kok Bisa")
    const ytOrdOfChannel = normalized.match(/^(?:(?:(?:langsung|cepat|turbo)\s+)?(?:pencet|klik|click|tekan|putar|tonton|buka|cari|search|play|watch|pilih)\s+)?video(?:nya)?\s+(?:yang\s+|ke[- ]?)?(terbaru(?:nya)?|paling\s+baru(?:nya)?|latest|newest|pertama(?:nya)?|kedua(?:nya)?|ketiga(?:nya)?|keempat|kelima|first|second|third|fourth|fifth)(?:\s+(?:dari|di|channel|milik))?\s+(?:channel\s+)?["'“”]?(.+?)["'“”]?$/i);
    if (ytOrdOfChannel && ytOrdOfChannel[2].trim()) {
      const chRaw = ytOrdOfChannel[2].replace(/\s+(?:di\s+youtube|youtube|dong|ya|lah)$/i, '').trim();
      if (chRaw && !/^(?:sini|channel\s+ini|youtube|itu|ini)$/i.test(chRaw)) {
        const chInfo = resolveYoutubeChannel(chRaw);
        const ordTok = ytOrdOfChannel[1].toLowerCase().replace(/\s+/g, ' ');
        const isLatest = /^(?:terbaru(?:nya)?|paling baru(?:nya)?|latest|newest)$/.test(ordTok);
        const ordMap = { pertama: 1, pertamanya: 1, first: 1, kedua: 2, keduanya: 2, second: 2, ketiga: 3, ketiganya: 3, third: 3, keempat: 4, fourth: 4, kelima: 5, fifth: 5 };
        const hasExplicitPrep = /\s+(?:dari|channel|milik)\s+/i.test(normalized);
        if (chInfo && (chInfo.fromDatabase || hasExplicitPrep || (isLatest && chRaw.split(/\s+/).length <= 4))) {
          const isDirect = /^(?:langsung|cepat|turbo)\s+/i.test(normalized);
          return {
            kind: 'action',
            normalized,
            action: {
              type: 'youtube_combo',
              channel: chInfo.name,
              directUrl: false,
              latest: isLatest,
              videoIndex: isLatest ? 0 : (ordMap[ordTok] || 1),
              label: isLatest ? `Terbaru ${chInfo.name.slice(0, 12)}` : `Video #${ordMap[ordTok] || 1} ${chInfo.name.slice(0, 10)}`
            }
          };
        }
      }
    }
    // Deictic / follow-up setelah search di YouTube: "klik video itu", "putar lagunya", "klik hasilnya", "klik yang itu"
    const ytDeictic = lower.match(/^(?:pencet|klik|click|tekan|putar|tonton|buka|play|watch|pilih)\s+(?:(?:video|lagu|musik|song|hasil)(?:\s+itu|\s+ini|nya|\s+pertama|\s+yang\s+tadi|\s+barusan)?|yang\s+(?:itu|ini|tadi|barusan(?:\s+dicari)?|pertama))$/i);
    if (ytDeictic) {
      const freshYt = this.getFreshYtSearch(nowMs);
      if (freshYt || isYtActive) {
        const cleanQuery = freshYt
          ? freshYt.query.replace(/^(?:lagu|musik|music|song|video|film|movie|anime|podcast|tutorial)\s+/i, '').trim()
          : '';
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'youtube_open_video',
            title: cleanQuery,
            index: 1,
            preferOrganicResult: true,
            noSearchFallback: true,
            label: cleanQuery ? `Putar "${cleanQuery.slice(0, 18)}"` : 'Putar Hasil #1'
          }
        };
      }
    }
    // Pilih video ordinal / terbaru ("pencet video pertama", "putar video kedua", "buka video terbaru", "cari video terbarunya")
    const ytOrdVideo = lower.match(/^(?:(?:pencet|klik|click|tekan|putar|tonton|buka|cari|search|play|watch|pilih)\s+)?video(?:nya)?\s+(?:yang\s+|ke[- ]?|nomor\s+|no\.?\s*)?(pertama(?:nya)?|kedua(?:nya)?|ketiga(?:nya)?|keempat|kelima|keenam|first|second|third|fourth|fifth|1|2|3|4|5|6|terbaru(?:nya)?|paling\s+baru(?:nya)?|latest|newest|paling\s+atas|teratas)(?:\s+di\s+(?:sini|channel(?:\s+ini)?|youtube))?$/i);
    if (ytOrdVideo) {
      const tok = ytOrdVideo[1].toLowerCase().replace(/\s+/g, ' ');
      const ordMap = { pertama: 1, pertamanya: 1, first: 1, '1': 1, kedua: 2, keduanya: 2, second: 2, '2': 2, ketiga: 3, ketiganya: 3, third: 3, '3': 3, keempat: 4, fourth: 4, '4': 4, kelima: 5, fifth: 5, '5': 5, keenam: 6, '6': 6, 'paling atas': 1, teratas: 1 };
      const isLatest = /^(?:terbaru(?:nya)?|paling baru(?:nya)?|latest|newest)$/.test(tok);
      const index = isLatest ? 1 : (ordMap[tok] || 1);
      return {
        kind: 'action',
        normalized,
        action: { type: 'youtube_open_video', index, latest: isLatest, label: isLatest ? 'Video Terbaru' : `Video #${index}` }
      };
    }
    // Pencarian YouTube langsung di Search bar ("cari lagu ...", "cari musik ...", "cari video ...", "cari di youtube ...", atau "cari ..." saat YouTube aktif!)
    const ytMediaSearch = normalized.match(/^(?:cari|search)\s+(?:video|lagu|musik|music|song|podcast|film|movie|anime|tutorial)\s+(.+)$/i);
    if (ytMediaSearch && ytMediaSearch[1].trim() && !/^(?:terbaru(?:nya)?|paling\s+baru(?:nya)?)$/i.test(ytMediaSearch[1].trim())) {
      const keepPrefix = /^(?:cari|search)\s+(lagu|musik|music|song|podcast|film|movie|anime|tutorial)\s+/i.exec(normalized);
      const query = keepPrefix ? `${keepPrefix[1]} ${ytMediaSearch[1].trim()}` : ytMediaSearch[1].trim();
      return { kind: 'action', normalized, action: { type: 'youtube_search_inline', query, label: `Cari "${query.slice(0, 20)}"` } };
    }
    const ytInlineSearch = normalized.match(/^(?:cari\s+di\s+youtube|search\s+youtube)\s+(.+)$/i)
      || normalized.match(/^(?:cari|search)\s+(.+?)\s+di\s+youtube$/i)
      || (isYtActive && !/\b(?:wa|whatsapp|kontak|chat|grup|channel|chanel|canel|youtuber)\b/i.test(normalized) ? normalized.match(/^(?:cari|search)\s+(.+)$/i) : null);
    if (ytInlineSearch && ytInlineSearch[1].trim() && !/^(?:channel|chanel|canel|youtuber)\b/i.test(ytInlineSearch[1].trim())) {
      return { kind: 'action', normalized, action: { type: 'youtube_search_inline', query: ytInlineSearch[1].trim(), label: `Cari "${ytInlineSearch[1].trim().slice(0, 20)}"` } };
    }
    if (/^(?:update|perbarui|pindai|scan|refresh|sinkron(?:kan)?)\s+(?:daftar\s+)?(?:channel|subscriptions?|langganan)(?:\s+youtube)?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'youtube_scan_subscriptions', label: 'Scan Subscription YT' } };
    }
    const ytDirectMatch = normalized.match(/^(?:(?:langsung|cepat|turbo|instan)\s+(?:buka|open|ke)|(?:buka|open)\s+(?:cepat|langsung|turbo|instan))\s+(?:youtube\s+)?(?:channel|youtuber)\s+["'“”]?(.+?)["'“”]?$/i);
    if (ytDirectMatch && ytDirectMatch[1].trim()) {
      const chInfo = resolveYoutubeChannel(ytDirectMatch[1].trim());
      if (chInfo && chInfo.name) {
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'youtube_open_channel',
            channel: chInfo.name,
            handle: chInfo.handle || '',
            fromDatabase: Boolean(chInfo.fromDatabase),
            directUrl: false,
            label: `Channel "${chInfo.name.slice(0, 18)}"`
          }
        };
      }
    }
    const ytChannelMatch = normalized.match(/^(?:buka|open|cari|search|masuk(?:\s+ke)?|pergi\s+ke|ke|tonton|lihat|show|visit|go\s+to|klik|click|pencet|tekan|pilih)\s+(?:youtube\s+)?(?:channel|youtuber)\s+["'“”]?(.+?)["'“”]?$/i);
    if (ytChannelMatch && ytChannelMatch[1].trim()) {
      const chInfo = resolveYoutubeChannel(ytChannelMatch[1].trim());
      if (chInfo && chInfo.name) {
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'youtube_open_channel',
            channel: chInfo.name,
            handle: chInfo.handle || '',
            fromDatabase: Boolean(chInfo.fromDatabase),
            label: `Channel "${chInfo.name.slice(0, 18)}"`
          }
        };
      }
    }
    const ytVideoMatch = normalized.match(/^(?:pencet|klik|click|tekan|putar|tonton|buka|play|watch|open|pilih)\s+(?:video(?:nya)?)(?:\s+(?:dengan\s+judul|yang\s+judulnya|berjudul|judul))?\s+["'“”]?(.+?)["'“”]?$/i);
    if (ytVideoMatch && ytVideoMatch[1].trim() && !/^(?:berikutnya|selanjutnya|sebelumnya|yang\s+disukai|ini|itu|nya|tersebut|pertama|kedua|ketiga|keempat|kelima|terakhir|next|prev|previous|di\s+youtube)$/i.test(ytVideoMatch[1].trim())) {
      const vTitle = ytVideoMatch[1]
        .replace(/\s+(?:di\s+(?:youtube|channel(?:\s+ini)?)|itu|ini|sekarang|dong|ya|lah)$/i, '')
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .trim();
      if (vTitle) {
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'youtube_open_video',
            title: vTitle,
            label: `Video "${vTitle.slice(0, 20)}"`
          }
        };
      }
    }
    if (/^(?:fokus\s+pencarian|kotak\s+cari|search\s+box)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: '/', label: 'Kotak Pencarian' } };
    }

    // 11. Buka aplikasi (YouTube dengan query pencarian juga didukung!)
    // Cek dulu "open youtube music" agar tidak disalahartikan sebagai search "music" di YouTube!
    if (/^(?:buka|open|jalankan|start|fokus(?:kan)?(?:\s+ke)?|switch\s+to|pindah\s+ke)\s+(?:youtube\s*music|yt\s*music)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'open_app', app: APP_MAP.youtube_music, label: 'Buka YouTube Music' } };
    }
    const ytSearch = normalized.match(/^(?:buka|open|putar|cari\s+di)\s+youtube(?:\s+(?:dan\s+)?(?:cari|putar|search|play))?\s+(.+)$/i);
    if (ytSearch && ytSearch[1].trim()) {
      const query = ytSearch[1].trim();
      // Selalu arahkan ke aplikasi YouTube PWA (bukan membuka tab Microsoft Edge baru!)
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'youtube_search_inline',
          query,
          label: `Cari "${query.slice(0, 18)}" di YouTube`
        }
      };
    }

    const openMatch = normalized.match(/^(?:buka|open|launch|jalankan|start|fokus(?:kan)?(?:\s+ke)?|switch\s+to|pindah\s+ke)\s+(.+)$/i);
    if (openMatch) {
      const rawTarget = openMatch[1].trim();
      const target = rawTarget.replace(/^(?:aplikasi|app|folder|file(?!\s+(?:manager|explorer)\b)|website|situs|web)\s+/i, '').trim();
      const desktopItem = findDesktopItem(target);
      const appSpec = resolveAppSpec(target) || resolveAppSpec(rawTarget);
      if (desktopItem && (!appSpec || !['youtube', 'youtube_music', 'whatsapp', 'antigravity'].includes(appSpec.key))) {
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'open_app',
            app: {
              key: `desktop_${desktopItem.norm.replace(/\s+/g, '_')}`,
              label: desktopItem.label,
              processNames: desktopItem.isFolder ? ['explorer'] : (appSpec ? appSpec.processNames : []),
              titleKeywords: [desktopItem.label.toLowerCase()],
              launchTarget: desktopItem.fullPath
            },
            label: `Buka ${desktopItem.label}`
          }
        };
      }
      if (appSpec) {
        return { kind: 'action', normalized, action: { type: 'open_app', app: appSpec, label: `Buka ${appSpec.label}` } };
      }
      // Dukungan langsung buka URL/domain valid (mis. "open reddit.com", "buka tokped.id")
      if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|id|io|ai|dev|co|gov|edu|tv|gg|me|app|xyz|info)$/i.test(target)) {
        const url = `https://${target.toLowerCase()}`;
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'open_app',
            app: { key: target.toLowerCase(), label: target, processNames: ['chrome', 'msedge'], titleKeywords: [target.split('.')[0]], launchTarget: url },
            label: `Buka ${target}`
          }
        };
      }
      // Cek apakah target cocok kuat dengan daftar channel YouTube langganan lokal (mis. "buka Kok Bisa", "buka MrBeast")
      const ytSaved = findSavedYoutubeChannel(target);
      if (ytSaved && ytSaved.score >= 88) {
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'youtube_open_channel',
            channel: ytSaved.name,
            handle: ytSaved.handle || '',
            fromDatabase: true,
            label: `Channel "${ytSaved.name.slice(0, 18)}"`
          }
        };
      }
      // Jika bukan app dikenal, coba klik semantik di UI aktif
      if (/^#(\d+)$/.test(target)) {
        return { kind: 'action', normalized, action: { type: 'act_element', index: Number(target.slice(1)), op: 'invoke', label: `Klik elemen ${target}` } };
      }
      return { kind: 'action', normalized, action: { type: 'semantic_click', target, label: `Cari & klik "${target}"` } };
    }

    // 12. Klik / Putar / Pencet / Pilih Bebas Berbasis Judul atau Teks Layar (TANPA BATASAN DAFTAR!)
    // Klik langsung tanpa argumen (contoh: "klik", "klik video", "klik tengah", "double click", "klik kanan")
    if (/^(?:double\s+click|klik\s+dua\s+kali|klik\s+2\s*kali)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'click_center', button: 'left', count: 2, label: 'Klik 2× Tengah' } };
    }
    if (/^(?:right\s+click|klik\s+kanan)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'click_center', button: 'right', count: 1, label: 'Klik Kanan' } };
    }
    if (/^(?:klik|click|pencet|tekan|tap|klik\s+(?:sekarang|di\s+sini|sini|di\s+tengah|tengah|video(?:nya)?|layar(?:nya)?|itu|ini)|pencet\s+(?:video(?:nya)?|layar(?:nya)?|itu|ini))$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'click_center', button: 'left', count: 1, label: 'Klik Tengah' } };
    }

    const clickIdx = normalized.match(/^(?:klik|click|tekan|pencet|pilih)\s+#(\d+)$/i);
    if (clickIdx) {
      return { kind: 'action', normalized, action: { type: 'act_element', index: Number(clickIdx[1]), op: 'invoke', label: `Klik #${clickIdx[1]}` } };
    }

    const cleanTargetPhrase = (raw) =>
      String(raw || '')
        .replace(/^(?:video\s+(?:dengan\s+judul|yang\s+judulnya|berjudul|tentang)|judul(?:\s+video)?|tombol|button|menu|opsi|pilihan|link|tautan|tab|kartu|grup|kontak|nomor|nama(?:\s+(?:grup|orang|kontak))?|yang\s+bertuliskan|yang\s+bernama|tulisan|teks)\s+/i, '')
        .replace(/\s+(?:di\s+(?:layar|youtube|wa|whatsapp|atas|bawah|kiri|kanan|sini|situ)|itu|ini|sekarang|dong|ya|lah)$/i, '')
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .trim();

    const freeClick = normalized.match(/^(?:klik|click|pencet|tekan|pilih|putar|tonton|tap|hit|select|watch|play|buka\s+video|buka\s+menu|buka\s+tab|masuk\s+ke|pergi\s+ke|geser\s+ke|cari\s+dan\s+klik)\s+(.+)$/i);
    if (freeClick && freeClick[1].trim()) {
      const target = cleanTargetPhrase(freeClick[1]);
      if (target) {
        const cleanAppCandidate = target.replace(/^(?:aplikasi|app|folder|ikon|icon)\s+/i, '').trim();
        const desktopItem = findDesktopItem(cleanAppCandidate);
        const appSpec = resolveAppSpec(cleanAppCandidate);
        let desktopFallback = null;
        if (desktopItem && (!appSpec || !['youtube', 'youtube_music', 'whatsapp', 'antigravity'].includes(appSpec.key))) {
          desktopFallback = {
            key: `desktop_${desktopItem.norm.replace(/\s+/g, '_')}`,
            label: desktopItem.label,
            processNames: desktopItem.isFolder ? ['explorer'] : (appSpec ? appSpec.processNames : []),
            titleKeywords: [desktopItem.label.toLowerCase()],
            launchTarget: desktopItem.fullPath
          };
        } else if (appSpec) {
          desktopFallback = appSpec;
        }
        return {
          kind: 'action',
          normalized,
          action: {
            type: 'semantic_click',
            target,
            preferOcr: true,
            ...(desktopFallback ? { desktopFallback } : {}),
            label: `Klik "${target.slice(0, 32)}"`
          }
        };
      }
    }

    // 13. Mode dikte berkelanjutan ("tulis", "tulis <pesan>"), edit/hapus teks, tambah emoji/simbol, & one-shot ("tulis <pesan> dan kirim")
    const editCmd = parseEditCommand(rawText, false);
    if (editCmd) {
      return { kind: 'action', normalized, action: editCmd };
    }

    const symEmojiCmd = parseSymbolOrEmojiInsert(rawText, false);
    if (symEmojiCmd) {
      return { kind: 'action', normalized, action: symEmojiCmd };
    }

    const inlineDict = parseInlineDictationStart(rawText);
    if (inlineDict) {
      return { kind: 'action', normalized, action: inlineDict };
    }

    // 14. Lihat layar / snapshot UIA
    if (/^(?:lihat\s+layar|scan\s+layar|inspect\s+screen|cek\s+layar|snapshot)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'snapshot', label: 'Pindai Elemen Layar' } };
    }

    // 15. Pertanyaan singkat lokal (sapaan / status / identitas)
    if (/^(?:apa\s+kabar|halo|hai|hello|hi|selamat\s+(?:pagi|siang|sore|malam))$/i.test(lower)) {
      return {
        kind: 'chat',
        normalized,
        reply: 'Halo! Justice King versi dua siap membantu secara lokal. Sebutkan perintah atau katakan "buka dashboard".'
      };
    }
    if (/^(?:siapa\s+kamu|kamu\s+siapa|who\s+are\s+you)$/i.test(lower)) {
      return {
        kind: 'chat',
        normalized,
        reply: 'Saya Justice King versi dua, asisten desktop Windows lokal yang mengontrol aplikasi lewat UI Automation dan suara.'
      };
    }
    if (/^(?:jam\s+berapa|what\s+time|pukul\s+berapa)$/i.test(lower)) {
      const jam = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      return { kind: 'chat', normalized, reply: `Sekarang pukul ${jam}.` };
    }

    // Tidak dikenali — singkat, tanpa panggilan cloud LLM (Zero Cloud LLM Policy)
    return {
      kind: 'unknown',
      normalized,
      reply: 'Tidak bisa.'
    };
  }

  /**
   * Urai 1 kalimat multi-tahap (2..6 langkah) secara lokal 0ms.
   * Mengembalikan `{ kind: 'plan', steps, normalized }` atau `null` bila bukan multi-tahap valid.
   */
  parsePlan(rawText, context = {}) {
    if (context.isDictating) return null;
    const src = String(rawText || '').trim();
    if (!src) return null;

    // Jangan pecah konfirmasi singkat, stop darurat, atau quit_app
    if (context.hasPendingConfirmation && parseConfirmationReply(src)) return null;
    if (/^(?:stop\s+asisten|berhenti\s+asisten|halt|abort|batalkan\s+semua|cancel\s+all|diam|hening)$/i.test(src)) return null;

    const clauses = splitMultiStepCommand(src);
    if (clauses.length < 2) return null;

    // Batasi agar tidak salah menafsirkan paragraf storytelling panjang sebagai rencana
    if (clauses.length > 6) {
      return { kind: 'plan_too_long', count: clauses.length, normalized: src };
    }

    let virtualProfileId = context.profileId || 'default';
    const steps = [];

    for (let i = 0; i < clauses.length; i++) {
      const clause = clauses[i].trim();
      const nextClause = i + 1 < clauses.length ? clauses[i + 1].trim() : '';
      const parsed = this.parse(clause, {
        ...context,
        hasPendingConfirmation: false,
        profileId: virtualProfileId
      });

      if (!parsed || parsed.kind !== 'action' || !parsed.action) {
        return null; // Biarkan groqRouter menangani kalimat multi-tahap yang kompleks/bebas!
      }

      let step = { ...parsed.action };

      // 1) Di dalam konteks WA: "cari Grace" yang diikuti aksi tulis/kirim/reply -> buka chat Grace (`wa_open_chat`),
      //    bukan hanya mengetik di kotak Search!
      if (
        virtualProfileId === 'whatsapp' &&
        step.type === 'wa_search' &&
        !/\b(?:di\s+(?:kolom|kotak|bilah)\s+(?:search|pencarian))\b/i.test(clause)
      ) {
        const mapped = resolveWaContact(step.query || '');
        step = {
          type: 'wa_open_chat',
          contact: mapped.contact || step.query,
          altTargets: mapped.alts || [],
          ensureApp: 'whatsapp',
          allowSearchFallback: true,
          label: `Cari ${(mapped.label || step.query).slice(0, 14)}`
        };
      }

      // 2) Di dalam rencana multi-tahap: "tulis 'Besok latihan ya'" -> `type { send: false }`
      //    (bukan mengunci mikrofon ke mode dikte berkelanjutan tanpa diminta!)
      if (step.type === 'dictation_start' && step.text && !/^\s*(?:mulai\s+dikte|mode\s+dikte)/i.test(clause)) {
        const cleanText = String(step.text).replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
        if (virtualProfileId === 'antigravity') {
          step = {
            type: 'ag_send_prompt',
            text: cleanText,
            send: false,
            label: `Tulis prompt`
          };
        } else {
          step = {
            type: 'type',
            text: cleanText,
            send: false,
            target: 'composer',
            label: `Ketik "${cleanText.slice(0, 14)}"`
          };
        }
      } else if (step.type === 'type' && typeof step.text === 'string') {
        const cleanText = step.text.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
        step.text = cleanText;
        if (virtualProfileId === 'antigravity') {
          step = {
            type: 'ag_send_prompt',
            text: cleanText,
            send: Boolean(step.send),
            label: step.send ? 'Kirim prompt AG' : 'Tulis prompt'
          };
        }
      }

      // 3) Di dalam konteks YouTube:
      //    - "cari X, lalu play" -> ubah langkah "play" setelah search menjadi klik hasil organik #1 (`youtube_open_video`)!
      if (
        virtualProfileId === 'youtube' &&
        step.type === 'media_toggle' &&
        step.intentHint === 'play' &&
        steps.length > 0 &&
        steps[steps.length - 1].type === 'youtube_search_inline'
      ) {
        const prevQ = String(steps[steps.length - 1].query || '')
          .replace(/^(?:lagu|musik|music|song|video|film|movie|anime|podcast|tutorial)\s+/i, '')
          .trim();
        step = {
          type: 'youtube_open_video',
          title: prevQ,
          index: 1,
          preferOrganicResult: true,
          noSearchFallback: true,
          label: prevQ ? `Putar "${prevQ.slice(0, 14)}"` : 'Putar hasil #1'
        };
      }
      if (virtualProfileId === 'youtube' && step.type === 'youtube_search_inline' && /\b(?:play|putar|tonton)\b/i.test(nextClause)) {
        step.label = `Cari "${String(step.query || '').slice(0, 14)}"`;
      }

      // 4) Perbarui profil virtual agar langkah berikutnya otomatis mengerti aplikasi yang baru dibuka!
      if (step.type === 'open_app' && step.app?.key) {
        const key = step.app.key;
        if (key === 'whatsapp') virtualProfileId = 'whatsapp';
        else if (key === 'youtube' || key === 'youtube_music') virtualProfileId = 'youtube';
        else if (key === 'canva') virtualProfileId = 'canva';
        else if (key === 'antigravity') virtualProfileId = 'antigravity';
        else if (key === 'explorer' || key === 'this_pc') virtualProfileId = 'explorer';
        else if (key === 'telegram') virtualProfileId = 'telegram';
        else virtualProfileId = key;
      } else if (step.type === 'wa_open_chat' || step.type === 'wa_nav') {
        virtualProfileId = 'whatsapp';
      } else if (['youtube_open_channel', 'youtube_combo', 'youtube_search_inline', 'youtube_open_video'].includes(step.type)) {
        virtualProfileId = 'youtube';
      } else if (step.type === 'file_open_folder' || step.type === 'file_select') {
        virtualProfileId = 'explorer';
      }

      steps.push(step);
    }

    if (steps.length < 2) return null;
    return {
      kind: 'plan',
      normalized: normalizeSpeech(src),
      steps
    };
  }
}

module.exports = {
  CommandGrammar,
  normalizeSpeech,
  resolveAppSpec,
  resolveWaContact,
  parseConfirmationReply,
  splitMultiStepCommand,
  CONFIRM_YES_RE,
  CONFIRM_NO_RE,
  WA_CONTACT_ALIASES,
  APP_MAP,
  NOTCH_PX,
  REPEAT_WINDOW_MS
};
