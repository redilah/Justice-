/**
 * Justice King — Shared Utilities (core/utils.js)
 *
 * Helper bersama lintas modul aksi agar tidak ada duplikasi `sleep`, `getWinRect`, `clamp`, dll.
 */
'use strict';

function sleep(ms) {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function getWinRect(fg, fallbackW = 1920, fallbackH = 1200) {
  if (fg && fg.rect && fg.rect.w > 120 && fg.rect.h > 80) {
    return fg.rect;
  }
  return { x: 0, y: 0, w: fallbackW, h: fallbackH };
}

function isKillSwitched(session) {
  return Boolean(session && session.killSwitch && session.killSwitch.stopped);
}

module.exports = {
  sleep,
  clamp,
  getWinRect,
  isKillSwitched
};
