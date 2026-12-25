/**
 * Justice King v2.0 — MCP Server (JSON-RPC 2.0)
 * Mendukung dua transport:
 *   1. Stdio: `node core/mcpServer.js --stdio` (Claude Code / Cursor / Codex / Antigravity)
 *   2. HTTP:  `POST /api/mcp` lewat server.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const isStdio = process.argv.includes('--stdio') || require.main === module;
if (isStdio) {
  const errLog = (...args) => {
    try {
      process.stderr.write('[Justice MCP] ' + args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ') + '\n');
    } catch (_) {}
  };
  console.log = errLog;
  console.info = errLog;
  console.warn = errLog;
}

const PROTOCOL_VERSION = '2024-11-05';

const MCP_TOOLS = [
  {
    name: 'justice_status',
    description: 'Melihat status Justice King v2, mode (live/dry-run), NativeHost, STT, ChangeGate, dan antrean konfirmasi.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'justice_snapshot',
    description: 'Memindai pohon aksesibilitas Windows UIAutomation (prioritas dialog/menu/popover) dan menghasilkan referensi @<snap>:e<N>.',
    inputSchema: {
      type: 'object',
      properties: {
        app: { type: 'string', description: 'Nama aplikasi/judul jendela opsional.' },
        maxElements: { type: 'number', default: 60 }
      }
    }
  },
  {
    name: 'justice_act_ref',
    description: 'Menjalankan aksi pada elemen UI via referensi @<snapshotId>:e<N> dengan STALE_REF guard & SafetyGate.',
    inputSchema: {
      type: 'object',
      required: ['ref'],
      properties: {
        ref: { type: 'string' },
        op: { type: 'string', enum: ['invoke', 'set_value', 'type', 'toggle', 'select', 'focus'], default: 'invoke' },
        value: { type: 'string' },
        mode: { type: 'string', enum: ['headless', 'headed'], default: 'headless' }
      }
    }
  },
  {
    name: 'justice_semantic_click',
    description: 'Mencari tombol/elemen berdasarkan nama semantik di UIA (fail-closed bila tidak ada) lalu menjalankannya.',
    inputSchema: {
      type: 'object',
      required: ['target'],
      properties: {
        target: { type: 'string' },
        app: { type: 'string' },
        mode: { type: 'string', enum: ['headless', 'headed'], default: 'headless' }
      }
    }
  },
  {
    name: 'justice_execute',
    description: 'Menjalankan perintah bahasa alami Bahasa Indonesia/Inggris melalui CommandGrammar + SafetyGate lokal.',
    inputSchema: {
      type: 'object',
      required: ['command'],
      properties: { command: { type: 'string' } }
    }
  },
  {
    name: 'justice_set_mode',
    description: 'Mengganti mode eksekusi Justice King antara "live" dan "dry-run".',
    inputSchema: {
      type: 'object',
      required: ['mode'],
      properties: { mode: { type: 'string', enum: ['live', 'dry-run'] } }
    }
  },
  {
    name: 'justice_stop',
    description: 'Memicu KillSwitch darurat untuk menghentikan semua aksi aktif dan melepas tombol tertahan.',
    inputSchema: { type: 'object', properties: { reason: { type: 'string' } } }
  },
  {
    name: 'justice_foreground',
    description: 'Mengambil informasi jendela aktif Windows (processName, windowTitle, rect DPI-aware, hwnd).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'justice_ocr',
    description: 'Menjalankan Windows.Media.Ocr lokal pada layar penuh atau region {x,y,w,h}.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' }
      }
    }
  },
  {
    name: 'justice_screenshot',
    description: 'Mengambil screenshot layar ter-masking password ke file JPEG lokal agar Antigravity dapat menginspeksi visual via read_file.',
    inputSchema: {
      type: 'object',
      properties: {
        outPath: { type: 'string', description: 'Path file output opsional (default: tmp/mcp-shot-<ts>.jpg).' },
        maxEdge: { type: 'number', default: 1280 },
        quality: { type: 'number', default: 72 }
      }
    }
  },
  {
    name: 'justice_click_at',
    description: 'Mengklik koordinat piksel fisik (x, y) melewati SafetyGate & KillSwitch.',
    inputSchema: {
      type: 'object',
      required: ['x', 'y'],
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        button: { type: 'string', enum: ['left', 'right'], default: 'left' },
        count: { type: 'number', default: 1 }
      }
    }
  },
  {
    name: 'justice_vision_locate',
    description: 'Mencari tombol/ikon visual di layar saat ini memakai Groq Vision ($0 Free Tier) tanpa klik.',
    inputSchema: {
      type: 'object',
      required: ['target'],
      properties: {
        target: { type: 'string' }
      }
    }
  },
  {
    name: 'justice_cache_list',
    description: 'Melihat daftar posisi tombol/ikon yang sudah dipelajari otomatis di Self-Learning UI Cache.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'justice_cache_clear',
    description: 'Menghapus seluruh entri Self-Learning UI Cache.',
    inputSchema: { type: 'object', properties: {} }
  }
];

async function callTool(session, name, args = {}) {
  switch (name) {
    case 'justice_status':
      return session.getStatus();
    case 'justice_snapshot':
      return session.takeSnapshot({ app: args.app || '', maxElements: args.maxElements || 60 });
    case 'justice_act_ref':
      return session.executeAction({
        type: 'act_element',
        ref: args.ref,
        op: args.op || 'invoke',
        value: args.value || '',
        mode: args.mode || 'headless'
      });
    case 'justice_semantic_click':
      return session.executeAction({
        type: 'semantic_click',
        target: args.target,
        app: args.app || '',
        mode: args.mode || 'headless'
      });
    case 'justice_execute':
      return session.handleCommand(args.command || '', { source: 'mcp' });
    case 'justice_set_mode':
      return { ok: true, mode: session.setMode(args.mode) };
    case 'justice_stop':
      return session.triggerStop(args.reason || 'Dihentikan via MCP');
    case 'justice_foreground':
      return session.native.getForeground();
    case 'justice_ocr': {
      const hasRegion = args.w > 20 && args.h > 20;
      return session.native.scanOcr(hasRegion ? { x: args.x || 0, y: args.y || 0, w: args.w, h: args.h } : null);
    }
    case 'justice_screenshot': {
      const cap = await session.native.captureScreen({
        maskPasswords: true,
        maxEdge: args.maxEdge || 1280,
        quality: args.quality || 72
      });
      if (!cap || !cap.ok || !cap.imageB64) {
        return { ok: false, error: cap?.error || 'Gagal mengambil screenshot.' };
      }
      const defaultDir = path.join(__dirname, '..', 'tmp');
      const targetPath = args.outPath
        ? path.resolve(args.outPath)
        : path.join(defaultDir, `mcp-shot-${Date.now()}.jpg`);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, Buffer.from(cap.imageB64, 'base64'));
      return {
        ok: true,
        path: targetPath,
        width: cap.width,
        height: cap.height,
        screenWidth: cap.screenWidth,
        screenHeight: cap.screenHeight,
        processName: cap.processName,
        windowTitle: cap.windowTitle
      };
    }
    case 'justice_click_at':
      return session.executeAction({
        type: 'click_at',
        x: Math.round(Number(args.x)),
        y: Math.round(Number(args.y)),
        button: args.button === 'right' ? 'right' : 'left',
        count: Math.min(2, Math.max(1, Number(args.count) || 1)),
        label: `Klik (${Math.round(Number(args.x))},${Math.round(Number(args.y))})`
      });
    case 'justice_vision_locate': {
      if (!session.visionGrounder) {
        return { ok: false, found: false, error: 'VisionGrounder belum diaktifkan.' };
      }
      const fg = typeof session.native.getForeground === 'function'
        ? await session.native.getForeground().catch(() => null)
        : null;
      if (typeof session.native.captureGrid === 'function' && typeof session.visionGrounder.locateWithGrid === 'function') {
        const res = await session.visionGrounder.locateWithGrid(session.native, args.target || '', { windowRect: fg?.rect || null });
        if (res && res.capture) delete res.capture;
        return res;
      }
      const cap = await session.native.captureScreen({ maskPasswords: true, maxEdge: 1024, quality: 68 });
      return session.visionGrounder.locateTarget(cap, args.target || '', { windowRect: fg?.rect || null });
    }
    case 'justice_cache_list':
      return {
        ok: true,
        stats: session.uiCache ? session.uiCache.getStats() : { enabled: false },
        entries: session.uiCache ? session.uiCache.list() : []
      };
    case 'justice_cache_clear':
      return session.uiCache ? session.uiCache.clear() : { ok: false, error: 'UI Cache tidak aktif.' };
    default:
      throw new Error(`Tool MCP tidak dikenal: ${name}`);
  }
}

async function handleJsonRpc(session, req) {
  const id = req?.id ?? null;
  const method = req?.method || '';
  const params = req?.params || {};

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          serverInfo: { name: 'justice-king-mcp', version: '2.0.0' },
          capabilities: { tools: {} }
        }
      };
    }
    if (method === 'notifications/initialized') {
      return null;
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
    }
    if (method === 'tools/call') {
      const data = await callTool(session, params.name, params.arguments || {});
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          isError: data && data.ok === false
        }
      };
    }
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method tidak ditemukan: ${method}` } };
  } catch (err) {
    return { jsonrpc: '2.0', id, error: { code: -32000, message: err.message } };
  }
}

if (isStdio) {
  const { JusticeSession } = require('./session');
  const session = new JusticeSession();
  session.init().catch(() => {});

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed);
      const res = await handleJsonRpc(session, req);
      if (res) process.stdout.write(JSON.stringify(res) + '\n');
    } catch (err) {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON tidak valid' } }) + '\n'
      );
    }
  });
}

module.exports = { MCP_TOOLS, handleJsonRpc };
