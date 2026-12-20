/**
 * Justice King v2.0 — Preload IPC Bridge Aman
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  openDashboard: () => ipcRenderer.send('cursor:open-dashboard'),
  hideDashboard: () => ipcRenderer.send('dashboard:hide'),
  setMousePassThrough: (passThrough) => ipcRenderer.send('cursor:set-pass-through', Boolean(passThrough)),
  onCursorEvent: (cb) => {
    if (typeof cb === 'function') {
      ipcRenderer.on('justice:cursor-event', (_e, data) => cb(data));
    }
  },
  onTtsStop: (cb) => {
    if (typeof cb === 'function') {
      ipcRenderer.on('justice:tts-stop', (_e, data) => cb(data));
    }
  }
});
