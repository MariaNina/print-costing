// Offline use and site updates on the built site (DEF-001/002/003, L003; TC-132, TC-140, TC-141,
// REQ-042/043, SEC-13): service worker scope, precache, reload with no network (OCR + PDF still
// work), the "new version" prompt, and the start-up message for unsupported browsers.
import { test, expect } from '@playwright/test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const { createHandler } = createRequire(import.meta.url)('../../local/serve.cjs');

const root = fileURLToPath(new URL('../..', import.meta.url));
const sample01 = `${root}tests/fixtures/ocr/sample-01.png`;

/** Waits until the SW is active and controls the page; returns its scope. */
const swReady = (page) => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
  }
  return reg.scope;
});

const cacheState = (page) => page.evaluate(async () => {
  const names = (await caches.keys()).filter((n) => n.startsWith('print-costing-precache-'));
  const urls = names.length ? (await (await caches.open(names[0])).keys()).map((r) => new URL(r.url).pathname) : [];
  return { names, urls };
});

const logText = (page) => page.getByTestId('log-list');

test.describe('offline (DEF-001, L003, TC-132)', () => {
  test('after the first load the app reloads, reads a screenshot and exports a PDF with no network', async ({ page, context, baseURL }) => {
    test.setTimeout(120_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

    await page.goto('./');
    const scope = await swReady(page);
    expect(scope).toBe(new URL(baseURL).href); // .../print-costing/ (SEC-13 #1)
    await expect(logText(page)).toContainText('Ready to work offline');

    const { names, urls } = await cacheState(page);
    expect(names).toHaveLength(1);
    for (const p of ['/print-costing/index.html', '/print-costing/ocr/worker.min.js', '/print-costing/ocr/lang/eng.traineddata.gz', '/print-costing/manifest.webmanifest']) {
      expect(urls).toContain(p);
    }
    expect(urls.some((u) => /\/assets\/pdf-[\w-]+\.js$/.test(u)), 'lazy PDF chunk precached').toBe(true);
    expect(urls.some((u) => /\/assets\/preprocess\.worker-[\w-]+\.js$/.test(u))).toBe(true);
    expect(urls.filter((u) => u.includes('/ocr/core/')), 'exactly one WASM core').toHaveLength(1);
    expect(urls).not.toContain('/print-costing/sw.js');

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#main h1')).toHaveText('New quote');
    await expect(page.getByTestId('app-version')).toHaveText(/^v\d+/);

    // OCR offline: worker, core and model all come from the cache.
    await page.getByTestId('file-input').setInputFiles(sample01);
    await expect(page.getByTestId('slot-grams-0')).toHaveValue('200.04', { timeout: 60_000 });

    // Hash routes reload offline too, and the lazy PDF chunk loads from the cache.
    await page.goto('./#/new');
    await page.getByTestId('link-type-values').first().click();
    await page.getByTestId('slot-grams-0').fill('200.04');
    await page.getByTestId('total-grams').fill('200.04');
    await page.getByTestId('plate-time-0').fill('4h15m');
    await page.getByTestId('total-time').fill('4h15m');
    await page.getByTestId('btn-next').click();
    await page.getByTestId('material-select-0').selectOption({ label: 'PLA Basic — ₱699/kg' });
    await page.getByTestId('input-quantity').fill('1');
    await page.getByTestId('btn-next').click();
    await expect(page).toHaveURL(/#\/result$/);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-export-pdf').click()]);
    expect(dl.suggestedFilename()).toMatch(/\.pdf$/);

    await context.setOffline(false);
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

// The update tests "deploy" a newer build into their own copy of dist/, served by the run.bat Node
// server (local/serve.cjs) on a free port, so the real site and the other tests are not touched.
test.describe('site update (DEF-002, TC-141, SEC-13)', () => {
  let dir; let server; let site;
  test.beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pc-update-'));
    cpSync(`${root}dist`, join(dir, 'print-costing'), { recursive: true });
    server = http.createServer(createHandler(join(dir, 'print-costing'), { logLine: () => {} }));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    site = `http://localhost:${server.address().port}/print-costing/`;
  });
  test.afterEach(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  });

  /** Writes a sw.js with another precache version, like a new deploy; returns the new version. */
  const deployNewBuild = (version) => {
    const file = join(dir, 'print-costing', 'sw.js');
    const sw = readFileSync(file, 'utf8');
    const old = /"version":"([0-9a-f]+)"/.exec(sw)[1];
    writeFileSync(file, sw.replaceAll(old, version));
    return `print-costing-precache-${version}`;
  };

  test('a new build waits, shows "A new version is ready. Reload now?" and takes over only on Reload', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(site);
    expect(await swReady(page)).toBe(site);
    expect((await cacheState(page)).names).toHaveLength(1);
    // Data saved before the update must survive it (REQ-043).
    await page.evaluate(() => localStorage.setItem('pc-update-marker', 'kept'));

    const nextCache = deployNewBuild('feedbeef0001');
    await page.evaluate(() => { window.__notReloaded = true; });
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());

    const toastEl = page.getByTestId('update-toast');
    await expect(toastEl).toBeVisible({ timeout: 30_000 });
    await expect(toastEl).toContainText('A new version is ready. Reload now?');
    await expect(logText(page)).toContainText('A new version is ready');

    // No surprise reload, and the new worker waits while the prompt is open.
    expect(await page.evaluate(() => window.__notReloaded)).toBe(true);
    expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))).toBe(true);

    await Promise.all([page.waitForEvent('load'), toastEl.getByRole('button', { name: 'Reload' }).click()]);
    await expect(page.locator('#main h1')).toHaveText('New quote');
    expect(await page.evaluate(() => window.__notReloaded)).toBeUndefined();
    // Old cache removed on activate; the new one holds the files (copied, not downloaded again).
    await expect.poll(async () => (await cacheState(page)).names).toEqual([nextCache]);
    expect((await cacheState(page)).urls).toContain('/print-costing/ocr/lang/eng.traineddata.gz');
    expect(await page.evaluate(() => localStorage.getItem('pc-update-marker'))).toBe('kept');
  });

  test('Later keeps the current version running and does not reload', async ({ page }) => {
    await page.goto(site);
    await swReady(page);
    const before = (await cacheState(page)).names;
    deployNewBuild('feedbeef0002');
    await page.evaluate(() => { window.__notReloaded = true; });
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    const toastEl = page.getByTestId('update-toast');
    await expect(toastEl).toBeVisible({ timeout: 30_000 });
    await toastEl.getByRole('button', { name: 'Later' }).click();
    await expect(toastEl).toBeHidden();
    await expect(logText(page)).toContainText('Update postponed');
    expect(await page.evaluate(() => window.__notReloaded)).toBe(true);
    // The old version still serves the page: its cache is still there.
    expect((await cacheState(page)).names).toEqual(expect.arrayContaining(before));
  });
});

// A user on an old version (v0.1.0 → v0.1.1 report): build A is open, build B is deployed while
// the app is closed or in the background, the user loads the app once. The server sends what
// GitHub Pages sends (Cache-Control: max-age=600 on everything, sw.js included).
test.describe('site update reaches a user on an old version within one load', () => {
  let dir; let server; let site;
  test.beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pc-update-old-'));
    cpSync(`${root}dist`, join(dir, 'print-costing'), { recursive: true });
    const handler = createHandler(join(dir, 'print-costing'), { logLine: () => {} });
    server = http.createServer((req, res) => {
      const writeHead = res.writeHead.bind(res);
      res.writeHead = (code, headers = {}) => writeHead(code, { ...headers, 'Cache-Control': 'max-age=600' });
      handler(req, res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    site = `http://localhost:${server.address().port}/print-costing/`;
  });
  test.afterEach(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  });

  /** Build B: new precache version and an index.html that says "build B" (new revision). */
  const deployBuildB = () => {
    const base = join(dir, 'print-costing');
    const index = readFileSync(join(base, 'index.html'), 'utf8');
    writeFileSync(join(base, 'index.html'), index.replace('<head>', '<head><meta name="pc-build" content="B">'));
    const sw = readFileSync(join(base, 'sw.js'), 'utf8');
    const m = JSON.parse(/const MANIFEST = (\{.*?\});\n/s.exec(sw)[1]);
    m.version = 'b0b0b0b0b0b0';
    for (const e of m.entries) if (e.url === 'index.html') e.revision = 'build-b';
    writeFileSync(join(base, 'sw.js'), sw.replace(/const MANIFEST = \{.*?\};\n/s, `const MANIFEST = ${JSON.stringify(m)};\n`));
  };
  const buildMarker = (page) => page.evaluate(() => document.querySelector('meta[name="pc-build"]')?.content ?? 'A');

  test('build B deployed while build A is cached: one reload shows the prompt, Reload gives build B', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(site);
    await swReady(page);
    expect(await buildMarker(page)).toBe('A');
    deployBuildB();
    await page.reload(); // no reg.update() from the test: the browser's navigation check (sw.js never from the HTTP cache) finds it
    expect(await buildMarker(page)).toBe('A'); // still the cached build until the user says Reload
    const toastEl = page.getByTestId('update-toast');
    await expect(toastEl).toBeVisible({ timeout: 30_000 });
    await Promise.all([page.waitForEvent('load'), toastEl.getByRole('button', { name: 'Reload' }).click()]);
    await expect(page.locator('#main h1')).toHaveText('New quote');
    expect(await buildMarker(page)).toBe('B');
  });

  test('build B deployed while the page stays open: coming back to the tab shows the prompt', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(site);
    await swReady(page);
    deployBuildB();
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByTestId('update-toast')).toBeVisible({ timeout: 30_000 });
  });

  test('a worker already waiting when the page opens (user pressed Later before) is offered at once', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(site);
    await swReady(page);
    deployBuildB();
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    const toastEl = page.getByTestId('update-toast');
    await expect(toastEl).toBeVisible({ timeout: 30_000 });
    await toastEl.getByRole('button', { name: 'Later' }).click();
    await page.reload();
    await expect(page.getByTestId('update-toast')).toBeVisible({ timeout: 10_000 });
    expect(await buildMarker(page)).toBe('A');
  });
});

test.describe('start-up checks (DEF-003, DEF-008, TC-139, TC-140)', () => {
  test('CSP meta is the first element of <head>', async ({ page }) => {
    await page.goto('./');
    const first = await page.evaluate(() => document.head.firstElementChild.outerHTML);
    expect(first).toMatch(/^<meta http-equiv="Content-Security-Policy"/);
  });

  for (const feature of ['indexedDB', 'OffscreenCanvas']) {
    test(`without ${feature}: plain "open in Chrome or Edge" message, no app, WARN logged`, async ({ page }) => {
      const warns = [];
      page.on('console', (m) => { if (m.type() === 'warning') warns.push(m.text()); });
      await page.addInitScript((f) => { delete window[f]; Object.defineProperty(window, f, { value: undefined }); }, feature);
      await page.goto('./');
      const msg = page.getByTestId('boot-msg');
      await expect(msg).toBeVisible();
      await expect(msg).toContainText('Please open this in Chrome or Edge');
      await expect(page.locator('#app')).toBeHidden();
      expect(warns.join('\n')).toMatch(/\[WARN\] Please open this in Chrome or Edge/);
    });
  }

  test('a normal start removes the start-up message', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#main h1')).toHaveText('New quote');
    await expect(page.getByTestId('boot-msg')).toHaveCount(0);
  });

  test('opened from a folder (file://): the run.bat hint shows instead of a broken page', async ({ page }) => {
    const html = readFileSync(`${root}dist/index.html`, 'utf8');
    expect(html).toContain('run.bat');
    await page.goto(`file://${root}dist/index.html`);
    const msg = page.getByTestId('boot-msg');
    await expect(msg).toBeVisible();
    await expect(msg).toContainText('double-click run.bat');
    await expect(page.locator('#app')).toBeHidden();
  });
});
