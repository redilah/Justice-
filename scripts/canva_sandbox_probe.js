/**
 * Justice King — Canva Sandbox Mastery Probe (scripts/canva_sandbox_probe.js)
 *
 * Menguji seluruh fitur edit Canva secara NYATA pada SATU TAB DESAIN KOSONG SEMENTARA (sandbox):
 *   - TIDAK PERNAH menyentuh/mengubah desain asli pengguna (Banner Retreat, Sertifikat, Logo, dll.)
 *   - TIDAK PERNAH menekan tombol X jendela Canva — hanya MINIMIZE saat selesai!
 *   - Menutup tab sandbox sementara setelah selesai agar tab Canva pengguna tetap bersih.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { JusticeSession } = require('../core/session');
const { UiCache } = require('../core/uiCache');
const { meanAbsDiff } = require('../core/changeGate');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function parseArgs(argv) {
  const out = {
    outDir: path.join(__dirname, '..', 'tmp', 'canva_sandbox'),
    phase: 'all'
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out.outDir = argv[++i] || out.outDir;
    else if (argv[i] === '--phase') out.phase = argv[++i] || 'all';
  }
  return out;
}

function saveShot(cap, p) {
  if (!cap || !cap.ok || !cap.imageB64) return null;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.from(cap.imageB64, 'base64'));
  return p;
}

async function dumpUi(session, fg, outDir, name) {
  const [snap, ocr, cap] = await Promise.all([
    session.takeSnapshot({ maxElements: 200 }).catch(() => null),
    session.native.scanOcr(fg?.rect?.w > 120 ? fg.rect : null).catch(() => null),
    session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 72 }).catch(() => null)
  ]);
  const shot = saveShot(cap, path.join(outDir, `${name}.jpg`));
  const elements = (snap && snap.ok ? snap.snapshot.elements : []).map((e) => ({
    role: e.role,
    name: (e.name || '').slice(0, 60),
    value: (e.value || '').slice(0, 30),
    rangeMin: e.rangeMin,
    rangeMax: e.rangeMax,
    rangeVal: e.rangeVal,
    x: e.rect.centerX,
    y: e.rect.centerY,
    w: e.rect.w,
    h: e.rect.h
  }));
  const ocrTexts = (ocr && ocr.ok && Array.isArray(ocr.lines)) ? ocr.lines.map((l) => l.text).slice(0, 60) : [];
  return {
    shot,
    thumb: cap?.thumbB64 ? Buffer.from(cap.thumbB64, 'base64') : null,
    uiaCount: elements.length,
    elements,
    ocrTexts
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.outDir, { recursive: true });
  const session = new JusticeSession({
    mode: 'live',
    uiCache: new UiCache({ enabled: true, persist: false })
  });

  const report = {
    startedAt: new Date().toISOString(),
    ramBeforeMB: Math.round(os.freemem() / (1024 * 1024)),
    ramAfterMB: null,
    createdSandboxTab: false,
    sandboxTitle: '',
    steps: [],
    panelsInspected: {}
  };

  let canvaHwnd = 0;
  let preTabNames = new Set();

  try {
    await session.native.ensureStarted();
    const foc = await session.native.windowControl('focus', {
      processNames: ['Canva'],
      titleKeywords: ['canva']
    });
    if (!foc || !foc.ok) {
      throw new Error('Canva tidak sedang berjalan. Buka/minimize Canva terlebih dahulu.');
    }
    canvaHwnd = Number(foc.hwnd);
    await sleep(900);

    let fg = await session.native.getForeground();
    // Catat semua tab yang sudah ada milik pengguna agar TIDAK pernah tersentuh/tertutup!
    const baseSnap = await session.takeSnapshot({ maxElements: 200 });
    if (baseSnap && baseSnap.ok) {
      for (const e of baseSnap.snapshot.elements) {
        if (e.role === 'tabitem' && e.name) preTabNames.add(e.name);
      }
    }

    // Masuk ke Home tab terlebih dahulu (aman!)
    const homeTab = baseSnap?.snapshot?.elements?.find((e) => e.role === 'tabitem' && /^home tab$/i.test(e.name));
    if (homeTab) {
      await session.native.clickAt(homeTab.rect.centerX, homeTab.rect.centerY, 'left', 1);
      await sleep(1600);
    }

    // Buat 1 tab desain kosong sementara: klik "Instagram Post" (atau "Document" / "+ Create" -> "Instagram Post (4:5)")
    const homeDump = await dumpUi(session, fg, args.outDir, '00_home');
    report.panelsInspected.home = { uiaCount: homeDump.uiaCount, sample: homeDump.elements.slice(0, 45) };

    const createBtn = homeDump.elements.find((e) => /^(?:create|create a design)$/i.test(e.name));
    if (createBtn) {
      await session.native.clickAt(createBtn.x, createBtn.y, 'left', 1);
      await sleep(1400);
    }
    const afterCreate = await dumpUi(session, fg, args.outDir, '01_create');
    // Pilih template kosong "Instagram Post" atau "Presentation" dari kartu Create (bukan desain user!)
    const blankCard = afterCreate.elements.find((e) => /instagram post|social media|square|untitled/i.test(e.name) && e.role !== 'tabitem' && e.y > 160);
    if (blankCard) {
      await session.native.clickAt(blankCard.x, blankCard.y, 'left', 1);
      await sleep(1200);
    } else {
      // Fallback klik via OCR "Instagram Post" di area Create (y > 200)
      const ocr = await session.native.scanOcr(fg.rect);
      const hit = ocr?.lines?.find((l) => /instagram post|presentation \(16:9\)|business card/i.test(l.text) && l.rect.y > 220);
      if (hit) {
        await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
      }
    }

    // Tunggu tab baru (sandbox) muncul & editor selesai memuat!
    let sandboxTabEl = null;
    for (let i = 0; i < 16; i++) {
      await sleep(1200);
      const s = await session.takeSnapshot({ maxElements: 200 });
      if (s && s.ok) {
        const tabs = s.snapshot.elements.filter((e) => e.role === 'tabitem' && e.name && !preTabNames.has(e.name) && !/create a new tab/i.test(e.name));
        if (tabs.length > 0) {
          sandboxTabEl = tabs[tabs.length - 1];
          report.createdSandboxTab = true;
          report.sandboxTitle = sandboxTabEl.name;
        }
        const hasCanvasToolbar = s.snapshot.elements.some((e) => /^(?:elements|text|uploads|share|position|edit)$/i.test(e.name));
        if (report.createdSandboxTab && hasCanvasToolbar) break;
      }
    }
    await sleep(1500);

    // Pastikan kita HANYA mengedit jika tab sandbox baru benar-benar aktif!
    if (!report.createdSandboxTab) {
      report.error = 'Gagal membuat tab sandbox baru — uji edit dibatalkan demi keamanan desain pengguna!';
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    let prevState = await dumpUi(session, fg, args.outDir, '02_sandbox_empty');
    report.panelsInspected.sandbox_empty = { uiaCount: prevState.uiaCount, sample: prevState.elements.slice(0, 50) };

    const runCmd = async (label, command, inspectKey = null, waitMs = 950) => {
      // Verifikasi fokus Canva tetap terjaga!
      const chkFg = await session.native.getForeground().catch(() => null);
      if (!chkFg || Number(chkFg.hwnd) !== canvaHwnd) {
        report.steps.push({ label, command, ok: false, code: 'FOCUS_LOST' });
        console.log(`[ABORT] ${label} (fokus hilang)`);
        return false;
      }
      const res = await session.handleCommand(command, { source: 'probe' });
      await sleep(waitMs);
      const st = await dumpUi(session, chkFg, args.outDir, label);
      const diff = (prevState.thumb && st.thumb) ? Number(meanAbsDiff(prevState.thumb, st.thumb).toFixed(2)) : null;
      prevState = st;
      if (inspectKey) {
        report.panelsInspected[inspectKey] = {
          uiaCount: st.uiaCount,
          sliders: st.elements.filter((e) => ['slider', 'spinner', 'edit'].includes(e.role)),
          buttons: st.elements.filter((e) => ['button', 'tabitem', 'tab'].includes(e.role)).slice(0, 55),
          ocrTexts: st.ocrTexts.slice(0, 40)
        };
      }
      const item = { label, command, ok: Boolean(res.ok), source: res.source || res.method || null, diff, code: res.code || null, reply: res.reply || '', shot: st.shot };
      report.steps.push(item);
      console.log(`[${item.ok ? 'OK' : 'FAIL'}] ${label} | "${command}" | src=${item.source} | diff=${diff}`);
      return item.ok;
    };

    // Fokus tengah kanvas kosong dulu, lalu jalankan skenario edit Canva lengkap!
    await session.native.clickAt(Math.round(fg.rect.x + fg.rect.w * 0.56), Math.round(fg.rect.y + fg.rect.h * 0.52), 'left', 1);
    await sleep(300);

    await runCmd('03_insert_rect', 'tambah kotak', 'rect_toolbar', 1100);
    await runCmd('04_transparency_panel', 'buka transparansi', 'transparency_panel', 900);
    await runCmd('05_set_opacity_50', 'transparansi 50%', null, 900);
    await runCmd('06_position_arrange', 'buka posisi', 'position_arrange', 950);
    await runCmd('07_align_top', 'rata atas', null, 700);
    await runCmd('08_align_center', 'tengahin', null, 700);
    await runCmd('09_open_layers', 'buka layer', 'position_layers', 950);
    await runCmd('10_flip_horizontal', 'flip horizontal', null, 850);
    await runCmd('11_duplicate', 'duplikat', null, 800);
    await runCmd('12_nudge_right', 'geser elemen kanan 40px', null, 600);
    await runCmd('13_layer_back', 'taruh paling belakang', null, 600);
    await runCmd('14_layer_front', 'taruh paling depan', null, 600);
    await runCmd('15_add_text', 'tambah teks', 'text_toolbar', 1000);
    await session.native.typeText('Canva Mastery 2026', 12);
    await sleep(400);
    await runCmd('16_text_bold', 'bold', null, 500);
    await runCmd('17_text_effects', 'buka efek', 'text_effects_panel', 1000);
    await runCmd('18_effect_shadow', 'efek shadow', null, 800);
    await runCmd('19_rulers', 'rulers', null, 600);
    await runCmd('20_rulers_off', 'rulers', null, 400);
    await runCmd('21_zoom_fit', 'fit kanvas', null, 600);

    // Uji panel Edit -> Adjust pada elemen foto/gambar dari Elements (buka Elements -> cari -> pilih gambar pertama!)
    await runCmd('22_open_elements', 'buka elements', 'elements_panel', 1000);
    const elDump = prevState;
    const searchEl = elDump.elements.find((e) => e.role === 'edit' && /search/i.test(e.name));
    if (searchEl) {
      await session.native.clickAt(searchEl.x, searchEl.y, 'left', 1);
      await sleep(250);
      await session.native.typeText('blue sky photo', 12);
      await sleep(120);
      await session.native.pressCombo('return');
      await sleep(1800);
      const afterSearch = await dumpUi(session, fg, args.outDir, '23_elements_search');
      report.panelsInspected.elements_search = { ocrTexts: afterSearch.ocrTexts.slice(0, 30) };
      // Klik "Photos" tab jika tersedia agar dapat elemen foto (punya Adjust Saturation!)
      const photoTab = afterSearch.elements.find((e) => /^photos$/i.test(e.name) && e.x < 420);
      if (photoTab) {
        await session.native.clickAt(photoTab.x, photoTab.y, 'left', 1);
        await sleep(1400);
      }
      // Klik hasil foto pertama di panel kiri (~x=180, y=380 relatif)
      await session.native.clickAt(Math.round(fg.rect.x + 185), Math.round(fg.rect.y + 420), 'left', 1);
      await sleep(1200);
      await runCmd('24_photo_edit', 'buka edit', 'photo_edit_panel', 1000);
      await runCmd('25_photo_adjust', 'buka adjust', 'photo_adjust_sliders', 1200);
      await runCmd('26_set_saturation_60', 'saturasi 60', 'after_saturation', 900);
      await runCmd('27_set_brightness_neg20', 'kecerahan -20', null, 900);
      await runCmd('28_set_contrast_30', 'kontras 30', null, 900);
    }

    // Uji drag elemen di kanvas!
    const dragRes = await session.native.drag(
      Math.round(fg.rect.x + fg.rect.w * 0.60),
      Math.round(fg.rect.y + fg.rect.h * 0.50),
      Math.round(fg.rect.x + fg.rect.w * 0.68),
      Math.round(fg.rect.y + fg.rect.h * 0.56),
      14
    );
    report.steps.push({ label: '29_drag_canvas', ok: Boolean(dragRes?.ok), dragRes });
    await sleep(600);
    await dumpUi(session, fg, args.outDir, '29_after_drag');

    // Tutup HANYA tab sandbox sementara via Ctrl+W (JANGAN tutup jendela Canva!)
    if (report.createdSandboxTab) {
      await session.native.pressCombo('ctrl+w');
      await sleep(900);
    }
  } finally {
    // Sesuai instruksi user: MINIMIZE Canva, JANGAN tekan X!
    if (canvaHwnd) {
      await session.native.windowControl('minimize', { hwnd: canvaHwnd }).catch(() => null);
      await sleep(400);
    }
    report.ramAfterMB = Math.round(os.freemem() / (1024 * 1024));
    await session.shutdown().catch(() => {});
  }

  const outJson = path.join(args.outDir, 'canva_sandbox_report.json');
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2), 'utf8');
  console.log('CANVA_SANDBOX_REPORT=' + outJson);
}

main().catch((err) => {
  console.error('CANVA_SANDBOX_ERROR:', err.message);
  process.exit(1);
});
