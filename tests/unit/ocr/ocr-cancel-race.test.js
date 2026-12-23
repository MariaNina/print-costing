// DEF-M001: cancelling while the engine starts / reads must not leave an unhandled rejection
// ("Cannot read properties of null (reading 'postMessage')").
import { describe, it, expect, vi, afterEach } from 'vitest';
import { encodePng } from '../../helpers/png.js';

// Fake tesseract worker with the same shape as tesseract.js 7: recognize() awaits loadImage
// (FileReader → a separate task for a Blob, nothing for a Uint8Array), then posts with an *async*
// send() that throws once terminate() has set the internal worker to null.
const state = { terminated: 0 };
vi.mock('tesseract.js', () => ({
  createWorker: async () => {
    let inner = { postMessage: () => {} };
    const send = async (w, packet) => { w.postMessage(packet); };
    const startJob = () => new Promise(() => { send(inner, {}); });
    return {
      setParameters: async () => {},
      recognize: async (image) => {
        const data = image instanceof Blob ? await new Promise((r) => setTimeout(() => r(image), 20)) : image;
        void data;
        return startJob();
      },
      terminate: async () => { inner = null; state.terminated += 1; },
    };
  },
}));

class FakePrepWorker {
  constructor() { this.listeners = new Set(); }
  addEventListener(type, fn) { if (type === 'message') this.listeners.add(fn); }
  removeEventListener(type, fn) { this.listeners.delete(fn); }
  postMessage({ id }) {
    setTimeout(() => {
      const variants = ['a', 'b', 'c'].map((name) => ({ name, blob: new Blob([new Uint8Array([1, 2, 3])]) }));
      for (const fn of [...this.listeners]) fn({ data: { id, ok: true, variants, dark: true, box: null, ms: 1 } });
    }, 0);
  }
  terminate() {}
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('DEF-M001 cancel during a read', () => {
  it('cancel just before recognize gives "cancelled" and no unhandled rejection', async () => {
    vi.stubGlobal('Worker', FakePrepWorker);
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      const { createOcrClient } = await import('../../../src/ocr/ocr-client.js');
      const client = createOcrClient({ baseUrl: '/', earlyExit: false });
      const png = encodePng({ width: 4, height: 4, data: new Uint8Array(16) }, 1);
      const file = new File([png], 's.png', { type: 'image/png' });
      const controller = new AbortController();
      const r = await client.readScreenshot(file, {
        signal: controller.signal,
        onProgress: (p) => { if (p.step === 2) controller.abort(); },
      });
      expect(r.status).toBe('cancelled');
      await new Promise((res) => setTimeout(res, 80));
      expect(state.terminated).toBeGreaterThan(0);
      expect(unhandled.map((e) => String(e))).toEqual([]);
      await client.terminate();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
