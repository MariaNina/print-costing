import { describe, it, expect } from 'vitest';
import { checkBrowser, missingFeatures } from '../../../src/app/browser-support.js';

const full = () => ({
  location: { protocol: 'https:' },
  indexedDB: {}, Worker: function W() {}, OffscreenCanvas: function O() {}, createImageBitmap: () => {},
  WebAssembly: { instantiate: () => {} }, structuredClone: () => {}, crypto: { randomUUID: () => 'id' },
});

describe('browser check (DEF-003, TC-140)', () => {
  it('a current browser passes', () => {
    expect(missingFeatures(full())).toEqual([]);
    expect(checkBrowser(full())).toBeNull();
  });

  it.each([
    ['indexedDB', 'IndexedDB'], ['OffscreenCanvas', 'OffscreenCanvas'], ['Worker', 'Web Workers'],
    ['WebAssembly', 'WebAssembly'], ['createImageBitmap', 'createImageBitmap'],
  ])('without %s: "Please open this in Chrome or Edge" naming the feature', (key, name) => {
    const w = full(); delete w[key];
    const r = checkBrowser(w);
    expect(r.reason).toBe('unsupported');
    expect(r.title).toBe('Please open this in Chrome or Edge');
    expect(r.missing).toEqual([name]);
    expect(r.text).toContain(name);
  });

  it('crypto.randomUUID missing (not a secure page) is reported', () => {
    const w = full(); w.crypto = {};
    expect(missingFeatures(w)).toEqual(['crypto.randomUUID']);
  });

  it('a getter that throws counts as missing', () => {
    const w = full();
    Object.defineProperty(w, 'indexedDB', { get() { throw new Error('SecurityError'); } });
    expect(missingFeatures(w)).toEqual(['IndexedDB']);
  });

  it('file:// gets the run.bat hint', () => {
    const r = checkBrowser({ ...full(), location: { protocol: 'file:' } });
    expect(r.reason).toBe('file');
    expect(r.text).toMatch(/run\.bat/);
  });
});
