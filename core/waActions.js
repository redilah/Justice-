/**
 * Justice King v2.0 — WhatsApp UI & Chat Action Engine (core/waActions.js)
 *
 * Ekstraksi bersih dari core/session.js untuk seluruh interaksi WhatsApp Desktop:
 * - Guard anti-kotak Search & anti-klik tombol [+] Add File pada Media Preview
 * - Navigasi sidebar rail (Chats/Calls/Status/Channels/Communities/Archived/Settings)
 * - Kontrol Status Viewer (pause/close/step)
 * - Pencarian daftar chat cepat (anti-preview baris pesan) & verifikasi header panel kanan
 * - Search WA eksplisit & kirim pesan
 */
'use strict';

const config = require('../config');
const { findBestOcrMatch } = require('./ocrMatcher');
const { detectProfile, resolveDefaultClick } = require('./appContext');
const { APP_MAP, resolveWaContact } = require('./grammar');
const { meanAbsDiff } = require('./changeGate');
const youtubeActions = require('./youtubeActions');
const { sleep, getWinRect } = require('./utils');

function isSameRectApprox(a, b, tol = 24) {
  if (!a || !b) return false;
  return (
    Math.abs((a.x || 0) - (b.x || 0)) <= tol &&
    Math.abs((a.y || 0) - (b.y || 0)) <= tol &&
    Math.abs((a.w || 0) - (b.w || 0)) <= tol &&
    Math.abs((a.h || 0) - (b.h || 0)) <= tol
  );
}

function isLikelySearchFocus(focused, winRect) {
  if (!focused || !focused.ok) return false;
  const label = `${focused.name || ''} ${focused.automationId || ''}`.toLowerCase();
  if (/\b(?:search|cari|telusuri|mulai chat baru|search or start|new chat)\b/i.test(label)) {
    return true;
  }
  const r = focused.rect;
  if (r && r.w > 0 && r.h > 0 && winRect && winRect.w > 120 && winRect.h > 120) {
    const inLeftPane = r.centerX < winRect.x + winRect.w * 0.42;
    const inTopBar = r.centerY < winRect.y + winRect.h * 0.25;
    if (inLeftPane && inTopBar) return true;
  }
  return false;
}

async function isWaSendToPickerOpen(session, fg) {
  const winRect = getWinRect(fg, 1920, 1080);
  const re = /\b(?:send\s+message\s+to|kirim\s+pesan\s+ke|search\s+name,\s*number|cari\s+nama,\s*nomor)\b/i;

  if (typeof session.native.scanOcr === 'function') {
    try {
      const midTop = {
        x: winRect.x + Math.round(winRect.w * 0.16),
        y: winRect.y + Math.round(winRect.h * 0.04),
        w: Math.round(winRect.w * 0.68),
        h: Math.round(winRect.h * 0.30)
      };
      const ocr = await session.native.scanOcr(midTop);
      if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
        if (ocr.lines.some((ln) => re.test(String(ln?.text || '')))) {
          return { open: true, source: 'ocr' };
        }
      }
    } catch (_) {}
  }

  if (typeof session.native.snapshotUia === 'function') {
    try {
      const snapRes = await session.takeSnapshot({ maxElements: 90 });
      if (snapRes && snapRes.ok && Array.isArray(snapRes.snapshot?.elements)) {
        if (snapRes.snapshot.elements.some((el) => re.test(String(el?.name || el?.help || '')))) {
          return { open: true, source: 'uia' };
        }
      }
    } catch (_) {}
  }

  return { open: false };
}

async function findWaMediaPreviewInfo(session, fg) {
  const winRect = getWinRect(fg, 1920, 1080);
  const rightMinX = winRect.x + Math.round(winRect.w * 0.85);
  const bottomMinY = winRect.y + Math.round(winRect.h * 0.78);

  // Fast-path ~8ms: bila fokus UIA jelas kotak pesan normal di bawah kanan ("Type a message" / "Ketik pesan"),
  // maka modal pratinjau media sedang TIDAK terbuka -> lewati UIA + OCR!
  if (typeof session.native.getFocusedElement === 'function') {
    try {
      const focused = await session.native.getFocusedElement();
      const fRole = String(focused?.role || '').toLowerCase();
      const fName = String(focused?.name || '').trim();
      const fRect = focused?.rect;
      if (
        focused &&
        focused.ok &&
        (fRole === 'edit' || fRole === 'document') &&
        /\b(?:type\s+a\s+message|ketik\s+pesan)\b/i.test(fName) &&
        !/\b(?:caption|keterangan|search|cari)\b/i.test(fName) &&
        fRect &&
        fRect.w > 80 &&
        fRect.centerY >= winRect.y + Math.round(winRect.h * 0.84)
      ) {
        return { isPreviewOpen: false, captionBox: null, sendBtn: null, fastPath: true, focusedRect: fRect };
      }
    } catch (_) {}
  }

  let captionBox = null;
  let sendBtn = null;

  // Lapis 1 cepat (~60ms): OCR sempit pada pita "Add a caption"
  if (typeof session.native.scanOcr === 'function') {
    try {
      const capRegion = {
        x: winRect.x + Math.round(winRect.w * 0.32),
        y: winRect.y + Math.round(winRect.h * 0.66),
        w: Math.round(winRect.w * 0.60),
        h: Math.round(winRect.h * 0.22)
      };
      const ocr = await session.native.scanOcr(capRegion);
      if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
        const hit = ocr.lines.find((ln) => /\b(?:add\s+a\s+caption|tambah(?:kan)?\s+keterangan)\b/i.test(String(ln?.text || '')));
        if (hit && hit.rect) {
          captionBox = { source: 'ocr', rect: hit.rect, name: hit.text };
        }
      }
    } catch (_) {}
  }

  // Lapis 2: UIA hanya bila OCR pita caption belum mendeteksi modal pratinjau
  if (!captionBox && typeof session.native.snapshotUia === 'function') {
    try {
      const snapRes = await session.takeSnapshot({ maxElements: 80 });
      if (snapRes && snapRes.ok && Array.isArray(snapRes.snapshot?.elements)) {
        for (const el of snapRes.snapshot.elements) {
          if (!el || !el.rect || el.rect.w <= 0 || el.rect.h <= 0) continue;
          const nm = String(el.name || el.help || el.automationId || '').trim();
          if (!captionBox && /\b(?:add\s+a\s+caption|tambah(?:kan)?\s+keterangan|caption|keterangan)\b/i.test(nm) && el.rect.centerX > winRect.x + winRect.w * 0.30) {
            captionBox = { source: 'uia', rect: el.rect, name: nm };
          }
          if (!sendBtn && ['button', 'splitbutton'].includes(String(el.role || '').toLowerCase()) && /^(?:send|kirim)\b/i.test(nm) && el.rect.centerX >= rightMinX && el.rect.centerY >= bottomMinY) {
            sendBtn = { source: 'uia', rect: el.rect, name: nm };
          }
        }
      }
    } catch (_) {}
  }

  return {
    isPreviewOpen: Boolean(captionBox || sendBtn),
    captionBox,
    sendBtn
  };
}

async function ensureWaComposerFocused(session, fg) {
  const winRect = getWinRect(fg, 1920, 1080);
  // Saat modal pratinjau media WA terbuka, JANGAN pernah klik ry=0.91 karena itu tombol [+] Add File!
  const preview = await findWaMediaPreviewInfo(session, fg);
  if (preview.isPreviewOpen) {
    const capPt = preview.captionBox?.rect
      ? { x: preview.captionBox.rect.centerX, y: preview.captionBox.rect.centerY }
      : { x: Math.round(winRect.x + winRect.w * 0.56), y: Math.round(winRect.y + winRect.h * 0.77) };
    await session.native.clickAt(capPt.x, capPt.y, 'left', 1);
    await sleep(90);
    return { ok: true, mode: 'media-preview-caption', point: capPt };
  }

  const canCache = Boolean(session.uiCache && session.uiCache.enabled && fg && fg.rect && fg.rect.w > 120);
  const composerKey = 'wa:composer';
  const cachedComposer = canCache ? session.uiCache.lookup(fg, composerKey) : null;
  const fallbackPt = resolveDefaultClick(fg);
  const targetPt = cachedComposer ? { x: cachedComposer.x, y: cachedComposer.y, rect: cachedComposer.rect } : fallbackPt;

  await session.native.clickAt(targetPt.x, targetPt.y, 'left', 1);
  await sleep(90);

  let usedCache = Boolean(cachedComposer);
  if (typeof session.native.getFocusedElement === 'function') {
    try {
      let focused = await session.native.getFocusedElement();
      // Self-healing: bila posisi composer di cache ternyata mendarat di Search, hapus cache & fallback 1x!
      if (usedCache && isLikelySearchFocus(focused, winRect)) {
        session.uiCache.recordFailure(fg, composerKey, cachedComposer.key);
        usedCache = false;
        await session.native.clickAt(fallbackPt.x, fallbackPt.y, 'left', 1);
        await sleep(90);
        focused = await session.native.getFocusedElement();
      }
      if (isLikelySearchFocus(focused, winRect)) {
        return { ok: false, reason: 'Fokus masih di kotak search.' };
      }
      // Simpan rect kotak ketik WA asli ke uiCache agar saat balik dari aplikasi lain klik lebih akurat & cepat!
      const fRole = String(focused?.role || '').toLowerCase();
      const fName = String(focused?.name || '').trim();
      const fRect = focused?.rect;
      if (
        canCache &&
        focused &&
        focused.ok &&
        (fRole === 'edit' || fRole === 'document') &&
        /\b(?:type\s+a\s+message|ketik\s+pesan)\b/i.test(fName) &&
        fRect &&
        fRect.w > 80 &&
        fRect.h > 12 &&
        fRect.centerY >= winRect.y + Math.round(winRect.h * 0.84) &&
        (!cachedComposer || !isSameRectApprox(cachedComposer.rect, fRect, 28))
      ) {
        session.uiCache.recordSuccess(fg, composerKey, {
          ...fRect,
          centerX: fRect.centerX !== undefined ? fRect.centerX : Math.round(fRect.x + fRect.w / 2),
          centerY: fRect.centerY !== undefined ? fRect.centerY : Math.round(fRect.y + fRect.h / 2)
        }, { source: 'uia-focus', label: fName || 'WA Composer' });
      }
    } catch (_) {}
  }
  return { ok: true, point: targetPt, source: usedCache ? 'cache' : 'default' };
}

function isWaMessagePreviewLine(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  if (/\byou\s+reacted\b|\banda\s+bereaksi\b|\bto:\s*["“”]/i.test(s)) return true;
  if (/^["“'✓✔]/.test(s)) return true;
  if (/^[a-zA-Z0-9_.\s]{2,28}:\s+/.test(s)) return true;
  if (/\b(?:sticker|stiker|photo|foto|video|voice\s+message|pesan\s+suara|missed\s+call|panggilan\s+tak\s+terjawab)\b/i.test(s) && s.split(/\s+/).length <= 3) return true;
  return false;
}

function filterWaContactNameLines(lines, winRect, opts = {}) {
  const leftBoundaryX = winRect.x + Math.round(winRect.w * 0.44);
  const defaultMinRelY = Math.round(winRect.h * 0.21);
  const minY = winRect.y + (Number.isFinite(opts.minRelY) ? Math.max(opts.minRelY, defaultMinRelY) : defaultMinRelY);
  const sorted = (lines || [])
    .filter((ln) => ln?.rect && ln.rect.centerX <= leftBoundaryX && ln.rect.centerY >= minY)
    .sort((a, b) => a.rect.y - b.rect.y);

  let messagesHeaderY = Infinity;
  if (opts.stopAtMessagesHeader) {
    for (const ln of sorted) {
      if (/^(?:messages|pesan|groups?\s+in\s+common|grup\s+yang\s+sama)$/i.test(String(ln.text || '').trim())) {
        messagesHeaderY = ln.rect.y;
        break;
      }
    }
  }

  return sorted.filter((ln) => {
    if (ln.rect.y >= messagesHeaderY) return false;
    if (/^(?:chats?|contacts?|kontak|messages|pesan|all|unread\b.*|favourites?|favorites?|search\b.*)$/i.test(String(ln.text || '').trim())) return false;
    if (isWaMessagePreviewLine(ln.text)) return false;
    return true;
  });
}

async function findWaListItemFast(session, target, fg, altTargets = [], opts = {}) {
  const winRect = getWinRect(fg, 1920, 1080);
  const leftRegion = {
    x: winRect.x,
    y: winRect.y,
    w: Math.round(winRect.w * 0.42),
    h: winRect.h
  };
  const leftBoundaryX = winRect.x + Math.round(winRect.w * 0.44);
  const alts = Array.isArray(altTargets) ? altTargets.filter(Boolean) : [];

  if (typeof session.native.scanOcr === 'function') {
    const ocrRes = await session.native.scanOcr(leftRegion);
    if (ocrRes && ocrRes.ok && Array.isArray(ocrRes.lines)) {
      const contactLines = filterWaContactNameLines(ocrRes.lines, winRect, opts);
      const hit = findBestOcrMatch(contactLines, target, alts);
      if (hit) return { source: 'ocr', hit };
    }
  }

  if (typeof session.native.snapshotUia === 'function') {
    const snapRes = await session.takeSnapshot({ maxElements: 50 });
    if (snapRes && snapRes.ok) {
      for (const cand of [target, ...alts].filter(Boolean)) {
        const match = session.elements.findBestMatch(cand, snapRes.snapshot);
        if (match && match.element?.rect && match.element.rect.centerX <= leftBoundaryX && !isWaMessagePreviewLine(match.element.name)) {
          return { source: 'uia', match };
        }
      }
    }
  }
  return null;
}

async function verifyWaChatHeaderMatches(session, target, fg, altTargets = []) {
  if (typeof session.native.scanOcr !== 'function') return { verified: null, headerText: '' };
  const winRect = getWinRect(fg, 1920, 1080);
  const headerRegion = {
    x: winRect.x + Math.round(winRect.w * 0.31),
    y: winRect.y + 32,
    w: Math.round(winRect.w * 0.44),
    h: Math.min(130, Math.round(winRect.h * 0.13))
  };
  const ocr = await session.native.scanOcr(headerRegion).catch(() => null);
  if (!ocr || !ocr.ok || !Array.isArray(ocr.lines)) return { verified: null, headerText: '' };
  const headerText = ocr.lines.map((l) => String(l?.text || '').trim()).filter(Boolean).join(' | ');
  if (!headerText) return { verified: false, headerText: '' };
  const alts = Array.isArray(altTargets) ? altTargets.filter(Boolean) : [];
  const hit = findBestOcrMatch(ocr.lines, target, alts);
  return { verified: Boolean(hit), headerText, hit: hit || null };
}

async function findFirstWaSearchChatRow(session, target, fg) {
  if (typeof session.native.scanOcr !== 'function') return null;
  const winRect = getWinRect(fg, 1920, 1080);
  const leftRegion = {
    x: winRect.x,
    y: winRect.y + Math.round(winRect.h * 0.18),
    w: Math.round(winRect.w * 0.36),
    h: Math.round(winRect.h * 0.65)
  };
  const ocr = await session.native.scanOcr(leftRegion).catch(() => null);
  if (!ocr || !ocr.ok || !Array.isArray(ocr.lines)) return null;
  const hasNoResult = ocr.lines.some((ln) => /\b(?:no\s+chats?|tidak\s+ada\s+(?:chat|kontak|hasil))\b/i.test(String(ln?.text || '')));
  if (hasNoResult) return null;
  const chatsHeader = ocr.lines.find((ln) => {
    if (!ln?.rect) return false;
    return /^(?:chats?|obrolan|contacts?|kontak)$/i.test(String(ln.text || '').trim()) && ln.rect.centerX < winRect.x + Math.round(winRect.w * 0.22);
  });
  if (!chatsHeader || !chatsHeader.rect) return null;
  const rx = winRect.x + Math.round(winRect.w * 0.16);
  const ry = chatsHeader.rect.y + chatsHeader.rect.h + 52;
  return {
    source: 'ocr',
    usedSearch: true,
    hit: {
      text: target,
      rect: { x: rx - 80, y: ry - 26, w: 160, h: 52, centerX: rx, centerY: ry }
    }
  };
}

async function findWaViaSearch(session, target, searchQuery, fg, altTargets = []) {
  const query = String(searchQuery || target || '').trim();
  if (!query || typeof session.native.pressCombo !== 'function' || typeof session.native.typeText !== 'function') {
    return null;
  }
  await session.native.pressCombo('ctrl+f');
  await sleep(130);
  await session.native.pressCombo('ctrl+a');
  await sleep(50);
  await session.native.typeText(query, config.TYPE_GAP_MS);

  const waits = [520, 480];
  for (let attempt = 0; attempt < waits.length; attempt++) {
    await sleep(waits[attempt]);
    const hit = await findWaListItemFast(session, target, fg, altTargets, {
      minRelY: 220,
      stopAtMessagesHeader: true
    });
    if (hit) {
      return { ...hit, usedSearch: true };
    }
  }

  return findFirstWaSearchChatRow(session, target, fg);
}

async function findWaStatusControlButton(session, winRect, mode = 'pause') {
  const safeTopY = winRect.y + 52;
  const maxToolbarY = winRect.y + Math.round(winRect.h * 0.24);
  const labelRe = mode === 'close'
    ? /\b(?:close|tutup|exit|keluar|dismiss)\b|^[x×✕]$/i
    : /\b(?:pause|jeda|play|putar|resume|lanjut(?:kan)?|stop)\b/i;

  if (typeof session.native.snapshotUia === 'function') {
    try {
      const snapRes = await session.takeSnapshot({ maxElements: 100 });
      if (snapRes && snapRes.ok && Array.isArray(snapRes.snapshot?.elements)) {
        const candidates = snapRes.snapshot.elements.filter((el) => {
          if (!el || !el.rect || el.rect.w <= 0 || el.rect.h <= 0) return false;
          const roleOk = ['button', 'menuitem', 'hyperlink', 'splitbutton'].includes(String(el.role || '').toLowerCase());
          if (!roleOk) return false;
          if (el.rect.y < safeTopY || el.rect.centerY > maxToolbarY) return false;
          const lbl = `${el.name || ''} ${el.automationId || ''} ${el.help || ''}`.trim();
          if (labelRe.test(lbl)) return true;
          if (mode === 'close' && /^x|×|✕$/i.test(String(el.name || '').trim())) return true;
          return false;
        });
        if (candidates.length > 0) {
          candidates.sort((a, b) => (mode === 'close' ? b.rect.centerX - a.rect.centerX : a.rect.centerY - b.rect.centerY));
          return { source: 'uia', rect: candidates[0].rect, label: candidates[0].name || (mode === 'close' ? 'Close' : 'Pause') };
        }
      }
    } catch (_) {}
  }

  if (typeof session.native.scanOcr === 'function') {
    try {
      const region = {
        x: winRect.x + Math.round(winRect.w * 0.72),
        y: safeTopY,
        w: Math.round(winRect.w * 0.28),
        h: Math.max(80, Math.round(winRect.h * 0.16))
      };
      const ocr = await session.native.scanOcr(region);
      if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
        const alts = mode === 'close' ? ['X', '×', 'Close', 'Tutup'] : ['Pause', 'Jeda', 'Play', 'Putar', 'Stop'];
        const hit = findBestOcrMatch(ocr.lines, alts[0], alts.slice(1));
        if (hit && hit.rect && hit.rect.y >= safeTopY) {
          return { source: 'ocr', rect: hit.rect, label: hit.text };
        }
      }
    } catch (_) {}
  }
  return null;
}

const FALLBACK_RAIL_MAP = {
  chats: { rx: 0.022, ry: 0.105, label: 'Chat', alts: ['Chats', 'Chat', 'Obrolan'] },
  calls: { rx: 0.022, ry: 0.165, label: 'Panggilan', alts: ['Calls', 'Call', 'Panggilan', 'Telepon'] },
  status: { rx: 0.022, ry: 0.225, label: 'Status', alts: ['Status', 'Updates', 'Pembaruan'] },
  channels: { rx: 0.022, ry: 0.285, label: 'Saluran', alts: ['Channels', 'Channel', 'Saluran'] },
  communities: { rx: 0.022, ry: 0.345, label: 'Komunitas', alts: ['Communities', 'Community', 'Komunitas'] },
  archived: { rx: 0.022, ry: 0.435, label: 'Arsip', alts: ['Archived', 'Arsip', 'Diarsipkan'] },
  settings: { rx: 0.022, ry: 0.92, label: 'Pengaturan', alts: ['Settings', 'Pengaturan', 'Setelan'] }
};

function findRailElementInSnapshot(elements, railAlts, railMaxX, fallbackLabel) {
  if (!Array.isArray(elements)) return null;
  const railEls = elements.filter((el) => el?.rect && el.rect.centerX <= railMaxX);
  for (const cand of railAlts) {
    const hitEl = railEls.find((el) => {
      const lbl = `${el.name || ''} ${el.automationId || ''}`.toLowerCase();
      return lbl.includes(String(cand).toLowerCase());
    });
    if (hitEl && hitEl.rect) {
      return {
        x: hitEl.rect.centerX,
        y: hitEl.rect.centerY,
        rect: hitEl.rect,
        label: hitEl.name || fallbackLabel,
        source: 'uia'
      };
    }
  }
  return null;
}

async function executeWaNav(session, action, opts = {}) {
  const fg = await session._getActiveForeground({ hint: opts.fg });
  const winRect = getWinRect(fg, 1920, 1080);
  const profile = detectProfile(fg);
  const section = action.section || 'chats';
  const rail = (profile.navRail && profile.navRail[section]) || FALLBACK_RAIL_MAP[section] || FALLBACK_RAIL_MAP.chats;
  const railMaxX = winRect.x + Math.max(96, Math.round(winRect.w * 0.09));
  const canCache = Boolean(session.uiCache && session.uiCache.enabled && fg && fg.rect && fg.rect.w > 120);
  const cacheKey = `wa_nav:${section}`;
  const prevState = typeof session.getAppState === 'function' ? session.getAppState('whatsapp') : null;
  const alreadyOnTab = Boolean(prevState && prevState.lastTab === section);

  let clickedPoint = null;
  let cachedHit = null;

  // Lapis 0 (0ms): Self-Learned UI Cache untuk ikon bilah kiri WA (bebas scan UIA/OCR saat balik dari YouTube!)
  if (!opts.skipCache && canCache) {
    cachedHit = session.uiCache.lookup(fg, cacheKey);
    if (cachedHit && cachedHit.x <= railMaxX + 24) {
      clickedPoint = {
        x: cachedHit.x,
        y: cachedHit.y,
        rect: cachedHit.rect,
        label: cachedHit.label || rail.label,
        source: 'cache'
      };
    } else {
      cachedHit = null;
    }
  }

  // Lapis 1a (0ms): Snapshot UIA terakhir milik jendela WA di RAM (tahan berpindah antar aplikasi!)
  if (!clickedPoint && session.elements && typeof session.elements.getLatestForWindow === 'function') {
    const cachedSnap = session.elements.getLatestForWindow(fg, 15000);
    if (cachedSnap) {
      const reused = findRailElementInSnapshot(cachedSnap.elements, rail.alts, railMaxX, rail.label);
      if (reused) {
        clickedPoint = { ...reused, source: 'uia-memory' };
      }
    }
  }

  // Lapis 1b: UIA Snapshot segar khusus di strip sidebar ikon kiri (anti salah klik teks di daftar chat/kanan!)
  if (!clickedPoint && typeof session.native.snapshotUia === 'function') {
    try {
      const snapRes = await session.takeSnapshot({ maxElements: 60 });
      if (snapRes && snapRes.ok) {
        clickedPoint = findRailElementInSnapshot(snapRes.snapshot?.elements, rail.alts, railMaxX, rail.label);
      }
    } catch (_) {}
  }

  // Lapis 2: OCR strip sidebar kiri sempit bila UIA tidak menemukan label tab
  if (!clickedPoint && typeof session.native.scanOcr === 'function') {
    try {
      const railRegion = { x: winRect.x, y: winRect.y, w: Math.max(96, Math.round(winRect.w * 0.09)), h: winRect.h };
      const ocr = await session.native.scanOcr(railRegion);
      if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
        const leftLines = ocr.lines.filter((ln) => ln?.rect && ln.rect.centerX <= railMaxX);
        const hit = findBestOcrMatch(leftLines, rail.label, rail.alts);
        if (hit && hit.rect) {
          clickedPoint = { x: hit.rect.centerX, y: hit.rect.centerY, rect: hit.rect, label: hit.text, source: 'ocr' };
        }
      }
    } catch (_) {}
  }

  // Lapis 3: Fallback bilah ikon vertikal kiri WhatsApp Desktop terbaru
  if (!clickedPoint) {
    const fx = Math.round(winRect.x + Math.max(24, Math.min(44, winRect.w * rail.rx)));
    const fy = Math.round(winRect.y + Math.max(58, winRect.h * rail.ry));
    clickedPoint = { x: fx, y: fy, rect: { x: fx - 18, y: fy - 18, w: 36, h: 36, centerX: fx, centerY: fy }, label: rail.label, source: 'fallback' };
  }

  // Ambil thumbnail ringan sebelum klik HANYA bila perlu verifikasi cache hit (tab berbeda)
  const shouldVerifyCache = Boolean(
    clickedPoint.source === 'cache' &&
    cachedHit &&
    !alreadyOnTab &&
    !opts.skipCache &&
    typeof session._captureVerifyThumb === 'function'
  );
  let preThumb = null;
  if (shouldVerifyCache) {
    const preCap = await session._captureVerifyThumb();
    if (preCap && preCap.ok && preCap.thumbB64) {
      preThumb = Buffer.from(preCap.thumbB64, 'base64');
    }
  }

  session.emitCursorTarget(clickedPoint.rect, clickedPoint.label, { state: 'acting' });
  const execRes = await session.native.clickAt(clickedPoint.x, clickedPoint.y, 'left', 1);

  // Self-healing untuk cache hit: bila pindah tab tapi layar sama sekali tak berubah, hapus & cari ulang 1x!
  if (execRes && execRes.ok && shouldVerifyCache && preThumb) {
    await sleep(110);
    const postCap = await session._captureVerifyThumb();
    if (postCap && postCap.ok && postCap.thumbB64) {
      const diffScore = meanAbsDiff(preThumb, Buffer.from(postCap.thumbB64, 'base64'));
      if (diffScore <= 0.03) {
        session.uiCache.recordFailure(fg, cacheKey, cachedHit.key);
        return executeWaNav(session, action, { ...opts, skipCache: true });
      }
      if (diffScore >= 0.35 && canCache) {
        session.uiCache.recordSuccess(fg, cacheKey, clickedPoint.rect, { source: 'cache', label: clickedPoint.label });
      }
    }
  } else if (execRes && execRes.ok && canCache && (clickedPoint.source === 'uia' || clickedPoint.source === 'ocr')) {
    // Simpan posisi tab WA yang ditemukan dari UIA/OCR ke uiCache agar kunjungan berikutnya 0ms!
    session.uiCache.recordSuccess(fg, cacheKey, clickedPoint.rect, {
      source: clickedPoint.source,
      label: clickedPoint.label
    });
  }

  if (execRes && execRes.ok && typeof session.rememberAppState === 'function') {
    session.rememberAppState(fg, { profileId: 'whatsapp', lastTab: section, lastActionType: 'wa_nav' });
  }

  if (action.target && execRes && execRes.ok) {
    const mappedTarget = resolveWaContact(action.target);
    const targetQuery = mappedTarget.contact || action.target;
    const targetAlts = mappedTarget.alts || [];
    const leftRegion = { x: winRect.x, y: winRect.y, w: Math.round(winRect.w * 0.42), h: winRect.h };
    const leftBoundaryX = winRect.x + Math.round(winRect.w * 0.44);

    let personHit = null;
    if (typeof session.native.scanOcr === 'function') {
      for (let attempt = 0; attempt < 2 && !personHit; attempt++) {
        await sleep(attempt === 0 ? 320 : 280);
        const ocr2 = await session.native.scanOcr(leftRegion);
        if (ocr2 && ocr2.ok && Array.isArray(ocr2.lines)) {
          const leftLines = ocr2.lines.filter((ln) => ln?.rect && ln.rect.centerX <= leftBoundaryX);
          personHit = findBestOcrMatch(leftLines, targetQuery, targetAlts);
        }
      }
    }

    if (!personHit && typeof session.native.snapshotUia === 'function') {
      const snap2 = await session.takeSnapshot({ maxElements: 60 });
      if (snap2 && snap2.ok) {
        for (const cand of [targetQuery, ...targetAlts].filter(Boolean)) {
          const m = session.elements.findBestMatch(cand, snap2.snapshot);
          if (m && m.element?.rect && m.element.rect.centerX <= leftBoundaryX) {
            personHit = { text: m.element.name || targetQuery, rect: m.element.rect, score: m.score, source: 'uia' };
            break;
          }
        }
      }
    }

    if (!personHit) {
      session.emit('cursor', { type: 'state', state: 'error', label: 'Tidak ditemukan' });
      return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Status "${action.target}" tidak terlihat.` };
    }
    session.emitCursorTarget(personHit.rect, personHit.text.slice(0, 26), { state: 'success' });
    await session.native.clickAt(personHit.rect.centerX, personHit.rect.centerY, 'left', 1);
    return { ok: true, reply: 'Selesai.', source: clickedPoint.source, target: personHit };
  }

  session.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
  return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', source: clickedPoint.source, point: clickedPoint, result: execRes };
}

async function executeWaStatusControl(session, mode, opts = {}) {
  const fg = await session._getActiveForeground({ hint: opts.fg });
  const winRect = getWinRect(fg, 1920, 1080);
  const label = mode === 'close' ? 'Tutup Status' : 'Jeda Status';
  const fallbackKey = mode === 'close' ? 'escape' : 'space';
  const btn = await findWaStatusControlButton(session, winRect, mode);
  let execRes;
  if (btn && btn.rect) {
    session.emitCursorTarget(btn.rect, btn.label || label, { state: 'acting' });
    execRes = await session.native.clickAt(btn.rect.centerX, btn.rect.centerY, 'left', 1);
  } else {
    session.emit('cursor', { type: 'motion', kind: 'shortcut', label });
    execRes = await session.native.pressCombo(fallbackKey);
  }
  session.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
  return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', usedButton: Boolean(btn), result: execRes };
}

async function executeWaStatusStep(session, action) {
  const dir = action.direction === 'prev' ? 'prev' : 'next';
  session.emit('cursor', { type: 'motion', kind: 'shortcut', label: dir === 'next' ? 'Status Berikutnya' : 'Status Sebelumnya' });
  const execRes = await session.native.pressCombo(dir === 'next' ? 'right' : 'left');
  session.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
  return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', direction: dir, result: execRes };
}

async function executeWaSearch(session, action, opts = {}) {
  const activeFgWa = await session._getActiveForeground({ hint: opts.fg });
  const activeProfWa = activeFgWa ? detectProfile(activeFgWa).id : '';
  if (activeProfWa === 'youtube' || activeProfWa === 'youtube_shorts') {
    return youtubeActions.executeYoutubeSearchInline(session, { query: action.query });
  }
  const mappedQuery = resolveWaContact(action.query || '', { skipSavedDirectory: true });
  const query = String(mappedQuery.searchQuery || action.query || '').trim();
  if (!query) return { ok: false, reply: 'Kata pencarian kosong.' };

  session.emit('cursor', { type: 'motion', kind: 'type', label: `Search ${query.slice(0, 16)}…` });
  await session.native.pressCombo('ctrl+f');
  await sleep(70);
  await session.native.pressCombo('ctrl+a');
  let execRes = await session.native.typeText(query, config.TYPE_GAP_MS);
  if (execRes && execRes.ok && action.send) {
    await sleep(160);
    await session.native.pressCombo('down');
    await sleep(45);
    execRes = await session.native.pressCombo('return');
  }
  session.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
  return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', query, usedSearch: true };
}

async function executeWaOpenOrSendChat(session, action, opts = {}) {
  const isSend = action.type === 'wa_send_message';
  const mappedContact = resolveWaContact(action.contact || '');
  const contact = String(mappedContact.contact || action.contact || '').trim();
  const altTargets = Array.from(new Set([...(Array.isArray(action.altTargets) ? action.altTargets : []), ...(mappedContact.alts || [])]));
  if (!contact) return { ok: false, reply: 'Nama kontak kosong.' };

  let fg = await session._getActiveForeground({ hint: opts.fg });
  if (action.ensureApp === 'whatsapp' && (!fg || detectProfile(fg).id !== 'whatsapp') && typeof session.native.windowControl === 'function') {
    const waApp = APP_MAP.whatsapp;
    session.emit('cursor', { type: 'thinking', label: `Membuka WA ${(mappedContact.label || contact).slice(0, 14)}…` });
    let focusedWa = await session.native.windowControl('focus', {
      processNames: waApp.processNames,
      titleKeywords: waApp.titleKeywords
    }).catch(() => null);
    if ((!focusedWa || !focusedWa.ok) && typeof session.native.launchExternal === 'function') {
      await session.native.launchExternal(waApp.launchTarget, waApp.fallbackUrl || null);
      for (let i = 0; i < 10; i++) {
        await sleep(150);
        focusedWa = await session.native.windowControl('focus', {
          processNames: waApp.processNames,
          titleKeywords: waApp.titleKeywords
        }).catch(() => null);
        if (focusedWa && focusedWa.ok) break;
      }
    }
    if (focusedWa && focusedWa.ok) {
      await sleep(180);
      fg = (await session._getActiveForeground({ fresh: true })) || focusedWa;
    }
  }

  session.emit('cursor', { type: 'thinking', label: `Cari "${(mappedContact.label || contact).slice(0, 16)}"…` });
  let found = await findWaListItemFast(session, contact, fg, altTargets);
  let usedSearch = false;
  if (!found && (action.ensureApp === 'whatsapp' || action.allowSearchFallback)) {
    found = await findWaViaSearch(session, contact, mappedContact.searchQuery || contact, fg, altTargets);
    usedSearch = Boolean(found?.usedSearch);
  }
  if (!found) {
    session.emit('cursor', { type: 'state', state: 'error', label: 'Tidak ditemukan' });
    return {
      ok: false,
      code: 'TARGET_NOT_FOUND',
      usedSearch,
      reply: `"${mappedContact.label || contact}" tidak ditemukan.`
    };
  }

  const rect = found.source === 'ocr' ? found.hit.rect : found.match.element.rect;
  const label = found.source === 'ocr' ? found.hit.text : found.match.element.name;
  session.emitCursorTarget(rect, String(label || contact).slice(0, 24), { state: 'acting' });
  let execRes = await session.native.clickAt(rect.centerX, rect.centerY, 'left', 1);

  let headerChk = { verified: null, headerText: '' };
  if (execRes && execRes.ok) {
    await sleep(160);
    headerChk = await verifyWaChatHeaderMatches(session, contact, fg, altTargets);
    if (headerChk.verified === false) {
      let retryHit = usedSearch
        ? await findFirstWaSearchChatRow(session, contact, fg)
        : await findWaViaSearch(session, contact, mappedContact.searchQuery || contact, fg, altTargets);
      if (!retryHit && !usedSearch && action.ensureApp === 'whatsapp') {
        retryHit = await findFirstWaSearchChatRow(session, contact, fg);
      }
      if (retryHit) {
        usedSearch = usedSearch || Boolean(retryHit.usedSearch);
        const r2 = retryHit.source === 'ocr' ? retryHit.hit.rect : retryHit.match.element.rect;
        execRes = await session.native.clickAt(r2.centerX, r2.centerY, 'left', 1);
        await sleep(180);
        headerChk = await verifyWaChatHeaderMatches(session, contact, fg, altTargets);
      }
      if (headerChk.verified === false) {
        session.emit('cursor', { type: 'state', state: 'error', label: 'Chat belum berubah' });
        return {
          ok: false,
          code: 'CHAT_HEADER_MISMATCH',
          usedSearch,
          headerText: headerChk.headerText,
          reply: `"${mappedContact.label || contact}" belum terbuka di kanan.`
        };
      }
    }
  }

  if (isSend && action.text && execRes && execRes.ok) {
    await sleep(180);
    const focusChk = await ensureWaComposerFocused(session, fg);
    if (!focusChk.ok) {
      session.emit('cursor', { type: 'state', state: 'error', label: 'Bukan kolom chat' });
      return { ok: false, code: 'WRONG_FOCUS', usedSearch, reply: 'Tidak bisa.' };
    }
    const typeRes = await session.native.typeText(action.text, config.TYPE_GAP_MS);
    if (!typeRes || !typeRes.ok) {
      session.emit('cursor', { type: 'state', state: 'error', label: 'Gagal mengetik' });
      return { ok: false, reply: 'Gagal mengetik pesan.' };
    }
    await sleep(110);
    execRes = await session.native.pressCombo('return');
  }

  if (execRes && execRes.ok && typeof session.rememberAppState === 'function') {
    session.rememberAppState(fg, { profileId: 'whatsapp', lastChatContact: contact, lastActionType: action.type });
  }
  session.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
  return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', contact, usedSearch, sent: isSend };
}

module.exports = {
  isLikelySearchFocus,
  isWaSendToPickerOpen,
  findWaMediaPreviewInfo,
  ensureWaComposerFocused,
  isWaMessagePreviewLine,
  filterWaContactNameLines,
  findWaListItemFast,
  verifyWaChatHeaderMatches,
  findFirstWaSearchChatRow,
  findWaViaSearch,
  findWaStatusControlButton,
  executeWaNav,
  executeWaStatusControl,
  executeWaStatusStep,
  executeWaSearch,
  executeWaOpenOrSendChat
};
