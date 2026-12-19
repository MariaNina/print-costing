// Node harness for real OCR in tests: same preprocessing, pipeline and parser as the browser,
// with tesseract.js running in a Node worker thread on the locally installed model.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createWorker } from 'tesseract.js';
import { buildVariants } from '../../src/ocr/preprocess.js';
import { runVariants } from '../../src/ocr/pipeline.js';
import { TESSERACT_PARAMS } from '../../src/ocr/ocr-client.js';
import { encodePng } from './png.js';

const require = createRequire(import.meta.url);
export const LANG_PATH = join(dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');

export async function createNodeOcr() {
  const worker = await createWorker('eng', 1, { langPath: LANG_PATH, gzip: true, cacheMethod: 'none' });
  await worker.setParameters(TESSERACT_PARAMS);
  const read = async (rgba, opts = {}) => {
    const t0 = Date.now();
    const pre = buildVariants(rgba);
    const variants = pre.variants.map((v) => ({ name: v.name, input: encodePng(v.image) }));
    const r = await runVariants(variants, async (input) => {
      const { data } = await worker.recognize(input);
      return { text: data.text, confidence: data.confidence };
    }, opts);
    return { ...r, ms: Date.now() - t0, dark: pre.dark };
  };
  return { read, terminate: () => worker.terminate() };
}

// ---- synthetic degradations (OCR_SPEC §9 robustness, TC-057/058/061) ----
export function cropRgba({ width, data }, x0, y0, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) out.set(data.subarray(((y0 + y) * width + x0) * 4, ((y0 + y) * width + x0 + w) * 4), y * w * 4);
  return { width: w, height: h, data: out };
}

export function invertRgba({ width, height, data }) {
  const out = new Uint8ClampedArray(data);
  for (let i = 0; i < out.length; i += 4) { out[i] = 255 - out[i]; out[i + 1] = 255 - out[i + 1]; out[i + 2] = 255 - out[i + 2]; }
  return { width, height, data: out };
}

export function gaussianBlurRgba({ width, height, data }, sigma) {
  const r = Math.ceil(sigma * 3);
  const k = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const kern = k.map((v) => v / sum);
  const pass = (src, horizontal) => {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let i = -r; i <= r; i++) {
        const xx = horizontal ? Math.min(width - 1, Math.max(0, x + i)) : x;
        const yy = horizontal ? y : Math.min(height - 1, Math.max(0, y + i));
        s += src[(yy * width + xx) * 4 + c] * kern[i + r];
      }
      out[(y * width + x) * 4 + c] = s;
    }
    return out;
  };
  return { width, height, data: pass(pass(data, true), false) };
}

/** A photo-like image with no slicer table: smooth gradient plus shapes. */
export function nonSlicerImage(width = 400, height = 300) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const inCircle = (x - 200) ** 2 + (y - 150) ** 2 < 80 ** 2;
    data[i] = inCircle ? 200 : (x * 255) / width;
    data[i + 1] = inCircle ? 60 : (y * 255) / height;
    data[i + 2] = 120;
    data[i + 3] = 255;
  }
  return { width, height, data };
}
