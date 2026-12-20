/**
 * Justice King — Living Buddy Companion Engine (public/buddy.js)
 *
 * Dibangun ulang TOTAL dari nol, mengadopsi matematika Flight.swift + BuddyModel.swift Freefall:
 * - Posisi awal & istirahat: tengah-bawah layar (50% W, 72% H), bebas di-drag ke mana saja.
 * - Quadratic Bezier Flight: melengkung ke atas, miring mengikuti arah gerak (tilt),
 *   membesar halus di puncak, dan meninggalkan jejak titik cahaya (trail dots).
 * - Animasi 60fps berbasis GPU `transform: translate3d(...)` dengan napas halus (idle)
 *   dan orbit lembut + spinner ring berputar saat berpikir / memproses!
 * - Pill progres kaca + bubble transkrip/jawaban dengan efek ketik (type-on 22ms/huruf).
 * - FIX KECEPATAN SUARA:
 *     * Hapus bug `?early=1` saat Groq aktif (langsung kirim ke Groq whisper-large-v3 ~375ms!)
 *     * Downsampling 48kHz -> 16kHz dengan box-filter averaging (suara jauh lebih jernih)
 *     * Hangover 320ms responsif + langsung tampilkan "Memahami…" saat ucapan selesai
 */
'use strict';

const rootEl = document.getElementById('buddyRoot');
const visualEl = document.getElementById('buddyVisual');
const trailLayer = document.getElementById('trailLayer');
const targetBox = document.getElementById('targetBox');
const targetLabel = document.getElementById('targetLabel');
const statusPill = document.getElementById('statusPill');
const pillText = document.getElementById('pillText');
const bubbleEl = document.getElementById('speechBubble');
const hasElectron = Boolean(window.electronAPI);

// ─── Konstanta Ruang & Animasi ──────────────────────────────────────────────
const TRAIL_COUNT = 8;
const TRAIL_STEP_MS = 24;
const MAX_TILT_DEG = 28;
const trailDots = [];

for (let i = 0; i < TRAIL_COUNT; i++) {
  const d = document.createElement('div');
  d.className = 'trail-dot';
  const size = Math.max(2, 8 - i * 0.75);
  d.style.width = `${size}px`;
  d.style.height = `${size}px`;
  d.style.opacity = '0';
  trailLayer.appendChild(d);
  trailDots.push(d);
}

function vw() { return window.innerWidth || 1920; }
function vh() { return window.innerHeight || 1080; }
// Posisi diam: tengah horizontal tepat di dekat kamera laptop (agak ke atas, adaptif ke semua ukuran layar)
function homePoint() {
  return {
    x: Math.round(vw() * 0.5) - 14,
    y: Math.max(8, Math.min(18, Math.round(vh() * 0.012)))
  };
}
function centerPoint() { return { x: Math.round(vw() * 0.5) - 14, y: Math.round(vh() * 0.44) }; }

// State fisik Buddy
let pos = homePoint();
let anchor = { ...pos };
let flight = null;          // { sx, sy, cx, cy, ex, ey, start, dur }
let modeState = 'idle';     // idle|hover|pressed|listening|thinking|acting|dryrun|confirm|success|stopped|error
let orbitActive = false;
let orbitCenter = centerPoint();
let orbitStart = 0;
let shakeUntil = 0;
let hidePillTimer = null;
let hideBubbleTimer = null;
let hideTargetTimer = null;
let returnHomeTimer = null;
let bubbleAnim = null;      // { fullText, style, start }

// Status backend (di-cache agar tahu apakah Groq aktif)
let hasGroqKey = true;
const URL_SCALE = Number(new URLSearchParams(window.location.search).get('scale')) || 0;
function toCssCoord(x, y, evt) {
  const dpr = (evt && evt.scaleFactor) || URL_SCALE || window.devicePixelRatio || 1;
  if (evt && evt.coordSpace === 'css') return { x, y };
  // NativeHost (SetProcessDPIAware) memakai piksel fisik (mis. 1920x1200 pada DPI 150%),
  // sedangkan Electron overlay memakai DIP CSS (mis. 1280x752).
  const ox = (evt && Number(evt.originX)) || 0;
  const oy = (evt && Number(evt.originY)) || 0;
  return {
    x: Math.round((Number(x) - ox * dpr) / dpr),
    y: Math.round((Number(y) - oy * dpr) / dpr)
  };
}
function toCssRect(rect, evt) {
  if (!rect) return null;
  const dpr = (evt && evt.scaleFactor) || URL_SCALE || window.devicePixelRatio || 1;
  if (evt && evt.coordSpace === 'css') return rect;
  const ox = (evt && Number(evt.originX)) || 0;
  const oy = (evt && Number(evt.originY)) || 0;
  const x = Math.round((Number(rect.x) - ox * dpr) / dpr);
  const y = Math.round((Number(rect.y) - oy * dpr) / dpr);
  const w = Math.round(Number(rect.w) / dpr);
  const h = Math.round(Number(rect.h) / dpr);
  return {
    x: Math.max(0, x),
    y: Math.max(0, y),
    w: Math.max(12, Math.min(vw() - Math.max(0, x), w)),
    h: Math.max(12, Math.min(vh() - Math.max(0, y), h))
  };
}

// Audio & TTS
let audioCtx = null;
let vad = null;
let isSpeaking = false;
let currentAudio = null;
let earlyPromise = null;
let isBusy = false;

// Drag & Hover
let isDown = false;
let isDragging = false;
let dragStart = { x: 0, y: 0 };
let dragOffset = { x: 0, y: 0 };
let captured = false;

// ─── Matematika Quadratic Bezier Flight (Flight.swift) ──────────────────────
function easeInOutCubic(u) {
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function bezierPoint(f, e) {
  const a = (1 - e) * (1 - e);
  const b = 2 * (1 - e) * e;
  const c = e * e;
  return {
    x: a * f.sx + b * f.cx + c * f.ex,
    y: a * f.sy + b * f.cy + c * f.ey
  };
}

function bezierTangent(f, e) {
  return {
    x: 2 * (1 - e) * (f.cx - f.sx) + 2 * e * (f.ex - f.cx),
    y: 2 * (1 - e) * (f.cy - f.sy) + 2 * e * (f.ey - f.cy)
  };
}

function flyTo(tx, ty, opts = {}) {
  const ex = Math.max(24, Math.min(vw() - 36, tx));
  const ey = Math.max(24, Math.min(vh() - 36, ty));
  const sx = pos.x;
  const sy = pos.y;
  const dx = ex - sx;
  const dy = ey - sy;
  const dist = Math.hypot(dx, dy);

  if (dist < 4) {
    pos.x = ex;
    pos.y = ey;
    anchor = { x: ex, y: ey };
    if (opts.onArrive) opts.onArrive();
    return;
  }

  // Normal ke arah atas layar (Y negatif) agar lintasan selalu melengkung indah
  const d = Math.max(0.001, dist);
  let nx = -dy / d;
  let ny = dx / d;
  if (ny > 0 || (ny === 0 && nx > 0)) { nx = -nx; ny = -ny; }
  const lift = Math.min(130, Math.max(28, dist * 0.22));
  const cx = (sx + ex) / 2 + nx * lift;
  const cy = (sy + ey) / 2 + ny * lift;
  const dur = opts.duration || Math.min(620, Math.max(240, 200 + dist * 0.38));

  orbitActive = false;
  anchor = { x: ex, y: ey };
  flight = {
    sx, sy, cx, cy, ex, ey,
    start: performance.now(),
    dur,
    onArrive: opts.onArrive || null
  };
}

function clearTrail() {
  for (let i = 0; i < trailDots.length; i++) {
    trailDots[i].style.opacity = '0';
  }
}

// ─── Render Loop 60fps ──────────────────────────────────────────────────────
function frameLoop(now) {
  let tilt = 0;
  let scale = 1;
  let renderX = pos.x;
  let renderY = pos.y;

  if (flight) {
    const u = Math.min(1, Math.max(0, (now - flight.start) / flight.dur));
    const e = easeInOutCubic(u);
    const pt = bezierPoint(flight, e);
    const tan = bezierTangent(flight, e);
    pos.x = pt.x;
    pos.y = pt.y;
    renderX = pt.x;
    renderY = pt.y;

    let angle = (Math.atan2(tan.y, tan.x) * 180) / Math.PI + 135;
    while (angle > 180) angle -= 360;
    while (angle < -180) angle += 360;
    const w = Math.sin(Math.PI * u);
    tilt = Math.max(-MAX_TILT_DEG, Math.min(MAX_TILT_DEG, angle * w));
    scale = 1 + 0.14 * w;

    // Jejak titik cahaya di belakang buddy
    for (let i = 0; i < TRAIL_COUNT; i++) {
      const sampleT = now - (i + 1) * TRAIL_STEP_MS;
      if (sampleT <= flight.start) {
        trailDots[i].style.opacity = '0';
        continue;
      }
      const su = Math.min(1, Math.max(0, (sampleT - flight.start) / flight.dur));
      const tp = bezierPoint(flight, easeInOutCubic(su));
      const k = i / (TRAIL_COUNT - 1);
      trailDots[i].style.transform = `translate3d(${(tp.x + 6).toFixed(1)}px, ${(tp.y + 6).toFixed(1)}px, 0)`;
      trailDots[i].style.opacity = String((0.58 * (1 - k)).toFixed(2));
    }

    if (u >= 1) {
      const cb = flight.onArrive;
      flight = null;
      clearTrail();
      if (cb) cb();
    }
  } else if (orbitActive && !isDragging) {
    // Orbit lembut di tengah layar saat berpikir / menunggu jawaban!
    const t = (now - orbitStart) / 1000;
    const rx = 28;
    const ry = 14;
    pos.x = orbitCenter.x + Math.cos(t * 2.8) * rx;
    pos.y = orbitCenter.y + Math.sin(t * 2.8) * ry;
    renderX = pos.x;
    renderY = pos.y;
    tilt = Math.sin(t * 2.8) * 14;
    scale = 1.05 + Math.sin(t * 5.6) * 0.04;
  } else if (!isDragging) {
    // Saat belum ada tugas: diam tenang di dekat kamera (tanpa bobbing/gerak-gerak sendiri)
    renderX = pos.x;
    renderY = pos.y;
  }

  // Efek getar singkat saat error/stop
  if (now < shakeUntil) {
    renderX += Math.sin(now * 0.075) * 6;
  }

  // Flip pill/bubble agar tidak pernah terpotong di tepi layar
  rootEl.classList.toggle('flip-left', renderX > vw() - 340);
  rootEl.classList.toggle('flip-up', renderY > vh() - 150);

  rootEl.style.transform = `translate3d(${renderX.toFixed(1)}px, ${renderY.toFixed(1)}px, 0)`;
  visualEl.style.transform = `rotate(${tilt.toFixed(1)}deg) scale(${scale.toFixed(3)})`;

  // Animasi ketik (type-on) untuk bubble jawaban
  if (bubbleAnim && bubbleAnim.style === 'say') {
    const len = bubbleAnim.fullText.length;
    const perMs = Math.min(22, 900 / Math.max(1, len));
    const vis = Math.min(len, Math.max(0, Math.floor((now - bubbleAnim.start) / perMs)));
    bubbleEl.textContent = bubbleAnim.fullText.slice(0, vis);
    if (vis >= len) {
      bubbleAnim = null;
    }
  }

  requestAnimationFrame(frameLoop);
}
requestAnimationFrame(frameLoop);

// ─── Helper UI & State ──────────────────────────────────────────────────────
const ALL_STATES = ['idle', 'hover', 'pressed', 'listening', 'thinking', 'acting', 'dryrun', 'confirm', 'success', 'stopped', 'error'];

function setState(state) {
  const mapped = state === 'executing' ? 'acting' : state;
  modeState = ALL_STATES.includes(mapped) ? mapped : 'idle';
  rootEl.classList.remove(...ALL_STATES.map((s) => `state-${s}`));
  rootEl.classList.add(`state-${modeState}`);
}

function triggerRipple() {
  rootEl.classList.remove('ripple');
  void rootEl.offsetWidth;
  rootEl.classList.add('ripple');
  setTimeout(() => rootEl.classList.remove('ripple'), 460);
}

function showPill(text, autoHideMs = 0) {
  if (hidePillTimer) clearTimeout(hidePillTimer);
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) {
    statusPill.classList.add('hidden');
    return;
  }
  // Jaga pill selalu ringkas & rapi (maks 32 karakter)
  pillText.textContent = raw.length > 32 ? raw.slice(0, 31).trimEnd() + '…' : raw;
  statusPill.classList.remove('hidden');
  if (autoHideMs > 0) {
    hidePillTimer = setTimeout(() => statusPill.classList.add('hidden'), autoHideMs);
  }
}

function showBubble(text, style = 'say', durationMs = 4500) {
  if (hideBubbleTimer) clearTimeout(hideBubbleTimer);
  const clean = String(text || '').trim();
  if (!clean) {
    bubbleEl.classList.add('hidden');
    bubbleAnim = null;
    return;
  }
  bubbleEl.classList.toggle('transcript', style === 'transcript');
  bubbleEl.classList.remove('hidden');
  if (style === 'say') {
    bubbleEl.textContent = '';
    bubbleAnim = { fullText: clean, style: 'say', start: performance.now() };
  } else {
    bubbleAnim = null;
    bubbleEl.textContent = clean;
  }
  if (durationMs > 0) {
    hideBubbleTimer = setTimeout(() => {
      bubbleEl.classList.add('hidden');
      bubbleAnim = null;
    }, durationMs);
  }
}

function showTargetBox(rect, label, variant = 'live', ms = 1400) {
  if (!rect || rect.w <= 0 || rect.h <= 0) return;
  if (hideTargetTimer) clearTimeout(hideTargetTimer);
  targetBox.style.left = `${Math.round(rect.x - 4)}px`;
  targetBox.style.top = `${Math.round(rect.y - 4)}px`;
  targetBox.style.width = `${Math.round(rect.w + 8)}px`;
  targetBox.style.height = `${Math.round(rect.h + 8)}px`;
  targetLabel.textContent = label || '';
  targetBox.classList.remove('dryrun', 'confirm');
  if (variant === 'dryrun') targetBox.classList.add('dryrun');
  if (variant === 'confirm') targetBox.classList.add('confirm');
  targetBox.classList.add('visible');
  hideTargetTimer = setTimeout(() => targetBox.classList.remove('visible'), ms);
}

function scheduleHome(delayMs = 2600) {
  if (returnHomeTimer) clearTimeout(returnHomeTimer);
  returnHomeTimer = setTimeout(() => {
    if (isBusy || isDragging || modeState === 'listening' || modeState === 'confirm') return;
    const h = homePoint();
    orbitActive = false;
    setState('idle');
    flyTo(h.x, h.y, { duration: 480 });
  }, delayMs);
}

// ─── Handler Event dari Backend (IPC / SSE) ─────────────────────────────────
function handleCursorEvent(evt) {
  if (!evt) return;
  if (returnHomeTimer) clearTimeout(returnHomeTimer);

  if (evt.type === 'thinking') {
    setState('thinking');
    showPill(evt.label || 'Berpikir…');
    const c = centerPoint();
    orbitCenter = c;
    flyTo(c.x, c.y, {
      duration: 320,
      onArrive: () => {
        if (modeState === 'thinking') {
          orbitStart = performance.now();
          orbitActive = true;
        }
      }
    });
    return;
  }

  if (evt.type === 'motion') {
    // Gerakan ekspresif untuk scroll / buka app / ketik / tab / dll.
    orbitActive = false;
    const cx = centerPoint().x;
    const cy = centerPoint().y;
    setState(evt.dryRun ? 'dryrun' : 'acting');
    if (evt.label) showPill(evt.label);

    if (evt.kind === 'scroll') {
      const targetY = evt.direction === 'down' ? Math.round(vh() * 0.72) : Math.round(vh() * 0.24);
      flyTo(cx, targetY, {
        duration: 320,
        onArrive: () => {
          triggerRipple();
          setState('success');
          showPill(evt.label || 'Scroll selesai', 1100);
          scheduleHome(1600);
        }
      });
    } else if (evt.kind === 'launch') {
      orbitCenter = { x: cx, y: cy };
      flyTo(cx, cy, {
        duration: 300,
        onArrive: () => {
          if (modeState === 'acting') {
            orbitStart = performance.now();
            orbitActive = true;
          }
        }
      });
    } else if (evt.kind === 'shortcut') {
      const tx = Math.round(cx + (Math.random() * 140 - 70));
      const ty = Math.round(cy + (Math.random() * 60 - 30));
      flyTo(tx, ty, { duration: 240, onArrive: triggerRipple });
    } else if (evt.kind === 'type') {
      flyTo(cx - 120, Math.round(vh() * 0.54), {
        duration: 240,
        onArrive: () => flyTo(cx + 120, Math.round(vh() * 0.54), { duration: 360 })
      });
    }
    return;
  }

  if (evt.type === 'target' && evt.rect) {
    orbitActive = false;
    const cssRect = toCssRect(evt.rect, evt);
    const cssPt = toCssCoord(evt.x ?? (evt.rect.x + evt.rect.w / 2), evt.y ?? (evt.rect.y + evt.rect.h / 2), evt);
    const variant = evt.state === 'confirm' ? 'confirm' : evt.dryRun ? 'dryrun' : 'live';
    if (cssRect) {
      showTargetBox(cssRect, evt.label, variant, variant === 'confirm' ? 5000 : 1600);
    }
    setState(evt.state || (evt.dryRun ? 'dryrun' : 'acting'));
    showPill(evt.label || (evt.dryRun ? 'Simulasi target' : 'Menjalankan…'), variant === 'confirm' ? 0 : 1800);
    flyTo(cssPt.x, cssPt.y, {
      duration: 340,
      onArrive: () => {
        triggerRipple();
        if (variant !== 'confirm') {
          setTimeout(() => {
            if (!isBusy) scheduleHome(2000);
          }, 260);
        }
      }
    });
    return;
  }

  if (evt.type === 'say') {
    orbitActive = false;
    const c = centerPoint();
    setState('success');
    showPill('Justice King', 2600);
    showBubble(evt.text, 'say', Math.max(4200, (evt.text || '').length * 48));
    flyTo(c.x, Math.round(vh() * 0.48), { duration: 300 });
    scheduleHome(Math.max(4800, (evt.text || '').length * 50));
    return;
  }

  if (evt.type === 'stopped') {
    orbitActive = false;
    targetBox.classList.remove('visible');
    shakeUntil = performance.now() + 340;
    setState('stopped');
    showPill('Dihentikan.', 1800);
    scheduleHome(2100);
    return;
  }

  if (evt.type === 'state') {
    if (evt.state === 'success') {
      orbitActive = false;
      triggerRipple();
      setState('success');
      showPill(evt.label || 'Selesai.', 1400);
      if (!flight) scheduleHome(2200);
    } else if (evt.state === 'error') {
      orbitActive = false;
      shakeUntil = performance.now() + 320;
      setState('error');
      showPill(evt.label || 'Gagal', 2200);
      if (!flight) scheduleHome(2500);
    } else {
      setState(evt.state);
    }
  }
}

// ─── Mouse Pass-Through, Drag, & Klik Buka Dashboard ────────────────────────
function setCapture(on) {
  if (on === captured) return;
  captured = on;
  if (hasElectron) window.electronAPI.setMousePassThrough(!on);
  if (!isBusy && modeState === 'idle' && on) setState('hover');
  if (!isBusy && modeState === 'hover' && !on) setState('idle');
}

rootEl.addEventListener('mouseenter', () => setCapture(true));
rootEl.addEventListener('mouseleave', () => { if (!isDragging) setCapture(false); });
rootEl.addEventListener('pointerdown', (e) => {
  isDown = true;
  isDragging = false;
  orbitActive = false;
  flight = null;
  clearTrail();
  dragStart = { x: e.clientX, y: e.clientY };
  dragOffset = { x: e.clientX - pos.x, y: e.clientY - pos.y };
  try { rootEl.setPointerCapture(e.pointerId); } catch (_) {}
  setState('pressed');
  e.preventDefault();
});
rootEl.addEventListener('pointermove', (e) => {
  if (!isDown) return;
  if (Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y) > 5) isDragging = true;
  if (isDragging) {
    pos.x = Math.max(12, Math.min(vw() - 32, e.clientX - dragOffset.x));
    pos.y = Math.max(12, Math.min(vh() - 32, e.clientY - dragOffset.y));
    anchor = { ...pos };
  }
});
rootEl.addEventListener('pointerup', () => {
  if (!isDown) return;
  isDown = false;
  if (!isDragging && hasElectron) {
    triggerRipple();
    window.electronAPI.openDashboard();
  }
  isDragging = false;
  setState(captured ? 'hover' : 'idle');
});

// ─── TTS Player + Barge-In Stop ─────────────────────────────────────────────
function stopSpeaking() {
  if (currentAudio) {
    try { currentAudio.pause(); } catch (_) {}
    currentAudio = null;
  }
  isSpeaking = false;
}

function speak(text) {
  const clean = String(text || '').trim();
  if (!clean) return Promise.resolve();
  stopSpeaking();
  isSpeaking = true;
  return new Promise((resolve) => {
    let settled = false;
    const audio = new Audio(`/api/tts?text=${encodeURIComponent(clean)}`);
    currentAudio = audio;
    const safetyTimer = setTimeout(done, 6000);
    function done() {
      if (settled) return;
      settled = true;
      clearTimeout(safetyTimer);
      if (currentAudio === audio) currentAudio = null;
      isSpeaking = false;
      resolve();
    }
    audio.onended = done;
    audio.onerror = done;
    audio.play().catch(done);
  });
}

// ─── Downsampler 48kHz -> 16kHz dengan Box-Filter Averaging ────────────────
function encodeWav16k(floatSamples, inputRate) {
  const ratio = inputRate / 16000;
  const outLen = Math.floor(floatSamples.length / ratio);
  const buffer = new ArrayBuffer(44 + outLen * 2);
  const view = new DataView(buffer);
  const ws = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); view.setUint32(4, 36 + outLen * 2, true); ws(8, 'WAVE');
  ws(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); ws(36, 'data'); view.setUint32(40, outLen * 2, true);

  let off = 44;
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(floatSamples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += floatSamples[j];
    const s = Math.max(-1, Math.min(1, sum / (end - start)));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  return buffer;
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function transcribeWav(wavBuf, early = false) {
  const res = await fetchWithTimeout(
    early ? '/api/voice?early=1' : '/api/voice',
    {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wavBuf
    },
    8000
  );
  if (!res.ok) return { text: '', engine: 'error', latencyMs: 0 };
  const data = await res.json();
  return { text: (data?.text || '').trim(), engine: data?.engine || '', latencyMs: data?.latencyMs || 0 };
}

async function handleUtterance(samples) {
  if (!samples || !audioCtx || isBusy) return;
  const durSec = samples.length / audioCtx.sampleRate;
  // Buang klik/pop mic yang terlalu pendek (<0.38s) agar tidak membakar kuota STT
  if (durSec < 0.38) {
    setState('idle');
    showPill('');
    return;
  }

  // Hemat kuota Groq Whisper: jika rekaman panjang (>5.5s) saat speaker sedang memutar video,
  // itu hampir pasti narasi/storytelling YouTube -> buang lokal tanpa memanggil API STT!
  if (durSec > 5.5) {
    try {
      const spk = await fetchWithTimeout('/api/speaker', {}, 800).then((r) => r.json());
      if (spk && spk.active) {
        setState('idle');
        showPill('');
        return;
      }
    } catch (_) {}
  }

  isBusy = true;
  if (returnHomeTimer) clearTimeout(returnHomeTimer);

  // Langsung tampilkan state berpikir di posisi dekat kamera tanpa lompat-lompat sebelum perintah dikenali
  showPill('');
  try {
    let sttRes;
    // PENTING: Hanya pakai earlyPromise bila mode OFFLINE murni!
    // Saat Groq aktif, kirim penuh langsung ke whisper-large-v3 (~375ms)!
    if (!hasGroqKey && earlyPromise) {
      sttRes = await earlyPromise;
      earlyPromise = null;
    } else {
      earlyPromise = null;
      sttRes = await transcribeWav(encodeWav16k(samples, audioCtx.sampleRate), false);
    }

    const transcript = (sttRes?.text || '').trim();
    if (!transcript) {
      orbitActive = false;
      setState('idle');
      return;
    }

    // Tunggu dulu hasil cek server agar suara video YouTube (ignored: true) tidak bikin buddy terbang!
    const cmdRes = await fetchWithTimeout(
      '/api/command',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: transcript, source: 'voice' })
      },
      12000
    );
    const result = await cmdRes.json();

    // Silent ignore: ini suara YouTube / narasi / storytelling — tetap diam tenang 100%!
    if (result && result.ignored) {
      orbitActive = false;
      setState('idle');
      showPill('');
      return;
    }

    // Baru tampilkan transkrip singkat setelah terkonfirmasi bukan suara video!
    showBubble(`“${transcript}”`, 'transcript', 1800);

    if (result && result.reply) {
      if (result.source === 'local-fallback') {
        showPill('Tidak bisa.', 1800);
      } else if (result.kind === 'chat' || result.kind === 'answer' || result.kind === 'unknown') {
        showBubble(result.reply, 'say', Math.max(4200, result.reply.length * 48));
        showPill('Menjawab', 1600);
      } else {
        showPill(result.reply, 1600);
      }
      await speak(result.reply);
    }

    if (result && result.ok && !result.needsConfirmation) {
      setState('success');
      if (!flight) scheduleHome(result.kind === 'chat' || result.kind === 'answer' ? 4800 : 2000);
    }
  } catch (err) {
    orbitActive = false;
    shakeUntil = performance.now() + 300;
    setState('error');
    showPill('Gagal memproses', 1800);
    scheduleHome(2200);
  } finally {
    isBusy = false;
  }
}

// ─── Bootstrap Mikrofon & Status ────────────────────────────────────────────
async function initAudio() {
  try {
    const st = await fetch('/api/status').then((r) => r.json());
    hasGroqKey = Boolean(st?.stt?.hasGroqKey);
  } catch (_) {}

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    });
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') await audioCtx.resume();

    vad = new window.JusticeVAD.AdaptiveEnergyVAD({
      rate: audioCtx.sampleRate,
      marginDb: 13.0,
      minDb: -38.0,
      startMs: 90,
      hangoverMs: 450,    // Cukup agar jeda alami "buka ... YouTube" tidak terpotong dua!
      noiseEscapeMs: 700,
      earlyPauseMs: 220
    });

    await audioCtx.audioWorklet.addModule('audio-worklet.js');
    const source = audioCtx.createMediaStreamSource(stream);
    const worklet = new AudioWorkletNode(audioCtx, 'justice-pcm-processor');
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    worklet.port.onmessage = (event) => {
      if (isSpeaking || isBusy) return;
      const events = vad.feed(event.data);
      for (const ev of events) {
        if (ev.kind === 'start') {
          earlyPromise = null;
          // Tetap diam di dekat kamera tanpa pill "Mendengarkan…" sebelum ada tugas
        } else if (ev.kind === 'early' && !hasGroqKey) {
          // Early transcription HANYA bila murni offline ONNX!
          earlyPromise = transcribeWav(encodeWav16k(ev.samples, audioCtx.sampleRate), true).catch(() => ({ text: '' }));
        } else if (ev.kind === 'early-cancel') {
          earlyPromise = null;
        } else if (ev.kind === 'end') {
          handleUtterance(ev.samples);
        }
      }
    };

    source.connect(worklet);
    worklet.connect(silentGain);
    silentGain.connect(audioCtx.destination);
  } catch (err) {
    showPill('Mic tidak aktif', 3000);
  }
}

// Subscribe IPC (Electron) atau SSE (browser)
if (hasElectron) {
  window.electronAPI.onCursorEvent(handleCursorEvent);
  window.electronAPI.onTtsStop(stopSpeaking);
} else {
  const es = new EventSource('/api/events');
  es.addEventListener('cursor', (e) => handleCursorEvent(JSON.parse(e.data)));
  es.addEventListener('tts-stop', stopSpeaking);
}

window.addEventListener('DOMContentLoaded', () => {
  // Langsung diam di dekat kamera (tengah atas) tanpa lompat-lompat
  const home = homePoint();
  pos = { ...home };
  anchor = { ...home };
  setState('idle');
  showPill('');
  setTimeout(initAudio, 250);
});

// Sesuaikan ulang posisi diam jika resolusi/ukuran layar berubah
window.addEventListener('resize', () => {
  if (!isBusy && !flight && !isDragging && modeState === 'idle') {
    const home = homePoint();
    pos = { ...home };
    anchor = { ...home };
  }
});
