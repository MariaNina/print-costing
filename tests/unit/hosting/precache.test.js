import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildPrecacheManifest, isPrecached, renderServiceWorker, MANIFEST_PLACEHOLDER } from '../../../scripts/build/precache.js';

const dist = (extra = []) => [
  { path: 'index.html', content: '<html>' },
  { path: 'sw.js', content: 'old sw' },
  { path: 'manifest.webmanifest', content: '{}' },
  { path: 'icons/icon.svg', content: '<svg/>' },
  { path: 'assets/index-abc.js', content: 'main' },
  { path: 'assets/index-abc.css', content: 'css' },
  { path: 'assets/pdf-def.js', content: 'pdf chunk' },
  { path: 'assets/preprocess.worker-x.js', content: 'prep' },
  { path: 'assets/index-abc.js.map', content: 'map' },
  { path: 'ocr/worker.min.js', content: 'tess worker' },
  { path: 'ocr/LICENSE-tesseract.js.md', content: 'lic' },
  { path: 'ocr/core/LICENSE-tesseract.js-core', content: 'lic' },
  { path: 'ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js', content: 'r' },
  { path: 'ocr/core/tesseract-core-simd-lstm.wasm.js', content: 's' },
  { path: 'ocr/core/tesseract-core-lstm.wasm.js', content: 'p' },
  { path: 'ocr/lang/eng.traineddata.gz', content: 'model' },
  ...extra,
];

describe('precache manifest (DEF-001)', () => {
  it('lists the app shell, all assets incl. the lazy PDF chunk, the OCR worker and the model', () => {
    const m = buildPrecacheManifest(dist());
    expect(m.entries.map((e) => e.url)).toEqual([
      'assets/index-abc.css', 'assets/index-abc.js', 'assets/pdf-def.js', 'assets/preprocess.worker-x.js',
      'icons/icon.svg', 'index.html', 'manifest.webmanifest', 'ocr/lang/eng.traineddata.gz', 'ocr/worker.min.js',
    ]);
  });

  it('leaves out sw.js, licences and source maps', () => {
    for (const p of ['sw.js', 'ocr/LICENSE-tesseract.js.md', 'ocr/core/LICENSE-tesseract.js-core', 'assets/a.js.map', '.DS_Store']) {
      expect(isPrecached(p), p).toBe(false);
    }
  });

  it('keeps the 3 WASM cores apart so the SW precaches only the one the browser uses', () => {
    const { cores, entries } = buildPrecacheManifest(dist());
    expect(Object.keys(cores).sort()).toEqual(['plain', 'relaxedsimd', 'simd']);
    expect(cores.relaxedsimd.url).toBe('ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js');
    expect(entries.some((e) => e.url.includes('/core/'))).toBe(false);
  });

  it('gives every file a content revision and the build a version that changes with any file', () => {
    const a = buildPrecacheManifest(dist());
    const b = buildPrecacheManifest(dist());
    expect(a).toEqual(b);
    for (const e of a.entries) expect(e.revision).toMatch(/^[0-9a-f]{16}$/);
    expect(a.version).toMatch(/^[0-9a-f]{12}$/);
    const changedModel = dist().map((f) => (f.path === 'ocr/lang/eng.traineddata.gz' ? { ...f, content: 'model v2' } : f));
    const c = buildPrecacheManifest(changedModel);
    expect(c.version).not.toBe(a.version);
    const rev = (m, u) => m.entries.find((e) => e.url === u).revision;
    expect(rev(c, 'index.html')).toBe(rev(a, 'index.html'));
    expect(rev(c, 'ocr/lang/eng.traineddata.gz')).not.toBe(rev(a, 'ocr/lang/eng.traineddata.gz'));
    const changedCore = dist().map((f) => (f.path.endsWith('simd-lstm.wasm.js') ? { ...f, content: 'new' } : f));
    expect(buildPrecacheManifest(changedCore).version).not.toBe(a.version);
  });

  it('normalises Windows paths and refuses a dist without index.html', () => {
    const m = buildPrecacheManifest([{ path: 'index.html', content: 'x' }, { path: 'assets\\a.js', content: 'y' }]);
    expect(m.entries.map((e) => e.url)).toContain('assets/a.js');
    expect(() => buildPrecacheManifest([{ path: 'assets/a.js', content: 'y' }])).toThrow(/index\.html/);
  });

  it('renders the SW source with the manifest in place of the placeholder', () => {
    const src = readFileSync(new URL('../../../src/sw/sw.js', import.meta.url), 'utf8');
    expect(src.split(MANIFEST_PLACEHOLDER)).toHaveLength(2);
    const m = buildPrecacheManifest(dist());
    const out = renderServiceWorker(src, m);
    expect(out).not.toContain(MANIFEST_PLACEHOLDER);
    expect(out).toContain(`"version":"${m.version}"`);
    expect(() => renderServiceWorker('no placeholder', m)).toThrow();
  });

  it('SW source: no skipWaiting on install (update waits for the user), old caches deleted on activate', () => {
    const src = readFileSync(new URL('../../../src/sw/sw.js', import.meta.url), 'utf8');
    const install = src.slice(src.indexOf("addEventListener('install'"), src.indexOf("addEventListener('activate'"));
    expect(install).not.toMatch(/self\.skipWaiting\(\)/);
    expect(src).toMatch(/type === 'SKIP_WAITING'\) self\.skipWaiting\(\)/);
    expect(src).toMatch(/caches\.delete/);
    expect(src).toMatch(/u\.origin !== SCOPE\.origin/); // never handles other origins (SEC-01)
  });
});
