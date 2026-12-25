/**
 * Justice King v2.0 — SafetyGate Bilingual (ID + EN)
 * Adaptasi dari walidboulanouar/freefall (src/freefall/safety/gate.py & decide/local.py)
 *
 * Prinsip:
 * - Fast-path aman: fokus/ketik satu baris teks biasa pada text/search field biasa.
 * - Daftar DENY keras: injeksi shell berbahaya (curl/iwr | sh/pwsh, rm -rf, format c:, dll.)
 * - Daftar CONFIRM (tanya dulu): kirim/send, hapus/delete, bayar/pay, transfer, submit,
 *   uninstall, kredensial/password, Win+L, Win+R, Alt+F4 / close shortcut saat konfirmasi aktif.
 * - Kata pembatalan (BACKS_OUT ID+EN) selalu aman untuk menghindari false-positive.
 * - Sanitasi karakter format tak terlihat (Unicode Cf) agar label spoofing gagal menipu gate.
 */
'use strict';

const crypto = require('crypto');
const { cleanText } = require('./elements');

const RISKY_RE = new RegExp(
  '\\b(' +
    // English
    'send(?:s|ing)?|submit(?:s|ting)?|publish(?:es|ing)?|post(?:s|ing)?|tweet(?:s|ing)?|' +
    'delet(?:e|es|ing|ions?)|remov(?:e|es|ing|al)|eras(?:e|es|ing)|trash(?:es|ing)?|empty\\s+trash|permanently|' +
    'uninstall(?:s|ing)?|format|rm\\s+-rf|drop\\s+table|' +
    'buy(?:s|ing)?|purchas(?:e|es|ing)|pay(?:s|ing)?|payments?|checkout|place\\s+order|order\\s+now|transfer(?:s|ring)?|wire|' +
    'passwords?|passcodes?|passphrases?|credentials?|(?:api|secret|private)\\s+keys?|' +
    'unsubscrib(?:e|es|ing)|cancel\\s+(?:subscription|membership|plan|account|order)|' +
    // Bahasa Indonesia
    'kirim(?:kan)?|hapus(?:kan)?|buang|musnahkan|permanen|kosongkan\\s+sampah|' +
    'format\\s+disk|copot\\s+pasang|beli|bayar(?:kan)?|pembayaran|checkout|' +
    'pesan\\s+sekarang|transfer|unggah|publikasi(?:kan)?|posting|' +
    'kata\\s+sandi|sandi|password|kunci\\s+api|berhenti\\s+berlangganan|hapus\\s+akun' +
  ')\\b',
  'i'
);

const BACKS_OUT_RE = /^(?:cancel|no|not now|don'?t\b.*|keep\b.*|close|back|dismiss|never mind|batal(?:kan)?|tidak|jangan\b.*|tutup|kembali|nanti\s+saja|abaikan)$/i;

const DANGEROUS_TEXT_DENY_RE = new RegExp(
  '(' +
    '(?:curl|wget|iwr|invoke-webrequest)\\b[^\\n|]*\\|\\s*(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|pwsh|powershell(?:\\.exe)?|iex|invoke-expression|python[0-9.]*|node(?:js)?)\\b|' +
    '\\b(?:powershell|pwsh)(?:\\.exe)?\\b[^\\n]*\\s-(?:e|enc|encodedcommand)\\s+|' +
    '\\brm\\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\\s+(?:/|\\*|~|%)|' +
    '\\bformat\\s+[a-z]:|' +
    '\\bdiskpart\\b|\\breg\\s+delete\\b' +
  ')',
  'i'
);

const SYSTEM_SHORTCUT_DENY = new Set([
  'ctrl+alt+delete',
  'ctrl+alt+del',
  'ctrl+shift+escape'
]);

const SYSTEM_SHORTCUT_CONFIRM = new Set([
  'win+l',
  'win+r',
  'cmd+l',
  'cmd+r',
  'alt+f4',
  'ctrl+q',
  'ctrl+shift+delete',
  'shift+delete'
]);

function normalizeCombo(combo) {
  return cleanText(String(combo || ''), 64)
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\bcontrol\b/g, 'ctrl')
    .replace(/\boption\b/g, 'alt')
    .replace(/\bmeta\b|\bsuper\b/g, 'win')
    .replace(/\besc\b/g, 'escape')
    .replace(/\bdel\b/g, 'delete');
}

function normalizeForCheck(text) {
  return cleanText(String(text || ''), 2000).normalize('NFKC');
}

function isRiskyText(text) {
  const norm = normalizeForCheck(text);
  if (!norm) return false;
  return RISKY_RE.test(norm);
}

function isBackOutLabel(label) {
  const norm = normalizeForCheck(label);
  if (!norm) return false;
  return BACKS_OUT_RE.test(norm);
}

function isOrdinaryField(el) {
  if (!el) return false;
  const role = String(el.role || '').toLowerCase();
  if (!['edit', 'textfield', 'searchfield', 'axtextfield', 'axsearchfield'].includes(role)) {
    return false;
  }
  if (el.isPassword || el.inDialog) return false;
  const label = cleanText(`${el.name || ''} ${el.automationId || ''} ${el.help || ''}`);
  if (!label) return false;
  if (isRiskyText(label)) return false;
  return true;
}

class SafetyGate {
  constructor(options = {}) {
    this.confirmationsEnabled = options.confirmationsEnabled !== false;
    this.pending = new Map();
    this.ttlMs = Number(options.ttlMs) || 45000;
  }

  setConfirmationsEnabled(enabled) {
    this.confirmationsEnabled = Boolean(enabled);
  }

  /**
   * Evaluasi aksi sebelum dieksekusi.
   * Mengembalikan { verdict: 'allow' | 'confirm' | 'deny', reason: string, tier: 'SAFE' | 'CAUTION' | 'DANGEROUS', fastPath: boolean }
   */
  evaluate(action, context = {}) {
    const type = String(action?.type || '').toLowerCase();
    const element = context.element || null;

    // 1. Selalu izinkan aksi non-mutasi / kendali asisten sendiri
    if (
      [
        'stop', 'quit_app', 'confirm_pending', 'deny_pending',
        'dashboard_open', 'dashboard_close', 'mode_set',
        'memory_save', 'memory_search', 'chat_reply',
        'snapshot', 'status', 'scroll', 'wait', 'move_only',
        'dictation_stop', 'dictation_noop', 'dictation_newline'
      ].includes(type)
    ) {
      return { verdict: 'allow', reason: 'Aksi baca/navigasi aman.', tier: 'SAFE', fastPath: true };
    }

    // 1b. Kontrol penghapusan teks saat dikte / editor teks aktif
    if (type === 'dictation_delete') {
      if (context.isExplorer || context.isDesktop) {
        return { verdict: 'deny', reason: 'Perintah hapus teks diblokir di File Explorer/Desktop.', tier: 'DANGEROUS', fastPath: false };
      }
      if (element && element.isPassword && this.confirmationsEnabled) {
        return { verdict: 'confirm', reason: 'Target adalah kolom kata sandi.', tier: 'CAUTION', fastPath: false };
      }
      return { verdict: 'allow', reason: 'Menghapus teks pada kolom penulisan aktif.', tier: 'SAFE', fastPath: true };
    }

    // 2. Proteksi teks ketikan & perintah shell berbahaya
    if (type === 'type' || type === 'antigravity_dictate' || type === 'ag_send_prompt' || type === 'dictation_start' || type === 'dictation_append') {
      const text = normalizeForCheck(action.text || action.prompt || '');
      if (text.length > 1000) {
        return { verdict: 'deny', reason: 'Teks melebihi batas aman 1.000 karakter.', tier: 'DANGEROUS', fastPath: false };
      }
      if (DANGEROUS_TEXT_DENY_RE.test(text)) {
        return { verdict: 'deny', reason: 'Teks mengandung perintah shell berbahaya yang diblokir otomatis.', tier: 'DANGEROUS', fastPath: false };
      }
      if (action.autoSend && this.confirmationsEnabled) {
        return { verdict: 'confirm', reason: 'Mengirim prompt otomatis membutuhkan konfirmasi.', tier: 'CAUTION', fastPath: false };
      }
      // Fast-path aman: satu baris teks polos pada field teks biasa non-password
      if (element && isOrdinaryField(element) && !/[\r\n]/.test(String(action.text || ''))) {
        return { verdict: 'allow', reason: 'Fast-path: input teks biasa pada kolom aman.', tier: 'SAFE', fastPath: true };
      }
      if (element && element.isPassword && this.confirmationsEnabled) {
        return { verdict: 'confirm', reason: 'Target adalah kolom kata sandi.', tier: 'CAUTION', fastPath: false };
      }
      return { verdict: 'allow', reason: 'Mengetik teks non-berbahaya.', tier: 'SAFE', fastPath: false };
    }

    // 3. Shortcut keyboard
    if (type === 'press_key') {
      const combo = normalizeCombo(action.combo || action.key || '');
      if (SYSTEM_SHORTCUT_DENY.has(combo)) {
        return { verdict: 'deny', reason: `Shortcut sistem "${combo}" diblokir demi keamanan.`, tier: 'DANGEROUS', fastPath: false };
      }
      if (combo === 'alt+f4' || combo === 'ctrl+q') {
        // Menutup jendela selalu minta konfirmasi kecuali user eksplisit menonaktifkan confirmations
        // (mengikuti Freefall: close/quit shortcuts tetap hati-hati!)
        if (this.confirmationsEnabled) {
          return { verdict: 'confirm', reason: `Menutup aplikasi (${combo.toUpperCase()}) membutuhkan konfirmasi.`, tier: 'CAUTION', fastPath: false };
        }
      }
      if (SYSTEM_SHORTCUT_CONFIRM.has(combo) && this.confirmationsEnabled) {
        return { verdict: 'confirm', reason: `Shortcut "${combo}" membutuhkan konfirmasi.`, tier: 'CAUTION', fastPath: false };
      }
      return { verdict: 'allow', reason: `Shortcut navigasi "${combo}".`, tier: 'SAFE', fastPath: true };
    }

    // 4. Klik / invoke elemen UI
    if (type === 'act_element' || type === 'semantic_click' || type === 'click_at') {
      const rawLabel = element
        ? `${element.name || ''} ${element.automationId || ''} ${element.help || ''}`
        : String(action.target || action.label || '');
      const label = normalizeForCheck(rawLabel);

      // Tombol batal/tutup dialog selalu aman
      if (element && element.inDialog && isBackOutLabel(element.name)) {
        return { verdict: 'allow', reason: 'Tombol pembatalan dialog aman.', tier: 'SAFE', fastPath: true };
      }

      if (element && element.isPassword && this.confirmationsEnabled) {
        return { verdict: 'confirm', reason: 'Interaksi pada kolom kata sandi memerlukan konfirmasi.', tier: 'CAUTION', fastPath: false };
      }

      if (isRiskyText(label) && this.confirmationsEnabled) {
        return {
          verdict: 'confirm',
          reason: `Elemen "${cleanText(element?.name || label, 60)}" terdeteksi sebagai aksi berisiko (kirim/hapus/bayar/kredensial).`,
          tier: 'CAUTION',
          fastPath: false
        };
      }

      return { verdict: 'allow', reason: 'Aksi elemen dinilai aman.', tier: 'SAFE', fastPath: Boolean(element && isOrdinaryField(element)) };
    }

    // 5. Window close / Antigravity approve / destructive commands
    if (type === 'window_control' && action.op === 'close') {
      if (this.confirmationsEnabled && action.requireConfirm) {
        return { verdict: 'confirm', reason: `Konfirmasi menutup jendela "${action.target || 'aktif'}".`, tier: 'CAUTION', fastPath: false };
      }
      return { verdict: 'allow', reason: 'Perintah eksplisit menutup jendela.', tier: 'CAUTION', fastPath: false };
    }

    if (type === 'open_app' || type === 'window_control') {
      return { verdict: 'allow', reason: 'Kontrol aplikasi/jendela lokal.', tier: 'SAFE', fastPath: true };
    }

    if (type === 'youtube_video_action') {
      const op = String(action.op || '').toLowerCase();
      if (op === 'comment_submit' && this.confirmationsEnabled) {
        return {
          verdict: 'confirm',
          reason: 'Mengirim/memposting komentar publik di YouTube membutuhkan konfirmasi.',
          tier: 'CAUTION',
          fastPath: false
        };
      }
      return { verdict: 'allow', reason: `Aksi YouTube (${op}).`, tier: 'SAFE', fastPath: true };
    }

    if (type === 'wa_message_action') {
      const op = String(action.op || '').toLowerCase();
      if ((op === 'delete' || op === 'report') && this.confirmationsEnabled) {
        const lbl = action.target ? ` "${action.target}"` : ' terakhir';
        return {
          verdict: 'confirm',
          reason: op === 'delete'
            ? `Menghapus pesan${lbl} di WhatsApp membutuhkan konfirmasi.`
            : `Melaporkan pesan${lbl} di WhatsApp membutuhkan konfirmasi.`,
          tier: 'CAUTION',
          fastPath: false
        };
      }
      return { verdict: 'allow', reason: `Aksi pesan WA (${op}).`, tier: 'SAFE', fastPath: true };
    }

    if (type === 'ag_message_action') {
      const op = String(action.op || '').toLowerCase();
      if (op === 'undo' && this.confirmationsEnabled) {
        return {
          verdict: 'confirm',
          reason: 'Undo ke titik ini di Antigravity akan membatalkan langkah percakapan setelahnya.',
          tier: 'CAUTION',
          fastPath: false
        };
      }
      return { verdict: 'allow', reason: `Aksi pesan Antigravity (${op}).`, tier: 'SAFE', fastPath: true };
    }

    if (type === 'shell_exec') {
      return { verdict: 'deny', reason: 'Eksekusi shell bebas tidak diizinkan oleh kebijakan keamanan.', tier: 'DANGEROUS', fastPath: false };
    }

    return { verdict: 'allow', reason: 'Aksi standar.', tier: 'SAFE', fastPath: false };
  }

  createConfirmation(action, reason, preview = null, remainingSteps = null) {
    this.pruneExpired();
    const id = 'cnf_' + crypto.randomBytes(4).toString('hex');
    const item = {
      id,
      action,
      reason,
      preview,
      remainingSteps: Array.isArray(remainingSteps) && remainingSteps.length > 0 ? remainingSteps : null,
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + this.ttlMs
    };
    this.pending.set(id, item);
    return item;
  }

  attachRemainingSteps(id, remainingSteps) {
    const item = this.pending.get(id);
    if (!item || !Array.isArray(remainingSteps) || remainingSteps.length === 0) return false;
    item.remainingSteps = remainingSteps;
    return true;
  }

  consumeConfirmation(id = null) {
    this.pruneExpired();
    if (id) {
      const item = this.pending.get(id);
      if (!item) return null;
      this.pending.delete(id);
      return item;
    }
    // Jika id tidak disebut, ambil konfirmasi terbaru
    const keys = Array.from(this.pending.keys());
    if (keys.length === 0) return null;
    const latestKey = keys[keys.length - 1];
    const item = this.pending.get(latestKey);
    this.pending.delete(latestKey);
    return item;
  }

  listPending() {
    this.pruneExpired();
    return Array.from(this.pending.values()).map((it) => ({
      id: it.id,
      actionType: it.action?.type || 'unknown',
      reason: it.reason,
      preview: it.preview,
      createdAt: it.createdAt,
      expiresAt: it.expiresAt,
      remainingStepCount: Array.isArray(it.remainingSteps) ? it.remainingSteps.length : 0
    }));
  }

  clearPending() {
    const count = this.pending.size;
    this.pending.clear();
    return count;
  }

  pruneExpired() {
    const now = Date.now();
    for (const [id, item] of this.pending.entries()) {
      if (item.expiresAt <= now) {
        this.pending.delete(id);
      }
    }
  }
}

module.exports = {
  SafetyGate,
  isRiskyText,
  isBackOutLabel,
  normalizeCombo,
  normalizeForCheck,
  DANGEROUS_TEXT_DENY_RE
};
