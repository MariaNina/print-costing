// Module worker: decode the screenshot and build the OCR variants off the main thread
// (ARCHITECTURE §6, OCR_SPEC §3). Decoding is done by the browser (createImageBitmap); only
// re-encoded pixels go to tesseract (SEC-03 (7)). The image is never stored or logged.
import { buildVariants, grayToRgba } from './preprocess.js';

self.onmessage = async (event) => {
  const { id, blob, variantNames } = event.data;
  const t0 = performance.now();
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const rgba = ctx.getImageData(0, 0, width, height);
    bitmap.close();
    bitmap = null;
    const { dark, box, variants } = buildVariants(rgba, variantNames);
    const out = [];
    for (const v of variants) {
      const c = new OffscreenCanvas(v.image.width, v.image.height);
      const rgbaV = grayToRgba(v.image);
      c.getContext('2d').putImageData(new ImageData(rgbaV.data, rgbaV.width, rgbaV.height), 0, 0);
      out.push({ name: v.name, width: v.image.width, height: v.image.height, blob: await c.convertToBlob({ type: 'image/png' }) });
    }
    self.postMessage({ id, ok: true, width, height, dark, box, variants: out, ms: Math.round(performance.now() - t0) });
  } catch (err) {
    bitmap?.close();
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
