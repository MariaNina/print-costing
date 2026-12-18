// Test-only entry: exposes the OCR client on the built page so Playwright can run it in the real
// browser, under the real CSP and same-origin files, before the Review screen exists (FE).
import { createOcrClient } from '../../../src/ocr/index.js';

const client = createOcrClient({ baseUrl: '/print-costing/' });
window.__ocrHarness = {
  warmUp: async () => { const t0 = performance.now(); const ok = await client.warmUp(); return { ok, ms: Math.round(performance.now() - t0) }; },
  read: async (bytes, name, type) => {
    // rAF heartbeat: the page must never freeze during OCR (ARCHITECTURE §6).
    let last = performance.now(), maxGap = 0, running = true;
    const beat = (t) => { maxGap = Math.max(maxGap, t - last); last = t; if (running) requestAnimationFrame(beat); };
    requestAnimationFrame(beat);
    const t0 = performance.now();
    const r = await client.readScreenshot(new File([new Uint8Array(bytes)], name, { type }));
    const ms = Math.round(performance.now() - t0);
    running = false;
    return { ms, maxFrameGapMs: Math.round(maxGap), extraction: r };
  },
};
document.documentElement.dataset.ocrHarness = 'ready';
