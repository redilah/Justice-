/**
 * Justice King — Deep Interactive In-App & Sub-Menu Probe (scripts/deep_probe.js)
 *
 * Menjalankan skenario uji multi-langkah mendalam (menu -> sub-menu -> tab -> search -> ketik -> scroll -> ikon Vision)
 * di SATU aplikasi Windows nyata per sesi, menyimpan screenshot di tiap langkah, lalu MENUTUP aplikasi uji
 * sampai bersih agar RAM kembali lega.
 *
 * Pakai:
 *   node scripts/deep_probe.js --app canva --inspect-only --wait-ocr 18000 --out <dir>
 *   node scripts/deep_probe.js --plan <plan.json> --out <dir>
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { JusticeSession } = require('../core/session');
const { APP_MAP } = require('../core/grammar');
const { UiCache } = require('../core/uiCache');
const { meanAbsDiff } = require('../core/changeGate');

function parseArgs(argv) {
  const out = {
    app: '',
    planPath: '',
    inspectOnly: false,
    waitOcrMs: 12000,
    minOcrLines: 6,
    outDir: path.join(__dirname, '..', 'tmp', 'deep_probe'),
    tempCache: false,
    forceCloseProcess: false,
    onExit: 'close'
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--app') out.app = argv[++i] || '';
    else if (a === '--plan') out.planPath = argv[++i] || '';
    else if (a === '--inspect-only') out.inspectOnly = true;
    else if (a === '--wait-ocr') out.waitOcrMs = Number(argv[++i]) || 12000;
    else if (a === '--min-ocr') out.minOcrLines = Number(argv[++i]) || 6;
    else if (a === '--out') out.outDir = argv[++i] || out.outDir;
    else if (a === '--temp-cache') out.tempCache = true;
    else if (a === '--force-close') out.forceCloseProcess = true;
    else if (a === '--on-exit') out.onExit = argv[++i] || 'close';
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

async function captureState(session, fg, outDir, label) {
  const [snap, ocr, cap] = await Promise.all([
    session.takeSnapshot({ maxElements: 90 }).catch(() => null),
    session.native.scanOcr(fg?.rect?.w > 120 ? fg.rect : null).catch(() => null),
    session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 72 }).catch(() => null)
  ]);
  const shot = saveShot(cap, path.join(outDir, `${label}.jpg`));
  return {
    shot,
    thumb: cap?.thumbB64 ? Buffer.from(cap.thumbB64, 'base64') : null,
    uiaCount: snap && snap.ok ? snap.snapshot.elementCount : 0,
    uiaElements: snap && snap.ok ? snap.snapshot.elements.slice(0, 40).map((e) => ({
      role: e.role,
      name: (e.name || '').slice(0, 45),
      layer: e.layer,
      x: e.rect.centerX,
      y: e.rect.centerY
    })) : [],
    ocrCount: ocr && ocr.ok && Array.isArray(ocr.lines) ? ocr.lines.length : 0,
    ocrTexts: ocr && ocr.ok && Array.isArray(ocr.lines) ? ocr.lines.slice(0, 50).map((l) => String(l.text || '').slice(0, 50)) : []
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const plan = args.planPath ? JSON.parse(fs.readFileSync(args.planPath, 'utf8')) : {
    app: args.app,
    waitOcrMs: args.waitOcrMs,
    minOcrLines: args.minOcrLines,
    steps: []
  };

  const appKey = plan.app || args.app;
  const spec = APP_MAP[appKey];
  if (!spec) throw new Error(`APP_MAP key tidak ditemukan: "${appKey}"`);

  const outDir = path.join(args.outDir, appKey);
  fs.mkdirSync(outDir, { recursive: true });

  const report = {
    appKey,
    label: spec.label,
    maxAppsPerSession: 1,
    startedAt: new Date().toISOString(),
    ramBeforeMB: getRamMB(),
    ramLoadedMB: null,
    ramAfterCloseMB: null,
    launchedByProbe: false,
    alreadyOpen: false,
    openedOk: false,
    loadWaitMs: 0,
    window: null,
    initialState: null,
    steps: [],
    closedOk: false,
    visionStats: null,
    cacheStats: null
  };

  const session = new JusticeSession({
    mode: 'live',
    uiCache: args.tempCache ? new UiCache({ enabled: true, persist: false }) : undefined
  });

  let targetHwnd = 0;
  let fg = null;
  let preExistingHwnds = new Set();
  let preExistingProcs = new Set();

  try {
    await session.native.ensureStarted();
    const baseWins = await session.native.listWindows().catch(() => null);
    if (baseWins && baseWins.ok && Array.isArray(baseWins.windows)) {
      for (const w of baseWins.windows) {
        preExistingHwnds.add(Number(w.hwnd));
        if (w.processName) preExistingProcs.add(String(w.processName).toLowerCase());
      }
    }

    // Cek apakah sudah terbuka
    const existing = await session.native.windowControl('focus', {
      processNames: spec.processNames,
      titleKeywords: spec.titleKeywords || []
    }).catch(() => null);

    if (existing && existing.ok && existing.hwnd && preExistingHwnds.has(Number(existing.hwnd))) {
      report.alreadyOpen = true;
      report.openedOk = true;
      targetHwnd = Number(existing.hwnd);
      fg = await session.native.getForeground().catch(() => existing);
    } else {
      const lres = await session.native.launchExternal(spec.launchTarget, spec.fallbackUrl || spec.fallbackTarget || null);
      report.launchedByProbe = Boolean(lres && lres.ok);

      for (let i = 0; i < 30; i++) {
        await sleep(500);
        const chk = await session.native.windowControl('focus', {
          processNames: spec.processNames,
          titleKeywords: spec.titleKeywords || []
        }).catch(() => null);
        if (chk && chk.ok && chk.verified && chk.rect && chk.rect.w > 120 && chk.rect.h > 80) {
          const fgChk = await session.native.getForeground().catch(() => null);
          if (fgChk && fgChk.ok && fgChk.hwnd && fgChk.rect && fgChk.rect.w > 120) {
            fg = fgChk;
            targetHwnd = Number(fgChk.hwnd);
            report.openedOk = true;
            break;
          }
        }
      }
    }

    if (!report.openedOk || !fg) {
      report.error = 'Gagal membuka atau memfokuskan jendela aplikasi.';
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    // Tunggu sampai UI benar-benar selesai loading (terutama Electron seperti Canva/Claude/CapCut!)
    const loadStart = Date.now();
    const maxWait = plan.waitOcrMs || args.waitOcrMs || 12000;
    const minOcr = plan.minOcrLines || args.minOcrLines || 6;
    const minUia = plan.requireOcr ? 999999 : (plan.minUiaElements || 12);
    // Opsional: klik tab awal dulu (mis. "Home tab" di Canva agar tidak mengganggu desain user yang aktif!)
    if (plan.initialClick) {
      await sleep(1500);
      await session.executeAction({ type: 'semantic_click', target: plan.initialClick }, { skipVision: true }).catch(() => null);
    }
    let initState = null;
    while ((Date.now() - loadStart) < maxWait) {
      fg = (await session.native.getForeground().catch(() => fg)) || fg;
      const [ocrTry, snapTry] = await Promise.all([
        session.native.scanOcr(fg?.rect?.w > 120 ? fg.rect : null).catch(() => null),
        session.takeSnapshot({ maxElements: 60 }).catch(() => null)
      ]);
      const oc = ocrTry && ocrTry.ok && Array.isArray(ocrTry.lines) ? ocrTry.lines.length : 0;
      const uc = snapTry && snapTry.ok ? snapTry.snapshot.elementCount : 0;
      if (oc >= minOcr || uc >= minUia) {
        if ((plan.settleMs || 0) > 0) await sleep(plan.settleMs);
        break;
      }
      await sleep(1200);
    }
    report.loadWaitMs = Date.now() - loadStart;
    report.ramLoadedMB = getRamMB();
    fg = (await session.native.getForeground().catch(() => fg)) || fg;
    report.window = { hwnd: fg.hwnd, processName: fg.processName, windowTitle: fg.windowTitle, rect: fg.rect };
    initState = await captureState(session, fg, outDir, '00_loaded');
    report.initialState = {
      shot: initState.shot,
      uiaCount: initState.uiaCount,
      uiaElements: initState.uiaElements,
      ocrCount: initState.ocrCount,
      ocrTexts: initState.ocrTexts
    };

    if (!args.inspectOnly && Array.isArray(plan.steps)) {
      let prevThumb = initState.thumb;
      for (let i = 0; i < plan.steps.length; i++) {
        const st = plan.steps[i];
        const idx = String(i + 1).padStart(2, '0');
        const stepLabel = `${idx}_${String(st.name || st.type).replace(/[^a-z0-9_-]+/gi, '_').slice(0, 28)}`;
        const entry = { step: i + 1, name: st.name || st.type, type: st.type, target: st.target || st.text || st.combo || null };

        // Guard keamanan: pastikan jendela uji masih aktif sebelum tiap langkah (cegah klik ke Antigravity/app user!)
        fg = (await session.native.getForeground().catch(() => null)) || null;
        if (!fg || !fg.ok || Number(fg.hwnd) !== targetHwnd) {
          await session.native.windowControl('focus', { hwnd: targetHwnd }).catch(() => null);
          await sleep(300);
          fg = (await session.native.getForeground().catch(() => null)) || null;
          if (!fg || !fg.ok || Number(fg.hwnd) !== targetHwnd) {
            entry.ok = false;
            entry.code = 'FOCUS_LOST';
            report.steps.push(entry);
            console.log(`[ABORT] #${entry.step} ${entry.name} (fokus berpindah ke "${fg?.windowTitle || ''}")`);
            break;
          }
        }
        if (st.type === 'click') {
          const r = await session.executeAction({
            type: 'semantic_click',
            target: st.target,
            altTargets: st.alts || [],
            preferOcr: st.preferOcr,
            label: `Klik "${st.target}"`
          }, { skipVision: Boolean(st.skipVision), skipCache: Boolean(st.skipCache), bypassConfirm: Boolean(st.bypassConfirm) });
          entry.ok = Boolean(r.ok);
          entry.source = r.source || null;
          entry.mode = r.target?.mode || null;
          entry.cell = r.target?.cell || null;
          entry.labelMatched = r.target?.name || r.target?.label || r.target?.text || null;
          entry.code = r.code || null;
          entry.reply = r.reply || null;
          entry.verified = r.verified ?? null;
          entry.point = r.target?.rect ? [r.target.rect.centerX, r.target.rect.centerY] : null;
        } else if (st.type === 'vision_locate') {
          const uiHints = (await session.takeSnapshot({ maxElements: 60 }).catch(() => null))?.snapshot?.elements?.map((e) => ({
            role: e.role, name: e.name, rect: e.rect
          })) || [];
          const v = await session.visionGrounder.locateWithGrid(session.native, st.target, {
            windowRect: fg?.rect || null,
            uiHints
          });
          if (v && v.capture) delete v.capture;
          entry.ok = Boolean(v.ok && v.found);
          entry.result = v;
        } else if (st.type === 'type') {
          const r = await session.executeAction({ type: 'type', text: st.text, send: Boolean(st.send) });
          entry.ok = Boolean(r.ok);
          entry.code = r.code || null;
        } else if (st.type === 'press') {
          const r = await session.executeAction({ type: 'press_key', combo: st.combo, repeat: st.repeat || 1 });
          entry.ok = Boolean(r.ok);
        } else if (st.type === 'scroll') {
          const r = await session.executeAction({ type: 'scroll', direction: st.direction || 'down', zone: st.zone || 'default', notches: st.notches || 5 });
          entry.ok = Boolean(r.ok);
        } else if (st.type === 'wait') {
          await sleep(st.ms || 800);
          entry.ok = true;
        }

        await sleep(st.waitAfterMs ?? 550);
        if (st.capture !== false) {
          fg = (await session.native.getForeground().catch(() => fg)) || fg;
          const stState = await captureState(session, fg, outDir, stepLabel);
          if (prevThumb && stState.thumb) {
            entry.diffFromPrev = Number(meanAbsDiff(prevThumb, stState.thumb).toFixed(2));
          }
          prevThumb = stState.thumb || prevThumb;
          entry.shot = stState.shot;
          entry.uiaCount = stState.uiaCount;
          entry.ocrCount = stState.ocrCount;
          entry.ocrSample = stState.ocrTexts.slice(0, 20);
          entry.uiaSample = stState.uiaElements.slice(0, 15).map((e) => `${e.role}:"${e.name}"`);
        }

        report.steps.push(entry);
        console.log(`[${entry.ok ? 'OK' : 'FAIL'}] #${entry.step} ${entry.name} (${entry.source || entry.type})${entry.diffFromPrev !== undefined ? ` diff=${entry.diffFromPrev}` : ''}`);
      }
    }
  } finally {
    report.visionStats = session.visionGrounder.getStatus();
    report.cacheStats = session.uiCache.getStats();

    // Atur akhir sesi sesuai --on-exit: keep (biarkan terbuka untuk ronde uji berikutnya),
    // minimize (minimalkan tanpa tutup X!), atau close (tutup bersih app uji yang sudah selesai).
    const procAlreadyExisted = (spec.processNames || []).some((pn) => preExistingProcs.has(String(pn).toLowerCase()));
    const exitMode = plan.onExit || args.onExit || 'close';
    if (exitMode === 'keep') {
      report.closedOk = 'kept_open';
    } else if (exitMode === 'minimize' && targetHwnd) {
      const mRes = await session.native.windowControl('minimize', { hwnd: targetHwnd }).catch(() => null);
      report.closedOk = mRes && mRes.ok ? 'minimized' : false;
      await sleep(500);
    } else if (report.launchedByProbe && !report.alreadyOpen && !procAlreadyExisted && targetHwnd && !preExistingHwnds.has(targetHwnd)) {
      const cRes = await session.native.windowControl('close', { hwnd: targetHwnd }).catch(() => null);
      report.closedOk = Boolean(cRes && cRes.ok);
      await sleep(1600);
    } else if (report.alreadyOpen || procAlreadyExisted) {
      report.closedOk = 'skipped_user_app';
    }
    report.ramAfterCloseMB = getRamMB();
    await session.shutdown().catch(() => {});
  }

  const reportPath = path.join(outDir, 'deep_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log('DEEP_REPORT=' + reportPath);
}

main().catch((err) => {
  console.error('DEEP_PROBE_ERROR:', err.message);
  process.exit(1);
});
