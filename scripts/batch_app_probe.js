/**
 * Justice King — Sequential RAM-Safe Multi-App Probe (scripts/batch_app_probe.js)
 *
 * Menguji daftar aplikasi SATU PER SATU (MAKSIMAL 1 aplikasi aktif per sesi!).
 * Tidak pernah menutup aplikasi yang sudah berjalan milik pengguna sebelum uji dimulai.
 *
 * Pakai:
 *   node scripts/batch_app_probe.js --apps camera,clock,paint --out <dir>
 *   node scripts/batch_app_probe.js --browser-lab <path/to/browser_test.html> --out <dir>
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { JusticeSession } = require('../core/session');
const { APP_MAP } = require('../core/grammar');
const { UiCache } = require('../core/uiCache');
const { meanAbsDiff } = require('../core/changeGate');

function parseArgs(argv) {
  const out = {
    apps: [],
    browserLab: '',
    outDir: path.join(__dirname, '..', 'tmp', 'batch_probe'),
    waitMs: 1400,
    noVision: false,
    safeClick: ''
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apps') out.apps = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--browser-lab') out.browserLab = argv[++i] || '';
    else if (a === '--out') out.outDir = argv[++i] || out.outDir;
    else if (a === '--wait-ms') out.waitMs = Number(argv[++i]) || 1400;
    else if (a === '--no-vision') out.noVision = true;
    else if (a === '--safe-click') out.safeClick = argv[++i] || '';
  }
  return out;
}

function getRamMB() {
  return Math.round(os.freemem() / (1024 * 1024));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function saveShot(cap, outPath) {
  if (!cap || !cap.ok || !cap.imageB64) return null;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(cap.imageB64, 'base64'));
  return outPath;
}

async function probeSingleApp(session, appKey, args, preExistingHwnds, preExistingProcs) {
  const spec = APP_MAP[appKey];
  if (!spec) {
    return { appKey, ok: false, error: 'APP_MAP key tidak ditemukan.' };
  }

  const res = {
    appKey,
    label: spec.label,
    launchTarget: spec.launchTarget,
    ramBeforeMB: getRamMB(),
    ramDuringMB: null,
    ramAfterMB: null,
    launchedByProbe: false,
    alreadyOpen: false,
    openedOk: false,
    windowTitle: '',
    processName: '',
    windowRect: null,
    uiaCount: 0,
    ocrLineCount: 0,
    uiaSample: [],
    ocrSample: [],
    safeClickResult: null,
    closedOk: null,
    shot: null
  };

  let targetHwnd = 0;

  // Cek apakah sudah terbuka sebelumnya
  const existing = await session.native.windowControl('focus', {
    processNames: spec.processNames,
    titleKeywords: spec.titleKeywords || []
  }).catch(() => null);

  if (existing && existing.ok && existing.hwnd && preExistingHwnds.has(Number(existing.hwnd))) {
    res.alreadyOpen = true;
    res.openedOk = Boolean(existing.verified);
    targetHwnd = Number(existing.hwnd);
  } else {
    const lres = await session.native.launchExternal(spec.launchTarget, spec.fallbackUrl || spec.fallbackTarget || null);
    res.launchedByProbe = Boolean(lres && lres.ok);

    let focused = null;
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      const chk = await session.native.windowControl('focus', {
        processNames: spec.processNames,
        titleKeywords: spec.titleKeywords || []
      }).catch(() => null);
      if (chk && chk.ok && chk.verified && chk.rect && chk.rect.w > 120 && chk.rect.h > 80) {
        const fgChk = await session.native.getForeground().catch(() => null);
        if (fgChk && fgChk.ok && fgChk.hwnd && fgChk.rect && fgChk.rect.w > 120) {
          focused = fgChk;
          break;
        }
      }
    }

    if (!focused && (spec.fallbackUrl || spec.fallbackTarget)) {
      await session.native.launchExternal(spec.fallbackUrl || spec.fallbackTarget, null);
      for (let i = 0; i < 10; i++) {
        await sleep(500);
        const chk = await session.native.windowControl('focus', {
          processNames: spec.processNames,
          titleKeywords: spec.titleKeywords || []
        }).catch(() => null);
        if (chk && chk.ok && chk.verified && chk.rect && chk.rect.w > 120) {
          focused = chk;
          break;
        }
      }
    }

    if (focused) {
      res.openedOk = true;
      targetHwnd = Number(focused.hwnd || 0);
    }
    await sleep(args.waitMs);
  }

  res.ramDuringMB = getRamMB();
  const fg = await session.native.getForeground().catch(() => null);
  res.windowTitle = fg?.windowTitle || '';
  res.processName = fg?.processName || '';
  res.windowRect = fg?.rect || null;
  if (!targetHwnd && fg?.hwnd) targetHwnd = Number(fg.hwnd);

  const [snap, ocr, cap] = await Promise.all([
    session.takeSnapshot({ maxElements: 60 }).catch(() => null),
    session.native.scanOcr(fg?.rect?.w > 120 ? fg.rect : null).catch(() => null),
    session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 68 }).catch(() => null)
  ]);

  res.uiaCount = snap && snap.ok ? snap.snapshot.elementCount : 0;
  res.uiaSample = snap && snap.ok
    ? snap.snapshot.elements.slice(0, 12).map((e) => `${e.role}:"${(e.name || '').slice(0, 32)}"`)
    : [];
  res.ocrLineCount = ocr && ocr.ok && Array.isArray(ocr.lines) ? ocr.lines.length : 0;
  res.ocrSample = ocr && ocr.ok && Array.isArray(ocr.lines)
    ? ocr.lines.slice(0, 12).map((l) => String(l.text || '').slice(0, 36))
    : [];
  res.shot = saveShot(cap, path.join(args.outDir, `${appKey}.jpg`));

  // Opsional klik 1 elemen aman di dalam aplikasi (tidak pernah klik tombol berisiko!)
  if (args.safeClick && res.openedOk) {
    const cRes = await session.executeAction({
      type: 'semantic_click',
      target: args.safeClick,
      label: `Klik "${args.safeClick}"`
    }, { skipVision: args.noVision });
    res.safeClickResult = {
      ok: cRes.ok,
      source: cRes.source || null,
      code: cRes.code || null,
      verified: cRes.verified ?? null,
      diffScore: cRes.diffScore ?? null,
      needsConfirmation: Boolean(cRes.needsConfirmation)
    };
    const afterCap = await session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 68 }).catch(() => null);
    if (afterCap) {
      res.shotAfter = saveShot(afterCap, path.join(args.outDir, `${appKey}_after.jpg`));
    }
  }

  // Tutup HANYA jika aplikasi ini dibuka oleh probe (JANGAN pernah tutup app user yang sudah terbuka / minimized!)
  const procAlreadyExisted = (spec.processNames || []).some((pn) => preExistingProcs.has(String(pn).toLowerCase()));
  if (res.launchedByProbe && !res.alreadyOpen && !procAlreadyExisted && targetHwnd && !preExistingHwnds.has(targetHwnd)) {
    const closeRes = await session.native.windowControl('close', { hwnd: targetHwnd }).catch(() => null);
    res.closedOk = Boolean(closeRes && closeRes.ok);
    await sleep(1400);
  } else {
    res.closedOk = 'skipped_user_app';
  }

  res.ramAfterMB = getRamMB();
  return res;
}

async function runBrowserLab(session, htmlPath, outDir) {
  const fileUrl = 'file:///' + path.resolve(htmlPath).replace(/\\/g, '/');
  const tempProfile = path.join(os.tmpdir(), `jk-chrome-lab-${Date.now()}`);
  const chromePaths = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  const exe = chromePaths.find((p) => fs.existsSync(p));
  if (!exe) throw new Error('Chrome/Edge executable tidak ditemukan untuk browser lab.');

  const report = {
    mode: 'browser_lab',
    exe: path.basename(exe),
    ramBeforeMB: getRamMB(),
    ramDuringMB: null,
    ramAfterMB: null,
    steps: [],
    shots: {}
  };

  // Buka 1 jendela browser terisolasi (0% mengganggu tab Edge user!)
  const proc = spawn(exe, [
    `--user-data-dir=${tempProfile}`,
    `--app=${fileUrl}`,
    '--window-size=920,760',
    '--window-position=80,60',
    '--no-first-run',
    '--no-default-browser-check'
  ], { detached: true, stdio: 'ignore' });
  proc.unref();

  let labHwnd = 0;
  let fg = null;
  for (let i = 0; i < 24; i++) {
    await sleep(450);
    const chk = await session.native.windowControl('focus', {
      processNames: ['chrome', 'msedge'],
      titleKeywords: ['Justice Browser Lab']
    }).catch(() => null);
    if (chk && chk.ok && chk.verified) {
      fg = await session.native.getForeground().catch(() => null);
      if (fg && fg.ok && /Justice Browser Lab/i.test(fg.windowTitle || '')) {
        labHwnd = Number(fg.hwnd);
        break;
      }
    }
  }
  if (!labHwnd) {
    throw new Error('Jendela Justice Browser Lab gagal muncul.');
  }

  await sleep(700);
  report.ramDuringMB = getRamMB();
  report.window = { hwnd: labHwnd, processName: fg.processName, windowTitle: fg.windowTitle, rect: fg.rect };

  const captureStep = async (name) => {
    const cap = await session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 72 }).catch(() => null);
    const p = saveShot(cap, path.join(outDir, `browser_${name}.jpg`));
    report.shots[name] = p;
    const ocr = await session.native.scanOcr(fg.rect).catch(() => null);
    const text = (ocr && ocr.ok && Array.isArray(ocr.lines)) ? ocr.lines.map((l) => l.text).join(' | ') : '';
    return { cap, text };
  };

  try {
    const s0 = await captureStep('0_start');
    report.steps.push({ name: 'start', sawHitungan0: /HITUNGAN:\s*0/i.test(s0.text) });

    // 1. Klik pertama "Tambah Hitungan"
    const c1 = await session.executeAction({ type: 'semantic_click', target: 'Tambah Hitungan' }, { skipVision: true });
    await sleep(300);
    const s1 = await captureStep('1_click1');
    report.steps.push({ name: 'click_1', ok: c1.ok, source: c1.source, verified: c1.verified, sawHitungan1: /HITUNGAN:\s*1/i.test(s1.text) });

    // 2. Klik kedua "Tambah Hitungan" (Click-to-Click + Uji Cache 0ms!)
    const c2 = await session.executeAction({ type: 'semantic_click', target: 'Tambah Hitungan' }, { skipVision: true });
    await sleep(300);
    const s2 = await captureStep('2_click2');
    report.steps.push({ name: 'click_2_cache', ok: c2.ok, source: c2.source, verified: c2.verified, sawHitungan2: /HITUNGAN:\s*2/i.test(s2.text) });

    // 3. Klik "Tab Formulir"
    const c3 = await session.executeAction({ type: 'semantic_click', target: 'Tab Formulir' }, { skipVision: true });
    await sleep(300);
    const s3 = await captureStep('3_tab_form');
    report.steps.push({ name: 'click_tab_formulir', ok: c3.ok, source: c3.source, sawInput: /Ketik Pesan/i.test(s3.text) });

    // 4. Klik input teks & ketik!
    const c4 = await session.executeAction({ type: 'semantic_click', target: 'Ketik Pesan Di Sini' }, { skipVision: true });
    await sleep(220);
    const tRes = await session.executeAction({ type: 'type', text: 'Halo Justice King 2026', send: false });
    await sleep(220);

    // 5. Klik tombol "Terapkan"
    const c5 = await session.executeAction({ type: 'semantic_click', target: 'Terapkan' }, { skipVision: true });
    await sleep(350);
    const s5 = await captureStep('4_typed_applied');
    report.steps.push({
      name: 'type_and_apply',
      clickInputOk: c4.ok,
      clickInputSource: c4.source,
      typeOk: tRes.ok,
      clickApplyOk: c5.ok,
      clickApplySource: c5.source,
      sawTypedOutput: /Halo Justice King 2026/i.test(s5.text),
      ocrSnippet: s5.text.slice(0, 260)
    });

    // 6. Scroll halaman
    const sc = await session.executeAction({ type: 'scroll', direction: 'down', notches: 7 });
    await sleep(350);
    const s6 = await captureStep('5_scrolled');
    report.steps.push({
      name: 'scroll_down',
      ok: sc.ok,
      sawScrollEnd: /AKHIR HALAMAN SCROLL/i.test(s6.text)
    });

    // Scroll kembali ke atas agar ikon gear terlihat
    await session.executeAction({ type: 'scroll', direction: 'up', notches: 9 });
    await sleep(400);

    // 7. Klik ikon murni gear kuning (tanpa teks/aria-label!) menggunakan 2-Stage Set-of-Mark Vision Grid!
    const c7 = await session.executeAction({ type: 'semantic_click', target: 'yellow circle gear settings icon button top right' });
    await sleep(400);
    const s7 = await captureStep('6_vision_gear');
    report.steps.push({
      name: 'vision_click_gear_icon',
      ok: c7.ok,
      source: c7.source,
      mode: c7.target?.mode || null,
      cell: c7.target?.cell || null,
      point: c7.target ? [c7.target.x, c7.target.y] : null,
      verified: c7.verified,
      sawGearClicked: /GEAR DIKLIK:\s*OK/i.test(s7.text),
      ocrSnippet: s7.text.slice(0, 260)
    });

    // 8. Klik "Tab Info"
    const c8 = await session.executeAction({ type: 'semantic_click', target: 'Tab Info' }, { skipVision: true });
    await sleep(300);
    const s8 = await captureStep('7_tab_info');
    report.steps.push({ name: 'click_tab_info', ok: c8.ok, source: c8.source, sawInfoTab: /TAB INFO TERBUKA/i.test(s8.text) });
  } finally {
    await session.native.windowControl('close', { hwnd: labHwnd }).catch(() => null);
    await sleep(1200);
    try { fs.rmSync(tempProfile, { recursive: true, force: true }); } catch (_) {}
    report.ramAfterMB = getRamMB();
  }

  return report;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.outDir, { recursive: true });
  const session = new JusticeSession({
    mode: 'live',
    uiCache: new UiCache({ enabled: true, persist: false })
  });

  try {
    await session.native.ensureStarted();
    const baseWins = await session.native.listWindows().catch(() => null);
    const preExistingHwnds = new Set(
      (baseWins && baseWins.ok && Array.isArray(baseWins.windows))
        ? baseWins.windows.map((w) => Number(w.hwnd))
        : []
    );
    const preExistingProcs = new Set(
      (baseWins && baseWins.ok && Array.isArray(baseWins.windows))
        ? baseWins.windows.map((w) => String(w.processName || '').toLowerCase()).filter(Boolean)
        : []
    );

    if (args.browserLab) {
      const rep = await runBrowserLab(session, args.browserLab, args.outDir);
      const outPath = path.join(args.outDir, 'browser_lab_report.json');
      fs.writeFileSync(outPath, JSON.stringify(rep, null, 2), 'utf8');
      console.log(JSON.stringify({ outPath, ...rep }, null, 2));
      return;
    }

    const results = [];
    for (const appKey of args.apps) {
      const r = await probeSingleApp(session, appKey, args, preExistingHwnds, preExistingProcs);
      results.push(r);
      console.log(`[${r.openedOk ? 'OK' : 'FAIL'}] ${r.appKey} | proc=${r.processName} | UIA=${r.uiaCount} | OCR=${r.ocrLineCount} | RAM=${r.ramBeforeMB}->${r.ramDuringMB}->${r.ramAfterMB}MB | closed=${r.closedOk}`);
    }
    const outPath = path.join(args.outDir, `batch_${Date.now()}.json`);
    fs.writeFileSync(outPath, JSON.stringify({ maxAppsPerSession: 1, results }, null, 2), 'utf8');
    console.log('SAVED_REPORT=' + outPath);
  } finally {
    await session.shutdown().catch(() => {});
  }
}

main().catch((err) => {
  console.error('BATCH_PROBE_ERROR:', err.message);
  process.exit(1);
});
