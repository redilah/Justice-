/**
 * Justice King v2.0 — Memori Persisten Jangka Panjang (gemini.md)
 * Bersih, deterministik, aman, dan tetap kompatibel dengan format file gemini.md sebelumnya.
 */
'use strict';

const fs = require('fs');
const config = require('../config');

const SECTION_HEADER = '## 4. Catatan Memori & Fakta yang Dipelajari (User Memories)';

function readRaw() {
  try {
    if (fs.existsSync(config.MEMORY_FILE)) {
      return fs.readFileSync(config.MEMORY_FILE, 'utf8');
    }
  } catch (_) {}
  return '';
}

function listEntries() {
  const raw = readRaw();
  if (!raw) return [];
  const entries = [];
  const lines = raw.split(/\r?\n/);
  let inSection = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('## ')) {
      inSection = line.includes('Catatan Memori');
      continue;
    }
    if (!inSection || !line.startsWith('- ')) continue;

    const match = line.match(/^-\s*\[([^\]]+)\]\s*(?:\((\d{4}-\d{2}-\d{2})\)\s*)?(.*)$/);
    if (match) {
      entries.push({
        id: `mem_${i}`,
        lineIndex: i,
        category: match[1].trim(),
        date: match[2] || '',
        text: match[3].trim()
      });
    } else {
      entries.push({
        id: `mem_${i}`,
        lineIndex: i,
        category: 'Preferensi',
        date: '',
        text: line.slice(2).trim()
      });
    }
  }
  return entries;
}

function saveEntry(category, text) {
  const cleanText = String(text || '').replace(/[\r\n]+/g, ' ').trim();
  if (!cleanText) {
    return { success: false, error: 'Isi memori kosong.' };
  }
  const cleanCategory = String(category || 'Memori').replace(/[\[\]\r\n]+/g, '').trim() || 'Memori';
  const dateStr = new Date().toISOString().split('T')[0];
  const entryLine = `- [${cleanCategory}] (${dateStr}) ${cleanText}`;

  try {
    let raw = readRaw();
    if (raw.includes(SECTION_HEADER)) {
      raw = raw.replace(SECTION_HEADER, `${SECTION_HEADER}\n${entryLine}`);
    } else {
      raw = `${raw.trimEnd()}\n\n${SECTION_HEADER}\n${entryLine}\n`;
    }
    fs.writeFileSync(config.MEMORY_FILE, raw, 'utf8');
    return { success: true, entry: { category: cleanCategory, date: dateStr, text: cleanText } };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

function searchEntries(query) {
  const q = String(query || '').toLowerCase().trim();
  const all = listEntries();
  if (!q) return all;
  return all.filter(
    (item) => item.text.toLowerCase().includes(q) || item.category.toLowerCase().includes(q)
  );
}

function deleteEntryByText(target) {
  const needle = String(target || '').trim();
  if (!needle) return { success: false, error: 'Teks target kosong.' };
  try {
    const raw = readRaw();
    if (!raw) return { success: false, error: 'File memori tidak ditemukan.' };
    const lines = raw.split(/\r?\n/);
    const idx = lines.findIndex((l) => l.trim().startsWith('- ') && l.includes(needle));
    if (idx === -1) return { success: false, error: 'Entri tidak ditemukan.' };
    lines.splice(idx, 1);
    fs.writeFileSync(config.MEMORY_FILE, lines.join('\n'), 'utf8');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

module.exports = {
  readRaw,
  listEntries,
  saveEntry,
  searchEntries,
  deleteEntryByText
};
