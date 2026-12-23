// Kill switch and update safety of the service worker (SEC-13 #4, SEC-002), run in a fake SW
// environment (tests/helpers/sw-harness.js): sw-control.json "disabled" → caches cleared,
// worker unregistered, pages reloaded once; the no-op kill worker; redirected responses.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderServiceWorker } from '../../../scripts/build/precache.js';
import { killSwitchMode, serviceWorkerPlugin } from '../../../scripts/build/sw-plugin.js';
import { loadServiceWorker, resp, FakeCacheStorage } from '../../helpers/sw-harness.js';

const SCOPE = 'https://example.test/print-costing/';
const CONTROL = `${SCOPE}sw-control.json`;
const manifest = { version: 'v2', entries: [{ url: 'index.html', revision: 'i1' }, { url: 'assets/a.js', revision: 'a1' }], cores: {} };
const swSource = renderServiceWorker(readFileSync(new URL('../../../src/sw/sw.js', import.meta.url), 'utf8'), manifest);
const killSource = readFileSync(new URL('../../../src/sw/sw-kill.js', import.meta.url), 'utf8');

const site = (control, extra = {}) => ({
  [`${SCOPE}index.html`]: () => resp('<html>app</html>'),
  [`${SCOPE}assets/a.js`]: () => resp('export {}'),
  ...(control === undefined ? {} : { [CONTROL]: () => resp(control, { json: true }) }),
  ...extra,
});

/** A browser that already has the app cached (plus another site's cache on the same origin). */
async function installed(routes, windows = [`${SCOPE}#/new`]) {
  const caches = new FakeCacheStorage();
  await caches.open('print-costing-precache-v1');
  await caches.open('other-pages-site-cache');
  const sw = loadServiceWorker(swSource, { scope: SCOPE, routes, caches, windows });
  await sw.fire('install');
  return sw;
}

describe('service worker kill switch (SEC-13 #4)', () => {
  it('"disabled" on activate: deletes this app\'s caches only, unregisters, reloads each open page once', async () => {
    const sw = await installed(site({ serviceWorker: 'disabled' }));
    expect(await sw.caches.keys()).toContain('print-costing-precache-v2');
    await sw.fire('activate');
    expect(await sw.caches.keys()).toEqual(['other-pages-site-cache']);
    expect(sw.self.registration.unregister).toHaveBeenCalledTimes(1);
    expect(sw.pages[0].navigate).toHaveBeenCalledTimes(1);
    expect(sw.pages[0].navigate).toHaveBeenCalledWith(`${SCOPE}#/new`);
    const call = sw.fetch.mock.calls.find(([u]) => u === CONTROL);
    expect(call[1]).toMatchObject({ cache: 'no-store' });
    // A later navigation does not run it again (no reload loop).
    await sw.fire('fetch', { request: sw.request(SCOPE, 'navigate') });
    expect(sw.self.registration.unregister).toHaveBeenCalledTimes(1);
    expect(sw.pages[0].navigate).toHaveBeenCalledTimes(1);
  });

  it('"disabled" seen on a later navigation (worker already active) does the same', async () => {
    let control = { serviceWorker: 'enabled' };
    const sw = await installed(site(undefined, { [CONTROL]: () => resp(control, { json: true }) }));
    await sw.fire('activate');
    expect(sw.self.registration.unregister).not.toHaveBeenCalled();
    control = { serviceWorker: 'disabled' };
    const { response } = await sw.fire('fetch', { request: sw.request(SCOPE, 'navigate') });
    expect(await response.text()).toBe('<html>app</html>'); // this load still works
    expect(sw.self.registration.unregister).toHaveBeenCalledTimes(1);
    expect((await sw.caches.keys()).filter((n) => n.startsWith('print-costing-'))).toEqual([]);
    expect(sw.pages[0].navigate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['enabled', () => resp({ serviceWorker: 'enabled' }, { json: true })],
    ['missing (404)', () => resp('nope', { status: 404 })],
    ['broken JSON', () => resp('{ not json')],
    ['offline', () => { throw new TypeError('Failed to fetch'); }],
    ['a redirect', () => resp({ serviceWorker: 'disabled' }, { json: true, redirected: true })],
  ])('sw-control.json %s: the worker stays and keeps its cache', async (_name, route) => {
    const sw = await installed(site(undefined, { [CONTROL]: route }));
    await sw.fire('activate');
    expect(sw.self.registration.unregister).not.toHaveBeenCalled();
    expect(await sw.caches.keys()).toContain('print-costing-precache-v2');
    expect(sw.pages[0].navigate).not.toHaveBeenCalled();
  });

  it('never answers sw-control.json from the cache', async () => {
    const sw = await installed(site({ serviceWorker: 'enabled' }));
    expect((await sw.fire('fetch', { request: sw.request(CONTROL) })).responded).toBe(false);
  });

  it('the build leaves sw-control.json out of the precache; SW_CONTROL / SW_KILL pick the mode', () => {
    expect(manifest.entries.some((e) => e.url === 'sw-control.json')).toBe(false);
    expect(killSwitchMode({})).toBe('enabled');
    expect(killSwitchMode({ SW_CONTROL: 'disabled' })).toBe('disabled');
    expect(killSwitchMode({ SW_KILL: '1' })).toBe('kill');
    expect(JSON.parse(readFileSync(new URL('../../../public/sw-control.json', import.meta.url), 'utf8'))).toEqual({ serviceWorker: 'enabled' });
  });
});

describe('kill-switch worker sw-kill.js (deployed as sw.js)', () => {
  it('takes over at once, deletes this app\'s caches, unregisters and reloads the pages; serves nothing', async () => {
    const caches = new FakeCacheStorage();
    await caches.open('print-costing-precache-v1');
    await caches.open('print-costing-precache-v2');
    await caches.open('other-pages-site-cache');
    const sw = loadServiceWorker(killSource, { scope: SCOPE, caches, windows: [`${SCOPE}`, `${SCOPE}#/history`] });
    await sw.fire('install');
    expect(sw.self.skipWaiting).toHaveBeenCalled();
    await sw.fire('activate');
    expect(await caches.keys()).toEqual(['other-pages-site-cache']);
    expect(sw.self.registration.unregister).toHaveBeenCalledTimes(1);
    for (const p of sw.pages) expect(p.navigate).toHaveBeenCalledWith(p.url);
    expect((await sw.fire('fetch', { request: sw.request(`${SCOPE}index.html`, 'navigate') })).responded).toBe(false);
    expect(sw.fetch).not.toHaveBeenCalled();
  });
});

describe('redirected responses (SEC-002)', () => {
  it('precache refuses a redirected response (install fails, nothing half-cached is used)', async () => {
    const sw = loadServiceWorker(swSource, { scope: SCOPE, routes: site(undefined, { [`${SCOPE}assets/a.js`]: () => resp('login page', { redirected: true }) }) });
    await expect(sw.fire('install')).rejects.toThrow(/precache/);
  });

  it('a navigation that falls back to the network is served without the redirect flag', async () => {
    const sw = await installed(site({ serviceWorker: 'enabled' }, { [SCOPE]: () => resp('<html>moved</html>', { redirected: true }) }));
    await sw.caches.delete('print-costing-precache-v2');
    const { response } = await sw.fire('fetch', { request: sw.request(SCOPE, 'navigate') });
    expect(response.redirected).toBe(false);
    expect(await response.text()).toBe('<html>moved</html>');
  });
});

describe('build modes (SW_CONTROL=disabled, SW_KILL=1)', () => {
  const src = (f) => fileURLToPath(new URL(`../../../src/sw/${f}`, import.meta.url));

  const build = (env) => {
    const dir = mkdtempSync(join(tmpdir(), 'pc-swplugin-'));
    writeFileSync(join(dir, 'index.html'), '<html>');
    writeFileSync(join(dir, 'sw-control.json'), '{ "serviceWorker": "enabled" }\n');
    const p = serviceWorkerPlugin({ swSource: src('sw.js'), killSource: src('sw-kill.js'), env });
    p.configResolved({ root: dir, build: { outDir: '.' } });
    p.closeBundle.call({ info() {}, warn() {} });
    const read = (f) => readFileSync(join(dir, f), 'utf8');
    const out = { sw: read('sw.js'), control: JSON.parse(read('sw-control.json')) };
    rmSync(dir, { recursive: true, force: true });
    return out;
  };

  it('normal build: caching worker, control "enabled"', () => {
    const out = build({});
    expect(out.sw).toContain('print-costing-precache-');
    expect(out.sw).toContain('"version":');
    expect(out.control).toEqual({ serviceWorker: 'enabled' });
  });

  it('SW_CONTROL=disabled: caching worker, control "disabled"', () => {
    const out = build({ SW_CONTROL: 'disabled' });
    expect(out.sw).toContain('"version":');
    expect(out.control).toEqual({ serviceWorker: 'disabled' });
  });

  it('SW_KILL=1: sw.js is the kill worker, control "disabled"', () => {
    const out = build({ SW_KILL: '1' });
    expect(out.sw).toBe(killSource);
    expect(out.control).toEqual({ serviceWorker: 'disabled' });
  });
});
