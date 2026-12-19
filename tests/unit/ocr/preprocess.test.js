import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { buildVariants, trimBorder, toGray, isDarkTheme, resizeGray, normalise, threshold, MAX_OCR_SIDE, VARIANTS } from '../../../src/ocr/preprocess.js';
import { readPng } from '../../helpers/png.js';
import { invertRgba } from '../../helpers/ocr-node.js';

const sample = (n) => readPng(fileURLToPath(new URL(`../../fixtures/ocr/sample-${n}.png`, import.meta.url)));
const gray = (w, h, fill) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h).fill(fill) });

describe('preprocess (OCR_SPEC §3)', () => {
  it('builds the 3 variants at 2× / 3× of the trimmed panel, inverted for dark theme', () => {
    const { dark, box, variants } = buildVariants(sample('01'));
    expect(dark).toBe(true);
    expect(variants.map((v) => v.name)).toEqual(VARIANTS.map((v) => v.name));
    expect(variants[0].image.width).toBe(box.width * 2);
    expect(variants[1].image.width).toBe(box.width * 3);
    expect(new Set(variants[2].image.data)).toEqual(new Set([0, 255]));
  });
  it('trims the light margin of sample-03 so the dark panel decides the theme', () => {
    const { box } = trimBorder(toGray(sample('03')));
    expect(box.x).toBeGreaterThan(10);
    expect(box.width).toBeLessThan(410);
    expect(buildVariants(sample('03')).dark).toBe(true);
  });
  it('light theme is not inverted', () => {
    expect(buildVariants(invertRgba(sample('01'))).dark).toBe(false);
    expect(isDarkTheme(gray(4, 4, 200))).toBe(false);
  });
  it('caps the OCR input at 4000 px on the long side (SEC-03 (4))', () => {
    const big = { width: 3000, height: 100, data: new Uint8ClampedArray(3000 * 100 * 4).fill(40) };
    for (let i = 3; i < big.data.length; i += 4) big.data[i] = 255;
    for (let x = 1000; x < 1010; x++) for (let y = 40; y < 60; y++) big.data[(y * 3000 + x) * 4] = 250; // something to keep
    const { variants } = buildVariants(big);
    for (const v of variants) expect(Math.max(v.image.width, v.image.height)).toBeLessThanOrEqual(MAX_OCR_SIDE);
  });
  it('resize keeps a flat image flat; normalise and threshold behave', () => {
    const r = resizeGray(gray(10, 10, 77), 30, 30);
    expect(r.width).toBe(30);
    expect(new Set(r.data)).toEqual(new Set([77]));
    const g = { width: 4, height: 1, data: new Uint8ClampedArray([50, 100, 150, 200]) };
    expect([...normalise(g).data]).toEqual([0, 85, 170, 255]);
    expect([...threshold(g, 150).data]).toEqual([0, 0, 255, 255]);
  });
  it('a uniform image is left untrimmed', () => {
    expect(trimBorder(gray(20, 20, 9)).box).toEqual({ x: 0, y: 0, width: 20, height: 20 });
  });
});
