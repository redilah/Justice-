/**
 * Justice King v2.0 — Konfigurasi Aplikasi
 * 100% Local OS Control + $0 Free Tier STT (Groq Whisper + fallback ONNX lokal)
 * Tidak menggunakan Cloud LLM API berbayar.
 */
const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '.env');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined && val !== '') {
      process.env[key] = val;
    }
  }
}

loadEnvFile(ENV_PATH);

function parseBool(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(val).trim());
}

const config = {
  APP_NAME: 'Justice King',
  VERSION: '2.0.0',
  PORT: Number(process.env.PORT) || 3741,
  HOST: '127.0.0.1',

  // Mode operasi default: 'live' atau 'dry-run' (aman tanpa klik nyata)
  MODE: process.env.JUSTICE_MODE === 'dry-run' ? 'dry-run' : 'live',

  // STT Hibrida: Groq Whisper Large-v3 ($0 Free Tier) + fallback lokal ONNX
  GROQ_API_KEY: process.env.GROQ_API_KEY || '',
  STT_LANGUAGE: process.env.STT_LANGUAGE || 'auto', // 'auto' | 'id' | 'en'
  STT_EARLY: process.env.STT_EARLY || 'auto',       // 'auto' (lokal saja) | 'on' | 'off'

  // Groq Free-Tier Router ($0 Free Tier, 0 MB RAM laptop Intel N100)
  // Hanya dipanggil bila perintah cepat lokal 0ms tidak langsung cocok.
  GROQ_ROUTER_ENABLED: parseBool(process.env.JUSTICE_GROQ_ROUTER, true),
  GROQ_ROUTER_MODEL: process.env.GROQ_ROUTER_MODEL || 'openai/gpt-oss-120b',
  GROQ_ROUTER_FALLBACK_MODELS: process.env.GROQ_ROUTER_FALLBACK_MODELS
    ? String(process.env.GROQ_ROUTER_FALLBACK_MODELS).split(',').map((s) => s.trim()).filter(Boolean)
    : ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
  // Groq Free-Tier Universal Vision Grounder ($0 Free Tier, fallback hanya saat UIA + OCR gagal!)
  GROQ_VISION_ENABLED: parseBool(process.env.JUSTICE_GROQ_VISION, true),
  GROQ_VISION_MODEL: process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b',
  UI_CACHE_ENABLED: parseBool(process.env.JUSTICE_UI_CACHE, true),
  UI_CACHE_FILE: path.join(__dirname, 'data', 'ui_cache.json'),
  VISION_VERIFY_CHANGE_THRESHOLD: 0.35,
  SPEAKER_PEAK_THRESHOLD: Number(process.env.SPEAKER_PEAK_THRESHOLD) || 0.04,

  // Edge Neural TTS ($0)
  EDGE_VOICE: process.env.EDGE_VOICE || 'id-ID-ArdiNeural',

  // Safety & Privacy (adaptasi Freefall v0.3.0)
  CONFIRMATIONS: parseBool(process.env.JUSTICE_CONFIRMATIONS, true),
  MASK_PASSWORDS: parseBool(process.env.JUSTICE_MASK_PASSWORDS, true),
  USER_INTERRUPT_YIELD: parseBool(process.env.JUSTICE_INTERRUPT_YIELD, true),
  KILLSWITCH_WINDOW_MS: 1000,
  MAX_TYPE_CHARS: 1000,
  TYPE_GAP_MS: 3,
  DICTATION_TYPE_GAP_MS: 3,
  DICTATION_IDLE_TIMEOUT_MS: 10 * 60 * 1000,

  // Capture ChangeGate
  VISION_INTERVAL_MS: Number(process.env.VISION_INTERVAL_MS) || 1200,
  CHANGE_GATE_THRESHOLD: 1.5,
  CHANGE_GATE_HEARTBEAT_MS: 2000,

  // Branding & Runtime Memory (terpisah dari rule file GEMINI.md)
  ORANGE_COLOR: '#F59E0B',
  MEMORY_FILE: path.join(__dirname, 'data', 'memory.md')
};

module.exports = config;
