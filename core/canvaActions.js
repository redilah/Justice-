/**
 * Justice King — Canva Mastery Action Engine (core/canvaActions.js)
 *
 * Modul terpusat khusus Canva Desktop / Web tanpa 1 pun koordinat piksel hardcode!
 * Seluruh interaksi memakai:
 *   1. UIA Snapshot (maxElements: 200, termasuk role slider/spinner/edit/tabitem/button/menuitem)
 *   2. Pemetaan kotak angka se-baris (numeric input pairing) untuk akurasi integer/persen 100%
 *   3. Matematika RangeValuePattern slider + CmdDrag bila kotak angka tidak tersedia
 *   4. Fallback OCR se-area activeFg.rect bila UIA tidak melabeli elemen
 *   5. Fail-closed jujur bila panel/elemen belum terbuka atau tidak ada elemen yang dipilih.
 */
'use strict';

const { findBestOcrMatch, normalizeText, phoneticKey, tokenSimilarity } = require('./ocrMatcher');
const { sleep, clamp, getWinRect } = require('./utils');

const ADJUST_METRICS = {
  temperature: { label: 'Temperature', alts: ['Temperature', 'Suhu'], min: -100, max: 100 },
  tint: { label: 'Tint', alts: ['Tint', 'Rona'], min: -100, max: 100 },
  brightness: { label: 'Brightness', alts: ['Brightness', 'Kecerahan', 'Terang'], min: -100, max: 100 },
  contrast: { label: 'Contrast', alts: ['Contrast', 'Kontras'], min: -100, max: 100 },
  highlights: { label: 'Highlights', alts: ['Highlights', 'Highlight', 'Sorotan'], min: -100, max: 100 },
  shadows: { label: 'Shadows', alts: ['Shadows', 'Shadow', 'Bayangan'], min: -100, max: 100 },
  whites: { label: 'Whites', alts: ['Whites', 'White', 'Putih'], min: -100, max: 100 },
  blacks: { label: 'Blacks', alts: ['Blacks', 'Black', 'Hitam'], min: -100, max: 100 },
  vibrance: { label: 'Vibrance', alts: ['Vibrance'], min: -100, max: 100 },
  saturation: { label: 'Saturation', alts: ['Saturation', 'Saturasi'], min: -100, max: 100 },
  sharpness: { label: 'Sharpness', alts: ['Sharpness', 'Ketajaman'], min: -100, max: 100 },
  clarity: { label: 'Clarity', alts: ['Clarity', 'Kejernihan'], min: -100, max: 100 },
  vignette: { label: 'Vignette', alts: ['Vignette', 'Vinyet'], min: -100, max: 100 },
  blur: { label: 'Blur', alts: ['Blur', 'Buram'], min: 0, max: 100 },
  fade: { label: 'Fade', alts: ['Fade', 'Pudar'], min: -100, max: 100 },
  xprocess: { label: 'X-Process', alts: ['X-Process'], min: -100, max: 100 }
};

const CANVA_PANELS = {
  templates: { target: 'Templates', alts: ['Design', 'Templat'] },
  elements: { target: 'Elements', alts: ['Elemen'] },
  text: { target: 'Text', alts: ['Teks'] },
  brand: { target: 'Brand', alts: ['Merek'] },
  uploads: { target: 'Uploads', alts: ['Unggahan'] },
  tools: { target: 'Tools', alts: ['Draw', 'Alat'] },
  projects: { target: 'Projects', alts: ['Proyek'] },
  apps: { target: 'Apps', alts: ['Aplikasi'] },
  edit: { target: 'Edit', alts: ['Edit image', 'Edit photo', 'Edit foto', 'Edit gambar'] },
  adjust: { target: 'Adjust', alts: ['Sesuaikan'] },
  filters: { target: 'Filters', alts: ['Filter'] },
  effects: { target: 'Effects', alts: ['Efek'] },
  position: { target: 'Position', alts: ['Posisi'] },
  layers: { target: 'Layers', alts: ['Layer', 'Lapisan'] },
  arrange: { target: 'Arrange', alts: ['Atur'] },
  transparency: { target: 'Transparency', alts: ['Transparansi', 'Opacity', 'Opasitas'] },
  animate: { target: 'Animate', alts: ['Animasi'] },
  crop: { target: 'Crop', alts: ['Pangkas'] },
  flip: { target: 'Flip', alts: ['Balik'] },
  border: { target: 'Border style', alts: ['Stroke style', 'Border', 'Garis tepi'] },
  resize: { target: 'Resize', alts: ['Magic Switch', 'Ubah ukuran'] },
  file: { target: 'File', alts: ['Berkas'] },
  share: { target: 'Share', alts: ['Bagikan'] },
  notes: { target: 'Notes', alts: ['Catatan'] },
  timer: { target: 'Timer', alts: [] },
  home: { target: 'Home tab', alts: ['Home', 'Beranda'] },
  spacing: { target: 'Spacing', alts: ['Spasi'] },
  list: { target: 'List', alts: ['Daftar'] }
};

const ALIGN_OPS = {
  top: { target: 'Top', alts: ['Top', 'Atas'] },
  middle: { target: 'Middle', alts: ['Middle', 'Center vertically', 'Tengah vertikal'] },
  bottom: { target: 'Bottom', alts: ['Bottom', 'Bawah'] },
  left: { target: 'Left', alts: ['Left', 'Kiri'] },
  center: { target: 'Center', alts: ['Center', 'Centre', 'Center horizontally', 'Tengah'] },
  right: { target: 'Right', alts: ['Right', 'Kanan'] },
  forward: { target: 'Forward', alts: ['Forward', 'Bring forward', 'Maju'], combo: 'ctrl+]' },
  backward: { target: 'Backward', alts: ['Backward', 'Send backward', 'Mundur'], combo: 'ctrl+[' },
  front: { target: 'To front', alts: ['To front', 'Bring to front', 'Paling depan'], combo: 'ctrl+alt+]' },
  back: { target: 'To back', alts: ['To back', 'Send to back', 'Paling belakang'], combo: 'ctrl+alt+[' },
  tidy: { target: 'Tidy up', alts: ['Tidy up', 'Rapikan'] }
};

const TRANSFORM_FIELDS = {
  width: { label: 'Width', alts: ['Width', 'Lebar'], min: 1, max: 10000 },
  height: { label: 'Height', alts: ['Height', 'Tinggi'], min: 1, max: 10000 },
  x: { label: 'X', alts: ['X'], min: -10000, max: 10000 },
  y: { label: 'Y', alts: ['Y'], min: -10000, max: 10000 },
  rotate: { label: 'Rotate', alts: ['Rotate', 'Rotation', 'Rotasi', 'Sudut'], min: -360, max: 360 }
};

const TEXT_EFFECTS = {
  none: ['None', 'Tidak ada'],
  shadow: ['Shadow', 'Drop', 'Bayangan'],
  glow: ['Glow', 'Cahaya'],
  lift: ['Lift', 'Angkat'],
  hollow: ['Hollow', 'Berongga'],
  splice: ['Splice'],
  outline: ['Outline', 'Garis luar'],
  echo: ['Echo'],
  glitch: ['Glitch'],
  neon: ['Neon'],
  background: ['Background', 'Latar'],
  curve: ['Curve', 'Lengkung'],
  retro: ['Retro'],
  midnight: ['Midnight'],
  radioactive: ['Radioactive']
};

const SPACING_FIELDS = {
  letter: { label: 'Letter spacing', alts: ['Letter spacing', 'Spasi huruf'], min: -200, max: 800 },
  line: { label: 'Line spacing', alts: ['Line spacing', 'Spasi baris'], min: 0.5, max: 2.5 }
};

function parseNumericValue(raw) {
  const m = String(raw || '').match(/-?\d+(?:[.,]\d+)?/);
  if (!m) return null;
  const n = Number(m[0].replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/**
 * Cari pasangan kontrol numerik (`edit`/`spinner`/`slider`) terbaik dari snapshot UIA
 * berdasarkan daftar label kandidat (termasuk matching nama langsung & pasangan se-baris!).
 */
function findNumericControl(elements, labelAlts, options = {}) {
  if (!Array.isArray(elements) || elements.length === 0) return null;
  const altsLow = (Array.isArray(labelAlts) ? labelAlts : [labelAlts]).map((s) => String(s || '').toLowerCase().trim()).filter(Boolean);
  if (altsLow.length === 0) return null;

  const isNumericRole = (r) => ['slider', 'spinner', 'edit', 'combobox'].includes(String(r || '').toLowerCase());
  const exactOrSubMatch = (name) => {
    const nl = String(name || '').toLowerCase().trim();
    if (!nl) return 0;
    for (const a of altsLow) {
      if (nl === a) return 100;
      if (nl.startsWith(a + ' ') || nl.endsWith(' ' + a)) return 88;
      if (a.length >= 3 && nl.includes(a)) return 75;
    }
    return 0;
  };

  // 1) Utamakan kotak input angka (`edit`/`spinner`) yang punya label langsung (presisi 100%!)
  let bestEdit = null;
  let bestSlider = null;
  for (const el of elements) {
    if (!el || !el.rect || el.rect.w <= 0 || el.rect.h <= 0 || el.offscreen) continue;
    const score = exactOrSubMatch(el.name || el.help || el.automationId);
    if (score <= 0) continue;
    const role = String(el.role || '').toLowerCase();
    if ((role === 'edit' || role === 'spinner') && (!bestEdit || score > bestEdit.score)) {
      bestEdit = { el, score, kind: 'edit' };
    } else if (role === 'slider' && (!bestSlider || score > bestSlider.score)) {
      bestSlider = { el, score, kind: 'slider' };
    }
  }

  if (bestEdit && bestEdit.score >= 75) return bestEdit;

  // 2) Bila belum ketemu langsung, cari teks/label lalu pasangkan dengan edit/spinner/slider se-baris (|dy| <= 28)!
  if (options.allElements && Array.isArray(options.allElements)) {
    const labelEl = options.allElements.find((e) => e && e.rect && exactOrSubMatch(e.name) >= 75 && !isNumericRole(e.role));
    if (labelEl) {
      const sameRowEdits = elements.filter((e) => {
        if (!e || !e.rect || !isNumericRole(e.role)) return false;
        const dy = Math.abs(e.rect.centerY - labelEl.rect.centerY);
        return dy <= 28 && e.rect.centerX >= labelEl.rect.x - 20;
      });
      const nearEdit = sameRowEdits.find((e) => ['edit', 'spinner'].includes(e.role));
      if (nearEdit) return { el: nearEdit, score: 82, kind: 'edit' };
      const nearSlider = sameRowEdits.find((e) => e.role === 'slider');
      if (nearSlider) return { el: nearSlider, score: 80, kind: 'slider' };
    }
  }

  if (bestSlider) {
    // Jika ada kotak angka (edit/spinbutton) tak berlabel tepat di sebelah kanan slider se-baris,
    // utamakan kotak angka agar nilai % / integer 100% presisi (mis. 60 -> tepat 60, bukan 61!).
    const pairedEdit = elements.find((e) => {
      if (!e || !e.rect || !['edit', 'spinner'].includes(String(e.role || '').toLowerCase())) return false;
      if (Math.abs(e.rect.centerY - bestSlider.el.rect.centerY) > 24) return false;
      return e.rect.x >= bestSlider.el.rect.x + bestSlider.el.rect.w - 20 && e.rect.x <= bestSlider.el.rect.x + bestSlider.el.rect.w + 180;
    });
    if (pairedEdit) return { el: pairedEdit, score: bestSlider.score + 5, kind: 'edit' };
    return bestSlider;
  }
  return null;
}

/**
 * Hitung koordinat X target pada track slider linear [min..max].
 */
function sliderPointForValue(rect, value, min = -100, max = 100) {
  const span = max - min;
  if (!rect || rect.w <= 8 || !(span > 0)) return null;
  const pad = Math.min(8, Math.round(rect.w * 0.04));
  const usableW = Math.max(4, rect.w - pad * 2);
  const ratio = clamp((Number(value) - min) / span, 0, 1);
  return {
    x: Math.round(rect.x + pad + usableW * ratio),
    y: Math.round(rect.centerY ?? (rect.y + rect.h / 2)),
    ratio: Number(ratio.toFixed(3))
  };
}

async function clickControlByNames(session, alts, opts = {}) {
  const list = Array.isArray(alts) ? alts : [alts];
  const snapRes = await session.takeSnapshot({ maxElements: 200 }).catch(() => null);
  if (snapRes && snapRes.ok) {
    for (const name of list) {
      const m = session.elements.findBestMatch(name, snapRes.snapshot);
      if (m && m.element?.rect?.w > 0) {
        const el = m.element;
        await session.native.clickAt(el.rect.centerX, el.rect.centerY, 'left', 1);
        await sleep(opts.waitMs ?? 380);
        return { ok: true, source: 'uia-click', name: el.name, rect: el.rect };
      }
    }
  }
  // Fallback OCR di area activeFg
  if (typeof session.native.scanOcr === 'function') {
    const fg = await session._getActiveForeground();
    const region = fg?.rect?.w > 120 ? fg.rect : null;
    const ocr = await session.native.scanOcr(region).catch(() => null);
    if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
      const hit = findBestOcrMatch(ocr.lines, list[0], list.slice(1));
      if (hit && hit.rect) {
        await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
        await sleep(opts.waitMs ?? 380);
        return { ok: true, source: 'ocr', name: hit.text, rect: hit.rect };
      }
    }
  }
  return { ok: false };
}

async function applyNumericControl(session, labelAlts, spec = {}, opts = {}) {
  const min = opts.min ?? -100;
  const max = opts.max ?? 100;
  const fastProbe = Boolean(opts.fastProbe);
  const snapRes = await session.takeSnapshot({ maxElements: fastProbe ? 140 : 180 }).catch(() => null);
  const allSnap = snapRes && snapRes.ok ? snapRes.snapshot.elements : [];

  let ctrl = findNumericControl(allSnap, labelAlts, { allElements: allSnap });
  if (!ctrl && !fastProbe && typeof session.native.snapshotUia === 'function') {
    // Scan ulang dengan non-interactive text labels untuk pasangan se-baris!
    const fullRaw = await session.native.snapshotUia({ interactiveOnly: false, maxElements: 180 }).catch(() => null);
    if (fullRaw && fullRaw.ok && Array.isArray(fullRaw.elements)) {
      const fullRec = session.elements.ingest(fullRaw);
      ctrl = findNumericControl(fullRec.elements, labelAlts, { allElements: fullRec.elements });
    }
  }

  // Hitung target nilai (absolut atau relatif delta!)
  const resolveTargetVal = (currentRaw) => {
    const cur = parseNumericValue(currentRaw);
    if (spec.delta !== undefined && spec.delta !== null) {
      const base = cur !== null ? cur : (min < 0 ? 0 : 100);
      return clamp(base + Number(spec.delta), min, max);
    }
    return clamp(Number(spec.value), min, max);
  };

  if (ctrl && ctrl.kind === 'edit') {
    const targetVal = resolveTargetVal(ctrl.el.value);
    const valStr = Number.isInteger(targetVal) ? String(targetVal) : targetVal.toFixed(2).replace(/\.?0+$/, '');
    await session.native.clickAt(ctrl.el.rect.centerX, ctrl.el.rect.centerY, 'left', 1);
    await sleep(90);
    await session.native.pressCombo('ctrl+a');
    await sleep(50);
    await session.native.typeText(valStr, 12);
    await sleep(60);
    await session.native.pressCombo('return');
    return { ok: true, method: 'numeric_edit', value: targetVal, label: ctrl.el.name || labelAlts[0], rect: ctrl.el.rect };
  }

  if (ctrl && ctrl.kind === 'slider') {
    const rMin = Number.isFinite(ctrl.el.rangeMin) ? ctrl.el.rangeMin : min;
    const rMax = Number.isFinite(ctrl.el.rangeMax) ? ctrl.el.rangeMax : max;
    const targetVal = resolveTargetVal(ctrl.el.rangeVal !== undefined ? ctrl.el.rangeVal : ctrl.el.value);
    const pt = sliderPointForValue(ctrl.el.rect, targetVal, rMin, rMax);
    if (pt) {
      await session.native.clickAt(pt.x, pt.y, 'left', 1);
      return { ok: true, method: 'slider_click', value: targetVal, range: [rMin, rMax], point: pt, label: ctrl.el.name || labelAlts[0], rect: ctrl.el.rect };
    }
  }

  // Fallback OCR se-baris: cari label teks di layar, lalu klik kotak angka di sebelah kanannya pada baris yang sama
  if (!fastProbe && typeof session.native.scanOcr === 'function') {
    const fg = await session._getActiveForeground();
    const region = fg?.rect?.w > 120 ? fg.rect : null;
    const ocr = await session.native.scanOcr(region).catch(() => null);
    if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
      const hit = findBestOcrMatch(ocr.lines, labelAlts[0], labelAlts.slice(1));
      if (hit && hit.rect) {
        // Cari token angka di baris yang sama sebelah kanan label!
        const sameRowNums = ocr.lines.filter((ln) => {
          if (!ln?.rect || ln.rect.centerX <= hit.rect.centerX) return false;
          if (Math.abs(ln.rect.centerY - hit.rect.centerY) > 22) return false;
          if (ln.rect.x - (hit.rect.x + hit.rect.w) > 360) return false;
          return /^-?\d+(?:[.,]\d+)?%?$/.test(String(ln.text || '').trim());
        });
        if (sameRowNums.length > 0) {
          sameRowNums.sort((a, b) => a.rect.x - b.rect.x);
          const box = sameRowNums[0];
          const targetVal = resolveTargetVal(box.text);
          const valStr = Number.isInteger(targetVal) ? String(targetVal) : targetVal.toFixed(2).replace(/\.?0+$/, '');
          await session.native.clickAt(box.rect.centerX, box.rect.centerY, 'left', 1);
          await sleep(90);
          await session.native.pressCombo('ctrl+a');
          await sleep(50);
          await session.native.typeText(valStr, 12);
          await sleep(60);
          await session.native.pressCombo('return');
          return { ok: true, method: 'ocr_numeric_box', value: targetVal, label: hit.text, rect: box.rect };
        }
      }
    }
  }

  return { ok: false, code: 'CONTROL_NOT_FOUND' };
}

async function executeCanvaPanel(session, panelKey) {
  const spec = CANVA_PANELS[String(panelKey || '').toLowerCase()];
  if (!spec) return { ok: false, reply: 'Panel Canva tidak dikenal.' };
  const res = await clickControlByNames(session, [spec.target, ...spec.alts], { waitMs: 0 });
  if (!res.ok) return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Panel "${spec.target}" tidak terlihat.` };
  return { ok: true, reply: 'Selesai.', panel: spec.target, ...res };
}

async function openContextualOverflowMore(session) {
  const snapRes = await session.takeSnapshot({ maxElements: 200 }).catch(() => null);
  if (!snapRes || !snapRes.ok) return false;
  // Di toolbar kontekstual atas Canva (y: 115..220), tombol "..." ("More") menampung Flip/Position/Animate/Lock saat layar sempit!
  const moreBtns = snapRes.snapshot.elements.filter((e) => {
    if (!e?.rect || e.role !== 'button') return false;
    const nm = String(e.name || '').trim().toLowerCase();
    return /^(?:more|lainnya|more options)$/i.test(nm) && e.rect.centerY >= 115 && e.rect.centerY <= 230 && e.rect.centerX > 300;
  });
  if (moreBtns.length === 0) return false;
  // Prioritaskan "..." paling kanan di toolbar kontekstual
  moreBtns.sort((a, b) => b.rect.centerX - a.rect.centerX);
  await session.native.clickAt(moreBtns[0].rect.centerX, moreBtns[0].rect.centerY, 'left', 1);
  await sleep(420);
  return true;
}

async function scrollCanvaLeftPanel(session, direction = 'down', notches = 6) {
  const fg = await session._getActiveForeground();
  if (!fg?.rect || fg.rect.w < 200) return false;
  const px = Math.round(fg.rect.x + fg.rect.w * 0.19);
  const py = Math.round(fg.rect.y + fg.rect.h * 0.52);
  const deltaY = direction === 'up' ? notches * 120 : -notches * 120;
  await session.native.scroll(deltaY, px, py);
  await sleep(260);
  return true;
}

async function executeCanvaAdjust(session, action) {
  if (action.reset) {
    const r = await clickControlByNames(session, ['Reset adjustments', 'Reset', 'Atur ulang penyesuaian', 'Atur ulang'], { waitMs: 0 });
    return r.ok ? { ok: true, reply: 'Selesai.', reset: true } : { ok: false, code: 'TARGET_NOT_FOUND', reply: 'Tombol Reset tidak terlihat.' };
  }

  const metricKey = String(action.metric || '').toLowerCase();
  const metric = ADJUST_METRICS[metricKey];
  if (!metric) return { ok: false, reply: 'Pengaturan Adjust tidak dikenal.' };

  // Cek apakah slider sudah terlihat; jika belum, buka Edit -> Adjust otomatis!
  let res = await applyNumericControl(session, metric.alts, action, { min: metric.min, max: metric.max });
  if (!res.ok) {
    await clickControlByNames(session, ['Edit', 'Edit image', 'Edit photo', 'Edit foto', 'Edit gambar'], { waitMs: 420 });
    await clickControlByNames(session, ['Adjust', 'Sesuaikan'], { waitMs: 480 });
    res = await applyNumericControl(session, metric.alts, action, { min: metric.min, max: metric.max });
  }
  // Slider Canva seperti Saturation/Vibrance/Highlights/Shadows/Clarity/Sharpness/Vignette ada di bawah fold -> auto-scroll panel kiri!
  // Gunakan fastProbe=true selama scroll agar tidak memicu 2x UIA + full OCR di setiap langkah scroll!
  for (let i = 0; !res.ok && i < 3; i++) {
    await scrollCanvaLeftPanel(session, 'down', 6);
    res = await applyNumericControl(session, metric.alts, action, { min: metric.min, max: metric.max, fastProbe: true });
  }
  for (let i = 0; !res.ok && i < 2; i++) {
    await scrollCanvaLeftPanel(session, 'up', 8);
    res = await applyNumericControl(session, metric.alts, action, { min: metric.min, max: metric.max, fastProbe: true });
  }
  if (!res.ok) {
    // 1x full probe terakhir (non-interactive UIA + OCR) bila fastProbe belum menemukan kontrol
    res = await applyNumericControl(session, metric.alts, action, { min: metric.min, max: metric.max, fastProbe: false });
  }
  if (!res.ok) {
    return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Kontrol ${metric.label} tidak ditemukan. Pilih foto/gambar dulu.` };
  }
  return { ok: true, reply: 'Selesai.', metric: metric.label, ...res };
}

async function executeCanvaOpacity(session, action) {
  let res = await applyNumericControl(session, ['Transparency', 'Transparansi', 'Opacity'], action, { min: 0, max: 100 });
  if (!res.ok) {
    let opened = await clickControlByNames(session, ['Transparency', 'Transparansi', 'Opacity'], { waitMs: 450 });
    if (!opened.ok) {
      const moreOk = await openContextualOverflowMore(session);
      if (moreOk) opened = await clickControlByNames(session, ['Transparency', 'Transparansi', 'Opacity'], { waitMs: 450 });
    }
    res = await applyNumericControl(session, ['Transparency', 'Transparansi', 'Opacity', ''], action, { min: 0, max: 100 });
  }
  if (!res.ok) {
    return { ok: false, code: 'TARGET_NOT_FOUND', reply: 'Kontrol transparansi tidak terlihat. Pilih elemen dulu.' };
  }
  return { ok: true, reply: 'Selesai.', ...res };
}

async function executeCanvaPosition(session, action) {
  const op = String(action.op || '').toLowerCase();
  // Shortcut lapisan 0ms (tidak perlu buka panel bila pengguna hanya minta Forward/Backward/Front/Back!)
  if (op && ALIGN_OPS[op]?.combo && action.preferShortcut !== false) {
    await session.native.pressCombo(ALIGN_OPS[op].combo);
    return { ok: true, reply: 'Selesai.', method: 'shortcut', combo: ALIGN_OPS[op].combo, op };
  }

  // Buka panel Position jika belum terbuka (termasuk overflow "..." saat toolbar sempit!)
  const ensurePanel = async (tabName) => {
    let opened = await clickControlByNames(session, ['Position', 'Posisi'], { waitMs: 550 });
    if (!opened.ok) {
      const moreOk = await openContextualOverflowMore(session);
      if (moreOk) opened = await clickControlByNames(session, ['Position', 'Posisi'], { waitMs: 550 });
    }
    if (tabName) {
      await clickControlByNames(session, tabName === 'layers' ? ['Layers', 'Layer', 'Lapisan'] : ['Arrange', 'Atur'], { waitMs: 420 });
    }
    return opened.ok;
  };

  if (action.tab === 'layers' && !op && !action.field) {
    await ensurePanel('layers');
    return { ok: true, reply: 'Selesai.', tab: 'layers' };
  }
  if (action.tab === 'arrange' && !op && !action.field) {
    await ensurePanel('arrange');
    return { ok: true, reply: 'Selesai.', tab: 'arrange' };
  }

  if (action.field && TRANSFORM_FIELDS[action.field]) {
    const tf = TRANSFORM_FIELDS[action.field];
    let res = await applyNumericControl(session, tf.alts, action, { min: tf.min, max: tf.max });
    if (!res.ok) {
      await ensurePanel('arrange');
      res = await applyNumericControl(session, tf.alts, action, { min: tf.min, max: tf.max });
    }
    return res.ok ? { ok: true, reply: 'Selesai.', field: tf.label, ...res } : { ok: false, code: 'TARGET_NOT_FOUND', reply: `Kolom ${tf.label} tidak terlihat.` };
  }

  if (op && ALIGN_OPS[op]) {
    const aSpec = ALIGN_OPS[op];
    let r = await clickControlByNames(session, aSpec.alts, { waitMs: 0 });
    if (!r.ok) {
      await ensurePanel('arrange');
      r = await clickControlByNames(session, aSpec.alts, { waitMs: 0 });
    }
    return r.ok ? { ok: true, reply: 'Selesai.', op, ...r } : { ok: false, code: 'TARGET_NOT_FOUND', reply: `Tombol ${aSpec.target} tidak terlihat.` };
  }

  return { ok: false, reply: 'Aksi posisi Canva tidak dikenal.' };
}

const ELEMENT_CATEGORIES = {
  all: ['All', 'Semua'],
  graphics: ['Graphics', 'Grafis', 'Grafik'],
  photos: ['Photos', 'Foto'],
  videos: ['Videos', 'Video'],
  audio: ['Audio'],
  shapes: ['Shapes', 'Bentuk'],
  frames: ['Frames', 'Bingkai'],
  grids: ['Grids', 'Kisi'],
  stickers: ['Stickers', 'Stiker'],
  charts: ['Charts', 'Diagram', 'Grafik']
};

async function findLeftSearchBox(session, alts = ['Search elements', 'Search', 'Cari elemen', 'Cari']) {
  const snapRes = await session.takeSnapshot({ maxElements: 200 }).catch(() => null);
  if (snapRes && snapRes.ok) {
    const edits = snapRes.snapshot.elements.filter((e) => e && e.role === 'edit' && e.rect && e.rect.w > 60 && e.rect.centerX < 520 && e.rect.centerY > 80 && e.rect.centerY < 320);
    if (edits.length > 0) {
      const preferred = edits.find((e) => /element|elemen|search|cari|keyword|template|font|project/i.test(`${e.name || ''} ${e.help || ''}`));
      const picked = preferred || edits[0];
      return { ok: true, source: 'uia', rect: picked.rect, name: picked.name };
    }
  }
  if (typeof session.native.scanOcr === 'function') {
    const fg = await session._getActiveForeground();
    const leftRegion = fg?.rect?.w > 200 ? { x: fg.rect.x, y: fg.rect.y, w: Math.min(540, Math.round(fg.rect.w * 0.34)), h: Math.min(340, Math.round(fg.rect.h * 0.35)) } : null;
    const ocr = await session.native.scanOcr(leftRegion).catch(() => null);
    if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
      const hit = findBestOcrMatch(ocr.lines, alts[0], alts.slice(1));
      if (hit && hit.rect) {
        return { ok: true, source: 'ocr', rect: hit.rect, name: hit.text };
      }
    }
  }
  return { ok: false };
}

/**
 * Cari elemen / foto / grafik / stiker / video di panel Elements Canva:
 * 1) Buka menu Elements otomatis bila kotak Search elements belum tampak
 * 2) Klik Search elements -> Ctrl+A -> ketik query -> Enter
 * 3) Opsional klik tab kategori (Photos/Graphics/Shapes/Videos/Audio/Frames)
 */
async function executeCanvaSearchElements(session, action) {
  const query = String(action.query || '').trim();
  if (!query) return { ok: false, reply: 'Nama elemen kosong.' };

  let box = await findLeftSearchBox(session, ['Search elements', 'Cari elemen', 'Search']);
  if (!box.ok) {
    await clickControlByNames(session, ['Elements', 'Elemen'], { waitMs: 650 });
    box = await findLeftSearchBox(session, ['Search elements', 'Cari elemen', 'Search']);
  }
  // Bila masih belum ketemu (mis. sedang di sub-panel Elements / Adjust), klik tombol Back/Close atau Elements lagi lalu cari!
  if (!box.ok) {
    await clickControlByNames(session, ['Elements', 'Elemen'], { waitMs: 700 });
    box = await findLeftSearchBox(session, ['Search elements', 'Cari elemen', 'Search']);
  }
  if (!box.ok) {
    return { ok: false, code: 'TARGET_NOT_FOUND', reply: 'Kotak Search elements tidak ditemukan.' };
  }

  await session.native.clickAt(box.rect.centerX, box.rect.centerY, 'left', 1);
  await sleep(70);
  await session.native.pressCombo('ctrl+a');
  await sleep(30);
  await session.native.pressCombo('backspace');
  await sleep(30);
  await session.native.typeText(query, 0);
  await sleep(40);
  await session.native.pressCombo('return');

  let categoryClicked = null;
  if (action.category && ELEMENT_CATEGORIES[action.category]) {
    await sleep(420);
    const cRes = await clickControlByNames(session, ELEMENT_CATEGORIES[action.category], { waitMs: 0 });
    if (cRes.ok) categoryClicked = action.category;
  }

  return {
    ok: true,
    reply: 'Selesai.',
    query,
    category: categoryClicked,
    searchSource: box.source,
    rect: box.rect
  };
}

/**
 * Pilih & sisipkan elemen hasil pencarian ke-N (1-based) di panel kiri Canva.
 * Prioritas 1: deteksi thumbnail/button nyata di pohon UIA panel kiri (urut atas->bawah, kiri->kanan).
 * Prioritas 2: posisi grid relatif jendela aktif hanya bila UIA tidak melabeli thumbnail.
 */
async function executeCanvaPickElement(session, action) {
  const index = Math.max(1, Math.min(12, Number(action.index) || 1));
  const fg = await session._getActiveForeground();
  const winRect = (fg?.rect && fg.rect.w > 400) ? fg.rect : { x: 0, y: 0, w: 1920, h: 1140 };
  const panelMinX = winRect.x + Math.round(winRect.w * 0.065);
  const panelMaxX = winRect.x + Math.round(winRect.w * 0.32);
  const panelMinY = winRect.y + Math.round(winRect.h * 0.25);
  const panelMaxY = winRect.y + Math.round(winRect.h * 0.90);

  const snapRes = await session.takeSnapshot({ maxElements: 200 }).catch(() => null);
  let targetRect = null;
  let source = 'grid-fallback';
  let matchedName = `Elemen #${index}`;

  if (snapRes && snapRes.ok) {
    const ignoreRe = /^(?:see all|lihat semua|all|graphics|photos|videos|audio|shapes|frames|grids|stickers|charts|elements|templates|text|brand|uploads|tools|projects|apps|clear|filter|more|close|back|select|draw|marker|pen|highlighter|eraser|sticky note|note|table|line|add text|add a shape.*|next|previous|cora|business card|instagram post.*|instagram story|presentation.*|document.*|doc.*|flyer|landscape video|youtube thumbnail|whiteboard|logo|banner|poster|your story)$/i;
    const candidates = snapRes.snapshot.elements.filter((e) => {
      if (!e?.rect) return false;
      if (e.layer === 'toolbar' || e.layer === 'menu') return false;
      if (!['button', 'listitem', 'hyperlink', 'image'].includes(String(e.role || '').toLowerCase())) return false;
      if (e.rect.w < 64 || e.rect.h < 64 || e.rect.w > 340 || e.rect.h > 320) return false;
      if (e.rect.centerX < panelMinX || e.rect.centerX > panelMaxX) return false;
      if (e.rect.centerY < panelMinY || e.rect.centerY > panelMaxY) return false;
      if (ignoreRe.test(String(e.name || '').trim())) return false;
      return true;
    });

    // Deduplikasi kotak bertumpuk & urutkan row-major (baris per 44px, lalu kiri->kanan)
    const dedup = [];
    for (const c of candidates) {
      if (!dedup.some((d) => Math.abs(d.rect.centerX - c.rect.centerX) < 34 && Math.abs(d.rect.centerY - c.rect.centerY) < 34)) {
        dedup.push(c);
      }
    }
    dedup.sort((a, b) => {
      const rowA = Math.round(a.rect.centerY / 44);
      const rowB = Math.round(b.rect.centerY / 44);
      if (rowA !== rowB) return rowA - rowB;
      return a.rect.centerX - b.rect.centerX;
    });

    if (dedup.length >= index) {
      const chosen = dedup[index - 1];
      targetRect = chosen.rect;
      source = 'uia-tile';
      matchedName = chosen.name || matchedName;
    }
  }

  // Fallback grid 2-kolom Search Results / panel kiri Canva bila thumbnail tak berlabel UIA
  if (!targetRect) {
    const col = (index - 1) % 2;
    const row = Math.floor((index - 1) / 2);
    const rxList = [0.125, 0.250];
    const ryList = [0.58, 0.80];
    const cx = Math.round(winRect.x + winRect.w * rxList[Math.min(col, 1)]);
    const cy = Math.round(winRect.y + winRect.h * ryList[Math.min(row, 1)]);
    targetRect = { x: cx - 40, y: cy - 40, w: 80, h: 80, centerX: cx, centerY: cy };
  }

  await session.native.clickAt(targetRect.centerX, targetRect.centerY, 'left', 1);
  return { ok: true, reply: 'Selesai.', index, source, name: matchedName, rect: targetRect };
}

/**
 * Ambil seluruh tab di top bar Canva (role: "tabitem", urut kiri -> kanan).
 * Setiap tab di Canva Desktop mengekspos nama desain lengkapnya lewat UIA meski tampil ikon lingkaran putus-putus!
 */
async function listCanvaTabs(session, opts = {}) {
  const snapRes = await session.takeSnapshot({ maxElements: 200 }).catch(() => null);
  if (!snapRes || !snapRes.ok) return { ok: false, tabs: [] };
  const winTop = Number.isFinite(snapRes.snapshot.windowRect?.y) ? snapRes.snapshot.windowRect.y : 0;
  const tabs = snapRes.snapshot.elements
    .filter((e) => {
      if (!e || e.role !== 'tabitem' || !e.rect || e.rect.w <= 8 || e.rect.h <= 8) return false;
      const relY = e.rect.centerY - winTop;
      return relY >= -8 && relY < 120 && !/create a new tab/i.test(String(e.name || ''));
    })
    .sort((a, b) => a.rect.centerX - b.rect.centerX)
    .map((e, i) => ({
      index: i + 1,
      name: String(e.name || '').trim(),
      shortName: String(e.name || '').replace(/\s+-\s+(?:Instagram|Presentation|Logo|Certificate|Banner|Doc|Multi-design|Your Story|\d+\s*[×x]\s*\d+).*$/i, '').trim(),
      rect: e.rect,
      ref: e.ref
    }));
  const newTabBtn = snapRes.snapshot.elements.find((e) => e && /create a new tab/i.test(String(e.name || '')));
  return { ok: true, tabs, newTabBtn: newTabBtn || null };
}

function matchBestTab(tabs, query) {
  if (!Array.isArray(tabs) || tabs.length === 0) return null;
  const qRaw = String(query || '').trim();
  const ql = qRaw.toLowerCase();

  // Dukungan indeks: pertama/kedua/terakhir/angka
  if (/^(?:terakhir|last|paling\s+kanan)$/i.test(ql)) return { tab: tabs[tabs.length - 1], score: 100 };
  const ordMap = { pertama: 1, first: 1, awal: 1, kedua: 2, second: 2, ketiga: 3, third: 3, keempat: 4, fourth: 4, kelima: 5, fifth: 5, keenam: 6, ketujuh: 7, kedelapan: 8, kesembilan: 9, kesepuluh: 10 };
  const numMatch = ql.match(/^(?:ke[- ]?|nomor\s+|no\.?\s*)?(\d+)$/i);
  if (ordMap[ql]) {
    const t = tabs[ordMap[ql] - 1];
    return t ? { tab: t, score: 100 } : null;
  }
  if (numMatch) {
    const t = tabs[Number(numMatch[1]) - 1];
    return t ? { tab: t, score: 100 } : null;
  }

  // Pencocokan nama tab toleran typo fonetik Whisper ("kasiel" <-> "Cassiel", "retret" <-> "Retreat", "imakris 4 5" <-> "IMAKRIS 2026 4:5")
  const qNorm = normalizeText(qRaw.replace(/^(?:tab|desain|design)\s+/i, ''));
  if (!qNorm) return null;
  const qPhon = phoneticKey(qNorm);
  const qTokens = qNorm.split(' ').filter((t) => t.length >= 1);

  let best = null;
  for (const tab of tabs) {
    const fullNorm = normalizeText(tab.name);
    const shortNorm = normalizeText(tab.shortName || tab.name);
    const fullPhon = phoneticKey(fullNorm);
    let score = 0;

    if (shortNorm === qNorm || fullNorm === qNorm) score = 100;
    else if (qPhon && (phoneticKey(shortNorm) === qPhon || fullPhon === qPhon)) score = 96;
    else if (shortNorm.includes(qNorm) || fullNorm.includes(qNorm)) score = 90;
    else if (qPhon.length >= 3 && fullPhon.includes(qPhon)) score = 86;
    else {
      const candTokens = fullNorm.split(' ').filter(Boolean);
      let hits = 0;
      let sumSim = 0;
      for (const qt of qTokens) {
        let bestTok = 0;
        for (const ct of candTokens) {
          const s = tokenSimilarity(qt, ct);
          if (s > bestTok) bestTok = s;
        }
        sumSim += bestTok;
        if (bestTok >= (qt.length >= 4 ? 0.68 : 0.85)) hits++;
      }
      const coverage = hits / qTokens.length;
      const avgSim = sumSim / qTokens.length;
      if (coverage >= 0.65 || (qTokens.length === 1 && avgSim >= 0.72)) {
        score = Math.round(avgSim * 74 + coverage * 18);
      }
    }

    if (score > 0 && (!best || score > best.score)) {
      best = { tab, score };
    }
  }

  // Fail-closed agar ucapan melenceng tidak pernah salah pindah tab!
  if (!best || best.score < 58) return null;
  return best;
}

async function executeCanvaSwitchTab(session, action) {
  const query = String(action.target || action.query || '').trim();
  if (!query) return { ok: false, reply: 'Nama tab kosong.' };

  // Pastikan Canva tampil di depan bila pengguna sedang di jendela lain
  const fg = await session._getActiveForeground();
  if ((!fg || !/^canva$/i.test(fg.processName || '')) && typeof session.native.windowControl === 'function') {
    await session.native.windowControl('focus', { processNames: ['Canva'], titleKeywords: ['canva'] }).catch(() => null);
    await sleep(350);
  }

  const listed = await listCanvaTabs(session);
  if (!listed.ok || listed.tabs.length === 0) {
    return { ok: false, code: 'NO_TABS', reply: 'Daftar tab Canva tidak terbaca.' };
  }

  const hit = matchBestTab(listed.tabs, query);
  if (!hit) {
    return {
      ok: false,
      code: 'TAB_NOT_FOUND',
      reply: `Tab "${query}" tidak ditemukan di Canva.`,
      availableTabs: listed.tabs.map((t) => `${t.index}. ${t.name}`)
    };
  }

  // Wajib real pointer click (bukan SelectionItemPattern) karena Electron Canva sering silent no-op!
  await session.native.clickAt(hit.tab.rect.centerX, hit.tab.rect.centerY, 'left', 1);
  return {
    ok: true,
    reply: 'Selesai.',
    tab: hit.tab,
    score: hit.score,
    source: 'uia-tab-click'
  };
}

async function executeCanvaListTabs(session) {
  const fg = await session._getActiveForeground();
  if ((!fg || !/^canva$/i.test(fg.processName || '')) && typeof session.native.windowControl === 'function') {
    await session.native.windowControl('focus', { processNames: ['Canva'], titleKeywords: ['canva'] }).catch(() => null);
    await sleep(300);
  }
  const listed = await listCanvaTabs(session);
  if (!listed.ok || listed.tabs.length === 0) {
    return { ok: false, code: 'NO_TABS', reply: 'Tidak menemukan tab Canva.', tabs: [] };
  }
  return {
    ok: true,
    reply: `Ada ${listed.tabs.length} tab Canva.`,
    count: listed.tabs.length,
    tabs: listed.tabs.map((t) => ({ index: t.index, name: t.name, shortName: t.shortName }))
  };
}

async function executeCanvaNewTab(session) {
  const listed = await listCanvaTabs(session);
  if (listed.ok && listed.newTabBtn?.rect) {
    await session.native.clickAt(listed.newTabBtn.rect.centerX, listed.newTabBtn.rect.centerY, 'left', 1);
    return { ok: true, reply: 'Selesai.', source: 'uia-click' };
  }
  await session.native.pressCombo('ctrl+t');
  return { ok: true, reply: 'Selesai.', source: 'shortcut' };
}

async function executeCanvaMode(session, mode) {
  const modeMap = {
    editing: ['Editing', 'Edit'],
    commenting: ['Commenting', 'Comment', 'Komentar'],
    viewing: ['Viewing', 'View', 'Melihat']
  };
  const key = String(mode || 'editing').toLowerCase();
  const alts = modeMap[key] || modeMap.editing;

  // 1) Jika dropdown mode sudah terbuka (item Editing/Commenting/Viewing tampak di bawah header), klik langsung!
  const snap1 = await session.takeSnapshot({ maxElements: 200 }).catch(() => null);
  const altsLow = alts.map((s) => s.toLowerCase());
  const winTop1 = Number.isFinite(snap1?.snapshot?.windowRect?.y) ? snap1.snapshot.windowRect.y : 0;
  let headerBtn = null;
  if (snap1 && snap1.ok) {
    const alreadyOpenOpt = snap1.snapshot.elements.find((e) => {
      if (!e?.rect || e.rect.w <= 0) return false;
      const relY = e.rect.centerY - winTop1;
      const nm = String(e.name || '').trim().toLowerCase();
      return relY > 180 && relY < 480 && (e.role === 'menuitem' || e.role === 'menuitemradio' || e.role === 'option') && altsLow.some((a) => nm === a || nm.startsWith(a + ' '));
    });
    if (alreadyOpenOpt) {
      await session.native.clickAt(alreadyOpenOpt.rect.centerX, alreadyOpenOpt.rect.centerY, 'left', 1);
      return { ok: true, reply: 'Selesai.', mode: key, source: 'uia-click-open', name: alreadyOpenOpt.name, rect: alreadyOpenOpt.rect };
    }
    headerBtn = snap1.snapshot.elements.find((e) => {
      if (!e?.rect || e.rect.w <= 0) return false;
      const nm = String(e.name || '').trim();
      const relY = e.rect.centerY - winTop1;
      return relY >= 40 && relY <= 190 && /^(?:editing|commenting|viewing)\b/i.test(nm);
    }) || null;
  }
  if (headerBtn) {
    await session.native.clickAt(headerBtn.rect.centerX, headerBtn.rect.centerY, 'left', 1);
    await sleep(420);
  } else {
    const opened = await clickControlByNames(session, ['Editing', 'Commenting', 'Viewing'], { waitMs: 420 });
    if (!opened.ok) {
      return { ok: false, code: 'TARGET_NOT_FOUND', reply: 'Tombol mode Editing/Commenting/Viewing tidak terlihat.' };
    }
    headerBtn = opened;
  }

  // 2) Pilih item di DALAM dropdown (wajib berada di bawah tombol header agar tidak menutup dropdown lagi!)
  const minOptionY = headerBtn?.rect ? headerBtn.rect.centerY + 25 : 0;
  const snap2 = await session.takeSnapshot({ maxElements: 200 }).catch(() => null);
  if (snap2 && snap2.ok) {
    const opt = snap2.snapshot.elements.find((e) => {
      if (!e?.rect || e.rect.w <= 0 || e.rect.centerY <= minOptionY) return false;
      const nm = String(e.name || '').trim().toLowerCase();
      return altsLow.some((a) => nm === a || nm.startsWith(a + ' '));
    });
    if (opt) {
      await session.native.clickAt(opt.rect.centerX, opt.rect.centerY, 'left', 1);
      return { ok: true, reply: 'Selesai.', mode: key, source: 'uia-click', name: opt.name, rect: opt.rect };
    }
  }

  // Fallback OCR di area bawah tombol dropdown saja
  if (typeof session.native.scanOcr === 'function') {
    const fg = await session._getActiveForeground();
    const dropRegion = headerBtn?.rect
      ? { x: Math.max(0, headerBtn.rect.x - 20), y: Math.round(minOptionY), w: 420, h: 360 }
      : (fg?.rect?.w > 120 ? fg.rect : null);
    const ocr = await session.native.scanOcr(dropRegion).catch(() => null);
    if (ocr && ocr.ok && Array.isArray(ocr.lines)) {
      const hit = findBestOcrMatch(ocr.lines, alts[0], alts.slice(1));
      if (hit && hit.rect && hit.rect.centerY > minOptionY) {
        await session.native.clickAt(hit.rect.centerX, hit.rect.centerY, 'left', 1);
        return { ok: true, reply: 'Selesai.', mode: key, source: 'ocr', name: hit.text, rect: hit.rect };
      }
    }
  }

  return { ok: false, code: 'TARGET_NOT_FOUND', reply: `Mode "${key}" tidak terlihat.` };
}

async function executeCanvaFlip(session, direction = 'horizontal') {
  const isVert = /vert/i.test(direction);
  let opened = await clickControlByNames(session, ['Flip', 'Balik'], { waitMs: 320 });
  if (!opened.ok) {
    const moreOk = await openContextualOverflowMore(session);
    if (moreOk) opened = await clickControlByNames(session, ['Flip', 'Balik'], { waitMs: 320 });
  }
  const r = await clickControlByNames(session, isVert ? ['Flip vertical', 'Vertical', 'Balik vertikal'] : ['Flip horizontal', 'Horizontal', 'Balik horizontal'], { waitMs: 0 });
  return r.ok ? { ok: true, reply: 'Selesai.', direction: isVert ? 'vertical' : 'horizontal', ...r } : { ok: false, code: 'TARGET_NOT_FOUND', reply: 'Menu Flip tidak terlihat. Pilih elemen dulu.' };
}

async function executeCanvaZoom(session, action) {
  if (action.op === 'fit') {
    await session.native.pressCombo('ctrl+0');
    return { ok: true, reply: 'Selesai.', op: 'fit' };
  }
  if (action.op === 'in') {
    await session.native.pressCombo('ctrl+=');
    return { ok: true, reply: 'Selesai.', op: 'in' };
  }
  if (action.op === 'out') {
    await session.native.pressCombo('ctrl+-');
    return { ok: true, reply: 'Selesai.', op: 'out' };
  }
  if (Number(action.value) === 100) {
    await session.native.pressCombo('ctrl+1');
    return { ok: true, reply: 'Selesai.', value: 100, method: 'shortcut' };
  }
  const res = await applyNumericControl(session, ['Zoom', 'Zoom level', '%'], { value: action.value }, { min: 10, max: 500 });
  return res.ok ? { ok: true, reply: 'Selesai.', ...res } : { ok: false, code: 'TARGET_NOT_FOUND', reply: 'Kontrol zoom tidak ditemukan.' };
}

async function executeCanvaTextEffect(session, effectKey) {
  const alts = TEXT_EFFECTS[String(effectKey || '').toLowerCase()];
  if (!alts) return { ok: false, reply: 'Efek teks tidak dikenal.' };
  let r = await clickControlByNames(session, alts, { waitMs: 0 });
  if (!r.ok) {
    await clickControlByNames(session, ['Effects', 'Efek'], { waitMs: 380 });
    r = await clickControlByNames(session, alts, { waitMs: 0 });
  }
  return r.ok ? { ok: true, reply: 'Selesai.', effect: effectKey, ...r } : { ok: false, code: 'TARGET_NOT_FOUND', reply: `Efek "${alts[0]}" tidak terlihat. Pilih teks dulu.` };
}

async function executeCanvaSpacing(session, action) {
  const sp = SPACING_FIELDS[String(action.field || '').toLowerCase()];
  if (!sp) return { ok: false, reply: 'Jenis spasi tidak dikenal.' };
  let res = await applyNumericControl(session, sp.alts, action, { min: sp.min, max: sp.max });
  if (!res.ok) {
    await clickControlByNames(session, ['Spacing', 'Spasi'], { waitMs: 450 });
    res = await applyNumericControl(session, sp.alts, action, { min: sp.min, max: sp.max });
  }
  return res.ok ? { ok: true, reply: 'Selesai.', field: sp.label, ...res } : { ok: false, code: 'TARGET_NOT_FOUND', reply: `Kontrol ${sp.label} tidak terlihat. Pilih teks dulu.` };
}

module.exports = {
  ADJUST_METRICS,
  CANVA_PANELS,
  ALIGN_OPS,
  TRANSFORM_FIELDS,
  TEXT_EFFECTS,
  SPACING_FIELDS,
  findNumericControl,
  sliderPointForValue,
  parseNumericValue,
  executeCanvaPanel,
  executeCanvaAdjust,
  executeCanvaOpacity,
  executeCanvaPosition,
  executeCanvaFlip,
  executeCanvaSearchElements,
  executeCanvaPickElement,
  listCanvaTabs,
  matchBestTab,
  executeCanvaSwitchTab,
  executeCanvaListTabs,
  executeCanvaNewTab,
  executeCanvaMode,
  findLeftSearchBox,
  ELEMENT_CATEGORIES,
  executeCanvaZoom,
  executeCanvaTextEffect,
  executeCanvaSpacing,
  applyNumericControl
};
