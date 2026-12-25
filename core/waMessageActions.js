/**
 * Justice King — WhatsApp Message Actions Engine (core/waMessageActions.js)
 *
 * Menangani seluruh fitur interaksi pesan WhatsApp Desktop (WebView2):
 *   - Buka menu konteks pesan otomatis (Right-Click presisi, fallback hover + klik chevron v!)
 *   - React ke pesan orang/sendiri (6 slot cepat: 👍 ❤️ 😂 😮 😢 🙏 + tombol '+' untuk SEMUA emoji lain!)
 *   - Reply / Reply privately / Message <Nama> / Copy / Forward / Pin / Unpin / Edit / Ask Meta AI
 *   - Star / Unstar / Select / Info / Report (WAJIB konfirmasi!) / Delete (WAJIB konfirmasi!)
 *
 * Pemilihan pesan target fleksibel:
 *   - berdasarkan isi teks ("reply pesan iyaa", "react love ke pesan cek lagi")
 *   - berdasarkan nama pengirim di grup ("reply pesan Madina", "balas pribadi Madina")
 *   - berdasarkan posisi ("pesan terakhir", "chat terakhir", "pesan kedua dari bawah")
 */
'use strict';

const { findBestOcrMatch, normalizeText } = require('./ocrMatcher');
const { resolveEmojiPhrase, EMOJI_DEFS } = require('./dictation');
const { detectProfile } = require('./appContext');
const { sleep } = require('./utils');

const QUICK_REACTIONS = [
  { slot: 0, emoji: '👍', keyword: 'thumbs up', label: 'Jempol', re: /^(?:👍|jempol|like|sip|mantap|bagus|good|thumbs\s+up|ok\s+jempol|setuju)$/i },
  { slot: 1, emoji: '❤️', keyword: 'heart', label: 'Love', re: /^(?:❤️?|❤|love|hati|cinta|sayang|lope|heart|red\s+heart|love\s+merah)$/i },
  { slot: 2, emoji: '😂', keyword: 'laughing', label: 'Ketawa', re: /^(?:😂|🤣|ketawa|tertawa|ngakak|lucu|kocak|laugh|laughing|lol|haha|tawa)$/i },
  { slot: 3, emoji: '😮', keyword: 'surprised', label: 'Kaget', re: /^(?:😮|kaget|terkejut|syok|wow|surprised|heran|melongo)$/i },
  { slot: 4, emoji: '😢', keyword: 'crying', label: 'Sedih', re: /^(?:😢|😭|sedih|nangis|menangis|mewek|sad|cry|crying)$/i },
  { slot: 5, emoji: '🙏', keyword: 'pray', label: 'Makasih / Doa', re: /^(?:🙏|doa|berdoa|terima\s+kasih|makasih|maaf|mohon\s+maaf|namaste|pray|thanks|thank\s+you)$/i }
];

const EXTRA_EMOJI_KEYWORDS = {
  '😊': 'smiling',
  '😁': 'grinning',
  '😄': 'smile',
  '🤣': 'rofl',
  '😭': 'loudly crying',
  '🥺': 'pleading',
  '💔': 'broken heart',
  '🥰': 'smiling hearts',
  '😍': 'heart eyes',
  '😘': 'kiss',
  '🤗': 'hugging',
  '😉': 'wink',
  '😳': 'flushed',
  '😎': 'sunglasses',
  '🤔': 'thinking',
  '😕': 'confused',
  '😱': 'scream',
  '😡': 'angry',
  '😤': 'triumph',
  '😅': 'sweat smile',
  '😬': 'grimacing',
  '🙄': 'eye roll',
  '😩': 'weary',
  '😪': 'sleepy',
  '😴': 'sleeping',
  '🤒': 'thermometer',
  '😵': 'dizzy',
  '👎': 'thumbs down',
  '👌': 'ok hand',
  '👏': 'clap',
  '👋': 'wave',
  '✌️': 'victory',
  '🤝': 'handshake',
  '💪': 'muscle',
  '🔥': 'fire',
  '⭐': 'star',
  '✨': 'sparkles',
  '🎉': 'party',
  '🎂': 'cake',
  '🎁': 'gift',
  '☕': 'coffee',
  '🍗': 'poultry',
  '🍚': 'rice',
  '🍜': 'ramen',
  '🍕': 'pizza',
  '💰': 'money bag',
  '✅': 'check',
  '❌': 'cross mark',
  '⚠️': 'warning',
  '⏰': 'alarm',
  '🏠': 'house',
  '🚗': 'car',
  '🏍️': 'motorcycle',
  '📱': 'phone',
  '🌹': 'rose',
  '🌙': 'moon',
  '☀️': 'sun',
  '🌧️': 'rain',
  '⚡': 'zap',
  '🐱': 'cat',
  '🐶': 'dog',
  '🫡': 'salute',
  '🤫': 'shushing',
  '🤩': 'star struck',
  '🥳': 'partying'
};

const MENU_SPECS = {
  reply: { labels: ['Reply', 'Balas'], rejectRe: /privately|pribadi/i, label: 'Reply' },
  reply_privately: { labels: ['Reply privately', 'Balas secara pribadi', 'Balas pribadi'], label: 'Reply Privately' },
  message_sender: { labels: ['Message ', 'Kirim pesan ke '], isPrefix: true, rejectRe: /message\s+info|info\s+pesan|message\s+yourself|pesan\s+untuk\s+anda/i, label: 'Message Sender' },
  copy: { labels: ['Copy', 'Salin'], matchRe: /\b(?:copy|salin)\b/i, label: 'Copy' },
  forward: { labels: ['Forward', 'Teruskan'], matchRe: /\b(?:forward|teruskan)\b/i, label: 'Forward' },
  pin: { labels: ['Pin', 'Unpin', 'Sematkan', 'Lepas sematan', 'Buka sematan'], matchRe: /\b(?:un)?pin\b|\bsematkan\b|\blepas\s+sematan\b/i, label: 'Pin' },
  edit: { labels: ['Edit', 'Ubah'], matchRe: /\b(?:edit|ubah)\b/i, label: 'Edit' },
  ask_meta_ai: { labels: ['Ask Meta AI', 'Ask Meta Al', 'Tanya Meta AI'], matchRe: /ask\s+meta\s+a[il]|tanya\s+meta\s+a[il]/i, label: 'Ask Meta AI' },
  star: { labels: ['Star', 'Unstar', 'Bintangi', 'Hapus bintang'], matchRe: /\b(?:un)?star\b|\bbintangi\b/i, label: 'Star' },
  select: { labels: ['Select', 'Pilih'], matchRe: /\b(?:select|pilih)\b/i, label: 'Select' },
  report: { labels: ['Report', 'Laporkan'], matchRe: /\b(?:report|laporkan)\b/i, risky: true, label: 'Report' },
  delete: { labels: ['Delete', 'Hapus'], matchRe: /\b(?:delete|hapus)\b/i, risky: true, label: 'Delete' },
  info: { labels: ['Message info', 'Info pesan'], matchRe: /message\s+info|info\s+pesan/i, label: 'Info Pesan' }
};

function resolveReaction(raw) {
  const s = String(raw || '').trim().replace(/^["'“”]+|["'“”]+$/g, '').replace(/[.,!?…]+$/g, '').trim();
  if (!s) return null;
  for (const q of QUICK_REACTIONS) {
    if (q.re.test(s)) return { slot: q.slot, emoji: q.emoji, keyword: q.keyword, label: q.label, isQuick: true };
  }
  const found = resolveEmojiPhrase(s);
  if (found) {
    const qMatch = QUICK_REACTIONS.find((q) => q.emoji === found.emoji);
    if (qMatch) return { slot: qMatch.slot, emoji: qMatch.emoji, keyword: qMatch.keyword, label: qMatch.label, isQuick: true };
    return {
      slot: 6,
      emoji: found.emoji,
      keyword: EXTRA_EMOJI_KEYWORDS[found.emoji] || s,
      label: found.label,
      isQuick: false
    };
  }
  // Jika user langsung mengirim karakter emoji mentah (mis. "react 🔥")
  if (/\p{Extended_Pictographic}/u.test(s)) {
    const qMatch = QUICK_REACTIONS.find((q) => s.includes(q.emoji));
    if (qMatch) return { slot: qMatch.slot, emoji: qMatch.emoji, keyword: qMatch.keyword, label: qMatch.label, isQuick: true };
    return {
      slot: 6,
      emoji: s,
      keyword: EXTRA_EMOJI_KEYWORDS[s] || '',
      label: s,
      isQuick: false
    };
  }
  // Fallback untuk keyword bahasa Inggris bebas di picker '+'
  if (/^[a-zA-Z\s]{2,24}$/.test(s) && EMOJI_DEFS) {
    return { slot: 6, emoji: '', keyword: s.toLowerCase(), label: s, isQuick: false };
  }
  return null;
}

function isWaChatNoiseLine(text, y, winRect) {
  const t = String(text || '').trim();
  if (!t || t.length < 2) return true;
  if (/^(?:today|yesterday|hari\s+ini|kemarin|monday|tuesday|wednesday|thursday|friday|saturday|sunday|senin|selasa|rabu|kamis|jumat|sabtu|minggu)$/i.test(t)) return true;
  if (/^\d{1,2}[:.]\d{2}(?:\s*(?:am|pm|w|vv|v))?$/i.test(t)) return true;
  if (/^(?:click here for group info|messages and calls are end-to-end encrypted|only people in this chat|pesan dan panggilan terenkripsi|type a message|ketik pesan)$/i.test(t)) return true;
  // Abaikan bar pesan tersemat (pinned bar) di paling atas chat
  if (y < winRect.y + Math.round(winRect.h * 0.165)) return true;
  // Abaikan area composer paling bawah
  if (y > winRect.y + Math.round(winRect.h * 0.87)) return true;
  return false;
}

function filterWaChatLines(ocrLines, winRect) {
  const minX = winRect.x + Math.round(winRect.w * 0.31);
  return (ocrLines || [])
    .filter((ln) => ln?.rect && ln.rect.centerX >= minX && !isWaChatNoiseLine(ln.text, ln.rect.centerY, winRect))
    .sort((a, b) => a.rect.centerY - b.rect.centerY);
}

/**
 * Cari baris pesan target di panel chat kanan WhatsApp berdasarkan:
 *   - query teks/pengirim ("iyaa", "Madina", "cek lagi")
 *   - ordinal dari bawah (1 = pesan terakhir, 2 = kedua dari bawah, dst.)
 */
function findTargetMessageLine(chatLines, targetQuery = '', fromBottomIndex = 1) {
  if (!Array.isArray(chatLines) || chatLines.length === 0) return null;
  const q = String(targetQuery || '').trim();
  const isGenericLast = !q || /^(?:terakhir|paling\s+bawah|bawah|ini|itu|barusan|tadi|pesan\s+terakhir|chat\s+terakhir|pesan\s+ini|chat\s+ini|last|latest|message)$/i.test(q);

  if (isGenericLast) {
    const idx = Math.max(1, Math.min(chatLines.length, Number(fromBottomIndex) || 1));
    // Prioritaskan baris pesan dari bawah yang bukan timestamp pendek
    const meaningful = chatLines.filter((l) => String(l.text || '').trim().length >= 2);
    if (meaningful.length === 0) return null;
    return meaningful[Math.max(0, meaningful.length - idx)];
  }

  // Cari kecocokan teks / nama pengirim terbaik di panel chat (utamakan baris paling bawah jika seri!)
  const reversed = [...chatLines].reverse();
  const hit = findBestOcrMatch(reversed, q);
  if (hit) return hit;

  // Fallback substring longgar (mis. OCR baca "yaa" dari "iyaa" atau "Madina Ra" dari "Madina Rahma")
  const qNorm = normalizeText(q);
  if (qNorm.length >= 2) {
    const sub = reversed.find((ln) => {
      const lnNorm = normalizeText(ln.text);
      return lnNorm.includes(qNorm) || (qNorm.length >= 4 && lnNorm.length >= 3 && qNorm.includes(lnNorm));
    });
    if (sub) return sub;
  }

  return null;
}

/**
 * Baca & cocokkan item menu konteks WA dari hasil OCR panel kanan.
 */
function parseOpenContextMenu(ocrLines, winRect) {
  const minX = winRect.x + Math.round(winRect.w * 0.30);
  // Abaikan header kontak WA di paling atas (mis. "Message yourself" pada self-chat!)
  const minY = winRect.y + Math.round(winRect.h * 0.13);
  const rawCandidates = [];

  for (const ln of (ocrLines || [])) {
    if (!ln?.rect || ln.rect.centerX < minX || ln.rect.centerY < minY) continue;
    const raw = String(ln.text || '').trim();
    if (!raw || raw.length > 42) continue;

    for (const [key, spec] of Object.entries(MENU_SPECS)) {
      if (spec.rejectRe && spec.rejectRe.test(raw)) continue;
      let hit = false;
      if (spec.isPrefix) {
        hit = spec.labels.some((lbl) => raw.toLowerCase().startsWith(lbl.toLowerCase()));
      } else if (spec.matchRe) {
        hit = spec.matchRe.test(raw);
      } else {
        const low = raw.toLowerCase();
        hit = spec.labels.some((lbl) => low === lbl.toLowerCase() || low.startsWith(lbl.toLowerCase() + ' '));
      }
      if (hit) {
        rawCandidates.push({ key, text: raw, rect: ln.rect, ln });
        break;
      }
    }
  }

  // Saring hanya kolom vertikal popup menu (median X ± 180px) agar teks header/bubble di sisi lain tidak ikut!
  let filtered = rawCandidates;
  if (rawCandidates.length >= 3) {
    const xsAll = rawCandidates.map((c) => c.rect.x).sort((a, b) => a - b);
    const medX = xsAll[Math.floor(xsAll.length / 2)];
    const band = Math.max(140, Math.round(winRect.w * 0.11));
    const clustered = rawCandidates.filter((c) => Math.abs(c.rect.x - medX) <= band);
    if (clustered.length >= 2) filtered = clustered;
  }

  const items = {};
  const matchedLines = [];
  for (const c of filtered) {
    if (items[c.key]) continue;
    items[c.key] = { key: c.key, text: c.text, rect: c.rect };
    matchedLines.push(c.ln);
  }

  // Hitung tinggi baris rata-rata & posisi atas menu untuk mengestimasi bar reaksi & item Pin yang mungkin dilewati OCR
  const ys = matchedLines.map((l) => l.rect.centerY).sort((a, b) => a - b);
  const diffs = [];
  for (let i = 1; i < ys.length; i++) {
    const d = ys[i] - ys[i - 1];
    if (d >= 26 && d <= 80) diffs.push(d);
  }
  diffs.sort((a, b) => a - b);
  const rowH = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)] : Math.max(36, Math.round(winRect.h * 0.047));
  const topY = ys.length > 0 ? ys[0] : 0;
  const xs = matchedLines.map((l) => l.rect.x).sort((a, b) => a - b);
  const menuLeftApprox = xs.length > 0 ? xs[0] - Math.round(rowH * 0.85) : 0;
  const maxRights = matchedLines.map((l) => l.rect.x + l.rect.w).sort((a, b) => b - a);
  const menuRightApprox = maxRights.length > 0 ? maxRights[0] + Math.round(rowH * 1.6) : 0;

  // Inferensikan "Pin" bila OCR melewatkannya tepat di antara Forward dan Ask Meta AI / Star!
  if (!items.pin && items.forward && items.ask_meta_ai) {
    const gap = items.ask_meta_ai.rect.centerY - items.forward.rect.centerY;
    if (gap >= rowH * 1.6 && gap <= rowH * 2.5) {
      const py = Math.round((items.forward.rect.centerY + items.ask_meta_ai.rect.centerY) / 2);
      const px = Math.round((items.forward.rect.centerX + items.ask_meta_ai.rect.centerX) / 2);
      items.pin = {
        key: 'pin',
        text: 'Pin (inferred)',
        inferred: true,
        rect: { x: px - 28, y: py - 14, w: 56, h: 28, centerX: px, centerY: py }
      };
    }
  }

  return {
    isOpen: matchedLines.length >= 2 && Boolean(items.reply || items.copy || items.forward || items.delete || items.star),
    items,
    matchedCount: matchedLines.length,
    rowH,
    topY,
    menuLeftApprox,
    menuRightApprox
  };
}

function estimateReactionBarSlots(menuInfo, winRect) {
  const rowH = menuInfo.rowH || Math.max(36, Math.round(winRect.h * 0.047));
  const step = Math.round(rowH * 0.95);
  const centerY = Math.max(winRect.y + 42, menuInfo.topY - Math.round(rowH * 1.45));
  const isRightSide = menuInfo.menuRightApprox > winRect.x + winRect.w * 0.72;
  const slots = [];
  if (isRightSide) {
    const plusX = Math.min(winRect.x + winRect.w - 42, menuInfo.menuRightApprox - Math.round(step * 0.55));
    for (let i = 0; i < 7; i++) {
      slots.push({ x: Math.round(plusX - (6 - i) * step), y: centerY });
    }
  } else {
    const firstX = Math.max(winRect.x + Math.round(winRect.w * 0.32), menuInfo.menuLeftApprox + Math.round(step * 0.45));
    for (let i = 0; i < 7; i++) {
      slots.push({ x: Math.round(firstX + i * step), y: centerY });
    }
  }
  return { ok: true, estimated: true, step, centerY, slots };
}

async function openMessageMenu(session, msgRect, winRect) {
  // 1) Utamakan RIGHT-CLICK (terbukti membuka menu + 6 reaksi di WA Desktop WebView2 tanpa bergantung chevron kecil!)
  await session.native.clickAt(msgRect.centerX, msgRect.centerY, 'right', 1);

  const rightPane = {
    x: winRect.x + Math.round(winRect.w * 0.30),
    y: winRect.y + Math.round(winRect.h * 0.06),
    w: Math.round(winRect.w * 0.70),
    h: Math.round(winRect.h * 0.90)
  };
  let menu = { isOpen: false, items: {} };
  for (let attempt = 0; attempt < 2; attempt++) {
    await sleep(attempt === 0 ? 180 : 160);
    const ocr = await session.native.scanOcr(rightPane).catch(() => null);
    menu = parseOpenContextMenu(ocr?.lines || [], winRect);
    if (menu.isOpen) return { ok: true, method: 'right-click', menu };
  }

  // 2) Fallback: Hover ke gelembung pesan (munculkan chevron 'v' tersembunyi) lalu klik sudut kanan atas gelembung
  if (typeof session.native.hoverAt === 'function') {
    await session.native.hoverAt(msgRect.centerX, msgRect.centerY);
    await sleep(180);
    const chevronX = Math.min(winRect.x + winRect.w - 30, msgRect.x + msgRect.w + 18);
    const chevronY = msgRect.y + 8;
    await session.native.clickAt(chevronX, chevronY, 'left', 1);
    await sleep(220);
    const ocr = await session.native.scanOcr(rightPane).catch(() => null);
    menu = parseOpenContextMenu(ocr?.lines || [], winRect);
    if (menu.isOpen) return { ok: true, method: 'hover-chevron', menu };
  }

  return { ok: false, menu };
}

/**
 * Eksekusi penuh satu aksi pesan WhatsApp (reply, react, forward, copy, pin, edit, star, select, info, delete, report, ask_meta_ai).
 */
async function executeWaMessageAction(session, action, opts = {}) {
  const fg = await session._getActiveForeground();
  if (!fg || detectProfile(fg).id !== 'whatsapp') {
    return { ok: false, code: 'NOT_WHATSAPP', reply: 'Buka WhatsApp dulu.' };
  }
  const winRect = (fg.rect && fg.rect.w > 120) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1080 };
  const op = String(action.op || '').toLowerCase();

  // SafetyGate: Delete & Report WAJIB minta konfirmasi sebelum menekan menu berbahaya!
  if ((op === 'delete' || op === 'report') && !opts.bypassConfirm && session.safety.confirmationsEnabled) {
    const labelTarget = action.target ? ` "${action.target}"` : ' terakhir';
    const reason = op === 'delete'
      ? `Menghapus pesan${labelTarget} di WhatsApp membutuhkan konfirmasi.`
      : `Melaporkan pesan${labelTarget} di WhatsApp membutuhkan konfirmasi.`;
    const pending = session.safety.createConfirmation(action, reason, { op, target: action.target || 'terakhir' });
    session.logActivity(`Menunggu konfirmasi: ${reason}`, 'confirm', { id: pending.id });
    session.emit('confirmation-needed', pending);
    session.emitState();
    return {
      ok: false,
      needsConfirmation: true,
      confirmation: pending,
      reply: `Perlu konfirmasi. ${op === 'delete' ? 'Hapus' : 'Laporkan'} pesan${labelTarget}? Ya atau batal?`
    };
  }

  // 1) Cek apakah menu konteks SUDAH terbuka di layar (mis. user baru klik panah v sendiri lalu bilang "react love" / "klik reply")
  const rightPane = {
    x: winRect.x + Math.round(winRect.w * 0.30),
    y: winRect.y + Math.round(winRect.h * 0.06),
    w: Math.round(winRect.w * 0.70),
    h: Math.round(winRect.h * 0.90)
  };
  let preOcr = await session.native.scanOcr(rightPane).catch(() => null);
  let menu = parseOpenContextMenu(preOcr?.lines || [], winRect);
  let usedMethod = 'already-open';
  let targetLine = null;

  if (!menu.isOpen) {
    // 2) Cari gelembung pesan target di panel chat kanan
    const chatLines = filterWaChatLines(preOcr?.lines || [], winRect);
    targetLine = findTargetMessageLine(chatLines, action.target || '', action.fromBottomIndex || 1);
    if (!targetLine || !targetLine.rect) {
      return {
        ok: false,
        code: 'MESSAGE_NOT_FOUND',
        reply: action.target ? `Pesan "${action.target}" tidak terlihat.` : 'Tidak ada pesan terlihat.'
      };
    }

    // Pakai keepHome agar awan oranye Living Buddy tidak menutupi emoji bar saat deteksi piksel!
    session.emitCursorTarget(targetLine.rect, String(targetLine.text || 'Pesan').slice(0, 22), { state: 'acting', keepHome: true });
    const opened = await openMessageMenu(session, targetLine.rect, winRect);
    if (!opened.ok) {
      return { ok: false, code: 'MENU_NOT_OPEN', reply: 'Menu pesan gagal terbuka.' };
    }
    menu = opened.menu;
    usedMethod = opened.method;
  }

  // 3A) REACTION (👍 ❤️ 😂 😮 😢 🙏 atau '+' untuk emoji lain!)
  if (op === 'react') {
    const react = resolveReaction(action.emoji || action.reaction || '');
    if (!react) {
      await session.native.pressCombo('escape').catch(() => {});
      return { ok: false, code: 'EMOJI_UNKNOWN', reply: 'Emoji reaksi tidak dikenal.' };
    }

    // Cari posisi 7 slot bar reaksi menggunakan detector warna piksel (dengan fallback geometri!)
    const regionBottom = Math.max(winRect.y + 60, menu.topY - 22);
    const regionTop = Math.max(winRect.y + 30, menu.topY - Math.round(menu.rowH * 2.8));
    const regionLeft = Math.max(winRect.x + Math.round(winRect.w * 0.30), menu.menuLeftApprox - Math.round(menu.rowH * 4.5));
    const regionRight = Math.min(winRect.x + winRect.w - 10, menu.menuRightApprox + Math.round(menu.rowH * 3.2));
    const scanRegionAbove = {
      x: regionLeft,
      y: regionTop,
      w: Math.max(260, regionRight - regionLeft),
      h: Math.max(60, regionBottom - regionTop)
    };
    let bar = typeof session.native.findReactionBar === 'function'
      ? await session.native.findReactionBar(scanRegionAbove).catch(() => null)
      : null;

    // Bila bar berada di BAWAH menu (saat pesan sangat dekat tepi atas jendela)
    if ((!bar || !bar.ok) && typeof session.native.findReactionBar === 'function') {
      const scanBelow = {
        x: scanRegionAbove.x,
        y: Math.min(winRect.y + winRect.h - 140, menu.topY + Math.round(menu.rowH * 4)),
        w: scanRegionAbove.w,
        h: Math.max(90, Math.round(winRect.h * 0.25))
      };
      bar = await session.native.findReactionBar(scanBelow).catch(() => null);
    }

    const barError = (!bar || !bar.ok) ? (bar?.error || 'no-bar') : '';
    if (!bar || !bar.ok || !Array.isArray(bar.slots) || bar.slots.length < 7) {
      bar = estimateReactionBarSlots(menu, winRect);
    }

    const pt = bar.slots[Math.min(6, Math.max(0, react.slot))];
    const slotRect = { x: pt.x - 18, y: pt.y - 18, w: 36, h: 36, centerX: pt.x, centerY: pt.y };
    // Klik DULU sebelum memindahkan awan oranye agar pointer tidak terhalang overlay!
    const clickRes = await session.native.clickAt(pt.x, pt.y, 'left', 1);
    session.emitCursorTarget(slotRect, `React ${react.emoji || react.label}`, { state: 'acting' });

    // Jika emoji di luar 6 slot cepat -> klik '+' lalu cari keyword di emoji picker WA!
    if (!react.isQuick && clickRes && clickRes.ok) {
      await sleep(320);
      const q = react.keyword || react.emoji;
      if (q) {
        await session.native.typeText(q, 10).catch(() => {});
        await sleep(320);
        // Tekan Down lalu Enter atau klik emoji pertama di bawah search
        const pickerOcr = await session.native.scanOcr(rightPane).catch(() => null);
        const searchLine = (pickerOcr?.lines || []).find((l) => /search|cari/i.test(String(l?.text || '')) && l.rect);
        if (searchLine) {
          const ex = searchLine.rect.x + 28;
          const ey = searchLine.rect.y + searchLine.rect.h + 58;
          await session.native.clickAt(ex, ey, 'left', 1);
        } else {
          await session.native.pressCombo('return');
        }
      }
      return {
        ok: true,
        op: 'react',
        method: usedMethod,
        emoji: react.emoji || react.label,
        usedPicker: true,
        detectedBar: !bar.estimated,
        reply: `React ${react.emoji || react.label}`
      };
    }

    return {
      ok: Boolean(clickRes && clickRes.ok),
      op: 'react',
      method: usedMethod,
      emoji: react.emoji,
      slot: react.slot,
      detectedBar: !bar.estimated,
      clickedPt: pt,
      menuTopY: menu.topY,
      barError,
      reply: clickRes && clickRes.ok ? `React ${react.emoji}` : 'Gagal react.'
    };
  }

  // 3B) Item menu standar (Reply, Reply privately, Message sender, Copy, Forward, Pin, Edit, Ask Meta AI, Star, Select, Report, Delete, Info)
  const item = menu.items[op];
  if (!item || !item.rect) {
    await session.native.pressCombo('escape').catch(() => {});
    const msg = op === 'edit'
      ? 'Pesan ini tidak bisa diedit.'
      : `Menu "${MENU_SPECS[op]?.label || op}" tidak tersedia.`;
    return { ok: false, code: 'MENU_ITEM_NOT_FOUND', method: usedMethod, reply: msg };
  }

  session.emitCursorTarget(item.rect, MENU_SPECS[op]?.label || op, { state: 'acting' });
  const clickRes = await session.native.clickAt(item.rect.centerX, item.rect.centerY, 'left', 1);
  if (!clickRes || !clickRes.ok) {
    return { ok: false, code: 'CLICK_FAILED', reply: 'Gagal mengklik menu.' };
  }

  // Pasca-aksi khusus agar pengalaman pengguna super mulus!
  if (op === 'reply') {
    await sleep(180);
    if (action.text) {
      await session.native.typeText(action.text, 8, { shiftEnterNewline: true });
      if (action.send) {
        await sleep(100);
        await session.native.pressCombo('return');
        return { ok: true, op, method: usedMethod, sent: true, reply: 'Selesai.' };
      }
      return { ok: true, op, method: usedMethod, typed: action.text, reply: 'Balasan siap.' };
    }
    // Tanpa teks awal -> otomatis masuk mode dikte berkelanjutan agar user bisa langsung ngomong balasannya!
    if (session.dictation) {
      session.dictation.start({
        hwnd: fg.hwnd || 0,
        processName: fg.processName || '',
        windowTitle: fg.windowTitle || '',
        profileId: 'whatsapp',
        isWa: true,
        isMediaPreview: false
      });
      session._emitDictationState('Menulis…');
    }
    return { ok: true, op, method: usedMethod, dictating: true, silent: true, reply: 'Menulis…' };
  }

  if (op === 'edit') {
    await sleep(200);
    if (action.text) {
      await session.native.pressCombo('ctrl+a');
      await sleep(40);
      await session.native.pressCombo('backspace');
      await sleep(40);
      await session.native.typeText(action.text, 8, { shiftEnterNewline: true });
      if (action.send) {
        await sleep(100);
        await session.native.pressCombo('return');
        return { ok: true, op, method: usedMethod, sent: true, reply: 'Selesai.' };
      }
      return { ok: true, op, method: usedMethod, typed: action.text, reply: 'Edit siap.' };
    }
    if (session.dictation) {
      session.dictation.start({
        hwnd: fg.hwnd || 0,
        processName: fg.processName || '',
        windowTitle: fg.windowTitle || '',
        profileId: 'whatsapp',
        isWa: true,
        isMediaPreview: false
      });
      session._emitDictationState('Menulis…');
    }
    return { ok: true, op, method: usedMethod, dictating: true, silent: true, reply: 'Menulis…' };
  }

  if (op === 'delete') {
    await sleep(280);
    // Cek dialog lanjutan WA: "Delete for me" / "Delete for everyone"
    if (action.deleteScope === 'everyone' || action.deleteScope === 'me') {
      const dlgOcr = await session.native.scanOcr(winRect).catch(() => null);
      const targetPhrase = action.deleteScope === 'everyone'
        ? ['Delete for everyone', 'Hapus untuk semua orang', 'Hapus untuk semua']
        : ['Delete for me', 'Hapus untuk saya'];
      const hit = findBestOcrMatch(dlgOcr?.lines || [], targetPhrase[0], targetPhrase.slice(1));
      if (hit && hit.rect) {
        await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
        return { ok: true, op, method: usedMethod, scope: action.deleteScope, reply: 'Selesai.' };
      }
    }
    return { ok: true, op, method: usedMethod, awaitScope: true, reply: 'Pilih hapus untuk saya/semua.' };
  }

  return {
    ok: true,
    op,
    method: usedMethod,
    target: targetLine ? String(targetLine.text || '').slice(0, 40) : '',
    reply: 'Selesai.'
  };
}

module.exports = {
  executeWaMessageAction,
  findTargetMessageLine,
  filterWaChatLines,
  parseOpenContextMenu,
  estimateReactionBarSlots,
  resolveReaction,
  openMessageMenu,
  QUICK_REACTIONS,
  MENU_SPECS
};
