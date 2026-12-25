'use strict';
const fs = require('fs');
const path = require('path');

const file = path.resolve(__dirname, '..', 'data', 'wa_contacts.json');
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const bioNoise = /(?:all\s+is\s+well|god\s+is\s+good|tuhan\s+memberkati|tetap\s+semangat|jangan\s+lupa|semoga\s+bahagia|bismillah|alhamdulillah|grateful|blessed|stay\s+strong|be\s+kind|trust\s+in|still\s+learning|just\s+be|no\s+calls|only\s+urgent|on\s+vacation|in\s+a\s+meeting|at\s+home|sedang\s+di|lagi\s+di|selalu\s+bersyukur|tidak\s+ada\s+yang\s+mustahil|keep\s+moving|never\s+give\s+up|work\s+hard|dream\s+big|focus\s+on|enjoy\s+your|live\s+laugh|positive\s+vibes|hidup\s+adalah|cintai\s+dirimu|terima\s+kasih|thank\s+you)/i;

const cleanList = (arr) => arr.filter((n) => {
  const s = String(n || '').trim();
  if (s.length < 2 || s.length > 42) return false;
  if (bioNoise.test(s)) return false;
  if (/^[0-9\s\-+.,_]+$/.test(s)) return false;
  return true;
});

const saved = cleanList(raw.savedContacts || []);
const recent = cleanList(raw.recentChats || []);
const seen = new Set();
const contacts = [];
for (const n of saved) {
  const k = n.toLowerCase();
  if (!seen.has(k)) { seen.add(k); contacts.push({ name: n, source: 'contact' }); }
}
for (const n of recent) {
  const k = n.toLowerCase();
  if (!seen.has(k)) { seen.add(k); contacts.push({ name: n, source: 'chat_or_group' }); }
}

fs.writeFileSync(file, JSON.stringify({
  updatedAt: raw.updatedAt,
  savedContactsCount: saved.length,
  recentChatsCount: recent.length,
  total: contacts.length,
  savedContacts: saved,
  recentChats: recent,
  contacts
}, null, 2), 'utf8');

const extraRecent = recent.filter((n) => !saved.some((s) => s.toLowerCase() === n.toLowerCase()));
const md = [
  '# Daftar Kontak & Grup WhatsApp Terdaftar (Lokal)',
  '',
  '> [!NOTE]',
  '> Dipindai **100% lokal** lewat `Windows.Media.Ocr` dari panel **New chat (`+`)** dan daftar **Chats** WhatsApp Desktop.',
  '> Data asli disimpan di `data/wa_contacts.json` (**masuk `.gitignore`**, tidak pernah di-commit ke Git atau dikirim ke Cloud).',
  '> Modul [`core/waContacts.js`](file:///c:/Users/GC/Desktop/Justice%20King/core/waContacts.js) otomatis dipakai oleh `resolveWaContact()` di [`core/grammar.js`](file:///c:/Users/GC/Desktop/Justice%20King/core/grammar.js) dengan toleransi typo fonetik Whisper.',
  '',
  '## Ringkasan',
  `- **Kontak tersimpan (\`New chat\` A–Z)**: \`${saved.length}\` entri`,
  `- **Chat / Grup terbaru (\`Chats\`)**: \`${recent.length}\` entri`,
  `- **Total nama unik terdaftar**: **\`${contacts.length}\`**`,
  '',
  '## Daftar Kontak Tersimpan (A–Z)',
  ...saved.map((n, i) => `${i + 1}. ${n}`),
  '',
  '## Chat / Grup Terbaru Tambahan',
  ...extraRecent.map((n, i) => `${i + 1}. ${n}`),
  '',
  '> [!TIP]',
  '> Jika ada kontak baru nanti, jalankan ulang `node scripts/scan_wa_contacts.js` agar `data/wa_contacts.json` ikut terbarui otomatis tanpa restart.'
].join('\n');

const artPath = 'C:/Users/GC/.gemini/antigravity/brain/e68be1aa-b653-4d0f-a1f2-b42acec6e937/daftar_kontak_wa.md';
fs.writeFileSync(artPath, md, 'utf8');
console.log('SAVED_CLEAN:', saved.length, 'RECENT_CLEAN:', recent.length, 'TOTAL:', contacts.length);
console.log('FIRST_3:', saved.slice(0, 3), 'LAST_3:', saved.slice(-3));
