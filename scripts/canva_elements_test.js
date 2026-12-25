/**
 * Live test khusus Canva Elements Search + Category + Pick N-th Element + Exact Adjust Box!
 * Berjalan pada 1 tab sandbox sementara (desain user aman 100%), tutup tab sandbox saja, lalu MINIMIZE Canva.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { JusticeSession } = require('../core/session');
const { UiCache } = require('../core/uiCache');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  const outDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'tmp', 'canva_elements_test'));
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

    // Buat 1 tab sandbox kosong sementara ("Instagram Post")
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
    if (!createdTab) throw new Error('Tab sandbox gagal terbentuk.');

    const shot = async (name) => {
      const cap = await session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 72 });
      if (cap?.ok && cap.imageB64) fs.writeFileSync(path.join(outDir, `${name}.jpg`), Buffer.from(cap.imageB64, 'base64'));
    };

    const steps = [
      ['01_search_star', 'buka menu elemen lalu cari elemen star'],
      ['02_pick_first', 'pilih elemen pertama'],
      ['03_search_photo_sunset', 'cari foto sunset'],
      ['04_pick_second_photo', 'pilih foto kedua'],
      ['05_sat_exact_60', 'saturasi 60'],
      ['06_vib_exact_25', 'vibrance 25']
    ];

    for (const [label, cmd] of steps) {
      const chkFg = await session.native.getForeground().catch(() => null);
      if (!chkFg || Number(chkFg.hwnd) !== canvaHwnd) {
        console.log(`[ABORT] ${label} (fokus berpindah ke "${chkFg?.windowTitle || ''}", berhenti agar tidak mengganggu user!)`);
        break;
      }
      const r = await session.handleCommand(cmd, { source: 'probe' });
      await sleep(950);
      await shot(label);
      console.log(`[${r.ok ? 'OK' : 'FAIL'}] ${label} | "${cmd}" | src=${r.searchSource || r.source || r.method || '-'} | cat=${r.category || '-'} | val=${r.value ?? '-'} | name=${r.name || '-'}`);
    }

    await session.native.pressCombo('ctrl+w');
    await sleep(700);
  } finally {
    if (canvaHwnd) await session.native.windowControl('minimize', { hwnd: canvaHwnd }).catch(() => null);
    console.log('RAM_FREE_MB=' + Math.round(os.freemem() / (1024 * 1024)));
    await session.shutdown().catch(() => {});
  }
}

main().catch((e) => { console.error('ELEM_TEST_ERR:', e.message); process.exit(1); });
