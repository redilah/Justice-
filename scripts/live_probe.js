/**
 * Justice King — RAM-Safe Cross-App Live Probe (scripts/live_probe.js)
 *
 * Menjalankan uji nyata lintas aplikasi Windows dengan batas ketat:
 *   - MAKSIMAL 1 aplikasi uji aktif per sesi (hemat RAM untuk Intel N100!)
 *   - Mencatat RAM bebas sebelum, saat, dan sesudah aplikasi ditutup.
 *   - Hanya menutup jendela aplikasi yang DILUNCURKAN oleh skrip ini (tidak pernah
 *     menyentuh Antigravity atau aplikasi milik pengguna yang sudah terbuka!).
 *   - Menyimpan screenshot JPEG (password-masked) agar dapat diinspeksi langsung.
 *
 * Contoh pakai:
 *   node scripts/live_probe.js --app notepad --target "File" --mode live --out <dir>
 *   node scripts/live_probe.js --app calculator --vision-target "seven button" --out <dir>
 *   node scripts/live_probe.js --shot-only --out <dir>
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
    target: '',
    command: '',
    visionTarget: '',
    shotOnly: false,
    keepOpen: false,
    skipClose: false,
    mode: 'live',
    noCachePersist: false,
    outDir: path.join(__dirname, '..', 'tmp', 'live_probe')
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--app') out.app = argv[++i] || '';
    else if (a === '--target') out.target = argv[++i] || '';
    else if (a === '--command') out.command = argv[++i] || '';
    else if (a === '--vision-target') out.visionTarget = argv[++i] || '';
    else if (a === '--out') out.outDir = argv[++i] || out.outDir;
    else if (a === '--mode') out.mode = argv[++i] === 'dry-run' ? 'dry-run' : 'live';
    else if (a === '--shot-only') out.shotOnly = true;
    else if (a === '--keep-open') out.keepOpen = true;
    else if (a === '--skip-close') out.skipClose = true;
    else if (a === '--temp-cache') out.noCachePersist = true;
  }
  return out;
}

function getRamMB() {
  return {
    freeMB: Math.round(os.freemem() / (1024 * 1024)),
    totalMB: Math.round(os.totalmem() / (1024 * 1024))
  };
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

function resolveAppSpec(appKey) {
  const key = String(appKey || '').toLowerCase().trim();
  if (!key) return null;
  if (APP_MAP[key]) return APP_MAP[key];
  return null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.outDir, { recursive: true });
  const stamp = Date.now();
  const report = {
    startedAt: new Date().toISOString(),
    maxAppsPerSession: 1,
    ramBefore: getRamMB(),
    ramDuring: null,
    ramAfter: null,
    appKey: args.app || null,
    launchedByProbe: false,
    beforeShot: null,
    afterShot: null,
    foregroundBefore: null,
    foregroundAfter: null,
    uiaCount: 0,
    ocrLineCount: 0,
    actions: []
  };

  const session = new JusticeSession({
    mode: args.mode,
    uiCache: args.noCachePersist ? new UiCache({ enabled: true, persist: false }) : undefined
  });

  let openedAppSpec = null;
  let baselineHwnds = new Set();

  try {
    await session.native.ensureStarted();

    const baseWins = await session.native.listWindows().catch(() => null);
    if (baseWins && baseWins.ok && Array.isArray(baseWins.windows)) {
      for (const w of baseWins.windows) baselineHwnds.add(Number(w.hwnd));
    }

    if (args.shotOnly) {
      const cap = await session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 72 });
      report.beforeShot = saveShot(cap, path.join(args.outDir, `shot_${stamp}.jpg`));
      report.foregroundBefore = await session.native.getForeground().catch(() => null);
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    // MAKSIMAL 1 APLIKASI PER SESI: buka hanya 1 app yang diminta & catat apakah probe yang membukanya
    if (args.app) {
      const spec = resolveAppSpec(args.app);
      if (!spec) {
        throw new Error(`App key tidak ditemukan di APP_MAP: "${args.app}"`);
      }
      openedAppSpec = spec;

      // Cek apakah jendela app sudah ada sebelum probe berjalan
      const preFocus = await session.native.windowControl('focus', {
        processNames: spec.processNames,
        titleKeywords: spec.titleKeywords || []
      }).catch(() => null);

      if (preFocus && preFocus.ok && preFocus.verified) {
        report.launchedByProbe = false;
        report.actions.push({ step: 'focus_existing', ok: true, hwnd: preFocus.hwnd });
      } else {
        const launchRes = await session.native.launchExternal(spec.launchTarget, spec.fallbackUrl || spec.fallbackTarget || null);
        report.launchedByProbe = Boolean(launchRes && launchRes.ok);
        let focused = null;
        for (let i = 0; i < 16; i++) {
          await sleep(450);
          const chk = await session.native.windowControl('focus', {
            processNames: spec.processNames,
            titleKeywords: spec.titleKeywords || []
          }).catch(() => null);
          if (chk && chk.ok && chk.verified && chk.rect && chk.rect.w > 120) {
            const fgChk = await session.native.getForeground().catch(() => null);
            if (fgChk && fgChk.ok && fgChk.hwnd && fgChk.rect && fgChk.rect.w > 120) {
              focused = chk;
              break;
            }
          }
        }
        report.actions.push({ step: 'launch_app', ok: Boolean(focused), app: spec.label, verified: Boolean(focused?.verified) });
        await sleep(800);
      }
    }

    report.ramDuring = getRamMB();
    report.foregroundBefore = await session.native.getForeground().catch(() => null);

    // Ambil snapshot UIA + OCR + Screenshot sebelum aksi
    const [snapRes, ocrRes, capBefore] = await Promise.all([
      session.takeSnapshot({ maxElements: 60 }).catch(() => null),
      session.native.scanOcr().catch(() => null),
      session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 72 }).catch(() => null)
    ]);

    report.uiaCount = snapRes && snapRes.ok ? snapRes.snapshot.elementCount : 0;
    report.uiaSample = snapRes && snapRes.ok
      ? snapRes.snapshot.elements.slice(0, 15).map((e) => ({ role: e.role, name: e.name, layer: e.layer, rect: e.rect }))
      : [];
    report.ocrLineCount = ocrRes && ocrRes.ok && Array.isArray(ocrRes.lines) ? ocrRes.lines.length : 0;
    report.ocrSample = ocrRes && ocrRes.ok && Array.isArray(ocrRes.lines)
      ? ocrRes.lines.slice(0, 15).map((l) => l.text)
      : [];
    report.beforeShot = saveShot(capBefore, path.join(args.outDir, `${args.app || 'screen'}_${stamp}_before.jpg`));

    // Tes Vision locate langsung (tanpa klik) memakai 2-Stage Set-of-Mark Grid bila diminta
    if (args.visionTarget) {
      const uiHints = snapRes && snapRes.ok
        ? snapRes.snapshot.elements.slice(0, 40).map((e) => ({ role: e.role, name: e.name, rect: e.rect }))
        : [];
      const visRes = await session.visionGrounder.locateWithGrid(session.native, args.visionTarget, {
        windowRect: report.foregroundBefore?.rect || null,
        uiHints
      });
      if (visRes && visRes.capture) delete visRes.capture;
      report.actions.push({ step: 'vision_locate', query: args.visionTarget, result: visRes });
    }

    // Jalankan semantic_click lewat pipeline 4-lapis (Cache -> UIA -> OCR -> Vision)
    if (args.target) {
      const actRes = await session.executeAction({
        type: 'semantic_click',
        target: args.target,
        label: `Klik "${args.target}"`
      });
      report.actions.push({ step: 'semantic_click', target: args.target, result: actRes });
    }

    // Jalankan perintah suara/teks alami via JusticeSession
    if (args.command) {
      const cmdRes = await session.handleCommand(args.command, { source: 'probe' });
      report.actions.push({ step: 'command', command: args.command, result: cmdRes });
    }

    await sleep(450);
    const capAfter = await session.native.captureScreen({ maskPasswords: true, maxEdge: 1280, quality: 72 }).catch(() => null);
    report.afterShot = saveShot(capAfter, path.join(args.outDir, `${args.app || 'screen'}_${stamp}_after.jpg`));
    report.foregroundAfter = await session.native.getForeground().catch(() => null);

    if (capBefore?.thumbB64 && capAfter?.thumbB64) {
      report.screenDiff = Number(
        meanAbsDiff(Buffer.from(capBefore.thumbB64, 'base64'), Buffer.from(capAfter.thumbB64, 'base64')).toFixed(2)
      );
    }

    report.cacheStats = session.uiCache.getStats();
    report.visionStats = session.visionGrounder.getStatus();
  } finally {
    // Tutup HANYA aplikasi yang dibuka oleh skrip probe ini agar RAM segera kembali!
    if (openedAppSpec && report.launchedByProbe && !args.keepOpen && !args.skipClose) {
      const closeRes = await session.native.windowControl('close', {
        processNames: openedAppSpec.processNames,
        titleKeywords: openedAppSpec.titleKeywords || []
      }).catch(() => null);
      report.actions.push({ step: 'close_test_app', ok: Boolean(closeRes?.ok), app: openedAppSpec.label });
      await sleep(900);
    }
    report.ramAfter = getRamMB();
    await session.shutdown().catch(() => {});
  }

  const reportPath = path.join(args.outDir, `${args.app || 'screen'}_${stamp}_report.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify({ reportPath, ...report }, null, 2));
}

main().catch((err) => {
  console.error('LIVE_PROBE_ERROR:', err.message);
  process.exit(1);
});
