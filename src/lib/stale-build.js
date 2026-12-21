import { lazy } from 'react';

// Only required screens and locale files can recover from a stale deployment.
// A global vite:preloadError listener cannot tell optional SDKs apart when the
// browser omits the failed URL. Never reload for a background import.
const KEY = 'stale-build-reload';
const MIN_INTERVAL_MS = 60_000;

function reloadOnce(win) {
  try {
    const now = Date.now();
    const last = Number(win.sessionStorage.getItem(KEY)) || 0;
    if (now - last < MIN_INTERVAL_MS) return;
    win.sessionStorage.setItem(KEY, String(now));
    win.location.reload();
  } catch { /* Without storage we cannot guarantee a bounded retry. */ }
}

export function loadRequired(load, win = globalThis.window) {
  return load().catch(error => {
    if (win) reloadOnce(win);
    throw error;
  });
}

export function lazyScreen(load) {
  return lazy(() => loadRequired(load));
}
