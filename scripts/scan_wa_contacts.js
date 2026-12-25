/**
 * Pemindai daftar nama kontak tersimpan di WhatsApp Desktop (100% lokal via Windows.Media.Ocr).
 * - Membuka panel "New chat" (+), scroll bertahap sampai akhir daftar, lalu tutup kembali (Esc).
 * - Juga memindai nama chat/grup di panel kiri utama "Chats" (tanpa membaca isi pesan).
 * - Menyimpan hasil ke `data/wa_contacts.json` (gitignored, zero-leak!).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { NativeHost } = require('../core/nativeHost');

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

const NOISE_RE = /^(?:chats?|all|unread(?:\s+\d+)?|favourites?|favorites?|groups?|search.*|new\s+(?:chat|group|contact|community|call|list)|frequently\s+contacted|contacts\s+on\s+whatsapp|invite\s+to\s+whatsapp|whatsapp|message\s+yourself|archived|status|calls?|channels?|communities|yesterday|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|loading.*|available|busy|urgent\s+calls\s+only|at\s+school|at\s+work|at\s+the\s+movies|battery\s+about\s+to\s+die|baterai\s+hampir\s+habis|sedang\s+tidur|panggilan\s+mendesak.*|hai,?\s+saya\s+menggunakan.*|hey\s+there!.*|can't\s+talk.*|sleeping|sibuk|ada|typing.*|sticker|photo|video|audio|gif|document|deleted|missed\s+voice\s+call|voice\s+message|you\s+reacted.*|lagi\s+lari|doesn'?t\s+care|ikhlas\s+dan.*|good\s+things\s+take\s+time|carpe\s+diem|waktu\s+tuhan.*|allah\s+sudah\s+cukup.*|ok(?:ee)?\s+mas|di\s+mana|nanti\s+aja.*|lup+a+|pala\s+w\s+pusing.*|nemberepot|red|events?)$/i;

function isValidContactName(raw) {
  const s = String(raw || '')
    .replace(/^[^a-zA-Z0-9@+]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length < 2 || s.length > 48) return false;
  if (/^[a-zA-Z]$/.test(s)) return false; // Huruf indeks A..Z
  if (/^\d{1,2}[:.]\d{2}(?:\s*[ap]m)?$/i.test(s)) return false; // Jam
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(s)) return false; // Tanggal
  if (/^\+?\d[\d\s\-()]{5,}$/.test(s)) return false; // Nomor belum disimpan
  if (/^\d+$/.test(s)) return false; // Badge angka
  if (/(?:https?:\/\/|www\.|@gmail\.com|@all\b)/i.test(s)) return false;
  if (NOISE_RE.test(s)) return false;
  // Buang baris pratinjau pesan (biasanya diawali kutipan/simbol centang/titik dua/kalimat panjang)
  if (/^[✓✔•….,:;!?'"/\\|<>]/.test(String(raw || '').trim())) return false;
  if (/^(?:[uUoOvV][/\\]?\s+(?:photo|sticker|video|audio|iya|lya))/i.test(s)) return false;
  if (/(?:\.{3}|…)$/.test(s)) return false; // Potongan bio/pesan terpotong "..."
  if (s.includes(': ')) return false;
  if (s.split(' ').length > 5) return false;
  if (!/[a-zA-Z]/.test(s)) return false;
  return true;
}

function cleanName(raw) {
  return String(raw || '')
    .replace(/^[^a-zA-Z0-9@]+/, '')
    .replace(/\s+(?:\d{1,2}[:.]\d{2}(?:\s*[ap]m)?|yesterday|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}\/\d{1,2}\/\d{2,4})$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Ambil HANYA baris nama (buang baris deskripsi/status tepat di bawah nama berdasarkan ukuran huruf & celah vertikal).
function extractNameLinesFromOcr(lines, winRect, isNewChatDrawer) {
  const minX = winRect.x + Math.round(winRect.w * 0.045);
  const maxX = winRect.x + Math.round(winRect.w * 0.34);
  const minY = winRect.y + Math.round(winRect.h * (isNewChatDrawer ? 0.22 : 0.20));
  const maxY = winRect.y + Math.round(winRect.h * 0.96);

  const filtered = (lines || [])
    .filter((ln) => ln?.rect && ln.rect.centerX >= minX && ln.rect.centerX <= maxX && ln.rect.centerY >= minY && ln.rect.centerY <= maxY)
    .sort((a, b) => a.rect.y - b.rect.y);

  const names = [];
  let lastPickedY = -999;
  for (const ln of filtered) {
    const raw = String(ln.text || '').trim();
    // Skip status/bio/subtitle baris ke-2 yang menempel rapat di bawah nama (jarak vertikal < 34px)
    if (ln.rect.y - lastPickedY < 34 && lastPickedY > 0) continue;
    // Skip timestamp di sisi kanan panel kiri
    if (ln.rect.x > winRect.x + Math.round(winRect.w * 0.265)) continue;
    const cleaned = cleanName(raw);
    if (!isValidContactName(cleaned)) continue;
    // Skip header section seperti "Frequently contacted", "Contacts on WhatsApp", atau "A".."Z"
    if (/^(?:contacts?\s+on|frequently|all\s+contacts|daftar\s+kontak)/i.test(cleaned)) continue;
    names.push(cleaned);
    lastPickedY = ln.rect.y;
  }
  return names;
}

async function scanPane(native, waHwnd, winRect, label, isNewChatDrawer, maxScrolls = 28) {
  const seen = new Set();
  const list = [];
  const leftRegion = {
    x: winRect.x + Math.round(winRect.w * 0.04),
    y: winRect.y + Math.round(winRect.h * 0.14),
    w: Math.round(winRect.w * 0.30),
    h: Math.round(winRect.h * 0.84)
  };
  const scrollX = winRect.x + Math.round(winRect.w * 0.20);
  const scrollY = winRect.y + Math.round(winRect.h * 0.56);

  let idleRounds = 0;
  for (let i = 0; i < maxScrolls; i++) {
    const fg = await native.getForeground().catch(() => null);
    if (!fg || Number(fg.hwnd) !== waHwnd) {
      console.log(`[ABORT] ${label} step ${i}: fokus berpindah`);
      break;
    }
    const ocr = await native.scanOcr(leftRegion).catch(() => null);
    const found = ocr?.ok ? extractNameLinesFromOcr(ocr.lines, winRect, isNewChatDrawer) : [];
    let added = 0;
    for (const nm of found) {
      const k = nm.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        list.push(nm);
        added++;
      }
    }
    if (added === 0) {
      idleRounds++;
      if (idleRounds >= 2) break;
    } else {
      idleRounds = 0;
    }
    await native.scroll(-620, scrollX, scrollY);
    await sleep(420);
  }
  return list;
}

async function main() {
  const native = new NativeHost();
  let waHwnd = 0;
  let waWasMin = false;
  try {
    await native.ensureStarted();
    const wins = await native.listWindows();
    const waWin = (wins.windows || []).find((w) => /whatsapp/i.test(w.processName || w.windowTitle || ''));
    if (waWin) {
      waHwnd = Number(waWin.hwnd);
      waWasMin = Boolean(waWin.minimized);
    }
    const foc = await native.windowControl('focus', { processNames: ['WhatsApp.Root', 'WhatsApp'], titleKeywords: ['whatsapp'] });
    if (!foc?.ok) throw new Error('WhatsApp Desktop belum terbuka.');
    waHwnd = Number(foc.hwnd);
    await sleep(900);
    const fg = await native.getForeground();
    if (!fg || Number(fg.hwnd) !== waHwnd) throw new Error('Fokus bukan WhatsApp.');
    const winRect = fg.rect;

    // 1) Pastikan tab Chats aktif (klik ikon Chats paling atas di navRail: rx=0.022, ry=0.105)
    await native.clickAt(Math.round(winRect.x + winRect.w * 0.022), Math.round(winRect.y + winRect.h * 0.105), 'left', 1);
    await sleep(450);

    // 2) Buka panel "New chat" (tombol hijau '+' di kanan atas panel kiri) untuk mengambil SEMUA kontak tersimpan A-Z!
    const snap = await native.snapshotUia({ hwnd: waHwnd, interactiveOnly: true, maxElements: 120 }).catch(() => null);
    const newChatBtn = (snap?.elements || []).find((e) => e.rect && /^(?:new\s+chat|chat\s+baru)$/i.test(String(e.name || '').trim()));
    if (newChatBtn) {
      await native.clickAt(newChatBtn.rect.centerX, newChatBtn.rect.centerY, 'left', 1);
      console.log('OPENED_NEW_CHAT: uia');
    } else {
      // Fallback tombol hijau '+' di header panel kiri WA Desktop
      await native.clickAt(Math.round(winRect.x + winRect.w * 0.292), Math.round(winRect.y + winRect.h * 0.092), 'left', 1);
      console.log('OPENED_NEW_CHAT: header-plus');
    }
    await sleep(800);

    const savedContacts = await scanPane(native, waHwnd, winRect, 'NewChatContacts', true, 95);
    console.log('SAVED_CONTACTS_COUNT:', savedContacts.length);

    // Tutup panel New chat dengan Escape agar kembali bersih ke Chats
    await native.pressCombo('escape');
    await sleep(450);

    // 3) Pindai juga daftar chat/grup utama yang aktif (sering dipakai user untuk kirim file!)
    const recentChats = await scanPane(native, waHwnd, winRect, 'RecentChats', false, 6);
    console.log('RECENT_CHATS_COUNT:', recentChats.length);

    // Gabungkan unik (pertahankan urutan: savedContacts dulu lalu recentChats/groups)
    const mergedMap = new Map();
    for (const name of savedContacts) {
      const k = name.toLowerCase();
      if (!mergedMap.has(k)) mergedMap.set(k, { name, source: 'contact' });
    }
    for (const name of recentChats) {
      const k = name.toLowerCase();
      if (!mergedMap.has(k)) mergedMap.set(k, { name, source: 'chat_or_group' });
    }
    const merged = Array.from(mergedMap.values());

    const dataDir = path.resolve(__dirname, '..', 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const outFile = path.join(dataDir, 'wa_contacts.json');
    fs.writeFileSync(outFile, JSON.stringify({
      updatedAt: new Date().toISOString(),
      savedContactsCount: savedContacts.length,
      recentChatsCount: recentChats.length,
      total: merged.length,
      savedContacts,
      recentChats,
      contacts: merged
    }, null, 2), 'utf8');

    console.log('SAVED_FILE:', outFile);
    console.log('TOTAL_UNIQUE:', merged.length);
  } finally {
    if (waHwnd && waWasMin) {
      await native.windowControl('minimize', { hwnd: waHwnd }).catch(() => null);
    }
    await native.shutdown().catch(() => {});
  }
}

main().catch((e) => { console.error('SCAN_ERR:', e.message); process.exit(1); });
