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
const { APP_MAP } = require('./grammar');

const SYSTEM_PROMPT = `Kamu adalah Intent Router cepat & super pintar untuk asisten desktop Windows bernama "Justice King" (Bahasa Indonesia & Inggris).
Tugasmu mengubah ucapan pengguna menjadi SATU objek JSON aksi yang paling tepat berdasarkan aplikasi yang sedang aktif.

ATURAN KRUSIAL PEMISAH SUARA YOUTUBE / VIDEO:
- Jika speakerActive=true DAN ucapan tampak seperti potongan narasi video YouTube, storytelling, dialog film, podcast, lirik lagu, berita, komentar panjang, atau kalimat acak -> WAJIB kembalikan {"action":"ignore"}.
- Jika speakerActive=false (tidak ada audio video/speaker yang terdengar), JANGAN mengabaikan perintah pengguna! Berusahalah memahami maksud perintah meskipun bahasa santai/campuran ID+EN/typo Whisper.
- Hanya kembalikan {"action":"ignore"} saat speakerActive=false bila ucapan benar-benar gumaman/potongan kata tak bermakna sama sekali.

DAFTAR AKSI JSON YANG VALID (pilih satu saja):
1. {"action":"ignore"}
2. {"action":"media_toggle"}  -> jeda/pause/play/stop/lanjutkan video atau musik (YouTube/Spotify)
3. {"action":"go_back"}       -> keluar dari video, close video, tutup video, balik ke beranda, kembali
4. {"action":"scroll","direction":"down|up","zone":"default|list|main|comments","notches":5}
   - zone "list": daftar kontak/nomor WA, sidebar, folder, playlist, channel, panel kiri
   - zone "main": percakapan/chat aktif, editor, feed utama
   - zone "comments": area komentar YouTube
   - zone "default": area utama aplikasi aktif
5. {"action":"click_center","button":"left|right","count":1}
6. {"action":"semantic_click","target":"teks tombol atau judul video di layar"}
7. {"action":"press_key","combo":"k|m|f|t|i|c|l|j|left|right|up|down|shift+.|shift+,|shift+n|shift+p|ctrl+t|ctrl+w|ctrl+tab|ctrl+shift+tab|ctrl+f|ctrl+r|ctrl+z|return|escape","repeat":1}
8. {"action":"type","text":"isi teks bersih TANPA kata tulis/ketik/dan kirim","send":true|false}
   - Jika pengguna meminta "... dan kirim" / "... lalu enter" / "... terus submit", set "send":true dan HAPUS kata "tulis"/"ketik"/"dan kirim" dari "text"!
9. {"action":"youtube_search_inline","query":"kata kunci"}
10. {"action":"youtube_quality","quality":"1080p|720p|480p|360p|2160p|auto"}
10b. {"action":"youtube_menu"}  -> klik tombol garis tiga / menu sidebar kiri atas YouTube
10c. {"action":"youtube_nav","target":"Beranda|Shorts|Subscriptions|History|Watch later|Liked videos|Playlists|Downloads|Settings"} -> buka item menu sidebar YouTube (otomatis buka garis tiga bila tertutup)
10d. {"action":"wa_nav","section":"chats|status|channels|communities|calls|settings","target":"nama orang opsional bila buka status orang tertentu"} -> navigasi tab WhatsApp (Chat, Status/Pembaruan, Saluran, Komunitas, Panggilan)
10e. {"action":"wa_status_step","direction":"next|prev"} -> geser ke status/story WhatsApp berikutnya atau sebelumnya
10f. {"action":"wa_open_chat","contact":"nama atau nomor"} -> cari & buka chat WhatsApp
10g. {"action":"wa_send_message","contact":"nama atau nomor","text":"isi pesan"} -> cari kontak lalu ketik & kirim pesan WA
11. {"action":"open_app","app":"youtube|youtube_music|whatsapp|antigravity|terminal|powershell|cmd|camera|explorer|notepad|calculator|settings|chrome|edge|browser|spotify|telegram|vscode|discord|instagram|tiktok|facebook|twitter|github|gmail|netflix|chatgpt|canva|google|maps|drive|word|excel|powerpoint|paint|store|taskmgr|snip|photos|clock|zoom|steam|capcut|vlc|outlook|control_panel"}
12. {"action":"window_control","op":"minimize|maximize|close|focus","app":""}
13. {"action":"dashboard_open"} | {"action":"dashboard_close"} | {"action":"stop_assistant"} | {"action":"mode_set","mode":"live|dry-run"}
14. {"action":"memory_save","text":"isi"}
15. {"action":"reply","text":"jawaban sangat singkat maks 1 kalimat"}

CONTOH:
- "eh stopin dulu videonya" (YouTube) -> {"action":"media_toggle"}
- "jeda" / "pause" (YouTube) -> {"action":"media_toggle"}
- "keluar dari videonya" / "close video" / "balik ke beranda" (YouTube) -> {"action":"go_back"}
- "geser lagi" / "scroll lagi" / "lanjut bawah" -> {"action":"scroll","direction":"down","zone":"default","notches":5}
- "geser dikit ke atas" -> {"action":"scroll","direction":"up","zone":"default","notches":2}
- "tulis commit github dan kirim" -> {"action":"type","text":"commit GitHub","send":true}
- "ketik halo apa kabar lalu kirim" -> {"action":"type","text":"halo apa kabar","send":true}
- "pencet status dong" (WhatsApp) -> {"action":"wa_nav","section":"status"}
- "geser status selanjutnya" (WhatsApp) -> {"action":"wa_status_step","direction":"next"}
- "lihat status budi" (WhatsApp) -> {"action":"wa_nav","section":"status","target":"budi"}
- "lihat daftar kontak di bawah" (WhatsApp) -> {"action":"scroll","direction":"down","zone":"list","notches":5}
- "putar video tentang belajar python" -> {"action":"semantic_click","target":"belajar python"}
- "hari ini kita bakal bahas kenapa karakter anime ini paling kuat di tahun 2026" -> {"action":"ignore"}
- "jadi kemarin aku pergi ke pasar terus beli bakso enak banget guys" -> {"action":"ignore"}

Jawab HANYA JSON valid tanpa teks tambahan.`;

function isLikelyStorytelling(text, speakerActive = false) {
  const s = String(text || '').trim();
  if (!s) return true;
  const words = s.split(/\s+/).filter(Boolean);
  const hasCommandLead = /^(?:hei|hey|justice|tolong|bisa|buka|open|tutup|close|keluar|balik|kembali|scroll|skrol|scrol|geser|gulir|turun|naik|klik|click|pencet|tekan|pilih|putar|play|pause|jeda|stop|hentikan|bisukan|mute|layar|fullscreen|subtitle|maju|mundur|percepat|perlambat|volume|cari|search|ketik|type|lewati|skip|kualitas|resolusi|ingat|kecilkan|minimize|perbesar|maximize|tab|zoom|undo|refresh|reload|berapa|jam|hari|tanggal|siapa|apa)/i.test(s);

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
          label: parsed.send ? 'Ketik & Kirim' : 'Ketik Teks'
        }
      };
    }
  }
  if (act === 'youtube_search_inline' && parsed.query) {
    return { kind: 'action', action: { type: 'youtube_search_inline', query: String(parsed.query).slice(0, 120), label: 'Cari YouTube' } };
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
    const sec = ['chats', 'status', 'channels', 'communities', 'calls', 'settings'].includes(parsed.section) ? parsed.section : 'chats';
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
  if (act === 'wa_status_step') {
    const dir = parsed.direction === 'prev' ? 'prev' : 'next';
    return { kind: 'action', action: { type: 'wa_status_step', direction: dir, label: dir === 'next' ? 'Status Berikutnya' : 'Status Sebelumnya' } };
  }
  if (act === 'wa_open_chat' && parsed.contact) {
    return { kind: 'action', action: { type: 'wa_open_chat', contact: String(parsed.contact).trim().slice(0, 60), label: `Chat ${String(parsed.contact).trim().slice(0, 18)}` } };
  }
  if (act === 'wa_send_message' && parsed.contact && parsed.text) {
    return {
      kind: 'action',
      action: {
        type: 'wa_send_message',
        contact: String(parsed.contact).trim().slice(0, 60),
        text: String(parsed.text).trim().slice(0, 1000),
        label: `Kirim ke ${String(parsed.contact).trim().slice(0, 16)}`
      }
    };
  }
  if (act === 'open_app' && parsed.app) {
    const spec = APP_MAP[String(parsed.app).toLowerCase().trim()];
    if (spec) return { kind: 'action', action: { type: 'open_app', app: spec, label: `Buka ${spec.label}` } };
  }
  if (act === 'window_control' && ['minimize', 'maximize', 'close', 'focus'].includes(parsed.op)) {
    const spec = parsed.app ? APP_MAP[String(parsed.app).toLowerCase().trim()] : null;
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
  if (act === 'reply' && parsed.text) {
    return { kind: 'chat', reply: String(parsed.text).trim().slice(0, 160) };
  }
  return null;
}

async function routeWithGroq(text, context = {}) {
  if (!config.GROQ_ROUTER_ENABLED || !config.GROQ_API_KEY) return null;

  // Guard cepat 0ms untuk storytelling YouTube nyata
  if (isLikelyStorytelling(text, Boolean(context.speakerActive))) {
    return { kind: 'ignore', source: 'storytelling-guard', latencyMs: 0 };
  }

  const startedAt = Date.now();
  const userPayload = JSON.stringify({
    text: String(text || '').trim(),
    app: context.profileId || 'default',
    windowTitle: String(context.windowTitle || '').slice(0, 80),
    speakerActive: Boolean(context.speakerActive),
    speakerPeak: Number((context.speakerPeak || 0).toFixed(3)),
    lastScrollDir: context.lastScrollDir || null,
    lastScrollZone: context.lastScrollZone || null
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.GROQ_API_KEY}`,
        'Content-Type': 'application/json'
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: config.GROQ_ROUTER_MODEL || 'openai/gpt-oss-20b',
        temperature: 0,
        max_tokens: 320,
        reasoning_effort: 'low',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userPayload }
        ]
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '';
    const parsed = JSON.parse(content);
    const mapped = mapRouterJsonToAction(parsed, context);
    if (!mapped) return null;
    return { ...mapped, source: 'groq-router', latencyMs: Date.now() - startedAt };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  routeWithGroq,
  mapRouterJsonToAction,
  isLikelyStorytelling
};
