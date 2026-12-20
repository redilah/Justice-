/**
 * Justice King v2.0 — AudioWorkletProcessor Modern (Pengganti ScriptProcessorNode)
 * Mengirim frame PCM float32 ter-buffer ke renderer tanpa glitch di main thread.
 */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._chunkSize = 1024;
    this._buffer = new Float32Array(this._chunkSize);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];

    for (let i = 0; i < channel.length; i++) {
      this._buffer[this._offset++] = channel[i];
      if (this._offset >= this._chunkSize) {
        const copy = new Float32Array(this._buffer);
        this.port.postMessage(copy, [copy.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('justice-pcm-processor', PcmCaptureProcessor);
