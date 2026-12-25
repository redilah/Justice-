/**
 * Justice King v2.0 — Multi-Step Command Plan Runner (core/planRunner.js)
 *
 * Menjalankan rangkaian 2..6 langkah secara berurutan dari 1 kalimat perintah:
 *   - Fail-closed: bila 1 langkah gagal / diblokir / Esc 2x / disentuh user, sisa langkah berhenti.
 *   - Jeda konfirmasi SafetyGate: langkah berisiko (kirim/hapus/bayar/report/undo) berhenti
 *     meminta "Ya atau batal?", menyimpan sisa langkah (`remainingSteps`), dan lanjut hanya jika "Ya".
 *   - Tunggu adaptif antar langkah (mis. tunggu jendela WA/YouTube/Notepad benar-benar aktif).
 *   - Anti double-pause YouTube: bila langkah sebelumnya baru membuka video, langkah "play" tidak
 *     menekan tombol `k` yang justru akan mem-pause video.
 *   - Satu Liquid Glass pill progres ringkas (<= 32 karakter).
 */
'use strict';

const { sleep } = require('./utils');
const { detectProfile } = require('./appContext');

const MAX_PLAN_STEPS = 6;

function normalizeConfirmReply(text) {
  let s = String(text || '').trim();
  if (!s) return 'Perlu konfirmasi. Ya atau batal?';
  s = s.replace(/\bya\s*\/\s*batal\b/gi, 'ya atau batal');
  s = s.replace(/\bkatakan\s+ya\s+atau\s+batal[.?!]*$/i, 'Ya atau batal?');
  if (!/\bya\s+atau\s+batal\b/i.test(s)) {
    s = s.replace(/[.?!]*$/, '') + '? Ya atau batal?';
  }
  return s;
}

function formatPlanProgress(stepNum, total, rawLabel = '') {
  const prefix = `${stepNum}/${total} `;
  const maxBody = Math.max(4, 32 - prefix.length);
  const clean = String(rawLabel || 'Menjalankan…').replace(/\s+/g, ' ').trim();
  const body = clean.length <= maxBody ? clean : clean.slice(0, maxBody - 1).trimEnd() + '…';
  return `${prefix}${body}`;
}

function isOpeningVideoAction(action, result = null) {
  if (!action) return false;
  if (result && result.openedVideo === true) return true;
  if (action.type === 'youtube_open_video') return true;
  if (action.type === 'youtube_combo' && (action.latest || action.videoIndex || action.videoTitle || action.pickFirst)) {
    return true;
  }
  return false;
}

function isForegroundMatchingApp(fg, appSpec) {
  if (!fg || !fg.ok || !appSpec) return false;
  const proc = String(fg.processName || '').toLowerCase();
  const title = String(fg.windowTitle || '').toLowerCase();
  const procs = Array.isArray(appSpec.processNames) ? appSpec.processNames : [];
  const keys = Array.isArray(appSpec.titleKeywords) ? appSpec.titleKeywords : [];
  const procHit = procs.some((p) => {
    const pl = String(p || '').toLowerCase();
    return pl && (proc === pl || proc === `${pl}.exe` || proc.includes(pl));
  });
  const titleHit = keys.some((k) => k && title.includes(String(k).toLowerCase()));
  return procHit || (titleHit && keys.length > 0 && procs.length === 0) || (titleHit && appSpec.key === 'youtube');
}

function normalizePlanSteps(rawSteps, opts = {}) {
  const confirmOn = opts.confirmationsEnabled !== false;
  const out = [];

  for (let i = 0; i < rawSteps.length; i++) {
    const raw = rawSteps[i];
    if (!raw || typeof raw !== 'object' || !raw.type) continue;
    const step = { ...raw };

    // Di dalam rencana multi-tahap, pecah "type { send: true }" menjadi 2 langkah terpisah
    // agar langkah kirim selalu melewati jeda konfirmasi "Ya atau batal?" saat confirmations aktif!
    if (step.type === 'type' && step.send && confirmOn) {
      out.push({
        ...step,
        send: false,
        label: step.label ? step.label.replace(/\s*&\s*kirim/i, '').trim() : 'Ketik pesan'
      });
      out.push({
        type: 'press_send',
        label: 'Kirim pesan',
        _requirePlanConfirm: true
      });
      continue;
    }

    // Jika ada langkah `press_send` di dalam rencana multi-tahap & konfirmasi aktif -> wajib tanya dulu!
    if (step.type === 'press_send' && confirmOn) {
      step._requirePlanConfirm = true;
    }

    // Jika ada `open_app(whatsapp)` diikuti `wa_open_chat`, tandai `allowSearchFallback: true`
    if (step.type === 'wa_open_chat' && out.length > 0) {
      const prev = out[out.length - 1];
      if (prev.type === 'open_app' && prev.app?.key === 'whatsapp') {
        step.ensureApp = 'whatsapp';
        step.allowSearchFallback = true;
      }
    }

    out.push(step);
  }

  return out;
}

async function waitForStepReady(session, prevAction, nextAction, prevResult, opts = {}) {
  if (!prevAction || !nextAction) return null;
  if (opts.stepDelayMs === 0) return null;
  if (session.killSwitch && session.killSwitch.stopped) return null;

  // 1) Setelah `open_app`, poll sebentar sampai jendela aplikasi target benar-benar di depan
  if (prevAction.type === 'open_app' && prevAction.app) {
    const maxTries = 8;
    for (let t = 0; t < maxTries; t++) {
      if (session.killSwitch && session.killSwitch.stopped) return null;
      const fgNow = await session._getActiveForeground({ fresh: true });
      if (isForegroundMatchingApp(fgNow, prevAction.app)) {
        return fgNow;
      }
      await sleep(140);
    }
    return session._getActiveForeground({ fresh: true });
  }

  // 2) Tunggu render singkat antar perpindahan konten tertentu
  if (prevAction.type === 'wa_open_chat' && (nextAction.type === 'type' || nextAction.type === 'press_send' || nextAction.type === 'wa_message_action')) {
    await sleep(140);
    return session._getActiveForeground({ fresh: true });
  }
  if (prevAction.type === 'wa_nav' && (nextAction.type === 'wa_status_pause' || nextAction.type === 'wa_status_step' || nextAction.type === 'wa_status_close')) {
    await sleep(240);
    return session._getActiveForeground({ fresh: true });
  }
  if (prevAction.type === 'youtube_search_inline' && nextAction.type === 'youtube_open_video') {
    await sleep(520);
    return session._getActiveForeground({ fresh: true });
  }
  if (prevAction.type === 'youtube_open_channel' && ['youtube_open_video', 'youtube_channel_tab', 'youtube_sort'].includes(nextAction.type)) {
    await sleep(260);
    return session._getActiveForeground({ fresh: true });
  }
  if (prevAction.type === 'canva_search_elements' && nextAction.type === 'canva_pick_element') {
    await sleep(480);
    return session._getActiveForeground({ fresh: true });
  }
  if (prevAction.type === 'file_open_folder' && nextAction.type === 'file_select') {
    await sleep(420);
    return session._getActiveForeground({ fresh: true });
  }
  if (prevAction.type === 'ag_select_model' && (nextAction.type === 'ag_send_prompt' || nextAction.type === 'ag_focus_input' || nextAction.type === 'type')) {
    await sleep(140);
    return session._getActiveForeground({ fresh: true });
  }
  return prevResult?.fg || null;
}

async function executePlan(session, rawSteps, opts = {}) {
  const startedAt = Date.now();
  const confirmOn = session.safety ? session.safety.confirmationsEnabled !== false : true;
  const steps = opts.alreadyNormalized
    ? rawSteps.slice()
    : normalizePlanSteps(rawSteps, { confirmationsEnabled: confirmOn });

  if (!Array.isArray(steps) || steps.length === 0) {
    return { ok: false, isPlan: true, code: 'EMPTY_PLAN', reply: 'Tidak bisa.' };
  }

  const maxAllowed = opts.alreadyNormalized ? MAX_PLAN_STEPS + 2 : MAX_PLAN_STEPS;
  if (steps.length > maxAllowed) {
    return {
      ok: false,
      isPlan: true,
      code: 'PLAN_TOO_LONG',
      totalSteps: steps.length,
      reply: `Maksimal ${MAX_PLAN_STEPS} langkah.`
    };
  }

  const baseIdx = Number(opts.baseIndex) || 0;
  const totalSteps = Number(opts.totalSteps) || steps.length;
  const completedSteps = Array.isArray(opts.completedSteps) ? opts.completedSteps.slice() : [];
  let currentFg = opts.fg || null;
  let prevAction = opts.prevAction || null;
  let prevResult = opts.prevResult || null;

  for (let i = 0; i < steps.length; i++) {
    if (session.killSwitch && session.killSwitch.stopped) {
      return {
        ok: false,
        stopped: true,
        isPlan: true,
        completedSteps,
        failedStep: baseIdx + i + 1,
        totalSteps,
        durationMs: Date.now() - startedAt,
        reply: 'Dihentikan.'
      };
    }

    const step = steps[i];
    const displayIdx = baseIdx + i + 1;
    const progressText = formatPlanProgress(displayIdx, totalSteps, step.label || step.type);

    session.emit('cursor', { type: 'thinking', label: progressText });
    session.logActivity(`[Plan ${displayIdx}/${totalSteps}] ${step.label || step.type}`, 'cmd', { mode: session.mode, isPlan: true });

    // Tunggu adaptif antar langkah agar aplikasi/halaman tujuan benar-benar siap
    if (prevAction) {
      const settledFg = await waitForStepReady(session, prevAction, step, prevResult, opts);
      if (settledFg && settledFg.ok) currentFg = settledFg;
    }

    // Re-check KillSwitch tepat setelah menunggu
    if (session.killSwitch && session.killSwitch.stopped) {
      return {
        ok: false,
        stopped: true,
        isPlan: true,
        completedSteps,
        failedStep: displayIdx,
        totalSteps,
        durationMs: Date.now() - startedAt,
        reply: 'Dihentikan.'
      };
    }

    // Guard anti double-pause YouTube:
    // bila langkah sebelumnya baru saja membuka kartu video (auto-play di YouTube),
    // langkah "play" tidak boleh menekan `k` yang malah mem-pause video!
    if (
      step.type === 'media_toggle' &&
      step.intentHint === 'play' &&
      isOpeningVideoAction(prevAction, prevResult)
    ) {
      if (opts.stepDelayMs !== 0) await sleep(500);
      completedSteps.push({
        step: displayIdx,
        type: step.type,
        label: step.label || 'Play',
        ok: true,
        autoPlayed: true
      });
      prevAction = step;
      prevResult = { ok: true, autoPlayed: true };
      continue;
    }

    // Bila langkah `press_send` ditandai wajib konfirmasi di dalam rencana multi-tahap -> jeda SafetyGate!
    if (step._requirePlanConfirm && !opts.bypassConfirm && confirmOn && session.safety) {
      const remainingSteps = steps.slice(i + 1);
      const cleanStep = { ...step };
      delete cleanStep._requirePlanConfirm;
      const fgNow = currentFg || (await session._getActiveForeground());
      const prof = fgNow ? detectProfile(fgNow) : null;
      const appLabel = prof && prof.id === 'whatsapp' ? 'WhatsApp' : (prof ? prof.label : 'aplikasi ini');
      const reason = `Kirim pesan di ${appLabel}?`;
      const pending = session.safety.createConfirmation(cleanStep, reason, { type: 'press_send', app: appLabel }, remainingSteps);
      session.logActivity(`Menunggu konfirmasi: ${reason}`, 'confirm', { id: pending.id, remainingSteps: remainingSteps.length });
      session.emit('confirmation-needed', pending);
      session.emit('cursor', { type: 'state', state: 'confirm', label: 'Ya atau batal?' });
      session.emitState();
      return {
        ok: false,
        isPlan: true,
        needsConfirmation: true,
        confirmation: pending,
        completedSteps,
        stepIndex: displayIdx,
        totalSteps,
        durationMs: Date.now() - startedAt,
        reply: `Siap kirim pesan di ${appLabel}? Ya atau batal?`
      };
    }

    // Eksekusi 1 langkah menggunakan `session.executeAction` penuh (termasuk SafetyGate, Dry-Run, & UI Cache!)
    const stepAction = { ...step };
    delete stepAction._requirePlanConfirm;
    const res = await session.executeAction(stepAction, {
      source: opts.source || 'user',
      bypassConfirm: Boolean(opts.bypassConfirm && i === 0),
      dryRun: opts.dryRun,
      fg: currentFg
    });

    // Jika langkah ini meminta konfirmasi SafetyGate (mis. delete/report WA, kirim file, comment_submit YT, undo AG)
    if (res && res.needsConfirmation) {
      const remainingSteps = steps.slice(i + 1);
      if (res.confirmation && res.confirmation.id && remainingSteps.length > 0 && typeof session.safety?.attachRemainingSteps === 'function') {
        session.safety.attachRemainingSteps(res.confirmation.id, remainingSteps);
      }
      const cleanReply = normalizeConfirmReply(res.reply);
      session.emit('cursor', { type: 'state', state: 'confirm', label: 'Ya atau batal?' });
      return {
        ...res,
        isPlan: true,
        completedSteps,
        stepIndex: displayIdx,
        totalSteps,
        durationMs: Date.now() - startedAt,
        reply: cleanReply
      };
    }

    // Fail-closed: bila 1 langkah gagal / diblokir / dihentikan -> BERHENTI sekarang juga!
    if (!res || !res.ok || res.blocked || res.stopped) {
      const errReply = res?.reply || 'Tidak bisa.';
      session.emit('cursor', { type: 'state', state: 'error', label: errReply.slice(0, 32) });
      return {
        ...res,
        ok: false,
        isPlan: true,
        completedSteps,
        failedStep: displayIdx,
        totalSteps,
        durationMs: Date.now() - startedAt,
        reply: errReply
      };
    }

    completedSteps.push({
      step: displayIdx,
      type: step.type,
      label: step.label || step.type,
      ok: true,
      dryRun: Boolean(res.dryRun)
    });

    prevAction = stepAction;
    prevResult = res;
    if (step.type === 'open_app' || step.type === 'window_control' || step.type === 'wa_open_chat') {
      currentFg = null; // biarkan langkah berikutnya mengambil foreground terbaru setelah settle
    }
  }

  const finalReply = opts.dryRun || session.mode === 'dry-run' ? 'Simulasi selesai.' : 'Selesai.';
  session.emit('cursor', { type: 'state', state: 'success', label: finalReply });
  return {
    ok: true,
    isPlan: true,
    totalSteps,
    completedSteps,
    dryRun: Boolean(opts.dryRun || session.mode === 'dry-run'),
    durationMs: Date.now() - startedAt,
    reply: finalReply
  };
}

module.exports = {
  MAX_PLAN_STEPS,
  normalizeConfirmReply,
  formatPlanProgress,
  isOpeningVideoAction,
  normalizePlanSteps,
  waitForStepReady,
  executePlan
};
