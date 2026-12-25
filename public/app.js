/**
 * Justice King v2.0 — Dashboard Controller (Realtime via SSE)
 */
'use strict';

const $ = (id) => document.getElementById(id);

let latestState = null;
let allActivities = [];
let dirtyState = false;
let dirtyActivities = false;
let pendingVisionFrame = null;

function buildActivityNode(a) {
  const li = document.createElement('li');
  const spText = document.createElement('span');
  spText.textContent = String(a?.text || '');
  const spTime = document.createElement('span');
  spTime.className = 'act-time';
  spTime.textContent = String(a?.timeStr || '');
  li.appendChild(spText);
  li.appendChild(spTime);
  return li;
}

function appendActivityDom(entry) {
  const recent = $('recentActivities');
  const all = $('allActivities');
  if (!recent || !all) return;
  if (recent.firstElementChild?.classList.contains('empty-state')) recent.textContent = '';
  if (all.firstElementChild?.classList.contains('empty-state')) all.textContent = '';
  recent.prepend(buildActivityNode(entry));
  while (recent.children.length > 6) recent.lastElementChild.remove();
  all.prepend(buildActivityNode(entry));
  while (all.children.length > 150) all.lastElementChild.remove();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (dirtyState && latestState) {
    dirtyState = false;
    renderState(latestState);
  }
  if (dirtyActivities) {
    dirtyActivities = false;
    renderActivities();
  }
  if (pendingVisionFrame) {
    const f = pendingVisionFrame;
    pendingVisionFrame = null;
    renderVisionFrame(f);
  }
});

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── Navigasi Tab ───────────────────────────────────────────────────────────
function switchTab(tab) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
  if (tab === 'memory') loadMemory();
  if (tab === 'vision') loadVision();
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});
document.querySelectorAll('[data-jump]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.jump));
});

// ─── Render State ───────────────────────────────────────────────────────────
function renderState(s) {
  if (!s) return;
  latestState = s;

  const pill = $('statusPill');
  pill.className = 'pill';
  if (s.stopped) {
    pill.textContent = 'Dihentikan';
    pill.classList.add('pill-stopped');
  } else if (s.mode === 'dry-run') {
    pill.textContent = 'Dry-Run';
    pill.classList.add('pill-dryrun');
  } else {
    pill.textContent = 'Live';
    pill.classList.add('pill-live');
  }

  $('modeLiveBtn').classList.toggle('active', s.mode === 'live');
  $('modeDryBtn').classList.toggle('active', s.mode === 'dry-run');

  $('statNative').textContent = s.native?.ready ? `Aktif (${s.native.bootMs}ms)` : 'Menyiapkan';
  $('statHook').textContent = s.native?.hooksActive ? 'Aktif' : 'Nonaktif';
  $('statStt').textContent = s.stt?.hasGroqKey ? 'Groq + ONNX' : 'ONNX Lokal';
  $('statSttSub').textContent = `Bahasa: ${s.stt?.language || 'auto'} · Early: ${s.stt?.earlyMode || 'auto'}`;
  $('statGate').textContent = `${s.changeGate?.keptCount || 0} / ${s.changeGate?.skippedCount || 0}`;

  $('optConfirm').checked = Boolean(s.confirmations);
  $('optMaskPwd').checked = Boolean(s.maskPasswords);
  $('optYield').checked = Boolean(s.userYieldEnabled);

  $('toggleObserverBtn').textContent = s.visionObserverActive ? 'Hentikan Observer' : 'Aktifkan Observer';

  const pending = s.pendingConfirmations || [];
  const banner = $('confirmBanner');
  if (pending.length > 0) {
    const p = pending[pending.length - 1];
    banner.dataset.id = p.id;
    $('confirmReason').textContent = p.reason;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function renderActivities() {
  const build = (list) => {
    if (!list.length) return '<li class="empty-state">Belum ada aktivitas.</li>';
    return list
      .map((a) => `<li><span>${escapeHtml(a.text)}</span><span class="act-time">${escapeHtml(a.timeStr || '')}</span></li>`)
      .join('');
  };
  $('recentActivities').innerHTML = build(allActivities.slice(0, 6));
  $('allActivities').innerHTML = build(allActivities);
}

function renderVisionFrame(frame) {
  if (!frame || !frame.image) return;
  $('visionImg').src = frame.image;
  $('visionImg').classList.remove('hidden');
  $('visionEmpty').classList.add('hidden');
  $('visionMeta').textContent = `${frame.processName} · diff ${frame.diffScore} · ${frame.latencyMs}ms · ${frame.timeStr}`;
}

function renderSnapshot(snap) {
  if (!snap || !Array.isArray(snap.elements)) return;
  $('snapshotMeta').textContent = `${snap.elementCount} elemen · ${snap.processName}`;
  if (snap.elements.length === 0) {
    $('elementsList').innerHTML = '<div class="empty-state">Tidak ada elemen interaktif terdeteksi.</div>';
    return;
  }
  $('elementsList').innerHTML = snap.elements
    .map((el) => {
      const layerCls = el.layer === 'dialog' || el.layer === 'menu' ? `layer-${el.layer}` : '';
      const label = el.name || el.automationId || (el.isPassword ? '[Kolom Password]' : el.role);
      return `
        <div class="el-row">
          <div class="el-main">
            <span class="el-name">#${el.index} ${escapeHtml(label)}</span>
            <span class="el-meta"><span class="layer-tag ${layerCls}">${escapeHtml(el.layer)}</span>${escapeHtml(el.role)} · ${el.rect.w}×${el.rect.h}</span>
          </div>
          <button class="btn btn-ghost btn-act" data-ref="${escapeHtml(el.ref)}">Uji</button>
        </div>
      `;
    })
    .join('');

  $('elementsList').querySelectorAll('.btn-act').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await postJson('/api/act', { ref: btn.dataset.ref, op: 'invoke', mode: 'headless' });
      showResult(res);
    });
  });
}

function showResult(res) {
  const el = $('commandResult');
  el.classList.remove('hidden');
  const tag = res.dryRun ? '[DRY-RUN] ' : res.needsConfirmation ? '[KONFIRMASI] ' : res.ok ? '[OK] ' : '[INFO] ';
  el.textContent = `${tag}${res.reply || res.error || JSON.stringify(res)}${res.durationMs ? ` (${res.durationMs}ms)` : ''}`;
}

async function postJson(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return res.json();
}

// ─── Loaders ────────────────────────────────────────────────────────────────
async function loadMemory() {
  const res = await fetch('/api/memory').then((r) => r.json());
  const list = res.entries || [];
  if (!list.length) {
    $('memoryList').innerHTML = '<li class="empty-state">Belum ada catatan memori.</li>';
    return;
  }
  $('memoryList').innerHTML = list
    .map(
      (m) => `
      <li>
        <span><strong>[${escapeHtml(m.category)}]</strong> ${escapeHtml(m.text)}</span>
        <button class="btn btn-ghost btn-del-mem" data-text="${escapeHtml(m.text)}">Hapus</button>
      </li>
    `
    )
    .join('');
  $('memoryList').querySelectorAll('.btn-del-mem').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await fetch('/api/memory', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: btn.dataset.text })
      });
      loadMemory();
    });
  });
}

async function loadVision() {
  const [vis, snap] = await Promise.all([
    fetch('/api/vision').then((r) => r.json()),
    fetch('/api/snapshot/latest').then((r) => r.json())
  ]);
  if (vis.frames && vis.frames[0]) renderVisionFrame(vis.frames[0]);
  if (snap.snapshot) renderSnapshot(snap.snapshot);
}

// ─── Interaksi Pengguna ─────────────────────────────────────────────────────
$('stopBtn').addEventListener('click', () => postJson('/api/stop', { reason: 'Tombol STOP Dashboard' }));
$('modeLiveBtn').addEventListener('click', () => postJson('/api/mode', { mode: 'live' }));
$('modeDryBtn').addEventListener('click', () => postJson('/api/mode', { mode: 'dry-run' }));

$('optConfirm').addEventListener('change', (e) => postJson('/api/mode', { confirmations: e.target.checked }));
$('optMaskPwd').addEventListener('change', (e) => postJson('/api/mode', { maskPasswords: e.target.checked }));
$('optYield').addEventListener('change', (e) => postJson('/api/mode', { userYieldEnabled: e.target.checked }));

$('confirmApproveBtn').addEventListener('click', async () => {
  const res = await postJson('/api/confirm', { id: $('confirmBanner').dataset.id, approve: true });
  showResult(res);
});
$('confirmDenyBtn').addEventListener('click', async () => {
  const res = await postJson('/api/confirm', { id: $('confirmBanner').dataset.id, approve: false });
  showResult(res);
});

$('commandForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('commandInput').value.trim();
  if (!msg) return;
  const res = await postJson('/api/command', { message: msg, source: 'dashboard' });
  showResult(res);
  if (res.snapshot) renderSnapshot(res.snapshot);
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', async () => {
    const cmd = chip.dataset.cmd;
    $('commandInput').value = cmd;
    const res = await postJson('/api/command', { message: cmd, source: 'dashboard-chip' });
    showResult(res);
    if (res.snapshot) renderSnapshot(res.snapshot);
  });
});

$('captureBtn').addEventListener('click', async () => {
  const res = await postJson('/api/vision/capture');
  if (res.frame) renderVisionFrame(res.frame);
});
$('snapshotBtn').addEventListener('click', async () => {
  const res = await postJson('/api/snapshot');
  if (res.snapshot) renderSnapshot(res.snapshot);
});
$('toggleObserverBtn').addEventListener('click', async () => {
  const next = !(latestState && latestState.visionObserverActive);
  await postJson('/api/vision/observer', { enabled: next });
});

$('memoryForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const category = $('memoryCategory').value.trim() || 'Preferensi';
  const text = $('memoryText').value.trim();
  if (!text) return;
  await postJson('/api/memory', { category, text });
  $('memoryText').value = '';
  loadMemory();
});

// ─── Bootstrap SSE Realtime ─────────────────────────────────────────────────
async function bootstrap() {
  const [st, acts] = await Promise.all([
    fetch('/api/status').then((r) => r.json()),
    fetch('/api/activities').then((r) => r.json())
  ]);
  renderState(st);
  allActivities = acts.items || [];
  renderActivities();

  const es = new EventSource('/api/events?channel=dashboard');
  es.addEventListener('state', (e) => {
    const s = JSON.parse(e.data);
    latestState = s;
    if (document.hidden) {
      dirtyState = true;
      return;
    }
    renderState(s);
  });
  es.addEventListener('activity', (e) => {
    const entry = JSON.parse(e.data);
    allActivities.unshift(entry);
    if (allActivities.length > 150) allActivities.pop();
    if (document.hidden) {
      dirtyActivities = true;
      return;
    }
    appendActivityDom(entry);
  });
  es.addEventListener('vision-frame', (e) => {
    const frame = JSON.parse(e.data);
    if (document.hidden) {
      pendingVisionFrame = frame;
      return;
    }
    renderVisionFrame(frame);
  });
  es.addEventListener('memory-updated', () => {
    if (!document.hidden) loadMemory();
  });
}

bootstrap().catch(() => {});
