/**
 * Justice King — File Explorer Share & Send Orchestrator (core/fileShare.js)
 *
 * Menangani alur lintas aplikasi secara aman, deterministik, & lokal:
 *   1. Buka folder (Downloads/Pictures/Documents/Desktop/Videos/Music atau subfolder UIA/disk)
 *   2. Pilih gambar / file / folder di File Explorer (single-click, BUKAN double-click!)
 *   3. Tekan tombol Share / Bagikan asli di File Explorer (UIA -> OCR -> Vision Grid)
 *   4. Kirim file / gambar ke WhatsApp atau Telegram (berbasis nama kontak, alias @redii_rm, atau nomor telepon):
 *      - Tolak folder mentah secara jujur (WA/Telegram hanya menerima file/zip)
 *      - Blokir file rahasia sensitif (.env, .pem, .key, id_rsa, credentials, dll.)
 *      - Copy file sebagai CF_HDROP asli (`setClipboardFiles` / `Ctrl+C`)
 *      - Buka/fokus WA atau Telegram -> pilih penerima (nama/alias/nomor telepon `whatsapp://send?phone=...` / `tg://resolve?phone=...`)
 *      - Paste lampiran (`Ctrl+V`) ke kolom pesan (anti-kotak Search!)
 *      - WAJIB minta konfirmasi `SafetyGate` sebelum menekan Enter/Send akhir!
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { normalizeText, phoneticKey, tokenSimilarity, findBestOcrMatch } = require('./ocrMatcher');
const { detectProfile } = require('./appContext');
const { sleep, getWinRect } = require('./utils');

const SENSITIVE_FILE_RE = /(?:^|[\\/])(?:\.env(?:\.[^\\/]*)?|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|credentials\.json|service[-_]?account.*\.json|.*\.pem|.*\.key|.*\.pfx|.*\.p12|.*\.kdbx)$/i;

const KNOWN_FOLDERS = {
  downloads: { label: 'Downloads', rels: ['Downloads'], aliases: ['downloads', 'download', 'unduhan'] },
  pictures: { label: 'Pictures', rels: ['Pictures', path.join('OneDrive', 'Pictures')], aliases: ['pictures', 'picture', 'gambar', 'foto', 'galeri'] },
  screenshots: { label: 'Screenshots', rels: [path.join('Pictures', 'Screenshots'), path.join('OneDrive', 'Pictures', 'Screenshots')], aliases: ['screenshots', 'screenshot', 'tangkapan layar'] },
  documents: { label: 'Documents', rels: ['Documents', path.join('OneDrive', 'Documents')], aliases: ['documents', 'document', 'dokumen', 'docs'] },
  desktop: { label: 'Desktop', rels: ['Desktop', path.join('OneDrive', 'Desktop')], aliases: ['desktop', 'layar utama'] },
  videos: { label: 'Videos', rels: ['Videos'], aliases: ['videos', 'video'] },
  music: { label: 'Music', rels: ['Music'], aliases: ['music', 'musik', 'lagu'] }
};

function isBlockedSensitivePath(fullPath) {
  return SENSITIVE_FILE_RE.test(String(fullPath || '').trim());
}

/**
 * Normalisasi nomor telepon ke digit internasional (mis. "0812-3456-7890" -> "6281234567890").
 * Mengembalikan null bila input bukan nomor telepon valid (mencegah injeksi URI).
 */
function normalizePhoneNumber(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  // Hanya izinkan karakter nomor telepon lazim: digit, +, spasi, tanda hubung, kurung
  if (!/^[+\d][\d\s\-()]{6,22}$/.test(s)) return null;
  let digits = s.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 14) {
    digits = '62' + digits.slice(1);
  }
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

function resolveKnownFolderPath(rawName, homeDir = os.homedir()) {
  const norm = normalizeText(rawName);
  if (!norm) return null;
  for (const spec of Object.values(KNOWN_FOLDERS)) {
    if (spec.aliases.some((a) => normalizeText(a) === norm)) {
      for (const rel of spec.rels) {
        const candidate = path.join(homeDir, rel);
        try {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
            return { label: spec.label, fullPath: candidate };
          }
        } catch (_) {}
      }
      return { label: spec.label, fullPath: path.join(homeDir, spec.rels[0]) };
    }
  }
  return null;
}

function getSearchRoots(homeDir = os.homedir(), activeFolderPath = null) {
  const dirs = [];
  if (activeFolderPath) dirs.push(activeFolderPath);
  for (const key of ['downloads', 'pictures', 'screenshots', 'desktop', 'documents', 'videos']) {
    const spec = KNOWN_FOLDERS[key];
    for (const rel of spec.rels) {
      dirs.push(path.join(homeDir, rel));
    }
  }
  return Array.from(new Set(dirs)).filter((d) => {
    try { return fs.existsSync(d) && fs.statSync(d).isDirectory(); } catch (_) { return false; }
  });
}

function scoreEntryName(entryName, query, preferKind = null) {
  const ext = path.extname(entryName).toLowerCase();
  const baseName = ext ? path.basename(entryName, ext) : entryName;
  const qNorm = normalizeText(query);
  const fNorm = normalizeText(entryName);
  const bNorm = normalizeText(baseName);
  if (!qNorm) return 0;

  let score = 0;
  if (fNorm === qNorm || bNorm === qNorm) score = 100;
  else if (phoneticKey(bNorm) && phoneticKey(bNorm) === phoneticKey(qNorm)) score = 95;
  else if (qNorm.length >= 3 && (bNorm.startsWith(qNorm) || fNorm.startsWith(qNorm))) score = 90;
  else if (qNorm.length >= 3 && (bNorm.includes(qNorm) || fNorm.includes(qNorm))) score = 84;
  else {
    const qTokens = qNorm.split(' ').filter(Boolean);
    const cTokens = bNorm.split(' ').filter(Boolean);
    if (qTokens.length > 0 && cTokens.length > 0) {
      let hits = 0;
      let sumSim = 0;
      for (const qt of qTokens) {
        let best = 0;
        for (const ct of cTokens) {
          const s = tokenSimilarity(qt, ct);
          if (s > best) best = s;
        }
        sumSim += best;
        if (best >= (qt.length >= 4 ? 0.70 : 0.85)) hits++;
      }
      if (hits === qTokens.length) {
        score = Math.round(74 + (sumSim / qTokens.length) * 18);
      }
    }
  }

  if (score <= 0) return 0;
  if (preferKind === 'image' && ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.heic'].includes(ext)) score += 3;
  if (preferKind === 'doc' && ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.zip'].includes(ext)) score += 3;
  return score;
}

/**
 * Cari file atau folder lokal terbaik pada folder Explorer aktif / folder umum user.
 * Fail-closed (minimal skor >= 76) dan tidak mengembalikan file sensitif.
 */
function findLocalEntry(query, opts = {}) {
  const q = String(query || '').trim();
  if (!q || q.length < 2) return null;
  const kind = opts.kind || 'any'; // 'any' | 'file' | 'dir' | 'image' | 'doc'
  const roots = Array.isArray(opts.roots) ? opts.roots : getSearchRoots(opts.homeDir || os.homedir(), opts.activeFolderPath || null);

  let best = null;
  for (const dir of roots) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
    for (const ent of entries) {
      if (!ent?.name || ent.name.startsWith('.') || /^desktop\.ini$/i.test(ent.name)) continue;
      const isDir = ent.isDirectory();
      if (kind === 'dir' && !isDir) continue;
      if ((kind === 'file' || kind === 'image' || kind === 'doc') && isDir) continue;
      const fullPath = path.join(dir, ent.name);
      if (isBlockedSensitivePath(fullPath)) continue;

      const s = scoreEntryName(ent.name, q, kind);
      if (s < 76) continue;
      let mtimeMs = 0;
      try { mtimeMs = fs.statSync(fullPath).mtimeMs || 0; } catch (_) {}
      if (!best || s > best.score || (s === best.score && mtimeMs > best.mtimeMs)) {
        best = { name: ent.name, fullPath, isDir, score: s, mtimeMs, parentDir: dir };
      }
    }
  }
  return best;
}

function guessActiveFolderFromTitle(windowTitle, homeDir = os.homedir()) {
  const t = String(windowTitle || '').trim();
  if (!t) return null;
  if (/^[a-zA-Z]:\\/.test(t) && fs.existsSync(t)) return t;
  const cleanTitle = t.replace(/\s*-\s*File Explorer$/i, '').trim();
  const known = resolveKnownFolderPath(cleanTitle, homeDir);
  if (known && fs.existsSync(known.fullPath)) return known.fullPath;
  const onDesktop = path.join(homeDir, 'Desktop', cleanTitle);
  try { if (fs.existsSync(onDesktop) && fs.statSync(onDesktop).isDirectory()) return onDesktop; } catch (_) {}
  return null;
}

async function ensureExplorerForeground(session) {
  let fg = await session._getActiveForeground();
  if (fg && detectProfile(fg).id === 'explorer') return fg;
  if (typeof session.native.windowControl === 'function') {
    const foc = await session.native.windowControl('focus', { processNames: ['explorer'], titleKeywords: ['file explorer', 'downloads', 'pictures', 'documents', 'desktop'] }).catch(() => null);
    if (foc && foc.ok) {
      await sleep(110);
      fg = (await session._getActiveForeground()) || foc;
      if (detectProfile(fg).id === 'explorer') return fg;
    }
  }
  if (typeof session.native.launchExternal === 'function') {
    await session.native.launchExternal('explorer.exe');
    for (let i = 0; i < 10; i++) {
      await sleep(140);
      fg = await session._getActiveForeground();
      if (fg && detectProfile(fg).id === 'explorer') return fg;
    }
  }
  return fg;
}

async function findExplorerItemInView(session, targetName, fg) {
  const winRect = (fg?.rect && fg.rect.w > 200) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1140 };
  const snapRes = await session.takeSnapshot({ maxElements: 180 }).catch(() => null);
  if (snapRes && snapRes.ok && Array.isArray(snapRes.snapshot?.elements)) {
    const listItems = snapRes.snapshot.elements.filter((e) => e && e.role === 'listitem' && e.rect && e.rect.w > 8 && e.rect.h > 8);
    if (listItems.length > 0) {
      const subSnap = { ...snapRes.snapshot, elements: listItems };
      const m = session.elements.findBestMatch(targetName, subSnap);
      if (m && m.element?.rect) {
        return { source: 'uia', element: m.element, rect: m.element.rect, name: m.element.name };
      }
      // Fallback skor nama file tanpa ekstensi (mis. "banner" -> "banner_retreat.png")
      let bestEl = null;
      for (const el of listItems) {
        const s = scoreEntryName(String(el.name || ''), targetName, 'any');
        if (s >= 76 && (!bestEl || s > bestEl.score)) {
          bestEl = { el, score: s };
        }
      }
      if (bestEl) {
        return { source: 'uia-fuzzy', element: bestEl.el, rect: bestEl.el.rect, name: bestEl.el.name };
      }
    }
  }

  // Fallback OCR di panel daftar file (hindari command bar & sidebar kiri)
  if (typeof session.native.scanOcr === 'function') {
    const paneRegion = {
      x: winRect.x + Math.round(winRect.w * 0.14),
      y: winRect.y + Math.min(180, Math.round(winRect.h * 0.16)),
      w: Math.round(winRect.w * 0.84),
      h: Math.round(winRect.h * 0.78)
    };
    const ocr = await session.native.scanOcr(paneRegion).catch(() => null);
    if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
      const hit = findBestOcrMatch(ocr.lines, targetName);
      if (hit && hit.rect) {
        return { source: 'ocr', rect: hit.rect, name: hit.text };
      }
    }
  }
  return null;
}

async function executeOpenFolder(session, action) {
  const folderQuery = String(action.folder || action.target || '').trim();
  if (!folderQuery) return { ok: false, reply: 'Nama folder kosong.' };

  const known = resolveKnownFolderPath(folderQuery);
  if (known) {
    const res = await session.native.launchExternal(known.fullPath);
    if (!res || !res.ok) return { ok: false, reply: `Gagal membuka folder ${known.label}.` };
    session.lastActiveFolder = known.fullPath;
    return { ok: true, reply: 'Selesai.', folder: known.label, path: known.fullPath, source: 'known-folder' };
  }

  const fg = await session._getActiveForeground();
  if (fg && detectProfile(fg).id === 'explorer') {
    const hit = await findExplorerItemInView(session, folderQuery, fg);
    if (hit && hit.rect) {
      await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 2);
      return { ok: true, reply: 'Selesai.', folder: hit.name, source: `${hit.source}-dblclick` };
    }
  }

  const activeDir = guessActiveFolderFromTitle(fg?.windowTitle);
  const diskHit = findLocalEntry(folderQuery, { kind: 'dir', activeFolderPath: activeDir });
  if (diskHit) {
    await session.native.launchExternal(diskHit.fullPath);
    session.lastActiveFolder = diskHit.fullPath;
    return { ok: true, reply: 'Selesai.', folder: diskHit.name, path: diskHit.fullPath, source: 'disk-folder' };
  }

  return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Folder "${folderQuery}" tidak ditemukan.` };
}

async function executeFileSelect(session, action) {
  const target = String(action.target || action.file || '').trim();
  if (!target) return { ok: false, reply: 'Nama file atau folder kosong.' };

  const fg = await ensureExplorerForeground(session);
  const hit = await findExplorerItemInView(session, target, fg);
  if (hit && hit.rect) {
    // Wajib SINGLE-CLICK agar memilih item tanpa langsung membukanya!
    await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
    if (action.waitMs > 0) await sleep(action.waitMs);
    session.lastSelectedItem = { name: hit.name, source: hit.source, rect: hit.rect, kind: action.kind || 'any' };
    return { ok: true, reply: 'Selesai.', name: hit.name, source: hit.source, clicks: 1, rect: hit.rect };
  }

  // Fallback cari path nyata di disk & buka dengan `explorer.exe /select,"..."`? Atau beri tahu jujur!
  const activeDir = guessActiveFolderFromTitle(fg?.windowTitle) || session.lastActiveFolder || null;
  const diskHit = findLocalEntry(target, { kind: action.kind || 'any', activeFolderPath: activeDir });
  if (diskHit) {
    if (typeof session.native.setClipboardFiles === 'function' && !diskHit.isDir && !isBlockedSensitivePath(diskHit.fullPath)) {
      await session.native.setClipboardFiles([diskHit.fullPath]).catch(() => null);
      session.lastStagedFiles = [{ path: diskHit.fullPath, name: diskHit.name, isDir: false }];
    }
    session.lastSelectedItem = { name: diskHit.name, fullPath: diskHit.fullPath, isDir: diskHit.isDir, source: 'disk' };
    return { ok: true, reply: 'Selesai.', name: diskHit.name, path: diskHit.fullPath, isDir: diskHit.isDir, source: 'disk-staged' };
  }

  return { ok: false, code: 'TARGET_NOT_FOUND', reply: `File "${target}" tidak terlihat.` };
}

async function clickExplorerShareButton(session, fg) {
  const winRect = (fg?.rect && fg.rect.w > 200) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1140 };
  const maxBarY = winRect.y + Math.min(220, Math.round(winRect.h * 0.24));

  // 1) UIA command bar button "Share" / "Bagikan"
  const snapRes = await session.takeSnapshot({ maxElements: 140 }).catch(() => null);
  if (snapRes && snapRes.ok && Array.isArray(snapRes.snapshot?.elements)) {
    const shareBtn = snapRes.snapshot.elements.find((e) => {
      if (!e?.rect || e.rect.w <= 0 || e.rect.centerY > maxBarY) return false;
      if (!['button', 'menuitem', 'splitbutton', 'hyperlink'].includes(String(e.role || '').toLowerCase())) return false;
      return /^(?:share|bagikan)(?:\b|\s|$)/i.test(String(e.name || e.help || '').trim());
    });
    if (shareBtn) {
      await session.native.clickAt(shareBtn.rect.centerX, shareBtn.rect.centerY, 'left', 1);
      await sleep(500);
      return { ok: true, source: 'uia-click', name: shareBtn.name, rect: shareBtn.rect };
    }
  }

  // 2) OCR di command bar atas File Explorer
  if (typeof session.native.scanOcr === 'function') {
    const barRegion = { x: winRect.x, y: winRect.y, w: winRect.w, h: Math.max(140, maxBarY - winRect.y) };
    const ocr = await session.native.scanOcr(barRegion).catch(() => null);
    if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
      const hit = findBestOcrMatch(ocr.lines, 'Share', ['Bagikan']);
      if (hit && hit.rect) {
        await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
        await sleep(500);
        return { ok: true, source: 'ocr', name: hit.text, rect: hit.rect };
      }
    }
  }

  // 3) Fallback 2-Stage Vision Grid bila tombol Share hanya berupa ikon tanpa teks (lebar jendela sempit!)
  if (session.visionGrounder && session.visionGrounder.isAvailable() && typeof session.visionGrounder.locateWithGrid === 'function' && typeof session.native.captureGrid === 'function') {
    const vis = await session.visionGrounder.locateWithGrid(session.native, 'Share button icon in File Explorer toolbar (square with arrow pointing out)', { windowRect: winRect });
    if (vis && vis.ok && vis.found && vis.rect) {
      await session.native.clickAt(vis.x, vis.y, 'left', 1);
      await sleep(500);
      return { ok: true, source: 'vision', name: vis.label || 'Share', rect: vis.rect };
    }
  }

  return { ok: false, code: 'SHARE_BUTTON_NOT_FOUND' };
}

async function copySelectedExplorerItem(session) {
  await session.native.pressCombo('ctrl+c');
  await sleep(260);
  if (typeof session.native.getClipboardFiles !== 'function') {
    return { ok: true, items: [], unknown: true };
  }
  const clip = await session.native.getClipboardFiles().catch(() => null);
  if (!clip || !clip.ok || !Array.isArray(clip.items) || clip.items.length === 0) {
    return { ok: false, items: [] };
  }
  return { ok: true, items: clip.items };
}

async function executeFileShare(session, action = {}) {
  const fg = await ensureExplorerForeground(session);
  if (action.file) {
    const sel = await executeFileSelect(session, { target: action.file, kind: action.kind || 'any', waitMs: 120 });
    if (!sel.ok) return sel;
  }

  const copied = await copySelectedExplorerItem(session);
  if (copied.ok && copied.items.length > 0) {
    const sensitive = copied.items.find((it) => isBlockedSensitivePath(it.path));
    if (sensitive) {
      return { ok: false, blocked: true, reply: `Diblokir: file sensitif "${sensitive.name}".` };
    }
    if (copied.items.every((it) => it.isDir)) {
      return { ok: false, code: 'FOLDER_NOT_SHAREABLE', isDir: true, reply: 'Folder tidak bisa dikirim langsung. Pilih file di dalamnya.' };
    }
    const shareable = copied.items.filter((it) => !it.isDir);
    session.lastStagedFiles = shareable;
  }

  const clicked = await clickExplorerShareButton(session, fg);
  if (!clicked.ok) {
    return {
      ok: false,
      code: 'TARGET_NOT_FOUND',
      reply: 'Tombol Share tidak ditemukan. Pastikan file sudah dipilih di Explorer.'
    };
  }
  return {
    ok: true,
    reply: 'Selesai.',
    source: clicked.source,
    stagedCount: Array.isArray(session.lastStagedFiles) ? session.lastStagedFiles.length : 0,
    files: session.lastStagedFiles || []
  };
}

async function findMessagingRecipient(session, appKey, rawRecipient, fg, resolveWaContactFn) {
  const mapped = appKey === 'whatsapp' && typeof resolveWaContactFn === 'function'
    ? resolveWaContactFn(rawRecipient)
    : { contact: rawRecipient, label: rawRecipient, alts: [] };
  const contact = String(mapped.contact || rawRecipient || '').trim();
  const alts = Array.isArray(mapped.alts) ? mapped.alts : [];

  if (appKey === 'whatsapp' && typeof session._findWaListItemFast === 'function') {
    let found = await session._findWaListItemFast(contact, fg, alts);
    if (!found && typeof session._findWaViaSearch === 'function') {
      found = await session._findWaViaSearch(contact, mapped.searchQuery || contact, fg, alts);
    }
    if (found) {
      const rect = found.source === 'ocr' ? found.hit.rect : found.match.element.rect;
      const label = found.source === 'ocr' ? found.hit.text : found.match.element.name;
      return { ok: true, rect, label, source: found.source };
    }
    return { ok: false, label: mapped.label || contact };
  }

  // Telegram: cari di panel daftar chat kiri via OCR -> UIA
  const winRect = (fg?.rect && fg.rect.w > 200) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1140 };
  const leftRegion = { x: winRect.x, y: winRect.y, w: Math.round(winRect.w * 0.42), h: winRect.h };
  const leftMaxX = winRect.x + Math.round(winRect.w * 0.44);
  if (typeof session.native.scanOcr === 'function') {
    const ocr = await session.native.scanOcr(leftRegion).catch(() => null);
    if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
      const leftLines = ocr.lines.filter((ln) => ln?.rect && ln.rect.centerX <= leftMaxX);
      const hit = findBestOcrMatch(leftLines, contact, alts);
      if (hit && hit.rect) {
        return { ok: true, rect: hit.rect, label: hit.text, source: 'ocr' };
      }
    }
  }
  const snapRes = await session.takeSnapshot({ maxElements: 90 }).catch(() => null);
  if (snapRes && snapRes.ok) {
    for (const cand of [contact, ...alts].filter(Boolean)) {
      const m = session.elements.findBestMatch(cand, snapRes.snapshot);
      if (m && m.element?.rect && m.element.rect.centerX <= leftMaxX) {
        return { ok: true, rect: m.element.rect, label: m.element.name, source: 'uia' };
      }
    }
  }
  return { ok: false, label: mapped.label || contact };
}

async function ensureAppFocused(session, appSpec) {
  let fg = await session._getActiveForeground();
  const isMatch = (f) => f && appSpec.processNames.some((p) => new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i').test(String(f.processName || '')));
  if (isMatch(fg)) return fg;

  if (typeof session.native.windowControl === 'function') {
    const foc = await session.native.windowControl('focus', {
      processNames: appSpec.processNames,
      titleKeywords: appSpec.titleKeywords || []
    }).catch(() => null);
    if (foc && foc.ok) {
      await sleep(320);
      fg = (await session._getActiveForeground()) || foc;
      if (isMatch(fg)) return fg;
    }
  }
  if (typeof session.native.launchExternal === 'function') {
    await session.native.launchExternal(appSpec.launchTarget, appSpec.fallbackUrl || appSpec.fallbackTarget || null);
    for (let i = 0; i < 8; i++) {
      await sleep(420);
      const chk = await session.native.windowControl('focus', {
        processNames: appSpec.processNames,
        titleKeywords: appSpec.titleKeywords || []
      }).catch(() => null);
      if (chk && chk.ok) {
        fg = (await session._getActiveForeground()) || chk;
        if (isMatch(fg)) return fg;
      }
    }
  }
  return fg;
}

/**
 * Alur terpadu pengiriman file / gambar ke WhatsApp atau Telegram (atau membuka Share sheet).
 * SELALU berhenti di tahap pratinjau (`Ctrl+V`) dan meminta konfirmasi `SafetyGate` sebelum menekan Enter/Send!
 */
async function executeFileSendToApp(session, action, deps = {}) {
  const { APP_MAP, resolveWaContact } = deps;
  const fgStart = await session._getActiveForeground();
  const startProfile = detectProfile(fgStart);

  // Tentukan aplikasi tujuan
  let targetApp = action.targetApp ? String(action.targetApp).toLowerCase() : null;
  if (!targetApp) {
    if (startProfile.id === 'whatsapp') targetApp = 'whatsapp';
    else if (startProfile.id === 'telegram') targetApp = 'telegram';
    else if (startProfile.id === 'explorer' && !action.recipient) targetApp = 'share';
    else targetApp = 'whatsapp';
  }

  // 1) Kumpulkan file sumber (hanya bila belum berada di mode langsung pilih penerima untuk file yang sudah di-stage)
  let files = [];
  if (action.fileQuery) {
    if (startProfile.id === 'explorer') {
      const hit = await findExplorerItemInView(session, action.fileQuery, fgStart);
      if (hit && hit.rect) {
        await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
        await sleep(200);
        const copied = await copySelectedExplorerItem(session);
        if (copied.ok && copied.items.length > 0) files = copied.items;
      }
    }
    if (files.length === 0) {
      const activeDir = guessActiveFolderFromTitle(fgStart?.windowTitle) || session.lastActiveFolder || null;
      const diskHit = findLocalEntry(action.fileQuery, { kind: action.kind || 'any', activeFolderPath: activeDir });
      if (!diskHit) {
        return { ok: false, code: 'TARGET_NOT_FOUND', reply: `File "${action.fileQuery}" tidak ditemukan.` };
      }
      files = [{ path: diskHit.fullPath, name: diskHit.name, isDir: diskHit.isDir }];
    }
  } else if (startProfile.id === 'explorer') {
    const copied = await copySelectedExplorerItem(session);
    if (copied.ok && copied.items.length > 0) {
      files = copied.items;
    } else if (Array.isArray(session.lastStagedFiles) && session.lastStagedFiles.length > 0) {
      files = session.lastStagedFiles;
    }
  } else if (Array.isArray(session.lastStagedFiles) && session.lastStagedFiles.length > 0) {
    files = session.lastStagedFiles;
  } else if (typeof session.native.getClipboardFiles === 'function') {
    const clip = await session.native.getClipboardFiles().catch(() => null);
    if (clip && clip.ok && Array.isArray(clip.items) && clip.items.length > 0) {
      files = clip.items;
    }
  }

  // Validasi keamanan & tolak folder mentah
  const sensitive = files.find((it) => isBlockedSensitivePath(it.path));
  if (sensitive) {
    return { ok: false, blocked: true, reply: `Diblokir: file sensitif "${sensitive.name}".` };
  }
  if (files.length > 0 && files.every((it) => it.isDir)) {
    return {
      ok: false,
      code: 'FOLDER_NOT_SHAREABLE',
      isDir: true,
      reply: 'Folder tidak bisa dikirim langsung. Pilih file di dalamnya.'
    };
  }
  files = files.filter((it) => !it.isDir);
  if (files.length > 0) {
    session.lastStagedFiles = files;
    if (typeof session.native.setClipboardFiles === 'function') {
      await session.native.setClipboardFiles(files.map((f) => f.path)).catch(() => null);
    }
  }

  // Jika pengguna di Explorer bilang "tekan kirim" tanpa menyebut WA/Telegram/penerima -> buka Share Sheet!
  if (targetApp === 'share') {
    const clicked = await clickExplorerShareButton(session, fgStart);
    if (!clicked.ok) {
      return {
        ok: false,
        code: 'TARGET_NOT_FOUND',
        staged: files.length > 0,
        files,
        reply: files.length > 0
          ? 'File siap disalin. Bilang kirim ke WA atau Telegram.'
          : 'Tombol Share tidak terlihat. Pilih file dulu.'
      };
    }
    return {
      ok: true,
      reply: 'Selesai.',
      source: clicked.source,
      usedShareSheet: true,
      staged: files.length > 0,
      files
    };
  }

  if (files.length === 0 && !action.recipient) {
    return {
      ok: false,
      code: 'NO_FILE_STAGED',
      reply: 'Belum ada file dipilih. Pilih gambar atau file di Explorer dulu.'
    };
  }

  // 2) Buka / fokuskan WhatsApp atau Telegram
  const appSpec = APP_MAP?.[targetApp];
  if (!appSpec) return { ok: false, reply: 'Aplikasi tujuan tidak dikenal.' };
  const appLabel = targetApp === 'telegram' ? 'Telegram' : 'WhatsApp';
  const rawRecipient = String(action.recipient || '').trim();

  // GUARDRAIL KRUSIAL: JANGAN pernah menempel file (Ctrl+V) ke grup/chat acak yang kebetulan terakhir dibuka!
  // Jika pengguna bilang "kirim ke WA/Telegram" TANPA menyebut penerima:
  //   - Dari File Explorer -> buka Windows Share Sheet (di WA akan memunculkan modal "Send message to" seperti yang diminta!)
  //   - Dari dalam WA/Telegram -> tahan file ter-stage & minta pengguna menyebut nama/nomor penerima dulu!
  if (!rawRecipient) {
    if (startProfile.id === 'explorer') {
      const clicked = await clickExplorerShareButton(session, fgStart);
      return {
        ok: Boolean(clicked.ok),
        code: 'NEED_RECIPIENT',
        staged: files.length > 0,
        pasted: false,
        usedShareSheet: Boolean(clicked.ok),
        app: targetApp,
        files,
        reply: clicked.ok
          ? `Pilih ${appLabel}, lalu sebut tujuan.`
          : `Mau kirim ke siapa di ${appLabel}?`
      };
    }
    return {
      ok: false,
      code: 'NEED_RECIPIENT',
      staged: files.length > 0,
      pasted: false,
      app: targetApp,
      files,
      reply: `Mau kirim ke siapa di ${appLabel}?`
    };
  }

  let fgApp = await ensureAppFocused(session, appSpec);

  // 3) Pilih penerima (berbasis NOMOR TELEPON langsung via URI atau NAMA/ALIAS!)
  const phoneDigits = normalizePhoneNumber(rawRecipient);
  // Cek modal "Send message to" WA HANYA ketika user sudah di dalam WA & bukan deep-link nomor telepon
  // (menghemat ~500ms UIA+OCR di setiap alur Explorer -> WA!)
  const isPickerOpen = targetApp === 'whatsapp' && !phoneDigits && startProfile.id === 'whatsapp' && typeof session._isWaSendToPickerOpen === 'function'
    ? (await session._isWaSendToPickerOpen(fgApp)).open
    : false;
  let displayRecipient = rawRecipient;
  let recipientSource = null;

  if (phoneDigits) {
    displayRecipient = `+${phoneDigits}`;
    const deepLink = targetApp === 'telegram'
      ? `tg://resolve?phone=+${phoneDigits}`
      : `whatsapp://send?phone=${phoneDigits}`;
    await session.native.launchExternal(deepLink);
    await sleep(950);
    fgApp = (await ensureAppFocused(session, appSpec)) || fgApp;
    recipientSource = 'phone-uri';
  } else if (isPickerOpen) {
    // Modal "Send message to" berada di tengah layar (bukan panel kiri <= 42%!)
    const mapped = typeof resolveWaContact === 'function'
      ? resolveWaContact(rawRecipient)
      : { contact: rawRecipient, label: rawRecipient, alts: [] };
    const winRect = (fgApp?.rect && fgApp.rect.w > 200) ? fgApp.rect : { x: 0, y: 0, w: 1920, h: 1080 };
    const pickerRegion = {
      x: winRect.x + Math.round(winRect.w * 0.14),
      y: winRect.y + Math.round(winRect.h * 0.12),
      w: Math.round(winRect.w * 0.72),
      h: Math.round(winRect.h * 0.76)
    };
    let hit = null;
    if (typeof session.native.scanOcr === 'function') {
      const ocr = await session.native.scanOcr(pickerRegion).catch(() => null);
      if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
        hit = findBestOcrMatch(ocr.lines, mapped.contact || rawRecipient, mapped.alts || []);
      }
    }
    if (!hit) {
      return {
        ok: false,
        code: 'RECIPIENT_NOT_FOUND',
        staged: files.length > 0,
        pasted: false,
        pickerOpen: true,
        app: targetApp,
        files,
        reply: `"${mapped.label || rawRecipient}" belum terlihat di daftar.`
      };
    }
    displayRecipient = hit.text || mapped.label || rawRecipient;
    recipientSource = 'picker-ocr';
    await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
    await sleep(280);
    return {
      ok: true,
      selected: true,
      pickerOpen: true,
      pasted: false,
      app: targetApp,
      recipient: displayRecipient,
      recipientSource,
      reply: 'Selesai.'
    };
  } else {
    const recHit = await findMessagingRecipient(session, targetApp, rawRecipient, fgApp, resolveWaContact);
    if (!recHit.ok) {
      return {
        ok: false,
        code: 'RECIPIENT_NOT_FOUND',
        staged: files.length > 0,
        app: targetApp,
        files,
        reply: `"${recHit.label}" belum terlihat di ${appLabel}. Scroll atau bilang search ${recHit.label}.`
      };
    }
    displayRecipient = recHit.label || rawRecipient;
    recipientSource = recHit.source;
    await session.native.clickAt(recHit.rect.centerX, recHit.rect.centerY, 'left', 1);
    await sleep(380);
    // Verifikasi header panel kanan WA benar-benar sudah berpindah ke penerima sebelum Ctrl+V!
    if (targetApp === 'whatsapp' && typeof session._verifyWaChatHeaderMatches === 'function') {
      const mappedRec = typeof resolveWaContact === 'function' ? resolveWaContact(rawRecipient) : { contact: rawRecipient, alts: [] };
      let hChk = await session._verifyWaChatHeaderMatches(mappedRec.contact || rawRecipient, fgApp, mappedRec.alts || []);
      if (hChk.verified === false && typeof session._findFirstWaSearchChatRow === 'function') {
        const retryRow = await session._findFirstWaSearchChatRow(mappedRec.contact || rawRecipient, fgApp);
        if (retryRow && retryRow.hit?.rect) {
          await session.native.clickAt(retryRow.hit.rect.centerX, retryRow.hit.rect.centerY, 'left', 1);
          await sleep(420);
          hChk = await session._verifyWaChatHeaderMatches(mappedRec.contact || rawRecipient, fgApp, mappedRec.alts || []);
        }
      }
      if (hChk.verified === false) {
        return {
          ok: false,
          code: 'CHAT_HEADER_MISMATCH',
          staged: files.length > 0,
          pasted: false,
          app: targetApp,
          files,
          reply: `"${displayRecipient}" belum terbuka di kanan.`
        };
      }
    }
  }

  // Bila belum ada file yang di-stage (mis. user cuma di Share picker WA lalu bilang "kirim ke Budi")
  if (files.length === 0) {
    return {
      ok: true,
      reply: 'Selesai.',
      app: targetApp,
      recipient: displayRecipient,
      recipientSource,
      pasted: false
    };
  }

  // 4) Pastikan fokus berada di kolom chat (bukan kotak Search WA!) lalu paste file `Ctrl+V`
  if (targetApp === 'whatsapp' && typeof session._ensureWaComposerFocused === 'function') {
    const focusChk = await session._ensureWaComposerFocused(fgApp);
    if (!focusChk.ok) {
      return { ok: false, code: 'WRONG_FOCUS', staged: true, files, reply: 'Fokus masih di kotak Search WA.' };
    }
  } else if (targetApp === 'telegram') {
    const r = (fgApp?.rect && fgApp.rect.w > 200) ? fgApp.rect : { x: 0, y: 0, w: 1920, h: 1140 };
    await session.native.clickAt(Math.round(r.x + r.w * 0.65), Math.round(r.y + r.h * 0.92), 'left', 1);
    await sleep(140);
  }

  if (typeof session.native.setClipboardFiles === 'function') {
    await session.native.setClipboardFiles(files.map((f) => f.path)).catch(() => null);
  }
  await session.native.pressCombo('ctrl+v');
  await sleep(700);

  // 5) WAJIB Konfirmasi SafetyGate sebelum menekan Enter/Send akhir!
  const firstFile = files[0].name || path.basename(files[0].path);
  const fileSummary = files.length === 1 ? firstFile : `${files.length} file (${firstFile}, ...)`;
  const who = displayRecipient || `chat ${appLabel} aktif`;
  const confirmAction = {
    type: 'confirm_send_attachment',
    app: targetApp,
    appLabel,
    recipient: who,
    files
  };
  const reason = `Kirim ${fileSummary} ke ${who} di ${appLabel}?`;

  if (session.safety && session.safety.confirmationsEnabled !== false) {
    const pending = session.safety.createConfirmation(confirmAction, reason, {
      name: fileSummary,
      recipient: who,
      app: appLabel
    });
    session.logActivity(`Lampiran siap: ${reason}`, 'confirm', { id: pending.id });
    session.emit('confirmation-needed', pending);
    session.emitState();
    return {
      ok: false,
      needsConfirmation: true,
      staged: true,
      pasted: true,
      app: targetApp,
      recipient: who,
      recipientSource,
      files,
      confirmation: pending,
      reply: `Siap kirim ke ${who}? Ya atau batal?`
    };
  }

  // Hanya jika user secara sadar mematikan confirmationsEnabled di dashboard
  return executeConfirmSendAttachment(session, confirmAction);
}

async function executeConfirmSendAttachment(session, action) {
  const appKey = String(action.app || 'whatsapp').toLowerCase();
  const appLabel = action.appLabel || (appKey === 'telegram' ? 'Telegram' : 'WhatsApp');
  const fg = await session._getActiveForeground();
  const prof = detectProfile(fg);
  if (prof.id !== appKey) {
    return {
      ok: false,
      code: 'WRONG_WINDOW',
      reply: `${appLabel} tidak aktif, batal kirim.`
    };
  }
  if (appKey === 'whatsapp' && typeof session._findWaMediaPreviewInfo === 'function') {
    const winRect = (fg && fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };
    const preview = await session._findWaMediaPreviewInfo(fg);
    if (preview.isPreviewOpen) {
      const sendPt = preview.sendBtn?.rect
        ? { x: preview.sendBtn.rect.centerX, y: preview.sendBtn.rect.centerY }
        : { x: Math.round(winRect.x + winRect.w * 0.96), y: Math.round(winRect.y + winRect.h * 0.935) };
      await session.native.clickAt(sendPt.x, sendPt.y, 'left', 1);
      session.lastStagedFiles = [];
      return {
        ok: true,
        sent: true,
        app: appKey,
        recipient: action.recipient,
        files: action.files || [],
        source: preview.sendBtn ? 'uia-send' : 'preview-send-btn',
        reply: 'Selesai.'
      };
    }
  }
  await session.native.pressCombo('return');
  session.lastStagedFiles = [];
  return {
    ok: true,
    sent: true,
    app: appKey,
    recipient: action.recipient,
    files: action.files || [],
    reply: 'Selesai.'
  };
}

module.exports = {
  KNOWN_FOLDERS,
  isBlockedSensitivePath,
  normalizePhoneNumber,
  resolveKnownFolderPath,
  scoreEntryName,
  findLocalEntry,
  guessActiveFolderFromTitle,
  executeOpenFolder,
  executeFileSelect,
  executeFileShare,
  executeFileSendToApp,
  executeConfirmSendAttachment
};
