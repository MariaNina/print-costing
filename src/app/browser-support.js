// Start-up checks (TC-140, DEF-003): the app needs these browser features. If one is missing,
// or the page was opened from a folder (file://), main.js shows a plain message instead of a
// half-working app and logs a WARN.

/** Feature name → test. Keep in step with what the code really uses. */
const FEATURES = {
  IndexedDB: (w) => Boolean(w.indexedDB),                    // settings, quotes, log (src/storage)
  'Web Workers': (w) => typeof w.Worker === 'function',        // OCR + image preparation
  OffscreenCanvas: (w) => typeof w.OffscreenCanvas === 'function', // preprocess.worker.js
  createImageBitmap: (w) => typeof w.createImageBitmap === 'function',
  WebAssembly: (w) => typeof w.WebAssembly?.instantiate === 'function', // tesseract core
  structuredClone: (w) => typeof w.structuredClone === 'function',
  'crypto.randomUUID': (w) => typeof w.crypto?.randomUUID === 'function', // quote ids (secure page only)
};

/** @param {any} w window-like object @returns {string[]} names of the missing features */
export function missingFeatures(w) {
  return Object.entries(FEATURES).filter(([, ok]) => {
    try { return !ok(w); } catch { return true; }
  }).map(([name]) => name);
}

/**
 * @param {any} w window-like object
 * @returns {null | { reason: 'file' | 'unsupported', title: string, text: string, missing: string[] }}
 */
export function checkBrowser(w) {
  if (w.location?.protocol === 'file:') {
    return {
      reason: 'file',
      title: 'Open Sukat3D with run.bat',
      text: 'This page was opened straight from a folder (file://), which browsers do not allow for this app. '
        + 'Close this tab and double-click run.bat in the same folder, or use the hosted address.',
      missing: [],
    };
  }
  const missing = missingFeatures(w);
  if (!missing.length) return null;
  return {
    reason: 'unsupported',
    title: 'Please open this in Chrome or Edge',
    text: 'This browser is missing features Sukat3D needs, so it cannot run here. '
      + 'Open the same address in a current version of Google Chrome or Microsoft Edge. '
      + `(Missing: ${missing.join(', ')}.)`,
    missing,
  };
}
