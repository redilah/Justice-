/**
 * Justice King v2.0 — Server HTTP & SSE Realtime Lokal
 * 100% Lokal (127.0.0.1:3741), Zero Cloud LLM, Tanpa verifyConnection() startup.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { JusticeSession } = require('./core/session');
const tts = require('./core/tts');
const stt = require('./core/stt');
const memory = require('./core/memory');
const mcp = require('./core/mcpServer');

const PUBLIC_DIR = path.join(__dirname, 'public');
const KURSOR_PATH = path.join(__dirname, 'Kursor.svg');
let cachedKursorSvg = null;

const MIME_TYPES = {
  '.html': 'text/html; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.js': 'application/javascript; charset=UTF-8',
  '.json': 'application/json; charset=UTF-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function parseJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch (_) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function parseRawBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 15 * 1024 * 1024) {
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.alloc(0)));
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=UTF-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function createServer(sessionInstance = null) {
  const session = sessionInstance || new JusticeSession();
  const sseClients = new Set(); // { res, channel }

  function broadcast(event, payload) {
    if (sseClients.size === 0) return;
    let msg = null;
    for (const client of sseClients) {
      // Dashboard tidak mendengarkan event `cursor` / `tts-stop`, hemat serialisasi & TCP write!
      if (client.channel === 'dashboard' && (event === 'cursor' || event === 'tts-stop')) {
        continue;
      }
      if (msg === null) {
        msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
      }
      try {
        client.res.write(msg);
      } catch (_) {
        sseClients.delete(client);
      }
    }
  }

  session.on('state', (s) => broadcast('state', s));
  session.on('activity', (a) => broadcast('activity', a));
  session.on('error-log', (e) => broadcast('error-log', e));
  session.on('cursor', (c) => broadcast('cursor', c));
  session.on('tts-stop', (p) => broadcast('tts-stop', p));
  session.on('vision-frame', (f) => broadcast('vision-frame', f));
  session.on('snapshot', (s) => broadcast('snapshot', s));
  session.on('confirmation-needed', (c) => broadcast('confirmation-needed', c));
  session.on('memory-updated', () => broadcast('memory-updated', { entries: memory.listEntries() }));

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${config.HOST}:${config.PORT}`);
    const pathname = reqUrl.pathname;

    // Hanya terima localhost CORS sederhana
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // Realtime SSE stream
      if (req.method === 'GET' && pathname === '/api/events') {
        const channel = reqUrl.searchParams.get('channel') || 'all';
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=UTF-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        });
        res.write(`event: state\ndata: ${JSON.stringify(session.getStatus())}\n\n`);
        const client = { res, channel };
        sseClients.add(client);
        const cleanup = () => sseClients.delete(client);
        req.on('close', cleanup);
        res.on('error', cleanup);
        return;
      }

      // Status & Health
      if (req.method === 'GET' && pathname === '/api/status') {
        return sendJson(res, 200, session.getStatus());
      }

      // WASAPI Speaker Peak cepat (hemat kuota STT dari narasi panjang YouTube)
      if (req.method === 'GET' && pathname === '/api/speaker') {
        const pk = typeof session.native.getSpeakerPeak === 'function'
          ? await session.native.getSpeakerPeak().catch(() => ({ ok: false, peak: 0, active: false }))
          : { ok: false, peak: 0, active: false };
        const peak = Number(pk.peak) || 0;
        return sendJson(res, 200, { ok: Boolean(pk.ok), peak, active: peak >= (config.SPEAKER_PEAK_THRESHOLD || 0.04) });
      }

      // Perintah teks/suara (Zero Cloud LLM Policy)
      if (req.method === 'POST' && pathname === '/api/command') {
        const body = await parseJsonBody(req);
        const result = await session.handleCommand(body.message || body.command || '', { source: body.source || 'api' });
        return sendJson(res, 200, result);
      }

      // STT Voice Transcription (Hibrida Groq Whisper Free Tier + Local ONNX)
      if (req.method === 'POST' && pathname === '/api/voice') {
        const wavBuf = await parseRawBody(req);
        const early = reqUrl.searchParams.get('early') === '1';
        const mode = reqUrl.searchParams.get('mode') || '';
        const out = await stt.transcribe(wavBuf, {
          early,
          mode,
          onFallback: (msg) => session.logActivity(`Fallback STT lokal aktif (${msg})`, 'mic')
        });
        return sendJson(res, 200, out);
      }

      // Edge Neural TTS
      if (pathname === '/api/tts') {
        let text = reqUrl.searchParams.get('text') || '';
        if (req.method === 'POST') {
          const body = await parseJsonBody(req);
          text = body.text || text;
        }
        if (!text) return sendJson(res, 400, { error: 'Parameter text wajib diisi.' });
        const audio = await tts.synthesize(text);
        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': audio.length,
          'Cache-Control': 'public, max-age=86400'
        });
        res.end(audio);
        return;
      }

      // Kill-Switch / Stop Darurat
      if (req.method === 'POST' && pathname === '/api/stop') {
        const body = await parseJsonBody(req);
        return sendJson(res, 200, session.triggerStop(body.reason || 'Tombol STOP ditekan'));
      }

      // Mode & Pengaturan
      if (req.method === 'POST' && pathname === '/api/mode') {
        const body = await parseJsonBody(req);
        if (body.mode) session.setMode(body.mode);
        if (typeof body.confirmations === 'boolean') session.setConfirmations(body.confirmations);
        if (typeof body.maskPasswords === 'boolean') {
          session.maskPasswords = body.maskPasswords;
          session.emitState();
        }
        if (typeof body.userYieldEnabled === 'boolean') {
          session.userYieldEnabled = body.userYieldEnabled;
          session.emitState();
        }
        return sendJson(res, 200, { ok: true, status: session.getStatus() });
      }

      // Konfirmasi aksi berisiko
      if (req.method === 'POST' && pathname === '/api/confirm') {
        const body = await parseJsonBody(req);
        const type = body.approve ? 'confirm_pending' : 'deny_pending';
        const out = await session.executeAction({ type, confirmationId: body.id || null });
        return sendJson(res, 200, out);
      }

      // UIA Snapshot & Act Ref
      if (req.method === 'POST' && pathname === '/api/snapshot') {
        const body = await parseJsonBody(req);
        const out = await session.takeSnapshot({ app: body.app || '', maxElements: body.maxElements || 80 });
        return sendJson(res, 200, out);
      }
      if (req.method === 'GET' && pathname === '/api/snapshot/latest') {
        return sendJson(res, 200, { ok: true, snapshot: session.elements.getLatest() });
      }
      if (req.method === 'POST' && pathname === '/api/act') {
        const body = await parseJsonBody(req);
        const out = await session.executeAction({
          type: body.ref ? 'act_element' : 'semantic_click',
          ref: body.ref,
          target: body.target,
          op: body.op || 'invoke',
          value: body.value || '',
          mode: body.mode || 'headless'
        });
        return sendJson(res, 200, out);
      }

      // Universal Local OCR Scan (Windows.Media.Ocr)
      if (req.method === 'POST' && pathname === '/api/ocr') {
        const body = await parseJsonBody(req);
        const hasRegion = body && body.w > 20 && body.h > 20;
        const out = await session.native.scanOcr(hasRegion ? { x: body.x || 0, y: body.y || 0, w: body.w, h: body.h } : null);
        return sendJson(res, 200, out);
      }

      // Universal Visual Grounding (Groq Vision $0 Free Tier — 2-Stage Set-of-Mark Grid!)
      if (req.method === 'POST' && pathname === '/api/vision/locate') {
        const body = await parseJsonBody(req);
        const fg = await session.native.getForeground().catch(() => null);
        let out;
        if (typeof session.native.captureGrid === 'function' && typeof session.visionGrounder.locateWithGrid === 'function') {
          out = await session.visionGrounder.locateWithGrid(session.native, body.target || '', { windowRect: fg?.rect || null });
          if (out && out.capture) delete out.capture;
        } else {
          const cap = await session.native.captureScreen({ maskPasswords: true, maxEdge: 1024, quality: 68 });
          out = await session.visionGrounder.locateTarget(cap, body.target || '', { windowRect: fg?.rect || null });
        }
        return sendJson(res, 200, out);
      }

      // Self-Learning UI Cache
      if (req.method === 'GET' && pathname === '/api/cache') {
        return sendJson(res, 200, {
          ok: true,
          stats: session.uiCache.getStats(),
          entries: session.uiCache.list()
        });
      }
      if (req.method === 'DELETE' && pathname === '/api/cache') {
        return sendJson(res, 200, session.uiCache.clear());
      }

      // Vision ChangeGate
      if (req.method === 'GET' && pathname === '/api/vision') {
        return sendJson(res, 200, {
          ok: true,
          observerActive: Boolean(session.visionTimer),
          changeGate: session.changeGate.getStats(),
          frames: session.visionFrames
        });
      }
      if (req.method === 'POST' && pathname === '/api/vision/capture') {
        const frame = await session.captureVisionFrame(true);
        return sendJson(res, 200, { ok: Boolean(frame), frame });
      }
      if (req.method === 'POST' && pathname === '/api/vision/observer') {
        const body = await parseJsonBody(req);
        if (body.enabled) session.startVisionObserver(body.intervalMs || config.VISION_INTERVAL_MS);
        else session.stopVisionObserver();
        return sendJson(res, 200, { ok: true, observerActive: Boolean(session.visionTimer) });
      }

      // Aktivitas & Error Log
      if (req.method === 'GET' && pathname === '/api/activities') {
        return sendJson(res, 200, { items: session.activities });
      }
      if (req.method === 'POST' && pathname === '/api/activities') {
        const body = await parseJsonBody(req);
        const entry = session.logActivity(body.text || '', body.kind || 'info');
        return sendJson(res, 200, { ok: true, entry });
      }
      if (req.method === 'GET' && pathname === '/api/errors') {
        return sendJson(res, 200, { items: session.errors });
      }
      if (req.method === 'POST' && pathname === '/api/errors') {
        const body = await parseJsonBody(req);
        const entry = session.logError(body.source || 'UI', body.message || '', body.details || null);
        return sendJson(res, 200, { ok: true, entry });
      }

      // Aktivasi cepat dari Global Hotkey (Ctrl+J)
      if (req.method === 'POST' && pathname === '/api/activate') {
        session.emit('cursor', { type: 'activate', label: 'Listening' });
        return sendJson(res, 200, { ok: true, activated: true });
      }

      // Memori lokal Justice King (data/memory.md)
      if (req.method === 'GET' && pathname === '/api/memory') {
        return sendJson(res, 200, { ok: true, entries: memory.listEntries() });
      }
      if (req.method === 'POST' && pathname === '/api/memory') {
        const body = await parseJsonBody(req);
        const out = memory.saveEntry(body.category || 'Preferensi', body.text || '');
        if (out.success) session.emit('memory-updated');
        return sendJson(res, out.success ? 200 : 400, out);
      }
      if (req.method === 'DELETE' && pathname === '/api/memory') {
        const body = await parseJsonBody(req);
        const out = memory.deleteEntryByText(body.text || '');
        if (out.success) session.emit('memory-updated');
        return sendJson(res, out.success ? 200 : 400, out);
      }

      // MCP JSON-RPC 2.0
      if (req.method === 'POST' && pathname === '/api/mcp') {
        const body = await parseJsonBody(req);
        const rpcRes = await mcp.handleJsonRpc(session, body);
        return sendJson(res, 200, rpcRes || { ok: true });
      }

      // Asset Kursor.svg (di-cache di memori agar tidak baca disk berulang)
      if (req.method === 'GET' && pathname === '/Kursor.svg') {
        if (!cachedKursorSvg) cachedKursorSvg = fs.readFileSync(KURSOR_PATH);
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml',
          'Cache-Control': 'public, max-age=86400'
        });
        res.end(cachedKursorSvg);
        return;
      }

      // Static files dari /public
      const safePath = pathname === '/' ? '/index.html' : pathname;
      const resolved = path.normalize(path.join(PUBLIC_DIR, safePath));
      if (!resolved.startsWith(PUBLIC_DIR)) {
        return sendJson(res, 403, { error: 'Akses ditolak.' });
      }
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(resolved).pipe(res);
        return;
      }

      return sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });
    } catch (err) {
      session.logError('Server', err.message);
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  });

  return { server, session, broadcast };
}

// Startup langsung (jika dijalankan via `node server.js` atau di-import `main.js`)
let singleton = null;
function startServer(options = {}) {
  if (singleton) return singleton;
  const ctx = createServer(options.session || null);
  const port = options.port ?? config.PORT;

  ctx.server.listen(port, config.HOST, () => {
    console.log(`[Justice King v${config.VERSION}] Lokal aktif di http://${config.HOST}:${port}`);
    console.log(`[Mode] ${ctx.session.mode.toUpperCase()} · Zero Cloud LLM Policy · STT: ${stt.getSttStatus().primary}`);
    if (options.bootNative !== false) {
      ctx.session.init().catch(() => {});
    }
    // TTS "Selesai." dimatikan secara desain; prewarm hanya jalan bila diminta eksplisit
    if (options.prewarmTts === true) {
      tts.prewarm().catch(() => {});
    }
  });

  singleton = ctx;
  return ctx;
}

if (require.main === module) {
  const ctx = startServer();
  process.on('SIGINT', async () => {
    await ctx.session.shutdown();
    ctx.server.close(() => process.exit(0));
  });
}

module.exports = { createServer, startServer };
