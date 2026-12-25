/**
 * Uji terfokus 3 perbaikan hasil sandbox Canva:
 * 1. Auto-scroll panel Adjust -> "saturasi 60", "vibrance 25", "reset adjust"
 * 2. Overflow "..." -> "buka posisi" & "buka layer" & "flip horizontal"
 * 3. Effects alias "efek shadow" -> "Drop"
 * HANYA berjalan pada tab sandbox sementara (tidak menyentuh desain user),
 * menutup tab sandbox, lalu MINIMIZE Canva (tanpa menekan X!).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { JusticeSession } = require('../core/session');
const { UiCache } = require('../core/uiCache');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  const outDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'tmp', 'canva_verify2'));
  fs.mkdirSync(outDir, { recursive: true });
  const session = new JusticeSession({ mode: 'live', uiCache: new UiCache({ enabled: true, persist: false }) });
  let canvaHwnd = 0;
  let createdTab = false;
  const preTabs = new Set();

  try {
    await session.native.ensureStarted();
    const foc = await session.native.windowControl('focus', { processNames: ['Canva'], titleKeywords: ['canva'] });
    if (!foc || !foc.ok) throw new Error('Canva belum berjalan.');
    canvaHwnd = Number(foc.hwnd);
    await sleep(900);

    const fg = await session.native.getForeground();
    const baseSnap = await session.takeSnapshot({ maxElements: 200 });
    for (const e of (baseSnap?.snapshot?.elements || [])) {
      if (e.role === 'tabitem' && e.name) preTabs.add(e.name);
    }
    const homeTab = baseSnap?.snapshot?.elements?.find((e) => e.role === 'tabitem' && /^home tab$/i.test(e.name));
    if (homeTab) {
      await session.native.clickAt(homeTab.rect.centerX, homeTab.rect.centerY, 'left', 1);
      await sleep(1600);
    }

    // Buat 1 tab sandbox kosong lewat "Instagram Post" (tanpa Print Shop agar lebih lega!)
    const homeSnap = await session.takeSnapshot({ maxElements: 200 });
    const igCard = homeSnap?.snapshot?.elements?.find((e) => /instagram post/i.test(e.name) && e.role !== 'tabitem' && e.rect.y > 220);
    if (igCard) {
      await session.native.clickAt(igCard.rect.centerX, igCard.rect.centerY, 'left', 1);
    } else {
      const ocr = await session.native.scanOcr(fg.rect);
      const hit = ocr?.lines?.find((l) => /instagram post|presentation/i.test(l.text) && l.rect.y > 250);
      if (hit) await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
    }

    for (let i = 0; i < 16; i++) {
      await sleep(1200);
      const s = await session.takeSnapshot({ maxElements: 200 });
      const newTabs = (s?.snapshot?.elements || []).filter((e) => e.role === 'tabitem' && e.name && !preTabs.has(e.name) && !/create a new tab/i.test(e.name));
      if (newTabs.length > 0) createdTab = true;
      if (createdTab && (s?.snapshot?.elements || []).some((e) => /^(?:elements|text|uploads|share)$/i.test(e.name))) break;
    }
    await sleep(1200);
    if (!createdTab) throw new Error('Tab sandbox tidak terbentuk; batal demi keamanan desain pengguna.');

    const shot = async (name) => {
      const cap = await session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 72 });
      if (cap?.ok && cap.imageB64) fs.writeFileSync(path.join(outDir, `${name}.jpg`), Buffer.from(cap.imageB64, 'base64'));
    };

    // Fokus kanvas kosong -> tambah kotak -> Position & Layers -> Effect Drop/Shadow!
    await session.native.clickAt(Math.round(fg.rect.x + fg.rect.w * 0.56), Math.round(fg.rect.y + fg.rect.h * 0.52), 'left', 1);
    await sleep(300);

    for (const [label, cmd] of [
      ['01_rect', 'tambah kotak'],
      ['02_pos', 'buka posisi'],
      ['03_layers', 'buka layer'],
      ['04_flip', 'flip horizontal'],
      ['05_fx_shadow', 'efek shadow']
    ]) {
      const r = await session.handleCommand(cmd, { source: 'probe' });
      await sleep(850);
      await shot(label);
      console.log(`[${r.ok ? 'OK' : 'FAIL'}] ${label} | "${cmd}" | method=${r.method || r.source || '-'} | reply=${r.reply}`);
    }

    // Uji auto-scroll Adjust -> saturasi 60 & vibrance 25 pada foto dari Elements!
    await session.handleCommand('buka elements', { source: 'probe' });
    await sleep(900);
    const elSnap = await session.takeSnapshot({ maxElements: 200 });
    const searchEl = elSnap?.snapshot?.elements?.find((e) => e.role === 'edit' && /search/i.test(e.name));
    if (searchEl) {
      await session.native.clickAt(searchEl.rect.centerX, searchEl.rect.centerY, 'left', 1);
      await sleep(200);
      await session.native.typeText('ocean photo', 12);
      await session.native.pressCombo('return');
      await sleep(1800);
      const pSnap = await session.takeSnapshot({ maxElements: 200 });
      const photoTab = pSnap?.snapshot?.elements?.find((e) => /^photos$/i.test(e.name) && e.rect.centerX < 420);
      if (photoTab) {
        await session.native.clickAt(photoTab.rect.centerX, photoTab.rect.centerY, 'left', 1);
        await sleep(1300);
      }
      await session.native.clickAt(Math.round(fg.rect.x + 185), Math.round(fg.rect.y + 420), 'left', 1);
      await sleep(1200);
      for (const [label, cmd] of [
        ['06_sat60', 'saturasi 60'],
        ['07_vib25', 'vibrance 25'],
        ['08_reset', 'reset adjust']
      ]) {
        const r = await session.handleCommand(cmd, { source: 'probe' });
        await sleep(850);
        await shot(label);
        console.log(`[${r.ok ? 'OK' : 'FAIL'}] ${label} | "${cmd}" | method=${r.method || r.source || '-'} | val=${r.value ?? '-'}`);
      }
    }

    await session.native.pressCombo('ctrl+w');
    await sleep(700);
  } finally {
    if (canvaHwnd) await session.native.windowControl('minimize', { hwnd: canvaHwnd }).catch(() => null);
    console.log('RAM_FREE_MB=' + Math.round(os.freemem() / (1024 * 1024)));
    await session.shutdown().catch(() => {});
  }
}

main().catch((e) => { console.error('VERIFY2_ERR:', e.message); process.exit(1); });
