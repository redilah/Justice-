/**
 * Uji Live Aman: File Explorer -> Pilih Folder (tolak kirim) -> Pilih Gambar -> Share Sheet
 * -> WhatsApp @redii_rm (You) -> Ctrl+V Pratinjau -> Konfirmasi (STOP, BATAL, TIDAK KIRIM!).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { JusticeSession } = require('../core/session');
const { UiCache } = require('../core/uiCache');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Generator PNG valid tanpa dependensi eksternal (gambar uji warna-warni 360x220)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function makeTestPng(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const p = row + 1 + x * 3;
      const border = x < 8 || x >= w - 8 || y < 8 || y >= h - 8;
      if (border) { raw[p] = 18; raw[p + 1] = 24; raw[p + 2] = 38; }
      else {
        raw[p] = Math.min(255, Math.round((x / w) * 255));
        raw[p + 1] = Math.min(255, 140 + Math.round((y / h) * 80));
        raw[p + 2] = Math.max(0, 235 - Math.round((x / w) * 180));
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

async function main() {
  const sandboxDir = path.resolve(__dirname, '..', 'tmp', 'live_file_share_sandbox');
  const shotDir = path.resolve(__dirname, '..', 'tmp', 'live_file_share_shots');
  fs.rmSync(sandboxDir, { recursive: true, force: true });
  fs.rmSync(shotDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandboxDir, 'folder_uji'), { recursive: true });
  fs.mkdirSync(shotDir, { recursive: true });
  const testImgPath = path.join(sandboxDir, 'gambar_uji_justice.png');
  fs.writeFileSync(testImgPath, makeTestPng(360, 220));

  const session = new JusticeSession({ mode: 'live', uiCache: new UiCache({ enabled: true, persist: false }) });
  let preExplorerHwnds = new Set();
  let sandboxExplorerHwnd = 0;
  let waHwnd = 0;
  let waWasMin = false;

  const shot = async (name) => {
    const cap = await session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 72 });
    if (cap?.ok && cap.imageB64) {
      fs.writeFileSync(path.join(shotDir, `${name}.jpg`), Buffer.from(cap.imageB64, 'base64'));
      return true;
    }
    return false;
  };

  try {
    await session.native.ensureStarted();
    const initWins = await session.native.listWindows();
    for (const w of (initWins.windows || [])) {
      if (/^explorer$/i.test(w.processName || '')) preExplorerHwnds.add(Number(w.hwnd));
      if (/whatsapp/i.test(w.processName || '')) { waHwnd = Number(w.hwnd); waWasMin = Boolean(w.minimized); }
    }
    console.log('PRE_STATE:', { preExplorerHwnds: Array.from(preExplorerHwnds), waHwnd, waWasMin });

    // 1. Buka folder sandbox di File Explorer
    await session.native.launchExternal(sandboxDir);
    for (let i = 0; i < 12; i++) {
      await sleep(450);
      const ws = await session.native.listWindows();
      const hit = (ws.windows || []).find((w) => /^explorer$/i.test(w.processName || '') && !preExplorerHwnds.has(Number(w.hwnd)) && /live_file_share_sandbox/i.test(w.windowTitle || ''));
      if (hit) { sandboxExplorerHwnd = Number(hit.hwnd); break; }
    }
    if (!sandboxExplorerHwnd) throw new Error('Jendela sandbox File Explorer gagal terbuka.');
    await session.native.windowControl('focus', { hwnd: sandboxExplorerHwnd });
    await sleep(900);
    let fg = await session.native.getForeground();
    console.log('EXPLORER_OPEN:', { sandboxExplorerHwnd, fgProc: fg?.processName, fgTitle: fg?.windowTitle, fgHwnd: fg?.hwnd });
    await shot('01_explorer_open');

    // Inspect UIA di Explorer untuk diagnostik nyata
    const snap0 = await session.takeSnapshot({ maxElements: 160 });
    const listEls = (snap0?.snapshot?.elements || []).filter((e) => e.role === 'listitem' || /^(share|bagikan)$/i.test(e.name || ''));
    console.log('EXPLORER_UIA_KEY:', listEls.map((e) => ({ role: e.role, name: e.name, layer: e.layer, rect: e.rect })));

    const guardFocus = async (expectedHwnd, stepName) => {
      const f = await session.native.getForeground().catch(() => null);
      if (!f || Number(f.hwnd) !== expectedHwnd) {
        console.log(`[ABORT] ${stepName}: fokus berpindah ke "${f?.windowTitle || ''}" (hwnd=${f?.hwnd})`);
        return false;
      }
      return true;
    };

    // 2. Uji pilih folder (single-click) lalu tekan kirim -> WAJIB ditolak jujur FOLDER_NOT_SHAREABLE!
    if (await guardFocus(sandboxExplorerHwnd, '02_select_folder')) {
      const rSelDir = await session.handleCommand('pilih folder folder_uji', { source: 'probe' });
      await sleep(500);
      await shot('02_select_folder');
      console.log('STEP2_SELECT_FOLDER:', { ok: rSelDir.ok, name: rSelDir.name, source: rSelDir.source, clicks: rSelDir.clicks, reply: rSelDir.reply });

      const rSendDir = await session.handleCommand('tekan kirim', { source: 'probe' });
      await sleep(500);
      await shot('03_folder_send_blocked');
      console.log('STEP3_FOLDER_SEND:', { ok: rSendDir.ok, code: rSendDir.code, isDir: rSendDir.isDir, reply: rSendDir.reply });
    }

    // 3. Uji pilih gambar (single-click) lalu tekan share -> buka Windows Share Sheet!
    if (await guardFocus(sandboxExplorerHwnd, '04_select_image')) {
      const rSelImg = await session.handleCommand('pilih gambar gambar_uji_justice', { source: 'probe' });
      await sleep(500);
      await shot('04_select_image');
      console.log('STEP4_SELECT_IMAGE:', { ok: rSelImg.ok, name: rSelImg.name, source: rSelImg.source, clicks: rSelImg.clicks, reply: rSelImg.reply });

      const rShare = await session.handleCommand('tekan share', { source: 'probe' });
      await sleep(1600);
      await shot('05_share_sheet');
      console.log('STEP5_SHARE_SHEET:', { ok: rShare.ok, source: rShare.source, stagedCount: rShare.stagedCount, code: rShare.code, reply: rShare.reply });
      // Tutup Share Sheet dengan Esc agar bersih sebelum uji WA!
      await session.native.pressCombo('escape');
      await sleep(600);
      await session.native.windowControl('focus', { hwnd: sandboxExplorerHwnd }).catch(() => null);
      await sleep(400);
    }

    // 4. Uji end-to-end: kirim gambar ini ke WA "redi" (@redii_rm (You) saja!) -> Ctrl+V pratinjau -> STOP di konfirmasi -> BATAL!
    if (await guardFocus(sandboxExplorerHwnd, '06_send_to_wa_redi')) {
      const rWa = await session.handleCommand('kirim gambar ini ke wa redi', { source: 'probe' });
      await sleep(1100);
      await shot('06_wa_send_preview');
      console.log('STEP6_WA_PREVIEW:', {
        ok: rWa.ok,
        needsConfirmation: rWa.needsConfirmation,
        staged: rWa.staged,
        pasted: rWa.pasted,
        code: rWa.code,
        recipient: rWa.recipient,
        recipientSource: rWa.recipientSource,
        reply: rWa.reply
      });

      // WAJIB BATALKAN & bersihkan preview modal jika terbuka (TIDAK PERNAH KIRIM!)
      if (rWa.needsConfirmation) {
        const rCancel = await session.handleCommand('batal', { source: 'probe' });
        await sleep(300);
        const waFgNow = await session.native.getForeground().catch(() => null);
        if (waFgNow && /whatsapp/i.test(waFgNow.processName || '')) {
          await session.native.pressCombo('escape');
          await sleep(400);
        }
        await shot('07_wa_cancelled');
        console.log('STEP7_CANCEL:', { ok: rCancel.ok, reply: rCancel.reply });
      }
    }
  } finally {
    // Kembalikan state awal pengguna: minimize WA bila sebelumnya minimized, tutup HANYA Explorer sandbox!
    if (waHwnd && waWasMin) {
      await session.native.windowControl('minimize', { hwnd: waHwnd }).catch(() => null);
    }
    if (sandboxExplorerHwnd && !preExplorerHwnds.has(sandboxExplorerHwnd)) {
      await session.native.windowControl('close', { hwnd: sandboxExplorerHwnd }).catch(() => null);
    }
    await sleep(400);
    fs.rmSync(sandboxDir, { recursive: true, force: true });
    console.log('RAM_FREE_MB_END=' + Math.round(os.freemem() / 1048576));
    await session.shutdown().catch(() => {});
  }
}

main().catch((e) => { console.error('LIVE_TEST_ERR:', e.message); process.exit(1); });
