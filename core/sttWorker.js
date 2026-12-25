/**
 * Justice King — Local ONNX Whisper Worker Thread (core/sttWorker.js)
 *
 * Menjalankan inferensi @xenova/transformers Whisper ONNX di thread terpisah
 * agar event-loop utama Electron, HTTP server, dan KillSwitch tidak pernah freeze
 * saat Groq API sedang cooldown 429 atau mode offline.
 */
'use strict';

const { parentPort } = require('worker_threads');
const wavefile = require('wavefile');

let transcriber = null;
let initPromise = null;
let activeLocalModel = null;

async function getWorkerTranscriber() {
  if (transcriber) return transcriber;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const { pipeline } = require('@xenova/transformers');
    try {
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

function normalizeFloat32Audio(samples) {
  let arr = Array.isArray(samples) ? samples[0] : samples;
  if (!(arr instanceof Float32Array)) arr = Float32Array.from(arr || []);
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

if (parentPort) {
  parentPort.on('message', async (msg) => {
    const { id, audioBytes, lang } = msg || {};
    const startedAt = Date.now();
    try {
      const asr = await getWorkerTranscriber();
      const buf = Buffer.from(audioBytes);
      const wav = new wavefile.WaveFile(buf);
      wav.toSampleRate(16000);
      wav.toBitDepth('32f');
      const samples = normalizeFloat32Audio(wav.getSamples());
      if (!samples || samples.length < 3200) {
        parentPort.postMessage({
          id,
          ok: true,
          rawText: '',
          modelName: activeLocalModel || 'onnx',
          latencyMs: Date.now() - startedAt
        });
        return;
      }
      const asrOpts = {
        task: 'transcribe',
        chunk_length_s: 25,
        stride_length_s: 4,
        no_repeat_ngram_size: 2,
        repetition_penalty: 1.15,
        max_new_tokens: 48
      };
      if (lang === 'id') asrOpts.language = 'indonesian';
      else if (lang === 'en') asrOpts.language = 'english';

      const result = await asr(samples, asrOpts);
      parentPort.postMessage({
        id,
        ok: true,
        rawText: result?.text || '',
        modelName: activeLocalModel || 'onnx',
        latencyMs: Date.now() - startedAt
      });
    } catch (err) {
      parentPort.postMessage({
        id,
        ok: false,
        error: err && err.message ? err.message : String(err),
        latencyMs: Date.now() - startedAt
      });
    }
  });
}
