/**
 * CLI Wrapper — Pemindai daftar channel YouTube yang di-subscribe pengguna.
 * Implementasi inti berada di `core/youtubeScanner.js` agar `core/` tidak bergantung ke `scripts/`.
 */
'use strict';

const { NativeHost } = require('../core/nativeHost');
const scanner = require('../core/youtubeScanner');

async function main() {
  const native = new NativeHost();
  try {
    await native.ensureStarted();
    const res = await scanner.scanAllSubscribedChannels(native, { verbose: true });
    console.log('SAVED_FILE:', res.outFile);
    console.log('TOTAL_CHANNELS:', res.total);
    console.log('CHANNELS:', res.channels.map((c, idx) => `${idx + 1}. ${c.name} (${c.handle || '-'}) ${c.subscribers || ''}`.trim()).join('\n'));
  } finally {
    await native.shutdown().catch(() => {});
  }
}

if (require.main === module) {
  main().catch((e) => { console.error('SCAN_YT_ERR:', e.message); process.exit(1); });
}

module.exports = scanner;
