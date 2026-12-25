/**
 * Justice King v2.0 — Microsoft Edge Neural TTS Service
 * Caching MP3 in-memory + prewarm frasa standar ("Baik.", "Selesai.", "Dihentikan.").
 */
'use strict';

const config = require('../config');

const VOICE_NAME = config.EDGE_VOICE || 'id-ID-ArdiNeural';
const MAX_CACHE = 120;
const audioCache = new Map();

let msedgeModule = null;
let ttsInstance = null;
let initPromise = null;

function loadMsEdgeTts() {
  if (!msedgeModule) {
    // Lazy-require msedge-tts (hemat ~257ms saat startup ketika TTS belum dipakai!)
    msedgeModule = require('msedge-tts');
  }
  return msedgeModule;
}

async function getInstance() {
  if (ttsInstance) return ttsInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { MsEdgeTTS, OUTPUT_FORMAT } = loadMsEdgeTts();
    const tts = new MsEdgeTTS();
    await tts.setMetadata(VOICE_NAME, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    ttsInstance = tts;
    return tts;
  })();

  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    ttsInstance = null;
    throw err;
  }
}

async function synthesize(text) {
  const clean = String(text || '').trim();
  if (!clean) throw new Error('Teks TTS kosong');

  if (audioCache.has(clean)) {
    return audioCache.get(clean);
  }

  const tts = await getInstance();

  return new Promise((resolve, reject) => {
    let settled = false;
    const chunks = [];
    const timer = setTimeout(() => finish(new Error('TTS timeout (>4000ms)')), 4000);

    const finish = (err, buf) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        ttsInstance = null;
        initPromise = null;
        reject(err);
      } else {
        if (audioCache.size >= MAX_CACHE) {
          const oldest = audioCache.keys().next().value;
          audioCache.delete(oldest);
        }
        audioCache.set(clean, buf);
        resolve(buf);
      }
    };

    try {
      const { audioStream } = tts.toStream(clean);
      audioStream.on('data', (chunk) => chunks.push(chunk));
      audioStream.once('end', () => {
        if (chunks.length > 0) finish(null, Buffer.concat(chunks));
        else finish(new Error('Audio stream kosong'));
      });
      audioStream.once('close', () => {
        if (chunks.length > 0) finish(null, Buffer.concat(chunks));
      });
      audioStream.once('error', (err) => finish(err));
    } catch (err) {
      finish(err);
    }
  });
}

async function prewarm() {
  const phrases = ['Baik.', 'Selesai.', 'Dihentikan.'];
  for (const p of phrases) {
    try {
      await synthesize(p);
    } catch (_) {
      break;
    }
  }
}

module.exports = {
  synthesize,
  prewarm,
  voiceName: VOICE_NAME
};
