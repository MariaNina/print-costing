// OCR in the real browser on the built site (REQ-045 < 5 s, AC-001, REQ-042 same-origin only).
// The OCR module is bundled by Vite from tests/e2e/harness (base /print-costing/__harness/) and
// injected into the production page, so it runs under the production CSP.
import { test, expect } from '@playwright/test';
import { build } from 'vite';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXPECTED } from '../fixtures/ocr/expected.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
let outDir;

test.beforeAll(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'ocr-harness-'));
  await build({
    root, configFile: join(root, 'vite.config.js'), logLevel: 'warn', publicDir: false,
    base: '/print-costing/__harness/',
    build: {
      outDir, emptyOutDir: true, copyPublicDir: false,
      rollupOptions: { input: join(root, 'tests/e2e/harness/ocr-harness.js'), output: { entryFileNames: 'ocr-harness.js' } },
    },
  });
});
test.afterAll(() => { if (outDir) rmSync(outDir, { recursive: true, force: true }); });

const same = (got, exp) => (typeof exp === 'number' ? got != null && Math.abs(got - exp) < 0.005 : got === exp);

test('OCR reads sample-01 in Chromium under 5 s per image, same-origin only', async ({ page, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const origin = new URL(baseURL).origin;
  const errors = [], foreign = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.context().on('request', (req) => {
    const url = req.url();
    if (!/^(data|blob):/.test(url) && new URL(url).origin !== origin) foreign.push(url);
  });
  await page.route('**/print-costing/__harness/**', (route) => {
    const file = join(outDir, new URL(route.request().url()).pathname.replace('/print-costing/__harness/', ''));
    if (!existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: extname(file) === '.js' ? 'text/javascript' : 'application/octet-stream', body: readFileSync(file) });
  });

  await page.goto('./');
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  await page.addScriptTag({ url: '__harness/ocr-harness.js', type: 'module' });
  await expect(page.locator('html')).toHaveAttribute('data-ocr-harness', 'ready');

  const warm = await page.evaluate(() => window.__ocrHarness.warmUp());
  expect(warm.ok).toBe(true);

  const bytes = [...readFileSync(join(root, 'tests/fixtures/ocr/sample-01.png'))];
  const runs = [];
  for (let i = 0; i < 3; i++) runs.push(await page.evaluate(([b]) => window.__ocrHarness.read(b, 'sample-01.png', 'image/png'), [bytes]));

  const r = runs[0].extraction;
  for (const [k, exp] of Object.entries(EXPECTED['sample-01.png'])) {
    expect(same(r.fields[k]?.value ?? null, exp), `${k}: got ${r.fields[k]?.value}`).toBe(true);
    expect(r.fields[k].confidence, k).toBe('high');
  }
  expect(r.status).toBe('ok');

  const report = `engine+model warm-up ${warm.ms} ms; per image ${runs.map((x) => x.ms).join(' / ')} ms `
    + `(variants ${runs.map((x) => x.extraction.timings.variants.length).join('/')}, preprocess ${r.timings.preprocessMs} ms); `
    + `max rAF gap ${runs.map((x) => x.maxFrameGapMs).join(' / ')} ms`;
  console.log(`[ocr e2e] ${testInfo.project.name}: ${report}`);
  testInfo.annotations.push({ type: 'timing', description: report });
  for (const x of runs) expect(x.ms).toBeLessThan(5000);
  for (const x of runs) expect(x.maxFrameGapMs).toBeLessThanOrEqual(200);

  // A fake PNG is refused without OCR (TC-067 in the browser).
  const fake = await page.evaluate(() => window.__ocrHarness.read([1, 2, 3, 4], 'fake.png', 'image/png'));
  expect(fake.extraction.status).toBe('rejected');

  expect(errors, errors.join('\n')).toEqual([]);
  expect(foreign, foreign.join('\n')).toEqual([]);
});
