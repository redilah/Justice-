/**
 * Justice King — YouTube Subscription Scanner (core/youtubeScanner.js)
 *
 * Memindai daftar channel YouTube yang di-subscribe pengguna secara 100% lokal via Windows.Media.Ocr
 * dan menyimpannya ke `data/youtube_channels.json` (gitignored, zero-leak).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { sleep } = require('./utils');

const HANDLE_LINE_RE = /^@([a-zA-Z0-9._-]+)(?:\s*[•·|,]\s*(.+))?$/;
const NOISE_NAME_RE = /^(?:semua\s+subscription|all\s+subscriptions?|paling\s+relevan|most\s+relevant|a-z|aktivitas\s+baru|new\s+activity|disubscribe|subscribed|subscribe|youtube|telusuri|search|\+?\s*buat|create|beranda|home|shorts|subscription|langganan|histori|history|playlist|tonton\s+nanti|watch\s+later|anda|you|notifikasi|notifications?)$/i;

function cleanChannelName(rawName, handle = '') {
  let s = String(rawName || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/\s+(?:[eoO0©®✓✔◇◈●◎•·]|[dD][oO0])$/, '').trim();
  s = s.replace(/^[\s•·|]+/, '').replace(/\s+[•·|]+$/, '').trim();
  s = s
    .replace(/\bAl\b/g, 'AI')
    .replace(/\s+I\s+(?=AI|architecture|design)/gi, ' | ')
    .replace(/\bOpenAl\b/g, 'OpenAI')
    .replace(/\bIndiaAl\b/g, 'IndiaAI')
    .replace(/\bDeepLearningAl\b/g, 'DeepLearningAI')
    .replace(/\bGadgetln\b/g, 'GadgetIn')
    .replace(/\bAgusleoHalim\b/g, 'Agusleo Halim');
  if (/\bAI\b/i.test(handle) && /Al\b/.test(s)) s = s.replace(/Al\b/g, 'AI');
  if (!s && handle) {
    s = handle.replace(/^@/, '').replace(/[_-]+/g, ' ').trim();
  }
  return s;
}

function cleanHandle(rawHandle) {
  let h = String(rawHandle || '').trim();
  if (!h) return '';
  if (!h.startsWith('@')) h = '@' + h;
  h = h.replace(/\s+/g, '');
  const map = {
    '@OpenAl': '@OpenAI',
    '@lndodax': '@Indodax',
    '@lndrawanNugroho': '@IndrawanNugroho',
    '@lndiaAl': '@IndiaAI',
    '@Muselndonesia': '@MuseIndonesia',
    '@Acaralnfografis': '@AcaraInfografis',
    '@KevinHendrawanlnvesting': '@KevinHendrawanInvesting',
    '@MilndonesiaXiaomi': '@MiIndonesiaXiaomi',
    '@Deepleamingai': '@DeepLearningAI',
    '@Gadgetln': '@GadgetIn',
    '@ltssssss_Jack': '@Itssssss_Jack'
  };
  return map[h] || h;
}

function extractSubscribers(metaText) {
  const s = String(metaText || '').trim();
  if (!s) return '';
  const m = s.match(/([\d.,]+\s*(?:jt|rb|M|K|B)?\s*(?:subscriber|pelanggan|pengikut)?)/i);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

function extractChannelsFromFeedOcr(lines, winRect) {
  const minX = winRect.x + Math.round(winRect.w * 0.16);
  const maxX = winRect.x + Math.round(winRect.w * 0.72);
  const minY = winRect.y + Math.round(winRect.h * 0.14);
  const maxY = winRect.y + Math.round(winRect.h * 0.99);

  const area = (lines || [])
    .filter((ln) => ln?.rect && ln.rect.x >= minX && ln.rect.x <= maxX && ln.rect.y >= minY && ln.rect.y <= maxY)
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

  const results = [];
  for (let i = 0; i < area.length; i++) {
    const ln = area[i];
    const txt = String(ln.text || '').trim();
    const hm = txt.match(HANDLE_LINE_RE);
    if (!hm) continue;

    let bestNameLine = null;
    let bestDist = Infinity;
    for (let j = i - 1; j >= 0; j--) {
      const cand = area[j];
      const dy = ln.rect.y - cand.rect.y;
      if (dy < 12) continue;
      if (dy > 85) break;
      const dx = Math.abs(cand.rect.x - ln.rect.x);
      if (dx > 80) continue;
      const cTxt = String(cand.text || '').trim();
      if (!cTxt || cTxt.startsWith('@') || /^disubscribe$/i.test(cTxt) || NOISE_NAME_RE.test(cTxt)) continue;
      if (dy < bestDist) {
        bestDist = dy;
        bestNameLine = cand;
      }
    }

    const handle = cleanHandle(hm[1]);
    const rawName = bestNameLine ? bestNameLine.text : hm[1];
    const name = cleanChannelName(rawName, handle);
    if (!name || name.length < 2 || name.length > 80 || NOISE_NAME_RE.test(name)) continue;

    results.push({
      name,
      handle,
      subscribers: extractSubscribers(hm[2] || ''),
      source: 'subscription'
    });
  }
  return results;
}

function extractChannelsFromSidebarOcr(lines, winRect) {
  const minX = winRect.x + Math.round(winRect.w * 0.03);
  const maxX = winRect.x + Math.round(winRect.w * 0.19);
  const sorted = (lines || [])
    .filter((ln) => ln?.rect && ln.rect.x >= minX && ln.rect.x <= maxX)
    .sort((a, b) => a.rect.y - b.rect.y);

  let startY = -1;
  for (const ln of sorted) {
    if (/^(?:subscription|subscriptions|langganan)$/i.test(String(ln.text || '').trim())) {
      startY = ln.rect.y + ln.rect.h + 4;
      break;
    }
  }
  if (startY < 0) return [];

  const items = [];
  for (const ln of sorted) {
    if (ln.rect.y < startY) continue;
    const raw = String(ln.text || '').trim();
    if (/^(?:tampilkan lebih|show (?:more|fewer)|lainnya|explore|jelajahi|setelan|settings|bantuan|help|kirim masukan)/i.test(raw)) break;
    const name = cleanChannelName(raw);
    if (!name || name.length < 2 || name.length > 48 || NOISE_NAME_RE.test(name)) continue;
    items.push({ name, handle: '', subscribers: '', source: 'sidebar' });
  }
  return items;
}

async function ensureYoutubeWindow(native) {
  const ytProc = ['msedge', 'chrome', 'ApplicationFrameHost'];
  let foc = await native.windowControl('focus', { processNames: ytProc, titleKeywords: ['youtube'] }).catch(() => null);
  if (!foc || !foc.ok) {
    await native.launchExternal('shell:AppsFolder\\www.youtube.com-54E21B02_pd8mbgmqs65xy!App', 'https://www.youtube.com/feed/channels');
    for (let i = 0; i < 14; i++) {
      await sleep(350);
      foc = await native.windowControl('focus', { processNames: ytProc, titleKeywords: ['youtube'] }).catch(() => null);
      if (foc && foc.ok) break;
    }
  }
  if (!foc || !foc.ok) throw new Error('Jendela YouTube tidak ditemukan / gagal dibuka.');
  await sleep(500);
  const fg = await native.getForeground().catch(() => foc);
  return { hwnd: Number(foc.hwnd || fg.hwnd), rect: fg.rect || foc.rect };
}

async function navigateToAllSubscriptions(native, ytHwnd, winRect) {
  const checkIsAllSubs = (lines) => (lines || []).some((l) => /semua\s+subscription|all\s+subscriptions?/i.test(l.text || '') && l.rect.x < winRect.x + winRect.w * 0.5 && l.rect.y < winRect.y + winRect.h * 0.35);
  const findAllSubsBtn = (lines) => (lines || []).find((l) => /semua\s+subscription|all\s+subscriptions?|kelola|manage/i.test(l.text || '') && l.rect.x > winRect.x + winRect.w * 0.5 && l.rect.y < winRect.y + winRect.h * 0.35);

  let ocr = await native.scanOcr(winRect).catch(() => null);
  if (ocr?.ok && checkIsAllSubs(ocr.lines)) {
    await native.clickAt(winRect.x + Math.round(winRect.w * 0.5), winRect.y + Math.round(winRect.h * 0.14), 'left', 1).catch(() => null);
    await native.pressCombo('home').catch(() => null);
    await sleep(250);
    return true;
  }

  let allBtn = ocr?.ok ? findAllSubsBtn(ocr.lines) : null;
  if (allBtn) {
    await native.clickAt(allBtn.rect.centerX, allBtn.rect.centerY, 'left', 1);
    await sleep(1200);
    return true;
  }

  const findSidebarSub = (lines) => (lines || []).find((l) => l.rect.x < winRect.x + winRect.w * 0.2 && l.rect.y > winRect.y + 120 && /^(?:subscription|subscriptions|langganan)$/i.test(String(l.text || '').trim()));
  let subLine = ocr?.ok ? findSidebarSub(ocr.lines) : null;

  if (!subLine) {
    const ytLogo = (ocr?.lines || []).find((l) => l.rect.y - winRect.y > 40 && l.rect.y - winRect.y < 150 && /youtube/i.test(l.text || ''));
    const hx = winRect.x + (winRect.x < 0 ? 64 : 52);
    const hy = ytLogo ? ytLogo.rect.centerY : (winRect.y + 90);
    await native.clickAt(hx, hy, 'left', 1);
    await sleep(500);
    const sbOcr = await native.scanOcr({ x: winRect.x, y: winRect.y, w: Math.round(winRect.w * 0.24), h: winRect.h }).catch(() => null);
    subLine = sbOcr?.ok ? findSidebarSub(sbOcr.lines) : null;
  }

  if (!subLine) {
    throw new Error('Menu Subscription tidak ditemukan di sidebar YouTube.');
  }

  await native.clickAt(subLine.rect.centerX, subLine.rect.centerY, 'left', 1);
  await sleep(1300);

  ocr = await native.scanOcr({ x: winRect.x + Math.round(winRect.w * 0.5), y: winRect.y + 120, w: Math.round(winRect.w * 0.5), h: 240 }).catch(() => null);
  allBtn = ocr?.ok ? findAllSubsBtn(ocr.lines) : null;
  if (!allBtn) {
    throw new Error('Tombol "Semua subscription" tidak ditemukan.');
  }
  await native.clickAt(allBtn.rect.centerX, allBtn.rect.centerY, 'left', 1);
  await sleep(1500);
  return true;
}

async function scanAllSubscribedChannels(native, opts = {}) {
  const { hwnd: ytHwnd, rect: winRect } = await ensureYoutubeWindow(native);
  await navigateToAllSubscriptions(native, ytHwnd, winRect);

  const scanRegion = {
    x: winRect.x + Math.round(winRect.w * 0.15),
    y: winRect.y + Math.round(winRect.h * 0.13),
    w: Math.round(winRect.w * 0.65),
    h: Math.round(winRect.h * 0.85)
  };
  const scrollX = winRect.x + Math.round(winRect.w * 0.45);
  const scrollY = winRect.y + Math.round(winRect.h * 0.55);

  const merged = new Map();
  const maxScrolls = Number(opts.maxScrolls) || 90;
  let idleRounds = 0;

  for (let i = 0; i < maxScrolls; i++) {
    const fg = await native.getForeground().catch(() => null);
    if (!fg || Number(fg.hwnd) !== ytHwnd) {
      if (opts.verbose !== false) console.log(`[ABORT] step ${i}: fokus berpindah dari YouTube`);
      break;
    }

    const ocr = await native.scanOcr(scanRegion).catch(() => null);
    const found = ocr?.ok ? extractChannelsFromFeedOcr(ocr.lines, winRect) : [];
    let added = 0;
    for (const ch of found) {
      const key = (ch.handle || ch.name).toLowerCase();
      if (!merged.has(key)) {
        merged.set(key, ch);
        added++;
      } else {
        const prev = merged.get(key);
        if (!prev.subscribers && ch.subscribers) prev.subscribers = ch.subscribers;
      }
    }
    if (opts.verbose !== false) {
      console.log(`[SCAN ${i}] found=${found.length} added=${added} total=${merged.size}`);
    }

    if (added === 0) {
      idleRounds++;
      if (idleRounds >= 4) break;
    } else {
      idleRounds = 0;
    }

    await native.scroll(-760, scrollX, scrollY);
    await sleep(450);
  }

  const channels = Array.from(merged.values());
  const dataDir = path.resolve(__dirname, '..', 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const outFile = opts.outFile || path.join(dataDir, 'youtube_channels.json');
  const payload = {
    updatedAt: new Date().toISOString(),
    total: channels.length,
    channels
  };
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), 'utf8');
  return { outFile, total: channels.length, channels };
}

module.exports = {
  cleanChannelName,
  cleanHandle,
  extractChannelsFromFeedOcr,
  extractChannelsFromSidebarOcr,
  scanAllSubscribedChannels
};
