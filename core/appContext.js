/**
 * Justice King — App-Context Profile Engine (core/appContext.js)
 *
 * Memberi kesadaran konteks otomatis berdasarkan aplikasi aktif (`processName` + `windowTitle`),
 * sehingga perintah pendek yang sama ("scroll", "scroll daftar", "klik", dll.) selalu menyesuaikan
 * perilaku & area target (mis. YouTube Shorts vs Beranda, WhatsApp percakapan vs daftar kontak,
 * File Explorer daftar file vs panel folder, VS Code/Antigravity editor vs sidebar).
 */
'use strict';

const PROFILES = [
  {
    id: 'youtube_shorts',
    label: 'YouTube Shorts',
    match: (p, t) => /youtube/i.test(t) && /shorts/i.test(t),
    useArrowForScroll: true,
    defaultDeltaPx: 600,
    zones: {
      default: { rx: 0.5, ry: 0.5, label: 'Short' },
      main: { rx: 0.5, ry: 0.5, label: 'Short' },
      list: { rx: 0.14, ry: 0.5, label: 'Menu YouTube' },
      comments: { rx: 0.72, ry: 0.55, label: 'Komentar' }
    },
    clickPoint: { rx: 0.5, ry: 0.5, label: 'Play/Pause Short' },
    preferOcr: true
  },
  {
    id: 'youtube',
    label: 'YouTube',
    match: (p, t) => /youtube/i.test(t) || /youtube/i.test(p),
    useArrowForScroll: false,
    defaultDeltaPx: 600,
    zones: {
      default: { rx: 0.54, ry: 0.52, label: 'YouTube' },
      main: { rx: 0.54, ry: 0.52, label: 'YouTube' },
      list: { rx: 0.10, ry: 0.52, label: 'Menu YouTube' },
      comments: { rx: 0.40, ry: 0.78, label: 'Komentar' }
    },
    clickPoint: { rx: 0.45, ry: 0.45, label: 'Klik Video' },
    preferOcr: true
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    match: (p, t) => /whatsapp/i.test(p) || /whatsapp/i.test(t),
    useArrowForScroll: false,
    defaultDeltaPx: 520,
    zones: {
      default: { rx: 0.66, ry: 0.52, label: 'Chat WA' },
      main: { rx: 0.66, ry: 0.52, label: 'Chat WA' },
      list: { rx: 0.20, ry: 0.52, label: 'Daftar WA' },
      comments: { rx: 0.66, ry: 0.52, label: 'Chat WA' }
    },
    clickPoint: { rx: 0.66, ry: 0.91, label: 'Pesan WA' },
    navRail: {
      chats: { rx: 0.025, ry: 0.11, label: 'Chat', alts: ['Chats', 'Chat', 'Obrolan'] },
      status: { rx: 0.025, ry: 0.17, label: 'Status', alts: ['Status', 'Updates', 'Pembaruan'] },
      channels: { rx: 0.025, ry: 0.23, label: 'Saluran', alts: ['Channels', 'Saluran'] },
      communities: { rx: 0.025, ry: 0.29, label: 'Komunitas', alts: ['Communities', 'Komunitas'] },
      calls: { rx: 0.025, ry: 0.35, label: 'Panggilan', alts: ['Calls', 'Panggilan'] },
      settings: { rx: 0.025, ry: 0.92, label: 'Pengaturan', alts: ['Settings', 'Pengaturan', 'Setelan'] }
    },
    preferOcr: true
  },
  {
    id: 'telegram',
    label: 'Telegram',
    match: (p, t) => /telegram/i.test(p) || /telegram/i.test(t),
    useArrowForScroll: false,
    defaultDeltaPx: 520,
    zones: {
      default: { rx: 0.65, ry: 0.52, label: 'Chat Telegram' },
      main: { rx: 0.65, ry: 0.52, label: 'Chat Telegram' },
      list: { rx: 0.18, ry: 0.52, label: 'Daftar Chat' },
      comments: { rx: 0.65, ry: 0.52, label: 'Chat Telegram' }
    },
    clickPoint: { rx: 0.65, ry: 0.92, label: 'Input Chat' },
    preferOcr: true
  },
  {
    id: 'discord',
    label: 'Discord',
    match: (p, t) => /discord/i.test(p) || /discord/i.test(t),
    useArrowForScroll: false,
    defaultDeltaPx: 500,
    zones: {
      default: { rx: 0.56, ry: 0.50, label: 'Pesan Discord' },
      main: { rx: 0.56, ry: 0.50, label: 'Pesan Discord' },
      list: { rx: 0.18, ry: 0.50, label: 'Daftar Channel' },
      comments: { rx: 0.56, ry: 0.50, label: 'Pesan Discord' }
    },
    clickPoint: { rx: 0.56, ry: 0.93, label: 'Input Discord' },
    preferOcr: true
  },
  {
    id: 'spotify',
    label: 'Spotify',
    match: (p, t) => /spotify/i.test(p) || /spotify/i.test(t),
    useArrowForScroll: false,
    defaultDeltaPx: 480,
    zones: {
      default: { rx: 0.56, ry: 0.50, label: 'Spotify' },
      main: { rx: 0.56, ry: 0.50, label: 'Spotify' },
      list: { rx: 0.15, ry: 0.50, label: 'Playlist' },
      comments: { rx: 0.56, ry: 0.50, label: 'Spotify' }
    },
    clickPoint: { rx: 0.50, ry: 0.92, label: 'Play Spotify' },
    preferOcr: true
  },
  {
    id: 'explorer',
    label: 'File Explorer',
    match: (p) => /^explorer$/i.test(p),
    useArrowForScroll: false,
    defaultDeltaPx: 420,
    zones: {
      default: { rx: 0.58, ry: 0.52, label: 'Daftar File' },
      main: { rx: 0.58, ry: 0.52, label: 'Daftar File' },
      list: { rx: 0.12, ry: 0.50, label: 'Panel Folder' },
      comments: { rx: 0.58, ry: 0.52, label: 'Daftar File' }
    },
    clickPoint: { rx: 0.45, ry: 0.35, label: 'Pilih File' },
    preferOcr: false
  },
  {
    id: 'ide',
    label: 'IDE / Editor',
    match: (p, t) => /antigravity|^code$/i.test(p) || /antigravity|visual studio code/i.test(t),
    useArrowForScroll: false,
    defaultDeltaPx: 480,
    zones: {
      default: { rx: 0.58, ry: 0.50, label: 'Editor' },
      main: { rx: 0.58, ry: 0.50, label: 'Editor' },
      list: { rx: 0.14, ry: 0.50, label: 'Sidebar' },
      comments: { rx: 0.78, ry: 0.50, label: 'Panel Kanan' }
    },
    clickPoint: { rx: 0.58, ry: 0.50, label: 'Fokus Editor' },
    preferOcr: false
  },
  {
    id: 'browser',
    label: 'Browser',
    match: (p) => /^(chrome|msedge|firefox|brave|opera)$/i.test(p),
    useArrowForScroll: false,
    defaultDeltaPx: 560,
    zones: {
      default: { rx: 0.50, ry: 0.52, label: 'Halaman Web' },
      main: { rx: 0.50, ry: 0.52, label: 'Halaman Web' },
      list: { rx: 0.18, ry: 0.52, label: 'Menu Kiri' },
      comments: { rx: 0.78, ry: 0.52, label: 'Panel Kanan' }
    },
    clickPoint: { rx: 0.50, ry: 0.50, label: 'Klik Halaman' },
    preferOcr: true
  }
];

const DEFAULT_PROFILE = {
  id: 'default',
  label: 'Aplikasi',
  useArrowForScroll: false,
  defaultDeltaPx: 480,
  zones: {
    default: { rx: 0.50, ry: 0.50, label: 'Layar' },
    main: { rx: 0.50, ry: 0.50, label: 'Tengah' },
    list: { rx: 0.20, ry: 0.50, label: 'Panel Kiri' },
    comments: { rx: 0.78, ry: 0.50, label: 'Panel Kanan' }
  },
  clickPoint: { rx: 0.50, ry: 0.50, label: 'Klik' },
  preferOcr: false
};

function detectProfile(foreground) {
  const proc = String(foreground?.processName || '');
  const title = String(foreground?.windowTitle || '');
  for (const profile of PROFILES) {
    if (profile.match(proc, title)) return profile;
  }
  return DEFAULT_PROFILE;
}

function pointFromRect(rect, rx, ry) {
  if (!rect || rect.w <= 80 || rect.h <= 80) {
    return { x: 960, y: 540 };
  }
  return {
    x: Math.round(rect.x + rect.w * rx),
    y: Math.round(rect.y + rect.h * ry)
  };
}

/**
 * Hitung koordinat & strategi scroll yang sesuai dengan aplikasi aktif + zona ucapan user.
 */
function resolveScrollTarget(foreground, requestedZone = 'default', direction = 'down') {
  const profile = detectProfile(foreground);
  const zoneKey = requestedZone === 'left'
    ? 'list'
    : requestedZone === 'right'
    ? 'comments'
    : (profile.zones[requestedZone] ? requestedZone : 'default');

  const zone = profile.zones[zoneKey] || profile.zones.default;
  const pt = pointFromRect(foreground?.rect, zone.rx, zone.ry);
  const dirLabel = direction === 'down' ? 'bawah' : 'atas';

  return {
    profileId: profile.id,
    profileLabel: profile.label,
    zone: zoneKey,
    x: pt.x,
    y: pt.y,
    useArrow: Boolean(profile.useArrowForScroll && zoneKey === 'default'),
    deltaPx: profile.defaultDeltaPx,
    label: `${zone.label} ${dirLabel}`
  };
}

/**
 * Hitung titik klik default sesuai konteks aplikasi aktif.
 */
function resolveDefaultClick(foreground) {
  const profile = detectProfile(foreground);
  const pt = pointFromRect(foreground?.rect, profile.clickPoint.rx, profile.clickPoint.ry);
  return {
    profileId: profile.id,
    profileLabel: profile.label,
    x: pt.x,
    y: pt.y,
    rect: { x: pt.x - 28, y: pt.y - 28, w: 56, h: 56, centerX: pt.x, centerY: pt.y },
    label: profile.clickPoint.label,
    preferOcr: Boolean(profile.preferOcr)
  };
}

module.exports = {
  detectProfile,
  resolveScrollTarget,
  resolveDefaultClick,
  PROFILES,
  DEFAULT_PROFILE
};
