/**
 * Justice King v2.0 — Session Orchestrator (core/session.js)
 *
 * Menyatukan seluruh subsistem lokal dalam satu alur deterministik yang cepat & aman:
 *   Input -> CommandGrammar (0ms) -> SafetyGate (ID+EN) -> KillSwitch Check
 *         -> Dry-Run Preview OR NativeHost Execute (UIA First / SendInput OUR_TAG)
 *         -> Verifikasi OS -> Emit Visual Target Rect Riil ke Living Cursor & Dashboard
 */
'use strict';

const { EventEmitter } = require('events');
const config = require('../config');
const { KillSwitch } = require('./killswitch');
const { SafetyGate } = require('./safety');
const { CommandGrammar } = require('./grammar');
const { ElementStore } = require('./elements');
const { ChangeGate } = require('./changeGate');
const { NativeHost } = require('./nativeHost');
const memory = require('./memory');
const stt = require('./stt');
const thinker = require('./thinker');
const { findBestOcrMatch } = require('./ocrMatcher');
const { detectProfile, resolveScrollTarget, resolveDefaultClick } = require('./appContext');
const { routeWithGroq, isLikelyStorytelling } = require('./groqRouter');

const MAX_ACTIVITIES = 150;
const MAX_ERRORS = 100;
const MAX_VISION_FRAMES = 12;

class JusticeSession extends EventEmitter {
  constructor(deps = {}) {
    super();
    this.mode = deps.mode || config.MODE || 'live';
    this.native = deps.native || new NativeHost();
    this.killSwitch = deps.killSwitch || new KillSwitch(config.KILLSWITCH_WINDOW_MS);
    this.safety = deps.safety || new SafetyGate({ confirmationsEnabled: config.CONFIRMATIONS });
    this.grammar = deps.grammar || new CommandGrammar();
    this.elements = deps.elements || new ElementStore();
    this.changeGate = deps.changeGate || new ChangeGate({
      threshold: config.CHANGE_GATE_THRESHOLD,
      heartbeatMs: config.CHANGE_GATE_HEARTBEAT_MS
    });
    this.memory = deps.memory || memory;
    this.stt = deps.stt || stt;
    this.router = deps.router || routeWithGroq;

    this.activities = [];
    this.errors = [];
    this.visionFrames = [];
    this.visionTimer = null;
    this.visionBusy = false;
    this.isActing = false;
    this.userYieldEnabled = config.USER_INTERRUPT_YIELD;
    this.maskPasswords = config.MASK_PASSWORDS;

    this._bindNativeEvents();
  }

  _bindNativeEvents() {
    this.native.on('killswitch', (evt) => {
      this.triggerStop(evt.reason || 'Esc ditekan 2 kali');
    });

    this.native.on('user-input', (evt) => {
      if (this.userYieldEnabled && this.isActing) {
        this.logActivity(`Input pengguna terdeteksi (${evt.kind}), agen menyerahkan kendali.`, 'hand');
        this.triggerStop('Pengguna mengambil alih kontrol');
      }
    });
  }

  async init(options = {}) {
    if (options.bootNative === false) return;
    try {
      await this.native.ensureStarted();
      const hookRes = await this.native.startHooks();
      this.logActivity(
        `NativeHost siap (${this.native.lastBootMs}ms) · Global Hook: ${hookRes.ok ? 'Aktif' : 'Nonaktif'}`,
        'cpu'
      );
      this.emitState();
    } catch (err) {
      this.logError('NativeHost', `Gagal memulai NativeHost: ${err.message}`);
    }
  }

  logActivity(text, kind = 'info', meta = null) {
    const entry = {
      id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      timeStr: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      text: String(text || ''),
      kind,
      meta
    };
    this.activities.unshift(entry);
    if (this.activities.length > MAX_ACTIVITIES) this.activities.pop();
    this.emit('activity', entry);
    return entry;
  }

  logError(source, message, details = null) {
    const entry = {
      id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      timeStr: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      source: String(source || 'System'),
      message: String(message || 'Kesalahan tidak diketahui'),
      details: details ? String(details) : null
    };
    this.errors.unshift(entry);
    if (this.errors.length > MAX_ERRORS) this.errors.pop();
    this.logActivity(`[${entry.source}] ${entry.message}`, 'error');
    this.emit('error-log', entry);
    return entry;
  }

  setMode(mode) {
    const next = mode === 'dry-run' ? 'dry-run' : 'live';
    this.mode = next;
    this.logActivity(`Mode diubah ke ${next === 'dry-run' ? 'Dry-Run (Simulasi Aman)' : 'Live (Kontrol Aktif)'}`, 'mode');
    this.emitState();
    return this.mode;
  }

  setConfirmations(enabled) {
    this.safety.setConfirmationsEnabled(Boolean(enabled));
    this.logActivity(`Konfirmasi aksi berisiko: ${this.safety.confirmationsEnabled ? 'Aktif' : 'Nonaktif'}`, 'shield');
    this.emitState();
    return this.safety.confirmationsEnabled;
  }

  triggerStop(reason = 'Dihentikan oleh pengguna') {
    this.killSwitch.trigger(reason);
    this.isActing = false;
    this.safety.clearPending();
    this.native.releaseAll().catch(() => {});
    this.logActivity(`STOP darurat: ${reason}`, 'stop');
    this.emit('cursor', { type: 'stopped', reason });
    this.emit('tts-stop', { reason });
    this.emitState();
    // Reset cepat agar pengguna tetap bisa memberi perintah baru setelah stop
    setTimeout(() => {
      this.killSwitch.reset();
      this.emitState();
    }, 350);
    return { ok: true, stopped: true, reason, reply: 'Dihentikan.' };
  }

  emitCursorTarget(rect, label, opts = {}) {
    if (!rect || rect.w <= 0 || rect.h <= 0) return;
    this.emit('cursor', {
      type: 'target',
      rect,
      x: rect.centerX ?? Math.round(rect.x + rect.w / 2),
      y: rect.centerY ?? Math.round(rect.y + rect.h / 2),
      label: String(label || ''),
      dryRun: Boolean(opts.dryRun),
      state: opts.state || (opts.dryRun ? 'dryrun' : 'executing')
    });
  }

  emitState() {
    this.emit('state', this.getStatus());
  }

  getStatus() {
    const latestSnap = this.elements.getLatest();
    return {
      name: config.APP_NAME,
      version: config.VERSION,
      mode: this.mode,
      confirmations: this.safety.confirmationsEnabled,
      maskPasswords: this.maskPasswords,
      userYieldEnabled: this.userYieldEnabled,
      stopped: this.killSwitch.stopped,
      acting: this.isActing,
      native: this.native.getStatus(),
      stt: this.stt.getSttStatus ? this.stt.getSttStatus() : {},
      changeGate: this.changeGate.getStats(),
      visionObserverActive: Boolean(this.visionTimer),
      visionFrameCount: this.visionFrames.length,
      latestSnapshot: latestSnap
        ? {
            snapshotId: latestSnap.snapshotId,
            processName: latestSnap.processName,
            windowTitle: latestSnap.windowTitle,
            elementCount: latestSnap.elementCount,
            timestamp: latestSnap.timestamp
          }
        : null,
      pendingConfirmations: this.safety.listPending()
    };
  }

  /**
   * Ambil frame layar + cek ChangeGate. Hanya menyimpan bila berubah atau heartbeat.
   */
  async captureVisionFrame(force = false) {
    if (this.visionBusy) return null;
    this.visionBusy = true;
    try {
      const cap = await this.native.captureScreen({
        maskPasswords: this.maskPasswords,
        maxEdge: 1280,
        quality: 68
      });
      if (!cap || !cap.ok) return null;

      const thumbBuf = cap.thumbB64 ? Buffer.from(cap.thumbB64, 'base64') : null;
      const gate = force
        ? { keep: true, changed: true, heartbeat: false, score: 255 }
        : this.changeGate.check(thumbBuf, Date.now());

      if (!gate.keep) {
        return { skipped: true, gate };
      }

      const frame = {
        id: `frm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        timeStr: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        width: cap.width,
        height: cap.height,
        screenWidth: cap.screenWidth,
        screenHeight: cap.screenHeight,
        processName: cap.processName || 'Desktop',
        windowTitle: cap.windowTitle || '',
        diffScore: gate.score,
        latencyMs: cap.latencyMs || 0,
        image: `data:image/jpeg;base64,${cap.imageB64}`
      };

      this.visionFrames.unshift(frame);
      if (this.visionFrames.length > MAX_VISION_FRAMES) this.visionFrames.pop();
      this.emit('vision-frame', frame);
      return frame;
    } catch (err) {
      return null;
    } finally {
      this.visionBusy = false;
    }
  }

  startVisionObserver(intervalMs = config.VISION_INTERVAL_MS) {
    if (this.visionTimer) return;
    this.captureVisionFrame(true).catch(() => {});
    this.visionTimer = setInterval(() => {
      this.captureVisionFrame(false).catch(() => {});
    }, Math.max(600, intervalMs));
    this.logActivity(`Vision ChangeGate aktif (interval ${intervalMs}ms, threshold ${this.changeGate.threshold})`, 'eye');
    this.emitState();
  }

  stopVisionObserver() {
    if (this.visionTimer) {
      clearInterval(this.visionTimer);
      this.visionTimer = null;
      this.logActivity('Vision ChangeGate dihentikan.', 'eye');
      this.emitState();
    }
  }

  /**
   * Ambil snapshot pohon aksesibilitas UIA & normalisasi layer/sanitasi.
   */
  async takeSnapshot(opts = {}) {
    const raw = await this.native.snapshotUia(opts);
    if (!raw || !raw.ok) {
      return { ok: false, error: raw?.error || 'Snapshot UIA gagal.' };
    }
    const record = this.elements.ingest(raw);
    this.emit('snapshot', {
      snapshotId: record.snapshotId,
      processName: record.processName,
      windowTitle: record.windowTitle,
      elementCount: record.elementCount,
      timestamp: record.timestamp
    });
    return { ok: true, snapshot: record, latencyMs: raw.latencyMs || 0 };
  }

  /**
   * Eksekusi input teks/suara dari pengguna (Zero Cloud LLM Policy).
   */
  async handleCommand(rawText, options = {}) {
    const startedAt = Date.now();
    const text = String(rawText || '').trim();
    if (!text) {
      return { ok: false, ignored: true, reply: '', error: 'Perintah kosong.' };
    }

    const isVoice = options.source === 'voice';
    // Cek status audio speaker Windows (WASAPI) + profil jendela aktif untuk pemisah suara YouTube!
    let fg = null;
    let speakerActive = false;
    let speakerPeak = 0;
    if (isVoice) {
      const [fgRes, pkRes] = await Promise.all([
        typeof this.native.getForeground === 'function' ? this.native.getForeground().catch(() => null) : null,
        typeof this.native.getSpeakerPeak === 'function' ? this.native.getSpeakerPeak().catch(() => null) : null
      ]);
      if (fgRes && fgRes.ok) fg = fgRes;
      if (pkRes && pkRes.ok) {
        speakerPeak = Number(pkRes.peak) || 0;
        speakerActive = speakerPeak >= (config.SPEAKER_PEAK_THRESHOLD || 0.04);
      }

      // Lapis 1 (0ms): buang suara storytelling / narasi YouTube secara diam-diam!
      if (isLikelyStorytelling(text, speakerActive)) {
        this.logActivity(`[Silent Ignore] Narasi/video: "${text.slice(0, 60)}"`, 'mute');
        return { ok: true, ignored: true, kind: 'ignore', isAction: false, reply: '', speakerActive };
      }
    }

    const parsed = this.grammar.parse(text, {
      hasPendingConfirmation: this.safety.listPending().length > 0
    });

    if (parsed.kind === 'empty') {
      return { ok: false, ignored: true, reply: '', error: 'Perintah kosong.' };
    }

    if (parsed.kind === 'chat') {
      this.logActivity(`"${text}" -> ${parsed.reply}`, 'chat');
      this.emit('cursor', { type: 'say', text: parsed.reply });
      return {
        ok: true,
        kind: 'chat',
        isAction: false,
        reply: parsed.reply,
        durationMs: Date.now() - startedAt
      };
    }

    if (parsed.kind === 'unknown') {
      // Lapis 2: Coba otak pemikir lokal instan dulu (matematika / waktu / jendela / memori)
      const localFast = await thinker.think(text, {
        memory: this.memory,
        getForeground: () => (fg ? Promise.resolve(fg) : this.native.getForeground()),
        allowOllama: false
      });
      if (localFast && localFast.source !== 'local-fallback') {
        this.logActivity(`"${text}" -> ${localFast.answer}`, 'chat', { source: localFast.source });
        this.emit('cursor', { type: 'say', text: localFast.answer });
        return {
          ok: true,
          kind: 'answer',
          source: localFast.source,
          isAction: false,
          reply: localFast.answer,
          durationMs: Date.now() - startedAt
        };
      }

      // Lapis 3: Groq Free-Tier Universal Intent Router ($0, 0 MB RAM laptop N100!)
      if (!fg && typeof this.native.getForeground === 'function') {
        try {
          const fgRes = await this.native.getForeground();
          if (fgRes && fgRes.ok) fg = fgRes;
        } catch (_) {}
      }
      const profile = detectProfile(fg);
      const routed = typeof this.router === 'function'
        ? await this.router(text, {
            profileId: profile.id,
            windowTitle: fg?.windowTitle || '',
            speakerActive,
            speakerPeak,
            lastScrollDir: this.grammar.lastScroll?.direction || null,
            lastScrollZone: this.grammar.lastScroll?.zone || null
          })
        : null;

      if (routed && routed.kind === 'ignore') {
        this.logActivity(`[Silent Ignore · ${routed.source}] "${text.slice(0, 60)}"`, 'mute');
        return { ok: true, ignored: true, kind: 'ignore', isAction: false, reply: '', speakerActive, source: routed.source };
      }
      if (routed && routed.kind === 'chat') {
        this.logActivity(`"${text}" -> ${routed.reply}`, 'chat', { source: routed.source });
        this.emit('cursor', { type: 'say', text: routed.reply });
        return { ok: true, kind: 'answer', source: routed.source, isAction: false, reply: routed.reply, durationMs: Date.now() - startedAt };
      }
      if (routed && routed.kind === 'action') {
        this.logActivity(`Router (${routed.latencyMs || 0}ms): "${text}" -> ${routed.action.type}`, 'cmd', { mode: this.mode, source: routed.source });
        const result = await this.executeAction(routed.action, { source: options.source || 'user', bypassConfirm: false });
        result.durationMs = Date.now() - startedAt;
        result.isAction = true;
        result.router = routed.source;
        return result;
      }

      // Bila speaker sedang aktif & router tidak yakin, anggap suara video (silent ignore!)
      if (speakerActive) {
        return { ok: true, ignored: true, kind: 'ignore', isAction: false, reply: '', speakerActive };
      }

      this.logActivity(`"${text}" -> Tidak bisa.`, 'warn', { source: 'local-fallback' });
      this.emit('cursor', { type: 'state', state: 'error', label: 'Tidak bisa.' });
      return {
        ok: false,
        kind: 'answer',
        source: 'local-fallback',
        isAction: false,
        reply: 'Tidak bisa.',
        durationMs: Date.now() - startedAt
      };
    }

    const action = parsed.action;
    this.logActivity(`Perintah: "${text}" (${action.type})`, 'cmd', { mode: this.mode });
    const result = await this.executeAction(action, { source: options.source || 'user', bypassConfirm: false });
    result.durationMs = Date.now() - startedAt;
    result.isAction = true;
    result.normalized = parsed.normalized;
    return result;
  }

  /**
   * Eksekusi satu aksi terstruktur melewati KillSwitch + SafetyGate + Dry-Run/Live.
   */
  async executeAction(action, opts = {}) {
    const type = action?.type;

    if (type === 'stop') {
      return this.triggerStop('Perintah suara berhenti');
    }

    if (this.killSwitch.stopped) {
      return { ok: false, stopped: true, reply: 'Sedang dihentikan.' };
    }

    // Konfirmasi / tolak aksi tertunda
    if (type === 'confirm_pending') {
      const item = this.safety.consumeConfirmation(action.confirmationId || null);
      if (!item) return { ok: false, reply: 'Tidak ada aksi yang menunggu konfirmasi.' };
      this.emitState();
      return this.executeAction(item.action, { ...opts, bypassConfirm: true });
    }
    if (type === 'deny_pending') {
      const item = this.safety.consumeConfirmation(action.confirmationId || null);
      this.emitState();
      if (!item) return { ok: false, reply: 'Tidak ada aksi yang dibatalkan.' };
      this.logActivity(`Aksi dibatalkan: ${item.reason}`, 'shield');
      return { ok: true, reply: 'Dibatalkan.' };
    }

    // Aksi kontrol internal Justice King (instan)
    if (type === 'dashboard_open') {
      this.emit('dashboard', { open: true });
      return { ok: true, reply: 'Selesai.', action };
    }
    if (type === 'dashboard_close') {
      this.emit('dashboard', { open: false });
      return { ok: true, reply: 'Selesai.', action };
    }
    if (type === 'mode_set') {
      const mode = this.setMode(action.mode);
      return {
        ok: true,
        mode,
        reply: mode === 'dry-run' ? 'Mode simulasi aktif.' : 'Mode aktif menyala.'
      };
    }
    if (type === 'memory_save') {
      const saved = this.memory.saveEntry(action.category, action.text);
      if (!saved.success) return { ok: false, reply: 'Gagal menyimpan memori.', error: saved.error };
      this.logActivity(`Memori tersimpan: ${action.text}`, 'memory');
      this.emit('memory-updated');
      return { ok: true, reply: 'Selesai.', entry: saved.entry };
    }
    if (type === 'memory_search') {
      const items = this.memory.searchEntries(action.query || '');
      const reply = items.length > 0
        ? `Ada ${items.length} catatan memori. Terbaru: ${items[0].text}.`
        : 'Belum ada catatan memori tersimpan.';
      return { ok: true, reply, items };
    }
    if (type === 'snapshot') {
      const snap = await this.takeSnapshot({ app: action.app || '' });
      if (!snap.ok) return { ok: false, reply: 'Gagal memindai layar.', error: snap.error };
      return {
        ok: true,
        reply: `Ditemukan ${snap.snapshot.elementCount} elemen pada ${snap.snapshot.processName}.`,
        snapshot: snap.snapshot
      };
    }

    // Resolusi target 3-lapis:
    //   1) UIA ElementStore (cepat untuk app desktop native & dialog)
    //   2) Universal Local OCR Windows.Media.Ocr (membaca judul video YouTube, tombol web, menu, resolusi!)
    //   3) Fail-closed jujur bila tidak terlihat di layar (tidak pernah klik buta!)
    let resolvedElement = null;
    let resolvedSnapshot = null;
    let ocrTarget = null;
    if (type === 'act_element') {
      const r = action.ref
        ? this.elements.resolveRef(action.ref)
        : this.elements.resolveIndex(action.index);
      if (!r.ok) {
        return { ok: false, code: r.code, reply: 'Elemen sudah berubah atau tidak ditemukan.', error: r.error };
      }
      resolvedElement = r.element;
      resolvedSnapshot = r.snapshot;
    } else if (type === 'semantic_click') {
      const candidates = [action.target, ...(Array.isArray(action.altTargets) ? action.altTargets : [])].filter(Boolean);
      let match = null;

      // Deteksi profil aplikasi aktif agar strategi UIA vs OCR otomatis adaptif!
      let preferOcr = Boolean(action.preferOcr);
      if (action.preferOcr === undefined && typeof this.native.getForeground === 'function') {
        try {
          const fg = await this.native.getForeground();
          if (fg && fg.ok) preferOcr = detectProfile(fg).preferOcr;
        } catch (_) {}
      }

      // Bila aplikasi berbasis web/media (YouTube, WA, Telegram, Discord, Browser), jalankan OCR lokal dulu!
      if (preferOcr && typeof this.native.scanOcr === 'function') {
        this.emit('cursor', { type: 'thinking', label: `Mencari "${action.target.slice(0, 20)}"…` });
        const ocrRes = await this.native.scanOcr();
        if (ocrRes && ocrRes.ok && Array.isArray(ocrRes.lines)) {
          const hit = findBestOcrMatch(ocrRes.lines, action.target, action.altTargets || []);
          if (hit) ocrTarget = hit;
        }
      }

      // Fallback / jalur utama UIA
      if (!ocrTarget) {
        const snapRes = await this.takeSnapshot({ app: action.app || '' });
        if (snapRes.ok) {
          for (const cand of candidates) {
            match = this.elements.findBestMatch(cand, snapRes.snapshot);
            if (match) break;
          }
          if (match) {
            resolvedElement = match.element;
            resolvedSnapshot = match.snapshot;
          }
        }
      }

      // Jika UIA juga belum ketemu & OCR belum sempat dicoba, jalankan OCR lokal sekarang!
      if (!resolvedElement && !ocrTarget && !preferOcr && typeof this.native.scanOcr === 'function') {
        const ocrRes = await this.native.scanOcr();
        if (ocrRes && ocrRes.ok && Array.isArray(ocrRes.lines)) {
          const hit = findBestOcrMatch(ocrRes.lines, action.target, action.altTargets || []);
          if (hit) ocrTarget = hit;
        }
      }

      if (!resolvedElement && !ocrTarget) {
        // FAIL-CLOSED: jangan pernah klik buta di tengah layar!
        this.logActivity(`Target "${action.target}" tidak ditemukan di UIA maupun OCR (fail-closed).`, 'warn');
        this.emit('cursor', { type: 'state', state: 'error', label: 'Tidak ditemukan' });
        return {
          ok: false,
          code: 'TARGET_NOT_FOUND',
          reply: `Tidak menemukan "${action.target}" di layar saat ini.`,
          searched: candidates
        };
      }
    }

    // Evaluasi SafetyGate bilingual (termasuk label hasil OCR!)
    const safetyElement = resolvedElement || (ocrTarget ? { name: ocrTarget.text, role: 'ocr_text' } : null);
    if (!opts.bypassConfirm) {
      const gate = this.safety.evaluate(action, { element: safetyElement });
      if (gate.verdict === 'deny') {
        this.logActivity(`DIBLOKIR oleh SafetyGate: ${gate.reason}`, 'shield');
        this.emit('cursor', { type: 'state', state: 'error', label: 'Diblokir' });
        return { ok: false, blocked: true, verdict: 'deny', reason: gate.reason, reply: `Diblokir: ${gate.reason}` };
      }
      if (gate.verdict === 'confirm') {
        const preview = resolvedElement
          ? { rect: resolvedElement.rect, name: resolvedElement.name, role: resolvedElement.role }
          : ocrTarget
          ? { rect: ocrTarget.rect, name: ocrTarget.text, role: 'ocr_text' }
          : null;
        if (preview) {
          this.emitCursorTarget(preview.rect, `Konfirmasi: ${preview.name}`, { dryRun: true, state: 'confirm' });
        }
        const pending = this.safety.createConfirmation(action, gate.reason, preview);
        this.logActivity(`Menunggu konfirmasi: ${gate.reason}`, 'confirm', { id: pending.id });
        this.emit('confirmation-needed', pending);
        this.emitState();
        return {
          ok: false,
          needsConfirmation: true,
          confirmation: pending,
          reply: `Perlu konfirmasi. ${gate.reason} Katakan ya atau batal.`
        };
      }
    }

    const isDryRun = this.mode === 'dry-run' || Boolean(opts.dryRun);

    // Visual target highlight dari koordinat ASLI (UIA atau OCR!)
    if (resolvedElement) {
      this.emitCursorTarget(resolvedElement.rect, resolvedElement.name || resolvedElement.role, { dryRun: isDryRun });
    } else if (ocrTarget) {
      this.emitCursorTarget(ocrTarget.rect, ocrTarget.text.slice(0, 36), { dryRun: isDryRun });
    }

    if (isDryRun) {
      const targetInfo = resolvedElement
        ? { ref: resolvedElement.ref, name: resolvedElement.name, role: resolvedElement.role, rect: resolvedElement.rect }
        : ocrTarget
        ? { source: 'ocr', name: ocrTarget.text, score: ocrTarget.score, rect: ocrTarget.rect }
        : null;
      this.logActivity(`[DRY-RUN] Simulasi: ${action.label || type}${targetInfo ? ` -> "${targetInfo.name}"` : ''}`, 'dryrun');
      return {
        ok: true,
        dryRun: true,
        reply: 'Simulasi selesai.',
        target: targetInfo
      };
    }

    // Eksekusi LIVE via Persistent NativeHost
    this.isActing = true;
    this.emit('cursor', { type: 'state', state: 'executing' });
    try {
      let execRes;

      if (type === 'open_app') {
        const app = action.app;
        if (!app) return { ok: false, reply: 'Aplikasi tidak dikenal.' };
        // Segera gerakkan Buddy & tampilkan progres sebelum verifikasi OS selesai!
        this.emit('cursor', { type: 'motion', kind: 'launch', label: `Membuka ${app.label}…` });
        // Jika bukan query YouTube baru, coba fokuskan jendela yang sudah terbuka dulu
        if (!action.query && app.processNames) {
          const existing = await this.native.windowControl('focus', {
            processNames: app.processNames,
            titleKeywords: app.titleKeywords || []
          });
          if (existing && existing.ok && existing.verified) {
            if (existing.rect) this.emitCursorTarget(existing.rect, app.label, { state: 'success' });
            return { ok: true, reply: 'Selesai.', reused: true, window: existing };
          }
        }
        execRes = await this.native.launchExternal(app.launchTarget, app.fallbackUrl || app.fallbackTarget || null);
        if (!execRes.ok) return { ok: false, reply: `Gagal membuka ${app.label}.`, error: execRes.error };

        // Verifikasi jendela muncul (maks 2.4 detik dengan interval cepat)
        let verifiedWin = null;
        if (!action.query) {
          for (let i = 0; i < 6; i++) {
            await new Promise((r) => setTimeout(r, 320));
            const chk = await this.native.windowControl('focus', {
              processNames: app.processNames,
              titleKeywords: app.titleKeywords || []
            });
            if (chk && chk.ok) {
              verifiedWin = chk;
              break;
            }
          }
          // Jika target shell:AppsFolder atau URI gagal memunculkan jendela, coba fallbackUrl/fallbackTarget!
          const fb = app.fallbackUrl || app.fallbackTarget || null;
          if (!verifiedWin && fb && fb !== app.launchTarget) {
            await this.native.launchExternal(fb, null);
            for (let i = 0; i < 4; i++) {
              await new Promise((r) => setTimeout(r, 350));
              const chk = await this.native.windowControl('focus', {
                processNames: app.processNames,
                titleKeywords: app.titleKeywords || []
              });
              if (chk && chk.ok) {
                verifiedWin = chk;
                break;
              }
            }
          }
        }
        if (verifiedWin && verifiedWin.rect) {
          this.emitCursorTarget(verifiedWin.rect, app.label, { state: 'success' });
        } else {
          this.emit('cursor', { type: 'state', state: 'success', label: 'Selesai.' });
        }
        return { ok: true, reply: 'Selesai.', launched: app.label, verified: Boolean(verifiedWin) };
      }

      if (type === 'window_control') {
        const app = action.app;
        execRes = await this.native.windowControl(action.op, {
          processNames: app ? app.processNames : [],
          titleKeywords: app ? app.titleKeywords : (action.target && action.target !== 'aktif' ? [action.target] : [])
        });
        if (!execRes || !execRes.ok) {
          this.emit('cursor', { type: 'state', state: 'error' });
          return { ok: false, reply: execRes?.error || 'Jendela tidak ditemukan.' };
        }
        // Arahkan kursor oranye ke pojok kanan atas jendela riil untuk minimize/maximize/close
        if (execRes.rect && execRes.rect.w > 0) {
          const r = execRes.rect;
          const btnX = action.op === 'close' ? r.x + r.w - 24 : action.op === 'maximize' ? r.x + r.w - 70 : r.x + r.w - 116;
          this.emitCursorTarget({ x: btnX - 14, y: r.y + 4, w: 28, h: 28, centerX: btnX, centerY: r.y + 18 }, action.label, { state: 'success' });
        }
        return { ok: true, reply: 'Selesai.', result: execRes };
      }

      if (type === 'scroll') {
        // Sesuaikan posisi & strategi scroll berdasarkan konteks aplikasi aktif + zona ucapan!
        let fg = null;
        if (typeof this.native.getForeground === 'function') {
          try {
            const res = await this.native.getForeground();
            if (res && res.ok) fg = res;
          } catch (_) {}
        }
        const dir = action.direction || 'down';
        const ctx = resolveScrollTarget(fg, action.zone || 'default', dir);
        const delta = action.deltaY !== undefined
          ? action.deltaY
          : (dir === 'down' ? -ctx.deltaPx : ctx.deltaPx);

        this.emit('cursor', { type: 'motion', kind: 'scroll', direction: dir, label: ctx.label });

        if (ctx.useArrow && typeof this.native.pressCombo === 'function') {
          // Di YouTube Shorts, panah bawah/atas + wheel memastikan pindah video Short
          execRes = await this.native.pressCombo(dir === 'down' ? 'down' : 'up');
          await this.native.scroll(delta, ctx.x, ctx.y);
        } else {
          execRes = await this.native.scroll(delta, ctx.x, ctx.y);
        }
        if (!execRes.ok) this.emit('cursor', { type: 'state', state: 'error', label: 'Gagal scroll' });
        return { ok: Boolean(execRes.ok), reply: 'Selesai.', context: ctx, result: execRes };
      }

      if (type === 'click_center') {
        // Klik default yang menyesuaikan konteks aplikasi aktif (YouTube player vs WA vs Explorer vs IDE)
        let fg = null;
        if (typeof this.native.getForeground === 'function') {
          try {
            const res = await this.native.getForeground();
            if (res && res.ok) fg = res;
          } catch (_) {}
        }
        const ctx = resolveDefaultClick(fg);
        this.emitCursorTarget(ctx.rect, ctx.label, { state: 'acting' });
        execRes = await this.native.clickAt(ctx.x, ctx.y, action.button || 'left', action.count || 1);
        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal klik' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal klik.', context: ctx, result: execRes };
      }

      if (type === 'media_toggle') {
        let fg = null;
        if (typeof this.native.getForeground === 'function') {
          try {
            const res = await this.native.getForeground();
            if (res && res.ok) fg = res;
          } catch (_) {}
        }
        const profile = detectProfile(fg);
        // YouTube -> 'k', Spotify/default -> 'space' (atau klik tengah bila YouTube Shorts)
        if (profile.id === 'youtube_shorts') {
          const ctx = resolveDefaultClick(fg);
          this.emitCursorTarget(ctx.rect, 'Play / Pause', { state: 'acting' });
          execRes = await this.native.clickAt(ctx.x, ctx.y, 'left', 1);
        } else {
          const key = profile.id === 'youtube' ? 'k' : 'space';
          this.emit('cursor', { type: 'motion', kind: 'shortcut', label: 'Play / Pause' });
          execRes = await this.native.pressCombo(key);
        }
        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', result: execRes };
      }

      if (type === 'go_back') {
        let fg = null;
        if (typeof this.native.getForeground === 'function') {
          try {
            const res = await this.native.getForeground();
            if (res && res.ok) fg = res;
          } catch (_) {}
        }
        const profile = detectProfile(fg);
        this.emit('cursor', { type: 'motion', kind: 'shortcut', label: 'Kembali' });
        // Di WhatsApp: Escape menutup status/preview; di YouTube/Browser: Alt+Left kembali ke Beranda!
        const combo = profile.id === 'whatsapp' ? 'escape' : 'alt+left';
        execRes = await this.native.pressCombo(combo);
        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', profile: profile.id, result: execRes };
      }

      if (type === 'wa_nav') {
        let fg = null;
        if (typeof this.native.getForeground === 'function') {
          try {
            const res = await this.native.getForeground();
            if (res && res.ok) fg = res;
          } catch (_) {}
        }
        const winRect = (fg && fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };
        const profile = detectProfile(fg);
        const rail = (profile.navRail && profile.navRail[action.section]) || {
          rx: 0.025,
          ry: action.section === 'status' ? 0.17 : action.section === 'channels' ? 0.23 : action.section === 'communities' ? 0.29 : action.section === 'calls' ? 0.35 : action.section === 'settings' ? 0.92 : 0.11,
          label: action.section || 'Status',
          alts: action.section === 'status' ? ['Status', 'Updates', 'Pembaruan'] : [action.section]
        };

        // Lapis 1: UIA Snapshot cepat untuk tab sidebar WA
        let clickedPoint = null;
        if (typeof this.native.snapshotUia === 'function') {
          try {
            const snapRes = await this.takeSnapshot({ maxElements: 50 });
            if (snapRes && snapRes.ok) {
              for (const cand of rail.alts) {
                const m = this.elements.findBestMatch(cand, snapRes.snapshot);
                if (m && m.element && m.element.rect) {
                  clickedPoint = { x: m.element.rect.centerX, y: m.element.rect.centerY, rect: m.element.rect, label: m.element.name || rail.label };
                  break;
                }
              }
            }
          } catch (_) {}
        }

        // Lapis 2: OCR lokal bila UIA tidak menemukan tab
        if (!clickedPoint && typeof this.native.scanOcr === 'function') {
          try {
            const ocr = await this.native.scanOcr();
            if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
              const hit = findBestOcrMatch(ocr.lines, rail.label, rail.alts);
              if (hit && hit.rect) {
                clickedPoint = { x: hit.rect.centerX, y: hit.rect.centerY, rect: hit.rect, label: hit.text };
              }
            }
          } catch (_) {}
        }

        // Lapis 3: Fallback bilah ikon vertikal kiri WhatsApp (relatif terhadap ukuran jendela)
        if (!clickedPoint) {
          const fx = Math.round(winRect.x + Math.max(24, Math.min(38, winRect.w * rail.rx)));
          const fy = Math.round(winRect.y + Math.max(60, winRect.h * rail.ry));
          clickedPoint = { x: fx, y: fy, rect: { x: fx - 18, y: fy - 18, w: 36, h: 36, centerX: fx, centerY: fy }, label: rail.label };
        }

        this.emitCursorTarget(clickedPoint.rect, clickedPoint.label, { state: 'acting' });
        execRes = await this.native.clickAt(clickedPoint.x, clickedPoint.y, 'left', 1);

        // Jika pengguna menyebut nama kontak (mis. "lihat status Budi"), tunggu tab Status terbuka lalu klik namanya!
        if (action.target && execRes && execRes.ok && typeof this.native.scanOcr === 'function') {
          await new Promise((r) => setTimeout(r, 380));
          const ocr2 = await this.native.scanOcr();
          const personHit = ocr2 && ocr2.ok ? findBestOcrMatch(ocr2.lines, action.target) : null;
          if (!personHit) {
            this.emit('cursor', { type: 'state', state: 'error', label: 'Tidak ditemukan' });
            return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Status "${action.target}" tidak terlihat.` };
          }
          this.emitCursorTarget(personHit.rect, personHit.text.slice(0, 26), { state: 'success' });
          await this.native.clickAt(personHit.rect.centerX, personHit.rect.centerY, 'left', 1);
          return { ok: true, reply: 'Selesai.', target: personHit };
        }

        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', point: clickedPoint, result: execRes };
      }

      if (type === 'wa_status_step') {
        const dir = action.direction === 'prev' ? 'prev' : 'next';
        this.emit('cursor', { type: 'motion', kind: 'shortcut', label: dir === 'next' ? 'Status Berikutnya' : 'Status Sebelumnya' });
        execRes = await this.native.pressCombo(dir === 'next' ? 'right' : 'left');
        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', direction: dir, result: execRes };
      }

      if (type === 'wa_open_chat' || type === 'wa_send_message') {
        const contact = String(action.contact || '').trim();
        if (!contact) return { ok: false, reply: 'Nama kontak kosong.' };

        this.emit('cursor', { type: 'motion', kind: 'type', label: `Cari ${contact.slice(0, 18)}…` });
        await this.native.pressCombo('ctrl+f');
        await new Promise((r) => setTimeout(r, 140));
        await this.native.pressCombo('ctrl+a');
        await this.native.typeText(contact, config.TYPE_GAP_MS);
        await new Promise((r) => setTimeout(r, 380));
        await this.native.pressCombo('down');
        await new Promise((r) => setTimeout(r, 80));
        execRes = await this.native.pressCombo('return');

        if (type === 'wa_send_message' && action.text) {
          await new Promise((r) => setTimeout(r, 280));
          // Pastikan kotak input pesan WA terfokus sebelum mengetik & mengirim
          let fg = null;
          if (typeof this.native.getForeground === 'function') {
            try {
              const res = await this.native.getForeground();
              if (res && res.ok) fg = res;
            } catch (_) {}
          }
          const ctx = resolveDefaultClick(fg);
          await this.native.clickAt(ctx.x, ctx.y, 'left', 1);
          await new Promise((r) => setTimeout(r, 100));
          const typeRes = await this.native.typeText(action.text, config.TYPE_GAP_MS);
          if (!typeRes || !typeRes.ok) {
            this.emit('cursor', { type: 'state', state: 'error', label: 'Gagal mengetik' });
            return { ok: false, reply: 'Gagal mengetik pesan.' };
          }
          await new Promise((r) => setTimeout(r, 120));
          execRes = await this.native.pressCombo('return');
        }

        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', contact, sent: type === 'wa_send_message' };
      }

      if (type === 'press_key') {
        this.emit('cursor', { type: 'motion', kind: 'shortcut', label: action.label || action.combo });
        const repeat = Math.max(1, Math.min(8, Number(action.repeat) || 1));
        for (let i = 0; i < repeat; i++) {
          execRes = await this.native.pressCombo(action.combo);
          if (!execRes || !execRes.ok) break;
        }
        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : (execRes?.error || 'Gagal menekan tombol.'), result: execRes };
      }

      if (type === 'youtube_search_inline') {
        this.emit('cursor', { type: 'motion', kind: 'type', label: `Mencari "${action.query}"…` });
        await this.native.pressCombo('/');
        await new Promise((r) => setTimeout(r, 120));
        await this.native.pressCombo('ctrl+a');
        await this.native.typeText(action.query, config.TYPE_GAP_MS);
        execRes = await this.native.pressCombo('return');
        this.emit('cursor', { type: 'state', state: 'success', label: 'Selesai.' });
        return { ok: true, reply: 'Selesai.', query: action.query };
      }

      if (type === 'youtube_menu' || type === 'youtube_nav') {
        let fg = null;
        if (typeof this.native.getForeground === 'function') {
          try {
            const res = await this.native.getForeground();
            if (res && res.ok) fg = res;
          } catch (_) {}
        }
        const winRect = (fg && fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };

        // Helper: cari koordinat tombol garis tiga (≡) di kiri atas header YouTube secara adaptif!
        const computeHamburgerPoint = (ocrLines = []) => {
          const leftOffset = Math.max(26, Math.round(winRect.x + (winRect.x < 0 ? 40 : 32)));
          let headerY = null;
          // Cari patokan tinggi baris header YouTube lewat teks "YouTube" / "Search" / "Cari" / "Create" / "Buat"
          for (const ln of (ocrLines || [])) {
            if (!ln || !ln.rect) continue;
            const relY = ln.rect.centerY - winRect.y;
            if (relY < 20 || relY > 210) continue;
            if (/\b(?:youtube|search|cari|create|buat|telusuri)\b/i.test(ln.text || '')) {
              headerY = ln.rect.centerY;
              break;
            }
          }
          if (headerY === null) {
            // PWA YouTube tanpa address bar -> lebih tinggi (~68px); browser biasa dengan address bar -> ~118px
            const isPwa = /^(?:you|shorts|home|beranda|youtube)$/i.test(String(fg?.windowTitle || '').trim());
            headerY = winRect.y + (isPwa ? 72 : 122);
          }
          return { x: leftOffset, y: Math.round(headerY) };
        };

        // Kasus 1: Hanya buka/tutup garis tiga (menu sidebar YouTube)
        if (type === 'youtube_menu') {
          let ocr = null;
          if (typeof this.native.scanOcr === 'function') {
            try { ocr = await this.native.scanOcr(); } catch (_) {}
          }
          const pt = computeHamburgerPoint(ocr && ocr.ok ? ocr.lines : []);
          const rect = { x: pt.x - 18, y: pt.y - 18, w: 36, h: 36, centerX: pt.x, centerY: pt.y };
          this.emitCursorTarget(rect, 'Menu YouTube', { state: 'acting' });
          execRes = await this.native.clickAt(pt.x, pt.y, 'left', 1);
          this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
          return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', point: pt, result: execRes };
        }

        // Kasus 2: Buka item sidebar (Subscriptions, History, Tonton Nanti, Liked Videos, Beranda, dll.)
        const target = String(action.target || '');
        const altMap = {
          beranda: ['Home'],
          home: ['Beranda'],
          subscription: ['Subscriptions', 'Langganan'],
          subscriptions: ['Subscription', 'Langganan'],
          langganan: ['Subscriptions', 'Subscription'],
          history: ['Riwayat'],
          riwayat: ['History'],
          'riwayat tontonan': ['History', 'Riwayat'],
          'tonton nanti': ['Watch later', 'Watch Later'],
          'watch later': ['Tonton nanti', 'Tonton Nanti'],
          'video yang disukai': ['Liked videos', 'Liked'],
          'liked video': ['Video yang disukai', 'Liked videos'],
          'liked videos': ['Video yang disukai', 'Liked'],
          playlist: ['Playlists', 'Daftar putar'],
          'daftar putar': ['Playlists', 'Playlist'],
          koleksi: ['Library', 'You', 'Anda'],
          library: ['Koleksi', 'You', 'Anda'],
          unduhan: ['Downloads'],
          downloads: ['Unduhan'],
          download: ['Unduhan', 'Downloads']
        };
        const alts = altMap[target.toLowerCase()] || [];

        let ocr = typeof this.native.scanOcr === 'function' ? await this.native.scanOcr() : null;
        let hit = ocr && ocr.ok ? findBestOcrMatch(ocr.lines, target, alts) : null;

        // Jika menu sidebar belum terbuka / item belum kelihatan -> klik garis tiga dulu lalu scan ulang!
        if (!hit && typeof this.native.clickAt === 'function') {
          const pt = computeHamburgerPoint(ocr && ocr.ok ? ocr.lines : []);
          this.emitCursorTarget({ x: pt.x - 18, y: pt.y - 18, w: 36, h: 36, centerX: pt.x, centerY: pt.y }, 'Buka Menu', { state: 'acting' });
          await this.native.clickAt(pt.x, pt.y, 'left', 1);
          await new Promise((r) => setTimeout(r, 340));
          ocr = typeof this.native.scanOcr === 'function' ? await this.native.scanOcr() : null;
          hit = ocr && ocr.ok ? findBestOcrMatch(ocr.lines, target, alts) : null;
        }

        if (!hit) {
          this.emit('cursor', { type: 'state', state: 'error', label: 'Tidak ditemukan' });
          return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Menu "${target}" tidak ditemukan.` };
        }

        this.emitCursorTarget(hit.rect, hit.text.slice(0, 28), { state: 'success' });
        execRes = await this.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', target: hit, result: execRes };
      }

      if (type === 'youtube_quality') {
        // Cari teks resolusi langsung via OCR; jika belum tampak, coba klik Settings dulu
        const q = String(action.quality || '1080p');
        let ocr = await this.native.scanOcr();
        let hit = ocr && ocr.ok ? findBestOcrMatch(ocr.lines, q) : null;
        if (!hit && ocr && ocr.ok) {
          const settingsHit = findBestOcrMatch(ocr.lines, 'Quality', ['Kualitas', 'Settings', 'Pengaturan']);
          if (settingsHit) {
            this.emitCursorTarget(settingsHit.rect, settingsHit.text, { state: 'acting' });
            await this.native.clickAt(settingsHit.rect.centerX, settingsHit.rect.centerY, 'left', 1);
            await new Promise((r) => setTimeout(r, 350));
            ocr = await this.native.scanOcr();
            hit = ocr && ocr.ok ? findBestOcrMatch(ocr.lines, q) : null;
          }
        }
        if (!hit) {
          this.emit('cursor', { type: 'state', state: 'error', label: 'Menu kualitas belum terbuka' });
          return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Buka menu pengaturan video YouTube dulu agar pilihan ${q} terlihat.` };
        }
        this.emitCursorTarget(hit.rect, hit.text, { state: 'success' });
        await this.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
        return { ok: true, reply: 'Selesai.', target: hit };
      }

      if (type === 'type') {
        this.emit('cursor', { type: 'motion', kind: 'type', label: action.send ? 'Mengetik & kirim…' : 'Mengetik…' });
        // Bila WhatsApp aktif, pastikan area kolom pesan WA terfokus sebelum mengetik & mengirim!
        if (typeof this.native.getForeground === 'function') {
          try {
            const fg = await this.native.getForeground();
            if (fg && fg.ok && detectProfile(fg).id === 'whatsapp') {
              const waInput = resolveDefaultClick(fg);
              await this.native.clickAt(waInput.x, waInput.y, 'left', 1);
              await new Promise((r) => setTimeout(r, 80));
            }
          } catch (_) {}
        }
        execRes = await this.native.typeText(action.text, config.TYPE_GAP_MS);
        if (execRes && execRes.ok && action.send) {
          await new Promise((r) => setTimeout(r, 120));
          const enterRes = await this.native.pressCombo('return');
          if (!enterRes || !enterRes.ok) {
            this.emit('cursor', { type: 'state', state: 'error', label: 'Gagal kirim' });
            return { ok: false, reply: 'Gagal mengirim.', result: enterRes };
          }
        }
        this.emit('cursor', { type: 'state', state: execRes.ok ? 'success' : 'error', label: execRes.ok ? 'Selesai.' : 'Gagal mengetik' });
        return { ok: Boolean(execRes.ok), reply: execRes.ok ? 'Selesai.' : (execRes.error || 'Gagal mengetik.'), sent: Boolean(action.send), result: execRes };
      }

      if (type === 'semantic_click' && ocrTarget) {
        execRes = await this.native.clickAt(ocrTarget.rect.centerX, ocrTarget.rect.centerY, 'left', 1);
        this.emit('cursor', { type: 'state', state: execRes.ok ? 'success' : 'error', label: execRes.ok ? 'Selesai.' : 'Gagal klik' });
        return {
          ok: Boolean(execRes.ok),
          source: 'ocr',
          reply: execRes.ok ? 'Selesai.' : 'Gagal mengklik target.',
          target: ocrTarget,
          result: execRes
        };
      }

      if ((type === 'act_element' || type === 'semantic_click') && resolvedElement) {
        const op = action.op || 'invoke';
        execRes = await this.native.actUia(
          resolvedSnapshot.hwnd,
          resolvedElement.runtimeId,
          op,
          action.value || '',
          action.mode || 'headless'
        );
        if (!execRes || !execRes.ok) {
          this.emit('cursor', { type: 'state', state: 'error' });
          return {
            ok: false,
            code: execRes?.code || 'ACT_FAILED',
            reply: execRes?.code === 'STALE_REF' ? 'Elemen layar berubah, silakan ulangi.' : (execRes?.error || 'Gagal menekan elemen.')
          };
        }
        this.emit('cursor', { type: 'state', state: 'success' });
        return { ok: true, reply: 'Selesai.', target: resolvedElement, result: execRes };
      }

      if (type === 'click_at') {
        execRes = await this.native.clickAt(action.x, action.y, action.button || 'left', action.count || 1);
        this.emit('cursor', { type: 'state', state: execRes.ok ? 'success' : 'error' });
        return { ok: Boolean(execRes.ok), reply: execRes.ok ? 'Selesai.' : 'Gagal mengklik.', result: execRes };
      }

      return { ok: false, reply: 'Jenis aksi belum didukung.' };
    } finally {
      this.isActing = false;
    }
  }

  async shutdown() {
    this.stopVisionObserver();
    await this.native.shutdown();
  }
}

module.exports = { JusticeSession };
