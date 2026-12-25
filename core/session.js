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
const { CommandGrammar, resolveAppSpec, resolveWaContact, APP_MAP } = require('./grammar');
const { ElementStore } = require('./elements');
const { ChangeGate } = require('./changeGate');
const { NativeHost } = require('./nativeHost');
const memory = require('./memory');
const stt = require('./stt');
const thinker = require('./thinker');
const { findBestOcrMatch } = require('./ocrMatcher');
const { detectProfile, resolveScrollTarget, resolveDefaultClick } = require('./appContext');
const { findDesktopItem } = require('./desktopLauncher');
const canvaActions = require('./canvaActions');
const antigravityActions = require('./antigravityActions');
const fileShare = require('./fileShare');
const waMessageActions = require('./waMessageActions');
const waActions = require('./waActions');
const youtubeActions = require('./youtubeActions');
const { routeWithGroq, isLikelyStorytelling, extractLoudMediaOverride, getRouterStatus } = require('./groqRouter');
const planRunner = require('./planRunner');
const { meanAbsDiff } = require('./changeGate');
const { UiCache } = require('./uiCache');
const { VisionGrounder } = require('./visionGrounder');
const { DictationController } = require('./dictation');
const { sleep } = require('./utils');

// Tabel dispatch modular untuk seluruh aksi terdelegasi (YouTube, Canva, Antigravity, FileShare, WA)
function emitDelegatedCursor(session, res, errLabel = 'Gagal') {
  const ok = Boolean(res && res.ok);
  const state = ok ? 'success' : (res?.needsConfirmation ? 'confirm' : 'error');
  const label = ok ? 'Selesai.' : (typeof errLabel === 'function' ? errLabel(res) : errLabel);
  session.emit('cursor', { type: 'state', state, label });
  return res;
}

const DELEGATED_ACTION_HANDLERS = {
  // WhatsApp UI & Chat
  wa_nav: (s, a, o) => waActions.executeWaNav(s, a, o),
  wa_status_pause: (s, a, o) => waActions.executeWaStatusControl(s, 'pause', o),
  wa_status_close: (s, a, o) => waActions.executeWaStatusControl(s, 'close', o),
  wa_status_step: (s, a) => waActions.executeWaStatusStep(s, a),
  wa_search: (s, a, o) => waActions.executeWaSearch(s, a, o),
  wa_open_chat: (s, a, o) => waActions.executeWaOpenOrSendChat(s, a, o),
  wa_send_message: (s, a, o) => waActions.executeWaOpenOrSendChat(s, a, o),
  wa_message_action: async (s, a, o) => {
    const res = await waMessageActions.executeWaMessageAction(s, a, o);
    s.emit('cursor', {
      type: 'state',
      state: res.ok ? (res.dictating ? 'listening' : 'success') : (res.needsConfirmation ? 'confirm' : 'error'),
      label: res.reply || (res.ok ? 'Selesai.' : 'Gagal')
    });
    return res;
  },
  // YouTube Full Control
  youtube_search_inline: (s, a) => youtubeActions.executeYoutubeSearchInline(s, a),
  youtube_open_channel: (s, a) => youtubeActions.executeOpenYoutubeChannel(s, a),
  youtube_open_video: (s, a) => youtubeActions.executeOpenYoutubeVideo(s, a),
  youtube_combo: (s, a) => youtubeActions.executeYoutubeCombo(s, a),
  youtube_channel_tab: (s, a) => youtubeActions.executeYoutubeChannelTab(s, a),
  youtube_sort: (s, a) => youtubeActions.executeYoutubeSort(s, a),
  youtube_speed: (s, a) => youtubeActions.executeYoutubeSpeed(s, a),
  youtube_skip_ad: (s) => youtubeActions.executeYoutubeSkipAd(s),
  youtube_topic: (s, a) => youtubeActions.executeYoutubeTopic(s, a),
  youtube_video_action: (s, a) => youtubeActions.executeYoutubeVideoAction(s, a),
  youtube_add_alias: (s, a) => youtubeActions.executeYoutubeAddAlias(s, a),
  youtube_scan_subscriptions: (s) => youtubeActions.executeScanYoutubeSubscriptions(s),
  youtube_menu: (s) => youtubeActions.executeYoutubeMenu(s),
  youtube_nav: (s, a) => youtubeActions.executeYoutubeNav(s, a),
  youtube_quality: (s, a) => youtubeActions.executeYoutubeQuality(s, a),
  // Canva Mastery
  canva_panel: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaPanel(s, a.panel), 'Tidak ditemukan'),
  canva_adjust: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaAdjust(s, a)),
  canva_opacity: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaOpacity(s, a)),
  canva_position: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaPosition(s, a)),
  canva_flip: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaFlip(s, a.direction)),
  canva_zoom: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaZoom(s, a)),
  canva_text_effect: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaTextEffect(s, a.effect)),
  canva_spacing: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaSpacing(s, a)),
  canva_search_elements: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaSearchElements(s, a)),
  canva_pick_element: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaPickElement(s, a)),
  canva_switch_tab: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaSwitchTab(s, a), 'Tidak ditemukan'),
  canva_list_tabs: async (s) => emitDelegatedCursor(s, await canvaActions.executeCanvaListTabs(s)),
  canva_new_tab: async (s) => emitDelegatedCursor(s, await canvaActions.executeCanvaNewTab(s)),
  canva_mode: async (s, a) => emitDelegatedCursor(s, await canvaActions.executeCanvaMode(s, a.mode)),
  // Antigravity Mastery
  ag_nav: async (s, a) => emitDelegatedCursor(s, await antigravityActions.executeAntigravityNav(s, a.target), 'Tidak ditemukan'),
  ag_open_conversation: async (s, a) => emitDelegatedCursor(s, await antigravityActions.executeAntigravityOpenConversation(s, a), 'Tidak ditemukan'),
  ag_open_project: async (s, a) => emitDelegatedCursor(s, await antigravityActions.executeAntigravityOpenProject(s, a), 'Tidak ditemukan'),
  ag_new_conversation_in_project: async (s, a) => emitDelegatedCursor(s, await antigravityActions.executeAntigravityNewInProject(s, a), 'Tidak ditemukan'),
  ag_focus_input: async (s) => emitDelegatedCursor(s, await antigravityActions.executeAntigravityFocusInput(s), 'Tidak ditemukan'),
  ag_composer_action: async (s, a) => emitDelegatedCursor(s, await antigravityActions.executeAntigravityComposerAction(s, a.op), 'Tidak ditemukan'),
  ag_select_model: async (s, a) => emitDelegatedCursor(s, await antigravityActions.executeAntigravitySelectModel(s, a), 'Model tak ada'),
  ag_message_action: async (s, a) => emitDelegatedCursor(s, await antigravityActions.executeAntigravityMessageAction(s, a.op), 'Tidak ditemukan'),
  ag_send_prompt: async (s, a) => emitDelegatedCursor(s, await antigravityActions.executeAntigravitySendPrompt(s, a)),
  // File Explorer & Share
  file_open_folder: async (s, a) => emitDelegatedCursor(s, await fileShare.executeOpenFolder(s, a), 'Tidak ditemukan'),
  file_select: async (s, a) => emitDelegatedCursor(s, await fileShare.executeFileSelect(s, a), 'Tidak ditemukan'),
  file_share: async (s, a) => emitDelegatedCursor(s, await fileShare.executeFileShare(s, a), (r) => (r?.isDir ? 'Folder tak bisa' : 'Gagal')),
  file_send_to_app: async (s, a) => emitDelegatedCursor(s, await fileShare.executeFileSendToApp(s, a, { APP_MAP, resolveWaContact }), (r) => (r?.needsConfirmation ? 'Konfirmasi' : 'Gagal')),
  confirm_send_attachment: async (s, a) => emitDelegatedCursor(s, await fileShare.executeConfirmSendAttachment(s, a), 'Batal kirim')
};

function shouldCacheSemanticTarget(target, profileId = 'default') {
  const t = String(target || '').trim();
  if (!t || t.length < 2 || t.length > 40) return false;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 4) return false;
  if (profileId === 'desktop') return false;
  // Jangan cache item dinamis seperti nomor telepon atau query tanggal
  if (/^\+?\d[\d\s-]{5,}$/.test(t)) return false;
  return true;
}

const MAX_ACTIVITIES = 150;
const MAX_ERRORS = 100;
const MAX_VISION_FRAMES = 12;
const MAX_APP_CONTEXTS = 30;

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
    this.uiCache = deps.uiCache || new UiCache({ enabled: config.UI_CACHE_ENABLED, filePath: config.UI_CACHE_FILE, debounceMs: 400 });
    this.visionGrounder = deps.visionGrounder || new VisionGrounder({ enabled: config.GROQ_VISION_ENABLED });
    this.dictation = deps.dictation || new DictationController({ idleTimeoutMs: config.DICTATION_IDLE_TIMEOUT_MS });
    this.appContextMemory = new Map();

    this.activities = [];
    this.errors = [];
    this.visionFrames = [];
    this.visionTimer = null;
    this.visionBusy = false;
    this.isActing = false;
    this.lastStagedFiles = [];
    this.lastSelectedItem = null;
    this.lastActiveFolder = null;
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
    if (this.dictation && this.dictation.active) {
      this.dictation.stop();
      this.emit('cursor', { type: 'dictation', active: false, label: '' });
    }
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
    return { ok: true, stopped: true, dictating: false, reason, reply: 'Dihentikan.' };
  }

  _emitDictationState(label = null) {
    this.emit('cursor', {
      type: 'dictation',
      active: this.dictation.active,
      label: label !== null ? label : (this.dictation.active ? 'Menulis…' : '')
    });
    this.emitState();
  }

  _stopDictation(reason = '', label = 'Selesai.') {
    if (!this.dictation.active) {
      return { ok: true, wasActive: false, dictating: false, silent: true, reply: 'Tidak sedang menulis.' };
    }
    const stats = this.dictation.stop();
    this.logActivity(`Dikte berhenti${reason ? ` (${reason})` : ''}: ${stats.prevChunks} potongan, ${stats.prevChars} karakter.`, 'chat');
    this._emitDictationState('');
    this.emit('cursor', { type: 'state', state: 'success', label });
    return { ok: true, wasActive: true, dictating: false, dictationStopped: true, silent: true, reply: label, stats };
  }

  async _executeFastKeyRepeat(combo, count = 1, gapMs = 4) {
    const n = Math.max(1, Math.min(1000, Math.round(Number(count) || 1)));
    if (typeof this.native.tapKey === 'function') {
      return this.native.tapKey(combo, n, gapMs);
    }
    let lastRes = { ok: true, combo, count: 0 };
    for (let i = 0; i < n; i++) {
      if (this.killSwitch && this.killSwitch.stopped) {
        return { ok: false, stopped: true, combo, count: i };
      }
      lastRes = await this.native.pressCombo(combo);
      if (!lastRes || !lastRes.ok) return lastRes || { ok: false, combo };
    }
    return { ...lastRes, count: n };
  }

  async _checkDictationFocusFast(fg, opts = {}) {
    const isStart = Boolean(opts.isStart);
    const prof = detectProfile(fg);
    const isWa = prof.id === 'whatsapp';
    const winRect = (fg && fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };

    if (!isStart && this.dictation.hwnd && fg && fg.hwnd && Number(fg.hwnd) !== this.dictation.hwnd) {
      return { ok: false, code: 'WINDOW_CHANGED', reason: 'Jendela aktif berubah.' };
    }

    if (isStart) {
      if (isWa) {
        const waFocus = await this._ensureWaComposerFocused(fg);
        if (!waFocus.ok) {
          return { ok: false, code: 'WRONG_FOCUS', reason: waFocus.reason || 'Fokus masih di kotak search.' };
        }
        return { ok: true, isMediaPreview: waFocus.mode === 'media-preview-caption', profile: prof };
      }
      if (typeof this.native.getFocusedElement === 'function') {
        const focused = await this.native.getFocusedElement().catch(() => null);
        if (focused && focused.ok && focused.isPassword) {
          return { ok: false, code: 'PASSWORD_FIELD', reason: 'Kolom kata sandi terdeteksi.' };
        }
      }
      return { ok: true, isMediaPreview: false, profile: prof };
    }

    // Lanjutan dikte: cek cepat fokus (hindari klik ulang & UIA/OCR berat agar kursor tidak lompat ke tengah paragraf!)
    const focused = typeof this.native.getFocusedElement === 'function'
      ? await this.native.getFocusedElement().catch(() => null)
      : null;
    if (focused && focused.ok && focused.isPassword) {
      return { ok: false, code: 'PASSWORD_FIELD', reason: 'Kolom kata sandi terdeteksi.' };
    }
    if (isWa) {
      if (focused && focused.ok && this._isLikelySearchFocus(focused, winRect)) {
        const refoc = await this._ensureWaComposerFocused(fg);
        if (!refoc.ok) return { ok: false, code: 'WRONG_FOCUS', reason: refoc.reason || 'Fokus masih di kotak search.' };
        return { ok: true, refocused: true, isMediaPreview: refoc.mode === 'media-preview-caption', profile: prof };
      }
      if (focused && focused.ok === false) {
        const refoc = await this._ensureWaComposerFocused(fg);
        if (!refoc.ok) return { ok: false, code: 'WRONG_FOCUS', reason: refoc.reason || 'Fokus masih di kotak search.' };
        return { ok: true, refocused: true, isMediaPreview: refoc.mode === 'media-preview-caption', profile: prof };
      }
    }
    return { ok: true, refocused: false, profile: prof };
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
      state: opts.state || (opts.dryRun ? 'dryrun' : 'executing'),
      keepHome: Boolean(opts.keepHome)
    });
  }

  emitState() {
    this.emit('state', this.getStatus());
  }

  rememberAppState(fg, patch = {}) {
    if (!this.appContextMemory) this.appContextMemory = new Map();
    const prof = fg ? detectProfile(fg) : null;
    const profileId = String(patch.profileId || prof?.id || '').trim();
    if (!profileId || profileId === 'default') return null;

    const prev = this.appContextMemory.get(profileId) || {
      profileId,
      hwnd: 0,
      windowTitle: '',
      rect: null,
      lastTab: null,
      lastChatContact: null,
      lastActionType: null,
      lastSeenAt: 0
    };
    const next = {
      ...prev,
      ...patch,
      profileId,
      hwnd: (fg && Number(fg.hwnd) > 0) ? Number(fg.hwnd) : (patch.hwnd !== undefined ? Number(patch.hwnd) : prev.hwnd),
      windowTitle: (fg && fg.windowTitle) ? String(fg.windowTitle).slice(0, 120) : (patch.windowTitle !== undefined ? String(patch.windowTitle).slice(0, 120) : prev.windowTitle),
      rect: (fg && fg.rect && fg.rect.w > 120) ? { x: fg.rect.x, y: fg.rect.y, w: fg.rect.w, h: fg.rect.h } : prev.rect,
      lastSeenAt: Date.now()
    };
    this.appContextMemory.set(profileId, next);
    while (this.appContextMemory.size > MAX_APP_CONTEXTS) {
      const oldestKey = this.appContextMemory.keys().next().value;
      this.appContextMemory.delete(oldestKey);
    }
    return next;
  }

  getAppState(fgOrProfileId) {
    if (!this.appContextMemory) return null;
    if (!fgOrProfileId) return null;
    const key = typeof fgOrProfileId === 'string'
      ? fgOrProfileId
      : detectProfile(fgOrProfileId).id;
    return this.appContextMemory.get(key) || null;
  }

  _getRememberedAppsSummary() {
    if (!this.appContextMemory) return [];
    // Zero-Leak: hanya ekspos metadata aman (tanpa nama kontak chat pribadi / judul pesan!)
    return Array.from(this.appContextMemory.values())
      .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
      .slice(0, 10)
      .map((s) => ({
        profileId: s.profileId,
        hwnd: s.hwnd,
        lastTab: s.lastTab,
        lastActionType: s.lastActionType,
        lastSeenAt: s.lastSeenAt
      }));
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
      dictation: this.dictation.getStatus(),
      rememberedApps: this._getRememberedAppsSummary(),
      native: this.native.getStatus(),
      stt: this.stt.getSttStatus ? this.stt.getSttStatus() : {},
      groqRouter: typeof getRouterStatus === 'function' ? getRouterStatus() : {},
      visionGrounder: this.visionGrounder && this.visionGrounder.getStatus ? this.visionGrounder.getStatus() : {},
      uiCache: this.uiCache && this.uiCache.getStats ? this.uiCache.getStats() : {},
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

    if (this.dictation.isExpired()) {
      this._stopDictation('tidak aktif terlalu lama', 'Dikte berhenti.');
    }

    const isVoice = options.source === 'voice';
    const isDictating = this.dictation.active;
    // Cek status audio speaker Windows (WASAPI) + profil jendela aktif untuk pemisah suara YouTube!
    let fg = null;
    let speakerActive = false;
    let speakerPeak = 0;
    if (isVoice && !isDictating) {
      const [fgRes, pkRes] = await Promise.all([
        typeof this.native.getForeground === 'function' ? this.native.getForeground().catch(() => null) : null,
        typeof this.native.getSpeakerPeak === 'function' ? this.native.getSpeakerPeak().catch(() => null) : null
      ]);
      if (fgRes && fgRes.ok) fg = fgRes;
      if (pkRes && pkRes.ok) {
        speakerPeak = Number(pkRes.peak) || 0;
        speakerActive = speakerPeak >= (config.SPEAKER_PEAK_THRESHOLD || 0.04);
      }

      // Prioritas 0 (0ms): izinkan perintah stop/pause/jeda memotong video YouTube berisik SEBELUM storytelling filter!
      const mediaOverride = extractLoudMediaOverride(text);
      if (mediaOverride) {
        this.logActivity(`[Media Override · ${mediaOverride.via}] "${text.slice(0, 60)}" -> media_toggle`, 'cmd', { mode: this.mode });
        const result = await this.executeAction({ type: 'media_toggle', label: 'Play / Pause' }, { source: options.source || 'user', bypassConfirm: false, fg });
        result.durationMs = Date.now() - startedAt;
        result.isAction = true;
        result.normalized = text;
        result.override = mediaOverride.via;
        return result;
      }

      // Lapis 1 (0ms): buang suara storytelling / narasi YouTube secara diam-diam!
      if (isLikelyStorytelling(text, speakerActive)) {
        this.logActivity(`[Silent Ignore] Narasi/video: "${text.slice(0, 60)}"`, 'mute');
        return { ok: true, ignored: true, kind: 'ignore', isAction: false, reply: '', speakerActive };
      }
    }

    const effectiveProfileId = options.profileId || (fg ? detectProfile(fg).id : null);
    const hasPendingConfirmation = this.safety.listPending().length > 0;

    // 1) Cek rencana perintah multi-tahap lokal (0ms) SEBELUM regex tunggal yang serakah
    //    (mis. "buka WA, cari Grace, tulis 'Besok latihan ya'" atau "buka YouTube, cari video Kok Bisa yang terbaru, terus play")
    const planParsed = (!isDictating && typeof this.grammar.parsePlan === 'function')
      ? this.grammar.parsePlan(text, {
          hasPendingConfirmation,
          isDictating,
          profileId: effectiveProfileId
        })
      : null;

    if (planParsed && planParsed.kind === 'plan_too_long') {
      const msg = `Maksimal ${planRunner.MAX_PLAN_STEPS} langkah.`;
      this.logActivity(`Rencana ditolak (${planParsed.count} langkah > batas ${planRunner.MAX_PLAN_STEPS}).`, 'warn');
      this.emit('cursor', { type: 'state', state: 'error', label: msg });
      return { ok: false, isPlan: true, code: 'PLAN_TOO_LONG', reply: msg, durationMs: Date.now() - startedAt };
    }

    if (planParsed && planParsed.kind === 'plan') {
      this.logActivity(`Multi-tahap (${planParsed.steps.length} langkah): "${text}"`, 'cmd', { mode: this.mode, isPlan: true });
      const result = await planRunner.executePlan(this, planParsed.steps, {
        source: options.source || 'user',
        fg
      });
      result.durationMs = Date.now() - startedAt;
      result.isAction = true;
      result.normalized = planParsed.normalized;
      return result;
    }

    const parsed = this.grammar.parse(text, {
      hasPendingConfirmation,
      isDictating,
      profileId: effectiveProfileId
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
            lastScrollZone: this.grammar.lastScroll?.zone || null,
            lastYtSearch: this.grammar.getFreshYtSearch()?.query || null
          })
        : null;

      if (routed && routed.kind === 'ignore') {
        this.logActivity(`[Silent Ignore · ${routed.source}] "${text.slice(0, 60)}"`, 'mute');
        return { ok: true, ignored: true, kind: 'ignore', isAction: false, reply: '', speakerActive, source: routed.source };
      }
      if (routed && routed.kind === 'chat') {
        const modelTag = routed.model ? ` · ${routed.model}${routed.fallbackUsed ? ' fallback' : ''}` : '';
        this.logActivity(`"${text}" -> ${routed.reply}`, 'chat', { source: routed.source + modelTag, model: routed.model || null });
        this.emit('cursor', { type: 'say', text: routed.reply });
        return { ok: true, kind: 'answer', source: routed.source, model: routed.model || null, fallbackUsed: Boolean(routed.fallbackUsed), isAction: false, reply: routed.reply, durationMs: Date.now() - startedAt };
      }
      if (routed && routed.kind === 'plan' && Array.isArray(routed.steps)) {
        const modelTag = routed.model ? ` [${routed.model}${routed.fallbackUsed ? ' fallback' : ''}]` : '';
        this.logActivity(`Router${modelTag} multi-tahap (${routed.steps.length} langkah, ${routed.latencyMs || 0}ms): "${text}"`, 'cmd', { mode: this.mode, source: routed.source, model: routed.model || null, isPlan: true });
        const result = await planRunner.executePlan(this, routed.steps, {
          source: options.source || 'user',
          fg
        });
        result.durationMs = Date.now() - startedAt;
        result.isAction = true;
        result.router = routed.source;
        result.model = routed.model || null;
        result.fallbackUsed = Boolean(routed.fallbackUsed);
        return result;
      }
      if (routed && routed.kind === 'action') {
        const modelTag = routed.model ? ` [${routed.model}${routed.fallbackUsed ? ' fallback' : ''}]` : '';
        this.logActivity(`Router${modelTag} (${routed.latencyMs || 0}ms): "${text}" -> ${routed.action.type}`, 'cmd', { mode: this.mode, source: routed.source, model: routed.model || null });
        const result = await this.executeAction(routed.action, { source: options.source || 'user', bypassConfirm: false, fg });
        result.durationMs = Date.now() - startedAt;
        result.isAction = true;
        result.router = routed.source;
        result.model = routed.model || null;
        result.fallbackUsed = Boolean(routed.fallbackUsed);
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
    if (fg) this.rememberAppState(fg, { lastActionType: action?.type || null });
    this.logActivity(`Perintah: "${text}" (${action.type})`, 'cmd', { mode: this.mode });
    const result = await this.executeAction(action, { source: options.source || 'user', bypassConfirm: false, fg });
    result.durationMs = Date.now() - startedAt;
    result.isAction = true;
    result.normalized = parsed.normalized;
    return result;
  }

  _invalidateFgCache() {
    this._cmdFgHint = null;
  }

  async _getActiveForeground(opts = {}) {
    if (opts && !opts.fresh && opts.hint && opts.hint.ok) {
      return opts.hint;
    }
    if (opts && !opts.fresh && this._cmdFgHint && this._cmdFgHint.ok) {
      return this._cmdFgHint;
    }
    if (typeof this.native.getForeground !== 'function') return null;
    try {
      const res = await this.native.getForeground();
      if (res && res.ok) {
        return res;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  // Thumbnail 96x60 super ringan khusus ChangeGate diff lokal (tanpa JPEG encode & tanpa UIA password walk!)
  async _captureVerifyThumb() {
    if (typeof this.native.captureThumb === 'function') {
      return this.native.captureThumb().catch(() => null);
    }
    if (typeof this.native.captureScreen === 'function') {
      return this.native.captureScreen({ maskPasswords: false, maxEdge: 160, quality: 30 }).catch(() => null);
    }
    return null;
  }

  _isInsideBuddyOverlay(x, y, refWidth = 1920, refHeight = 1200) {
    const cx = Number(x);
    const cy = Number(y);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
    const sw = Math.max(800, Number(refWidth) || 1920);
    const sh = Math.max(600, Number(refHeight) || 1200);
    // Zona aman awan + pill kaca Living Buddy di tengah atas layar (tidak boleh diklik OCR/Vision/Cache!)
    const halfBand = Math.max(150, Math.round(sw * 0.11));
    const maxTopY = Math.max(130, Math.round(sh * 0.125));
    return Math.abs(cx - sw / 2) <= halfBand && cy >= 0 && cy <= maxTopY;
  }

  _isLikelySearchFocus(focused, winRect) {
    return waActions.isLikelySearchFocus(focused, winRect);
  }

  _isWaSendToPickerOpen(fg) {
    return waActions.isWaSendToPickerOpen(this, fg);
  }

  _findWaMediaPreviewInfo(fg) {
    return waActions.findWaMediaPreviewInfo(this, fg);
  }

  _ensureWaComposerFocused(fg) {
    return waActions.ensureWaComposerFocused(this, fg);
  }

  _isWaMessagePreviewLine(text) {
    return waActions.isWaMessagePreviewLine(text);
  }

  _filterWaContactNameLines(lines, winRect, opts = {}) {
    return waActions.filterWaContactNameLines(lines, winRect, opts);
  }

  _findWaListItemFast(target, fg, altTargets = [], opts = {}) {
    return waActions.findWaListItemFast(this, target, fg, altTargets, opts);
  }

  _verifyWaChatHeaderMatches(target, fg, altTargets = []) {
    return waActions.verifyWaChatHeaderMatches(this, target, fg, altTargets);
  }

  _findFirstWaSearchChatRow(target, fg) {
    return waActions.findFirstWaSearchChatRow(this, target, fg);
  }

  _findWaViaSearch(target, searchQuery, fg, altTargets = []) {
    return waActions.findWaViaSearch(this, target, searchQuery, fg, altTargets);
  }

  _findWaStatusControlButton(winRect, mode = 'pause') {
    return waActions.findWaStatusControlButton(this, winRect, mode);
  }

  /**
   * Eksekusi satu aksi terstruktur melewati KillSwitch + SafetyGate + Dry-Run/Live.
   */
  async executeAction(action, opts = {}) {
    const type = action?.type;

    if (type === 'stop') {
      return this.triggerStop('Perintah suara berhenti');
    }

    if (type === 'quit_app') {
      this.logActivity('Mematikan Justice King atas perintah pengguna.', 'shield');
      this.emit('cursor', { type: 'state', state: 'idle', label: 'Mematikan…' });
      if (!opts.skipQuitTimer) {
        setTimeout(() => {
          this.emit('quit', { reason: 'Perintah suara matikan Justice King' });
        }, 280);
      } else {
        this.emit('quit', { reason: 'Perintah suara matikan Justice King' });
      }
      return { ok: true, quitting: true, silent: true, reply: 'Mematikan…', action };
    }

    if (type === 'dictation_stop') {
      return this._stopDictation('perintah pengguna', 'Selesai.');
    }

    if (type === 'dictation_noop') {
      if (this.dictation.active) this.dictation.touch();
      return { ok: true, dictating: this.dictation.active, silent: true, reply: this.dictation.active ? 'Menulis…' : 'Selesai.' };
    }

    if (type === 'dictation_emoji_unknown') {
      this.emit('cursor', { type: 'state', state: 'error', label: 'Emoji belum dikenal' });
      return { ok: false, code: 'EMOJI_UNKNOWN', dictating: this.dictation.active, silent: true, reply: `Emoji "${action.target}" belum ada.` };
    }

    if (this.killSwitch.stopped) {
      return { ok: false, stopped: true, reply: 'Sedang dihentikan.' };
    }

    // Konfirmasi / tolak aksi tertunda (termasuk lanjutkan sisa langkah bila berasal dari perintah multi-tahap!)
    if (type === 'confirm_pending') {
      const item = this.safety.consumeConfirmation(action.confirmationId || null);
      if (!item) return { ok: false, reply: 'Tidak ada aksi yang menunggu konfirmasi.' };
      this.emitState();
      const firstRes = await this.executeAction(item.action, { ...opts, bypassConfirm: true });
      if (firstRes && firstRes.ok && Array.isArray(item.remainingSteps) && item.remainingSteps.length > 0) {
        return planRunner.executePlan(this, item.remainingSteps, {
          source: opts.source || 'user',
          dryRun: opts.dryRun,
          prevAction: item.action,
          prevResult: firstRes
        });
      }
      return firstRes;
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

    // Resolusi target 4-lapis universal:
    //   1) Self-Learned UI Cache (0ms, 0 kuota API untuk tombol/ikon yang pernah terverifikasi)
    //   2) UIA ElementStore (cepat untuk app desktop native & dialog)
    //   3) Universal Local OCR Windows.Media.Ocr (membaca teks tombol web, menu, judul)
    //   4) Universal Groq Vision Grounding ($0 Free Tier, untuk ikon tanpa teks di SEMUA aplikasi!)
    //   5) Fail-closed jujur bila tidak terlihat di layar (tidak pernah klik buta!)
    let resolvedElement = null;
    let resolvedSnapshot = null;
    let ocrTarget = null;
    let cachedTarget = null;
    let visionTarget = null;
    let visionCapture = null;
    let activeFgForCache = null;
    let activeProfileForCache = 'default';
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
      let activeFg = null;
      let activeProfileId = 'default';
      let isDesktopActive = false;
      if (typeof this.native.getForeground === 'function' || opts.fg) {
        activeFg = await this._getActiveForeground({ hint: opts.fg });
        if (activeFg) {
          const prof = detectProfile(activeFg);
          activeProfileId = prof.id;
          isDesktopActive = Boolean(prof.isDesktop);
          if (action.preferOcr === undefined) preferOcr = prof.preferOcr;
        }
      }
      activeFgForCache = activeFg;
      activeProfileForCache = activeProfileId;

      // Di Desktop Windows: bila target adalah shortcut/folder Desktop nyata (mis. SMADΔV, Blender 5.2,
      // Puncak App, IBM SPSS Statistics 27, Canva, Word), langsung luncurkan 0ms (tanpa gagal OCR wallpaper / single-click)!
      if (isDesktopActive && !opts.skipDesktopLaunch) {
        let fallbackApp = action.desktopFallback || null;
        if (!fallbackApp) {
          const di = findDesktopItem(action.target);
          if (di) {
            fallbackApp = {
              key: `desktop_${di.norm.replace(/\s+/g, '_')}`,
              label: di.label,
              processNames: di.isFolder ? ['explorer'] : [],
              titleKeywords: [di.label.toLowerCase()],
              launchTarget: di.fullPath
            };
          }
        }
        if (fallbackApp) {
          this.logActivity(`Desktop shortcut: "${action.target}" -> Buka ${fallbackApp.label}`, 'cmd', { mode: this.mode });
          return this.executeAction({ type: 'open_app', app: fallbackApp, label: `Buka ${fallbackApp.label}` }, { ...opts, skipDesktopLaunch: true });
        }
      }

      // Lapis 1 (0ms): Self-Learned UI Cache untuk tombol/ikon yang sudah terverifikasi sebelumnya!
      if (!opts.skipCache && this.uiCache && this.uiCache.enabled && activeFg && shouldCacheSemanticTarget(action.target, activeProfileId)) {
        const hit = this.uiCache.lookup(activeFg, action.target);
        if (hit) {
          cachedTarget = {
            ...hit,
            text: hit.label || action.target,
            score: 99
          };
          this.logActivity(`UI Cache hit (0ms): "${action.target}" -> (${hit.x},${hit.y}) [${hit.entry.hits}x]`, 'cmd');
        }
      }

      // Bila WhatsApp aktif, cek alias kontak pribadi (mis. "ready/readi" -> "@redii_rm (You)")
      // dan scan OCR panel kiri dulu (jauh lebih cepat di N100 & akurat untuk nama kontak/grup!)
      let ocrTargetQuery = action.target;
      let ocrAltTargets = Array.isArray(action.altTargets) ? [...action.altTargets] : [];
      if (activeProfileId === 'whatsapp') {
        const mappedWa = resolveWaContact(action.target);
        if (mappedWa.alts && mappedWa.alts.length > 0) {
          ocrTargetQuery = mappedWa.contact;
          ocrAltTargets = Array.from(new Set([...mappedWa.alts, ...ocrAltTargets]));
        }
      }

      if (!cachedTarget && preferOcr && typeof this.native.scanOcr === 'function') {
        this.emit('cursor', { type: 'thinking', label: `Mencari "${action.target.slice(0, 20)}"…` });
        if (activeProfileId === 'whatsapp' && activeFg?.rect?.w > 120) {
          const leftRegion = {
            x: activeFg.rect.x,
            y: activeFg.rect.y,
            w: Math.round(activeFg.rect.w * 0.42),
            h: activeFg.rect.h
          };
          const fastOcr = await this.native.scanOcr(leftRegion);
          if (fastOcr && fastOcr.ok && Array.isArray(fastOcr.lines)) {
            const hit = findBestOcrMatch(fastOcr.lines, ocrTargetQuery, ocrAltTargets);
            if (hit) ocrTarget = hit;
          }
        }
        if (!ocrTarget) {
          const ocrRegion = (!isDesktopActive && activeFg?.rect?.w > 160 && activeFg?.rect?.h > 120)
            ? activeFg.rect
            : null;
          const ocrRes = await this.native.scanOcr(ocrRegion);
          if (ocrRes && ocrRes.ok && Array.isArray(ocrRes.lines)) {
            const hit = findBestOcrMatch(ocrRes.lines, ocrTargetQuery, ocrAltTargets);
            if (hit) ocrTarget = hit;
          }
        }
      }

      // Fallback / jalur utama UIA
      if (!cachedTarget && !ocrTarget) {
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
      if (!cachedTarget && !resolvedElement && !ocrTarget && !preferOcr && typeof this.native.scanOcr === 'function') {
        const ocrRegion = (!isDesktopActive && activeFg?.rect?.w > 160 && activeFg?.rect?.h > 120)
          ? activeFg.rect
          : null;
        const ocrRes = await this.native.scanOcr(ocrRegion);
        if (ocrRes && ocrRes.ok && Array.isArray(ocrRes.lines)) {
          const hit = findBestOcrMatch(ocrRes.lines, action.target, action.altTargets || []);
          if (hit) ocrTarget = hit;
        }
      }

      // Lapis 4 (Universal Visual Grounding via Groq Vision $0): hanya dipanggil saat Cache + UIA + OCR gagal!
      // Prioritaskan 2-Stage Set-of-Mark Grid (akurasi jauh lebih tinggi daripada koordinat mentah!)
      if (
        !cachedTarget &&
        !resolvedElement &&
        !ocrTarget &&
        !opts.skipVision &&
        this.visionGrounder &&
        this.visionGrounder.isAvailable() &&
        (typeof this.native.captureGrid === 'function' || typeof this.native.captureScreen === 'function')
      ) {
        this.emit('cursor', { type: 'thinking', label: `Vision "${action.target.slice(0, 16)}"…` });
        const latestSnap = this.elements.getLatest();
        const uiHints = (latestSnap && (!activeFg || latestSnap.hwnd === activeFg.hwnd))
          ? latestSnap.elements.slice(0, 40).map((e) => ({
              role: e.role,
              name: e.name || e.automationId || e.help || '',
              rect: e.rect
            }))
          : [];
        let vis = null;
        if (typeof this.native.captureGrid === 'function' && typeof this.visionGrounder.locateWithGrid === 'function') {
          vis = await this.visionGrounder.locateWithGrid(this.native, action.target, {
            windowRect: activeFg?.rect || null,
            uiHints
          });
          if (vis && vis.capture) {
            visionCapture = vis.capture;
            delete vis.capture;
          }
        } else {
          const cap = await this.native.captureScreen({ maskPasswords: true, maxEdge: 1024, quality: 68 }).catch(() => null);
          if (cap && cap.ok && cap.imageB64) {
            visionCapture = cap;
            vis = await this.visionGrounder.locateTarget(cap, action.target, {
              windowRect: activeFg?.rect || null,
              uiHints: uiHints.slice(0, 10).map((h) => ({ ...h, screenWidth: cap.screenWidth || cap.width, screenHeight: cap.screenHeight || cap.height }))
            });
          }
        }
        if (vis && vis.ok && vis.found && vis.rect) {
          const refW = visionCapture?.screenWidth || activeFg?.rect?.w || 1920;
          const refH = visionCapture?.screenHeight || activeFg?.rect?.h || 1200;
          const isBuddySelfClick = activeFg && !/justice\s*king/i.test(String(activeFg.windowTitle || '')) && this._isInsideBuddyOverlay(vis.x, vis.y, refW, refH);
          if (isBuddySelfClick) {
            this.logActivity(`Vision ditolak (area Living Buddy sendiri): (${vis.x},${vis.y}) untuk "${action.target}"`, 'shield');
          } else {
            visionTarget = vis;
            this.logActivity(`Vision (${vis.latencyMs}ms · ${vis.mode || 'bbox'}): "${action.target}" -> "${vis.label}" (${vis.x},${vis.y})`, 'eye');
          }
        } else if (vis && vis.code === 'RATE_LIMITED') {
          this.logActivity('Groq Vision sedang cooldown kuota.', 'warn');
        }
      }

      if (!cachedTarget && !resolvedElement && !ocrTarget && !visionTarget) {
        // Bila target ternyata nama aplikasi/shortcut Desktop yang dikenal (mis. "tekan Canva" / "klik Blender"),
        // buka langsung lewat launcher alih-alih menyerah gagal OCR!
        if (action.desktopFallback && !opts.skipDesktopLaunch) {
          this.logActivity(`Fallback buka aplikasi: "${action.target}" -> ${action.desktopFallback.label}`, 'cmd', { mode: this.mode });
          return this.executeAction({ type: 'open_app', app: action.desktopFallback, label: `Buka ${action.desktopFallback.label}` }, { ...opts, skipDesktopLaunch: true });
        }
        // FAIL-CLOSED: jangan pernah klik buta di tengah layar!
        this.logActivity(`Target "${action.target}" tidak ditemukan di Cache/UIA/OCR/Vision (fail-closed).`, 'warn');
        this.emit('cursor', { type: 'state', state: 'error', label: 'Tidak ditemukan' });
        return {
          ok: false,
          code: 'TARGET_NOT_FOUND',
          reply: `Tidak menemukan "${action.target}" di layar saat ini.`,
          searched: candidates
        };
      }
      // Simpan konteks Desktop/Explorer agar eksekusi ikon menggunakan double-click (kecuali perintah single-select)!
      if (action._selectOnly) {
        action = { ...action, _clickCount: 1, _openListItem: false };
      } else if (isDesktopActive) {
        action = { ...action, _clickCount: 2, _openListItem: true };
      } else if (activeProfileId === 'explorer' && resolvedElement?.role === 'listitem') {
        action = { ...action, _clickCount: 2, _openListItem: true };
      }
    }

    const pixelTarget = cachedTarget || ocrTarget || visionTarget;
    const pixelSource = cachedTarget ? 'cache' : (ocrTarget ? 'ocr' : (visionTarget ? 'vision' : null));

    // Evaluasi SafetyGate bilingual (termasuk label hasil OCR/Vision/Cache & konteks dikte!)
    let safetyCtxProfileId = activeProfileForCache;
    if ((type === 'dictation_delete' || type === 'dictation_newline') && safetyCtxProfileId === 'default' && typeof this.native.getForeground === 'function') {
      const sfg = await this._getActiveForeground();
      if (sfg) safetyCtxProfileId = detectProfile(sfg).id;
    }
    const safetyElement = resolvedElement || (pixelTarget ? { name: pixelTarget.label || pixelTarget.text, role: `${pixelSource}_target` } : null);
    if (!opts.bypassConfirm) {
      const gate = this.safety.evaluate(action, {
        element: safetyElement,
        isDictating: this.dictation.active,
        isExplorer: safetyCtxProfileId === 'explorer',
        isDesktop: safetyCtxProfileId === 'desktop'
      });
      if (gate.verdict === 'deny') {
        this.logActivity(`DIBLOKIR oleh SafetyGate: ${gate.reason}`, 'shield');
        this.emit('cursor', { type: 'state', state: 'error', label: 'Diblokir' });
        return { ok: false, blocked: true, verdict: 'deny', reason: gate.reason, reply: `Diblokir: ${gate.reason}` };
      }
      if (gate.verdict === 'confirm') {
        const preview = resolvedElement
          ? { rect: resolvedElement.rect, name: resolvedElement.name, role: resolvedElement.role }
          : pixelTarget
          ? { rect: pixelTarget.rect, name: pixelTarget.label || pixelTarget.text, role: `${pixelSource}_target` }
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
          reply: `Perlu konfirmasi. ${gate.reason} Ya atau batal?`
        };
      }
    }

    const isDryRun = this.mode === 'dry-run' || Boolean(opts.dryRun);

    // Visual target highlight dari koordinat ASLI (UIA, OCR, Vision, atau Cache!)
    if (resolvedElement) {
      this.emitCursorTarget(resolvedElement.rect, resolvedElement.name || resolvedElement.role, { dryRun: isDryRun });
    } else if (pixelTarget) {
      this.emitCursorTarget(pixelTarget.rect, String(pixelTarget.label || pixelTarget.text || '').slice(0, 36), { dryRun: isDryRun });
    }

    if (isDryRun) {
      const targetInfo = resolvedElement
        ? { source: 'uia', ref: resolvedElement.ref, name: resolvedElement.name, role: resolvedElement.role, rect: resolvedElement.rect }
        : pixelTarget
        ? { source: pixelSource, name: pixelTarget.label || pixelTarget.text, score: pixelTarget.score ?? pixelTarget.confidence, rect: pixelTarget.rect }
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
            if (existing.rect) this.emitCursorTarget(existing.rect, app.label, { state: 'success', keepHome: true });
            return { ok: true, reply: 'Selesai.', reused: true, window: existing };
          }
        }
        execRes = await this.native.launchExternal(app.launchTarget, app.fallbackUrl || app.fallbackTarget || null);
        if (!execRes.ok) return { ok: false, reply: `Gagal membuka ${app.label}.`, error: execRes.error };

        // Verifikasi jendela muncul (adaptive polling cepat)
        let verifiedWin = null;
        if (!action.query) {
          for (let i = 0; i < 10; i++) {
            await new Promise((r) => setTimeout(r, 140));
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
            for (let i = 0; i < 6; i++) {
              await new Promise((r) => setTimeout(r, 180));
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
          this.emitCursorTarget(verifiedWin.rect, app.label, { state: 'success', keepHome: true });
        } else {
          this.emit('cursor', { type: 'state', state: 'success', label: 'Selesai.' });
        }
        return { ok: true, reply: 'Selesai.', launched: app.label, verified: Boolean(verifiedWin) };
      }

      if (type === 'window_control') {
        const app = action.app || (action.target && action.target !== 'aktif' ? resolveAppSpec(action.target) : null);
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
          this.emitCursorTarget({ x: btnX - 14, y: r.y + 4, w: 28, h: 28, centerX: btnX, centerY: r.y + 18 }, action.label, { state: 'success', keepHome: true });
        }
        return { ok: true, reply: 'Selesai.', result: execRes };
      }

      if (type === 'scroll') {
        // Sesuaikan posisi & strategi scroll berdasarkan konteks aplikasi aktif + zona ucapan!
        const fg = await this._getActiveForeground({ hint: opts.fg });
        if (fg) this.rememberAppState(fg, { lastActionType: 'scroll' });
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
        const fg = await this._getActiveForeground({ hint: opts.fg });
        if (fg) this.rememberAppState(fg, { lastActionType: 'click_center' });
        const ctx = resolveDefaultClick(fg);
        this.emitCursorTarget(ctx.rect, ctx.label, { state: 'acting' });
        execRes = await this.native.clickAt(ctx.x, ctx.y, action.button || 'left', action.count || 1);
        this._invalidateFgCache();
        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal klik' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal klik.', context: ctx, result: execRes };
      }

      if (type === 'media_toggle') {
        const fg = await this._getActiveForeground({ hint: opts.fg });
        if (fg) this.rememberAppState(fg, { lastActionType: 'media_toggle' });
        const profile = detectProfile(fg);
        // Di WhatsApp Status Viewer: cari tombol Pause/Play asli di toolbar atas dulu (bukan cuma Space!)
        if (profile.id === 'whatsapp') {
          const winRect = (fg && fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };
          const btn = await this._findWaStatusControlButton(winRect, 'pause');
          if (btn && btn.rect) {
            this.emitCursorTarget(btn.rect, btn.label || 'Jeda Status', { state: 'acting' });
            execRes = await this.native.clickAt(btn.rect.centerX, btn.rect.centerY, 'left', 1);
          } else {
            this.emit('cursor', { type: 'motion', kind: 'shortcut', label: 'Jeda / Putar' });
            execRes = await this.native.pressCombo('space');
          }
          this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
          return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', usedButton: Boolean(btn), result: execRes };
        }
        // YouTube -> 'k', Spotify/default -> 'space' (atau klik tengah bila YouTube Shorts)
        if (profile.id === 'youtube_shorts') {
          const ctx = resolveDefaultClick(fg);
          this.emitCursorTarget(ctx.rect, 'Play / Pause', { state: 'acting', keepHome: true });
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
        const fg = await this._getActiveForeground({ hint: opts.fg });
        if (fg) this.rememberAppState(fg, { lastActionType: 'go_back' });
        const profile = detectProfile(fg);
        this.emit('cursor', { type: 'motion', kind: 'shortcut', label: 'Kembali' });
        // Di WhatsApp: Escape menutup status/preview; di YouTube/Browser: Alt+Left kembali ke Beranda!
        const combo = profile.id === 'whatsapp' ? 'escape' : 'alt+left';
        execRes = await this.native.pressCombo(combo);
        this._invalidateFgCache();
        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', profile: profile.id, result: execRes };
      }

      // Dispatch terpusat untuk aksi modular (WhatsApp, YouTube, Canva, Antigravity, FileShare)
      const delegated = DELEGATED_ACTION_HANDLERS[type];
      if (delegated) {
        return await delegated(this, action, opts);
      }

      // Kirim pesan aman (TIDAK menekan Enter di kotak Search WA!)
      // Di File Explorer, "tekan kirim" otomatis menyalin file terpilih & membuka Share sheet (menolak folder mentah)!
      if (type === 'press_send') {
        const fg = await this._getActiveForeground({ hint: opts.fg });
        const prof = fg ? detectProfile(fg) : null;
        if (prof && prof.id === 'explorer') {
          execRes = await fileShare.executeFileSendToApp(this, { targetApp: 'share' }, { APP_MAP, resolveWaContact });
          this.emit('cursor', { type: 'state', state: execRes.ok ? 'success' : 'error', label: execRes.ok ? 'Selesai.' : (execRes.isDir ? 'Folder tak bisa' : 'Gagal') });
          return execRes;
        }
        if (prof && prof.id === 'whatsapp') {
          const winTitle = String(fg.windowTitle || '').trim();
          if (/^(?:open|save\s+as|buka|simpan\s+sebagai)$/i.test(winTitle)) {
            this.emit('cursor', { type: 'state', state: 'error', label: 'Dialog file terbuka' });
            return { ok: false, code: 'FILE_DIALOG_OPEN', reply: 'Dialog file sedang terbuka, tutup dulu.' };
          }
          const winRect = (fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };
          // Saat modal pratinjau media WA terbuka, langsung klik tombol hijau Send di kanan bawah
          // (JANGAN pernah klik ry=0.91 karena itu tombol [+] Add File yang membuka dialog Open!)
          const preview = await this._findWaMediaPreviewInfo(fg);
          if (preview.isPreviewOpen) {
            const sendPt = preview.sendBtn?.rect
              ? { x: preview.sendBtn.rect.centerX, y: preview.sendBtn.rect.centerY }
              : { x: Math.round(winRect.x + winRect.w * 0.96), y: Math.round(winRect.y + winRect.h * 0.935) };
            this.emitCursorTarget(
              preview.sendBtn?.rect || { x: sendPt.x - 24, y: sendPt.y - 24, w: 48, h: 48, centerX: sendPt.x, centerY: sendPt.y },
              'Kirim Media WA',
              { state: 'acting' }
            );
            execRes = await this.native.clickAt(sendPt.x, sendPt.y, 'left', 1);
            const mediaSentOk = Boolean(execRes && execRes.ok);
            let stoppedAfterMediaSend = false;
            if (mediaSentOk && this.dictation.active) {
              this.dictation.stop();
              this._emitDictationState('');
              stoppedAfterMediaSend = true;
            }
            this.emit('cursor', { type: 'state', state: mediaSentOk ? 'success' : 'error', label: mediaSentOk ? 'Selesai.' : 'Gagal' });
            return {
              ok: mediaSentOk,
              dictating: this.dictation.active,
              dictationStopped: stoppedAfterMediaSend,
              silent: stoppedAfterMediaSend,
              reply: mediaSentOk ? 'Selesai.' : 'Gagal.',
              mode: 'wa-media-send',
              source: preview.sendBtn ? 'uia-send' : 'preview-send-btn',
              result: execRes
            };
          }
          let focused = typeof this.native.getFocusedElement === 'function'
            ? await this.native.getFocusedElement().catch(() => null)
            : null;
          if (this._isLikelySearchFocus(focused, winRect)) {
            const focusChk = await this._ensureWaComposerFocused(fg);
            if (!focusChk.ok) {
              this.emit('cursor', { type: 'state', state: 'error', label: 'Fokus di search' });
              return { ok: false, code: 'WRONG_FOCUS', reply: 'Tidak bisa.' };
            }
          }
        }
        this.emit('cursor', { type: 'motion', kind: 'shortcut', label: 'Kirim Pesan' });
        execRes = await this.native.pressCombo('return');
        const sentOk = Boolean(execRes && execRes.ok);
        let stoppedAfterSend = false;
        if (sentOk && this.dictation.active) {
          this.dictation.stop();
          this._emitDictationState('');
          stoppedAfterSend = true;
        }
        this.emit('cursor', { type: 'state', state: sentOk ? 'success' : 'error', label: sentOk ? 'Selesai.' : 'Gagal' });
        return {
          ok: sentOk,
          dictating: this.dictation.active,
          dictationStopped: stoppedAfterSend,
          silent: stoppedAfterSend,
          reply: sentOk ? 'Selesai.' : 'Gagal.',
          result: execRes
        };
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

      if (type === 'dictation_start' || type === 'dictation_append') {
        const isStarting = type === 'dictation_start' || !this.dictation.active;
        const fg = await this._getActiveForeground({ hint: opts.fg });
        const prof = detectProfile(fg);
        // Jika user di luar mode dikte memanggil "tambahkan emoji/simbol" saja, JANGAN paksa kunci mode dikte baru
        const keepNonDictatingInsert = type === 'dictation_append' && !this.dictation.active && (action.isEmoji || action.isPunctuation || action.isRawSpace);
        const focusChk = await this._checkDictationFocusFast(fg, { isStart: isStarting && !keepNonDictatingInsert });
        if (!focusChk.ok) {
          if (!isStarting && (focusChk.code === 'WINDOW_CHANGED' || focusChk.code === 'PASSWORD_FIELD')) {
            const stopLbl = focusChk.code === 'WINDOW_CHANGED' ? 'Dikte berhenti.' : 'Kolom sandi.';
            this._stopDictation(focusChk.reason, stopLbl);
            return { ok: false, code: focusChk.code, dictating: false, dictationStopped: true, silent: true, reply: stopLbl };
          }
          const errLbl = focusChk.code === 'PASSWORD_FIELD' ? 'Kolom sandi.' : 'Fokus di search';
          this.emit('cursor', { type: 'state', state: 'error', label: errLbl });
          return { ok: false, code: focusChk.code || 'WRONG_FOCUS', dictating: !isStarting && this.dictation.active, silent: true, reply: focusChk.code === 'PASSWORD_FIELD' ? 'Tidak bisa di sandi.' : 'Tidak bisa.' };
        }

        if (isStarting && !keepNonDictatingInsert) {
          this.dictation.start({
            hwnd: fg?.hwnd || 0,
            processName: fg?.processName || '',
            windowTitle: fg?.windowTitle || '',
            profileId: prof.id,
            isWa: prof.id === 'whatsapp',
            isMediaPreview: Boolean(focusChk.isMediaPreview)
          });
          this._emitDictationState('Menulis…');
          this.logActivity(`Mode dikte aktif di ${prof.label}.`, 'mic');
        }

        let typedText = '';
        if (action.text) {
          typedText = keepNonDictatingInsert
            ? String(action.text)
            : this.dictation.planAppend(action.text, {
                isPunctuation: Boolean(action.isPunctuation),
                isRawSpace: Boolean(action.isRawSpace),
                isEmoji: Boolean(action.isEmoji)
              });
          if (typedText.length > (config.MAX_TYPE_CHARS || 1000)) {
            this.emit('cursor', { type: 'state', state: 'error', label: 'Teks terlalu panjang' });
            return { ok: false, dictating: this.dictation.active, silent: true, reply: 'Teks terlalu panjang.' };
          }
          this.emit('cursor', { type: 'motion', kind: 'type', continuous: true, label: action.label || 'Menulis…' });
          const shiftNl = this.dictation.isChatProfile(prof.id);
          const gapMs = config.DICTATION_TYPE_GAP_MS ?? 6;
          execRes = await this.native.typeText(typedText, gapMs, { shiftEnterNewline: shiftNl });
          if (!execRes || !execRes.ok) {
            this.emit('cursor', { type: 'state', state: 'error', label: 'Gagal mengetik' });
            return { ok: false, dictating: this.dictation.active, silent: true, reply: execRes?.error || 'Gagal mengetik.', result: execRes };
          }
          if (!keepNonDictatingInsert) this.dictation.recordAppended(typedText);
        } else {
          this.emit('cursor', { type: 'motion', kind: 'type', continuous: true, label: 'Menulis…' });
        }

        const outReply = (action.isEmoji || action.isPunctuation) && action.label ? action.label : (keepNonDictatingInsert ? 'Selesai.' : 'Menulis…');
        return {
          ok: true,
          dictating: this.dictation.active,
          dictationStarted: isStarting && !keepNonDictatingInsert,
          silent: true,
          typed: typedText,
          reply: outReply,
          dictation: this.dictation.getStatus()
        };
      }

      if (type === 'dictation_delete') {
        const fg = await this._getActiveForeground();
        const prof = detectProfile(fg);
        if (prof.id === 'explorer' || prof.id === 'desktop') {
          this.emit('cursor', { type: 'state', state: 'error', label: 'Bukan kolom teks' });
          return { ok: false, code: 'NOT_EDITABLE_APP', dictating: this.dictation.active, silent: true, reply: 'Tidak bisa di sini.' };
        }
        if (this.dictation.active) {
          const focusChk = await this._checkDictationFocusFast(fg, { isStart: false });
          if (!focusChk.ok) {
            if (focusChk.code === 'WINDOW_CHANGED' || focusChk.code === 'PASSWORD_FIELD') {
              this._stopDictation(focusChk.reason, 'Dikte berhenti.');
              return { ok: false, code: focusChk.code, dictating: false, dictationStopped: true, silent: true, reply: 'Dikte berhenti.' };
            }
            return { ok: false, code: focusChk.code || 'WRONG_FOCUS', dictating: true, silent: true, reply: 'Tidak bisa.' };
          }
        } else if (prof.id === 'whatsapp' && typeof this.native.getFocusedElement === 'function') {
          const winRect = (fg && fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };
          const focused = await this.native.getFocusedElement().catch(() => null);
          if (this._isLikelySearchFocus(focused, winRect)) {
            this.emit('cursor', { type: 'state', state: 'error', label: 'Fokus di search' });
            return { ok: false, code: 'WRONG_FOCUS', dictating: false, silent: true, reply: 'Tidak bisa.' };
          }
        }

        const plan = this.dictation.planDelete(action.unit || 'word', action.count || 1, { symbolKey: action.symbolKey || '' });
        if (plan.notFound) {
          const missMsg = plan.expected ? `Tidak ada ${plan.expected.toLowerCase()} di akhir.` : 'Tidak ditemukan.';
          this.emit('cursor', { type: 'state', state: 'error', label: missMsg.slice(0, 28) });
          return { ok: false, code: 'SYMBOL_NOT_FOUND', dictating: this.dictation.active, silent: true, reply: missMsg, dictation: this.dictation.getStatus() };
        }
        this.emit('cursor', { type: 'motion', kind: 'shortcut', label: action.label || 'Hapus teks' });
        if (plan.clearAll) {
          await this.native.pressCombo('ctrl+a');
          await new Promise((r) => setTimeout(r, 35));
          execRes = await this.native.pressCombo('backspace');
          if (execRes && execRes.ok) {
            this.dictation.chunks = [];
            this.dictation.touch();
          }
        } else if (plan.fallbackCtrlZ) {
          execRes = await this.native.pressCombo('ctrl+z');
          if (execRes && execRes.ok) this.dictation.touch();
        } else {
          let ok = true;
          if (plan.backspaces > 0) {
            const bsRes = await this._executeFastKeyRepeat('backspace', plan.backspaces, 4);
            ok = Boolean(bsRes && bsRes.ok);
            if (ok && plan.trimTracked > 0) {
              this.dictation.trimTailChars(plan.trimTracked);
            }
          }
          if (ok && plan.fallbackCtrlBackspaces > 0) {
            const cbRes = await this._executeFastKeyRepeat('ctrl+backspace', plan.fallbackCtrlBackspaces, 8);
            ok = Boolean(cbRes && cbRes.ok);
          }
          execRes = { ok };
        }

        const delOk = Boolean(execRes && execRes.ok);
        const replyLabel = delOk ? (action.label || 'Dihapus') : 'Gagal hapus';
        return {
          ok: delOk,
          dictating: this.dictation.active,
          silent: true,
          unit: plan.unit,
          clearAll: Boolean(plan.clearAll),
          backspaces: plan.backspaces,
          fallbackCtrlBackspaces: plan.fallbackCtrlBackspaces,
          fallbackCtrlZ: Boolean(plan.fallbackCtrlZ),
          reply: replyLabel,
          dictation: this.dictation.getStatus()
        };
      }

      if (type === 'dictation_newline') {
        const fg = await this._getActiveForeground();
        const prof = detectProfile(fg);
        if (this.dictation.active) {
          const focusChk = await this._checkDictationFocusFast(fg, { isStart: false });
          if (!focusChk.ok) {
            if (focusChk.code === 'WINDOW_CHANGED' || focusChk.code === 'PASSWORD_FIELD') {
              this._stopDictation(focusChk.reason, 'Dikte berhenti.');
              return { ok: false, code: focusChk.code, dictating: false, dictationStopped: true, silent: true, reply: 'Dikte berhenti.' };
            }
            return { ok: false, code: focusChk.code || 'WRONG_FOCUS', dictating: true, silent: true, reply: 'Tidak bisa.' };
          }
        } else if (prof.id === 'whatsapp' && typeof this.native.getFocusedElement === 'function') {
          const winRect = (fg && fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };
          const focused = await this.native.getFocusedElement().catch(() => null);
          if (this._isLikelySearchFocus(focused, winRect)) {
            return { ok: false, code: 'WRONG_FOCUS', dictating: false, silent: true, reply: 'Tidak bisa.' };
          }
        }

        const count = Math.max(1, Math.min(3, Number(action.count) || 1));
        const combo = this.dictation.isChatProfile(prof.id) ? 'shift+return' : 'return';
        this.emit('cursor', { type: 'motion', kind: 'shortcut', label: count > 1 ? 'Paragraf baru' : 'Baris baru' });
        execRes = await this._executeFastKeyRepeat(combo, count, 15);
        const nlOk = Boolean(execRes && execRes.ok);
        if (nlOk && this.dictation.active) {
          this.dictation.recordAppended('\n'.repeat(count));
        }
        return {
          ok: nlOk,
          dictating: this.dictation.active,
          silent: true,
          combo,
          count,
          reply: nlOk ? (count > 1 ? 'Paragraf baru' : 'Baris baru') : 'Gagal.',
          dictation: this.dictation.getStatus()
        };
      }

      if (type === 'type') {
        this.emit('cursor', { type: 'motion', kind: 'type', label: action.send ? 'Mengetik & kirim…' : 'Mengetik…' });
        // Bila WhatsApp aktif, pastikan bilah tulis pesan (composer) terfokus & BUKAN kotak Search!
        const fg = await this._getActiveForeground({ hint: opts.fg });
        const prof = detectProfile(fg);
        const isWa = prof.id === 'whatsapp';
        if (isWa) {
          const focusChk = await this._ensureWaComposerFocused(fg);
          if (!focusChk.ok) {
            this.emit('cursor', { type: 'state', state: 'error', label: 'Fokus di search' });
            return { ok: false, code: 'WRONG_FOCUS', usedSearch: false, reply: 'Tidak bisa.' };
          }
        }
        execRes = await this.native.typeText(action.text, config.TYPE_GAP_MS, { shiftEnterNewline: this.dictation.isChatProfile(prof.id) });
        if (execRes && execRes.ok && action.send) {
          await new Promise((r) => setTimeout(r, 120));
          if (isWa && typeof this.native.getFocusedElement === 'function') {
            const winRect = (fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };
            const postFocus = await this.native.getFocusedElement().catch(() => null);
            if (this._isLikelySearchFocus(postFocus, winRect)) {
              this.emit('cursor', { type: 'state', state: 'error', label: 'Fokus di search' });
              return { ok: false, code: 'WRONG_FOCUS', usedSearch: false, sent: false, reply: 'Tidak bisa.' };
            }
          }
          const enterRes = await this.native.pressCombo('return');
          if (!enterRes || !enterRes.ok) {
            this.emit('cursor', { type: 'state', state: 'error', label: 'Gagal kirim' });
            return { ok: false, reply: 'Gagal mengirim.', result: enterRes };
          }
        }
        this.emit('cursor', { type: 'state', state: execRes.ok ? 'success' : 'error', label: execRes.ok ? 'Selesai.' : 'Gagal mengetik' });
        return { ok: Boolean(execRes.ok), reply: execRes.ok ? 'Selesai.' : (execRes.error || 'Gagal mengetik.'), sent: Boolean(action.send), result: execRes };
      }

      if (type === 'semantic_click' && pixelTarget) {
        const clickCount = Number(action._clickCount) || 1;
        const canVerify = (typeof this.native.captureThumb === 'function' || typeof this.native.captureScreen === 'function') && (pixelSource === 'cache' || pixelSource === 'vision' || (this.uiCache && this.uiCache.enabled));
        let preThumb = visionCapture?.thumbB64 ? Buffer.from(visionCapture.thumbB64, 'base64') : null;
        let preScreenW = visionCapture?.screenWidth || 0;
        let preScreenH = visionCapture?.screenHeight || 0;

        if (!preThumb && canVerify && shouldCacheSemanticTarget(action.target, activeProfileForCache)) {
          const preCap = await this._captureVerifyThumb();
          if (preCap && preCap.ok && preCap.thumbB64) {
            preThumb = Buffer.from(preCap.thumbB64, 'base64');
            preScreenW = preCap.screenWidth || 0;
            preScreenH = preCap.screenHeight || 0;
          }
        }

        execRes = await this.native.clickAt(pixelTarget.rect.centerX, pixelTarget.rect.centerY, 'left', clickCount);
        this._invalidateFgCache();

        let verified = null;
        let diffScore = null;
        if (execRes && execRes.ok && preThumb && canVerify) {
          const thresh = config.VISION_VERIFY_CHANGE_THRESHOLD ?? 0.35;
          let winChanged = false;
          for (let attempt = 0; attempt < 2; attempt++) {
            await new Promise((r) => setTimeout(r, attempt === 0 ? 120 : 160));
            const [postCap, fgAfter] = await Promise.all([
              this._captureVerifyThumb(),
              this._getActiveForeground({ fresh: true })
            ]);
            const postThumb = (postCap && postCap.ok && postCap.thumbB64) ? Buffer.from(postCap.thumbB64, 'base64') : null;
            if (postThumb) {
              diffScore = Number(meanAbsDiff(preThumb, postThumb).toFixed(2));
            }
            winChanged = Boolean(fgAfter && activeFgForCache && (fgAfter.hwnd !== activeFgForCache.hwnd || fgAfter.windowTitle !== activeFgForCache.windowTitle));
            verified = winChanged || (diffScore !== null && diffScore >= thresh);
            if (verified) break;
          }

          if (verified && this.uiCache && this.uiCache.enabled && activeFgForCache && shouldCacheSemanticTarget(action.target, activeProfileForCache)) {
            this.uiCache.recordSuccess(activeFgForCache, action.target, pixelTarget.rect, {
              source: pixelSource,
              label: pixelTarget.label || pixelTarget.text || action.target,
              screenWidth: preScreenW,
              screenHeight: preScreenH
            });
          } else if (!verified && pixelSource === 'cache' && this.uiCache && !opts.skipCache && !winChanged && (diffScore === null || diffScore <= 0.03)) {
            this.uiCache.recordFailure(activeFgForCache, action.target, cachedTarget?.key || null);
            this.logActivity(`UI Cache meleset (diff=${diffScore ?? '?'}), mencari ulang lewat UIA/OCR/Vision…`, 'warn');
            this.isActing = false;
            return this.executeAction(action, { ...opts, skipCache: true });
          } else if (!verified && pixelSource === 'ocr' && !opts.skipVision && this.visionGrounder && this.visionGrounder.isAvailable()) {
            this.logActivity(`Klik OCR "${action.target}" tidak mengubah layar (diff=${diffScore ?? '?'}).`, 'warn');
          }
        }

        this.emit('cursor', { type: 'state', state: execRes.ok ? 'success' : 'error', label: execRes.ok ? 'Selesai.' : 'Gagal klik' });
        return {
          ok: Boolean(execRes.ok),
          source: pixelSource,
          clicks: clickCount,
          verified,
          diffScore,
          reply: execRes.ok ? 'Selesai.' : 'Gagal mengklik target.',
          target: pixelTarget,
          result: execRes
        };
      }

      if ((type === 'act_element' || type === 'semantic_click') && resolvedElement) {
        const op = action._openListItem ? 'double_click' : (action.op || 'invoke');
        const requestedMode = action.mode || 'headless';
        const allowHeadedFallback = type === 'semantic_click' && !action.mode && !action._openListItem && (typeof this.native.captureThumb === 'function' || typeof this.native.captureScreen === 'function') && typeof this.native.clickAt === 'function' && resolvedElement.rect && resolvedElement.rect.w > 0 && resolvedElement.rect.h > 0;
        let preThumb = null;
        if (allowHeadedFallback) {
          const preCap = await this._captureVerifyThumb();
          if (preCap && preCap.ok && preCap.thumbB64) preThumb = Buffer.from(preCap.thumbB64, 'base64');
        }

        execRes = await this.native.actUia(
          resolvedSnapshot.hwnd,
          resolvedElement.runtimeId,
          op,
          action.value || '',
          requestedMode
        );
        this._invalidateFgCache();
        if (!execRes || !execRes.ok) {
          this.emit('cursor', { type: 'state', state: 'error' });
          return {
            ok: false,
            code: execRes?.code || 'ACT_FAILED',
            reply: execRes?.code === 'STALE_REF' ? 'Elemen layar berubah, silakan ulangi.' : (execRes?.error || 'Gagal menekan elemen.')
          };
        }

        let usedFallbackClick = false;
        let verified = null;
        let diffScore = null;
        // Deteksi silent no-op UIA di app Electron/Chromium/React (mis. Canva Elements/Text/Uploads/Tools/Share):
        // bila InvokePattern/SelectionItemPattern mengembalikan ok=true namun layar diam (diff <= 0.08),
        // otomatis fallback 1x ke klik pointer nyata pada rect UIA yang sama!
        if (allowHeadedFallback && preThumb && execRes.mode === 'headless' && ['InvokePattern', 'SelectionItemPattern', 'TogglePattern'].includes(execRes.pattern)) {
          await new Promise((r) => setTimeout(r, 130));
          const [postCap, fgAfter] = await Promise.all([
            this._captureVerifyThumb(),
            this._getActiveForeground({ fresh: true })
          ]);
          const postThumb = (postCap && postCap.ok && postCap.thumbB64) ? Buffer.from(postCap.thumbB64, 'base64') : null;
          if (postThumb) diffScore = Number(meanAbsDiff(preThumb, postThumb).toFixed(2));
          const winChanged = Boolean(fgAfter && activeFgForCache && (fgAfter.hwnd !== activeFgForCache.hwnd || fgAfter.windowTitle !== activeFgForCache.windowTitle));
          verified = winChanged || (diffScore !== null && diffScore > 0.08);
          if (!verified) {
            this.logActivity(`UIA headless "${resolvedElement.name}" no-op (diff=${diffScore}), fallback klik pointer nyata.`, 'warn');
            const clickRes = await this.native.clickAt(resolvedElement.rect.centerX, resolvedElement.rect.centerY, 'left', 1);
            this._invalidateFgCache();
            if (clickRes && clickRes.ok) {
              usedFallbackClick = true;
              execRes = { ...execRes, mode: 'headed-fallback', clickRes };
              await new Promise((r) => setTimeout(r, 150));
              const postCap2 = await this._captureVerifyThumb();
              if (postCap2 && postCap2.ok && postCap2.thumbB64) {
                diffScore = Number(meanAbsDiff(preThumb, Buffer.from(postCap2.thumbB64, 'base64')).toFixed(2));
                verified = diffScore >= (config.VISION_VERIFY_CHANGE_THRESHOLD ?? 0.35);
              }
            }
          }
        }

        if (type === 'semantic_click' && verified !== false && this.uiCache && this.uiCache.enabled && activeFgForCache && shouldCacheSemanticTarget(action.target, activeProfileForCache)) {
          this.uiCache.recordSuccess(activeFgForCache, action.target, resolvedElement.rect, {
            source: usedFallbackClick ? 'uia-click' : 'uia',
            label: resolvedElement.name || action.target
          });
        }
        this.emit('cursor', { type: 'state', state: 'success' });
        return { ok: true, source: usedFallbackClick ? 'uia-click' : 'uia', verified, diffScore, reply: 'Selesai.', target: resolvedElement, result: execRes };
      }

      if (type === 'drag') {
        if (typeof this.native.drag !== 'function') {
          return { ok: false, reply: 'Drag belum didukung.' };
        }
        execRes = await this.native.drag(action.fromX, action.fromY, action.toX, action.toY, action.steps || 14);
        this.emit('cursor', { type: 'state', state: execRes && execRes.ok ? 'success' : 'error', label: execRes && execRes.ok ? 'Selesai.' : 'Gagal' });
        return { ok: Boolean(execRes && execRes.ok), reply: execRes && execRes.ok ? 'Selesai.' : 'Gagal.', result: execRes };
      }

      if (type === 'click_at') {
        execRes = await this.native.clickAt(action.x, action.y, action.button || 'left', action.count || 1);
        this.emit('cursor', { type: 'state', state: execRes.ok ? 'success' : 'error' });
        return { ok: Boolean(execRes.ok), reply: execRes.ok ? 'Selesai.' : 'Gagal mengklik.', result: execRes };
      }

      return { ok: false, reply: 'Jenis aksi belum didukung.' };
    } finally {
      this._invalidateFgCache();
      this.isActing = false;
    }
  }

  async shutdown() {
    this.stopVisionObserver();
    if (this.uiCache && typeof this.uiCache.flush === 'function') {
      this.uiCache.flush();
    }
    await this.native.shutdown();
  }
}

module.exports = { JusticeSession };
