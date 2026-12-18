// Image preprocessing for OCR (OCR_SPEC §3). Pure JS on pixel arrays, so the browser worker
// (OffscreenCanvas pixels) and the Node tests (decoded PNG pixels) run exactly the same steps.
// Image shape used here: { width, height, data } where data is RGBA (4 bytes per pixel) or
// gray (1 byte per pixel) as named by the function.

// SEC-03 (4): the upscaled OCR input never exceeds this on its long side.
export const MAX_OCR_SIDE = 4000;

// OCR_SPEC §3: three variants that fail differently; the parser votes across them.
export const VARIANTS = [
  { name: 'up2_gray_inv_norm', scale: 2, normalise: true, threshold: null },
  { name: 'up3_gray_inv', scale: 3, normalise: false, threshold: null },
  { name: 'up3_gray_inv_thr150', scale: 3, normalise: false, threshold: 150 },
];

/** RGBA → gray (Rec. 709 luma, alpha composited on black like a screenshot without alpha). */
export function toGray(rgba) {
  const { width, height, data } = rgba;
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; p < out.length; i += 4, p++) {
    const a = data[i + 3] / 255;
    out[p] = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) * a;
  }
  return { width, height, data: out };
}

/**
 * Trim a uniform border (e.g. the light margin around the dark panel in sample-03) so theme
 * detection and scaling only see the slicer panel. A row/column belongs to the border when
 * every pixel is within `tol` of the corner colour.
 */
export function trimBorder(gray, tol = 12) {
  const { width: w, height: h, data } = gray;
  const ref = data[0];
  const rowUniform = (y) => { for (let x = 0; x < w; x++) if (Math.abs(data[y * w + x] - ref) > tol) return false; return true; };
  const colUniform = (x, y0, y1) => { for (let y = y0; y < y1; y++) if (Math.abs(data[y * w + x] - ref) > tol) return false; return true; };
  let top = 0; while (top < h && rowUniform(top)) top++;
  if (top === h) return { image: gray, box: { x: 0, y: 0, width: w, height: h } };
  let bottom = h; while (bottom > top && rowUniform(bottom - 1)) bottom--;
  let left = 0; while (left < w && colUniform(left, top, bottom)) left++;
  let right = w; while (right > left && colUniform(right - 1, top, bottom)) right--;
  // Only trim a real border; keep 2 px of margin so glyphs at the edge are not cut.
  const x0 = Math.max(0, left - 2), y0 = Math.max(0, top - 2);
  const x1 = Math.min(w, right + 2), y1 = Math.min(h, bottom + 2);
  if (x1 - x0 < 16 || y1 - y0 < 16) return { image: gray, box: { x: 0, y: 0, width: w, height: h } };
  return { image: crop(gray, x0, y0, x1 - x0, y1 - y0), box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } };
}

export function crop(gray, x0, y0, cw, ch) {
  const out = new Uint8ClampedArray(cw * ch);
  for (let y = 0; y < ch; y++) out.set(gray.data.subarray((y0 + y) * gray.width + x0, (y0 + y) * gray.width + x0 + cw), y * cw);
  return { width: cw, height: ch, data: out };
}

/** Dark theme = the most common (background) luminance is below 128. */
export function isDarkTheme(gray) {
  const hist = new Uint32Array(256);
  for (const v of gray.data) hist[v]++;
  let mode = 0;
  for (let i = 1; i < 256; i++) if (hist[i] > hist[mode]) mode = i;
  return mode < 128;
}

const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
const lanczos3 = (x) => (Math.abs(x) < 3 ? sinc(x) * sinc(x / 3) : 0);

function weights(srcLen, dstLen) {
  const scale = dstLen / srcLen;
  const support = scale < 1 ? 3 / scale : 3; // widen the kernel when shrinking
  const fscale = scale < 1 ? scale : 1;
  const out = new Array(dstLen);
  for (let i = 0; i < dstLen; i++) {
    const center = (i + 0.5) / scale - 0.5;
    const start = Math.max(0, Math.ceil(center - support));
    const end = Math.min(srcLen - 1, Math.floor(center + support));
    const w = [];
    let sum = 0;
    for (let j = start; j <= end; j++) { const v = lanczos3((j - center) * fscale); w.push(v); sum += v; }
    out[i] = { start, w: w.map((v) => v / sum) };
  }
  return out;
}

/** Separable Lanczos-3 resize of a gray image. */
export function resizeGray(gray, dw, dh) {
  const { width: sw, height: sh, data } = gray;
  const wx = weights(sw, dw), wy = weights(sh, dh);
  const tmp = new Float32Array(dw * sh);
  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    for (let x = 0; x < dw; x++) {
      const { start, w } = wx[x];
      let s = 0;
      for (let k = 0; k < w.length; k++) s += data[row + start + k] * w[k];
      tmp[y * dw + x] = s;
    }
  }
  const out = new Uint8ClampedArray(dw * dh);
  for (let y = 0; y < dh; y++) {
    const { start, w } = wy[y];
    for (let x = 0; x < dw; x++) {
      let s = 0;
      for (let k = 0; k < w.length; k++) s += tmp[(start + k) * dw + x] * w[k];
      out[y * dw + x] = s; // Uint8ClampedArray rounds and clamps
    }
  }
  return { width: dw, height: dh, data: out };
}

export function invert(gray) {
  const out = new Uint8ClampedArray(gray.data.length);
  for (let i = 0; i < out.length; i++) out[i] = 255 - gray.data[i];
  return { ...gray, data: out };
}

/** Contrast stretch between the 1st and 99th luminance percentiles. */
export function normalise(gray) {
  const hist = new Uint32Array(256);
  for (const v of gray.data) hist[v]++;
  const n = gray.data.length;
  let lo = 0, hi = 255, acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * 0.01) { lo = i; break; } }
  acc = 0;
  for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= n * 0.01) { hi = i; break; } }
  if (hi <= lo) return gray;
  const out = new Uint8ClampedArray(n);
  const k = 255 / (hi - lo);
  for (let i = 0; i < n; i++) out[i] = (gray.data[i] - lo) * k;
  return { ...gray, data: out };
}

export function threshold(gray, t) {
  const out = new Uint8ClampedArray(gray.data.length);
  for (let i = 0; i < out.length; i++) out[i] = gray.data[i] >= t ? 255 : 0;
  return { ...gray, data: out };
}

export function grayToRgba(gray) {
  const out = new Uint8ClampedArray(gray.data.length * 4);
  for (let i = 0, j = 0; i < gray.data.length; i++, j += 4) {
    out[j] = out[j + 1] = out[j + 2] = gray.data[i];
    out[j + 3] = 255;
  }
  return { width: gray.width, height: gray.height, data: out };
}

/**
 * Full preprocessing: RGBA in → { dark, box, variants: [{ name, image (gray) }] }.
 * Dark theme → invert so text is dark on light (Tesseract's best case).
 */
export function buildVariants(rgba, variantNames = VARIANTS.map((v) => v.name)) {
  const { image: base, box } = trimBorder(toGray(rgba));
  const dark = isDarkTheme(base);
  const longSide = Math.max(base.width, base.height);
  const variants = [];
  const scaled = new Map();
  for (const v of VARIANTS.filter((x) => variantNames.includes(x.name))) {
    const scale = Math.min(v.scale, MAX_OCR_SIDE / longSide);
    if (!scaled.has(scale)) {
      const dw = Math.max(1, Math.round(base.width * scale)), dh = Math.max(1, Math.round(base.height * scale));
      const r = scale === 1 ? base : resizeGray(base, dw, dh);
      scaled.set(scale, dark ? invert(r) : r);
    }
    let img = scaled.get(scale);
    if (v.normalise) img = normalise(img);
    if (v.threshold != null) img = threshold(img, v.threshold);
    variants.push({ name: v.name, image: img });
  }
  return { dark, box, variants };
}
