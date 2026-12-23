// Service worker kill switch and update safety (SEC-13 #4, SEC-002) on a copy of the built site
// served by local/serve.cjs, so each test can "deploy" a change without touching dist/ or the
// other tests: sw-control.json "disabled", the sw-kill.js replacement worker, and an update
// accepted in another tab.
import { test, expect } from '@playwright/test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const { createHandler } = createRequire(import.meta.url)('../../local/serve.cjs');
const root = fileURLToPath(new URL('../..', import.meta.url));

const swReady = (page) => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
  }
  return reg.scope;
});

/** What the browser holds for this app: registrations, our caches, whether a worker controls the page. */
const swState = (page) => page.evaluate(async () => ({
  registrations: (await navigator.serviceWorker.getRegistrations()).length,
  caches: (await caches.keys()).filter((n) => n.startsWith('print-costing-precache-')),
  controlled: Boolean(navigator.serviceWorker.controller),
}));

let dir; let server; let site;
test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pc-kill-'));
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

const deployed = (rel, content) => writeFileSync(join(dir, 'print-costing', rel), content);

/** Opens the app, waits until it works offline, and counts page loads from then on. */
async function openCached(page) {
  await page.goto(site);
  expect(await swReady(page)).toBe(site);
  const s = await swState(page);
  expect(s.registrations).toBe(1);
  expect(s.caches).toHaveLength(1);
  const loads = { n: 0 };
  page.on('load', () => { loads.n += 1; });
  return loads;
}

test.describe('kill switch (SEC-13 #4)', () => {
  test('the built site ships sw-control.json "enabled", not precached', async ({ page }) => {
    expect(JSON.parse(readFileSync(`${root}dist/sw-control.json`, 'utf8'))).toEqual({ serviceWorker: 'enabled' });
    await openCached(page);
    const urls = await page.evaluate(async () => {
      const name = (await caches.keys()).find((n) => n.startsWith('print-costing-precache-'));
      return (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
    });
    expect(urls).not.toContain('/print-costing/sw-control.json');
  });

  test('sw-control.json "disabled": the next visit unregisters the worker, clears the caches and reloads; no loop', async ({ page }) => {
    test.setTimeout(60_000);
    const loads = await openCached(page);
    deployed('sw-control.json', '{ "serviceWorker": "disabled" }\n');

    await page.reload(); // the user just opens the app again: nothing else to do
    await expect.poll(() => swState(page).catch(() => null), { timeout: 20_000 })
      .toEqual({ registrations: 0, caches: [], controlled: false });
    await expect(page.locator('#main h1')).toHaveText('New quote'); // app still works online
    const settled = loads.n;
    expect(settled).toBeLessThanOrEqual(2); // the user's visit + one reload by the switch
    await page.waitForTimeout(2_000);
    expect(loads.n, 'no reload loop').toBe(settled);
    await expect(page.getByTestId('log-list')).toContainText('Offline mode is switched off for this site');

    // While "disabled", opening the app again does not install a worker.
    await page.reload();
    await expect(page.locator('#main h1')).toHaveText('New quote');
    await page.waitForTimeout(1_000);
    expect(await swState(page)).toEqual({ registrations: 0, caches: [], controlled: false });

    // Switching it back on ("enabled") brings offline use back on the next visit.
    deployed('sw-control.json', '{ "serviceWorker": "enabled" }\n');
    await page.reload();
    await swReady(page);
    await expect.poll(async () => (await swState(page)).caches.length).toBe(1);
  });

  test('sw-kill.js deployed as sw.js clears a cached build on its own (even with the flag still "enabled")', async ({ page }) => {
    test.setTimeout(60_000);
    const loads = await openCached(page);
    deployed('sw.js', readFileSync(`${root}src/sw/sw-kill.js`, 'utf8'));

    await page.reload(); // the browser checks sw.js on navigation and installs the kill worker
    await expect.poll(async () => {
      const s = await swState(page).catch(() => null);
      return s && s.caches.length === 0 && !s.controlled;
    }, { timeout: 20_000 }).toBe(true);
    await expect(page.locator('#main h1')).toHaveText('New quote');
    await page.waitForTimeout(2_000);
    const n = loads.n;
    expect(n).toBeLessThanOrEqual(2); // the user's visit + one reload by the kill worker
    await page.waitForTimeout(1_000);
    expect(loads.n, 'no reload loop').toBe(n);
    // Every registration the page makes from now on removes itself again.
    await expect.poll(async () => (await swState(page)).registrations, { timeout: 10_000 }).toBe(0);
  });
});

test.describe('update accepted in another tab (SEC-002)', () => {
  test('the other tab is told "Sukat3D was updated in another tab — reload when ready" and does not reload by itself', async ({ context }) => {
    test.setTimeout(90_000);
    const a = await context.newPage();
    await a.goto(site);
    await swReady(a);
    const b = await context.newPage();
    await b.goto(site);
    await swReady(b);
    await b.evaluate(() => { window.__notReloaded = true; });

    const file = join(dir, 'print-costing', 'sw.js');
    const sw = readFileSync(file, 'utf8');
    const old = /"version":"([0-9a-f]+)"/.exec(sw)[1];
    writeFileSync(file, sw.replaceAll(old, 'feedbeef0042'));

    await a.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    const prompt = a.getByTestId('update-toast');
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await Promise.all([a.waitForEvent('load'), prompt.getByRole('button', { name: 'Reload' }).click()]);

    const told = b.getByTestId('updated-elsewhere-toast');
    await expect(told).toBeVisible({ timeout: 15_000 });
    await expect(told).toContainText('Sukat3D was updated in another tab — reload when ready');
    expect(await b.evaluate(() => window.__notReloaded)).toBe(true);
    await Promise.all([b.waitForEvent('load'), told.getByRole('button', { name: 'Reload' }).click()]);
    await expect(b.locator('#main h1')).toHaveText('New quote');
    expect(await b.evaluate(() => window.__notReloaded)).toBeUndefined();
  });
});
