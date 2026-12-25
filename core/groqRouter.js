/**
 * Justice King — Groq Free-Tier Universal Intent Router (core/groqRouter.js)
 *
 * Menggantikan tambal-sulam regex satu per satu:
 * - Memakai `GROQ_API_KEY` yang sudah ada di `.env` ($0 Free Tier, 0 MB RAM laptop Intel N100).
 * - Dipanggil HANYA saat perintah cepat lokal 0ms tidak langsung cocok.
 * - Mengembalikan 1 aksi JSON terstruktur dari ~12 primitive tools, atau `{"action":"ignore"}`
 *   bila ucapan tersebut adalah suara video YouTube / narasi / storytelling / dialog non-perintah!
 * - Eksekusi OS, UIA, OCR, dan SafetyGate tetap 100% LOKAL.
 */
'use strict';

const config = require('../config');
const { APP_MAP, resolveAppSpec, resolveWaContact } = require('./grammar');
const { extractJsonObject, parseCooldownMs } = require('./visionGrounder');

const DEFAULT_PRIMARY_MODEL = 'openai/gpt-oss-120b';
const DEFAULT_FALLBACK_MODELS = ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
const modelCooldowns = new Map();
let lastRouterMeta = {
  model: null,
  fallbackUsed: false,
  latencyMs: 0,
  updatedAt: 0,
  lastError: null
};

const SYSTEM_PROMPT_CORE = `Kamu adalah Intent Router cepat & super pintar untuk asisten desktop Windows bernama "Justice King" (Bahasa Indonesia & Inggris).
Tugasmu mengubah ucapan pengguna menjadi SATU objek JSON aksi yang paling tepat berdasarkan aplikasi yang sedang aktif.

ATURAN KRUSIAL PEMISAH SUARA YOUTUBE / VIDEO:
- Jika speakerActive=true DAN ucapan tampak seperti potongan narasi video YouTube, storytelling, dialog film, podcast, lirik lagu, berita, komentar panjang, atau kalimat acak -> WAJIB kembalikan {"action":"ignore"}.
- Jika speakerActive=false (tidak ada audio video/speaker yang terdengar), JANGAN mengabaikan perintah pengguna! Berusahalah memahami maksud perintah meskipun bahasa santai/campuran ID+EN/typo Whisper.
- Hanya kembalikan {"action":"ignore"} saat speakerActive=false bila ucapan benar-benar gumaman/potongan kata tak bermakna sama sekali.

DAFTAR AKSI JSON INTI (pilih satu saja):
1. {"action":"ignore"}
2. {"action":"media_toggle"}  -> jeda/pause/play/stop/lanjutkan video atau musik (YouTube/Spotify)
3. {"action":"go_back"}       -> keluar dari video, close video, tutup video, balik ke beranda, kembali
4. {"action":"scroll","direction":"down|up","zone":"default|list|main|comments","notches":5}
   - zone "list": daftar kontak/nomor/grup WA (panel kiri), sidebar, folder, playlist, channel
   - zone "main": isi percakapan/chat WA (panel kanan), editor, feed utama
   - zone "comments": area komentar YouTube
   - zone "default": area utama aplikasi aktif (DI WHATSAPP default = daftar kontak kiri!)
5. {"action":"click_center","button":"left|right","count":1}
6. {"action":"semantic_click","target":"teks tombol, nama tab, menu, atau deskripsi ikon di layar"}
   - Gunakan ini untuk SEMUA tombol/ikon/menu di SEMUA aplikasi (termasuk ikon tanpa teks seperti "tombol kirim", "ikon pengaturan/gear", "ikon garis tiga menu", "tombol tutup X", "tab extensions", "tombol simpan", dll.)! Sistem lokal akan otomatis mencarinya lewat Cache -> UIA -> OCR -> Vision.
7. {"action":"press_key","combo":"k|m|f|t|i|c|l|j|left|right|up|down|shift+.|shift+,|shift+n|shift+p|ctrl+t|ctrl+w|ctrl+tab|ctrl+shift+tab|ctrl+f|ctrl+r|ctrl+z|return|escape","repeat":1}
8. {"action":"type","text":"isi teks bersih TANPA kata tulis/ketik/dan kirim","send":true|false}
   - Default WA: HANYA mengetik di bilah tulis pesan (chat composer), JANGAN pernah ke kotak Search!
   - Jika pengguna meminta "... dan kirim" / "... lalu enter" / "... terus submit", set "send":true dan HAPUS kata "tulis"/"ketik"/"dan kirim" dari "text"!
8a. {"action":"dictation_start","text":"teks awal opsional"} -> mulai mode dikte berkelanjutan (tetap menulis sampai user bilang stop/kirim)
8a2. {"action":"dictation_stop"} -> berhenti menulis / keluar dari mode dikte
8a3. {"action":"dictation_delete","unit":"char|word|chunk|sentence|all","count":1} -> hapus huruf/kata/kalimat/yang tadi/semua teks di kolom chat
8a4. {"action":"dictation_newline","count":1} -> baris baru (Shift+Enter di chat) atau paragraf baru (count=2)
8b. {"action":"press_send"} -> tekan tombol kirim / kirim pesan di bilah chat aktif (aman: TIDAK menekan enter di kotak search!)
11. {"action":"open_app","app":"youtube|youtube_music|whatsapp|antigravity|terminal|powershell|cmd|camera|explorer|notepad|calculator|settings|chrome|edge|browser|spotify|telegram|vscode|discord|instagram|tiktok|facebook|twitter|github|gmail|netflix|chatgpt|canva|google|maps|drive|word|excel|powerpoint|paint|store|taskmgr|snip|photos|clock|zoom|steam|capcut|vlc|outlook|control_panel|blender|spss|smadav|life_observer|this_pc|recycle_bin"}
12. {"action":"window_control","op":"minimize|maximize|close|focus","app":""}
13. {"action":"dashboard_open"} | {"action":"dashboard_close"} | {"action":"stop_assistant"} | {"action":"quit_app"} | {"action":"mode_set","mode":"live|dry-run"}
    - "quit_app" = matikan / nonaktifkan / tutup diri Justice King sendiri (beda dari stop_assistant yang hanya jeda aksi!)
14. {"action":"memory_save","text":"isi"}
15. {"action":"reply","text":"jawaban sangat singkat maks 1 kalimat Bahasa Indonesia"} -> bila speakerActive=false dan ucapan adalah pertanyaan umum yang jelas (bukan perintah desktop, bukan gumaman), jawab singkat & langsung di "text" tanpa bertele-tele.
16. {"action":"sequence","steps":[<aksi1>,<aksi2>,...]} -> HANYA bila pengguna meminta 2-6 langkah berurutan sekaligus dalam 1 kalimat (mis. buka WA -> cari Grace -> tulis pesan, atau buka YouTube -> cari channel terbaru -> play). Setiap item memakai format aksi yang sama. Dilarang pakai "sequence" untuk 1 perintah tunggal atau suara video!`;

const PROMPT_BLOCK_YT = `
AKSI KHUSUS YOUTUBE:
9. {"action":"youtube_search_inline","query":"kata kunci"}
9b. {"action":"youtube_open_channel","channel":"nama atau @handle channel"} -> buka/masuk ke halaman channel YouTube
9c. {"action":"youtube_open_video","title":"judul video","index":1,"latest":false} -> cari & klik video berdasarkan judul ATAU urutan (index 1=pertama, latest=true untuk terbaru)
9d. {"action":"youtube_combo","channel":"nama","latest":true,"videoIndex":0,"videoTitle":"","searchQuery":""} -> rangkaian 1-kalimat buka channel lalu putar/cari video
9e. {"action":"youtube_channel_tab","tab":"beranda|video|shorts|live|playlist|postingan|komunitas"} -> klik tab halaman channel
9f. {"action":"youtube_sort","order":"latest|popular|oldest"} -> urutkan video channel
9g. {"action":"youtube_speed","speed":"Normal|0.5x|1.25x|1.5x|2x"} -> atur kecepatan putar YouTube
9h. {"action":"youtube_skip_ad"} -> klik tombol lewati iklan YouTube
9i. {"action":"youtube_topic","topic":"nama chip topik Beranda"} -> klik chip topik YouTube (Podcast, Game, dll.)
9j. {"action":"youtube_video_action","op":"like|dislike|save|share|description|comments|comment_write|comment_submit","text":""} -> aksi video/komentar
9k. {"action":"youtube_add_alias","channel":"nama channel","alias":"panggilan pendek"} -> tambah alias channel di DB lokal
9l. {"action":"youtube_scan_subscriptions"} -> pindai ulang daftar subscription YouTube
10. {"action":"youtube_quality","quality":"1080p|720p|480p|360p|2160p|auto"}
10b. {"action":"youtube_menu"}  -> klik tombol garis tiga / menu sidebar kiri atas YouTube
10c. {"action":"youtube_nav","target":"Beranda|Shorts|Subscriptions|History|Watch later|Liked videos|Playlists|Downloads|Settings"}`;

const PROMPT_BLOCK_WA = `
AKSI KHUSUS WHATSAPP:
10d. {"action":"wa_nav","section":"chats|calls|status|channels|communities|archived|settings","target":"nama orang opsional bila buka status orang tertentu"}
10e. {"action":"wa_status_step","direction":"next|prev"} | {"action":"wa_status_pause"} | {"action":"wa_status_close"}
10f. {"action":"wa_open_chat","contact":"nama atau nomor"} -> klik langsung nama kontak/grup di daftar kiri WA (TANPA Ctrl+F!)
10g. {"action":"wa_search","query":"nama/nomor/teks","send":false} -> KHUSUS WhatsApp saja (DILARANG di YouTube!). HANYA pakai bila user EKSPLISIT menyebut "search"/"cari"/"pencarian" di WA!
10h. {"action":"wa_send_message","contact":"nama atau nomor","text":"isi pesan"} -> klik kontak di daftar kiri lalu ketik & kirim pesan WA
10i. {"action":"wa_message_action","op":"reply|reply_privately|message_sender|react|copy|forward|pin|edit|ask_meta_ai|star|select|info|report|delete","target":"teks/pengirim pesan opsional (kosong = pesan terakhir)","fromBottomIndex":1,"emoji":"nama/simbol emoji bila op=react","text":"teks balasan/edit opsional","send":false,"deleteScope":"me|everyone|"}`;

const PROMPT_BLOCK_CANVA = `
AKSI KHUSUS CANVA:
16. {"action":"canva_adjust","metric":"saturation|brightness|contrast|highlights|shadows|whites|blacks|vibrance|temperature|tint|sharpness|clarity|vignette|blur|fade","value":40} atau {"delta":15|-15} atau {"reset":true}
  - {"action":"canva_opacity","value":50} atau {"delta":-20}
  - {"action":"canva_position","tab":"layers|arrange","op":"top|middle|bottom|left|center|right|forward|backward|front|back|tidy","field":"width|height|x|y|rotate","value":0}
  - {"action":"canva_panel","panel":"templates|elements|text|brand|uploads|tools|projects|apps|edit|adjust|filters|effects|position|layers|arrange|transparency|animate|crop|flip|border|resize|file|share|notes|timer|spacing"}
  - {"action":"canva_flip","direction":"horizontal|vertical"} | {"action":"canva_zoom","op":"fit|in|out"} atau {"value":100}
  - {"action":"canva_text_effect","effect":"none|shadow|lift|hollow|splice|outline|echo|glitch|neon|background|curve"}
  - {"action":"canva_spacing","field":"letter|line","value":50}
  - {"action":"canva_search_elements","query":"nama elemen","category":"photos|graphics|shapes|videos|audio|frames|stickers"}
  - {"action":"canva_pick_element","index":1} | {"action":"canva_switch_tab","target":"nama/urutan"} | {"action":"canva_list_tabs"} | {"action":"canva_new_tab"}
  - {"action":"canva_mode","mode":"editing|commenting|viewing"}`;

const PROMPT_BLOCK_EXPLORER = `
AKSI KHUSUS FILE EXPLORER & KIRIM FILE/GAMBAR KE WA/TELEGRAM:
17. {"action":"file_open_folder","folder":"Downloads|Pictures|Documents|Desktop|Videos|Music|nama folder"}
  - {"action":"file_select","target":"nama file/gambar/folder","kind":"image|doc|file|dir|any"} -> pilih (single-click!)
  - {"action":"file_share","file":"opsional nama file"} -> klik tombol Share / Bagikan asli di File Explorer
  - {"action":"file_send_to_app","targetApp":"whatsapp|telegram|share","fileQuery":"opsional nama file/gambar","kind":"image|doc|file|dir|any","recipient":"nama kontak, alias redi, atau nomor telepon 08.../+62..."}`;

const PROMPT_BLOCK_AG = `
AKSI KHUSUS ANTIGRAVITY:
18. {"action":"ag_nav","target":"new_conversation|automations|plugins|settings|new_project|customize_sidebar|overview|more_actions|review"}
  - {"action":"ag_open_conversation","target":"nama percakapan di sidebar kiri"}
  - {"action":"ag_open_project","target":"nama proyek di sidebar kiri"}
  - {"action":"ag_new_conversation_in_project","target":"nama proyek"}
  - {"action":"ag_focus_input"} | {"action":"ag_composer_action","op":"add_context|select_model|permissions|voice_memo|voice_mode|cancel"}
  - {"action":"ag_select_model","model":"claude opus|claude sonnet|gemini helium|gemini carbon|gemini neon|gemini hydrogen|orchestrator|...","effort":"low|medium|high|xhigh|"}
  - {"action":"ag_message_action","op":"copy|fork|good|bad|undo"}
  - {"action":"ag_send_prompt","text":"isi prompt bersih","send":true|false}`;

const SYSTEM_PROMPT_FOOTER = `
CONTOH:
- "eh stopin dulu videonya" (YouTube) -> {"action":"media_toggle"}
- "keluar dari videonya" / "balik ke beranda" (YouTube) -> {"action":"go_back"}
- "geser lagi" / "scroll lagi" -> {"action":"scroll","direction":"down","zone":"default","notches":5}
- "tulis commit github dan kirim" -> {"action":"type","text":"commit GitHub","send":true}
- "pencet status dong" (WhatsApp) -> {"action":"wa_nav","section":"status"}
- "buka wa readi" / "buka chat redi" -> {"action":"wa_open_chat","contact":"redii_rm"}
- "open anti graffiti" -> {"action":"open_app","app":"antigravity"}
- "putar video tentang belajar python" -> {"action":"semantic_click","target":"belajar python"}
- "hari ini kita bakal bahas kenapa karakter anime ini paling kuat di tahun 2026" -> {"action":"ignore"}

Jawab HANYA JSON valid tanpa teks tambahan.`;

const SYSTEM_PROMPT = [
  SYSTEM_PROMPT_CORE,
  PROMPT_BLOCK_YT,
  PROMPT_BLOCK_WA,
  PROMPT_BLOCK_CANVA,
  PROMPT_BLOCK_EXPLORER,
  PROMPT_BLOCK_AG,
  SYSTEM_PROMPT_FOOTER
].join('\n');

function buildSystemPrompt(profileId = 'default', text = '') {
  const pid = String(profileId || 'default').toLowerCase();
  const low = String(text || '').toLowerCase();
  const blocks = [SYSTEM_PROMPT_CORE];
  const wantAll = !pid || pid === 'default' || pid === 'browser';

  const needYt = wantAll || pid === 'youtube' || pid === 'youtube_shorts' || /\b(?:youtube|yt|video|channel|shorts?|subscribe|playlist|iklan|resolusi|1080|720)\b/.test(low);
  const needWa = wantAll || pid === 'whatsapp' || pid === 'explorer' || pid === 'desktop' || /\b(?:wa|whatsapp|chat|status|balas|reply|react|reaksi|forward|teruskan|kirim|pesan)\b/.test(low);
  const needCanva = wantAll || pid === 'canva' || /\b(?:canva|saturasi|brightness|kontras|opacity|transparansi|elemen|layer|posisi|flip|efek|tab)\b/.test(low);
  const needExplorer = wantAll || pid === 'explorer' || pid === 'desktop' || pid === 'whatsapp' || /\b(?:folder|file|gambar|foto|dokumen|downloads?|pictures?|documents?|bagikan|share)\b/.test(low);
  const needAg = wantAll || pid === 'antigravity' || /\b(?:antigravity|anti\s*grafiti|model|claude|gemini|proyek|project|percakapan|plugin|automations?|prompt)\b/.test(low);

  if (needYt) blocks.push(PROMPT_BLOCK_YT);
  if (needWa) blocks.push(PROMPT_BLOCK_WA);
  if (needCanva) blocks.push(PROMPT_BLOCK_CANVA);
  if (needExplorer) blocks.push(PROMPT_BLOCK_EXPLORER);
  if (needAg) blocks.push(PROMPT_BLOCK_AG);
  blocks.push(SYSTEM_PROMPT_FOOTER);
  return blocks.join('\n');
}

function extractLoudMediaOverride(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  // 1) Wake word + perintah stop/pause/jeda/play/mute di MANA SAJA dalam transkrip campuran video+user
  //    (aman: tidak akan terpicu oleh narator YouTube yang berkata "bus stop" atau "jangan stop belajar"!)
  const wakeTail = s.match(/(?:^|[\s,.!?])(?:justice|jastis|hei|hey|tolong|eh)\s*,?\s+(stop(?:in|p)?|stob|setop|istop|pause?|paus|pouse|paws|paos|jeda(?:h)?|berhenti|hentikan|matikan\s+video(?:nya)?|tahan\s+video(?:nya)?)(?:\s+(?:dulu|sebentar|bentar|video(?:nya)?|lagu(?:nya)?|it))*\s*[.!?]*$/i);
  if (wakeTail) {
    return { type: 'media_toggle', label: 'Play / Pause', via: 'wake-override' };
  }
  // 2) Frasa eksplisit "stop/pause/jeda (dulu) videonya" di akhir ucapan campuran
  const explicitVideo = s.match(/(?:^|[\s,.!?])(?:stop(?:in|p)?|stob|setop|pause?|paus|pouse|jeda(?:h)?|hentikan|tahan)\s+(?:dulu\s+|sebentar\s+|bentar\s+)?(?:video(?:nya)?|videone|lagu(?:nya)?|musik(?:nya)?|youtube(?:nya)?)\s*[.!?]*$/i);
  if (explicitVideo) {
    return { type: 'media_toggle', label: 'Play / Pause', via: 'explicit-video-override' };
  }
  // 3) Perintah pendek terisolasi (termasuk typo Whisper saat berisik: paus/pouse/stob/setop/pos/jedah)
  const cleanShort = s.replace(/^[.,!?\s]+|[.,!?\s]+$/g, '').replace(/^(?:eh|oke?|ya|dah|nah)\s+/i, '').trim();
  if (/^(?:stop(?:in|p)?|stob|setop|istop|shtop|pause?|paus|pouse|paws|paos|pausee|pos|jeda(?:h)?|jedda|berhenti|hentikan)(?:\s+(?:dulu|sebentar|bentar|it|now|sementara))?$/i.test(cleanShort)) {
    return { type: 'media_toggle', label: 'Play / Pause', via: 'short-override' };
  }
  return null;
}

function isLikelyStorytelling(text, speakerActive = false) {
  const s = String(text || '').trim();
  if (!s) return true;
  // Jangan pernah buang ucapan bila mengandung override stop/pause/jeda eksplisit!
  if (extractLoudMediaOverride(s)) return false;
  const words = s.split(/\s+/).filter(Boolean);
  const hasCommandLead = /^(?:hei|hey|justice|tolong|bisa|buka|open|tutup|close|keluar|balik|kembali|scroll|skrol|scrol|geser|gulir|turun|naik|klik|click|pencet|tekan|pilih|putar|play|pause|jeda|stop|hentikan|berhenti|selesai|bisukan|mute|layar|fullscreen|subtitle|maju|mundur|percepat|perlambat|volume|cari|search|tulis|ketik|type|dikte|mulai|mode|hapus|apus|delete|baris|paragraf|lewati|skip|kualitas|resolusi|ingat|kecilkan|minimize|perbesar|maximize|tab|zoom|undo|refresh|reload|berapa|jam|hari|tanggal|siapa|apa)/i.test(s);

  // Ucapan narasi panjang (video YouTube / storytelling) tanpa awalan perintah
  if (words.length >= 10 && !hasCommandLead) return true;
  if (speakerActive && words.length >= 7 && !hasCommandLead) return true;
  if (speakerActive && /(?:\bguys\b|\bteman-teman\b|\bkembali lagi di\b|\bdi video kali ini\b|\bjangan lupa subscribe\b|\blike and subscribe\b|\bmenurut gue\b|\bceritanya\b)/i.test(s)) {
    return true;
  }
  return false;
}

function mapRouterJsonToAction(parsed, context = {}) {
  if (!parsed || typeof parsed !== 'object') return null;
  const act = String(parsed.action || '').toLowerCase().trim();

  if (act === 'ignore') return { kind: 'ignore' };
  if (act === 'media_toggle') return { kind: 'action', action: { type: 'media_toggle', label: 'Play / Pause' } };
  if (act === 'go_back') return { kind: 'action', action: { type: 'go_back', label: 'Kembali' } };
  if (act === 'dashboard_open') return { kind: 'action', action: { type: 'dashboard_open', label: 'Buka Dashboard' } };
  if (act === 'dashboard_close') return { kind: 'action', action: { type: 'dashboard_close', label: 'Tutup Dashboard' } };
  if (act === 'stop_assistant') return { kind: 'action', action: { type: 'stop', label: 'Berhenti' } };
  if (act === 'quit_app') return { kind: 'action', action: { type: 'quit_app', label: 'Mematikan…' } };
  if (act === 'mode_set') {
    const mode = parsed.mode === 'dry-run' ? 'dry-run' : 'live';
    return { kind: 'action', action: { type: 'mode_set', mode, label: mode === 'dry-run' ? 'Mode Dry-Run' : 'Mode Live' } };
  }
  if (act === 'scroll') {
    const dir = parsed.direction === 'up' ? 'up' : 'down';
    const zone = ['default', 'list', 'main', 'comments'].includes(parsed.zone) ? parsed.zone : (context.lastScrollZone || 'default');
    const notches = Math.min(15, Math.max(1, Number(parsed.notches) || 5));
    return {
      kind: 'action',
      action: {
        type: 'scroll',
        direction: dir,
        zone,
        notches,
        deltaY: dir === 'down' ? -notches * 120 : notches * 120,
        label: `Scroll ${dir === 'down' ? 'bawah' : 'atas'}`
      }
    };
  }
  if (act === 'click_center') {
    return {
      kind: 'action',
      action: {
        type: 'click_center',
        button: parsed.button === 'right' ? 'right' : 'left',
        count: Math.min(2, Math.max(1, Number(parsed.count) || 1)),
        label: 'Klik'
      }
    };
  }
  if (act === 'semantic_click' && parsed.target) {
    return {
      kind: 'action',
      action: {
        type: 'semantic_click',
        target: String(parsed.target).trim().slice(0, 80),
        preferOcr: true,
        label: `Klik "${String(parsed.target).trim().slice(0, 20)}"`
      }
    };
  }
  if (act === 'press_key' && parsed.combo) {
    return {
      kind: 'action',
      action: {
        type: 'press_key',
        combo: String(parsed.combo).toLowerCase().trim(),
        repeat: Math.min(6, Math.max(1, Number(parsed.repeat) || 1)),
        label: `Tekan ${String(parsed.combo).slice(0, 14)}`
      }
    };
  }
  if (act === 'type' && parsed.text) {
    const cleanTxt = String(parsed.text)
      .replace(/^(?:tulis|ketik|type)[,\s]+/i, '')
      .replace(/[,\s]+(?:dan\s+|lalu\s+|terus\s+)?(?:kirim(?:kan)?|send|submit)$/i, '')
      .trim()
      .slice(0, 1000);
    if (cleanTxt) {
      return {
        kind: 'action',
        action: {
          type: 'type',
          text: cleanTxt,
          send: Boolean(parsed.send),
          target: 'composer',
          label: parsed.send ? 'Ketik & Kirim' : 'Ketik Teks'
        }
      };
    }
  }
  if (act === 'press_send') {
    return { kind: 'action', action: { type: 'press_send', label: 'Kirim Pesan' } };
  }
  if (act === 'dictation_start') {
    return {
      kind: 'action',
      action: {
        type: 'dictation_start',
        text: parsed.text ? String(parsed.text).trim().slice(0, 1000) : '',
        continuous: true,
        target: 'composer',
        label: 'Menulis…'
      }
    };
  }
  if (act === 'dictation_stop') {
    return { kind: 'action', action: { type: 'dictation_stop', label: 'Berhenti menulis' } };
  }
  if (act === 'dictation_delete') {
    const unit = ['char', 'word', 'chunk', 'sentence', 'all'].includes(parsed.unit) ? parsed.unit : 'word';
    const count = Math.max(1, Math.min(50, Number(parsed.count) || 1));
    return { kind: 'action', action: { type: 'dictation_delete', unit, count, label: `Hapus ${unit}` } };
  }
  if (act === 'dictation_newline') {
    const count = Math.max(1, Math.min(3, Number(parsed.count) || 1));
    return { kind: 'action', action: { type: 'dictation_newline', count, label: count > 1 ? 'Paragraf Baru' : 'Baris Baru' } };
  }
  if (act === 'wa_search' && parsed.query) {
    const mapped = resolveWaContact(String(parsed.query).trim());
    const q = (mapped.searchQuery || String(parsed.query).trim()).slice(0, 120);
    return {
      kind: 'action',
      action: {
        type: 'wa_search',
        query: q,
        send: Boolean(parsed.send),
        label: `Search "${(mapped.label || q).slice(0, 18)}"`
      }
    };
  }
  if (act === 'youtube_search_inline' && parsed.query) {
    return { kind: 'action', action: { type: 'youtube_search_inline', query: String(parsed.query).slice(0, 120), label: 'Cari YouTube' } };
  }
  if (act === 'youtube_open_channel' && parsed.channel) {
    const ch = String(parsed.channel).trim().slice(0, 80);
    return { kind: 'action', action: { type: 'youtube_open_channel', channel: ch, label: `Channel "${ch.slice(0, 18)}"` } };
  }
  if (act === 'youtube_open_video' && (parsed.title || parsed.index || parsed.latest)) {
    const t = parsed.title ? String(parsed.title).trim().slice(0, 120) : '';
    const index = parsed.index ? Math.max(1, Math.min(9, Number(parsed.index))) : 0;
    return { kind: 'action', action: { type: 'youtube_open_video', title: t, index, latest: Boolean(parsed.latest), label: parsed.latest ? 'Video Terbaru' : (index ? `Video #${index}` : `Video "${t.slice(0, 18)}"`) } };
  }
  if (act === 'youtube_combo' && parsed.channel) {
    return { kind: 'action', action: { type: 'youtube_combo', channel: String(parsed.channel).trim().slice(0, 80), tab: parsed.tab || '', searchQuery: parsed.searchQuery || '', videoTitle: parsed.videoTitle || '', videoIndex: Number(parsed.videoIndex) || 0, latest: Boolean(parsed.latest), directUrl: Boolean(parsed.directUrl), label: `Combo "${String(parsed.channel).trim().slice(0, 14)}"` } };
  }
  if (act === 'youtube_channel_tab' && parsed.tab) {
    return { kind: 'action', action: { type: 'youtube_channel_tab', tab: String(parsed.tab).trim().toLowerCase(), label: `Tab ${parsed.tab}` } };
  }
  if (act === 'youtube_sort' && parsed.order) {
    return { kind: 'action', action: { type: 'youtube_sort', order: String(parsed.order).trim().toLowerCase(), label: `Urut ${parsed.order}` } };
  }
  if (act === 'youtube_speed' && parsed.speed) {
    return { kind: 'action', action: { type: 'youtube_speed', speed: String(parsed.speed).trim(), label: `Kecepatan ${parsed.speed}` } };
  }
  if (act === 'youtube_skip_ad') {
    return { kind: 'action', action: { type: 'youtube_skip_ad', label: 'Lewati Iklan' } };
  }
  if (act === 'youtube_topic' && parsed.topic) {
    return { kind: 'action', action: { type: 'youtube_topic', topic: String(parsed.topic).trim().slice(0, 48), label: `Topik ${String(parsed.topic).trim().slice(0, 14)}` } };
  }
  if (act === 'youtube_video_action' && parsed.op) {
    return { kind: 'action', action: { type: 'youtube_video_action', op: String(parsed.op).toLowerCase(), text: parsed.text ? String(parsed.text).trim().slice(0, 500) : '', label: `YT ${parsed.op}` } };
  }
  if (act === 'youtube_add_alias' && parsed.channel && parsed.alias) {
    return { kind: 'action', action: { type: 'youtube_add_alias', channel: String(parsed.channel).trim().slice(0, 80), alias: String(parsed.alias).trim().slice(0, 48), label: `Alias ${String(parsed.alias).trim().slice(0, 14)}` } };
  }
  if (act === 'youtube_scan_subscriptions') {
    return { kind: 'action', action: { type: 'youtube_scan_subscriptions', label: 'Scan Subscription YT' } };
  }
  if (act === 'youtube_quality' && parsed.quality) {
    return { kind: 'action', action: { type: 'youtube_quality', quality: String(parsed.quality).slice(0, 16), label: `Kualitas ${parsed.quality}` } };
  }
  if (act === 'youtube_menu') {
    return { kind: 'action', action: { type: 'youtube_menu', label: 'Menu YouTube' } };
  }
  if (act === 'youtube_nav' && parsed.target) {
    return { kind: 'action', action: { type: 'youtube_nav', target: String(parsed.target).slice(0, 48), label: `Buka ${String(parsed.target).slice(0, 20)}` } };
  }
  if (act === 'wa_nav' && parsed.section) {
    const sec = ['chats', 'calls', 'status', 'channels', 'communities', 'archived', 'settings'].includes(parsed.section) ? parsed.section : 'chats';
    return {
      kind: 'action',
      action: {
        type: 'wa_nav',
        section: sec,
        target: parsed.target ? String(parsed.target).trim().slice(0, 48) : '',
        label: `WA ${sec}`
      }
    };
  }
  if (act === 'wa_status_pause') {
    return { kind: 'action', action: { type: 'wa_status_pause', label: 'Jeda Status' } };
  }
  if (act === 'wa_status_close') {
    return { kind: 'action', action: { type: 'wa_status_close', label: 'Tutup Status' } };
  }
  if (act === 'wa_status_step') {
    const dir = parsed.direction === 'prev' ? 'prev' : 'next';
    return { kind: 'action', action: { type: 'wa_status_step', direction: dir, label: dir === 'next' ? 'Status Berikutnya' : 'Status Sebelumnya' } };
  }
  if (act === 'wa_open_chat' && parsed.contact) {
    const mapped = resolveWaContact(String(parsed.contact).trim());
    return {
      kind: 'action',
      action: {
        type: 'wa_open_chat',
        contact: (mapped.contact || String(parsed.contact).trim()).slice(0, 60),
        altTargets: mapped.alts || [],
        label: `Chat ${(mapped.label || mapped.contact || String(parsed.contact).trim()).slice(0, 18)}`
      }
    };
  }
  if (act === 'wa_send_message' && parsed.contact && parsed.text) {
    const mapped = resolveWaContact(String(parsed.contact).trim());
    return {
      kind: 'action',
      action: {
        type: 'wa_send_message',
        contact: (mapped.contact || String(parsed.contact).trim()).slice(0, 60),
        altTargets: mapped.alts || [],
        text: String(parsed.text).trim().slice(0, 1000),
        label: `Kirim ke ${(mapped.label || mapped.contact || String(parsed.contact).trim()).slice(0, 16)}`
      }
    };
  }
  if (act === 'wa_message_action' && parsed.op) {
    const validOps = ['reply', 'reply_privately', 'message_sender', 'react', 'copy', 'forward', 'pin', 'edit', 'ask_meta_ai', 'star', 'select', 'info', 'report', 'delete'];
    const op = validOps.includes(String(parsed.op).toLowerCase()) ? String(parsed.op).toLowerCase() : null;
    if (op) {
      return {
        kind: 'action',
        action: {
          type: 'wa_message_action',
          op,
          target: parsed.target ? String(parsed.target).trim().slice(0, 80) : '',
          fromBottomIndex: Math.max(1, Math.min(8, Number(parsed.fromBottomIndex) || 1)),
          emoji: parsed.emoji ? String(parsed.emoji).trim().slice(0, 24) : '',
          text: parsed.text ? String(parsed.text).trim().slice(0, 1000) : '',
          send: Boolean(parsed.send),
          deleteScope: ['me', 'everyone'].includes(parsed.deleteScope) ? parsed.deleteScope : '',
          label: `WA ${op}`
        }
      };
    }
  }
  if (act === 'open_app' && parsed.app) {
    const rawApp = String(parsed.app).toLowerCase().trim();
    const spec = APP_MAP[rawApp] || resolveAppSpec(rawApp);
    if (spec) return { kind: 'action', action: { type: 'open_app', app: spec, label: `Buka ${spec.label}` } };
  }
  if (act === 'window_control' && ['minimize', 'maximize', 'close', 'focus'].includes(parsed.op)) {
    const rawApp = parsed.app ? String(parsed.app).toLowerCase().trim() : '';
    const spec = rawApp ? (APP_MAP[rawApp] || resolveAppSpec(rawApp)) : null;
    return {
      kind: 'action',
      action: {
        type: 'window_control',
        op: parsed.op,
        app: spec || null,
        target: spec ? spec.label : 'aktif',
        label: `${parsed.op} ${spec ? spec.label : 'jendela'}`
      }
    };
  }
  if (act === 'memory_save' && parsed.text) {
    return { kind: 'action', action: { type: 'memory_save', category: 'Catatan Pengguna', text: String(parsed.text).slice(0, 200), label: 'Simpan Memori' } };
  }
  if (act === 'canva_adjust') {
    return { kind: 'action', action: { type: 'canva_adjust', metric: parsed.metric, value: parsed.value, delta: parsed.delta, reset: Boolean(parsed.reset), label: parsed.reset ? 'Reset Adjust' : `Adjust ${parsed.metric || ''}` } };
  }
  if (act === 'canva_opacity') {
    return { kind: 'action', action: { type: 'canva_opacity', value: parsed.value, delta: parsed.delta, label: 'Transparansi' } };
  }
  if (act === 'canva_position') {
    return { kind: 'action', action: { type: 'canva_position', tab: parsed.tab, op: parsed.op, field: parsed.field, value: parsed.value, label: 'Posisi Canva' } };
  }
  if (act === 'canva_panel' && parsed.panel) {
    return { kind: 'action', action: { type: 'canva_panel', panel: parsed.panel, label: `Panel ${parsed.panel}` } };
  }
  if (act === 'canva_flip') {
    return { kind: 'action', action: { type: 'canva_flip', direction: parsed.direction || 'horizontal', label: 'Flip Canva' } };
  }
  if (act === 'canva_zoom') {
    return { kind: 'action', action: { type: 'canva_zoom', op: parsed.op, value: parsed.value, label: 'Zoom Canva' } };
  }
  if (act === 'canva_text_effect' && parsed.effect) {
    return { kind: 'action', action: { type: 'canva_text_effect', effect: parsed.effect, label: `Efek ${parsed.effect}` } };
  }
  if (act === 'canva_spacing' && parsed.field) {
    return { kind: 'action', action: { type: 'canva_spacing', field: parsed.field, value: parsed.value, label: `Spacing ${parsed.field}` } };
  }
  if (act === 'canva_search_elements' && parsed.query) {
    return { kind: 'action', action: { type: 'canva_search_elements', query: String(parsed.query).trim().slice(0, 80), category: parsed.category || null, label: `Cari "${String(parsed.query).trim().slice(0, 16)}"` } };
  }
  if (act === 'canva_pick_element') {
    const idx = Math.max(1, Math.min(12, Number(parsed.index) || 1));
    return { kind: 'action', action: { type: 'canva_pick_element', index: idx, label: `Elemen #${idx}` } };
  }
  if (act === 'canva_switch_tab' && parsed.target) {
    return { kind: 'action', action: { type: 'canva_switch_tab', target: String(parsed.target).trim().slice(0, 80), label: `Tab "${String(parsed.target).trim().slice(0, 16)}"` } };
  }
  if (act === 'canva_list_tabs') {
    return { kind: 'action', action: { type: 'canva_list_tabs', label: 'Daftar Tab Canva' } };
  }
  if (act === 'canva_new_tab') {
    return { kind: 'action', action: { type: 'canva_new_tab', label: 'Tab Baru Canva' } };
  }
  if (act === 'canva_mode' && parsed.mode) {
    return { kind: 'action', action: { type: 'canva_mode', mode: parsed.mode, label: `Mode ${parsed.mode}` } };
  }
  if (act === 'file_open_folder' && parsed.folder) {
    return { kind: 'action', action: { type: 'file_open_folder', folder: String(parsed.folder).trim().slice(0, 120), label: `Folder "${String(parsed.folder).trim().slice(0, 16)}"` } };
  }
  if (act === 'file_select' && parsed.target) {
    return { kind: 'action', action: { type: 'file_select', target: String(parsed.target).trim().slice(0, 120), kind: parsed.kind || 'any', label: `Pilih "${String(parsed.target).trim().slice(0, 16)}"` } };
  }
  if (act === 'file_share') {
    return { kind: 'action', action: { type: 'file_share', file: parsed.file ? String(parsed.file).trim().slice(0, 120) : '', kind: parsed.kind || 'any', label: 'Tombol Share' } };
  }
  if (act === 'file_send_to_app') {
    const targetApp = ['whatsapp', 'telegram', 'share'].includes(parsed.targetApp) ? parsed.targetApp : null;
    return {
      kind: 'action',
      action: {
        type: 'file_send_to_app',
        targetApp,
        fileQuery: parsed.fileQuery ? String(parsed.fileQuery).trim().slice(0, 120) : '',
        kind: parsed.kind || 'any',
        recipient: parsed.recipient ? String(parsed.recipient).trim().slice(0, 80) : '',
        label: targetApp === 'telegram' ? 'Kirim ke Telegram' : (targetApp === 'share' ? 'Share File' : 'Kirim ke WA')
      }
    };
  }
  if (act === 'ag_nav' && parsed.target) {
    const allowed = ['new_conversation', 'automations', 'plugins', 'settings', 'new_project', 'customize_sidebar', 'overview', 'more_actions', 'review'];
    const target = String(parsed.target).toLowerCase().trim();
    if (allowed.includes(target)) {
      return { kind: 'action', action: { type: 'ag_nav', target, label: `AG ${target.replace(/_/g, ' ')}` } };
    }
  }
  if (act === 'ag_open_conversation' && parsed.target) {
    return { kind: 'action', action: { type: 'ag_open_conversation', target: String(parsed.target).trim().slice(0, 100), label: `Chat "${String(parsed.target).trim().slice(0, 14)}"` } };
  }
  if (act === 'ag_open_project' && parsed.target) {
    return { kind: 'action', action: { type: 'ag_open_project', target: String(parsed.target).trim().slice(0, 80), label: `Proyek "${String(parsed.target).trim().slice(0, 14)}"` } };
  }
  if (act === 'ag_new_conversation_in_project' && parsed.target) {
    return { kind: 'action', action: { type: 'ag_new_conversation_in_project', target: String(parsed.target).trim().slice(0, 80), label: `Chat Baru ${String(parsed.target).trim().slice(0, 12)}` } };
  }
  if (act === 'ag_focus_input') {
    return { kind: 'action', action: { type: 'ag_focus_input', label: 'Message input' } };
  }
  if (act === 'ag_composer_action' && parsed.op) {
    const allowed = ['add_context', 'select_model', 'permissions', 'voice_memo', 'voice_mode', 'cancel'];
    const op = String(parsed.op).toLowerCase().trim();
    if (allowed.includes(op)) {
      return { kind: 'action', action: { type: 'ag_composer_action', op, label: `AG ${op.replace(/_/g, ' ')}` } };
    }
  }
  if (act === 'ag_select_model') {
    const effortRaw = String(parsed.effort || '').toLowerCase().trim();
    const effort = ['low', 'medium', 'high', 'xhigh'].includes(effortRaw) ? effortRaw : null;
    const model = String(parsed.model || '').trim().slice(0, 80);
    if (model || effort) {
      return { kind: 'action', action: { type: 'ag_select_model', model, effort, label: `Model ${(model || effort).slice(0, 18)}` } };
    }
  }
  if (act === 'ag_message_action' && parsed.op) {
    const allowed = ['copy', 'fork', 'good', 'bad', 'undo'];
    const op = String(parsed.op).toLowerCase().trim();
    if (allowed.includes(op)) {
      return { kind: 'action', action: { type: 'ag_message_action', op, label: `AG ${op}` } };
    }
  }
  if (act === 'ag_send_prompt') {
    return {
      kind: 'action',
      action: {
        type: 'ag_send_prompt',
        text: String(parsed.text || '').trim().slice(0, 1000),
        send: Boolean(parsed.send),
        label: parsed.send ? 'Kirim Prompt AG' : 'Tulis Prompt AG'
      }
    };
  }
  if (act === 'sequence' && Array.isArray(parsed.steps)) {
    if (parsed.steps.length === 0 || parsed.steps.length > 6) return null;
    const mappedSteps = [];
    let curCtx = { ...context };
    for (const rawStep of parsed.steps) {
      if (!rawStep || typeof rawStep !== 'object' || String(rawStep.action || '').toLowerCase() === 'sequence') {
        return null; // Fail-closed: tolak nested sequence / step rusak
      }
      const m = mapRouterJsonToAction(rawStep, curCtx);
      if (!m || m.kind !== 'action' || !m.action) return null;
      let step = { ...m.action };
      if (curCtx.profileId === 'whatsapp' && step.type === 'wa_search' && parsed.steps.length >= 2) {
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
      if (step.type === 'open_app' && step.app?.key) {
        curCtx = { ...curCtx, profileId: step.app.key };
      } else if (step.type === 'wa_open_chat' || step.type === 'wa_nav') {
        curCtx = { ...curCtx, profileId: 'whatsapp' };
      } else if (['youtube_open_channel', 'youtube_combo', 'youtube_search_inline'].includes(step.type)) {
        curCtx = { ...curCtx, profileId: 'youtube' };
      }
      mappedSteps.push(step);
    }
    if (mappedSteps.length === 1) return { kind: 'action', action: mappedSteps[0] };
    return { kind: 'plan', steps: mappedSteps };
  }
  if (act === 'reply' && parsed.text) {
    return { kind: 'chat', reply: String(parsed.text).trim().slice(0, 160) };
  }
  return null;
}

function getRouterModels(overrideModels = null) {
  const raw = Array.isArray(overrideModels) && overrideModels.length
    ? overrideModels
    : [
        config.GROQ_ROUTER_MODEL || DEFAULT_PRIMARY_MODEL,
        ...(Array.isArray(config.GROQ_ROUTER_FALLBACK_MODELS) ? config.GROQ_ROUTER_FALLBACK_MODELS : DEFAULT_FALLBACK_MODELS)
      ];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const m = String(item || '').trim();
    if (!m || seen.has(m)) continue;
    seen.add(m);
    out.push(m);
  }
  return out;
}

function getRouterStatus() {
  const now = Date.now();
  const models = getRouterModels().map((model) => {
    const until = modelCooldowns.get(model) || 0;
    return {
      model,
      available: now >= until,
      cooldownRemainingMs: Math.max(0, until - now)
    };
  });
  return {
    enabled: Boolean(config.GROQ_ROUTER_ENABLED),
    primaryModel: config.GROQ_ROUTER_MODEL || DEFAULT_PRIMARY_MODEL,
    models,
    last: lastRouterMeta
  };
}

function resetRouterCooldowns() {
  modelCooldowns.clear();
  lastRouterMeta = {
    model: null,
    fallbackUsed: false,
    latencyMs: 0,
    updatedAt: 0,
    lastError: null
  };
}

function buildGroqRequestBody(model, userPayload, context = {}) {
  const isGptOss = /^openai\/gpt-oss/i.test(model);
  const sysPrompt = (context && (context.profileId || context.text))
    ? buildSystemPrompt(context.profileId, context.text)
    : SYSTEM_PROMPT;
  const body = {
    model,
    temperature: 0,
    max_tokens: isGptOss ? 450 : 320,
    messages: [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userPayload }
    ]
  };
  if (isGptOss) {
    body.reasoning_effort = 'low';
    body.response_format = { type: 'json_object' };
  }
  return body;
}

async function routeWithGroq(text, context = {}) {
  const apiKey = context.apiKey !== undefined ? context.apiKey : config.GROQ_API_KEY;
  if (!config.GROQ_ROUTER_ENABLED || !apiKey) return null;

  // Guard cepat 0ms untuk storytelling YouTube nyata
  if (isLikelyStorytelling(text, Boolean(context.speakerActive))) {
    return { kind: 'ignore', source: 'storytelling-guard', latencyMs: 0 };
  }

  const startedAt = Date.now();
  const fetchFn = typeof context.fetchImpl === 'function' ? context.fetchImpl : fetch;
  const timeoutMs = Number(context.timeoutMs) > 0 ? Number(context.timeoutMs) : 4500;
  const userPayload = JSON.stringify({
    text: String(text || '').trim(),
    app: context.profileId || 'default',
    windowTitle: String(context.windowTitle || '').slice(0, 80),
    speakerActive: Boolean(context.speakerActive),
    speakerPeak: Number((context.speakerPeak || 0).toFixed(3)),
    lastScrollDir: context.lastScrollDir || null,
    lastScrollZone: context.lastScrollZone || null,
    lastYtSearch: context.lastYtSearch || null
  });

  const models = getRouterModels(context.models);
  const triedErrors = [];

  for (let i = 0; i < models.length; i += 1) {
    const model = models[i];
    const cooldownUntil = modelCooldowns.get(model) || 0;
    if (Date.now() < cooldownUntil) {
      triedErrors.push(`${model}:cooldown`);
      continue;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        signal: controller.signal,
        body: JSON.stringify(buildGroqRequestBody(model, userPayload, { profileId: context.profileId, text }))
      });

      if (res.status === 429) {
        const errBody = await res.text().catch(() => '');
        const waitMs = parseCooldownMs(errBody);
        modelCooldowns.set(model, Date.now() + waitMs);
        triedErrors.push(`${model}:429`);
        continue;
      }

      if (!res.ok) {
        triedErrors.push(`${model}:${res.status}`);
        continue;
      }

      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content || '';
      const parsed = extractJsonObject(content);
      const mapped = mapRouterJsonToAction(parsed, context);
      if (!mapped) {
        triedErrors.push(`${model}:invalid-json`);
        continue;
      }

      const latencyMs = Date.now() - startedAt;
      const fallbackUsed = i > 0;
      lastRouterMeta = {
        model,
        fallbackUsed,
        latencyMs,
        updatedAt: Date.now(),
        lastError: triedErrors.length ? triedErrors.join(', ') : null
      };
      return { ...mapped, source: 'groq-router', model, fallbackUsed, latencyMs };
    } catch (err) {
      triedErrors.push(`${model}:${err && err.name === 'AbortError' ? 'timeout' : 'error'}`);
    } finally {
      clearTimeout(timer);
    }
  }

  lastRouterMeta = {
    model: null,
    fallbackUsed: false,
    latencyMs: Date.now() - startedAt,
    updatedAt: Date.now(),
    lastError: triedErrors.length ? triedErrors.join(', ') : 'no-available-model'
  };
  return null;
}

module.exports = {
  routeWithGroq,
  mapRouterJsonToAction,
  isLikelyStorytelling,
  extractLoudMediaOverride,
  getRouterModels,
  getRouterStatus,
  resetRouterCooldowns,
  buildGroqRequestBody,
  buildSystemPrompt
};
