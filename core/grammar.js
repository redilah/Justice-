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

// Peta aplikasi Windows populer (nama alias -> spec peluncuran)
const APP_MAP = {
  youtube: {
    key: 'youtube',
    label: 'YouTube',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost', 'www.youtube.com'],
    titleKeywords: ['youtube'],
    launchTarget: 'shell:AppsFolder\\www.youtube.com-54E21B02_pd8mbgmqs65xy!App',
    fallbackUrl: 'https://www.youtube.com'
  },
  whatsapp: {
    key: 'whatsapp',
    label: 'WhatsApp',
    processNames: ['WhatsApp', 'WhatsApp.Root'],
    titleKeywords: ['whatsapp'],
    launchTarget: 'shell:AppsFolder\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App',
    fallbackUrl: 'https://web.whatsapp.com'
  },
  antigravity: {
    key: 'antigravity',
    label: 'Antigravity',
    processNames: ['Antigravity', 'Code'],
    titleKeywords: ['antigravity'],
    launchTarget: 'antigravity://'
  },
  terminal: {
    key: 'terminal',
    label: 'Windows Terminal',
    processNames: ['WindowsTerminal', 'powershell', 'pwsh', 'cmd'],
    titleKeywords: ['terminal', 'powershell', 'command prompt'],
    launchTarget: 'wt.exe',
    fallbackTarget: 'powershell.exe'
  },
  powershell: {
    key: 'powershell',
    label: 'PowerShell',
    processNames: ['powershell', 'pwsh', 'WindowsTerminal'],
    titleKeywords: ['powershell'],
    launchTarget: 'powershell.exe'
  },
  cmd: {
    key: 'cmd',
    label: 'Command Prompt',
    processNames: ['cmd', 'WindowsTerminal'],
    titleKeywords: ['command prompt'],
    launchTarget: 'cmd.exe'
  },
  camera: {
    key: 'camera',
    label: 'Kamera',
    processNames: ['WindowsCamera', 'ApplicationFrameHost'],
    titleKeywords: ['camera', 'kamera'],
    launchTarget: 'microsoft.windows.camera:'
  },
  explorer: {
    key: 'explorer',
    label: 'File Explorer',
    processNames: ['explorer'],
    titleKeywords: ['file explorer', 'explorer'],
    launchTarget: 'explorer.exe'
  },
  notepad: {
    key: 'notepad',
    label: 'Notepad',
    processNames: ['Notepad', 'notepad'],
    titleKeywords: ['notepad'],
    launchTarget: 'notepad.exe'
  },
  calculator: {
    key: 'calculator',
    label: 'Kalkulator',
    processNames: ['CalculatorApp', 'ApplicationFrameHost'],
    titleKeywords: ['calculator', 'kalkulator'],
    launchTarget: 'calc.exe'
  },
  settings: {
    key: 'settings',
    label: 'Pengaturan Windows',
    processNames: ['SystemSettings', 'ApplicationFrameHost'],
    titleKeywords: ['settings', 'pengaturan'],
    launchTarget: 'ms-settings:'
  },
  chrome: {
    key: 'chrome',
    label: 'Google Chrome',
    processNames: ['chrome'],
    titleKeywords: ['chrome'],
    launchTarget: 'chrome.exe'
  },
  edge: {
    key: 'edge',
    label: 'Microsoft Edge',
    processNames: ['msedge'],
    titleKeywords: ['edge'],
    launchTarget: 'msedge.exe'
  },
  browser: {
    key: 'browser',
    label: 'Browser',
    processNames: ['chrome', 'msedge', 'firefox', 'brave'],
    titleKeywords: ['chrome', 'edge', 'firefox', 'brave'],
    launchTarget: 'https://www.google.com'
  },
  spotify: {
    key: 'spotify',
    label: 'Spotify',
    processNames: ['Spotify'],
    titleKeywords: ['spotify'],
    launchTarget: 'spotify:'
  },
  telegram: {
    key: 'telegram',
    label: 'Telegram',
    processNames: ['Telegram'],
    titleKeywords: ['telegram'],
    launchTarget: 'tg://'
  },
  vscode: {
    key: 'vscode',
    label: 'VS Code',
    processNames: ['Code'],
    titleKeywords: ['visual studio code'],
    launchTarget: 'code'
  },
  discord: {
    key: 'discord',
    label: 'Discord',
    processNames: ['Discord'],
    titleKeywords: ['discord'],
    launchTarget: 'discord:',
    fallbackUrl: 'https://discord.com/app'
  },
  instagram: {
    key: 'instagram',
    label: 'Instagram',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['instagram'],
    launchTarget: 'https://www.instagram.com'
  },
  tiktok: {
    key: 'tiktok',
    label: 'TikTok',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['tiktok'],
    launchTarget: 'https://www.tiktok.com'
  },
  facebook: {
    key: 'facebook',
    label: 'Facebook',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['facebook'],
    launchTarget: 'https://www.facebook.com'
  },
  twitter: {
    key: 'twitter',
    label: 'X (Twitter)',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['twitter', 'x.com', '/ x'],
    launchTarget: 'https://x.com'
  },
  github: {
    key: 'github',
    label: 'GitHub',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['github'],
    launchTarget: 'https://github.com'
  },
  gmail: {
    key: 'gmail',
    label: 'Gmail',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['gmail', 'inbox'],
    launchTarget: 'https://mail.google.com'
  },
  netflix: {
    key: 'netflix',
    label: 'Netflix',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['netflix'],
    launchTarget: 'https://www.netflix.com'
  },
  chatgpt: {
    key: 'chatgpt',
    label: 'ChatGPT',
    processNames: ['chrome', 'msedge', 'ChatGPT'],
    titleKeywords: ['chatgpt'],
    launchTarget: 'https://chatgpt.com'
  },
  canva: {
    key: 'canva',
    label: 'Canva',
    processNames: ['chrome', 'msedge', 'Canva'],
    titleKeywords: ['canva'],
    launchTarget: 'https://www.canva.com'
  },
  google: {
    key: 'google',
    label: 'Google',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['google'],
    launchTarget: 'https://www.google.com'
  },
  maps: {
    key: 'maps',
    label: 'Google Maps',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['google maps'],
    launchTarget: 'https://maps.google.com'
  },
  drive: {
    key: 'drive',
    label: 'Google Drive',
    processNames: ['chrome', 'msedge'],
    titleKeywords: ['google drive'],
    launchTarget: 'https://drive.google.com'
  },
  youtube_music: {
    key: 'youtube_music',
    label: 'YouTube Music',
    processNames: ['chrome', 'msedge', 'ApplicationFrameHost'],
    titleKeywords: ['youtube music'],
    launchTarget: 'https://music.youtube.com'
  },
  word: {
    key: 'word',
    label: 'Microsoft Word',
    processNames: ['WINWORD'],
    titleKeywords: ['word'],
    launchTarget: 'winword'
  },
  excel: {
    key: 'excel',
    label: 'Microsoft Excel',
    processNames: ['EXCEL'],
    titleKeywords: ['excel'],
    launchTarget: 'excel'
  },
  powerpoint: {
    key: 'powerpoint',
    label: 'PowerPoint',
    processNames: ['POWERPNT'],
    titleKeywords: ['powerpoint'],
    launchTarget: 'powerpnt'
  },
  paint: {
    key: 'paint',
    label: 'Paint',
    processNames: ['mspaint'],
    titleKeywords: ['paint'],
    launchTarget: 'mspaint.exe'
  },
  store: {
    key: 'store',
    label: 'Microsoft Store',
    processNames: ['WinStore.App', 'ApplicationFrameHost'],
    titleKeywords: ['microsoft store'],
    launchTarget: 'ms-windows-store:'
  },
  taskmgr: {
    key: 'taskmgr',
    label: 'Task Manager',
    processNames: ['Taskmgr'],
    titleKeywords: ['task manager'],
    launchTarget: 'taskmgr.exe'
  },
  snip: {
    key: 'snip',
    label: 'Snipping Tool',
    processNames: ['SnippingTool', 'ScreenClippingHost'],
    titleKeywords: ['snipping tool'],
    launchTarget: 'ms-screenclip:'
  },
  photos: {
    key: 'photos',
    label: 'Photos',
    processNames: ['Microsoft.Photos', 'Photos', 'ApplicationFrameHost'],
    titleKeywords: ['photos', 'foto'],
    launchTarget: 'ms-photos:'
  },
  clock: {
    key: 'clock',
    label: 'Jam / Alarm',
    processNames: ['Time', 'ApplicationFrameHost'],
    titleKeywords: ['clock', 'jam'],
    launchTarget: 'ms-clock:'
  },
  zoom: {
    key: 'zoom',
    label: 'Zoom',
    processNames: ['Zoom'],
    titleKeywords: ['zoom'],
    launchTarget: 'zoommtg:'
  },
  steam: {
    key: 'steam',
    label: 'Steam',
    processNames: ['steam'],
    titleKeywords: ['steam'],
    launchTarget: 'steam:'
  },
  capcut: {
    key: 'capcut',
    label: 'CapCut',
    processNames: ['CapCut'],
    titleKeywords: ['capcut'],
    launchTarget: 'capcut:'
  },
  vlc: {
    key: 'vlc',
    label: 'VLC Media Player',
    processNames: ['vlc'],
    titleKeywords: ['vlc'],
    launchTarget: 'vlc.exe'
  },
  outlook: {
    key: 'outlook',
    label: 'Outlook',
    processNames: ['OUTLOOK', 'olk'],
    titleKeywords: ['outlook'],
    launchTarget: 'outlookmail:'
  },
  control_panel: {
    key: 'control_panel',
    label: 'Control Panel',
    processNames: ['explorer'],
    titleKeywords: ['control panel'],
    launchTarget: 'control.exe'
  }
};

const APP_ALIASES = [
  { re: /\b(?:antigravity|anti\s*gravity|antikrabiti|antigrafity|anti\s*grafity)\b/i, key: 'antigravity' },
  { re: /\b(?:youtube\s*music|yt\s*music)\b/i, key: 'youtube_music' },
  { re: /\b(?:youtube|you\s*tube|yu\s*tub|yt)\b/i, key: 'youtube' },
  { re: /\b(?:whatsapp|whats\s*app|wa|we\s*a)\b/i, key: 'whatsapp' },
  { re: /\b(?:file\s*explorer|file\s*manager|explorer|folder\s*saya)\b/i, key: 'explorer' },
  { re: /\b(?:windows\s*terminal|terminal)\b/i, key: 'terminal' },
  { re: /\b(?:powershell|power\s*shell)\b/i, key: 'powershell' },
  { re: /\b(?:command\s*prompt|cmd)\b/i, key: 'cmd' },
  { re: /\b(?:camera|kamera)\b/i, key: 'camera' },
  { re: /\b(?:notepad|catatan)\b/i, key: 'notepad' },
  { re: /\b(?:calculator|kalkulator|calc)\b/i, key: 'calculator' },
  { re: /\b(?:windows\s*settings|pengaturan|settings)\b/i, key: 'settings' },
  { re: /\b(?:google\s*chrome|chrome)\b/i, key: 'chrome' },
  { re: /\b(?:microsoft\s*edge|edge)\b/i, key: 'edge' },
  { re: /\b(?:browser|peramban|web)\b/i, key: 'browser' },
  { re: /\b(?:spotify)\b/i, key: 'spotify' },
  { re: /\b(?:telegram)\b/i, key: 'telegram' },
  { re: /\b(?:vs\s*code|vscode|visual\s*studio\s*code)\b/i, key: 'vscode' },
  { re: /\b(?:discord)\b/i, key: 'discord' },
  { re: /\b(?:instagram|ig)\b/i, key: 'instagram' },
  { re: /\b(?:tiktok|tik\s*tok)\b/i, key: 'tiktok' },
  { re: /\b(?:facebook|fb)\b/i, key: 'facebook' },
  { re: /\b(?:twitter|aplikasi\s+x)\b/i, key: 'twitter' },
  { re: /\b(?:github|git\s*hub)\b/i, key: 'github' },
  { re: /\b(?:gmail|email\s*google)\b/i, key: 'gmail' },
  { re: /\b(?:netflix)\b/i, key: 'netflix' },
  { re: /\b(?:chatgpt|chat\s*gpt)\b/i, key: 'chatgpt' },
  { re: /\b(?:canva)\b/i, key: 'canva' },
  { re: /\b(?:google\s*maps|maps|peta)\b/i, key: 'maps' },
  { re: /\b(?:google\s*drive|drive)\b/i, key: 'drive' },
  { re: /\b(?:google)\b/i, key: 'google' },
  { re: /\b(?:microsoft\s*word|ms\s*word|word)\b/i, key: 'word' },
  { re: /\b(?:microsoft\s*excel|ms\s*excel|excel)\b/i, key: 'excel' },
  { re: /\b(?:power\s*point|powerpoint|ppt)\b/i, key: 'powerpoint' },
  { re: /\b(?:paint|mspaint)\b/i, key: 'paint' },
  { re: /\b(?:microsoft\s*store|store|toko\s*aplikasi)\b/i, key: 'store' },
  { re: /\b(?:task\s*manager|pengelola\s*tugas)\b/i, key: 'taskmgr' },
  { re: /\b(?:snipping\s*tool|screenshot\s*tool|tangkap\s*layar)\b/i, key: 'snip' },
  { re: /\b(?:photos|galeri|foto)\b/i, key: 'photos' },
  { re: /\b(?:clock|alarm|timer)\b/i, key: 'clock' },
  { re: /\b(?:zoom)\b/i, key: 'zoom' },
  { re: /\b(?:steam)\b/i, key: 'steam' },
  { re: /\b(?:capcut|cap\s*cut)\b/i, key: 'capcut' },
  { re: /\b(?:vlc)\b/i, key: 'vlc' },
  { re: /\b(?:outlook)\b/i, key: 'outlook' },
  { re: /\b(?:control\s*panel|panel\s*kontrol)\b/i, key: 'control_panel' }
];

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
    .replace(/\banti\s*gravity\b|\bantikrabiti\b|\bantigrafity\b/gi, 'antigravity')
    .replace(/\byou\s*tube\b|\byu\s*tub\b|\byou\s+too\b/gi, 'youtube')
    .replace(/\bwhats\s*app\b|\bwe\s*a\b|\bw\.a\.?(?=\s|$)/gi, 'whatsapp')
    .replace(/\bpower\s*shell\b/gi, 'powershell')
    .replace(/\bdash\s*board\b/gi, 'dashboard')
    .replace(/\bmini\s*mize\b/gi, 'minimize')
    .replace(/\bmaxi\s*mize\b/gi, 'maximize')
    .replace(/\b(?:skrol|skroll|sekrol|scrol|scoll|skrul)\b/gi, 'scroll')
    .replace(/\b(?:komen|komit)[,\s]+(git\s*hub|github)\b/gi, 'commit GitHub')
    .replace(/\bgit\s+hub\b/gi, 'GitHub')
    .replace(/\bbukain\b/gi, 'buka')
    .replace(/\btutupin\b/gi, 'tutup')
    .replace(/\bpencetin\b/gi, 'pencet')
    .replace(/\bklikin\b/gi, 'klik')
    .replace(/\bgeserin\b/gi, 'geser')
    // Hapus koma yang sering disisipkan Whisper tepat setelah kata kerja perintah (ID & EN)
    .replace(/^(tulis|ketik|type|klik|click|pencet|press|buka|open|tutup|close|scroll|geser|play|pause|stop|jeda|cari|search|launch|start)\s*,\s*/i, '$1 ');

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
  }

  recordScroll(direction, amountPx, nowMs = Date.now(), zone = 'default') {
    this.lastScroll = { direction, amountPx, atMs: nowMs, zone };
  }

  /**
   * Parse kalimat perintah menjadi aksi terstruktur deterministik.
   * Mengembalikan { kind: 'action' | 'chat', action?: object, normalized: string }
   */
  parse(rawText, context = {}) {
    const nowMs = context.nowMs || Date.now();
    const normalized = normalizeSpeech(rawText);
    const lower = normalized.toLowerCase();

    if (!normalized) {
      return { kind: 'empty', normalized: '' };
    }

    // 1. Darurat STOP asisten (barge-in) — dibedakan dari "stop/jeda video"!
    if (/^(?:stop\s+asisten|berhenti\s+asisten|halt|abort|batalkan\s+semua|cancel\s+all|diam|hening)$/i.test(lower)) {
      return { kind: 'action', normalized, isUrgent: true, action: { type: 'stop', label: 'Berhenti' } };
    }

    // 2. Konfirmasi / penolakan untuk SafetyGate yang menunggu
    if (/^(?:ya|yes|iya|ok|oke|setuju|konfirmasi|confirm|proceed\s+now|lanjutkan\s+ya|allow\s+it)$/i.test(lower) && context.hasPendingConfirmation) {
      return { kind: 'action', normalized, action: { type: 'confirm_pending', label: 'Konfirmasi Aksi' } };
    }
    if (/^(?:tidak|no|batal|batalkan|cancel|tolak|deny|jangan)$/i.test(lower) && context.hasPendingConfirmation) {
      return { kind: 'action', normalized, action: { type: 'deny_pending', label: 'Batalkan Aksi' } };
    }

    // 3. Dashboard Justice King
    if (/^(?:buka|open|show|tampilkan)\s+dashboard$/i.test(lower) || /^dashboard$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'dashboard_open', label: 'Buka Dashboard' } };
    }
    if (/^(?:tutup|close|hide|sembunyikan)\s+dashboard$/i.test(lower)) {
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
    const zoneScroll = lower.match(/^(?:scroll|gulir|geser)\s+(?:ke\s+)?(kontak|daftar(?:\s+(?:chat|kontak|orang|nomor|file|channel))?|nomor(?:\s+orang)?|orang|sidebar|folder|file|playlist|channel|kiri|chat|percakapan|pesan|tengah|utama|komentar|kanan)(?:\s+(?:ke\s+)?(up|down|atas|bawah))?$/i);
    if (zoneScroll) {
      const zRaw = zoneScroll[1];
      let zone = 'default';
      if (/^(kontak|daftar|nomor|orang|sidebar|folder|file|playlist|channel|kiri)/.test(zRaw)) zone = 'list';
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

    // 8b. Kembali / Keluar dari video, status, & Toggle Media (HARUS di atas window_control agar tidak menutup aplikasi!)
    if (/^(?:tutup\s+status|keluar(?:\s+dari)?\s+status|close\s+status|tutup\s+story|keluar\s+chat|tutup\s+chat)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'escape', label: 'Tutup Status / Chat' } };
    }
    if (/^(?:geser\s+status|status\s+(?:berikutnya|selanjutnya)|next\s+status|lanjut\s+status|pindah\s+status|story\s+berikutnya|next\s+story)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_status_step', direction: 'next', label: 'Status Berikutnya' } };
    }
    if (/^(?:status\s+sebelumnya|prev(?:ious)?\s+status|mundur\s+status|kembali\s+status|story\s+sebelumnya|prev\s+story)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_status_step', direction: 'prev', label: 'Status Sebelumnya' } };
    }
    if (/^(?:jeda\s+status|pause\s+status|tahan\s+status|stop\s+status)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'press_key', combo: 'space', label: 'Jeda Status' } };
    }
    const waStatusPerson = normalized.match(/^(?:buka|pencet|klik|lihat|tonton|cek)\s+(?:status|story)(?:\s+(?:nya|si|dari|milik))?\s+(.+)$/i);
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
    if (/^(?:(?:buka|open|pencet|klik|click|lihat|show|masuk(?:\s+ke)?|go\s+to|switch\s+to|tab|pindah\s+ke)\s+)(?:panggilan|calls?)(?:\s+(?:wa|whatsapp))?$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'wa_nav', section: 'calls', label: 'Panggilan WA' } };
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
    const waOpenChat = normalized.match(/^(?:buka\s+chat|cari\s+chat|cari\s+kontak|cari\s+nomor|chat\s+dengan)\s+(.+)$/i);
    if (waOpenChat && waOpenChat[1].trim()) {
      return { kind: 'action', normalized, action: { type: 'wa_open_chat', contact: waOpenChat[1].trim(), label: `Chat ${waOpenChat[1].trim().slice(0, 18)}` } };
    }
    const waSendMsg = normalized.match(/^(?:kirim\s+pesan\s+ke|chat\s+ke)\s+(.+?)\s+(?:bilang|tulis|ketik|isi|pesan|kata|:)\s+(.+)$/i);
    if (waSendMsg && waSendMsg[1].trim() && waSendMsg[2].trim()) {
      return {
        kind: 'action',
        normalized,
        action: { type: 'wa_send_message', contact: waSendMsg[1].trim(), text: waSendMsg[2].trim(), label: `Kirim ke ${waSendMsg[1].trim().slice(0, 16)}` }
      };
    }

    if (/^(?:keluar(?:\s+dari)?\s+video(?:nya)?|close\s+video|tutup\s+video(?:nya)?|keluar\s+dari\s+sini|balik(?:\s+ke)?\s+(?:beranda|home|awal|depan)|kembali\s+ke\s+(?:beranda|home|awal|depan))$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'go_back', label: 'Kembali ke Beranda' } };
    }
    if (/^(?:play|pause|jeda|stop|berhenti|hentikan(?:\s+(?:sementara|video(?:nya)?|lagu(?:nya)?))?|stop(?:\s+(?:video(?:nya)?|lagu(?:nya)?|dulu))?|jeda\s+video(?:nya)?|pause\s+video(?:nya)?|lanjutkan\s+video(?:nya)?|putar\s+video(?:nya)?|mulai\s+video(?:nya)?|toggle\s+play)$/i.test(lower)) {
      return { kind: 'action', normalized, action: { type: 'media_toggle', label: 'Play / Pause' } };
    }

    // 9. Kontrol Jendela (Minimize / Maximize / Close)
    const minMatch = lower.match(/^(?:kecilkan|minimize)(?:\s+(?:aplikasi|jendela|window|app))?(?:\s+(.+))?$/i);
    if (minMatch) {
      const appSpec = minMatch[1] ? resolveAppSpec(minMatch[1]) : null;
      return {
        kind: 'action',
        normalized,
        action: { type: 'window_control', op: 'minimize', app: appSpec, target: appSpec ? appSpec.label : (minMatch[1] || 'aktif'), label: `Kecilkan ${appSpec ? appSpec.label : (minMatch[1] || 'jendela')}` }
      };
    }
    const maxMatch = lower.match(/^(?:perbesar|besarkan|maximize)(?:\s+(?:aplikasi|jendela|window|app))?(?:\s+(.+))?$/i);
    if (maxMatch) {
      const appSpec = maxMatch[1] ? resolveAppSpec(maxMatch[1]) : null;
      return {
        kind: 'action',
        normalized,
        action: { type: 'window_control', op: 'maximize', app: appSpec, target: appSpec ? appSpec.label : (maxMatch[1] || 'aktif'), label: `Perbesar ${appSpec ? appSpec.label : (maxMatch[1] || 'jendela')}` }
      };
    }
    const closeMatch = lower.match(/^(?:tutup|close|keluar\s+dari)(?:\s+(?:aplikasi|jendela|window|app))?(?:\s+(.+))?$/i);
    if (closeMatch) {
      const targetStr = (closeMatch[1] || '').trim();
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
    const ytNavMatch = lower.match(/^(?:buka|open|pencet|klik|click|tekan|masuk\s+ke|lihat|show|pergi\s+ke|go\s+to|ke)?\s*(beranda|home|shorts|subscriptions?|langganan|history|riwayat(?:\s+tontonan)?|tonton\s+nanti|watch\s+later|video\s+yang\s+disukai|liked\s+videos?|playlist|daftar\s+putar|koleksi|library|unduhan|downloads?|trending|jelajahi|explore)$/i);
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
      return { kind: 'action', normalized, action: { type: 'semantic_click', target: 'Skip', altTargets: ['Skip Ad', 'Skip Ads', 'Lewati', 'Lewati iklan'], preferOcr: true, label: 'Lewati Iklan' } };
    }
    const ytQuality = lower.match(/(?:kualitas|resolusi|quality|resolution)(?:\s+video)?(?:\s+ke)?\s*(2160p|1440p|1080p|720p|480p|360p|240p|144p|auto|4k|hd)/i);
    if (ytQuality) {
      const qVal = ytQuality[1].toLowerCase() === '4k' ? '2160p' : ytQuality[1];
      return { kind: 'action', normalized, action: { type: 'youtube_quality', quality: qVal, label: `Kualitas ${qVal}` } };
    }
    const ytInlineSearch = normalized.match(/^(?:cari\s+video|search\s+video|cari\s+di\s+youtube|search\s+youtube)\s+(.+)$/i);
    if (ytInlineSearch && ytInlineSearch[1].trim()) {
      return { kind: 'action', normalized, action: { type: 'youtube_search_inline', query: ytInlineSearch[1].trim(), label: `Cari "${ytInlineSearch[1].trim()}"` } };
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
      return {
        kind: 'action',
        normalized,
        action: {
          type: 'open_app',
          app: {
            ...APP_MAP.youtube,
            launchTarget: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
          },
          query,
          label: `Cari "${query}" di YouTube`
        }
      };
    }

    const openMatch = normalized.match(/^(?:buka|open|launch|jalankan|start|fokus(?:kan)?(?:\s+ke)?|switch\s+to|pindah\s+ke)\s+(.+)$/i);
    if (openMatch) {
      const target = openMatch[1].trim().replace(/^(?:aplikasi|app|website|situs|web)\s+/i, '').trim();
      const appSpec = resolveAppSpec(target);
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
        .replace(/^(?:video\s+(?:dengan\s+judul|yang\s+judulnya|berjudul|tentang)|judul(?:\s+video)?|tombol|button|menu|opsi|pilihan|link|tautan|tab|kartu|yang\s+bertuliskan|yang\s+bernama|tulisan|teks)\s+/i, '')
        .replace(/\s+(?:di\s+(?:layar|youtube|atas|bawah|kiri|kanan|sini|situ)|itu|ini|sekarang|dong|ya|lah)$/i, '')
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .trim();

    const freeClick = normalized.match(/^(?:klik|click|pencet|tekan|pilih|putar|tonton|tap|hit|select|watch|play|buka\s+video|buka\s+menu|buka\s+tab|masuk\s+ke|pergi\s+ke|geser\s+ke|cari\s+dan\s+klik)\s+(.+)$/i);
    if (freeClick && freeClick[1].trim()) {
      const target = cleanTargetPhrase(freeClick[1]);
      if (target) {
        return {
          kind: 'action',
          normalized,
          action: { type: 'semantic_click', target, preferOcr: true, label: `Klik "${target.slice(0, 32)}"` }
        };
      }
    }

    // 13. Ketik teks (+ opsional langsung Kirim / Enter: "tulis commit GitHub dan kirim")
    const typeAndSend = normalized.match(/^(?:ketik|type|tulis)[,\s]+["'“”]?(.+?)["'“”]?\s*,?\s+(?:dan\s+|lalu\s+|terus\s+|kemudian\s+)?(?:kirim(?:kan)?|send|enter|submit|tekan\s+(?:enter|kirim))$/i);
    if (typeAndSend && typeAndSend[1].trim()) {
      const cleanPayload = typeAndSend[1].replace(/,\s+/g, ' ').replace(/[,\s]+$/g, '').trim();
      if (cleanPayload) {
        return {
          kind: 'action',
          normalized,
          action: { type: 'type', text: cleanPayload, send: true, label: 'Ketik & Kirim' }
        };
      }
    }

    const typeMatch = normalized.match(/^(?:ketik|type|tulis)[,\s]+["'“”]?(.+?)["'“”]?$/i);
    if (typeMatch && typeMatch[1].trim()) {
      return { kind: 'action', normalized, action: { type: 'type', text: typeMatch[1].trim(), send: false, label: 'Ketik Teks' } };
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
}

module.exports = {
  CommandGrammar,
  normalizeSpeech,
  resolveAppSpec,
  APP_MAP,
  NOTCH_PX,
  REPEAT_WINDOW_MS
};
