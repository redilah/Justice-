/**
 * Justice King v2.0 — Offline Speed Benchmark (p50 / p95)
 * Adaptasi dari walidboulanouar/freefall (scripts/bench_speed.py)
 */
'use strict';

const { EventEmitter } = require('events');
const { JusticeSession } = require('../core/session');
const { ChangeGate } = require('../core/changeGate');
const { performance } = require('perf_hooks');

class StubNative extends EventEmitter {
  constructor() { super(); this.ready = true; this.hooksActive = true; }
  async ensureStarted() { return true; }
  async startHooks() { return { ok: true }; }
  async releaseAll() { return { ok: true }; }
  async scroll() { return { ok: true }; }
  async pressCombo() { return { ok: true }; }
  async windowControl() { return { ok: true, verified: true, rect: { x: 0, y: 0, w: 1280, h: 720 } }; }
  async snapshotUia() {
    return {
      ok: true, hwnd: 1, processName: 'BenchApp', windowTitle: 'Bench',
      windowRect: { x: 0, y: 0, w: 1280, h: 720 },
      elements: [{ role: 'button', name: 'Allow', layer: 'dialog', enabled: true, runtimeId: '1.1', rect: { x: 500, y: 400, w: 90, h: 36 } }]
    };
  }
  async actUia() { return { ok: true, mode: 'headless' }; }
  getStatus() { return { ready: true, bootMs: 0, hooksActive: true }; }
  async shutdown() {}
}

function pct(arr, p) {
  const sorted = arr.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

async function bench(name, runs, fn) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn(i);
    times.push(performance.now() - t0);
  }
  console.log(
    `| ${name.padEnd(28)} | p50: ${pct(times, 50).toFixed(3).padStart(7)} ms | p95: ${pct(times, 95).toFixed(3).padStart(7)} ms |`
  );
}

async function main() {
  const session = new JusticeSession({ native: new StubNative(), mode: 'live' });
  const gate = new ChangeGate({ threshold: 1.5, heartbeatMs: 2000 });
  const imgA = Buffer.alloc(5760, 50);
  const imgB = Buffer.alloc(5760, 100);

  console.log('\n=== Justice King v2.0 — Benchmark Pipeline Lokal (1000 runs) ===');
  await bench('grammar + scroll (live)', 1000, () => session.handleCommand('scroll bawah 3'));
  await bench('grammar + press ctrl+tab', 1000, () => session.handleCommand('tab berikutnya'));
  await bench('snapshot + semantic (dialog)', 500, () => session.handleCommand('allow'));
  session.safety.clearPending();
  await bench('ChangeGate 96x60 MAD diff', 1000, (i) => gate.check(i % 2 === 0 ? imgA : imgB, i * 100));
  console.log('Catatan: Latensi C# NativeHost riil diuji terpisah.\n');
}

main();
