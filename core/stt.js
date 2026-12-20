/**
 * Justice King v2.0 — Speech-to-Text Hibrida Bilingual (ID + EN)
 * 1. Primary: Groq Whisper Large-v3 ($0 Free Tier, ~150ms) bila GROQ_API_KEY ada.
 * 2. Fallback: @xenova/transformers Whisper ONNX lokal (100% offline).
 *
 * Perbaikan utama dari v1:
 * - Tidak lagi memaksa `language: 'english'` di mode lokal ONNX!
 *   (mendukung `auto`, `id`, atau `en` dari config.STT_LANGUAGE).
 * - Filter halusinasi diperbaiki agar kata perintah pendek ("stop", "ya", "batal", "oke", "tutup") tidak hilang.
 * - Mendukung Early Transcription (adaptasi Freefall `src/freefall/audio/early.py`).
 */
'use strict';

const wavefile = require('wavefile');
const config = require('../config');

let transformersModule = null;
let transcriber = null;
let initPromise = null;
let activeLocalModel = null;

function loadTransformers() {
  if (!transformersModule) {
    transformersModule = require('@xenova/transformers');
  }
  return transformersModule;
}

async function getLocalTranscriber() {
  if (transcriber) return transcriber;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { pipeline } = loadTransformers();
    try {
      // Utamakan whisper-tiny agar jauh lebih cepat di CPU Windows (fallback cepat)
      transcriber = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny', { quantized: true });
      activeLocalModel = 'whisper-tiny';
    } catch (_) {
      transcriber = await pipeline('automatic-speech-recognition', 'Xenova/whisper-base', { quantized: true });
      activeLocalModel = 'whisper-base';
    }
    return transcriber;
  })();

  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

const HALLUCINATION_PATTERNS = [
  /^(?:thank\s*you(?:\s+for\s+watching)?|thanks\s*for\s*watching|subtitles\s+by.*|terima\s*kasih(?:\s+sudah\s+menonton)?|subscribe|like\s+and\s+subscribe)\s*[.!?]*$/i,
  /^\[?(?:music|applause|laughter|blank_audio|silence|whisper|moan|groan|sigh)\]?$/i,
  /^\(.*?\)$/,
  /^[\s.\-_,!?]+$/
];

const KEEP_SHORT_COMMANDS = new Set([
  'ya', 'yes', 'iya', 'ok', 'oke', 'no', 'tidak', 'stop', 'batal', 'lagi',
  'enter', 'allow', 'deny', 'tutup', 'buka', 'maju', 'undo', 'find'
]);

function cleanTranscript(rawText) {
  if (!rawText) return '';
  let text = String(rawText).trim();
  if (!text) return '';

  // Hapus artefak pengulangan
  text = text.replace(/(\b[\w'-]+\b)(?:\s+\1\b){2,}/gi, '$1');
  text = text.replace(/(\b\w+\s+\w+\b)(?:\s+\1\b){2,}/gi, '$1');
  text = text.replace(/^[^\w#]+|[^\w.?!]+$/g, '').trim();

  const low = text.toLowerCase().replace(/[.!?]+$/g, '').trim();
  if (KEEP_SHORT_COMMANDS.has(low)) return low;

  for (const re of HALLUCINATION_PATTERNS) {
    if (re.test(text)) return '';
  }

  // Buang gumaman sangat pendek non-perintah
  if (low.length <= 2 && !KEEP_SHORT_COMMANDS.has(low)) return '';
  return text;
}

function normalizeFloat32Audio(samples) {
  let arr = Array.isArray(samples) ? samples[0] : samples;
  if (!(arr instanceof Float32Array)) {
    arr = Float32Array.from(arr || []);
  }
  let maxVal = 0;
  for (let i = 0; i < arr.length; i++) {
    const abs = Math.abs(arr[i]);
    if (abs > maxVal) maxVal = abs;
  }
  if (maxVal < 0.005) return null;
  if (maxVal < 0.85) {
    const scale = 0.85 / maxVal;
    const out = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i++) out[i] = arr[i] * scale;
    return out;
  }
  return arr;
}

const GROQ_STT_MODELS = ['whisper-large-v3-turbo', 'whisper-large-v3'];
const modelCooldownUntil = new Map(); // model -> epoch ms

function parseRetryAfterMs(errText) {
  const m = String(errText || '').match(/try again in\s+(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i);
  if (!m) return 5 * 60 * 1000;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const s = Number(m[3] || 0);
  const total = (h * 3600 + min * 60 + s) * 1000;
  return total > 0 ? Math.min(total, 60 * 60 * 1000) : 5 * 60 * 1000;
}

function getAvailableGroqModels() {
  const now = Date.now();
  return GROQ_STT_MODELS.filter((m) => (modelCooldownUntil.get(m) || 0) <= now);
}

function hasUsableAudioEnergy(wavBuffer) {
  if (!wavBuffer || wavBuffer.length <= 44 + 6400) return false; // < ~0.2s pada 16kHz 16-bit mono
  let maxAbs = 0;
  const end = Math.min(wavBuffer.length - 1, 44 + 160000);
  for (let i = 44; i < end; i += 2) {
    const sample = Math.abs(wavBuffer.readInt16LE(i));
    if (sample > maxAbs) maxAbs = sample;
    if (maxAbs >= 260) return true; // ~-42 dBFS cukup untuk bicara
  }
  return maxAbs >= 260;
}

async function transcribeWithGroq(audioBuffer, options = {}) {
  if (!config.GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY tidak tersedia');
  }
  const models = options.model ? [options.model] : getAvailableGroqModels();
  if (models.length === 0) {
    throw new Error('Semua model Groq STT sedang cooldown 429');
  }

  let lastErr = null;
  for (const model of models) {
    const startedAt = Date.now();
    const formData = new FormData();
    formData.append('file', new Blob([audioBuffer], { type: 'audio/wav' }), 'audio.wav');
    formData.append('model', model);
    formData.append('temperature', '0');

    const lang = options.language || config.STT_LANGUAGE || 'auto';
    if (lang === 'id' || lang === 'en') {
      formData.append('language', lang);
    }
    formData.append(
      'prompt',
      'Justice King voice commands (ID & EN): buka YouTube, buka WhatsApp, buka kalkulator, buka Spotify, buka Instagram, open YouTube, open WhatsApp, buka dashboard, tutup dashboard, kecilkan, perbesar, tutup, scroll bawah, scroll atas, geser lagi, jeda, pause, play, keluar dari videonya, pencet status, geser status, tulis dan kirim, stop, berhenti, ya, batal.'
    );

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.GROQ_API_KEY}` },
        body: formData,
        signal: controller.signal
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => '');
        if (res.status === 429) {
          const waitMs = parseRetryAfterMs(msg);
          modelCooldownUntil.set(model, Date.now() + waitMs);
        }
        lastErr = new Error(`Groq ${model} HTTP ${res.status}: ${msg.slice(0, 120)}`);
        continue;
      }
      const data = await res.json();
      return {
        text: cleanTranscript(data?.text || ''),
        engine: `groq-${model}`,
        latencyMs: Date.now() - startedAt
      };
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastErr || new Error('Semua model Groq STT gagal');
}

async function transcribeWithLocal(audioBuffer, options = {}) {
  const startedAt = Date.now();
  const asr = await getLocalTranscriber();

  const wav = new wavefile.WaveFile(audioBuffer);
  wav.toSampleRate(16000);
  wav.toBitDepth('32f');
  const samples = normalizeFloat32Audio(wav.getSamples());
  if (!samples || samples.length < 3200) {
    return { text: '', engine: `local-${activeLocalModel || 'onnx'}`, latencyMs: Date.now() - startedAt };
  }

  const lang = options.language || config.STT_LANGUAGE || 'auto';
  const asrOpts = {
    task: 'transcribe',
    chunk_length_s: 25,
    stride_length_s: 4,
    no_repeat_ngram_size: 2,
    repetition_penalty: 1.15,
    max_new_tokens: 48
  };
  // Jangan paksa 'english' jika mode 'auto' atau 'id'!
  if (lang === 'id') asrOpts.language = 'indonesian';
  else if (lang === 'en') asrOpts.language = 'english';

  const result = await asr(samples, asrOpts);
  return {
    text: cleanTranscript(result?.text || ''),
    engine: `local-${activeLocalModel || 'onnx'}`,
    latencyMs: Date.now() - startedAt
  };
}

function shouldUseEarly(isLocalOnly) {
  const mode = String(config.STT_EARLY || 'auto').toLowerCase();
  if (mode === 'off') return false;
  if (mode === 'on') return true;
  return isLocalOnly; // 'auto': hanya untuk STT lokal agar hemat kuota
}

async function transcribe(audioBuffer, options = {}) {
  if (!audioBuffer || audioBuffer.length < 64) {
    return { text: '', engine: 'none', latencyMs: 0 };
  }
  // Hemat kuota Groq: jangan kirim klip sunyi/klik mic ke API
  if (!options.skipEnergyCheck && !hasUsableAudioEnergy(audioBuffer)) {
    return { text: '', engine: 'skip-silent', latencyMs: 0 };
  }

  const isEarly = Boolean(options.early);
  // Prioritaskan Groq Whisper (turbo -> large-v3, 200 RPD terpisah) dengan cooldown otomatis 429.
  // Early request tidak boleh memaksa fallback ke ONNX CPU bila Groq tersedia!
  if (config.GROQ_API_KEY) {
    if (isEarly) {
      return { text: '', engine: 'groq-skip-early', latencyMs: 0 };
    }
    try {
      return await transcribeWithGroq(audioBuffer, options);
    } catch (err) {
      if (options.onFallback) options.onFallback(err.message);
    }
  }

  return transcribeWithLocal(audioBuffer, options);
}

function getSttStatus() {
  const hasGroqKey = Boolean(config.GROQ_API_KEY);
  const avail = getAvailableGroqModels();
  const primary = hasGroqKey ? (avail[0] ? `groq-${avail[0]}` : 'local-onnx-cooldown') : 'local-onnx';
  return {
    primary,
    hasGroqKey,
    availableGroqModels: avail,
    localModelLoaded: Boolean(transcriber),
    localModelName: activeLocalModel,
    language: config.STT_LANGUAGE,
    earlyMode: config.STT_EARLY,
    earlyAutoEnabled: shouldUseEarly(!hasGroqKey)
  };
}

module.exports = {
  transcribe,
  cleanTranscript,
  getSttStatus,
  getLocalTranscriber,
  parseRetryAfterMs,
  hasUsableAudioEnergy
};
