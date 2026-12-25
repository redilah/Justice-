/**
 * Justice King — YouTube Full Control Suite (core/youtubeActions.js)
 *
 * Menangani seluruh aksi YouTube end-to-end berbasis `Windows.Media.Ocr` in-memory (compact region)
 * + database langganan lokal (`data/youtube_channels.json`):
 * - `youtube_menu` / `youtube_nav`: tombol garis tiga DPI-aware (150%), compact sidebar OCR (`x < 24%`),
 *   sinonim `Histori` ID<->EN, serta Direct URL Turbo (`shorts`, `subscriptions`, `history`, `WL`, `LL`).
 * - `youtube_open_channel`: Search visual cepat + verifikasi halaman channel akurat, atau Direct `@handle` URL.
 * - `youtube_open_video`: cari judul (2-baris, fonetik, auto-scroll, tab `Video`) ATAU urutan (`pertama`, `kedua`, `terbaru`).
 * - `youtube_channel_tab` / `youtube_sort` / `youtube_topic`: tab halaman channel, urutan, & chip topik Beranda.
 * - `youtube_combo`: rangkaian 1-kalimat (channel -> tab/sort/search -> video).
 * - `youtube_quality` / `youtube_speed` / `youtube_skip_ad`: kontrol player adaptif via compact OCR pojok kanan bawah.
 * - `youtube_video_action`: like, dislike, save (Watch Later), share, description, comments, comment_write/comment_submit.
 * - `youtube_add_alias` / `youtube_scan_subscriptions`: manajemen database langganan lokal.
 */
'use strict';

const { findBestOcrMatch, normalizeText, phoneticKey, tokenSimilarity } = require('./ocrMatcher');
const { resolveYoutubeChannel, addChannelAlias } = require('./youtubeChannels');
const { scanAllSubscribedChannels } = require('./youtubeScanner');
const { APP_MAP } = require('./grammar');
const { sleep, getWinRect } = require('./utils');

const YT_PROCESS_NAMES = APP_MAP?.youtube?.processNames || ['msedge', 'chrome', 'ApplicationFrameHost'];
const YT_LAUNCH_TARGET = APP_MAP?.youtube?.launchTarget || 'shell:AppsFolder\\www.youtube.com-54E21B02_pd8mbgmqs65xy!App';

const YT_NAV_URLS = {
  beranda: 'https://www.youtube.com',
  home: 'https://www.youtube.com',
  shorts: 'https://www.youtube.com/shorts',
  subscription: 'https://www.youtube.com/feed/subscriptions',
  subscriptions: 'https://www.youtube.com/feed/subscriptions',
  langganan: 'https://www.youtube.com/feed/subscriptions',
  history: 'https://www.youtube.com/feed/history',
  histori: 'https://www.youtube.com/feed/history',
  riwayat: 'https://www.youtube.com/feed/history',
  'riwayat tontonan': 'https://www.youtube.com/feed/history',
  'tonton nanti': 'https://www.youtube.com/playlist?list=WL',
  'watch later': 'https://www.youtube.com/playlist?list=WL',
  'video yang disukai': 'https://www.youtube.com/playlist?list=LL',
  'liked video': 'https://www.youtube.com/playlist?list=LL',
  'liked videos': 'https://www.youtube.com/playlist?list=LL',
  playlist: 'https://www.youtube.com/feed/playlists',
  playlists: 'https://www.youtube.com/feed/playlists',
  'daftar putar': 'https://www.youtube.com/feed/playlists',
  koleksi: 'https://www.youtube.com/feed/you',
  library: 'https://www.youtube.com/feed/you',
  anda: 'https://www.youtube.com/feed/you',
  you: 'https://www.youtube.com/feed/you',
  unduhan: 'https://www.youtube.com/feed/downloads',
  downloads: 'https://www.youtube.com/feed/downloads',
  download: 'https://www.youtube.com/feed/downloads',
  trending: 'https://www.youtube.com/feed/trending',
  jelajahi: 'https://www.youtube.com/feed/trending',
  explore: 'https://www.youtube.com/feed/trending'
};

const YT_NAV_ALTS = {
  beranda: ['Home'],
  home: ['Beranda'],
  subscription: ['Subscriptions', 'Langganan'],
  subscriptions: ['Subscription', 'Langganan'],
  langganan: ['Subscriptions', 'Subscription'],
  history: ['Histori', 'Riwayat'],
  histori: ['History', 'Riwayat'],
  riwayat: ['Histori', 'History'],
  'riwayat tontonan': ['Histori', 'History', 'Riwayat'],
  'tonton nanti': ['Watch later', 'Watch Later'],
  'watch later': ['Tonton nanti', 'Tonton Nanti'],
  'video yang disukai': ['Liked videos', 'Liked'],
  'liked video': ['Video yang disukai', 'Liked videos'],
  'liked videos': ['Video yang disukai', 'Liked'],
  playlist: ['Playlists', 'Daftar putar'],
  playlists: ['Playlist', 'Daftar putar'],
  'daftar putar': ['Playlists', 'Playlist'],
  koleksi: ['Library', 'You', 'Anda'],
  library: ['Koleksi', 'You', 'Anda'],
  anda: ['You', 'Library', 'Koleksi'],
  you: ['Anda', 'Library', 'Koleksi'],
  unduhan: ['Downloads'],
  downloads: ['Unduhan'],
  download: ['Unduhan', 'Downloads']
};

const YT_TAB_SPECS = {
  beranda: ['Beranda', 'Home'],
  home: ['Beranda', 'Home'],
  video: ['Video', 'Videos'],
  videos: ['Video', 'Videos'],
  shorts: ['Shorts'],
  live: ['Live', 'Siaran langsung'],
  playlist: ['Playlist', 'Playlists'],
  playlists: ['Playlist', 'Playlists'],
  postingan: ['Postingan', 'Posts', 'Komunitas', 'Community'],
  komunitas: ['Komunitas', 'Community', 'Postingan', 'Posts'],
  podcast: ['Podcast', 'Podcasts'],
  podcasts: ['Podcast', 'Podcasts'],
  rilis: ['Rilis', 'Releases']
};

const YT_SORT_SPECS = {
  latest: ['Terbaru', 'Latest'],
  popular: ['Populer', 'Popular', 'Terpopuler'],
  oldest: ['Terlama', 'Oldest']
};

async function ensureYoutubeFocused(session) {
  let fg = await session._getActiveForeground();
  const isYt = (f) => {
    if (!f) return false;
    const p = String(f.processName || '').toLowerCase();
    const t = String(f.windowTitle || '').toLowerCase();
    return (p === 'msedge' || p === 'chrome' || p === 'applicationframehost' || p.includes('youtube')) && t.includes('youtube');
  };
  if (isYt(fg)) return fg;

  if (typeof session.native.windowControl === 'function') {
    let foc = await session.native.windowControl('focus', {
      processNames: YT_PROCESS_NAMES,
      titleKeywords: ['youtube']
    }).catch(() => null);
    if (!foc || !foc.ok) {
      if (typeof session.native.launchExternal === 'function') {
        // Selalu buka aplikasi YouTube PWA terinstal (JANGAN fallback ke URL tab Microsoft Edge!)
        await session.native.launchExternal(YT_LAUNCH_TARGET, null);
        for (let i = 0; i < 12; i++) {
          await sleep(420);
          foc = await session.native.windowControl('focus', {
            processNames: YT_PROCESS_NAMES,
            titleKeywords: ['youtube']
          }).catch(() => null);
          if (foc && foc.ok) break;
        }
      }
    }
    if (foc && foc.ok) {
      await sleep(320);
      fg = (await session._getActiveForeground()) || foc;
      return fg;
    }
  }
  return null;
}

/**
 * Hitung koordinat ikon garis tiga (≡) kiri atas YouTube dengan koreksi DPI 150%
 * (`rect.x = -11` -> ikon berada tepat di `x ≈ 54`, bukan `32`/`40` yang meleset!).
 */
function computeHamburgerPoint(winRect, ocrLines = [], windowTitle = '') {
  const isNegMaximized = winRect.x < 0;
  const leftOffset = Math.round(winRect.x + (isNegMaximized ? 65 : 54));
  let headerY = null;
  for (const ln of (ocrLines || [])) {
    if (!ln || !ln.rect) continue;
    const relY = ln.rect.centerY - winRect.y;
    // Lewati titlebar Windows/PWA (0..57px, mis. "C YouTube" di cy=24!)
    if (relY < 58 || relY > 190) continue;
    if (/\b(?:youtube|search|cari|create|buat|telusuri)\b/i.test(ln.text || '')) {
      headerY = ln.rect.centerY;
      break;
    }
  }
  if (headerY === null) {
    const isPwa = /^(?:you|shorts|home|beranda|youtube|histori|history|subscriptions?|langganan)$/i.test(String(windowTitle || '').trim());
    headerY = winRect.y + (isPwa ? 101 : 128);
  }
  return { x: leftOffset, y: Math.round(headerY) };
}

async function hoverVideoPlayerCenter(session, winRect) {
  const px = winRect.x + Math.round(winRect.w * 0.44);
  const py = winRect.y + Math.round(winRect.h * 0.46);
  if (typeof session.native.hoverAt === 'function') {
    await session.native.hoverAt(px, py).catch(() => null);
  } else if (typeof session.native.scroll === 'function') {
    await session.native.scroll(0, px, py).catch(() => null);
  }
  await sleep(160);
}

async function focusYoutubeSearchBox(session, winRect, opts = {}) {
  // Klik langsung di area pill Search bar YouTube (x=38%, y≈90 pada PWA) — jauh lebih aman daripada
  // sekadar menekan '/' karena tetap bekerja walaupun bar Ctrl+F Find-in-Page sempat terbuka!
  const clickSearchPill = async () => {
    const sx = winRect.x + Math.round(winRect.w * 0.38);
    const sy = winRect.y + (winRect.x < 0 ? 101 : 90);
    if (typeof session.native.clickAt === 'function') {
      await session.native.clickAt(sx, sy, 'left', 1).catch(() => null);
      await sleep(opts.fast ? 50 : 90);
    }
  };

  if (opts.forceClickHeader && typeof session.native.scanOcr === 'function') {
    const headerRegion = {
      x: winRect.x + Math.round(winRect.w * 0.22),
      y: winRect.y + 42,
      w: Math.round(winRect.w * 0.44),
      h: 96
    };
    const hOcr = await session.native.scanOcr(headerRegion).catch(() => null);
    const searchLbl = hOcr?.ok
      ? (hOcr.lines || []).find((ln) => ln?.rect && /\b(?:telusuri|search)\b/i.test(ln.text || ''))
      : null;
    if (searchLbl?.rect) {
      await session.native.clickAt(searchLbl.rect.centerX, searchLbl.rect.centerY, 'left', 1);
      await sleep(90);
      return;
    }
    await clickSearchPill();
    return;
  }

  if (opts.preferClick) {
    await clickSearchPill();
    return;
  }
  await session.native.pressCombo('/').catch(() => null);
  await sleep(opts.fast ? 55 : 120);
}

/**
 * Buang SELURUH baris milik kartu iklan "Bersponsor" / "Sponsored" (headline di atas label Bersponsor,
 * deskripsi, thumbnail kiri, dan tombol Tonton/Selengkapnya/Kunjungi situs), agar klik hasil pertama
 * maupun "klik video itu" tidak pernah salah memencet iklan!
 */
function filterSponsoredCardLines(lines) {
  const arr = Array.isArray(lines) ? lines : [];
  const adBands = [];
  for (const ln of arr) {
    if (!ln?.rect) continue;
    const txt = String(ln.text || '').trim();
    if (/\b(?:bersponsor|sponsored|selengkapnya|kunjungi\s+situs)\b/i.test(txt)) {
      adBands.push({ top: ln.rect.y - 165, bottom: ln.rect.y + 115 });
    }
  }
  if (adBands.length === 0) return arr;
  return arr.filter((ln) => {
    if (!ln?.rect) return false;
    const cy = ln.rect.centerY !== undefined ? ln.rect.centerY : (ln.rect.y + ln.rect.h / 2);
    return !adBands.some((b) => cy >= b.top && cy <= b.bottom);
  });
}

function findBestOrganicSearchResult(lines, winRect, queryTitle = '') {
  const cleanAll = filterSponsoredCardLines(lines);
  // Pada halaman hasil pencarian YouTube desktop, judul video asli berada di kolom kanan (x >= 42%)
  // bukan teks besar di dalam gambar thumbnail sebelah kiri!
  const isSearchLayout = (lines || []).some((ln) => /^(?:filter|belum\s+ditonton|unwatched)$/i.test(String(ln?.text || '').trim()));
  const minX = winRect.x + Math.round(winRect.w * (isSearchLayout ? 0.42 : 0.04));
  const minY = winRect.y + Math.round(winRect.h * 0.17);
  const titleCandidates = cleanAll.filter((ln) => {
    if (!ln?.rect || ln.rect.x < minX || ln.rect.y < minY) return false;
    const txt = String(ln.text || '').trim();
    if (!txt || txt.length < 4) return false;
    if (/^(?:subscribe|disubscribe|subscribed|tonton|selengkapnya|kunjungi\s+situs|bersponsor|sponsored|semua|shorts|belum\s+ditonton|ditonton|baru\s+diupload|live|filter|video)$/i.test(txt)) return false;
    if (/^\[?\s*lirik\s*\]?/i.test(txt)) return false; // Skip baris cuplikan lirik di bawah nama channel
    return true;
  });

  if (queryTitle) {
    const qHit = findBestOcrMatch(titleCandidates, queryTitle, [], { minScore: 54 });
    if (qHit) return qHit;
    const qHitWide = findBestOcrMatch(cleanAll.filter((ln) => ln?.rect && ln.rect.y >= minY), queryTitle, [], { minScore: 60 });
    if (qHitWide) return qHitWide;
  }

  // Fallback organik: pilih judul video pertama non-iklan dari atas ke bawah!
  const ord = findOrdinalVideoInOcr(titleCandidates, winRect, 1);
  if (ord) return ord;
  return findOrdinalVideoInOcr(cleanAll, winRect, 1);
}

async function executeYoutubeSearchInline(session, action) {
  const query = String(action.query || '').trim();
  if (!query) return { ok: false, reply: 'Kata pencarian kosong.' };
  const fg = await ensureYoutubeFocused(session);
  const winRect = getWinRect(fg);
  session.emit('cursor', { type: 'motion', kind: 'type', label: `Cari "${query.slice(0, 16)}"…` });
  await focusYoutubeSearchBox(session, winRect, { fast: true, preferClick: true });
  await session.native.pressCombo('ctrl+a').catch(() => null);
  await sleep(30);
  await session.native.typeText(query, 0);
  await sleep(40);
  const execRes = await session.native.pressCombo('return');
  if (execRes?.ok) {
    session.grammar?.recordYtSearch?.(query);
  }
  session.emit('cursor', { type: 'state', state: execRes?.ok ? 'success' : 'error', label: execRes?.ok ? 'Selesai.' : 'Gagal' });
  return { ok: Boolean(execRes?.ok), reply: execRes?.ok ? 'Selesai.' : 'Gagal mencari.', query };
}

function cleanVerifiedSuffix(raw) {
  return String(raw || '')
    .replace(/\s+(?:[eoO0©®✓✔◇◈●◎•·]|[dD][oO0])$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Temukan kartu channel resmi di hasil pencarian YouTube (bukan iklan, bukan tombol Subscribe/Disubscribe,
 * bukan chip Filter/autocomplete). Memprioritaskan kecocokan `@handle` & baris nama di atas metadata subscriber.
 */
function findChannelCardInSearchOcr(lines, winRect, channelInfo, opts = {}) {
  const minX = winRect.x + Math.round(winRect.w * 0.08);
  const maxX = winRect.x + Math.round(winRect.w * 0.78);
  const minY = winRect.y + Math.round(winRect.h * 0.175);
  const maxY = winRect.y + Math.round(winRect.h * 0.94);
  const allowNameOnly = opts.allowNameOnly !== false;

  const area = (lines || [])
    .filter((ln) => ln?.rect && ln.rect.centerX >= minX && ln.rect.centerX <= maxX && ln.rect.y >= minY && ln.rect.y <= maxY)
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

  const targets = Array.from(new Set([
    channelInfo.name,
    channelInfo.displayQuery,
    channelInfo.handle,
    channelInfo.handle ? channelInfo.handle.replace(/^@/, '') : '',
    ...(Array.isArray(channelInfo.alts) ? channelInfo.alts : [])
  ].filter(Boolean)));

  const targetNorms = targets.map((t) => normalizeText(t)).filter(Boolean);
  const targetPhons = targets.map((t) => phoneticKey(t)).filter(Boolean);
  const handleBare = channelInfo.handle ? normalizeText(channelInfo.handle.replace(/^@/, '')) : '';

  const isBannedLine = (txt) => /\b(?:subscribe|disubscribe|subscribed|gabung|join|bersponsor|sponsored|kunjungi situs|tonton|shorts|playlist|live|filter)\b/i.test(txt);

  let best = null;
  for (let i = 0; i < area.length; i++) {
    const ln = area[i];
    const raw = String(ln.text || '').trim();
    if (!raw || isBannedLine(raw)) continue;

    const isHandleLine = /^@[a-zA-Z0-9._-]+/i.test(raw);
    const hasSubMeta = /subscriber|pelanggan/i.test(raw);
    const cleaned = cleanVerifiedSuffix(raw);
    const norm = normalizeText(cleaned);
    const phon = phoneticKey(cleaned);

    if (isHandleLine || hasSubMeta) {
      let nameLine = null;
      for (let j = i - 1; j >= 0; j--) {
        const prev = area[j];
        const dy = ln.rect.y - prev.rect.y;
        if (dy < 8) continue;
        if (dy > 80) break;
        if (Math.abs(prev.rect.x - ln.rect.x) > 110) continue;
        const pRaw = String(prev.text || '').trim();
        if (!pRaw || isBannedLine(pRaw)) continue;
        nameLine = prev;
        break;
      }

      let score = 0;
      if (handleBare && norm.includes(handleBare)) score = 100;
      else if (handleBare && phon.includes(phoneticKey(handleBare))) score = 95;

      if (nameLine) {
        const nClean = cleanVerifiedSuffix(nameLine.text);
        const nNorm = normalizeText(nClean);
        const nPhon = phoneticKey(nClean);
        for (const tn of targetNorms) {
          if (nNorm === tn) score = Math.max(score, 99);
          else if (tn.length >= 3 && nNorm.includes(tn)) score = Math.max(score, 92);
          else score = Math.max(score, Math.round(tokenSimilarity(nNorm, tn) * 90));
        }
        for (const tp of targetPhons) {
          if (tp && nPhon === tp) score = Math.max(score, 97);
        }
      } else {
        for (const tn of targetNorms) {
          if (tn.length >= 3 && norm.includes(tn)) score = Math.max(score, 90);
        }
      }

      if (score >= 70) {
        const topBonus = ln.rect.y < winRect.y + winRect.h * 0.55 ? 4 : 0;
        const total = score + topBonus + (hasSubMeta ? 3 : 0);
        const clickLine = nameLine || ln;
        if (!best || total > best.total) {
          best = {
            text: cleanVerifiedSuffix(clickLine.text),
            rect: clickLine.rect,
            score,
            total,
            kind: 'channel-card'
          };
        }
      }
      continue;
    }

    if (allowNameOnly && ln.rect.y < winRect.y + winRect.h * 0.62 && raw.length <= 48) {
      let score = 0;
      for (const tn of targetNorms) {
        if (norm === tn) score = Math.max(score, 84);
        else if (tn.length >= 4 && norm.startsWith(tn)) score = Math.max(score, 78);
      }
      for (const tp of targetPhons) {
        if (tp && phon === tp) score = Math.max(score, 82);
      }
      if (score >= 78 && (!best || score > best.total)) {
        best = { text: cleaned, rect: ln.rect, score, total: score, kind: 'name-only' };
      }
    }
  }

  return best;
}

/**
 * Verifikasi bahwa layar benar-benar berada di halaman channel YouTube (menolak baris `Filter` hasil search).
 */
function verifyChannelPageOcr(lines, channelInfo) {
  const arr = Array.isArray(lines) ? lines : [];
  let hasChannelTabs = false;
  let hasSubState = false;
  let hasNameMatch = false;
  let looksLikeSearchResults = false;
  const targets = [channelInfo.name, channelInfo.handle].filter(Boolean).map((t) => phoneticKey(t));

  for (const ln of arr) {
    const txt = String(ln?.text || '').trim();
    if (/^(?:filter|belum\s+ditonton|unwatched|recently\s+uploaded)$/i.test(txt)) {
      looksLikeSearchResults = true;
    }
    if (/^(?:beranda|home|video|videos|shorts|live|playlist|playlists|postingan|posts|komunitas|community|rilis|releases)$/i.test(txt)) {
      hasChannelTabs = true;
    }
    if (/^(?:subscribe|disubscribe|subscribed|gabung|join)$/i.test(txt) || /subscriber|pelanggan/i.test(txt)) {
      hasSubState = true;
    }
    const p = phoneticKey(cleanVerifiedSuffix(txt));
    if (p && targets.some((tp) => tp && (p === tp || (tp.length >= 4 && p.includes(tp))))) {
      hasNameMatch = true;
    }
  }
  return !looksLikeSearchResults && hasNameMatch && (hasChannelTabs || hasSubState);
}

/**
 * Ekstrak kandidat judul video berurutan (atas->bawah, kiri->kanan) untuk perintah ordinal
 * seperti "pencet video pertama", "putar video kedua", "buka video terbaru".
 */
function findOrdinalVideoInOcr(lines, winRect, index = 1) {
  const minX = winRect.x + Math.round(winRect.w * 0.04);
  const maxX = winRect.x + Math.round(winRect.w * 0.96);
  let minY = winRect.y + Math.round(winRect.h * 0.16);
  const maxY = winRect.y + Math.round(winRect.h * 0.96);

  // Jika sedang di halaman channel (ada baris tab/sortir "Terbaru"/"Populer"/"Terlama"/"Video populer"),
  // mulai pencarian kartu video TEPAT di bawah baris tersebut agar tidak salah klik nama/bio channel!
  let gridAnchorY = -1;
  for (const ln of (lines || [])) {
    const t = String(ln?.text || '').trim();
    if (ln?.rect && /^(?:terbaru|latest|populer|terpopuler|popular|terlama|oldest|video\s+populer)$/i.test(t)) {
      if (ln.rect.y + ln.rect.h > gridAnchorY) gridAnchorY = ln.rect.y + ln.rect.h + 4;
    }
  }
  if (gridAnchorY > minY && gridAnchorY < winRect.y + Math.round(winRect.h * 0.78)) {
    minY = gridAnchorY;
  }

  const isUiNoise = (txt) => {
    if (!txt || txt.length < 5) return true;
    if (/^\d{1,2}[:.]\d{2}(?:[:.]\d{2})?$/.test(txt)) return true; // durasi video 12:34
    if (/^bersponsor|^sponsored|^kunjungi\s+situs|^tonton\s+sekarang|^subscribe|^disubscribe|^subscribed|^gabung|^join$/i.test(txt)) return true;
    if (/^(?:semua|video|videos|shorts|live|playlist|playlists|postingan|komunitas|podcast|rilis|beranda|home|terbaru|populer|terpopuler|terlama|latest|popular|oldest|filter|belum\s+ditonton|ditonton|baru\s+diupload|video\s+populer|untuk\s+anda|for\s+you)$/i.test(txt)) return true;
    if (/^@\S+/.test(txt)) return true;
    if (/(?:\d+[.,]?\d*\s*(?:jt|rb|k|m)?\s*(?:x\s*)?(?:ditonton|views|subscriber|pelanggan)|(?:jam|hari|minggu|mgg|bulan|bln|tahun|thn|menit|detik|ago)\s+lalu|\b(?:hours?|days?|weeks?|months?|years?)\s+ago\b)/i.test(txt)) return true;
    if (!/[a-zA-Z]{2,}/.test(txt)) return true;
    return false;
  };

  // Kumpulkan kandidat baris judul video lalu gabungkan 2 baris judul rapat secara vertikal (x dekat, dy <= 34px)
  const rawCands = (lines || [])
    .filter((ln) => ln?.rect && ln.rect.x >= minX && ln.rect.x <= maxX && ln.rect.y >= minY && ln.rect.y <= maxY)
    .filter((ln) => !isUiNoise(String(ln.text || '').trim()))
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

  const cards = [];
  for (const ln of rawCands) {
    const mergedPrev = cards.find((c) => Math.abs(c.rect.x - ln.rect.x) < 42 && ln.rect.y - (c.rect.y + c.rect.h) >= -6 && ln.rect.y - (c.rect.y + c.rect.h) <= 28);
    if (mergedPrev && mergedPrev.lines < 2) {
      mergedPrev.text = `${mergedPrev.text} ${ln.text}`.trim();
      mergedPrev.lines += 1;
      const right = Math.max(mergedPrev.rect.x + mergedPrev.rect.w, ln.rect.x + ln.rect.w);
      const bottom = Math.max(mergedPrev.rect.y + mergedPrev.rect.h, ln.rect.y + ln.rect.h);
      mergedPrev.rect = {
        x: Math.min(mergedPrev.rect.x, ln.rect.x),
        y: mergedPrev.rect.y,
        w: right - Math.min(mergedPrev.rect.x, ln.rect.x),
        h: bottom - mergedPrev.rect.y,
        centerX: Math.round((Math.min(mergedPrev.rect.x, ln.rect.x) + right) / 2),
        centerY: Math.round((mergedPrev.rect.y + bottom) / 2)
      };
      continue;
    }
    // Abaikan baris yang terlalu pendek & tidak mirip judul (mis. nama channel pendek 1 kata di bawah judul)
    if (ln.rect.h < 14) continue;
    cards.push({ text: String(ln.text).trim(), rect: { ...ln.rect }, lines: 1 });
  }

  // Buang duplikat vertikal sangat dekat (mis. nama channel di bawah kartu judul pada kolom yang sama)
  const uniqueCards = [];
  for (const c of cards) {
    const isSubLine = uniqueCards.some((u) => Math.abs(u.rect.x - c.rect.x) < 50 && c.rect.y - u.rect.y > 0 && c.rect.y - u.rect.y < 120);
    if (!isSubLine) uniqueCards.push(c);
  }

  // Urutkan baris per band horizontal (~120px), lalu kiri ke kanan
  uniqueCards.sort((a, b) => {
    const bandA = Math.floor(a.rect.y / 140);
    const bandB = Math.floor(b.rect.y / 140);
    if (bandA !== bandB) return bandA - bandB;
    return a.rect.x - b.rect.x;
  });

  const targetIdx = Math.max(1, Number(index) || 1) - 1;
  return uniqueCards[targetIdx] || null;
}

async function executeYoutubeMenu(session) {
  const fg = await ensureYoutubeFocused(session);
  const winRect = getWinRect(fg);
  const headerRegion = { x: winRect.x, y: winRect.y, w: Math.round(winRect.w * 0.34), h: 170 };
  const ocr = typeof session.native.scanOcr === 'function'
    ? await session.native.scanOcr(headerRegion).catch(() => null)
    : null;
  const pt = computeHamburgerPoint(winRect, ocr?.ok ? ocr.lines : [], fg?.windowTitle || '');
  const rect = { x: pt.x - 18, y: pt.y - 18, w: 36, h: 36, centerX: pt.x, centerY: pt.y };
  session.emitCursorTarget(rect, 'Menu YouTube', { state: 'acting' });
  const execRes = await session.native.clickAt(pt.x, pt.y, 'left', 1);
  session.emit('cursor', { type: 'state', state: execRes?.ok ? 'success' : 'error', label: execRes?.ok ? 'Selesai.' : 'Gagal' });
  return { ok: Boolean(execRes?.ok), reply: execRes?.ok ? 'Selesai.' : 'Gagal.', point: pt, result: execRes };
}

async function executeYoutubeNav(session, action) {
  const target = String(action.target || '').trim();
  const key = target.toLowerCase();

  // Default selalu tetap di dalam aplikasi YouTube PWA (hindari melempar user ke tab Microsoft Edge!)
  if (action.directUrl && action.allowExternalBrowser && YT_NAV_URLS[key] && typeof session.native.launchExternal === 'function') {
    const url = YT_NAV_URLS[key];
    await session.native.launchExternal(url, null);
    session.emit('cursor', { type: 'state', state: 'success', label: 'Selesai.' });
    return { ok: true, mode: 'direct-url', url, reply: 'Selesai.' };
  }

  const fg = await ensureYoutubeFocused(session);
  const winRect = getWinRect(fg);
  const alts = YT_NAV_ALTS[key] || [];
  // Batasi OCR HANYA ke strip sidebar kiri (`x < 24%`) agar jauh lebih cepat (~70ms) & anti salah klik chip!
  const sidebarRegion = {
    x: winRect.x,
    y: winRect.y + 40,
    w: Math.round(winRect.w * 0.24),
    h: Math.round(winRect.h * 0.92)
  };
  const headerRegion = { x: winRect.x, y: winRect.y, w: Math.round(winRect.w * 0.34), h: 170 };

  let ocr = typeof session.native.scanOcr === 'function'
    ? await session.native.scanOcr(sidebarRegion).catch(() => null)
    : null;
  let hit = ocr?.ok ? findBestOcrMatch(ocr.lines, target, alts, { minScore: 80 }) : null;
  // Cegah false-positive substring pendek (mis. "Anda" cocok ke "Beranda"!)
  if (hit && normalizeText(hit.text).length < Math.min(...[target, ...alts].map((t) => normalizeText(t).length)) - 1) {
    hit = null;
  }

  // Jika menu belum terlihat -> klik tombol garis tiga DPI-aware lalu scan ulang sidebar kiri!
  if (!hit && typeof session.native.clickAt === 'function') {
    const hOcr = (ocr?.ok && ocr.lines?.length) ? ocr : await session.native.scanOcr(headerRegion).catch(() => null);
    const pt = computeHamburgerPoint(winRect, hOcr?.ok ? hOcr.lines : [], fg?.windowTitle || '');
    session.emitCursorTarget({ x: pt.x - 18, y: pt.y - 18, w: 36, h: 36, centerX: pt.x, centerY: pt.y }, 'Buka Menu', { state: 'acting' });
    await session.native.clickAt(pt.x, pt.y, 'left', 1);
    await sleep(320);
    ocr = await session.native.scanOcr(sidebarRegion).catch(() => null);
    hit = ocr?.ok ? findBestOcrMatch(ocr.lines, target, alts, { minScore: 80 }) : null;
    if (hit && normalizeText(hit.text).length < Math.min(...[target, ...alts].map((t) => normalizeText(t).length)) - 1) {
      hit = null;
    }
  }

  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Tidak ditemukan' });
    return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Menu "${target}" tidak ditemukan.` };
  }

  session.emitCursorTarget(hit.rect, hit.text.slice(0, 28), { state: 'success' });
  const execRes = await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  return { ok: Boolean(execRes?.ok), reply: execRes?.ok ? 'Selesai.' : 'Gagal.', target: hit, result: execRes };
}

async function executeOpenYoutubeChannel(session, action) {
  const rawChannel = String(action.channel || action.target || '').trim();
  if (!rawChannel) {
    return { ok: false, code: 'EMPTY_CHANNEL', reply: 'Nama channel kosong.' };
  }

  const info = resolveYoutubeChannel(rawChannel);
  const queryToType = info.displayQuery || info.name || info.searchQuery;
  session.emit('cursor', { type: 'motion', kind: 'launch', label: `Buka ${queryToType.slice(0, 18)}…` });

  // Default selalu di dalam aplikasi YouTube PWA (JANGAN lempar ke tab Microsoft Edge kecuali allowExternalBrowser=true!)
  if (action.directUrl && action.allowExternalBrowser && info.handle && typeof session.native.launchExternal === 'function') {
    const url = `https://www.youtube.com/${info.handle}`;
    await session.native.launchExternal(url, null);
    session.emit('cursor', { type: 'state', state: 'success', label: 'Selesai.' });
    return {
      ok: true,
      reply: 'Selesai.',
      mode: 'direct-url',
      url,
      channel: info.name,
      handle: info.handle,
      fromDatabase: Boolean(info.fromDatabase),
      verified: true
    };
  }

  const fg = await ensureYoutubeFocused(session);
  if (!fg) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'YouTube gagal dibuka' });
    return { ok: false, code: 'YOUTUBE_NOT_FOUND', reply: 'YouTube gagal dibuka.' };
  }
  const winRect = getWinRect(fg);

  await focusYoutubeSearchBox(session, winRect, { fast: true });
  await session.native.pressCombo('ctrl+a').catch(() => null);
  await sleep(30);
  const typedText = info.fromDatabase && info.name ? info.name : queryToType;
  session.emit('cursor', { type: 'motion', kind: 'type', label: `Cari "${typedText.slice(0, 16)}"…` });
  const typeRes = await session.native.typeText(typedText, 0);
  if (!typeRes || !typeRes.ok) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Gagal mengetik' });
    return { ok: false, code: 'TYPE_FAILED', reply: 'Gagal menulis nama channel.' };
  }
  await sleep(40);
  await session.native.pressCombo('return');

  let hit = null;
  let searchOcr = null;
  const searchRegion = {
    x: winRect.x + Math.round(winRect.w * 0.16),
    y: winRect.y + Math.round(winRect.h * 0.17),
    w: Math.round(winRect.w * 0.56),
    h: Math.round(winRect.h * 0.38)
  };
  for (let attempt = 0; attempt < 7 && !hit; attempt++) {
    await sleep(attempt === 0 ? 280 : 210);
    searchOcr = await session.native.scanOcr(searchRegion).catch(() => null);
    if (searchOcr?.ok && Array.isArray(searchOcr.lines)) {
      hit = findChannelCardInSearchOcr(searchOcr.lines, winRect, info, { allowNameOnly: attempt >= 5 });
    }
  }

  if (!hit && info.fromDatabase && info.handle && typedText !== info.handle) {
    await focusYoutubeSearchBox(session, winRect, { forceClickHeader: true });
    await session.native.pressCombo('ctrl+a').catch(() => null);
    await sleep(30);
    await session.native.typeText(info.handle, 0);
    await sleep(40);
    await session.native.pressCombo('return');
    for (let attempt = 0; attempt < 5 && !hit; attempt++) {
      await sleep(attempt === 0 ? 320 : 220);
      searchOcr = await session.native.scanOcr(searchRegion).catch(() => null);
      if (searchOcr?.ok && Array.isArray(searchOcr.lines)) {
        hit = findChannelCardInSearchOcr(searchOcr.lines, winRect, info, { allowNameOnly: attempt >= 3 });
      }
    }
  }

  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Channel tidak ditemukan' });
    return {
      ok: false,
      code: 'CHANNEL_NOT_FOUND',
      channel: info.name,
      fromDatabase: Boolean(info.fromDatabase),
      reply: `Channel "${info.name}" tidak ditemukan.`
    };
  }

  session.emitCursorTarget(hit.rect, hit.text.slice(0, 26), { state: 'acting' });
  const clickRes = await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  if (!clickRes || !clickRes.ok) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Gagal klik channel' });
    return { ok: false, code: 'CLICK_FAILED', reply: 'Gagal membuka channel.' };
  }

  // Verifikasi halaman channel dengan area yang cukup lebar (mencakup banner/header, @handle, tab & chip Filter!)
  let verified = false;
  const verifyRegion = {
    x: winRect.x + Math.round(winRect.w * 0.04),
    y: winRect.y + Math.round(winRect.h * 0.13),
    w: Math.round(winRect.w * 0.74),
    h: Math.round(winRect.h * 0.50)
  };
  for (let v = 0; v < 4 && !verified; v++) {
    await sleep(v === 0 ? 320 : 240);
    const pageOcr = await session.native.scanOcr(verifyRegion).catch(() => null);
    if (pageOcr?.ok) {
      verified = verifyChannelPageOcr(pageOcr.lines, info);
    }
  }

  session.emit('cursor', { type: 'state', state: 'success', label: 'Selesai.' });
  return {
    ok: true,
    reply: 'Selesai.',
    channel: info.name,
    handle: info.handle,
    fromDatabase: Boolean(info.fromDatabase),
    verified,
    target: hit
  };
}

async function executeYoutubeChannelTab(session, action) {
  const rawTab = String(action.tab || '').toLowerCase().trim();
  const labels = YT_TAB_SPECS[rawTab] || [action.tab];
  const fg = await ensureYoutubeFocused(session);
  if (!fg) return { ok: false, code: 'YOUTUBE_NOT_FOUND', reply: 'YouTube belum terbuka.' };
  const winRect = getWinRect(fg);
  const tabRegion = {
    x: winRect.x + Math.round(winRect.w * 0.14),
    y: winRect.y + Math.round(winRect.h * 0.16),
    w: Math.round(winRect.w * 0.80),
    h: Math.round(winRect.h * 0.66)
  };
  const ocr = await session.native.scanOcr(tabRegion).catch(() => null);
  const candidateLines = ocr?.ok ? (ocr.lines || []).filter((ln) => ln?.rect && ln.rect.x >= winRect.x + Math.round(winRect.w * 0.18)) : [];
  const hit = findBestOcrMatch(candidateLines, labels[0], labels.slice(1), { minScore: 76 });
  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Tab tidak ditemukan' });
    return { ok: false, code: 'TAB_NOT_FOUND', reply: `Tab "${rawTab}" tidak ditemukan.` };
  }
  session.emitCursorTarget(hit.rect, hit.text.slice(0, 20), { state: 'acting' });
  const clickRes = await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  if (action.waitMs > 0) await sleep(action.waitMs);
  session.emit('cursor', { type: 'state', state: clickRes?.ok ? 'success' : 'error', label: clickRes?.ok ? 'Selesai.' : 'Gagal' });
  return { ok: Boolean(clickRes?.ok), tab: rawTab, target: hit, reply: clickRes?.ok ? 'Selesai.' : 'Gagal.' };
}

async function executeYoutubeSort(session, action) {
  const order = YT_SORT_SPECS[action.order] ? action.order : 'latest';
  const labels = YT_SORT_SPECS[order];
  const fg = await ensureYoutubeFocused(session);
  if (!fg) return { ok: false, code: 'YOUTUBE_NOT_FOUND', reply: 'YouTube belum terbuka.' };
  const winRect = getWinRect(fg);
  const sortRegion = {
    x: winRect.x + Math.round(winRect.w * 0.14),
    y: winRect.y + Math.round(winRect.h * 0.16),
    w: Math.round(winRect.w * 0.72),
    h: Math.round(winRect.h * 0.64)
  };
  let hit = null;
  for (let a = 0; a < 2 && !hit; a++) {
    if (a > 0) await sleep(360);
    const ocr = await session.native.scanOcr(sortRegion).catch(() => null);
    const cand = ocr?.ok ? (ocr.lines || []).filter((ln) => ln?.rect && ln.rect.x >= winRect.x + Math.round(winRect.w * 0.18)) : [];
    hit = findBestOcrMatch(cand, labels[0], labels.slice(1), { minScore: 74 });
  }
  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Urutan tidak ditemukan' });
    return { ok: false, code: 'SORT_NOT_FOUND', reply: `Pilihan "${labels[0]}" tidak ditemukan.` };
  }
  session.emitCursorTarget(hit.rect, hit.text, { state: 'acting' });
  const clickRes = await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  if (action.waitMs > 0) await sleep(action.waitMs);
  session.emit('cursor', { type: 'state', state: clickRes?.ok ? 'success' : 'error', label: clickRes?.ok ? 'Selesai.' : 'Gagal' });
  return { ok: Boolean(clickRes?.ok), order, target: hit, reply: clickRes?.ok ? 'Selesai.' : 'Gagal.' };
}

/**
 * Cari & klik video berdasarkan judul ATAU berdasarkan urutan ordinal (`index: 1..9` / `latest: true`).
 */
async function executeOpenYoutubeVideo(session, action) {
  const isOrdinal = Boolean(action.index || action.latest);
  const titleQuery = String(action.title || action.target || '').trim();
  if (!isOrdinal && !titleQuery) {
    return { ok: false, code: 'EMPTY_VIDEO_TITLE', reply: 'Judul video kosong.' };
  }

  // Smart redirect: jika router/caller mengirim title seperti "terbaru GadgetIn" atau "pertama dari Kok Bisa",
  // alihkan langsung ke youtube_combo (search channel di search bar -> masuk channel -> tab Video -> terbaru/ordinal)!
  if (!isOrdinal && titleQuery) {
    const mOrdCh = titleQuery.match(/^(terbaru|paling\s+baru|latest|newest|pertama|kedua|ketiga|keempat|kelima)\s+(?:(?:dari|di|milik)\s+)?(?:channel\s+)?(.+)$/i);
    if (mOrdCh && mOrdCh[2].trim() && !/^(?:ini|itu|sini|youtube)$/i.test(mOrdCh[2].trim())) {
      const chInfo = resolveYoutubeChannel(mOrdCh[2].trim());
      const tok = mOrdCh[1].toLowerCase().replace(/\s+/g, ' ');
      const isLatest = /^(?:terbaru|paling baru|latest|newest)$/.test(tok);
      const ordMap = { pertama: 1, kedua: 2, ketiga: 3, keempat: 4, kelima: 5 };
      if (chInfo && (chInfo.fromDatabase || /\b(?:dari|channel|milik)\b/i.test(titleQuery) || (isLatest && chInfo.name.split(/\s+/).length <= 4))) {
        return executeYoutubeCombo(session, {
          channel: chInfo.name,
          latest: isLatest,
          videoIndex: isLatest ? 0 : (ordMap[tok] || 1)
        });
      }
    }
  }

  session.emit('cursor', { type: 'thinking', label: isOrdinal ? (action.latest ? 'Video terbaru…' : `Video #${action.index}…`) : `Cari video "${titleQuery.slice(0, 14)}"…` });
  const fg = await ensureYoutubeFocused(session);
  if (!fg) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'YouTube belum terbuka' });
    return { ok: false, code: 'YOUTUBE_NOT_FOUND', reply: 'YouTube belum terbuka.' };
  }
  const winRect = getWinRect(fg);

  // Jika diminta "video terbaru", coba pindah ke tab Video lalu sortir "Terbaru" dulu (best-effort)
  let switchedToVideoTab = false;
  if (action.latest) {
    const tabRes = await executeYoutubeChannelTab(session, { tab: 'video', waitMs: 320 }).catch(() => null);
    if (tabRes?.ok) {
      switchedToVideoTab = true;
      await executeYoutubeSort(session, { order: 'latest', waitMs: 280 }).catch(() => null);
    }
  }

  const contentRegion = {
    x: winRect.x + Math.round(winRect.w * 0.05),
    y: winRect.y + Math.round(winRect.h * 0.14),
    w: Math.round(winRect.w * 0.93),
    h: Math.round(winRect.h * 0.84)
  };
  const scrollX = winRect.x + Math.round(winRect.w * 0.54);
  const scrollY = winRect.y + Math.round(winRect.h * 0.54);

  const filterNonVideoLines = (lines) => filterSponsoredCardLines(lines).filter((ln) => {
    const txt = String(ln?.text || '').trim();
    if (!txt || txt.length < 3) return false;
    if (/^(?:subscribe|disubscribe|subscribed|kunjungi situs|selengkapnya|tonton|bersponsor|sponsored|\+?\s*buat|telusuri|search|beranda|shorts|subscription|histori|playlist|tonton nanti)$/i.test(txt)) {
      return false;
    }
    return true;
  });

  let hit = null;
  let looksLikeWatchPage = false;
  const maxScrolls = (isOrdinal || action.preferOrganicResult) ? 1 : Math.min(4, Math.max(0, Number(action.maxScrolls ?? 3)));

  for (let step = 0; step <= maxScrolls; step++) {
    const ocr = await session.native.scanOcr(contentRegion).catch(() => null);
    if (ocr?.ok && Array.isArray(ocr.lines)) {
      if (step === 0) {
        const joined = ocr.lines.map((l) => String(l?.text || '')).join(' ');
        looksLikeWatchPage = /\b(?:live\s+chat|chat\s+teratas|sedang\s+menonton|streaming\s+dimulai|bagikan|tidak\s+suka|mode\s+khusus\s+subscriber)\b/i.test(joined);
      }
      if (action.preferOrganicResult) {
        hit = findBestOrganicSearchResult(ocr.lines, winRect, titleQuery);
        if (hit) break;
      } else if (isOrdinal) {
        hit = findOrdinalVideoInOcr(filterSponsoredCardLines(ocr.lines), winRect, action.index || 1);
        if (hit) break;
      } else {
        const cleanLines = filterNonVideoLines(ocr.lines);
        hit = findBestOcrMatch(cleanLines, titleQuery, [], { minScore: 56 });
        if (hit) break;

        // Jika sedang menonton video/live stream, jangan buang waktu scroll komentar/live chat — langsung cari di Search bar!
        if (step === 0 && looksLikeWatchPage && !action.fromSearchFallback && !action.noSearchFallback) {
          break;
        }

        if (step === 0 && !switchedToVideoTab) {
          const videoTab = (ocr.lines || []).find((ln) => {
            const relY = ln.rect.y - winRect.y;
            return relY > 200 && relY < 560 && /^(?:video|videos)$/i.test(String(ln.text || '').trim());
          });
          if (videoTab?.rect) {
            switchedToVideoTab = true;
            await session.native.clickAt(videoTab.rect.centerX, videoTab.rect.centerY, 'left', 1);
            await sleep(700);
            continue;
          }
        }
      }
    }
    if (step < maxScrolls) {
      await session.native.scroll(-620, scrollX, scrollY);
      await sleep(450);
    }
  }

  // Fallback pintar: saat sedang di halaman video/live stream (atau judul tidak tampak), ketik judul di Search bar YouTube lalu klik!
  if (!hit && !isOrdinal && !action.fromSearchFallback && !action.noSearchFallback && looksLikeWatchPage) {
    session.emit('cursor', { type: 'motion', kind: 'type', label: `Search "${titleQuery.slice(0, 14)}"…` });
    await focusYoutubeSearchBox(session, winRect, { fast: true });
    await session.native.pressCombo('ctrl+a').catch(() => null);
    await sleep(30);
    await session.native.typeText(titleQuery, 0);
    await sleep(40);
    await session.native.pressCombo('return');
    const searchRegion = {
      x: winRect.x + Math.round(winRect.w * 0.08),
      y: winRect.y + Math.round(winRect.h * 0.17),
      w: Math.round(winRect.w * 0.84),
      h: Math.round(winRect.h * 0.72)
    };
    for (let a = 0; a < 5 && !hit; a++) {
      await sleep(a === 0 ? 550 : 280);
      const sOcr = await session.native.scanOcr(searchRegion).catch(() => null);
      if (sOcr?.ok && Array.isArray(sOcr.lines)) {
        hit = findBestOcrMatch(filterNonVideoLines(sOcr.lines), titleQuery, [], { minScore: 58 });
      }
    }
  }

  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Video tidak ditemukan' });
    return {
      ok: false,
      code: 'VIDEO_NOT_FOUND',
      reply: isOrdinal ? 'Video tidak ditemukan.' : `Video "${titleQuery.slice(0, 24)}" tidak ditemukan.`
    };
  }

  session.emitCursorTarget(hit.rect, hit.text.slice(0, 28), { state: 'acting' });
  const clickRes = await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  session.emit('cursor', { type: 'state', state: clickRes?.ok ? 'success' : 'error', label: clickRes?.ok ? 'Selesai.' : 'Gagal' });
  return {
    ok: Boolean(clickRes?.ok),
    source: 'ocr',
    openedVideo: Boolean(clickRes?.ok),
    reply: clickRes?.ok ? 'Selesai.' : 'Gagal memutar video.',
    switchedToVideoTab,
    isOrdinal,
    target: hit
  };
}

/**
 * Rangkaian 1-kalimat: buka channel -> (opsional) tab / search / sortir -> buka video (terbaru / urutan / judul).
 */
async function executeYoutubeCombo(session, action) {
  const chRes = await executeOpenYoutubeChannel(session, {
    channel: action.channel,
    directUrl: Boolean(action.directUrl)
  });
  if (!chRes.ok) return chRes;
  if (action.directUrl) await sleep(900);

  if (action.tab) {
    await executeYoutubeChannelTab(session, { tab: action.tab, waitMs: 320 }).catch(() => null);
  }
  if (action.searchQuery) {
    await session.native.pressCombo('/').catch(() => null);
    await sleep(45);
    await session.native.pressCombo('ctrl+a').catch(() => null);
    await session.native.typeText(action.searchQuery, 0);
    await session.native.pressCombo('return');
    await sleep(900);
    if (action.pickFirst) {
      return executeOpenYoutubeVideo(session, { index: 1 });
    }
    return { ok: true, reply: 'Selesai.', channel: chRes.channel, query: action.searchQuery };
  }
  if (action.videoTitle) {
    return executeOpenYoutubeVideo(session, { title: action.videoTitle });
  }
  if (action.latest || action.videoIndex) {
    return executeOpenYoutubeVideo(session, { index: action.videoIndex || 1, latest: Boolean(action.latest) });
  }
  return chRes;
}

async function openPlayerSettingsMenu(session, winRect) {
  await hoverVideoPlayerCenter(session, winRect);
  const ctrlRegion = {
    x: winRect.x + Math.round(winRect.w * 0.52),
    y: winRect.y + Math.round(winRect.h * 0.52),
    w: Math.round(winRect.w * 0.46),
    h: Math.round(winRect.h * 0.44)
  };
  let ocr = await session.native.scanOcr(ctrlRegion).catch(() => null);
  const gearHint = ocr?.ok ? findBestOcrMatch(ocr.lines, 'Quality', ['Kualitas', 'Playback speed', 'Kecepatan', 'Settings', 'Pengaturan']) : null;
  if (!gearHint) {
    // Fallback klik posisi tombol gerigi (Settings) kanan bawah player YouTube standar
    const gx = winRect.x + Math.round(winRect.w * 0.62);
    const gy = winRect.y + Math.round(winRect.h * 0.72);
    await session.native.clickAt(gx, gy, 'left', 1).catch(() => null);
    await sleep(220);
    ocr = await session.native.scanOcr(ctrlRegion).catch(() => null);
  }
  return { ocr, ctrlRegion };
}

async function executeYoutubeQuality(session, action) {
  const q = String(action.quality || '1080p');
  const fg = await ensureYoutubeFocused(session);
  const winRect = getWinRect(fg);
  const { ocr: firstOcr, ctrlRegion } = await openPlayerSettingsMenu(session, winRect);
  let ocr = firstOcr;
  let hit = ocr?.ok ? findBestOcrMatch(ocr.lines, q) : null;
  if (!hit && ocr?.ok) {
    const qMenu = findBestOcrMatch(ocr.lines, 'Quality', ['Kualitas', 'Settings', 'Pengaturan']);
    if (qMenu) {
      session.emitCursorTarget(qMenu.rect, qMenu.text, { state: 'acting' });
      await session.native.clickAt(qMenu.rect.centerX, qMenu.rect.centerY, 'left', 1);
      await sleep(240);
      ocr = await session.native.scanOcr(ctrlRegion).catch(() => null);
      hit = ocr?.ok ? findBestOcrMatch(ocr.lines, q) : null;
    }
  }
  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Menu kualitas belum terbuka' });
    return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Buka menu pengaturan video dulu agar ${q} terlihat.` };
  }
  session.emitCursorTarget(hit.rect, hit.text, { state: 'success' });
  await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  return { ok: true, reply: 'Selesai.', quality: q, target: hit };
}

async function executeYoutubeSpeed(session, action) {
  const rateStr = String(action.speed || 'Normal').trim();
  const alts = /^(?:1|1\.0|1\.0x|normal)$/i.test(rateStr) ? ['Normal', '1', '1.0'] : [rateStr.replace(/x$/i, ''), rateStr.replace('.', ',')];
  const fg = await ensureYoutubeFocused(session);
  const winRect = getWinRect(fg);
  const { ocr: firstOcr, ctrlRegion } = await openPlayerSettingsMenu(session, winRect);
  let ocr = firstOcr;
  let hit = ocr?.ok ? findBestOcrMatch(ocr.lines, rateStr, alts, { minScore: 70 }) : null;
  if (!hit && ocr?.ok) {
    const spMenu = findBestOcrMatch(ocr.lines, 'Playback speed', ['Kecepatan', 'Kecepatan pemutaran', 'Speed']);
    if (spMenu) {
      session.emitCursorTarget(spMenu.rect, spMenu.text, { state: 'acting' });
      await session.native.clickAt(spMenu.rect.centerX, spMenu.rect.centerY, 'left', 1);
      await sleep(240);
      ocr = await session.native.scanOcr(ctrlRegion).catch(() => null);
      hit = ocr?.ok ? findBestOcrMatch(ocr.lines, rateStr, alts, { minScore: 70 }) : null;
    }
  }
  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Menu kecepatan belum terbuka' });
    return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Kecepatan ${rateStr} tidak terlihat.` };
  }
  session.emitCursorTarget(hit.rect, hit.text, { state: 'success' });
  await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  return { ok: true, reply: 'Selesai.', speed: rateStr, target: hit };
}

async function executeYoutubeSkipAd(session) {
  const fg = await ensureYoutubeFocused(session);
  const winRect = getWinRect(fg);
  const adRegion = {
    x: winRect.x + Math.round(winRect.w * 0.56),
    y: winRect.y + Math.round(winRect.h * 0.55),
    w: Math.round(winRect.w * 0.42),
    h: Math.round(winRect.h * 0.36)
  };
  const ocr = await session.native.scanOcr(adRegion).catch(() => null);
  const hit = ocr?.ok ? findBestOcrMatch(ocr.lines, 'Lewati', ['Skip', 'Skip Ad', 'Skip Ads', 'Lewati iklan'], { minScore: 68 }) : null;
  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Tidak ada iklan' });
    return { ok: false, code: 'AD_SKIP_NOT_FOUND', reply: 'Tombol lewati tidak terlihat.' };
  }
  session.emitCursorTarget(hit.rect, hit.text, { state: 'success' });
  await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  return { ok: true, reply: 'Selesai.', target: hit };
}

async function executeYoutubeTopic(session, action) {
  const topic = String(action.topic || '').trim();
  if (!topic) return { ok: false, reply: 'Topik kosong.' };
  const fg = await ensureYoutubeFocused(session);
  const winRect = getWinRect(fg);
  const chipRegion = {
    x: winRect.x + Math.round(winRect.w * 0.04),
    y: winRect.y + Math.round(winRect.h * 0.11),
    w: Math.round(winRect.w * 0.92),
    h: Math.round(winRect.h * 0.13)
  };
  const ocr = await session.native.scanOcr(chipRegion).catch(() => null);
  const hit = ocr?.ok ? findBestOcrMatch(ocr.lines, topic, [], { minScore: 72 }) : null;
  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Topik tidak ditemukan' });
    return { ok: false, code: 'TOPIC_NOT_FOUND', reply: `Topik "${topic}" tidak ditemukan.` };
  }
  session.emitCursorTarget(hit.rect, hit.text, { state: 'success' });
  await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  return { ok: true, reply: 'Selesai.', topic, target: hit };
}

async function executeYoutubeVideoAction(session, action) {
  const op = String(action.op || '').toLowerCase();
  const fg = await ensureYoutubeFocused(session);
  const winRect = getWinRect(fg);
  const actionRegion = {
    x: winRect.x + Math.round(winRect.w * 0.04),
    y: winRect.y + Math.round(winRect.h * 0.50),
    w: Math.round(winRect.w * 0.72),
    h: Math.round(winRect.h * 0.48)
  };

  if (op === 'comments') {
    await session.native.scroll(-680, winRect.x + Math.round(winRect.w * 0.36), winRect.y + Math.round(winRect.h * 0.65));
    session.emit('cursor', { type: 'state', state: 'success', label: 'Selesai.' });
    return { ok: true, op, reply: 'Selesai.' };
  }

  if (op === 'comment_write') {
    const text = String(action.text || '').trim();
    if (!text) return { ok: false, reply: 'Isi komentar kosong.' };
    const scrollX = winRect.x + Math.round(winRect.w * 0.36);
    const scrollY = winRect.y + Math.round(winRect.h * 0.65);
    let boxHit = null;
    for (let i = 0; i < 3 && !boxHit; i++) {
      const ocr = await session.native.scanOcr(actionRegion).catch(() => null);
      boxHit = ocr?.ok ? findBestOcrMatch(ocr.lines, 'Tambahkan komentar', ['Add a comment', 'Tulis komentar', 'Komentar'], { minScore: 60 }) : null;
      if (!boxHit && i < 2) {
        await session.native.scroll(-580, scrollX, scrollY);
        await sleep(350);
      }
    }
    if (!boxHit) {
      session.emit('cursor', { type: 'state', state: 'error', label: 'Kolom komentar tak ketemu' });
      return { ok: false, code: 'COMMENT_BOX_NOT_FOUND', reply: 'Kolom komentar tidak ditemukan.' };
    }
    session.emitCursorTarget(boxHit.rect, 'Komentar', { state: 'acting' });
    await session.native.clickAt(boxHit.rect.centerX, boxHit.rect.centerY, 'left', 1);
    await sleep(160);
    await session.native.typeText(text, 2);
    // JANGAN otomatis menekan tombol Kirim komentar tanpa konfirmasi SafetyGate!
    session.emit('cursor', { type: 'state', state: 'success', label: 'Siap dikirim.' });
    return { ok: true, op, reply: 'Komentar diketik.', text };
  }

  if (op === 'comment_submit') {
    const ocr = await session.native.scanOcr(actionRegion).catch(() => null);
    const btn = ocr?.ok ? findBestOcrMatch(ocr.lines, 'Komentar', ['Comment'], { minScore: 76 }) : null;
    if (!btn) return { ok: false, code: 'COMMENT_SUBMIT_NOT_FOUND', reply: 'Tombol kirim komentar tidak ditemukan.' };
    session.emitCursorTarget(btn.rect, btn.text, { state: 'acting' });
    await session.native.clickAt(btn.rect.centerX, btn.rect.centerY, 'left', 1);
    return { ok: true, op, reply: 'Selesai.' };
  }

  const labelMap = {
    like: ['Suka', 'Like'],
    dislike: ['Tidak suka', 'Dislike'],
    save: ['Simpan', 'Save', 'Tonton nanti', 'Watch later'],
    share: ['Bagikan', 'Share'],
    description: ['...lainnya', 'lainnya', '...more', 'more']
  };
  const labels = labelMap[op];
  if (!labels) return { ok: false, reply: 'Aksi video tidak dikenal.' };

  let ocr = await session.native.scanOcr(actionRegion).catch(() => null);
  let hit = ocr?.ok ? findBestOcrMatch(ocr.lines, labels[0], labels.slice(1), { minScore: 68 }) : null;
  if (!hit) {
    await session.native.scroll(-280, winRect.x + Math.round(winRect.w * 0.36), winRect.y + Math.round(winRect.h * 0.65));
    await sleep(260);
    ocr = await session.native.scanOcr(actionRegion).catch(() => null);
    hit = ocr?.ok ? findBestOcrMatch(ocr.lines, labels[0], labels.slice(1), { minScore: 68 }) : null;
  }
  if (!hit) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Tombol tidak ditemukan' });
    return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Tombol "${labels[0]}" tidak terlihat.` };
  }
  session.emitCursorTarget(hit.rect, hit.text, { state: 'success' });
  await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
  return { ok: true, op, reply: 'Selesai.', target: hit };
}

async function executeYoutubeAddAlias(session, action) {
  const res = addChannelAlias(action.channel, action.alias);
  session.emit('cursor', { type: 'state', state: res.ok ? 'success' : 'error', label: res.ok ? 'Selesai.' : 'Gagal' });
  return {
    ok: res.ok,
    ...res,
    reply: res.ok ? 'Selesai.' : (res.error || 'Gagal menyimpan alias.')
  };
}

async function executeScanYoutubeSubscriptions(session) {
  session.emit('cursor', { type: 'thinking', label: 'Memindai subscription…' });
  const res = await scanAllSubscribedChannels(session.native, { verbose: false });
  session.emit('cursor', { type: 'state', state: res.total > 0 ? 'success' : 'error', label: res.total > 0 ? 'Selesai.' : 'Kosong' });
  return {
    ok: res.total > 0,
    total: res.total,
    file: res.outFile,
    reply: res.total > 0 ? `Selesai. (${res.total})` : 'Tidak ada channel.'
  };
}

module.exports = {
  YT_NAV_URLS,
  ensureYoutubeFocused,
  computeHamburgerPoint,
  focusYoutubeSearchBox,
  findChannelCardInSearchOcr,
  verifyChannelPageOcr,
  findOrdinalVideoInOcr,
  filterSponsoredCardLines,
  findBestOrganicSearchResult,
  executeYoutubeMenu,
  executeYoutubeNav,
  executeYoutubeSearchInline,
  executeOpenYoutubeChannel,
  executeYoutubeChannelTab,
  executeYoutubeSort,
  executeOpenYoutubeVideo,
  executeYoutubeCombo,
  executeYoutubeQuality,
  executeYoutubeSpeed,
  executeYoutubeSkipAd,
  executeYoutubeTopic,
  executeYoutubeVideoAction,
  executeYoutubeAddAlias,
  executeScanYoutubeSubscriptions
};
