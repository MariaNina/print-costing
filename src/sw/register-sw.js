// Registers the service worker (production builds only, scoped to the base path) and runs the
// update flow (ARCHITECTURE §9, SEC-13, DEF-002): a new version waits until the user accepts the
// "A new version is ready" prompt; only then is it told to take over, and the page reloads once.
// If another tab accepted an update, this tab is told so and reloads when the user is ready.
//
// Kill switch (SEC-13 #4, docs/sw-kill-switch.md): before registering, the page reads
// sw-control.json from the network (no-store). If it says "disabled", no worker is registered, this
// app's worker is unregistered, its caches are deleted and the page reloads once from the network.

export const CACHE_PREFIX = 'print-costing-precache-';
/** An open, visible tab looks for a new version this often (ms). */
export const UPDATE_CHECK_MS = 60 * 60 * 1000;
/**
 * Least time between two update checks started by the tab coming back into view, a bfcache
 * restore or going online (ms). Each check is one small sw.js fetch, but when installs keep
 * failing (storage quota on a phone, a half-deployed asset) each check downloads the whole
 * precache again: without a gap every tab switch would cost megabytes of mobile data.
 * The hourly check (and the load check of a page no worker controls) is not held back.
 */
export const MIN_CHECK_GAP_MS = 10 * 60 * 1000;
/** A prompt closed by another popup (not answered) is shown again after this long (ms). */
export const REOFFER_MS = 15 * 1000;
/** At most this many automatic re-offers per waiting worker (the next update check still offers it). */
export const MAX_REOFFERS = 3;
const RELOADED_KEY = 'pc-sw-killed-reload';

/**
 * true only when sw-control.json says { "serviceWorker": "disabled" }. Offline, missing or broken
 * file → false, so a network problem never turns offline use off.
 * @param {string} base @param {typeof fetch} fetchImpl
 */
export async function swDisabledByControl(base, fetchImpl) {
  try {
    const res = await fetchImpl(`${base}sw-control.json`, { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok || res.redirected) return false;
    return (await res.json())?.serviceWorker === 'disabled';
  } catch {
    return false;
  }
}

/**
 * Unregisters this app's worker (only the one for our scope: the origin is shared with other
 * Pages sites) and deletes this app's caches.
 * @returns {Promise<number>} workers unregistered
 */
export async function removeServiceWorker({ sw, cacheStorage, scope }) {
  let removed = 0;
  for (const reg of (await sw.getRegistrations?.()) ?? []) {
    if (reg.scope !== scope) continue;
    if (await reg.unregister()) removed += 1;
  }
  if (cacheStorage) {
    const names = await cacheStorage.keys();
    await Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX)).map((n) => cacheStorage.delete(n)));
  }
  return removed;
}

/**
 * @param {{
 *   log: { debug: Function, info: Function, warn: Function },
 *   promptUpdate: () => Promise<boolean|null>,  // true = Reload, false = Later, null = closed otherwise
 *   nav?: Navigator, base?: string, enabled?: boolean,
 *   reload?: () => void, doc?: Document,
 *   notifyUpdatedElsewhere?: () => Promise<boolean|null>|void, // another tab took the update
 *   fetchImpl?: typeof fetch, cacheStorage?: CacheStorage, session?: Storage, origin?: string,
 * }} opts
 * @returns {Promise<ServiceWorkerRegistration|null>}
 */
export async function registerServiceWorker({
  log,
  promptUpdate,
  nav = globalThis.navigator,
  base = import.meta.env.BASE_URL,
  enabled = import.meta.env.PROD,
  reload = () => globalThis.location.reload(),
  doc = globalThis.document,
  notifyUpdatedElsewhere = null,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  cacheStorage = globalThis.caches,
  session = globalThis.sessionStorage,
  origin = globalThis.location?.origin,
  win = globalThis.window,
  setTimer = globalThis.setTimeout?.bind(globalThis),
  setRepeat = globalThis.setInterval?.bind(globalThis),
  checkEveryMs = UPDATE_CHECK_MS,
  reofferMs = REOFFER_MS,
  minCheckGapMs = MIN_CHECK_GAP_MS,
  now = () => Date.now(),
}) {
  if (!enabled) return null;
  const sw = nav?.serviceWorker;
  if (!sw) {
    log.warn('offline', 'This browser cannot work offline (no service worker support)');
    return null;
  }

  // Offline: the flag cannot be read anyway; skip the request (no console error, no delay).
  if (fetchImpl && nav.onLine !== false && (await swDisabledByControl(base, fetchImpl))) {
    const controlled = Boolean(sw.controller);
    try {
      await removeServiceWorker({ sw, cacheStorage, scope: new URL(base, origin).href });
    } catch (e) {
      log.warn('offline', 'Offline mode could not be removed', { error: String(e?.message ?? e) });
    }
    log.warn('offline', 'Offline mode is switched off for this site');
    // Reload once so the page comes from the network, not from the old worker's cache.
    let again = false;
    try { again = session?.getItem(RELOADED_KEY) === '1'; session?.setItem(RELOADED_KEY, '1'); } catch { /* storage blocked */ }
    if (controlled && !again) reload();
    return null;
  }
  try { session?.removeItem(RELOADED_KEY); } catch { /* storage blocked */ }

  let reg;
  try {
    // updateViaCache 'none': update checks never use the HTTP cache (GitHub Pages sends
    // max-age=600), for sw.js and anything it might import. Same as the default for sw.js itself.
    reg = await sw.register(`${base}sw.js`, { scope: base, updateViaCache: 'none' });
  } catch (e) {
    log.warn('offline', 'Offline mode could not be set up', { error: String(e?.message ?? e) });
    return null;
  }

  const hadController = Boolean(sw.controller);
  let accepted = false;
  let prompted = null; // the waiting worker we already asked about
  let declined = false; // the user pressed "Later" in this page
  let lastController = sw.controller;
  let toldElsewhere = false;
  const reoffers = new WeakMap(); // waiting worker → automatic re-offers so far

  sw.addEventListener('controllerchange', async () => {
    const previous = lastController;
    lastController = sw.controller;
    // Only reload for a takeover the user asked for (never a surprise reload).
    if (accepted) return reload();
    // First install (clients.claim) is not an update; otherwise another tab accepted one. This page
    // still runs the old build, so say so and let the user reload when ready.
    if (!previous || toldElsewhere) return undefined;
    toldElsewhere = true;
    log.info('update', 'Sukat3D was updated in another tab');
    let answer;
    try { answer = await notifyUpdatedElsewhere?.(); } catch { answer = null; }
    if (answer === true) reload();
    return undefined;
  });

  const offerUpdate = async (worker) => {
    if (!worker || prompted === worker) return;
    prompted = worker;
    log.info('update', 'A new version is ready');
    let answer;
    try { answer = await promptUpdate(); } catch { answer = null; }
    if (answer === true) {
      accepted = true;
      log.info('update', 'Reloading to the new version');
      worker.postMessage({ type: 'SKIP_WAITING' });
    } else if (answer === false) {
      declined = true;
      log.info('update', 'Update postponed: it is used the next time the app is opened');
    } else {
      // The toast was closed by something else (another popup took its place): ask again soon,
      // and on the next check, so the prompt is never lost for the rest of the visit.
      prompted = null;
      const n = reoffers.get(worker) ?? 0;
      if (n < MAX_REOFFERS) {
        reoffers.set(worker, n + 1);
        setTimer?.(() => { if (reg.waiting && sw.controller && !accepted && !declined) offerUpdate(reg.waiting); }, reofferMs);
      }
    }
  };

  let readyLogged = false;
  const logReady = () => {
    if (!readyLogged) log.info('offline', 'Ready to work offline');
    readyLogged = true;
  };
  const watched = new WeakSet();
  const watchInstalling = (worker) => {
    if (!worker || watched.has(worker)) return;
    watched.add(worker);
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && sw.controller) offerUpdate(reg.waiting ?? worker);
      if (worker.state === 'activated' && !hadController) logReady();
      if (worker.state === 'redundant' && !accepted) log.warn('offline', 'A new version could not be downloaded; will try again later');
    });
  };

  reg.addEventListener('updatefound', () => watchInstalling(reg.installing));
  if (reg.installing) watchInstalling(reg.installing);
  if (reg.waiting && sw.controller) offerUpdate(reg.waiting);
  if (reg.active && hadController) logReady();

  // Look for a new version ourselves instead of relying on the browser's own check after a
  // navigation, which does not run for a tab kept in memory or restored from the back/forward
  // cache: on a load the browser does not check (below), whenever the app comes back to the
  // foreground or online, and every hour while it stays open. A worker that finished installing is offered by the statechange
  // listener above; one that is already waiting is offered here.
  let checking = false;
  // A controlled load: the browser checks sw.js for this navigation, which counts as the last check.
  let lastCheck = sw.controller ? now() : -Infinity;
  const checkForUpdate = async (why, { throttled = false } = {}) => {
    if (checking || accepted) return;
    if (throttled && now() - lastCheck < minCheckGapMs) {
      // Checked a moment ago: no network, but a worker already waiting is still offered.
      if (reg.waiting && sw.controller && !declined) offerUpdate(reg.waiting);
      return;
    }
    checking = true;
    lastCheck = now();
    try {
      await reg.update();
      if (reg.waiting && sw.controller && !declined) {
        offerUpdate(reg.waiting);
      } else if (!reg.installing && !reg.waiting) log.debug('update', `No update available (${why})`);
    } catch {
      log.debug('update', 'Update check failed (offline?)');
    } finally {
      checking = false;
    }
  };
  // On load, only a page that no worker controls (hard reload, Ctrl+Shift+R) is checked here: a
  // controlled navigation already makes the browser check sw.js itself, and a second update job
  // started at the same moment races it in Chromium. A skipWaiting() worker (sw-kill.js) installed
  // by one job could then stay "installed" (waiting) for the rest of the visit, so the kill switch
  // did not act (sw-kill-switch.spec.js failed ~1 in 20 under load). It also saves a sw.js fetch.
  if (reg.active && !sw.controller) checkForUpdate('load');
  doc?.addEventListener?.('visibilitychange', () => {
    if (doc.visibilityState === 'visible') checkForUpdate('back in view', { throttled: true });
  });
  win?.addEventListener?.('pageshow', (e) => { if (e?.persisted) checkForUpdate('restored', { throttled: true }); });
  win?.addEventListener?.('online', () => checkForUpdate('online', { throttled: true }));
  if (checkEveryMs > 0) {
    setRepeat?.(() => { if (!doc || doc.visibilityState === 'visible') checkForUpdate('hourly'); }, checkEveryMs);
  }

  return reg;
}
