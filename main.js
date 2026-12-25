/**
 * Justice King v2.0 — Electron Main Process
 * - Cursor Overlay: transparan, frameless, click-through, always-on-top, hanya Kursor.svg + Target Highlight Ring
 * - Dashboard: Apple Design Pure White, tersembunyi default, buka via suara "buka dashboard" atau klik kursor
 */
'use strict';

const { app, BrowserWindow, screen, ipcMain, session: electronSession } = require('electron');
const path = require('path');
const config = require('./config');
const { startServer } = require('./server');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('allow-file-access-from-files');

const PRELOAD_PATH = path.join(__dirname, 'preload.js');
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

const { server, session } = startServer();

let cursorWindow = null;
let dashboardWindow = null;
let cachedPrimaryDisplay = null;

function getPrimaryDisplayCached() {
  if (!cachedPrimaryDisplay) {
    cachedPrimaryDisplay = screen.getPrimaryDisplay();
  }
  return cachedPrimaryDisplay;
}

function createCursorWindow() {
  const primary = getPrimaryDisplayCached();
  const { x, y, width, height } = primary.bounds;

  cursorWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    focusable: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: PRELOAD_PATH
    }
  });

  cursorWindow.setIgnoreMouseEvents(true, { forward: true });
  cursorWindow.setAlwaysOnTop(true, 'screen-saver');
  const scale = primary.scaleFactor || 1;
  cursorWindow.loadURL(`http://${config.HOST}:${config.PORT}/buddy.html?scale=${encodeURIComponent(scale)}`);

  cursorWindow.webContents.on('did-finish-load', () => {
    cursorWindow.setFocusable(true);
    cursorWindow.focus();
    setTimeout(() => {
      if (cursorWindow && !cursorWindow.isDestroyed()) {
        cursorWindow.setFocusable(false);
      }
    }, 180);
  });

  cursorWindow.on('closed', () => {
    cursorWindow = null;
  });
}

function createDashboardWindow() {
  dashboardWindow = new BrowserWindow({
    width: 1000,
    height: 740,
    minWidth: 780,
    minHeight: 560,
    show: false,
    backgroundColor: '#FBFBFD',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#FBFBFD',
      symbolColor: '#1D1D1F',
      height: 46
    },
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: PRELOAD_PATH
    }
  });

  dashboardWindow.loadURL(`http://${config.HOST}:${config.PORT}/`);

  dashboardWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      dashboardWindow.hide();
    }
  });
}

function showDashboard() {
  if (!dashboardWindow || dashboardWindow.isDestroyed()) {
    createDashboardWindow();
  }
  dashboardWindow.show();
  dashboardWindow.focus();
}

function hideDashboard() {
  if (dashboardWindow && !dashboardWindow.isDestroyed()) {
    dashboardWindow.hide();
  }
}

// IPC Renderer -> Main
ipcMain.on('cursor:set-pass-through', (_evt, passThrough) => {
  if (cursorWindow && !cursorWindow.isDestroyed()) {
    cursorWindow.setIgnoreMouseEvents(Boolean(passThrough), { forward: true });
  }
});
ipcMain.on('cursor:open-dashboard', () => showDashboard());
ipcMain.on('dashboard:hide', () => hideDashboard());

// Event Session -> Cursor Overlay & Dashboard
session.on('dashboard', ({ open }) => {
  if (open) showDashboard();
  else hideDashboard();
});

session.on('quit', async () => {
  if (app.isQuitting) return;
  app.isQuitting = true;
  const killTimer = setTimeout(() => {
    try { app.exit(0); } catch (_) { process.exit(0); }
  }, 1500);
  if (killTimer.unref) killTimer.unref();
  try { await session.shutdown(); } catch (_) {}
  try { server.close(); } catch (_) {}
  app.quit();
});

session.on('cursor', (payload) => {
  if (cursorWindow && !cursorWindow.isDestroyed()) {
    const primary = getPrimaryDisplayCached();
    const enriched = payload && typeof payload === 'object'
      ? {
          ...payload,
          coordSpace: payload.coordSpace || 'physical',
          scaleFactor: primary.scaleFactor || 1,
          originX: primary.bounds.x || 0,
          originY: primary.bounds.y || 0
        }
      : payload;
    cursorWindow.webContents.send('justice:cursor-event', enriched);
  }
});

session.on('tts-stop', (payload) => {
  if (cursorWindow && !cursorWindow.isDestroyed()) {
    cursorWindow.webContents.send('justice:tts-stop', payload);
  }
});

app.on('second-instance', () => {
  activateJusticeKing();
});

function activateJusticeKing() {
  if (cursorWindow && !cursorWindow.isDestroyed()) {
    cursorWindow.webContents.send('justice:cursor-event', {
      type: 'activate',
      label: 'Listening'
    });
  }
  if (dashboardWindow && !dashboardWindow.isDestroyed() && dashboardWindow.isVisible()) {
    dashboardWindow.focus();
  }
}

app.whenReady().then(() => {
  // Izinkan mikrofon otomatis untuk origin lokal
  electronSession.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'media' || permission === 'audioCapture');
  });

  createCursorWindow();
  // Lazy-create dashboardWindow: baru dibuat saat pengguna membuka Pusat Kendali (hemat 1 proses Chromium + RAM!)

  screen.on('display-metrics-changed', () => {
    cachedPrimaryDisplay = screen.getPrimaryDisplay();
    if (cursorWindow && !cursorWindow.isDestroyed()) {
      cursorWindow.setBounds(cachedPrimaryDisplay.bounds);
    }
  });
});

app.on('before-quit', async () => {
  app.isQuitting = true;
  await session.shutdown().catch(() => {});
  try {
    server.close();
  } catch (_) {}
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
