/**
 * Justice King — Antigravity Mastery Action Engine (core/antigravityActions.js)
 *
 * Dibangun langsung dari inspeksi UIA Accessibility Tree nyata aplikasi Antigravity Desktop:
 *   - Sidebar kiri (`rx < 0.25`): New Conversation, Automations, Plugins, Create New Project,
 *     Customize Sidebar, daftar Projects (+ tombol sejajar "New Conversation in Project"),
 *     daftar Conversations (+ tombol Archive / More options), Settings.
 *   - Header atas (`ry ~ 0.042`): Breadcrumb Project / Conversation, More actions, Toggle Overview Panel.
 *   - Panel Chat (`rx >= 0.25`): Review, Copy, Fork Conversation, Good/Bad response, Undo to this point.
 *   - Composer bawah (`ry ~ 0.885–0.932`): ComboBox "Message input", Add Context, Select model,
 *     Agent permissions preset, Record voice memo, Start Voice mode, Cancel (Ctrl+D).
 *
 * Prinsip Keamanan & Keandalan:
 *   - 100% UIA-first (tanpa piksel hardcode rapuh), toleran typo fonetik ID<->EN via ocrMatcher.
 *   - WAJIB filter elemen off-screen (mis. ry < 0 atau > 1) karena UIA virtual chat Antigravity
 *     mengekspos riwayat pesan di luar viewport layar!
 *   - Fail-closed bila target tidak ditemukan di layar.
 *   - Aksi berisiko (`undo`) tetap ditandai agar melewati konfirmasi SafetyGate.
 */
'use strict';

const { tokenSimilarity, phoneticKey } = require('./ocrMatcher');
const { sleep } = require('./utils');

const NAV_SPECS = {
  new_conversation: {
    label: 'Percakapan Baru',
    alts: ['New Conversation', 'New Chat', 'Percakapan Baru', 'Chat Baru'],
    roles: ['hyperlink', 'button'],
    zone: 'sidebar'
  },
  automations: {
    label: 'Automations',
    alts: ['Automations', 'Automation', 'Otomasi'],
    roles: ['button', 'hyperlink'],
    zone: 'sidebar'
  },
  plugins: {
    label: 'Plugins',
    alts: ['Plugins', 'Plugin'],
    roles: ['hyperlink', 'button'],
    zone: 'sidebar'
  },
  settings: {
    label: 'Settings',
    alts: ['Settings', 'Pengaturan', 'Setelan'],
    roles: ['button', 'hyperlink'],
    zone: 'sidebar'
  },
  new_project: {
    label: 'Proyek Baru',
    alts: ['Create New Project', 'New Project', 'Proyek Baru'],
    roles: ['button'],
    zone: 'sidebar'
  },
  customize_sidebar: {
    label: 'Atur Sidebar',
    alts: ['Customize Sidebar', 'Customise Sidebar'],
    roles: ['button'],
    zone: 'sidebar'
  },
  overview: {
    label: 'Overview Panel',
    alts: ['Toggle Overview Panel', 'Overview Panel', 'Overview'],
    roles: ['button'],
    zone: 'topbar'
  },
  more_actions: {
    label: 'More actions',
    alts: ['More actions', 'Menu lainnya'],
    roles: ['button'],
    zone: 'topbar'
  },
  review: {
    label: 'Review',
    alts: ['Review', 'Tinjau'],
    roles: ['button'],
    zone: 'main'
  }
};

const COMPOSER_SPECS = {
  add_context: {
    label: 'Add Context',
    re: /^add\s+context$/i,
    alts: ['Add Context']
  },
  select_model: {
    label: 'Pilih Model',
    re: /^select\s+model\b/i,
    alts: ['Select model']
  },
  permissions: {
    label: 'Izin Agent',
    re: /^agent\s+permissions\s+preset\b/i,
    alts: ['Agent permissions preset']
  },
  voice_memo: {
    label: 'Record voice memo',
    re: /^record\s+voice\s+memo$/i,
    alts: ['Record voice memo']
  },
  voice_mode: {
    label: 'Start Voice mode',
    re: /^start\s+voice\s+mode$/i,
    alts: ['Start Voice mode']
  },
  cancel: {
    label: 'Cancel Agent',
    re: /^cancel\b/i,
    alts: ['Cancel (Ctrl+D)', 'Cancel', 'Stop'],
    fallbackCombo: 'ctrl+d'
  }
};

const MESSAGE_ACTION_SPECS = {
  copy: { label: 'Salin Jawaban', alts: ['Copy'], preferLeftToolbar: true },
  fork: { label: 'Fork Conversation', alts: ['Fork Conversation', 'Fork'] },
  good: { label: 'Good response', alts: ['Good response'] },
  bad: { label: 'Bad response', alts: ['Bad response'] },
  undo: { label: 'Undo to this point', alts: ['Undo to this point'] }
};

const SIDEBAR_AUX_NAMES_RE = /^(?:archive\s+conversation|more\s+options|project\s+options|new\s+conversation(?:\s+in\s+(?:project|separate\s+cloud\s+environment))?|create\s+new\s+project|customize\s+sidebar|automations|plugins|settings|projects|conversations)$/i;

function normalizeText(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function isInViewport(el, winRect, margin = 6) {
  if (!el || !el.rect) return false;
  const r = el.rect;
  if (r.w <= 4 || r.h <= 4) return false;
  const cx = r.centerX !== undefined ? r.centerX : r.x + r.w / 2;
  const cy = r.centerY !== undefined ? r.centerY : r.y + r.h / 2;
  if (!winRect || winRect.w <= 80 || winRect.h <= 80) return cy > 0 && cx > 0;
  return (
    cx >= winRect.x + margin &&
    cx <= winRect.x + winRect.w - margin &&
    cy >= winRect.y + margin &&
    cy <= winRect.y + winRect.h - margin
  );
}

function relPos(el, winRect) {
  const cx = el.rect.centerX !== undefined ? el.rect.centerX : el.rect.x + el.rect.w / 2;
  const cy = el.rect.centerY !== undefined ? el.rect.centerY : el.rect.y + el.rect.h / 2;
  if (!winRect || winRect.w <= 80 || winRect.h <= 80) return { rx: 0.5, ry: 0.5, cx, cy };
  return {
    rx: (cx - winRect.x) / winRect.w,
    ry: (cy - winRect.y) / winRect.h,
    cx,
    cy
  };
}

function isAntigravityFg(fg) {
  if (!fg || !fg.ok) return false;
  const proc = String(fg.processName || '');
  const title = String(fg.windowTitle || '');
  return /antigravity/i.test(proc) || /\bantigravity\b/i.test(title);
}

async function ensureAntigravityFocused(session) {
  let fg = null;
  if (typeof session.native.getForeground === 'function') {
    const r = await session.native.getForeground().catch(() => null);
    if (r && r.ok) fg = r;
  }
  if (isAntigravityFg(fg)) return fg;

  if (typeof session.native.windowControl === 'function') {
    await session.native.windowControl('focus', {
      processNames: ['Antigravity', 'Code'],
      titleKeywords: ['antigravity']
    }).catch(() => null);
    await sleep(140);
    const r2 = await session.native.getForeground().catch(() => null);
    if (r2 && r2.ok && isAntigravityFg(r2)) return r2;
  }
  return fg;
}

async function getSnapshotElements(session, fg, maxElements = 160) {
  if (typeof session.native.snapshotUia === 'function') {
    const snap = await session.native.snapshotUia({
      hwnd: fg?.hwnd,
      maxElements
    }).catch(() => null);
    if (snap && snap.ok && Array.isArray(snap.elements) && snap.elements.length > 0) {
      return snap.elements;
    }
  }
  if (session.elements && typeof session.elements.getLatest === 'function') {
    const latest = session.elements.getLatest();
    if (latest && Array.isArray(latest.elements)) return latest.elements;
  }
  return [];
}

function elementLabel(el) {
  return normalizeText(el?.name || el?.title || el?.label || '');
}

function scoreNameMatch(query, candidate) {
  const q = normalizeText(query).toLowerCase();
  const c = normalizeText(candidate).toLowerCase();
  if (!q || !c) return 0;
  if (c === q) return 100;
  if (c.startsWith(q)) return 92;
  if (c.includes(q)) return 86;
  const qp = phoneticKey(q);
  const cp = phoneticKey(c);
  if (qp && cp && (cp === qp || cp.includes(qp))) return 82;
  return Math.round(tokenSimilarity(q, c) * 80);
}

async function clickUiaElement(session, el, fallbackLabel = 'Klik') {
  const cx = Math.round(el.rect.centerX !== undefined ? el.rect.centerX : el.rect.x + el.rect.w / 2);
  const cy = Math.round(el.rect.centerY !== undefined ? el.rect.centerY : el.rect.y + el.rect.h / 2);
  session.emit('cursor', {
    type: 'motion',
    from: null,
    to: { x: cx, y: cy },
    targetRect: el.rect,
    label: fallbackLabel
  });
  if (typeof session.native.clickAt === 'function') {
    const res = await session.native.clickAt(cx, cy, 'left', 1);
    return { ok: Boolean(res && res.ok), x: cx, y: cy, method: 'uia-click', result: res };
  }
  return { ok: false, code: 'NO_CLICK_API' };
}

function filterVisible(elements, winRect) {
  return elements.filter((el) => isInViewport(el, winRect));
}

function findNavElement(elements, winRect, spec) {
  const visible = filterVisible(elements, winRect);
  const roleSet = spec.roles ? new Set(spec.roles.map((r) => r.toLowerCase())) : null;
  let best = null;
  let bestScore = 0;

  for (const el of visible) {
    const role = String(el.role || '').toLowerCase();
    if (roleSet && role && !roleSet.has(role)) continue;
    const label = elementLabel(el);
    if (!label) continue;
    const { rx, ry } = relPos(el, winRect);
    if (spec.zone === 'sidebar' && rx > 0.25) continue;
    if (spec.zone === 'topbar' && ry > 0.12) continue;
    if (spec.zone === 'main' && rx < 0.22) continue;

    for (const alt of spec.alts) {
      const s = scoreNameMatch(alt, label);
      if (s > bestScore && s >= 78) {
        bestScore = s;
        best = el;
      }
    }
  }
  return best;
}

async function executeAntigravityNav(session, targetKey) {
  const key = String(targetKey || '').toLowerCase().trim();
  const spec = NAV_SPECS[key];
  if (!spec) {
    return { ok: false, code: 'UNKNOWN_NAV', reply: 'Tidak bisa.' };
  }
  const fg = await ensureAntigravityFocused(session);
  if (!isAntigravityFg(fg)) {
    return { ok: false, code: 'ANTIGRAVITY_NOT_ACTIVE', reply: 'Antigravity belum aktif.' };
  }
  const elements = await getSnapshotElements(session, fg);
  const el = findNavElement(elements, fg.rect, spec);
  if (!el) {
    return { ok: false, code: 'TARGET_NOT_FOUND', reply: `${spec.label} tidak ditemukan.` };
  }
  const clickRes = await clickUiaElement(session, el, spec.label);
  return {
    ok: clickRes.ok,
    action: 'ag_nav',
    target: key,
    matched: elementLabel(el),
    reply: clickRes.ok ? 'Selesai.' : 'Gagal.',
    result: clickRes
  };
}

function findSidebarCandidate(elements, winRect, query, kind = 'conversation') {
  const visible = filterVisible(elements, winRect);
  let best = null;
  let bestScore = 0;

  for (const el of visible) {
    const role = String(el.role || '').toLowerCase();
    if (kind === 'project' && role !== 'button') continue;
    if (kind === 'conversation' && role !== 'hyperlink' && role !== 'button') continue;

    const { rx, ry } = relPos(el, winRect);
    if (rx > 0.25 || ry < 0.02 || ry > 0.94) continue;

    const label = elementLabel(el);
    if (!label || SIDEBAR_AUX_NAMES_RE.test(label)) continue;

    const s = scoreNameMatch(query, label);
    // Project rows harus >= 58 agar tidak salah pilih item random
    if (s > bestScore && s >= 58) {
      bestScore = s;
      best = el;
    }
  }
  return best ? { el: best, score: bestScore, label: elementLabel(best) } : null;
}

async function scrollSidebarDown(session, winRect) {
  if (typeof session.native.scroll !== 'function') return;
  const x = winRect ? Math.round(winRect.x + winRect.w * 0.105) : 200;
  const y = winRect ? Math.round(winRect.y + winRect.h * 0.50) : 500;
  await session.native.scroll(-480, x, y).catch(() => null);
  await sleep(160);
}

async function executeAntigravityOpenConversation(session, action = {}) {
  const query = normalizeText(action.target || action.query || action.name || '');
  if (!query) return { ok: false, code: 'EMPTY_TARGET', reply: 'Tidak bisa.' };

  const fg = await ensureAntigravityFocused(session);
  if (!isAntigravityFg(fg)) {
    return { ok: false, code: 'ANTIGRAVITY_NOT_ACTIVE', reply: 'Antigravity belum aktif.' };
  }

  let match = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const elements = await getSnapshotElements(session, fg);
    match = findSidebarCandidate(elements, fg.rect, query, 'conversation');
    if (match) break;
    if (attempt < 2) await scrollSidebarDown(session, fg.rect);
  }
  if (!match) {
    return { ok: false, code: 'CONVERSATION_NOT_FOUND', reply: 'Percakapan tidak ditemukan.' };
  }
  const clickRes = await clickUiaElement(session, match.el, match.label.slice(0, 22));
  return {
    ok: clickRes.ok,
    action: 'ag_open_conversation',
    matched: match.label,
    score: match.score,
    reply: clickRes.ok ? 'Selesai.' : 'Gagal.',
    result: clickRes
  };
}

async function executeAntigravityOpenProject(session, action = {}) {
  const query = normalizeText(action.target || action.project || action.name || '');
  if (!query) return { ok: false, code: 'EMPTY_TARGET', reply: 'Tidak bisa.' };

  const fg = await ensureAntigravityFocused(session);
  if (!isAntigravityFg(fg)) {
    return { ok: false, code: 'ANTIGRAVITY_NOT_ACTIVE', reply: 'Antigravity belum aktif.' };
  }

  let match = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const elements = await getSnapshotElements(session, fg);
    match = findSidebarCandidate(elements, fg.rect, query, 'project');
    if (match) break;
    if (attempt < 2) await scrollSidebarDown(session, fg.rect);
  }
  if (!match) {
    return { ok: false, code: 'PROJECT_NOT_FOUND', reply: 'Proyek tidak ditemukan.' };
  }
  const clickRes = await clickUiaElement(session, match.el, match.label.slice(0, 22));
  return {
    ok: clickRes.ok,
    action: 'ag_open_project',
    matched: match.label,
    score: match.score,
    reply: clickRes.ok ? 'Selesai.' : 'Gagal.',
    result: clickRes
  };
}

async function executeAntigravityNewInProject(session, action = {}) {
  const query = normalizeText(action.target || action.project || action.name || '');
  if (!query) return { ok: false, code: 'EMPTY_TARGET', reply: 'Tidak bisa.' };

  const fg = await ensureAntigravityFocused(session);
  if (!isAntigravityFg(fg)) {
    return { ok: false, code: 'ANTIGRAVITY_NOT_ACTIVE', reply: 'Antigravity belum aktif.' };
  }

  let elements = [];
  let projMatch = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    elements = await getSnapshotElements(session, fg);
    projMatch = findSidebarCandidate(elements, fg.rect, query, 'project');
    if (projMatch) break;
    if (attempt < 2) await scrollSidebarDown(session, fg.rect);
  }
  if (!projMatch) {
    return { ok: false, code: 'PROJECT_NOT_FOUND', reply: 'Proyek tidak ditemukan.' };
  }

  const rowCy = projMatch.el.rect.centerY !== undefined
    ? projMatch.el.rect.centerY
    : projMatch.el.rect.y + projMatch.el.rect.h / 2;

  const visible = filterVisible(elements, fg.rect);
  const newBtn = visible.find((el) => {
    const label = elementLabel(el);
    if (!/^new\s+conversation\s+in\s+(?:project|separate\s+cloud\s+environment)$/i.test(label)) return false;
    const cy = el.rect.centerY !== undefined ? el.rect.centerY : el.rect.y + el.rect.h / 2;
    return Math.abs(cy - rowCy) <= 26;
  });

  if (!newBtn) {
    return { ok: false, code: 'NEW_IN_PROJECT_BTN_NOT_FOUND', reply: 'Tombol chat baru tidak ditemukan.' };
  }
  const clickRes = await clickUiaElement(session, newBtn, `Chat baru ${projMatch.label.slice(0, 14)}`);
  return {
    ok: clickRes.ok,
    action: 'ag_new_conversation_in_project',
    project: projMatch.label,
    reply: clickRes.ok ? 'Selesai.' : 'Gagal.',
    result: clickRes
  };
}

function findMessageInputElement(elements, winRect) {
  const visible = filterVisible(elements, winRect);
  return visible.find((el) => {
    const role = String(el.role || '').toLowerCase();
    const label = elementLabel(el);
    if (/^message\s+input$/i.test(label)) return true;
    const { rx, ry } = relPos(el, winRect);
    return (role === 'combobox' || role === 'edit') && rx >= 0.22 && ry >= 0.78;
  }) || null;
}

async function executeAntigravityFocusInput(session) {
  const fg = await ensureAntigravityFocused(session);
  if (!isAntigravityFg(fg)) {
    return { ok: false, code: 'ANTIGRAVITY_NOT_ACTIVE', reply: 'Antigravity belum aktif.' };
  }
  const elements = await getSnapshotElements(session, fg);
  const inputEl = findMessageInputElement(elements, fg.rect);
  if (inputEl) {
    const clickRes = await clickUiaElement(session, inputEl, 'Message input');
    return {
      ok: clickRes.ok,
      action: 'ag_focus_input',
      matched: elementLabel(inputEl) || 'Message input',
      reply: clickRes.ok ? 'Selesai.' : 'Gagal.',
      result: clickRes
    };
  }
  return { ok: false, code: 'INPUT_NOT_FOUND', reply: 'Kolom pesan tidak ditemukan.' };
}

async function executeAntigravityComposerAction(session, op) {
  const key = String(op || '').toLowerCase().trim();
  const spec = COMPOSER_SPECS[key];
  if (!spec) {
    return { ok: false, code: 'UNKNOWN_COMPOSER_ACTION', reply: 'Tidak bisa.' };
  }
  const fg = await ensureAntigravityFocused(session);
  if (!isAntigravityFg(fg)) {
    return { ok: false, code: 'ANTIGRAVITY_NOT_ACTIVE', reply: 'Antigravity belum aktif.' };
  }
  const elements = await getSnapshotElements(session, fg);
  const visible = filterVisible(elements, fg.rect);

  const btn = visible.find((el) => {
    const role = String(el.role || '').toLowerCase();
    if (role !== 'button') return false;
    const { rx, ry } = relPos(el, fg.rect);
    if (rx < 0.22 || ry < 0.80) return false;
    return spec.re.test(elementLabel(el));
  });

  if (btn) {
    const clickRes = await clickUiaElement(session, btn, spec.label);
    return {
      ok: clickRes.ok,
      action: 'ag_composer_action',
      op: key,
      matched: elementLabel(btn),
      reply: clickRes.ok ? 'Selesai.' : 'Gagal.',
      result: clickRes
    };
  }

  // Fallback resmi tombol Cancel Antigravity: "Cancel (Ctrl+D)"
  if (spec.fallbackCombo && typeof session.native.pressCombo === 'function') {
    const kRes = await session.native.pressCombo(spec.fallbackCombo);
    return {
      ok: Boolean(kRes && kRes.ok),
      action: 'ag_composer_action',
      op: key,
      method: `shortcut:${spec.fallbackCombo}`,
      reply: kRes && kRes.ok ? 'Selesai.' : 'Gagal.',
      result: kRes
    };
  }

  return { ok: false, code: 'TARGET_NOT_FOUND', reply: `${spec.label} tidak ditemukan.` };
}

async function executeAntigravityMessageAction(session, op) {
  const key = String(op || '').toLowerCase().trim();
  const spec = MESSAGE_ACTION_SPECS[key];
  if (!spec) {
    return { ok: false, code: 'UNKNOWN_MESSAGE_ACTION', reply: 'Tidak bisa.' };
  }
  const fg = await ensureAntigravityFocused(session);
  if (!isAntigravityFg(fg)) {
    return { ok: false, code: 'ANTIGRAVITY_NOT_ACTIVE', reply: 'Antigravity belum aktif.' };
  }
  const elements = await getSnapshotElements(session, fg);
  const visible = filterVisible(elements, fg.rect);

  const candidates = visible
    .filter((el) => {
      const role = String(el.role || '').toLowerCase();
      if (role !== 'button') return false;
      const { rx, ry } = relPos(el, fg.rect);
      if (rx < 0.25 || ry < 0.08 || ry > 0.85) return false;
      const label = elementLabel(el).toLowerCase();
      return spec.alts.some((a) => label === a.toLowerCase());
    })
    .filter((el) => {
      if (!spec.preferLeftToolbar) return true;
      const { rx } = relPos(el, fg.rect);
      return rx < 0.60;
    })
    .sort((a, b) => {
      const ay = a.rect.centerY !== undefined ? a.rect.centerY : a.rect.y + a.rect.h / 2;
      const by = b.rect.centerY !== undefined ? b.rect.centerY : b.rect.y + b.rect.h / 2;
      return by - ay; // Pilih yang paling bawah (respons terbaru di layar!)
    });

  const targetEl = candidates[0];
  if (!targetEl) {
    return { ok: false, code: 'TARGET_NOT_FOUND', reply: `${spec.label} tidak ditemukan.` };
  }

  const clickRes = await clickUiaElement(session, targetEl, spec.label);
  return {
    ok: clickRes.ok,
    action: 'ag_message_action',
    op: key,
    matched: elementLabel(targetEl),
    reply: clickRes.ok ? 'Selesai.' : 'Gagal.',
    result: clickRes
  };
}

async function executeAntigravitySendPrompt(session, action = {}) {
  const text = normalizeText(action.text || action.prompt || '');
  const send = Boolean(action.send);

  const focusRes = await executeAntigravityFocusInput(session);
  if (!focusRes.ok) return focusRes;
  if (!text) return focusRes;

  await new Promise((res) => setTimeout(res, 100));
  if (typeof session.native.typeText !== 'function') {
    return { ok: false, code: 'NO_TYPE_API', reply: 'Gagal mengetik.' };
  }
  const typeRes = await session.native.typeText(text, 3);
  if (!typeRes || !typeRes.ok) {
    return { ok: false, code: 'TYPE_FAILED', reply: 'Gagal mengetik.' };
  }
  if (send && typeof session.native.pressCombo === 'function') {
    await new Promise((res) => setTimeout(res, 80));
    await session.native.pressCombo('return');
  }
  return {
    ok: true,
    action: 'ag_send_prompt',
    sent: send,
    textLength: text.length,
    reply: 'Selesai.'
  };
}

const MODEL_TOKEN_ALIASES = [
  { re: /\b(?:cloud|klod|kloud|clot|claud|clode|clau|clowd|klawd|klaud)\b/gi, to: 'claude' },
  { re: /\b(?:oppus|opes|obus|opuz|opas|ohpus|o\s+pus)\b/gi, to: 'opus' },
  { re: /\b(?:sonet|sonnit|sanet|zonnet|somet|sonnets)\b/gi, to: 'sonnet' },
  { re: /\b(?:haikoo|hayku|haku)\b/gi, to: 'haiku' },
  { re: /\b(?:jemini|geminy|geminai|jimin|gimin|jeminai|gemeni)\b/gi, to: 'gemini' },
  { re: /\b(?:hellium|helum|heliom|helyum|hellyum)\b/gi, to: 'helium' },
  { re: /\b(?:karbon|carbun|karbun|carben|carboon)\b/gi, to: 'carbon' },
  { re: /\b(?:neom|nion|neyon)\b/gi, to: 'neon' },
  { re: /\b(?:hidrogen|hydorgen|hydrojen|hidrojen)\b/gi, to: 'hydrogen' },
  { re: /\b(?:flash\s*light|flashlite|flesh\s*lite|flesh\s*light)\b/gi, to: 'flash lite' },
  { re: /\b(?:flesh|flas|flsh)\b/gi, to: 'flash' },
  { re: /\b(?:orkestrator|orkestra|orchestra|orkester|orchestrater|orkestretor)\b/gi, to: 'orchestrator' },
  { re: /\b(?:jpt|gbt|cpt|jipt)\b/gi, to: 'gpt' },
  { re: /\b(?:dipsek|dipsik|deep\s+seek|dip\s+sik)\b/gi, to: 'deepseek' },
  { re: /\b(?:kuen|kwen|quen|kwin)\b/gi, to: 'qwen' }
];

const KNOWN_MODEL_WORDS_RE = /\b(?:claude|opus|sonnet|haiku|gemini|helium|carbon|neon|hydrogen|flash|orchestrator|gpt|deepseek|qwen)\b/i;

function normalizeModelText(raw) {
  let s = normalizeText(raw).toLowerCase();
  // Normalisasi kata pengantar Whisper ("kmt" -> "ganti")
  s = s.replace(/^(?:kmt|kanti|gati|gnati|gantiin)\b/i, 'ganti');
  for (const rule of MODEL_TOKEN_ALIASES) {
    s = s.replace(rule.re, rule.to);
  }
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function parseEffortFromText(raw) {
  const s = normalizeText(raw).toLowerCase();
  if (!s) return null;
  if (/\b(?:x[\s-]*high|extra[\s-]*high|ekstra[\s-]*(?:high|tinggi)|ex[\s-]*hai|eks[\s-]*hai|sangat\s+tinggi|paling\s+tinggi|max(?:imal|imal)?|maks(?:imal)?)\b/i.test(s)) {
    return 'xhigh';
  }
  if (/\b(?:high|hai|hi|haig|hight|tinggi|kuat|berat|keras)\b/i.test(s)) {
    return 'high';
  }
  if (/\b(?:medium|med|mid|medyum|sedang|tengah|standar|normal|menengah)\b/i.test(s)) {
    return 'medium';
  }
  if (/\b(?:low|lo|lau|lou|lw|rendah|ringan|kecil|cepat|hemat)\b/i.test(s)) {
    return 'low';
  }
  return null;
}

function extractEffortTagFromLabel(label) {
  const s = normalizeText(label).toLowerCase();
  if (/\b(?:x[\s-]*high|extra[\s-]*high)\b/.test(s)) return 'xhigh';
  if (/\bhigh\b/.test(s)) return 'high';
  if (/\bmedium\b/.test(s)) return 'medium';
  if (/\blow\b/.test(s)) return 'low';
  return null;
}

function parseModelRequest(raw) {
  let s = normalizeModelText(raw);
  if (!s) return { model: '', effort: null };

  const effort = parseEffortFromText(s);
  // Buang frasa pengantar upaya/effort agar tersisa nama model bersih
  let model = s
    .replace(/\b(?:dengan|with|pakai|pake|pada|di|yang|versi|version|tingkat|level|upaya|usaha|effort|tier|mode|daya)\b/gi, ' ')
    .replace(/\b(?:x[\s-]*high|extra[\s-]*high|ekstra[\s-]*(?:high|tinggi)|ex[\s-]*hai|eks[\s-]*hai|sangat\s+tinggi|paling\s+tinggi|max(?:imal)?|maks(?:imal)?|high|hai|hi|haig|hight|tinggi|kuat|berat|keras|medium|med|mid|medyum|sedang|tengah|standar|normal|menengah|low|lo|lau|lou|lw|rendah|ringan|kecil|cepat|hemat)\b/gi, ' ')
    .replace(/\b(?:ke|to|menjadi|jadi|aja|saja|dong|ya|please|tolong|model(?:\s+ai)?)\b/gi, ' ')
    .replace(/[^\w.\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Normalisasi angka/pro jika user bilang "gemini bro" -> "gemini pro"
  if (/\bgemini\b/.test(model)) {
    model = model.replace(/\bbro\b|\bpero\b/g, 'pro');
  }
  return { model, effort };
}

function isModelDropdownCandidate(el, winRect) {
  if (!isInViewport(el, winRect)) return false;
  const role = String(el.role || '').toLowerCase();
  if (!['menuitem', 'menuitemradio', 'option', 'listitem', 'radiobutton', 'button', 'tabitem', 'text'].includes(role)) {
    return false;
  }
  const label = elementLabel(el);
  if (!label || label.length > 110) return false;
  if (/^(?:add\s+context|select\s+model\b|agent\s+permissions\s+preset\b|record\s+voice\s+memo|start\s+voice\s+mode|cancel\b|message\s+input|copy|fork\s+conversation|good\s+response|bad\s+response|undo\s+to\s+this\s+point|review|new\s+conversation|automations|plugins|settings|more\s+actions|toggle\s+overview\s+panel|archive\s+conversation|more\s+options|project\s+options)$/i.test(label)) {
    return false;
  }
  const { rx } = relPos(el, winRect);
  return rx >= 0.22;
}

function scoreModelMenuOption(queryModel, queryEffort, candidateLabel) {
  const normCand = normalizeModelText(candidateLabel);
  if (!normCand) return 0;

  const qTokens = normalizeText(queryModel).toLowerCase().split(/\s+/).filter(Boolean);
  const cTokens = normCand.split(/[\s()\-_/]+/).filter(Boolean);
  const candEffort = extractEffortTagFromLabel(candidateLabel);

  if (qTokens.length === 0) {
    // User hanya minta ganti effort tanpa ganti nama model (mis. "upaya high")
    if (queryEffort && candEffort === queryEffort) return 90;
    return 0;
  }

  let matched = 0;
  let exactMatches = 0;
  for (const qt of qTokens) {
    if (cTokens.includes(qt)) {
      matched += 1;
      exactMatches += 1;
    } else if (normCand.includes(qt)) {
      matched += 1;
    } else {
      const qPhon = phoneticKey(qt);
      if (qPhon && cTokens.some((ct) => phoneticKey(ct) === qPhon || tokenSimilarity(qt, ct) >= 0.72)) {
        matched += 0.85;
      }
    }
  }

  if (matched < qTokens.length * 0.6) return 0;
  let score = Math.round((matched / qTokens.length) * 70) + exactMatches * 6;
  if (normCand === queryModel) score += 20;
  else if (normCand.includes(queryModel)) score += 12;

  if (queryEffort) {
    if (candEffort === queryEffort) score += 35;
    else if (candEffort && candEffort !== queryEffort) score -= 28;
  }
  return score;
}

function findEffortOption(elements, winRect, effort) {
  if (!effort) return null;
  const effRe = effort === 'xhigh'
    ? /^(?:x[\s-]*high|extra[\s-]*high)$/i
    : new RegExp(`^${effort}$`, 'i');
  const effContainsRe = effort === 'xhigh'
    ? /\b(?:x[\s-]*high|extra[\s-]*high)\b/i
    : new RegExp(`\\b${effort}\\b`, 'i');

  const visible = elements.filter((el) => isModelDropdownCandidate(el, winRect));
  // Prioritaskan label singkat persis ("Low", "Medium", "High", "XHigh")
  const exact = visible.find((el) => effRe.test(normalizeText(elementLabel(el))));
  if (exact) return exact;
  return visible.find((el) => {
    const lbl = elementLabel(el);
    return lbl.length <= 28 && effContainsRe.test(lbl);
  }) || null;
}

function findSelectModelButton(elements, winRect) {
  const visible = filterVisible(elements, winRect);
  return visible.find((el) => {
    const role = String(el.role || '').toLowerCase();
    if (role !== 'button') return false;
    const { rx, ry } = relPos(el, winRect);
    if (rx < 0.22 || ry < 0.80) return false;
    return /^select\s+model\b/i.test(elementLabel(el));
  }) || null;
}

async function executeAntigravitySelectModel(session, action = {}) {
  const parsed = parseModelRequest(`${action.model || ''} ${action.effort || ''}`);
  const targetModel = normalizeModelText(action.model ? parseModelRequest(action.model).model : parsed.model);
  const targetEffort = action.effort ? (parseEffortFromText(action.effort) || String(action.effort).toLowerCase()) : parsed.effort;

  // Jika tidak menyebut model maupun effort, cukup buka dropdown Select model
  if (!targetModel && !targetEffort) {
    return executeAntigravityComposerAction(session, 'select_model');
  }

  const fg = await ensureAntigravityFocused(session);
  if (!isAntigravityFg(fg)) {
    return { ok: false, code: 'ANTIGRAVITY_NOT_ACTIVE', reply: 'Antigravity belum aktif.' };
  }

  // 1. Klik tombol Select model untuk membuka popover
  const initialEls = await getSnapshotElements(session, fg);
  const modelBtn = findSelectModelButton(initialEls, fg.rect);
  if (!modelBtn) {
    return { ok: false, code: 'MODEL_BUTTON_NOT_FOUND', reply: 'Tombol pilih model tidak ditemukan.' };
  }
  await clickUiaElement(session, modelBtn, 'Pilih Model');
  await sleep(160);

  // 2. Scan popover daftar model yang terbuka
  const menuEls = await getSnapshotElements(session, fg);
  const candidates = menuEls
    .filter((el) => isModelDropdownCandidate(el, fg.rect))
    .map((el) => ({
      el,
      label: elementLabel(el),
      score: scoreModelMenuOption(targetModel, targetEffort, elementLabel(el)),
      candEffort: extractEffortTagFromLabel(elementLabel(el))
    }))
    .filter((c) => c.score >= 55)
    .sort((a, b) => b.score - a.score);

  if (!candidates.length) {
    // Jika hanya effort yang diminta, cari tombol effort langsung
    if (!targetModel && targetEffort) {
      const effOnly = findEffortOption(menuEls, fg.rect, targetEffort);
      if (effOnly) {
        const effClick = await clickUiaElement(session, effOnly, `Upaya ${targetEffort}`);
        return {
          ok: effClick.ok,
          action: 'ag_select_model',
          effort: targetEffort,
          matched: elementLabel(effOnly),
          reply: effClick.ok ? 'Selesai.' : 'Gagal.',
          result: effClick
        };
      }
    }
    return {
      ok: false,
      code: 'MODEL_NOT_FOUND',
      model: targetModel,
      effort: targetEffort,
      reply: `Model "${targetModel || targetEffort}" tidak ditemukan.`
    };
  }

  const best = candidates[0];
  const clickRes = await clickUiaElement(session, best.el, best.label.slice(0, 24));
  if (!clickRes.ok) {
    return { ok: false, code: 'CLICK_FAILED', reply: 'Gagal memilih model.' };
  }

  // 3. Jika effort diminta tetapi item model tadi belum memuat label effort (popover 2 langkah)
  let pickedEffort = best.candEffort || null;
  if (targetEffort && best.candEffort !== targetEffort) {
    await sleep(150);
    const subEls = await getSnapshotElements(session, fg);
    const effEl = findEffortOption(subEls, fg.rect, targetEffort);
    if (effEl) {
      await clickUiaElement(session, effEl, `Upaya ${targetEffort}`);
      pickedEffort = targetEffort;
    }
  }

  // 4. Verifikasi label tombol Select model setelah dipilih
  await sleep(120);
  const afterEls = await getSnapshotElements(session, fg, 120);
  const afterBtn = findSelectModelButton(afterEls, fg.rect);
  const afterLabel = afterBtn ? elementLabel(afterBtn) : '';

  return {
    ok: true,
    action: 'ag_select_model',
    model: targetModel,
    effort: pickedEffort || targetEffort || null,
    matched: best.label,
    currentModelLabel: afterLabel,
    reply: 'Selesai.'
  };
}

module.exports = {
  NAV_SPECS,
  COMPOSER_SPECS,
  MESSAGE_ACTION_SPECS,
  KNOWN_MODEL_WORDS_RE,
  normalizeModelText,
  parseEffortFromText,
  parseModelRequest,
  scoreModelMenuOption,
  isAntigravityFg,
  isInViewport,
  findNavElement,
  findSidebarCandidate,
  findMessageInputElement,
  executeAntigravityNav,
  executeAntigravityOpenConversation,
  executeAntigravityOpenProject,
  executeAntigravityNewInProject,
  executeAntigravityFocusInput,
  executeAntigravityComposerAction,
  executeAntigravitySelectModel,
  executeAntigravityMessageAction,
  executeAntigravitySendPrompt
};
