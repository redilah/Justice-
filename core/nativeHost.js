/**
 * Justice King v2.0 — Persistent Windows Native Host (core/nativeHost.js)
 *
 * Fitur & Optimasi Performa:
 *   - Sumber C# dipisah rapi ke `core/native/JusticeNativeEngine.cs`.
 *   - Precompiled DLL Cache berbasis SHA-256 sumber C# di `%TEMP%/justice-native-cache/`
 *     (boot dingin ~2,86s -> <1s setelah kompilasi pertama!).
 *   - Concurrent Fast-Lane: perintah cepat/darurat (`ping`, `speaker_peak`, `foreground`, `displays`,
 *     `release_all`, `stop_hooks`) tidak pernah tertahan di belakang `ocr_scan` atau `snapshot_uia`.
 *   - Persistent STA Worker Thread + `QueryFullProcessImageNameW` (bebas thread spawn & handle leak).
 *   - Direct BGRA32 -> `SoftwareBitmap.CreateCopyFromBuffer` + `StringBuilder` JSON + background OCR Runspace
 *     (bebas encode/decode BMP 6,9 MB, bebas loop `+=` O(N^2), bebas `SoftwareBitmap` leak!).
 *   - Perintah ringan `capture_thumb` (~40ms) khusus ChangeGate diff lokal tanpa beban UIA password walk.
 */
'use strict';

const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CSHARP_PATH = path.join(__dirname, 'native', 'JusticeNativeEngine.cs');
const CSHARP_SOURCE = fs.readFileSync(CSHARP_PATH, 'utf8');
const CSHARP_HASH = crypto.createHash('sha256').update(CSHARP_SOURCE).digest('hex').slice(0, 16);
const DLL_CACHE_DIR = path.join(os.tmpdir(), 'justice-native-cache');
const DLL_CACHE_PATH = path.join(DLL_CACHE_DIR, `JusticeNativeEngine-${CSHARP_HASH}.dll`);

function cleanupOldDlls() {
  try {
    if (!fs.existsSync(DLL_CACHE_DIR)) return;
    const keepName = path.basename(DLL_CACHE_PATH).toLowerCase();
    for (const f of fs.readdirSync(DLL_CACHE_DIR)) {
      if (/^JusticeNativeEngine-[a-f0-9]+\.dll$/i.test(f) && f.toLowerCase() !== keepName) {
        try { fs.unlinkSync(path.join(DLL_CACHE_DIR, f)); } catch (_) {}
      }
    }
  } catch (_) {}
}

function psEscapeSingleQuoted(str) {
  return String(str || '').replace(/'/g, "''");
}

function writeBootstrapFile() {
  fs.mkdirSync(DLL_CACHE_DIR, { recursive: true });
  cleanupOldDlls();

  const csPathEsc = psEscapeSingleQuoted(CSHARP_PATH);
  const dllPathEsc = psEscapeSingleQuoted(DLL_CACHE_PATH);

  const ocrWorkerScript = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    '$script:OcrInitErr = ""',
    '$script:OcrEngine = $null',
    'try {',
    '  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]',
    '  $script:AsTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 } | Select-Object -First 1)',
    '  if ($null -eq $script:AsTaskGeneric) { throw "AsTask generic tidak ditemukan" }',
    '  $script:AsTaskOcrResult = $script:AsTaskGeneric.MakeGenericMethod([Windows.Media.Ocr.OcrResult])',
    '  function Wait-WinRt($op, $type) { $m = $script:AsTaskGeneric.MakeGenericMethod($type); $t = $m.Invoke($null, @($op)); $t.Wait(); return $t.Result }',
    '  $script:OcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()',
    '  if ($null -eq $script:OcrEngine) { $script:OcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language("en-US"))) }',
    '} catch { $script:OcrEngine = $null; $script:OcrInitErr = $_.Exception.Message }',
    'function Invoke-FastOcr($rx, $ry, $rw, $rh) {',
    '  if ($null -eq $script:OcrEngine) { return ("{""ok"":false,""error"":""Windows.Media.Ocr tidak tersedia: " + [JusticeNativeEngine]::EscJson($script:OcrInitErr) + """}") }',
    '  $sbmp = $null; $ms = $null; $stream = $null',
    '  try {',
    '    $ox = 0; $oy = 0; $mw = 0; $mh = 0',
    '    $bgra = [JusticeNativeEngine]::CaptureRegionBgraInMemory($rx, $ry, $rw, $rh)',
    '    if ($null -ne $bgra -and [bool]$bgra[0] -and $bgra[5].Length -gt 0) {',
    '      $ox = [int]$bgra[1]; $oy = [int]$bgra[2]; $mw = [int]$bgra[3]; $mh = [int]$bgra[4]',
    '      $ibuf = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($bgra[5])',
    '      $sbmp = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer($ibuf, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, $mw, $mh, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore)',
    '    } else {',
    '      $cap = [JusticeNativeEngine]::CaptureRegionBmpInMemory($rx, $ry, $rw, $rh)',
    '      if ($null -eq $cap -or -not [bool]$cap[0] -or $cap[5].Length -eq 0) { return "{""ok"":false,""error"":""Gagal mengambil tangkapan layar untuk OCR.""}" }',
    '      $ox = [int]$cap[1]; $oy = [int]$cap[2]; $mw = [int]$cap[3]; $mh = [int]$cap[4]',
    '      $ms = New-Object System.IO.MemoryStream(,$cap[5])',
    '      $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)',
    '      $decoder = Wait-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
    '      $sbmp = Wait-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
    '    }',
    '    $ocrTask = $script:AsTaskOcrResult.Invoke($null, @($script:OcrEngine.RecognizeAsync($sbmp)))',
    '    $ocrTask.Wait()',
    '    return [JusticeNativeEngine]::FormatOcrResultJson($ocrTask.Result, $ox, $oy, $mw, $mh)',
    '  } catch {',
    '    return ("{""ok"":false,""error"":""" + [JusticeNativeEngine]::EscJson($_.Exception.Message) + """}")',
    '  } finally {',
    '    if ($null -ne $sbmp) { try { $sbmp.Dispose() } catch {} }',
    '    if ($null -ne $stream) { try { $stream.Dispose() } catch {} }',
    '    if ($null -ne $ms) { try { $ms.Dispose() } catch {} }',
    '  }',
    '}',
    'while ($true) {',
    '  $job = [JusticeNativeEngine]::DequeueOcrJob()',
    '  if ($null -eq $job) { break }',
    '  $outJson = Invoke-FastOcr ([int]$job[1]) ([int]$job[2]) ([int]$job[3]) ([int]$job[4])',
    '  [JusticeNativeEngine]::EmitResult([string]$job[0], $outJson)',
    '}'
  ].join('\n');

  const script = [
    '$ErrorActionPreference = "Stop"',
    '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,System.Windows.Forms,System.Drawing',
    `$csPath = '${csPathEsc}'`,
    `$dllPath = '${dllPathEsc}'`,
    'if (Test-Path -LiteralPath $dllPath) {',
    '  Add-Type -Path $dllPath',
    '} else {',
    '  $csCode = [System.IO.File]::ReadAllText($csPath, [System.Text.Encoding]::UTF8)',
    '  $refs = @("UIAutomationClient","UIAutomationTypes","WindowsBase","System.Windows.Forms","System.Drawing","System")',
    '  $tmpDll = $dllPath + "." + $PID + ".tmp"',
    '  try {',
    '    Add-Type -TypeDefinition $csCode -OutputAssembly $tmpDll -ReferencedAssemblies $refs',
    '    try { Move-Item -LiteralPath $tmpDll -Destination $dllPath -Force -ErrorAction Stop } catch { Remove-Item -LiteralPath $tmpDll -Force -ErrorAction SilentlyContinue }',
    '    if (Test-Path -LiteralPath $dllPath) { Add-Type -Path $dllPath } else { Add-Type -TypeDefinition $csCode -ReferencedAssemblies $refs }',
    '  } catch {',
    '    Remove-Item -LiteralPath $tmpDll -Force -ErrorAction SilentlyContinue',
    '    Add-Type -TypeDefinition $csCode -ReferencedAssemblies $refs',
    '  }',
    '}',
    '[JusticeNativeEngine]::InitWorkers()',
    '$ocrRunspace = [runspacefactory]::CreateRunspace()',
    '$ocrRunspace.ApartmentState = [System.Threading.ApartmentState]::MTA',
    '$ocrRunspace.Open()',
    '$ocrPs = [powershell]::Create()',
    '$ocrPs.Runspace = $ocrRunspace',
    "$ocrCode = @'\n" + ocrWorkerScript + "\n'@",
    '[void]$ocrPs.AddScript($ocrCode)',
    '$ocrAsync = $ocrPs.BeginInvoke()',
    '[Console]::WriteLine("__READY__")',
    '[Console]::Out.Flush()',
    'try {',
    '  while ($null -ne ($inLine = [Console]::In.ReadLine())) {',
    '    if ($inLine.Length -eq 0) { continue }',
    '    $p = $inLine.Split("`t")',
    '    if ($p.Length -ge 2 -and $p[1] -eq "ocr_scan") {',
    '      $rx = 0; $ry = 0; $rw = 0; $rh = 0',
    '      if ($p.Length -ge 6) {',
    '        try { [int]::TryParse([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[2])), [ref]$rx) | Out-Null } catch {}',
    '        try { [int]::TryParse([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[3])), [ref]$ry) | Out-Null } catch {}',
    '        try { [int]::TryParse([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[4])), [ref]$rw) | Out-Null } catch {}',
    '        try { [int]::TryParse([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[5])), [ref]$rh) | Out-Null } catch {}',
    '      }',
    '      [JusticeNativeEngine]::EnqueueOcr($p[0], $rx, $ry, $rw, $rh)',
    '    } elseif ($p.Length -ge 2 -and $p[1] -eq "quit") {',
    '      $outLine = [JusticeNativeEngine]::ProcessCommandLine($inLine)',
    '      if ($null -ne $outLine) { [Console]::WriteLine($outLine); [Console]::Out.Flush() }',
    '      break',
    '    } else {',
    '      [JusticeNativeEngine]::DispatchAsync($inLine)',
    '    }',
    '  }',
    '} finally {',
    '  [JusticeNativeEngine]::StopWorkers()',
    '  try { $ocrPs.Stop(); $ocrPs.Dispose() } catch {}',
    '  try { $ocrRunspace.Close(); $ocrRunspace.Dispose() } catch {}',
    '}'
  ].join('\n');

  const tmpFile = path.join(os.tmpdir(), `justice-native-host-${process.pid}.ps1`);
  fs.writeFileSync(tmpFile, script, 'utf8');
  return tmpFile;
}

function b64Arg(val) {
  return Buffer.from(String(val === undefined || val === null ? '' : val), 'utf8').toString('base64');
}

class NativeHost extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.tmpScript = null;
    this.ready = false;
    this.bootPromise = null;
    this.seq = 0;
    this.pending = new Map();
    this.stdoutBuf = '';
    this.lastBootMs = 0;
    this.lastError = null;
    this.hooksActive = false;
  }

  _cleanupTempFile() {
    if (this.tmpScript) {
      try { fs.unlinkSync(this.tmpScript); } catch (_) {}
      this.tmpScript = null;
    }
  }

  async ensureStarted() {
    if (this.ready && this.proc && !this.proc.killed) return true;
    if (this.bootPromise) return this.bootPromise;

    this.bootPromise = new Promise((resolve, reject) => {
      const startedAt = Date.now();
      let tmpFile;
      try {
        tmpFile = writeBootstrapFile();
        this.tmpScript = tmpFile;
      } catch (err) {
        this.bootPromise = null;
        return reject(err);
      }

      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        this.ready = false;
        this.bootPromise = null;
        this.lastError = err.message || String(err);
        this._cleanupTempFile();
        reject(err);
      };

      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', tmpFile],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
      );
      this.proc = child;
      this.stdoutBuf = '';

      let stderrAcc = '';
      const bootTimer = setTimeout(() => {
        fail(new Error('Timeout booting NativeHost C# daemon (>18s).'));
        try { child.kill(); } catch (_) {}
      }, 18000);

      child.stdout.on('data', (chunk) => {
        this.stdoutBuf += chunk.toString('utf8');
        let idx;
        while ((idx = this.stdoutBuf.indexOf('\n')) !== -1) {
          const line = this.stdoutBuf.slice(0, idx).replace(/\r$/, '');
          this.stdoutBuf = this.stdoutBuf.slice(idx + 1);
          if (!line) continue;

          if (line === '__READY__') {
            clearTimeout(bootTimer);
            this.ready = true;
            this.lastBootMs = Date.now() - startedAt;
            this.lastError = null;
            if (!settled) {
              settled = true;
              resolve(true);
            }
            continue;
          }

          if (line.startsWith('__RES__\t')) {
            const firstTab = line.indexOf('\t', 8);
            if (firstTab !== -1) {
              const id = line.slice(8, firstTab);
              const jsonStr = line.slice(firstTab + 1);
              const entry = this.pending.get(id);
              if (entry) {
                clearTimeout(entry.timer);
                this.pending.delete(id);
                try {
                  const parsed = JSON.parse(jsonStr);
                  parsed.latencyMs = Date.now() - entry.sentAt;
                  entry.resolve(parsed);
                } catch (parseErr) {
                  entry.resolve({ ok: false, error: `Parse error: ${parseErr.message}`, raw: jsonStr.slice(0, 200) });
                }
              }
            }
            continue;
          }

          if (line.startsWith('__EVT__\t')) {
            const jsonStr = line.slice(8);
            try {
              const evt = JSON.parse(jsonStr);
              this.emit('native-event', evt);
              if (evt.type === 'killswitch') this.emit('killswitch', evt);
              else if (evt.type === 'user_input') this.emit('user-input', evt);
            } catch (_) {}
          }
        }
      });

      child.stderr.on('data', (d) => {
        stderrAcc += d.toString('utf8');
        if (stderrAcc.length > 2000) stderrAcc = stderrAcc.slice(-2000);
      });

      child.on('error', (err) => {
        clearTimeout(bootTimer);
        fail(err);
      });

      child.on('exit', (code) => {
        clearTimeout(bootTimer);
        this.ready = false;
        this.hooksActive = false;
        this.proc = null;
        this.bootPromise = null;
        this._cleanupTempFile();
        for (const [id, entry] of this.pending.entries()) {
          clearTimeout(entry.timer);
          entry.resolve({ ok: false, error: `NativeHost berhenti (exit ${code}).` });
          this.pending.delete(id);
        }
        if (!settled) {
          fail(new Error(`NativeHost keluar saat boot (exit ${code}): ${stderrAcc.trim()}`));
        }
      });
    });

    return this.bootPromise;
  }

  async call(cmd, args = [], timeoutMs = 8000) {
    await this.ensureStarted();
    if (!this.proc || !this.proc.stdin.writable) {
      return { ok: false, error: 'NativeHost stdin tidak tersedia.' };
    }

    const id = String(++this.seq);
    const payload = [id, cmd, ...args.map(b64Arg)].join('\t') + '\n';

    return new Promise((resolve) => {
      const sentAt = Date.now();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: `Timeout NativeHost cmd "${cmd}" (>${timeoutMs}ms).` });
      }, timeoutMs);

      this.pending.set(id, { resolve, timer, sentAt });
      try {
        this.proc.stdin.write(payload, 'utf8');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, error: err.message });
      }
    });
  }

  async ping() {
    return this.call('ping', [], 3000);
  }

  async listDisplays() {
    return this.call('displays', [], 4000);
  }

  async getForeground() {
    return this.call('foreground', [], 4000);
  }

  async listWindows() {
    return this.call('list_windows', [], 4000);
  }

  async windowControl(op, opts = {}) {
    const procs = Array.isArray(opts.processNames) ? opts.processNames.join(',') : (opts.processNames || '');
    const keys = Array.isArray(opts.titleKeywords) ? opts.titleKeywords.join(',') : (opts.titleKeywords || '');
    const hwnd = opts.hwnd ? String(opts.hwnd) : '0';
    return this.call('window_control', [op, procs, keys, hwnd], 6000);
  }

  async findReactionBar(region) {
    return this.call('find_reaction_bar', [
      Math.round(region.x || 0),
      Math.round(region.y || 0),
      Math.round(region.w || 400),
      Math.round(region.h || 120)
    ], 4000);
  }

  async hoverAt(x, y) {
    return this.call('mouse_move', [Math.round(x), Math.round(y)], 3000);
  }

  async clickAt(x, y, button = 'left', count = 1) {
    return this.call('click_at', [Math.round(x), Math.round(y), button, count], 5000);
  }

  async drag(x1, y1, x2, y2, steps = 14) {
    return this.call('drag_at', [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2), Math.max(4, Math.min(40, Math.round(steps || 14)))], 6000);
  }

  async scroll(deltaY, x = null, y = null) {
    const args = x !== null && y !== null ? [Math.round(deltaY), Math.round(x), Math.round(y)] : [Math.round(deltaY), '', ''];
    return this.call('scroll', args, 4000);
  }

  async typeText(text, gapMs = 15, opts = {}) {
    const s = String(text || '');
    const shiftNl = opts && opts.shiftEnterNewline ? '1' : '0';
    return this.call('type_text', [s, gapMs, shiftNl], Math.max(5000, s.length * (gapMs + 10) + 3000));
  }

  async tapKey(combo, count = 1, gapMs = 4) {
    const n = Math.max(1, Math.min(1000, Math.round(Number(count) || 1)));
    const g = Math.max(0, Math.min(50, Math.round(Number(gapMs) || 4)));
    return this.call('tap_key', [String(combo || ''), n, g], Math.max(4000, n * (g + 16) + 2500));
  }

  async pressCombo(combo) {
    return this.call('press_combo', [String(combo || '')], 4000);
  }

  async releaseAll() {
    if (!this.ready) return { ok: true };
    return this.call('release_all', [], 3000);
  }

  async startHooks() {
    const res = await this.call('start_hooks', [], 5000);
    this.hooksActive = Boolean(res && res.ok);
    return res;
  }

  async stopHooks() {
    if (!this.ready) return { ok: true };
    const res = await this.call('stop_hooks', [], 3000);
    this.hooksActive = false;
    return res;
  }

  async snapshotUia(opts = {}) {
    return this.call(
      'snapshot_uia',
      [
        opts.app || '',
        opts.hwnd ? String(opts.hwnd) : '0',
        opts.interactiveOnly === false ? '0' : '1',
        opts.maxElements || 80
      ],
      9000
    );
  }

  async actUia(hwnd, runtimeId, op = 'invoke', value = '', mode = 'headless') {
    return this.call('act_uia', [String(hwnd || 0), runtimeId || '', op, value || '', mode], 8000);
  }

  async captureThumb() {
    return this.call('capture_thumb', [], 4000);
  }

  async captureScreen(opts = {}) {
    return this.call(
      'capture_screen',
      [
        opts.maskPasswords === false ? '0' : '1',
        opts.maxEdge || 1280,
        opts.quality || 70
      ],
      9000
    );
  }

  async captureGrid(opts = {}) {
    const r = opts.region || {};
    return this.call(
      'capture_grid',
      [
        opts.maskPasswords === false ? '0' : '1',
        Math.round(r.x || 0),
        Math.round(r.y || 0),
        Math.round(r.w || 0),
        Math.round(r.h || 0),
        opts.cols || 10,
        opts.rows || 10,
        opts.maxEdge || 1024,
        opts.quality || 72,
        opts.includeThumb === false ? '0' : '1'
      ],
      9000
    );
  }

  async scanOcr(region = null) {
    if (region && region.w > 20 && region.h > 20) {
      return this.call('ocr_scan', [
        Math.round(region.x || 0),
        Math.round(region.y || 0),
        Math.round(region.w),
        Math.round(region.h)
      ], 8000);
    }
    return this.call('ocr_scan', [], 8000);
  }

  async getFocusedElement() {
    return this.call('focused_element', [], 2000);
  }

  async getSpeakerPeak() {
    return this.call('speaker_peak', [], 2000);
  }

  async setClipboardFiles(paths) {
    const arr = (Array.isArray(paths) ? paths : [paths]).map((p) => String(p || '').trim()).filter(Boolean);
    if (arr.length === 0) return { ok: false, error: 'Daftar file kosong.' };
    return this.call('set_clipboard_files', [arr.join('\n')], 4000);
  }

  async getClipboardFiles() {
    return this.call('get_clipboard_files', [], 3000);
  }

  launchExternal(target, fallback = null) {
    return new Promise((resolve) => {
      try {
        if (!target) return resolve({ ok: false, error: 'Target aplikasi kosong.' });
        if (target.startsWith('shell:') || /^[a-zA-Z]:\\/.test(target)) {
          const child = spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' });
          child.unref();
          return resolve({ ok: true, launched: target });
        }
        const child = spawn('cmd.exe', ['/c', 'start', '', target], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true
        });
        child.on('error', () => {
          if (fallback) {
            const fb = spawn('cmd.exe', ['/c', 'start', '', fallback], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true
            });
            fb.unref();
            resolve({ ok: true, launched: fallback, usedFallback: true });
          } else {
            resolve({ ok: false, error: `Gagal membuka ${target}` });
          }
        });
        child.unref();
        resolve({ ok: true, launched: target });
      } catch (err) {
        resolve({ ok: false, error: err.message });
      }
    });
  }

  getStatus() {
    return {
      ready: this.ready,
      bootMs: this.lastBootMs,
      hooksActive: this.hooksActive,
      pendingCalls: this.pending.size,
      lastError: this.lastError
    };
  }

  async shutdown() {
    if (!this.proc) {
      this._cleanupTempFile();
      return;
    }
    try {
      await this.call('quit', [], 1500);
    } catch (_) {}
    try {
      this.proc.kill();
    } catch (_) {}
    this.proc = null;
    this.ready = false;
    this.hooksActive = false;
    this._cleanupTempFile();
  }
}

module.exports = { NativeHost, CSHARP_SOURCE, CSHARP_PATH, DLL_CACHE_PATH };
