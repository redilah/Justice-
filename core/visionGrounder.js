/**
 * Justice King — Universal Visual Grounder (core/visionGrounder.js)
 *
 * Menggunakan Groq Free-Tier Multimodal Vision (`qwen/qwen3.8-27b`, $0, 0 MB RAM di Intel N100)
 * sebagai lapis fallback universal untuk menemukan tombol, ikon tanpa teks, menu, tab,
 * atau elemen apa pun di SEMUA aplikasi Windows ketika UIA + OCR lokal gagal.
 *
 * Prinsip Keamanan & Efisiensi:
 * - Zero-Leak: hanya memakai `GROQ_API_KEY` dari `.env` (tanpa Gemini Cloud LLM!).
 * - Dipanggil HANYA saat UI Cache + UIA + OCR tidak menemukan target.
 * - Screenshot SELALU dimasking password (`maskPasswords: true`).
 * - Fail-closed: bila model ragu (`found: false` / confidence rendah / box invalid / 429),
 *   kembalikan `found: false` — TIDAK PERNAH mengklik buta di tengah layar!
 * - Cooldown otomatis saat HTTP 429 (`try again in ...`).
 */
'use strict';

const config = require('../config');

const DEFAULT_MODEL = 'qwen/qwen3.8-27b';
const DEFAULT_MIN_CONFIDENCE = 0.45;
const DEFAULT_TIMEOUT_MS = 9000;

const LOCATE_SYSTEM_PROMPT = `You are a precise Windows UI visual grounding engine.
Your job is to locate ONE requested UI element (button, icon, tab, menu item, search box, chat input, close X, hamburger menu, toggle, link, or item) inside the provided desktop screenshot.

Coordinate system:
- Normalized coordinates from 0 to 1000 relative to the FULL screenshot image width and height.
- Top-left is (0, 0). Bottom-right is (1000, 1000).
- Return the tight bounding box [x1, y1, x2, y2] around the clickable element itself.
- If the user asks for an element inside a specific active window, prefer elements inside that window (not taskbar or background windows unless requested).
- If the element is NOT clearly visible on screen, set "found": false. Never guess blindly!

Respond with ONLY a single valid JSON object (no markdown, no explanation):
{"found":true,"x1":100,"y1":200,"x2":140,"y2":240,"label":"short visible label or icon name","confidence":0.9}
or
{"found":false,"reason":"not visible"}`;

function parseCooldownMs(message) {
  const txt = String(message || '');
  const mFull = txt.match(/try again in\s+(?:(\d+)h)?(?:(\d+)m)?([\d.]+)s/i);
  if (mFull) {
    const h = Number(mFull[1] || 0);
    const m = Number(mFull[2] || 0);
    const s = Number(mFull[3] || 0);
    const total = (h * 3600 + m * 60 + s) * 1000;
    if (total > 0) return Math.min(30 * 60 * 1000, Math.max(2000, Math.ceil(total)));
  }
  const mMin = txt.match(/try again in\s+([\d.]+)\s*(?:m|min|minute)/i);
  if (mMin) {
    return Math.min(30 * 60 * 1000, Math.max(2000, Math.ceil(Number(mMin[1]) * 60 * 1000)));
  }
  const mMs = txt.match(/try again in\s+([\d.]+)\s*ms/i);
  if (mMs) {
    return Math.min(60 * 1000, Math.max(1500, Math.ceil(Number(mMs[1]))));
  }
  return 15000;
}

function extractJsonObject(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  // Buang pembungkus ```json ... ``` bila ada
  const fenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(fenced);
  } catch (_) {}
  const first = fenced.indexOf('{');
  const last = fenced.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try {
      return JSON.parse(fenced.slice(first, last + 1));
    } catch (_) {}
  }
  return null;
}

/**
 * Konversi bounding box ternormalisasi [0..1000] ke koordinat piksel fisik layar.
 * Mengembalikan null bila koordinat invalid / di luar layar / terlalu ekstrem (>95% layar).
 */
function normBoxToScreenRect(box, screenWidth, screenHeight) {
  const sw = Number(screenWidth) || 0;
  const sh = Number(screenHeight) || 0;
  if (sw <= 100 || sh <= 100 || !box) return null;

  let x1 = Number(box.x1);
  let y1 = Number(box.y1);
  let x2 = Number(box.x2);
  let y2 = Number(box.y2);

  // Dukungan bila model mengembalikan titik tunggal { x, y }
  if (!Number.isFinite(x1) && Number.isFinite(Number(box.x)) && Number.isFinite(Number(box.y))) {
    const cx = Number(box.x);
    const cy = Number(box.y);
    x1 = cx - 18;
    y1 = cy - 18;
    x2 = cx + 18;
    y2 = cy + 18;
  }

  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;

  // Normalisasi bila model mengembalikan skala 0..1 alih-alih 0..1000
  if (Math.max(Math.abs(x1), Math.abs(y1), Math.abs(x2), Math.abs(y2)) <= 1.05 && (x2 > x1 || y2 > y1)) {
    x1 *= 1000; y1 *= 1000; x2 *= 1000; y2 *= 1000;
  }

  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];

  x1 = Math.max(0, Math.min(1000, x1));
  y1 = Math.max(0, Math.min(1000, y1));
  x2 = Math.max(0, Math.min(1000, x2));
  y2 = Math.max(0, Math.min(1000, y2));

  // Tolak kotak kosong atau kotak raksasa yang mencurigakan (>85% layar -> bukan 1 tombol!)
  const nw = x2 - x1;
  const nh = y2 - y1;
  if (nw <= 0.5 || nh <= 0.5) return null;
  if (nw > 850 && nh > 850) return null;

  const px = Math.round((x1 / 1000) * sw);
  const py = Math.round((y1 / 1000) * sh);
  const pw = Math.max(12, Math.round((nw / 1000) * sw));
  const ph = Math.max(12, Math.round((nh / 1000) * sh));
  const cx = Math.max(0, Math.min(sw - 1, Math.round(px + pw / 2)));
  const cy = Math.max(0, Math.min(sh - 1, Math.round(py + ph / 2)));

  return { x: px, y: py, w: pw, h: ph, centerX: cx, centerY: cy };
}

function buildCompactUiHints(uiHints) {
  if (!Array.isArray(uiHints) || uiHints.length === 0) return '';
  const items = uiHints.slice(0, 12).map((h, i) => {
    const label = String(h.name || h.label || h.role || 'item').slice(0, 32);
    const r = h.rect;
    if (r && h.screenWidth > 0 && h.screenHeight > 0) {
      const nx = Math.round(((r.centerX ?? (r.x + r.w / 2)) / h.screenWidth) * 1000);
      const ny = Math.round(((r.centerY ?? (r.y + r.h / 2)) / h.screenHeight) * 1000);
      return `${i + 1}. ${h.role || 'el'} "${label}" @(${nx},${ny})`;
    }
    return `${i + 1}. ${h.role || 'el'} "${label}"`;
  });
  return `Detected hints:\n${items.join('\n')}`;
}

const GRID_LETTERS = 'ABCDEFGHIJKL';

const GRID_SYSTEM_PROMPT = `You are a precise Windows UI visual grounding assistant.
The provided image has a yellow grid overlaid on it. Every cell has a label printed in its top-left corner (column letter A..L from left to right, row digit 0..9 from top to bottom, e.g. "C6").
Your task: find the single grid cell that contains the CENTER of the requested clickable UI element.
If the element is NOT clearly visible anywhere in the image, return {"found":false,"reason":"not visible"}.
Never guess blindly. Respond with ONLY valid JSON (no markdown):
{"found":true,"cell":"C6","label":"short visible label or icon description","confidence":0.9}`;

function cellToScreenRect(cellLabel, region, cols = 10, rows = 10) {
  const m = String(cellLabel || '').trim().toUpperCase().match(/^([A-L])(\d)$/);
  if (!m || !region || !(region.w > 0) || !(region.h > 0)) return null;
  const col = GRID_LETTERS.indexOf(m[1]);
  const row = Number(m[2]);
  if (col < 0 || col >= cols || row < 0 || row >= rows) return null;

  const cellW = region.w / cols;
  const cellH = region.h / rows;
  const x = Math.round(region.x + col * cellW);
  const y = Math.round(region.y + row * cellH);
  const w = Math.max(12, Math.round(cellW));
  const h = Math.max(12, Math.round(cellH));
  return {
    x,
    y,
    w,
    h,
    centerX: Math.round(x + w / 2),
    centerY: Math.round(y + h / 2),
    cell: `${m[1]}${m[2]}`
  };
}

function expandRegion(rect, padRatio, screenW, screenH) {
  const px = Math.round(rect.w * padRatio);
  const py = Math.round(rect.h * padRatio);
  const x1 = Math.max(0, rect.x - px);
  const y1 = Math.max(0, rect.y - py);
  const x2 = Math.min(screenW, rect.x + rect.w + px);
  const y2 = Math.min(screenH, rect.y + rect.h + py);
  return { x: x1, y: y1, w: Math.max(40, x2 - x1), h: Math.max(40, y2 - y1) };
}

function pickGridTarget(cellRect, uiHints = []) {
  if (!cellRect || !Array.isArray(uiHints) || uiHints.length === 0) return null;
  const inside = uiHints.filter((h) => {
    const r = h && h.rect;
    if (!r || r.w <= 0 || r.h <= 0 || r.w > 260 || r.h > 140) return false;
    const cx = r.centerX ?? (r.x + r.w / 2);
    const cy = r.centerY ?? (r.y + r.h / 2);
    return cx >= cellRect.x && cx <= cellRect.x + cellRect.w && cy >= cellRect.y && cy <= cellRect.y + cellRect.h;
  });
  if (inside.length === 1) return inside[0];
  return null;
}

class VisionGrounder {
  constructor(options = {}) {
    this.enabled = options.enabled !== undefined ? Boolean(options.enabled) : Boolean(config.GROQ_VISION_ENABLED);
    this.apiKey = options.apiKey !== undefined ? options.apiKey : config.GROQ_API_KEY;
    this.model = options.model || config.GROQ_VISION_MODEL || DEFAULT_MODEL;
    this.minConfidence = options.minConfidence !== undefined ? Number(options.minConfidence) : DEFAULT_MIN_CONFIDENCE;
    this.timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl || global.fetch;
    this.cooldownUntil = 0;
    this.lastRateLimit = null;
    this.callCount = 0;
    this.hitCount = 0;
  }

  isAvailable() {
    if (!this.enabled || !this.apiKey || typeof this.fetchImpl !== 'function') return false;
    return Date.now() >= this.cooldownUntil;
  }

  getStatus() {
    return {
      enabled: this.enabled,
      hasApiKey: Boolean(this.apiKey),
      model: this.model,
      cooldownRemainingMs: Math.max(0, this.cooldownUntil - Date.now()),
      callCount: this.callCount,
      hitCount: this.hitCount,
      rateLimit: this.lastRateLimit
    };
  }

  /**
   * Cari target UI di dalam hasil `captureScreen()` memakai Groq Vision ($0).
   */
  async locateTarget(capture, target, options = {}) {
    const query = String(target || '').trim();
    if (!query) return { ok: false, found: false, code: 'EMPTY_TARGET', error: 'Target kosong.' };
    if (!this.enabled) return { ok: false, found: false, code: 'VISION_DISABLED', error: 'Vision dinonaktifkan.' };
    if (!this.apiKey) return { ok: false, found: false, code: 'NO_API_KEY', error: 'GROQ_API_KEY tidak tersedia.' };
    if (Date.now() < this.cooldownUntil) {
      return { ok: false, found: false, code: 'RATE_LIMITED', error: 'Groq Vision sedang cooldown kuota.' };
    }
    if (!capture || !capture.ok || !capture.imageB64) {
      return { ok: false, found: false, code: 'NO_CAPTURE', error: 'Screenshot tidak tersedia.' };
    }

    const sw = Number(capture.screenWidth) || Number(capture.width) || 0;
    const sh = Number(capture.screenHeight) || Number(capture.height) || 0;
    if (sw <= 100 || sh <= 100) {
      return { ok: false, found: false, code: 'INVALID_SCREEN', error: 'Dimensi layar tidak valid.' };
    }

    const winInfo = [];
    if (capture.processName) winInfo.push(`active_app="${capture.processName}"`);
    if (capture.windowTitle) winInfo.push(`window_title="${String(capture.windowTitle).slice(0, 80)}"`);
    if (options.windowRect && options.windowRect.w > 100 && options.windowRect.h > 100) {
      const wr = options.windowRect;
      const wx1 = Math.max(0, Math.round((wr.x / sw) * 1000));
      const wy1 = Math.max(0, Math.round((wr.y / sh) * 1000));
      const wx2 = Math.min(1000, Math.round(((wr.x + wr.w) / sw) * 1000));
      const wy2 = Math.min(1000, Math.round(((wr.y + wr.h) / sh) * 1000));
      winInfo.push(`active_window_box=[${wx1},${wy1},${wx2},${wy2}]`);
    }

    const hintBlock = buildCompactUiHints(options.uiHints);
    const userText = [
      `Locate this UI target to click: "${query}"`,
      winInfo.length ? `Context: ${winInfo.join(', ')}` : '',
      hintBlock
    ].filter(Boolean).join('\n');

    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || this.timeoutMs);
    this.callCount += 1;

    try {
      const mime = capture.mime || 'image/jpeg';
      const res = await this.fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json'
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: options.model || this.model,
          temperature: 0,
          max_tokens: 180,
          messages: [
            { role: 'system', content: LOCATE_SYSTEM_PROMPT },
            {
              role: 'user',
              content: [
                { type: 'text', text: userText },
                { type: 'image_url', image_url: { url: `data:${mime};base64,${capture.imageB64}` } }
              ]
            }
          ]
        })
      });

      const remainingReq = res.headers?.get?.('x-ratelimit-remaining-requests');
      const remainingTok = res.headers?.get?.('x-ratelimit-remaining-tokens');
      if (remainingReq !== null && remainingReq !== undefined) {
        this.lastRateLimit = {
          remainingRequests: Number(remainingReq),
          remainingTokens: Number(remainingTok || 0),
          updatedAt: Date.now()
        };
      }

      if (res.status === 429) {
        const bodyTxt = await res.text().catch(() => '');
        const waitMs = parseCooldownMs(bodyTxt);
        this.cooldownUntil = Date.now() + waitMs;
        return { ok: false, found: false, code: 'RATE_LIMITED', cooldownMs: waitMs, error: 'Batas kuota Groq Vision tercapai.' };
      }
      if (!res.ok) {
        const bodyTxt = await res.text().catch(() => '');
        return { ok: false, found: false, code: `HTTP_${res.status}`, error: bodyTxt.slice(0, 180) || `HTTP ${res.status}` };
      }

      const data = await res.json();
      const rawContent = data?.choices?.[0]?.message?.content || '';
      const parsed = extractJsonObject(rawContent);
      const latencyMs = Date.now() - startedAt;

      if (!parsed || parsed.found !== true) {
        return {
          ok: true,
          found: false,
          source: 'vision',
          model: options.model || this.model,
          reason: String(parsed?.reason || 'tidak terlihat').slice(0, 100),
          latencyMs
        };
      }

      const confidence = parsed.confidence !== undefined ? Number(parsed.confidence) : 0.7;
      if (!Number.isFinite(confidence) || confidence < (options.minConfidence ?? this.minConfidence)) {
        return {
          ok: true,
          found: false,
          source: 'vision',
          reason: `confidence rendah (${confidence})`,
          latencyMs
        };
      }

      const rect = normBoxToScreenRect(parsed, sw, sh);
      if (!rect) {
        return {
          ok: true,
          found: false,
          source: 'vision',
          reason: 'koordinat tidak valid',
          latencyMs
        };
      }

      this.hitCount += 1;
      return {
        ok: true,
        found: true,
        source: 'vision',
        model: options.model || this.model,
        label: String(parsed.label || query).trim().slice(0, 80),
        confidence: Number(confidence.toFixed(2)),
        rect,
        x: rect.centerX,
        y: rect.centerY,
        text: String(parsed.label || query).trim().slice(0, 80),
        latencyMs
      };
    } catch (err) {
      const msg = err?.name === 'AbortError' ? 'Timeout Groq Vision.' : (err?.message || 'Gagal memanggil Groq Vision.');
      return { ok: false, found: false, code: 'VISION_ERROR', error: msg, latencyMs: Date.now() - startedAt };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Meminta Groq Vision memilih 1 sel grid (A0..J9) dari gambar ber-grid Set-of-Mark.
   * Jauh lebih akurat daripada regresi koordinat mentah pada qwen/qwen3.8-27b!
   */
  async pickGridCell(gridCap, target, options = {}) {
    const query = String(target || '').trim();
    if (!query) return { ok: false, found: false, code: 'EMPTY_TARGET' };
    if (!this.isAvailable()) {
      return { ok: false, found: false, code: Date.now() < this.cooldownUntil ? 'RATE_LIMITED' : 'VISION_UNAVAILABLE' };
    }
    if (!gridCap || !gridCap.ok || !gridCap.imageB64) {
      return { ok: false, found: false, code: 'NO_CAPTURE' };
    }

    const cols = Number(gridCap.cols) || 10;
    const rows = Number(gridCap.rows) || 10;
    const maxColLetter = GRID_LETTERS[Math.min(cols, GRID_LETTERS.length) - 1];
    const region = {
      x: Number(gridCap.regionX) || 0,
      y: Number(gridCap.regionY) || 0,
      w: Number(gridCap.regionW) || Number(gridCap.screenWidth) || Number(gridCap.width) || 0,
      h: Number(gridCap.regionH) || Number(gridCap.screenHeight) || Number(gridCap.height) || 0
    };

    const userText = [
      `Grid size: ${cols} columns (A-${maxColLetter}) x ${rows} rows (0-${rows - 1}).`,
      `Target to find: "${query}"`,
      options.stageLabel ? `View: ${options.stageLabel}` : '',
      gridCap.processName ? `Active app: ${gridCap.processName}${gridCap.windowTitle ? ` (${String(gridCap.windowTitle).slice(0, 60)})` : ''}` : ''
    ].filter(Boolean).join('\n');

    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || this.timeoutMs);
    this.callCount += 1;

    try {
      const res = await this.fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json'
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: options.model || this.model,
          temperature: 0,
          max_tokens: 120,
          messages: [
            { role: 'system', content: GRID_SYSTEM_PROMPT },
            {
              role: 'user',
              content: [
                { type: 'text', text: userText },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${gridCap.imageB64}` } }
              ]
            }
          ]
        })
      });

      const remainingReq = res.headers?.get?.('x-ratelimit-remaining-requests');
      const remainingTok = res.headers?.get?.('x-ratelimit-remaining-tokens');
      if (remainingReq !== null && remainingReq !== undefined) {
        this.lastRateLimit = {
          remainingRequests: Number(remainingReq),
          remainingTokens: Number(remainingTok || 0),
          updatedAt: Date.now()
        };
      }

      if (res.status === 429) {
        const bodyTxt = await res.text().catch(() => '');
        const waitMs = parseCooldownMs(bodyTxt);
        this.cooldownUntil = Date.now() + waitMs;
        return { ok: false, found: false, code: 'RATE_LIMITED', cooldownMs: waitMs, error: 'Batas kuota Groq Vision tercapai.' };
      }
      if (!res.ok) {
        const bodyTxt = await res.text().catch(() => '');
        return { ok: false, found: false, code: `HTTP_${res.status}`, error: bodyTxt.slice(0, 180) };
      }

      const data = await res.json();
      const parsed = extractJsonObject(data?.choices?.[0]?.message?.content || '');
      const latencyMs = Date.now() - startedAt;
      if (!parsed || parsed.found !== true || !parsed.cell) {
        return { ok: true, found: false, reason: String(parsed?.reason || 'tidak terlihat'), latencyMs };
      }

      const confidence = parsed.confidence !== undefined ? Number(parsed.confidence) : 0.7;
      if (!Number.isFinite(confidence) || confidence < (options.minConfidence ?? this.minConfidence)) {
        return { ok: true, found: false, reason: `confidence rendah (${confidence})`, latencyMs };
      }

      const cellRect = cellToScreenRect(parsed.cell, region, cols, rows);
      if (!cellRect) {
        return { ok: true, found: false, reason: `label sel invalid (${parsed.cell})`, latencyMs };
      }

      return {
        ok: true,
        found: true,
        cell: cellRect.cell,
        rect: cellRect,
        label: String(parsed.label || query).trim().slice(0, 80),
        confidence: Number(confidence.toFixed(2)),
        latencyMs
      };
    } catch (err) {
      const msg = err?.name === 'AbortError' ? 'Timeout Groq Vision.' : (err?.message || 'Gagal memanggil Groq Vision.');
      return { ok: false, found: false, code: 'VISION_ERROR', error: msg, latencyMs: Date.now() - startedAt };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 2-Stage Coarse-to-Fine Set-of-Mark Visual Grounding (Universal untuk SEMUA aplikasi & ikon mini!):
   * - Stage 1: Grid 10x10 pada jendela aktif (atau layar penuh untuk taskbar/Start) -> temukan area kasar.
   * - Stage 2: Zoom crop (+35% padding) dengan Grid 6x6 -> presisi piksel tinggi (<= ±25px!).
   * - Bonus snap: jika ada tepat 1 elemen UIA interaktif kecil di dalam sel Stage 2, snap ke pusat UIA!
   */
  async locateWithGrid(nativeHost, target, options = {}) {
    if (!nativeHost || typeof nativeHost.captureGrid !== 'function') {
      return { ok: false, found: false, code: 'NO_GRID_CAPTURE' };
    }
    if (!this.isAvailable()) {
      return { ok: false, found: false, code: Date.now() < this.cooldownUntil ? 'RATE_LIMITED' : 'VISION_UNAVAILABLE' };
    }

    const totalStart = Date.now();
    const wantsDesktopChrome = /\b(?:taskbar|start|windows logo|system tray|clock|jam|tray|notification|desktop|dock)\b/i.test(String(target || ''));
    const wr = (!wantsDesktopChrome && options.windowRect && options.windowRect.w >= 220 && options.windowRect.h >= 220)
      ? options.windowRect
      : null;

    const s1Cap = await nativeHost.captureGrid({
      maskPasswords: true,
      region: wr || undefined,
      cols: wr ? 8 : 10,
      rows: wr ? 8 : 10,
      maxEdge: 1024,
      quality: 74,
      includeThumb: true
    }).catch(() => null);

    if (!s1Cap || !s1Cap.ok || !s1Cap.imageB64) {
      return { ok: false, found: false, code: 'CAPTURE_FAILED' };
    }

    const sw = Number(s1Cap.screenWidth) || Number(s1Cap.width) || 1920;
    const sh = Number(s1Cap.screenHeight) || Number(s1Cap.height) || 1200;

    const s1Pick = await this.pickGridCell(s1Cap, target, {
      ...options,
      stageLabel: wr ? 'Active application window' : 'Full desktop screen'
    });
    if (!s1Pick || !s1Pick.ok || !s1Pick.found) {
      return { ...s1Pick, capture: s1Cap, stage: 1, latencyMs: Date.now() - totalStart };
    }

    // Optimasi besar (hemat 50% token & waktu!): bila tepat 1 elemen UIA interaktif kecil
    // jatuh di dalam sel Stage 1, langsung SNAP tanpa memanggil Stage 2!
    let finalRect = s1Pick.rect;
    let finalCell = s1Pick.cell;
    let finalLabel = s1Pick.label;
    let finalConfidence = s1Pick.confidence;
    let stages = 1;
    let uiaSnap = pickGridTarget(s1Pick.rect, options.uiHints);

    if (uiaSnap && uiaSnap.rect) {
      finalRect = { ...uiaSnap.rect };
      if (uiaSnap.name) finalLabel = uiaSnap.name;
    } else if (s1Pick.rect.w > 90 || s1Pick.rect.h > 90) {
      // Hanya jalankan Stage 2 zoomed crop bila UIA tidak punya 1 kandidat tunggal (mis. ikon murni / Canvas / WebView!)
      const zoomRegion = expandRegion(s1Pick.rect, 0.35, sw, sh);
      const s2Cap = await nativeHost.captureGrid({
        maskPasswords: true,
        region: zoomRegion,
        cols: 6,
        rows: 6,
        maxEdge: 640,
        quality: 74,
        includeThumb: false
      }).catch(() => null);

      if (s2Cap && s2Cap.ok && s2Cap.imageB64) {
        const s2Pick = await this.pickGridCell(s2Cap, target, {
          ...options,
          stageLabel: 'Zoomed crop around the target (pick the exact center cell)'
        });
        if (s2Pick && s2Pick.ok && s2Pick.found && s2Pick.rect) {
          finalRect = s2Pick.rect;
          finalCell = `${s1Pick.cell}->${s2Pick.cell}`;
          finalLabel = s2Pick.label || finalLabel;
          finalConfidence = Math.min(finalConfidence, s2Pick.confidence);
          stages = 2;
          uiaSnap = pickGridTarget(finalRect, options.uiHints);
          if (uiaSnap && uiaSnap.rect) {
            finalRect = { ...uiaSnap.rect };
            if (uiaSnap.name) finalLabel = uiaSnap.name;
          }
        }
      }
    }

    this.hitCount += 1;
    return {
      ok: true,
      found: true,
      source: 'vision',
      mode: uiaSnap ? 'som-grid+uia-snap' : 'som-grid',
      model: options.model || this.model,
      stages,
      cell: finalCell,
      label: finalLabel,
      text: finalLabel,
      confidence: finalConfidence,
      rect: finalRect,
      x: finalRect.centerX,
      y: finalRect.centerY,
      capture: s1Cap,
      latencyMs: Date.now() - totalStart
    };
  }
}

module.exports = {
  VisionGrounder,
  normBoxToScreenRect,
  cellToScreenRect,
  expandRegion,
  pickGridTarget,
  extractJsonObject,
  parseCooldownMs,
  buildCompactUiHints,
  DEFAULT_MODEL
};
