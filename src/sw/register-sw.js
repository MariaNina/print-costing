// Registers the service worker (production builds only, scoped to the base path) and runs the
// update flow (ARCHITECTURE §9, SEC-13, DEF-002): a new version waits until the user accepts the
// "A new version is ready" prompt; only then is it told to take over, and the page reloads once.

/**
 * @param {{
 *   log: { debug: Function, info: Function, warn: Function },
 *   promptUpdate: () => Promise<boolean|null>,  // true = Reload, false = Later, null = closed otherwise
 *   nav?: Navigator, base?: string, enabled?: boolean,
 *   reload?: () => void, doc?: Document,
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
}) {
  if (!enabled) return null;
  const sw = nav?.serviceWorker;
  if (!sw) {
    log.warn('offline', 'This browser cannot work offline (no service worker support)');
    return null;
  }

  let reg;
  try {
    reg = await sw.register(`${base}sw.js`, { scope: base });
  } catch (e) {
    log.warn('offline', 'Offline mode could not be set up', { error: String(e?.message ?? e) });
    return null;
  }

  const hadController = Boolean(sw.controller);
  let accepted = false;
  let prompted = null; // the waiting worker we already asked about
  let declined = false; // the user pressed "Later" in this page

  sw.addEventListener('controllerchange', () => {
    // Only reload for a takeover the user asked for (never a surprise reload).
    if (accepted) reload();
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
      prompted = null; // the toast was closed by something else: ask again on the next check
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

  // Look for a new version whenever the app comes back to the foreground.
  doc?.addEventListener?.('visibilitychange', async () => {
    if (doc.visibilityState !== 'visible') return;
    try {
      await reg.update();
      if (reg.waiting && sw.controller && !accepted && !declined) {
        offerUpdate(reg.waiting);
      } else if (!reg.installing && !reg.waiting) log.debug('update', 'No update available');
    } catch {
      log.debug('update', 'Update check failed (offline?)');
    }
  });

  return reg;
}
