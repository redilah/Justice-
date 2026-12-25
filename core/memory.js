/**
 * Justice King v2.0 — Memori Persisten Jangka Panjang (data/memory.md)
 * Terpisah dari rule file GEMINI.md agar tidak memakan kuota rule Antigravity.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');

const SECTION_HEADER = '## 4. Catatan Memori & Fakta yang Dipelajari (User Memories)';

let _memCache = { filePath: '', mtimeMs: -1, size: -1, raw: '', entries: null };

function invalidateCache() {
  _memCache = { filePath: '', mtimeMs: -1, size: -1, raw: '', entries: null };
}

function readRaw() {
  try {
    const fp = config.MEMORY_FILE;
    if (!fp || !fs.existsSync(fp)) {
      invalidateCache();
      return '';
    }
    const st = fs.statSync(fp);
    if (_memCache.filePath === fp && _memCache.mtimeMs === st.mtimeMs && _memCache.size === st.size) {
      return _memCache.raw;
    }
    const raw = fs.readFileSync(fp, 'utf8');
    _memCache = { filePath: fp, mtimeMs: st.mtimeMs, size: st.size, raw, entries: null };
    return raw;
  } catch (err) {
    if (process.env.DEBUG_JUSTICE) console.warn('[Memory] Gagal baca memori:', err.message);
  }
  return '';
}

function listEntries() {
  const raw = readRaw();
  if (!raw) return [];
  if (Array.isArray(_memCache.entries) && _memCache.filePath === config.MEMORY_FILE) {
    return _memCache.entries;
  }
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
  _memCache.entries = entries;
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
    fs.mkdirSync(path.dirname(config.MEMORY_FILE), { recursive: true });
    fs.writeFileSync(config.MEMORY_FILE, raw, 'utf8');
    invalidateCache();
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
    invalidateCache();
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
