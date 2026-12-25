/**
 * Justice King — Continuous Dictation & Voice Editing Engine (core/dictation.js)
 *
 * Menangani pengalaman menulis/dikte panjang yang mulus (terutama di WhatsApp & aplikasi chat):
 * - Mode dikte berkelanjutan: mulai dengan "tulis ..." / "tulis" -> tetap menulis walau ada jeda
 *   sampai pengguna mengucapkan "stop" / "berhenti" / "selesai" / "kirim" (atau Esc 2x / tombol Stop).
 * - Preserving text alami: TIDAK membuang "halo", "tolong", "ya", "dong", tanda tanya/seru/koma
 *   seperti normalizeSpeech() untuk perintah pendek.
 * - Smart spacing & tanda baca lisan ("koma", "titik", "tanda tanya", "tanda seru", "baris baru").
 * - Riwayat chunk akurat (invariant: buffer === chunks.join('')) untuk hapus huruf, hapus N kata,
 *   hapus yang tadi/barusan, hapus kalimat, dan hapus semua secara presisi (plus fallback Ctrl+Backspace).
 */
'use strict';

const CHAT_PROFILES = new Set(['whatsapp', 'telegram', 'discord', 'browser', 'antigravity', 'ide']);

const GRAPHEME_SEGMENTER = (typeof Intl !== 'undefined' && Intl.Segmenter)
  ? new Intl.Segmenter('id', { granularity: 'grapheme' })
  : null;

function splitGraphemes(str) {
  const s = String(str || '');
  if (!s) return [];
  if (GRAPHEME_SEGMENTER) {
    return Array.from(GRAPHEME_SEGMENTER.segment(s), (seg) => seg.segment);
  }
  return Array.from(s);
}

function countGraphemes(str) {
  return splitGraphemes(str).length;
}

const SYMBOL_DEFS = [
  { key: 'titik', text: '.', label: 'Titik', re: /^(?:titik|dot|period|full\s+stop)$/i, delTokens: ['.'] },
  { key: 'koma', text: ',', label: 'Koma', re: /^(?:koma|comma)$/i, delTokens: [','] },
  { key: 'tanda_tanya', text: '?', label: 'Tanda tanya', re: /^(?:tanda\s+tanya|question\s+mark)$/i, delTokens: ['?'] },
  { key: 'tanda_seru', text: '!', label: 'Tanda seru', re: /^(?:tanda\s+seru|exclamation(?:\s+mark)?)$/i, delTokens: ['!'] },
  { key: 'titik_dua', text: ':', label: 'Titik dua', re: /^(?:titik\s+dua|colon)$/i, delTokens: [':'] },
  { key: 'titik_koma', text: ';', label: 'Titik koma', re: /^(?:titik\s+koma|semicolon)$/i, delTokens: [';'] },
  { key: 'titik_tiga', text: '…', label: 'Titik tiga', re: /^(?:titik\s+tiga|elipsis|ellipsis)$/i, delTokens: ['…', '...'] },
  { key: 'garis_dua', text: '//', label: 'Garis dua', re: /^(?:garis\s+dua|garis\s+miring\s+dua|double\s+slash|dua\s+garis)$/i, delTokens: ['//', '||', '==', '--', '=', '—', ':'] },
  { key: 'garis_miring', text: '/', label: 'Garis miring', re: /^(?:garis\s+miring|slash)$/i, delTokens: ['/'] },
  { key: 'garis_bawah', text: '_', label: 'Garis bawah', re: /^(?:garis\s+bawah|underscore|under\s+score)$/i, delTokens: ['_'] },
  { key: 'strip', text: '-', label: 'Strip', re: /^(?:strip|tanda\s+hubung|tanda\s+kurang|minus|dash|hyphen)$/i, delTokens: ['-', '–', '—'] },
  { key: 'sama_dengan', text: '=', label: 'Sama dengan', re: /^(?:sama\s+dengan|equals?)$/i, delTokens: ['='] },
  { key: 'plus', text: '+', label: 'Plus', re: /^(?:plus|tanda\s+tambah|tanda\s+plus)$/i, delTokens: ['+'] },
  { key: 'persen', text: '%', label: 'Persen', re: /^(?:persen|percent)$/i, delTokens: ['%'] },
  { key: 'pagar', text: '#', label: 'Pagar', re: /^(?:pagar|hashtag|hash|tanda\s+pagar)$/i, delTokens: ['#'] },
  { key: 'at', text: '@', label: 'At', re: /^(?:at|a\s+keong|et|tanda\s+at)$/i, delTokens: ['@'] },
  { key: 'dan', text: '&', label: 'Dan (&)', re: /^(?:simbol\s+dan|ampersand|tanda\s+dan)$/i, delTokens: ['&'] },
  { key: 'bintang', text: '*', label: 'Bintang', re: /^(?:bintang|asterisk|tanda\s+bintang)$/i, delTokens: ['*'] },
  { key: 'dolar', text: '$', label: 'Dolar', re: /^(?:dolar|dollar)$/i, delTokens: ['$'] },
  { key: 'kutip', text: '"', label: 'Tanda kutip', re: /^(?:tanda\s+kutip|kutip(?:\s+dua)?|quote|quotes)$/i, delTokens: ['"', '“', '”'] },
  { key: 'kutip_satu', text: "'", label: 'Kutip satu', re: /^(?:kutip\s+satu|kutip\s+tunggal|apostrof|apostrophe)$/i, delTokens: ["'", '‘', '’'] },
  { key: 'buka_kurung', text: '(', label: 'Buka kurung', re: /^(?:buka\s+kurung|kurung\s+buka|open\s+paren(?:thesis)?)$/i, delTokens: ['('] },
  { key: 'tutup_kurung', text: ')', label: 'Tutup kurung', re: /^(?:tutup\s+kurung|kurung\s+tutup|close\s+paren(?:thesis)?)$/i, delTokens: [')'] },
  { key: 'kurung', text: '()', label: 'Kurung', re: /^(?:kurung|tanda\s+kurung)$/i, delTokens: [')', '('] },
  { key: 'backslash', text: '\\', label: 'Backslash', re: /^(?:back\s*slash|garis\s+miring\s+terbalik)$/i, delTokens: ['\\'] },
  { key: 'spasi', text: ' ', label: 'Spasi', re: /^(?:spasi|space)$/i, delTokens: [' '] }
];

const SYMBOL_BY_KEY = new Map(SYMBOL_DEFS.map((s) => [s.key, s]));

const EMOJI_DEFS = [
  { emoji: '😊', label: 'Senyum', re: /^(?:senyum|tersenyum|senyum\s+manis|smile|smiling|senyum\s+kecil|kalem)$/i },
  { emoji: '😁', label: 'Senyum lebar', re: /^(?:senyum\s+lebar|nyengir|cengengesan|grin|big\s+smile)$/i },
  { emoji: '😄', label: 'Senang', re: /^(?:senang|bahagia|happy|gembira|ceria)$/i },
  { emoji: '😂', label: 'Ketawa', re: /^(?:ketawa|tertawa|ngakak|lucu|kocak|laugh|laughing|lol|haha|tawa)$/i },
  { emoji: '🤣', label: 'Ngakak banget', re: /^(?:ngakak\s+banget|ngakak\s+parah|ketawa\s+ngakak|rofl|guling)$/i },
  { emoji: '😭', label: 'Menangis', re: /^(?:menangis|nangis|mewek|nangis\s+deras|nangis\s+banget|cry|crying|sob)$/i },
  { emoji: '😢', label: 'Sedih', re: /^(?:sedih|sad|air\s+mata|berair\s+mata|kecewa)$/i },
  { emoji: '🥺', label: 'Terharu', re: /^(?:terharu|memohon|imut|mellow|baper|plis|mohon)$/i },
  { emoji: '❤️', label: 'Love', re: /^(?:love|hati|cinta|sayang|lope|love\s+merah|heart|red\s+heart|merah)$/i },
  { emoji: '💔', label: 'Patah hati', re: /^(?:patah\s+hati|broken\s+heart|sakit\s+hati)$/i },
  { emoji: '🥰', label: 'Jatuh cinta', re: /^(?:jatuh\s+cinta|sayang\s+banget|penuh\s+cinta|in\s+love)$/i },
  { emoji: '😍', label: 'Naksir', re: /^(?:naksir|kagum|mata\s+love|heart\s+eyes|suka\s+banget)$/i },
  { emoji: '😘', label: 'Cium', re: /^(?:cium|kiss|muach|kecup)$/i },
  { emoji: '🤗', label: 'Peluk', re: /^(?:peluk|hug|pelukan|rangkul)$/i },
  { emoji: '😉', label: 'Kedip', re: /^(?:kedip|wink|genit)$/i },
  { emoji: '😳', label: 'Malu', re: /^(?:malu|blush|kaget\s+malu|tersipu)$/i },
  { emoji: '😎', label: 'Keren', re: /^(?:keren|cool|kacamata\s+hitam|santai|kece)$/i },
  { emoji: '🤔', label: 'Mikir', re: /^(?:mikir|berpikir|think|thinking|bertanya)$/i },
  { emoji: '😕', label: 'Bingung', re: /^(?:bingung|confused|heran)$/i },
  { emoji: '😮', label: 'Kaget', re: /^(?:kaget|terkejut|syok|wow|shock)$/i },
  { emoji: '😱', label: 'Panik', re: /^(?:panik|takut|scream|horor)$/i },
  { emoji: '😡', label: 'Marah', re: /^(?:marah|angry|kesal|emosi|geram|ngamuk)$/i },
  { emoji: '😤', label: 'Kesal', re: /^(?:jengkel|sebel|dengus|bete)$/i },
  { emoji: '😅', label: 'Keringat', re: /^(?:keringat|gugup|awkward|senyum\s+kecut|lega)$/i },
  { emoji: '😬', label: 'Canggung', re: /^(?:canggung|ringis|meringis|waduh)$/i },
  { emoji: '🙄', label: 'Males', re: /^(?:males|malas|eye\s+roll|capek\s+deh)$/i },
  { emoji: '😩', label: 'Capek', re: /^(?:capek|lelah|tired|penat|cape)$/i },
  { emoji: '😪', label: 'Ngantuk', re: /^(?:ngantuk|sleepy|mengantuk)$/i },
  { emoji: '😴', label: 'Tidur', re: /^(?:tidur|sleep|bobo)$/i },
  { emoji: '🤒', label: 'Sakit', re: /^(?:sakit|sick|demam)$/i },
  { emoji: '😵', label: 'Pusing', re: /^(?:pusing|dizzy|mumet)$/i },
  { emoji: '👍', label: 'Jempol', re: /^(?:jempol|mantap|sip|bagus|thumbs\s+up|good|like|oke\s+jempol)$/i },
  { emoji: '👎', label: 'Jempol bawah', re: /^(?:jempol\s+bawah|jelek|thumbs\s+down|dislike)$/i },
  { emoji: '👌', label: 'Oke', re: /^(?:oke|ok|mantul|setuju)$/i },
  { emoji: '🙏', label: 'Doa / Makasih', re: /^(?:doa|berdoa|terima\s+kasih|makasih|maaf|mohon\s+maaf|namaste|pray|thanks|thank\s+you)$/i },
  { emoji: '👏', label: 'Tepuk tangan', re: /^(?:tepuk\s+tangan|applause|prok|clap)$/i },
  { emoji: '👋', label: 'Dadah', re: /^(?:dadah|lambai|wave|bye|halo\s+tangan)$/i },
  { emoji: '✌️', label: 'Peace', re: /^(?:peace|damai|dua\s+jari|v)$/i },
  { emoji: '🤝', label: 'Salim / Deal', re: /^(?:jabat\s+tangan|salim|deal|sepakat|handshake)$/i },
  { emoji: '💪', label: 'Semangat', re: /^(?:semangat|otot|kuat|strong|gas)$/i },
  { emoji: '🔥', label: 'Api', re: /^(?:api|fire|panas|menyala|hot|keren\s+banget)$/i },
  { emoji: '⭐', label: 'Bintang', re: /^(?:bintang|star)$/i },
  { emoji: '✨', label: 'Kilau', re: /^(?:kilau|sparkle|sparkles|berkilau|kinclong)$/i },
  { emoji: '🎉', label: 'Pesta', re: /^(?:pesta|party|selamat|hore|confetti)$/i },
  { emoji: '🎂', label: 'Kue', re: /^(?:kue|ulang\s+tahun|ultah|birthday|cake)$/i },
  { emoji: '🎁', label: 'Kado', re: /^(?:kado|hadiah|gift)$/i },
  { emoji: '☕', label: 'Kopi', re: /^(?:kopi|coffee|ngopi)$/i },
  { emoji: '🍗', label: 'Ayam', re: /^(?:ayam|chicken|ayam\s+goreng)$/i },
  { emoji: '🍚', label: 'Nasi', re: /^(?:nasi|rice|makan\s+nasi)$/i },
  { emoji: '🍜', label: 'Mie', re: /^(?:mie|mi|bakmie|ramen|indomie)$/i },
  { emoji: '🍕', label: 'Pizza', re: /^(?:pizza)$/i },
  { emoji: '💰', label: 'Uang', re: /^(?:uang|duit|money|cuan|bayar)$/i },
  { emoji: '✅', label: 'Centang', re: /^(?:centang|ceklis|check|cek|done|benar)$/i },
  { emoji: '❌', label: 'Silang', re: /^(?:silang|salah|x|cross)$/i },
  { emoji: '⚠️', label: 'Peringatan', re: /^(?:peringatan|warning|awas|hati\s+hati)$/i },
  { emoji: '⏰', label: 'Jam', re: /^(?:jam|alarm|waktu|clock)$/i },
  { emoji: '🏠', label: 'Rumah', re: /^(?:rumah|home|house)$/i },
  { emoji: '🚗', label: 'Mobil', re: /^(?:mobil|car)$/i },
  { emoji: '🏍️', label: 'Motor', re: /^(?:motor|sepeda\s+motor)$/i },
  { emoji: '📱', label: 'HP', re: /^(?:hp|handphone|telepon|ponsel|phone)$/i },
  { emoji: '🌹', label: 'Mawar', re: /^(?:mawar|bunga|rose|flower)$/i },
  { emoji: '🌙', label: 'Bulan', re: /^(?:bulan|moon|malam)$/i },
  { emoji: '☀️', label: 'Matahari', re: /^(?:matahari|sun|pagi|cerah)$/i },
  { emoji: '🌧️', label: 'Hujan', re: /^(?:hujan|rain)$/i },
  { emoji: '⚡', label: 'Petir', re: /^(?:petir|listrik|kilat|lightning)$/i },
  { emoji: '🐱', label: 'Kucing', re: /^(?:kucing|cat)$/i },
  { emoji: '🐶', label: 'Anjing', re: /^(?:anjing|dog)$/i },
  { emoji: '🫡', label: 'Hormat', re: /^(?:hormat|siap|salute|siap\s+laksanakan)$/i },
  { emoji: '🤣', label: 'Ketawa guling', re: /^(?:ketawa\s+guling|guling\s+guling)$/i },
  { emoji: '🤫', label: 'Diam', re: /^(?:ssst|rahasia|diam|shh|shush)$/i },
  { emoji: '🤩', label: 'Terpesona', re: /^(?:terpesona|star\s+struck|keren\s+parah)$/i },
  { emoji: '🥳', label: 'Hore', re: /^(?:rayakan|yeay|hooray|pesta\s+senang)$/i }
];

const EMOJI_WORD_RE = '(?:emoji|emot|emote|emmet|emet|emo|emotikon|emoticon|imoji)';
const ADD_VERB_RE = '(?:tambahkan|tambah|kasih|beri|masukkan|taruh|pasang|pakai|sisipkan|add|insert|put)';
const SYM_PREFIX_RE = '(?:simbol|tanda\\s+baca|tanda)';

function resolveSymbolPhrase(raw) {
  const s = String(raw || '').toLowerCase().trim().replace(/[,.\s!?…]+$/g, '');
  if (!s) return null;
  for (const def of SYMBOL_DEFS) {
    if (def.re.test(s)) return def;
  }
  return null;
}

function resolveEmojiPhrase(raw) {
  const s = String(raw || '').toLowerCase().trim().replace(/[,.\s!?…]+$/g, '').replace(/\s+/g, ' ');
  if (!s) return null;
  for (const def of EMOJI_DEFS) {
    if (def.re.test(s)) return def;
  }
  return null;
}

/**
 * Deteksi perintah standalone untuk menambahkan simbol atau emoji
 * (mis. "tambahkan titik", "tambah garis dua", "tambahkan emoji senyum", "Tambahkan Emmet menangis.").
 */
function parseSymbolOrEmojiInsert(rawText, isDictating = false) {
  const cand = normalizeControlCandidate(rawText);
  if (!cand) return null;
  const low = cand.toLowerCase();

  // 1) Eksplisit emoji: "tambahkan emoji senyum", "emot menangis", "Tambahkan Emmet menangis."
  const emojiWithVerb = low.match(new RegExp(`^${ADD_VERB_RE}\\s+${EMOJI_WORD_RE}\\s+(.+)$`, 'i'));
  if (emojiWithVerb && emojiWithVerb[1]) {
    const found = resolveEmojiPhrase(emojiWithVerb[1]);
    if (found) {
      return { type: 'dictation_append', text: found.emoji, isEmoji: true, label: `Emoji ${found.label}` };
    }
    return { type: 'dictation_emoji_unknown', target: emojiWithVerb[1].trim(), label: 'Emoji tak dikenal' };
  }
  const emojiBare = low.match(new RegExp(`^${EMOJI_WORD_RE}\\s+(.+)$`, 'i'));
  if (emojiBare && emojiBare[1]) {
    const found = resolveEmojiPhrase(emojiBare[1]);
    if (found) {
      return { type: 'dictation_append', text: found.emoji, isEmoji: true, label: `Emoji ${found.label}` };
    }
  }

  // 2) Eksplisit simbol dengan kata kerja: "tambahkan titik", "tambah koma", "kasih tanda seru", "tambahkan simbol garis dua"
  const symWithVerb = low.match(new RegExp(`^${ADD_VERB_RE}\\s+(?:${SYM_PREFIX_RE}\\s+)?(.+)$`, 'i'));
  if (symWithVerb && symWithVerb[1]) {
    const rawSym = symWithVerb[1].trim();
    const hasExplicitSymWord = new RegExp(`^${SYM_PREFIX_RE}\\s+`, 'i').test(low.replace(new RegExp(`^${ADD_VERB_RE}\\s+`, 'i'), ''));
    const found = resolveSymbolPhrase(rawSym);
    // Hindari "tambahkan dan" kecuali user menyebut "simbol dan"
    if (found && !(rawSym === 'dan' && !hasExplicitSymWord)) {
      return {
        type: 'dictation_append',
        text: found.text,
        isPunctuation: found.key !== 'spasi',
        isRawSpace: found.key === 'spasi',
        label: found.label
      };
    }
    // Cek bila "tanda <sesuatu>" sudah masuk di rawSym (mis. "tambahkan tanda seru")
    if (hasExplicitSymWord) {
      const withTanda = resolveSymbolPhrase(`tanda ${rawSym}`);
      if (withTanda) {
        return {
          type: 'dictation_append',
          text: withTanda.text,
          isPunctuation: true,
          isRawSpace: false,
          label: withTanda.label
        };
      }
    }
  }

  // 3) "simbol <nama>" standalone
  const symPref = low.match(/^simbol\s+(.+)$/i);
  if (symPref && symPref[1]) {
    const found = resolveSymbolPhrase(symPref[1]);
    if (found) {
      return {
        type: 'dictation_append',
        text: found.text,
        isPunctuation: found.key !== 'spasi',
        isRawSpace: found.key === 'spasi',
        label: found.label
      };
    }
  }

  // 4) Nama simbol langsung standalone (di mode dikte: semua simbol; di luar dikte: yang tidak ambigu)
  const direct = resolveSymbolPhrase(low);
  if (direct && (isDictating || ['titik', 'koma', 'tanda_tanya', 'tanda_seru', 'titik_dua', 'titik_koma', 'garis_dua', 'garis_miring'].includes(direct.key))) {
    return {
      type: 'dictation_append',
      text: direct.text,
      isPunctuation: direct.key !== 'spasi',
      isRawSpace: direct.key === 'spasi',
      label: direct.label
    };
  }

  return null;
}

/**
 * Ubah perintah emoji / simbol yang tercampur dalam SATU kalimat panjang dari Whisper!
 * Contoh nyata:
 *   "Bayarnya nanti pake kris. Tambahkan Emmet menangis. Tambahkan emot senyum."
 *   -> "Bayarnya nanti pake kris. 😭 😊"
 *   "halo semua tambahkan koma apa kabar tambahkan tanda tanya"
 *   -> "halo semua, apa kabar?"
 */
function replaceInlineVoiceDirectives(text) {
  let s = String(text || '');
  if (!s) return s;

  // Emoji inline (mis. ". Tambahkan Emmet menangis." -> ". 😭")
  const inlineEmojiRe = new RegExp(
    `(?:^|(?<=[\\s.,!?]))${ADD_VERB_RE}\\s+${EMOJI_WORD_RE}\\s+([a-zA-Z]+(?:\\s+[a-zA-Z]+){0,2})[.!?…]*`,
    'gi'
  );
  s = s.replace(inlineEmojiRe, (full, phrase) => {
    const words = String(phrase || '').trim().split(/\s+/).filter(Boolean);
    for (let len = words.length; len >= 1; len--) {
      const cand = words.slice(0, len).join(' ');
      const found = resolveEmojiPhrase(cand);
      if (found) {
        const rest = words.slice(len).join(' ');
        return rest ? `${found.emoji} ${rest}` : found.emoji;
      }
    }
    return full;
  });

  // Simbol inline (mis. "tambahkan titik", "tambah koma", "tambahkan garis dua", "kasih tanda seru")
  const inlineSymRe = new RegExp(
    `\\s*${ADD_VERB_RE}\\s+(?:(?:simbol|tanda\\s+baca)\\s+)?(tanda\\s+tanya|tanda\\s+seru|titik\\s+dua|titik\\s+koma|titik\\s+tiga|garis\\s+miring\\s+dua|garis\\s+dua|garis\\s+miring|garis\\s+bawah|sama\\s+dengan|tanda\\s+kutip|kutip\\s+satu|kutip\\s+dua|buka\\s+kurung|tutup\\s+kurung|tanda\\s+hubung|tanda\\s+pagar|tanda\\s+bintang|tanda\\s+tambah|tanda\\s+kurang|tanda\\s+at|back\\s*slash|double\\s+slash|question\\s+mark|exclamation\\s+mark|full\\s+stop|underscore|titik|koma|strip|minus|plus|persen|pagar|bintang|dolar|kutip|kurung|spasi)[.!?…]*`,
    'gi'
  );
  s = s.replace(inlineSymRe, (full, symPhrase) => {
    const found = resolveSymbolPhrase(symPhrase);
    if (!found) return full;
    return found.text;
  });

  return s
    .replace(/\s+([,.;:?!])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const NUMBER_WORD_MAP = {
  a: 1, one: 1, satu: 1, se: 1,
  two: 2, dua: 2,
  three: 3, tiga: 3,
  four: 4, empat: 4,
  five: 5, lima: 5,
  six: 6, enam: 6,
  seven: 7, tujuh: 7,
  eight: 8, delapan: 8,
  nine: 9, sembilan: 9,
  ten: 10, sepuluh: 10
};

function parseEditCount(raw, fallback = 1, max = 50) {
  if (!raw) return fallback;
  const s = String(raw).toLowerCase().trim();
  if (NUMBER_WORD_MAP[s] !== undefined) return Math.min(max, NUMBER_WORD_MAP[s]);
  const n = Number(s);
  if (Number.isFinite(n) && n > 0) return Math.min(max, Math.round(n));
  return fallback;
}

/**
 * Bersihkan teks dikte dengan menjaga sapaan, tanda baca, dan huruf kapital alami.
 * Tetap mempertahankan koreksi Whisper khusus dari docs/architecture.md ("komen, github" -> "commit GitHub").
 */
function cleanDictationText(rawText) {
  let s = String(rawText || '').replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s
    .replace(/\b(?:komen|komit)[,\s]+(git\s*hub|github)\b/gi, 'commit GitHub')
    .replace(/\bgit\s+hub\b/gi, 'GitHub')
    .replace(/\s+([,.;:?!])/g, '$1')
    .trim();
  return s;
}

/**
 * Buang tanda baca & filler sopan ringan di ujung khusus untuk pencocokan perintah kontrol dikte
 * (mis. "Stop.", "Hapus dua kata, dong.", "Selesai ya!"). Tidak dipakai untuk teks dikte literal!
 */
function normalizeControlCandidate(rawText) {
  return String(rawText || '')
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/^(?:hei|hey|justice(?:\s+ai|\s+king)?)[,\s]+/i, '')
    .replace(/[,.\s!?…]+$/g, '')
    .replace(/\s+(?:ya|dong|lah|deh|dulu|tolong|please)$/i, '')
    .replace(/[,.\s!?…]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Cek apakah ucapan berupa perintah hapus / edit teks / baris baru.
 * Saat `isDictating = true`, juga mendukung shorthand alami seperti "hapus", "batalin", "hapus itu".
 */
function parseEditCommand(rawText, isDictating = false) {
  const cand = normalizeControlCandidate(rawText);
  if (!cand) return null;
  const low = cand.toLowerCase();

  // Baris baru / paragraf baru
  if (/^(?:paragraf\s+baru|enter\s+dua\s+kali|enter\s+2\s*kali|dua\s+baris\s+baru|new\s+paragraph)$/i.test(low)) {
    return { type: 'dictation_newline', count: 2, label: 'Paragraf Baru' };
  }
  if (/^(?:baris\s+baru|enter\s+baru|ganti\s+baris|turun\s+baris|baris\s+selanjutnya|baris\s+berikutnya|new\s+line|newline|line\s+break)$/i.test(low)) {
    return { type: 'dictation_newline', count: 1, label: 'Baris Baru' };
  }

  // Hapus semua teks / kosongkan pesan
  if (isDictating && /^(?:(?:hapus|apus|delete|clear|bersihkan|kosongkan)\s+(?:semua(?:nya)?(?:\s+(?:teks|tulisan|pesan|kata|huruf|chat|draf|draft))?|all|everything|text|message|pesan(?:nya)?|tulisan(?:nya)?|draf(?:nya)?|draft)|kosongkan|bersihkan)$/i.test(low)) {
    return { type: 'dictation_delete', unit: 'all', count: 1, label: 'Hapus Semua' };
  }
  if (!isDictating && /^(?:(?:hapus|apus|delete|clear|bersihkan|kosongkan)\s+(?:semua\s+(?:teks|tulisan|pesan|chat|draf|draft)|pesan(?:nya)?|tulisan(?:nya)?|draf(?:nya)?|draft|text|message)|kosongkan\s+(?:pesan|chat|kolom|teks|draf|draft)|clear\s+(?:all\s+)?(?:text|message|draft))$/i.test(low)) {
    return { type: 'dictation_delete', unit: 'all', count: 1, label: 'Hapus Semua' };
  }

  // Hapus kalimat / yang tadi / barusan
  const sentMatch = low.match(/^(?:hapus|apus|delete|remove|buang)(?:\s+(satu|dua|tiga|empat|lima|one|two|three|four|five|\d{1,2}))?\s+(?:kalimat|sentence|kalimatnya)(?:\s+(?:terakhir|barusan|tadi|sebelumnya|itu|ini))?$/i);
  if (sentMatch) {
    const count = parseEditCount(sentMatch[1], 1, 10);
    return { type: 'dictation_delete', unit: 'sentence', count, label: count > 1 ? `Hapus ${count} kalimat` : 'Hapus kalimat' };
  }
  if (/^(?:(?:hapus|apus|buang|delete|remove)\s+(?:yang\s+(?:tadi|barusan(?:\s+aku\s+(?:tulis|ketik|bilang))?|terakhir)|barusan|tadi(?:\s+itu)?|kalimat\s+(?:tadi|barusan)|terakhir|last(?:\s+(?:line|chunk|phrase|one))?)|scratch\s+that|batalin(?:\s+yang\s+tadi)?|ulang\s+(?:yang\s+tadi|barusan))$/i.test(low)) {
    return { type: 'dictation_delete', unit: 'chunk', count: 1, label: 'Hapus yang tadi' };
  }

  // Hapus emoji / emot terakhir
  const emojiDel = low.match(new RegExp(`^(?:hapus|apus|delete|remove|buang)(?:\\s+(se|satu|dua|tiga|empat|lima|\\d{1,2}))?\\s+${EMOJI_WORD_RE}(?:nya)?(?:\\s+(?:terakhir|barusan|tadi|belakang))?$`, 'i'));
  if (emojiDel) {
    const count = parseEditCount(emojiDel[1], 1, 20);
    return { type: 'dictation_delete', unit: 'emoji', count, label: count > 1 ? `Hapus ${count} emoji` : 'Hapus emoji' };
  }

  // Hapus simbol / tanda baca generik ("hapus simbol", "hapus tanda baca", "hapus dua simbol")
  const symGenDel = low.match(/^(?:hapus|apus|delete|remove|buang)(?:\s+(se|satu|dua|tiga|empat|lima|\d{1,2}))?\s+(?:simbol|simbolnya|tanda\s+baca(?:nya)?|symbol|symbols|punctuation)(?:\s+(?:terakhir|barusan|tadi|belakang))?$/i);
  if (symGenDel) {
    const count = parseEditCount(symGenDel[1], 1, 20);
    return { type: 'dictation_delete', unit: 'symbol', count, label: count > 1 ? `Hapus ${count} simbol` : 'Hapus simbol' };
  }

  // Hapus simbol spesifik ("hapus titik", "hapus koma", "hapus garis dua", "hapus tanda seru", "hapus titik dua", dll.)
  const symSpecDel = low.match(/^(?:hapus|apus|delete|remove|buang)\s+(?:simbol\s+)?(.+?)(?:\s+(?:terakhir|barusan|tadi|belakang|itu|ini|nya))?$/i);
  if (symSpecDel && symSpecDel[1]) {
    const symKeyClean = symSpecDel[1].replace(/(?:nya)$/i, '').trim();
    const symDef = resolveSymbolPhrase(symSpecDel[1]) || resolveSymbolPhrase(symKeyClean);
    if (symDef) {
      return {
        type: 'dictation_delete',
        unit: 'symbol_exact',
        symbolKey: symDef.key,
        count: 1,
        label: `Hapus ${symDef.label.toLowerCase()}`
      };
    }
  }

  // Hapus N huruf / karakter (backspace)
  if (/^(?:back\s*space|bakspes)(?:\s+(satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|one|two|three|four|five|\d{1,2})\s*(?:kali|x)?)?$/i.test(low)) {
    const bm = low.match(/^(?:back\s*space|bakspes)(?:\s+(\w+))?/i);
    const count = parseEditCount(bm && bm[1], 1, 50);
    return { type: 'dictation_delete', unit: 'char', count, label: count > 1 ? `Hapus ${count} huruf` : 'Hapus huruf' };
  }
  const charMatch = low.match(/^(?:hapus|apus|delete|remove)(?:\s+(se|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2}))?\s*(?:huruf|karakter|hurufnya|karakternya|letter|letters|char|chars|character|characters)(?:\s+(?:terakhir|barusan|tadi|belakang))?$/i);
  if (charMatch) {
    const count = parseEditCount(charMatch[1], 1, 50);
    return { type: 'dictation_delete', unit: 'char', count, label: count > 1 ? `Hapus ${count} huruf` : 'Hapus huruf' };
  }

  // Hapus N kata
  const wordMatch = low.match(/^(?:hapus|apus|delete|remove)(?:\s+(se|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|one|two|three|four|five|six|seven|eight|nine|ten|\d{1,2}))?\s*(?:kata|katanya|word|words)(?:\s+(?:terakhir|barusan|tadi|belakang))?$/i);
  if (wordMatch) {
    const count = parseEditCount(wordMatch[1], 1, 50);
    return { type: 'dictation_delete', unit: 'word', count, label: count > 1 ? `Hapus ${count} kata` : 'Hapus kata' };
  }

  // Shorthand khusus saat sedang dikte aktif: "hapus" / "hapus satu" / "hapus dua" -> hapus kata!
  if (isDictating) {
    const shortDel = low.match(/^(?:hapus|apus)(?:\s+(satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|\d{1,2}))?(?:\s+(?:terakhir|barusan|tadi|itu))?$/i);
    if (shortDel) {
      const count = parseEditCount(shortDel[1], 1, 20);
      return { type: 'dictation_delete', unit: 'word', count, label: count > 1 ? `Hapus ${count} kata` : 'Hapus kata' };
    }
    if (/^(?:undo|urungkan)$/i.test(low)) {
      return { type: 'dictation_delete', unit: 'chunk', count: 1, allowCtrlZFallback: true, label: 'Undo' };
    }
  }

  return null;
}

/**
 * Parse perintah kontrol yang dikenali saat mode dikte sedang aktif.
 * Jika bukan perintah kontrol, kembalikan { type: 'dictation_append', text } apa adanya (presisi!).
 */
function parseDictationControl(rawText) {
  const original = String(rawText || '').trim();
  if (!original) return null;

  const cand = normalizeControlCandidate(original);
  const low = cand.toLowerCase();

  // 1. Darurat stop asisten
  if (/^(?:stop\s+asisten|berhenti\s+asisten|halt|abort|batalkan\s+semua|cancel\s+all)$/i.test(low)) {
    return { type: 'stop', label: 'Berhenti' };
  }

  // 2. Berhenti menulis / keluar mode dikte (HARUS standalone agar kalimat "stop di minimarket" tetap diketik!)
  if (/^(?:stop|setop|stopp|berhenti|brenti|brhenti|selesai|cukup|udah|sudah|done|finish|finished|stop\s+(?:menulis|nulis|ketik|mengetik|dikte|typing|writing|dictating|dictation)|berhenti\s+(?:menulis|nulis|ketik|mengetik|dikte)|selesai\s+(?:menulis|nulis|ketik|mengetik|dikte)|cukup\s+(?:menulis|nulis|ketik|mengetik|dikte)|udah\s+(?:selesai\s+)?(?:nulis|menulis|ketik|mengetik)|sudah\s+(?:selesai\s+)?(?:nulis|menulis|ketik|mengetik)|end\s+dictation|done\s+(?:typing|writing))$/i.test(low)) {
    return { type: 'dictation_stop', label: 'Berhenti menulis' };
  }

  // 3. Kirim pesan langsung & otomatis keluar dari mode dikte
  if (/^(?:kirim|kirim\s+pesan(?:nya)?|kirim\s+sekarang|oke\s+kirim|send|send\s+(?:it|message|now)|tekan\s+kirim|pencet\s+kirim|klik\s+kirim)$/i.test(low)) {
    return { type: 'press_send', stopDictationAfter: true, label: 'Kirim Pesan' };
  }

  // 4. Perintah edit / hapus / baris baru
  const edit = parseEditCommand(original, true);
  if (edit) return edit;

  // 5. Perintah tambah emoji & simbol / tanda baca (standalone maupun bertema "tambahkan ...")
  const ins = parseSymbolOrEmojiInsert(original, true);
  if (ins) return ins;

  // 6. Jika pengguna lupa sudah dalam mode dikte dan berkata "tulis" saja -> abaikan secara halus
  if (/^(?:tulis|ketik|dikte|mulai\s+(?:menulis|nulis|ketik|dikte)|mode\s+(?:tulis|menulis|dikte))$/i.test(low)) {
    return { type: 'dictation_noop', label: 'Menulis…' };
  }

  // 7. Selain perintah di atas, KETIK apa adanya — sambil mengubah perintah emoji/simbol inline!
  const cleaned = replaceInlineVoiceDirectives(cleanDictationText(original));
  if (!cleaned) return null;
  return { type: 'dictation_append', text: cleaned, label: 'Menulis…' };
}

/**
 * Parse pemicu mulai menulis/dikte (standalone maupun inline "tulis <pesan>"),
 * serta satu-kali kirim ("tulis <pesan> dan kirim") tanpa merusak kata "halo/tolong/ya/?" di isi pesan.
 */
function parseInlineDictationStart(rawText) {
  const s = String(rawText || '')
    .trim()
    .replace(/^(?:hei|hey|tolong|mohon|bisa|please|can you|could you|justice(?:\s+ai|\s+king)?)[,\s]+/i, '')
    .trim();
  if (!s) return null;

  const noEnd = s.replace(/[.!?…]+$/g, '').trim();
  const low = noEnd.toLowerCase();

  // Pemicu stop eksplisit walau di luar mode dikte
  if (/^(?:stop\s+(?:menulis|nulis|ketik|mengetik|dikte|typing|writing|dictating|dictation)|berhenti\s+(?:menulis|nulis|ketik|mengetik|dikte)|selesai\s+(?:menulis|nulis|ketik|mengetik|dikte)|end\s+dictation)$/i.test(low)) {
    return { type: 'dictation_stop', label: 'Berhenti menulis' };
  }

  // Pemicu masuk mode dikte tanpa teks awal ("tulis", "mulai menulis", "mode dikte", dll.)
  if (/^(?:tulis|ketik|dikte|tulis\s+dulu|mulai\s+(?:tulis|menulis|nulis|ketik|mengetik|dikte)|mode\s+(?:tulis|menulis|nulis|ketik|mengetik|dikte)|start\s+(?:typing|writing|dictating|dictation)|dictation\s+mode)$/i.test(low)) {
    return { type: 'dictation_start', text: '', continuous: true, label: 'Menulis…' };
  }

  // Jangan rampas perintah eksplisit "tulis/ketik di kolom search ..." (milik wa_search!)
  if (/^(?:ketik|tulis|type)[,\s]+(?:di\s+)?(?:kolom\s+|kotak\s+|bilah\s+)?(?:search|pencarian|cari)\b/i.test(s)) {
    return null;
  }

  // Ekstrak isi setelah "tulis" / "ketik" / "type" tanpa membuang tanda baca/sapaan di dalam isi!
  const lead = s.match(/^(?:ketik|type|tulis|mulai\s+(?:tulis|menulis|nulis))[,\s]+(?:di\s+(?:kolom\s+|bilah\s+)?(?:chat|pesan)\s+)?([\s\S]+)$/i);
  if (!lead || !lead[1]) return null;

  let body = lead[1].trim();
  // Buang tanda kutip pembungkus simetris jika ada
  if ((body.startsWith('"') && body.endsWith('"')) || (body.startsWith('“') && body.endsWith('”'))) {
    body = body.slice(1, -1).trim();
  }
  if (!body) {
    return { type: 'dictation_start', text: '', continuous: true, label: 'Menulis…' };
  }

  // Kasus one-shot: "tulis <pesan> dan kirim" -> ketik, kirim, JANGAN tetap di mode dikte!
  const sendMatch = body.match(/^([\s\S]+?)[,\s]+(?:dan\s+|lalu\s+|terus\s+|kemudian\s+)?(?:kirim(?:kan)?|send|enter|submit|tekan\s+(?:enter|kirim))[.!?…]*$/i);
  if (sendMatch && sendMatch[1].trim()) {
    const cleanPayload = cleanDictationText(sendMatch[1].replace(/,\s+/g, ' ').replace(/[,\s]+$/g, ''));
    if (cleanPayload) {
      return {
        type: 'type',
        text: cleanPayload,
        send: true,
        continuous: false,
        target: 'composer',
        label: 'Ketik & Kirim'
      };
    }
  }

  // Kasus langsung berhenti di akhir kalimat: "tulis <pesan> stop menulis"
  const stopEndMatch = body.match(/^([\s\S]+?)[,\s]+(?:stop|berhenti|selesai)\s+(?:menulis|nulis|ketik|mengetik|dikte)[.!?…]*$/i);
  if (stopEndMatch && stopEndMatch[1].trim()) {
    const cleanPayload = cleanDictationText(stopEndMatch[1]);
    if (cleanPayload) {
      return {
        type: 'type',
        text: cleanPayload,
        send: false,
        continuous: false,
        target: 'composer',
        label: 'Ketik Teks'
      };
    }
  }

  // Default: mulai mode dikte berkelanjutan & langsung ketik potongan pertama!
  const cleaned = replaceInlineVoiceDirectives(cleanDictationText(body));
  if (!cleaned) {
    return { type: 'dictation_start', text: '', continuous: true, label: 'Menulis…' };
  }
  return {
    type: 'dictation_start',
    text: cleaned,
    continuous: true,
    target: 'composer',
    label: 'Menulis…'
  };
}

/**
 * Format potongan teks baru agar spasi & tanda baca selalu rapi saat disambung ke buffer sebelumnya.
 */
function formatChunkToAppend(prevBuffer, rawChunk, opts = {}) {
  const prev = String(prevBuffer || '');
  const chunk = opts.isRawSpace ? ' ' : String(rawChunk || '');
  if (!chunk) return '';
  if (opts.isRawSpace) return ' ';
  if (!prev) return chunk;

  const lastChar = prev[prev.length - 1];
  const startsWithNoSpacePunct = /^[,.;:?!)\]}”…]/.test(chunk);
  const startsWithWs = /^\s/.test(chunk);
  const prevEndsWithWsOrOpen = /[\s([{“"']$/.test(lastChar);

  if (opts.isPunctuation || startsWithNoSpacePunct || startsWithWs || prevEndsWithWsOrOpen) {
    return chunk;
  }
  return ' ' + chunk;
}

/**
 * Hitung penghapusan N kata dari ujung buffer riwayat.
 */
function computeWordDelete(buffer, count = 1) {
  let cur = String(buffer || '');
  let deletedWords = 0;
  let fallbackCtrlBackspaces = 0;
  const n = Math.max(1, Math.min(50, Number(count) || 1));

  for (let i = 0; i < n; i++) {
    if (!cur.length) {
      fallbackCtrlBackspaces++;
      continue;
    }
    if (/^[ \t]+$/.test(cur)) {
      cur = '';
      deletedWords++;
      continue;
    }
    const m = cur.match(/(?:[ \t]*[^\s]+|\r?\n)[ \t]*$/);
    if (m && m[0].length > 0) {
      cur = cur.slice(0, cur.length - m[0].length);
      deletedWords++;
    } else {
      cur = '';
      deletedWords++;
    }
  }

  return {
    nextBuffer: cur,
    backspaces: countGraphemes(String(buffer || '').slice(cur.length)),
    trimTracked: String(buffer || '').length - cur.length,
    deletedWords,
    fallbackCtrlBackspaces
  };
}

/**
 * Hitung penghapusan N kalimat dari ujung buffer riwayat (berpatokan pada . ! ? \n).
 */
function computeSentenceDelete(buffer, count = 1) {
  let cur = String(buffer || '');
  let deletedSentences = 0;
  let fallbackUndo = 0;
  const n = Math.max(1, Math.min(10, Number(count) || 1));

  for (let i = 0; i < n; i++) {
    if (!cur.length) {
      fallbackUndo++;
      continue;
    }
    // Buang spasi/tanda baca penutup di paling akhir agar kita mundur ke batas kalimat SEBELUMNYA
    const trimmed = cur.replace(/[ \t]+$/, '');
    if (!trimmed) {
      cur = '';
      deletedSentences++;
      continue;
    }
    const withoutFinalDelim = trimmed.replace(/[.!?…]+$/, '');
    let cutIdx = -1;
    for (let j = withoutFinalDelim.length - 1; j >= 0; j--) {
      const ch = withoutFinalDelim[j];
      if (ch === '.' || ch === '!' || ch === '?' || ch === '\n') {
        cutIdx = j;
        break;
      }
    }
    if (cutIdx === -1) {
      cur = '';
    } else {
      cur = withoutFinalDelim.slice(0, cutIdx + 1);
    }
    deletedSentences++;
  }

  return {
    nextBuffer: cur,
    backspaces: countGraphemes(String(buffer || '').slice(cur.length)),
    trimTracked: String(buffer || '').length - cur.length,
    deletedSentences,
    fallbackUndo
  };
}

class DictationController {
  constructor(opts = {}) {
    this.idleTimeoutMs = Number(opts.idleTimeoutMs) || 10 * 60 * 1000;
    this.reset();
  }

  reset() {
    this.active = false;
    this.startedAt = 0;
    this.lastActivityAt = 0;
    this.hwnd = 0;
    this.processName = '';
    this.windowTitle = '';
    this.profileId = 'default';
    this.isWa = false;
    this.isMediaPreview = false;
    this.chunks = []; // invariant: buffer === chunks.join('')
  }

  get buffer() {
    return this.chunks.join('');
  }

  isChatProfile(profileId = this.profileId) {
    return CHAT_PROFILES.has(String(profileId || '').toLowerCase());
  }

  isExpired(nowMs = Date.now()) {
    return this.active && this.idleTimeoutMs > 0 && (nowMs - this.lastActivityAt) > this.idleTimeoutMs;
  }

  start(meta = {}, nowMs = Date.now()) {
    this.active = true;
    this.startedAt = nowMs;
    this.lastActivityAt = nowMs;
    this.hwnd = Number(meta.hwnd) || 0;
    this.processName = String(meta.processName || '');
    this.windowTitle = String(meta.windowTitle || '');
    this.profileId = String(meta.profileId || 'default');
    this.isWa = Boolean(meta.isWa || this.profileId === 'whatsapp');
    this.isMediaPreview = Boolean(meta.isMediaPreview);
    this.chunks = [];
    return this.getStatus();
  }

  touch(nowMs = Date.now()) {
    this.lastActivityAt = nowMs;
  }

  stop() {
    const prevChars = this.buffer.length;
    const prevChunks = this.chunks.length;
    this.reset();
    return { stopped: true, prevChars, prevChunks };
  }

  planAppend(rawChunk, opts = {}) {
    return formatChunkToAppend(this.buffer, rawChunk, opts);
  }

  recordAppended(typedText, nowMs = Date.now()) {
    const t = String(typedText || '');
    if (t) this.chunks.push(t);
    this.lastActivityAt = nowMs;
  }

  trimTailChars(charCount) {
    let remaining = Math.max(0, Math.round(Number(charCount) || 0));
    while (remaining > 0 && this.chunks.length > 0) {
      const last = this.chunks[this.chunks.length - 1];
      if (last.length <= remaining) {
        remaining -= last.length;
        this.chunks.pop();
      } else {
        this.chunks[this.chunks.length - 1] = last.slice(0, last.length - remaining);
        remaining = 0;
      }
    }
    this.lastActivityAt = Date.now();
    return this.buffer;
  }

  planDelete(unit, count = 1, opts = {}) {
    const cur = this.buffer;
    if (unit === 'all') {
      return { unit: 'all', clearAll: true, backspaces: 0, trimTracked: 0, fallbackCtrlBackspaces: 0, fallbackCtrlZ: false, prevBuffer: cur };
    }
    if (unit === 'symbol_exact') {
      const def = SYMBOL_BY_KEY.get(opts.symbolKey || '') || null;
      const tokens = def ? def.delTokens : [];
      if (cur.length > 0 && tokens.length > 0) {
        const trailingWsMatch = cur.match(/[ \t]*$/);
        const wsLen = trailingWsMatch ? trailingWsMatch[0].length : 0;
        const body = cur.slice(0, cur.length - wsLen);
        for (const tok of tokens) {
          if (body.endsWith(tok)) {
            const slice = cur.slice(body.length - tok.length);
            return {
              unit: 'symbol_exact',
              clearAll: false,
              backspaces: countGraphemes(slice),
              trimTracked: slice.length,
              fallbackCtrlBackspaces: 0,
              fallbackCtrlZ: false,
              matchedToken: tok
            };
          }
        }
        return {
          unit: 'symbol_exact',
          clearAll: false,
          notFound: true,
          backspaces: 0,
          trimTracked: 0,
          fallbackCtrlBackspaces: 0,
          fallbackCtrlZ: false,
          expected: def ? def.label : ''
        };
      }
      // Di luar buffer / teks manual sebelumnya -> hapus sesuai panjang token utama (mis. 1 backspace untuk titik/koma/seru)
      const fallbackBs = (def && def.text && def.text.length === 1) ? 1 : (def?.key === 'garis_dua' ? 2 : 1);
      return { unit: 'symbol_exact', clearAll: false, backspaces: fallbackBs, trimTracked: 0, fallbackCtrlBackspaces: 0, fallbackCtrlZ: false };
    }
    if (unit === 'symbol') {
      const n = Math.max(1, Math.min(20, Number(count) || 1));
      if (cur.length > 0) {
        const graphs = splitGraphemes(cur);
        let idx = graphs.length - 1;
        let removed = 0;
        const isSym = (g) => /^[^\p{L}\p{N}\s]$/u.test(g) || /^[\p{P}\p{S}]$/u.test(g);
        while (idx >= 0 && removed < n) {
          while (idx >= 0 && /^[ \t]$/.test(graphs[idx])) idx--;
          if (idx >= 0 && isSym(graphs[idx])) {
            idx--;
            removed++;
          } else {
            break;
          }
        }
        if (removed > 0) {
          const keptStr = graphs.slice(0, idx + 1).join('');
          const delStr = cur.slice(keptStr.length);
          return {
            unit: 'symbol',
            clearAll: false,
            backspaces: countGraphemes(delStr),
            trimTracked: delStr.length,
            fallbackCtrlBackspaces: 0,
            fallbackCtrlZ: false
          };
        }
        return { unit: 'symbol', clearAll: false, notFound: true, backspaces: 0, trimTracked: 0, fallbackCtrlBackspaces: 0, fallbackCtrlZ: false, expected: 'simbol' };
      }
      return { unit: 'symbol', clearAll: false, backspaces: n, trimTracked: 0, fallbackCtrlBackspaces: 0, fallbackCtrlZ: false };
    }
    if (unit === 'emoji') {
      const n = Math.max(1, Math.min(20, Number(count) || 1));
      if (cur.length > 0) {
        const graphs = splitGraphemes(cur);
        let idx = graphs.length - 1;
        let removed = 0;
        const isEmoji = (g) => /\p{Extended_Pictographic}/u.test(g);
        while (idx >= 0 && removed < n) {
          while (idx >= 0 && /^[ \t]$/.test(graphs[idx])) idx--;
          if (idx >= 0 && isEmoji(graphs[idx])) {
            idx--;
            removed++;
          } else {
            break;
          }
        }
        if (removed > 0) {
          // Rapikan spasi/tab tepat sebelum emoji yang dihapus (jangan hapus newline!)
          while (idx >= 0 && /^[ \t]$/.test(graphs[idx])) idx--;
          const keptStr = graphs.slice(0, idx + 1).join('');
          const delStr = cur.slice(keptStr.length);
          return {
            unit: 'emoji',
            clearAll: false,
            backspaces: countGraphemes(delStr),
            trimTracked: delStr.length,
            fallbackCtrlBackspaces: 0,
            fallbackCtrlZ: false
          };
        }
        return { unit: 'emoji', clearAll: false, notFound: true, backspaces: 0, trimTracked: 0, fallbackCtrlBackspaces: 0, fallbackCtrlZ: false, expected: 'emoji' };
      }
      return { unit: 'emoji', clearAll: false, backspaces: n, trimTracked: 0, fallbackCtrlBackspaces: 0, fallbackCtrlZ: false };
    }
    if (unit === 'char') {
      const n = Math.max(1, Math.min(50, Number(count) || 1));
      if (cur.length > 0) {
        const graphs = splitGraphemes(cur);
        const take = Math.min(n, graphs.length);
        const delStr = graphs.slice(graphs.length - take).join('');
        return { unit: 'char', clearAll: false, backspaces: n, trimTracked: delStr.length, fallbackCtrlBackspaces: 0, fallbackCtrlZ: false };
      }
      return { unit: 'char', clearAll: false, backspaces: n, trimTracked: 0, fallbackCtrlBackspaces: 0, fallbackCtrlZ: false };
    }
    if (unit === 'word') {
      const plan = computeWordDelete(cur, count);
      return {
        unit: 'word',
        clearAll: false,
        backspaces: plan.backspaces,
        trimTracked: plan.trimTracked,
        fallbackCtrlBackspaces: plan.fallbackCtrlBackspaces,
        fallbackCtrlZ: false
      };
    }
    if (unit === 'chunk') {
      if (this.chunks.length > 0) {
        const last = this.chunks[this.chunks.length - 1];
        return {
          unit: 'chunk',
          clearAll: false,
          backspaces: countGraphemes(last),
          trimTracked: last.length,
          fallbackCtrlBackspaces: 0,
          fallbackCtrlZ: false,
          poppedChunk: last
        };
      }
      return { unit: 'chunk', clearAll: false, backspaces: 0, trimTracked: 0, fallbackCtrlBackspaces: 0, fallbackCtrlZ: true };
    }
    if (unit === 'sentence') {
      const plan = computeSentenceDelete(cur, count);
      return {
        unit: 'sentence',
        clearAll: false,
        backspaces: plan.backspaces,
        trimTracked: plan.trimTracked,
        fallbackCtrlBackspaces: 0,
        fallbackCtrlZ: plan.fallbackUndo > 0 && plan.backspaces === 0
      };
    }
    return { unit: 'char', clearAll: false, backspaces: 1, trimTracked: Math.min(1, cur.length), fallbackCtrlBackspaces: 0, fallbackCtrlZ: false };
  }

  getStatus() {
    return {
      active: this.active,
      profileId: this.profileId,
      hwnd: this.hwnd,
      isWa: this.isWa,
      isMediaPreview: this.isMediaPreview,
      chunkCount: this.chunks.length,
      charCount: this.buffer.length
    };
  }
}

module.exports = {
  DictationController,
  cleanDictationText,
  normalizeControlCandidate,
  parseEditCommand,
  parseDictationControl,
  parseInlineDictationStart,
  parseSymbolOrEmojiInsert,
  replaceInlineVoiceDirectives,
  resolveSymbolPhrase,
  resolveEmojiPhrase,
  splitGraphemes,
  countGraphemes,
  formatChunkToAppend,
  computeWordDelete,
  computeSentenceDelete,
  parseEditCount,
  SYMBOL_DEFS,
  EMOJI_DEFS,
  CHAT_PROFILES
};
