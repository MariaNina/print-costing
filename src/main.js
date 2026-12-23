// Boot: browser check, logger, theme, log panel, router, service worker (ARCHITECTURE §3).
import './ui/styles/main.css';
import { APP_VERSION } from './version.js';
import { registerServiceWorker } from './sw/register-sw.js';
import { checkBrowser } from './app/browser-support.js';
import { log } from './log/index.js';
import { startRouter } from './app/index.js';
import { renderRoute, mountLogPanel, toast, throttleToast, theme, promptUpdate, notifyUpdatedElsewhere } from './ui/index.js';
import { quoteViews, installQuoteHandlers } from './ui/screens/quote-flow.js';

const doc = document;

// --- Unsupported browser / opened from a folder: plain message instead of a broken app (DEF-003)
const problem = checkBrowser(window);
const bootMsg = doc.getElementById('boot-msg');
if (problem) {
  bootMsg.querySelector('[data-boot="title"]').textContent = problem.title;
  bootMsg.querySelector('[data-boot="text"]').textContent = problem.text;
  doc.documentElement.setAttribute('data-unsupported', problem.reason);
  log.warn('app', problem.title, { reason: problem.reason, missing: problem.missing });
  console.warn(`[WARN] ${problem.title}: ${problem.text}`);
} else {
  bootMsg?.remove();
  doc.getElementById('app').hidden = false;
  boot();
}

function boot() {
  // --- Uncaught errors: log every one + toast (at most one per 3 s) so nothing fails silently (ARCHITECTURE §7)
  const errorToast = throttleToast(() => toast('Something went wrong', { icon: 'error', text: 'See Activity for details.' }));
  window.addEventListener('error', (e) => {
    log.error('app', e.message || 'Unexpected error');
    errorToast();
  });
  window.addEventListener('unhandledrejection', (e) => {
    log.error('app', String(e.reason?.message ?? e.reason ?? 'Unexpected error'));
    errorToast();
  });

  // --- Theme: saved choice, else follow the system setting (live).
  // Read localStorage once, safely: the getter itself throws when site data is blocked.
  const store = theme.getLocalStorage(window);
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const toggle = doc.querySelector('[data-testid="theme-toggle"]');
  function paintToggle(current) {
    const dark = theme.isDark(current);
    toggle.querySelector('[data-icon="moon"]').classList.toggle('hidden', dark);
    toggle.querySelector('[data-icon="sun"]').classList.toggle('hidden', !dark);
    toggle.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  }
  function setTheme(t) {
    theme.applyTheme(doc, t);
    paintToggle(t);
  }
  setTheme(theme.resolveTheme(theme.readStoredTheme(store), darkQuery.matches));
  theme.onMediaChange(darkQuery, (e) => {
    if (!theme.readStoredTheme(store)) setTheme(theme.resolveTheme(null, e.matches));
  });
  toggle.addEventListener('click', () => {
    const t = theme.nextTheme(doc.documentElement.getAttribute('data-theme'));
    setTheme(t);
    const saved = theme.storeTheme(store, t);
    log.info('settings', `Theme set to ${theme.isDark(t) ? 'dark' : 'light'}${saved ? '' : ' (not saved: browser storage blocked)'}`);
  });

  // --- Version, log panel
  const versionEl = doc.querySelector('[data-testid="app-version"]');
  if (versionEl) versionEl.textContent = `v${APP_VERSION}`;
  mountLogPanel(doc.querySelector('[data-testid="log-panel"]'), log);
  log.info('app', `Sukat3D v${APP_VERSION} started`);

  // --- Router: move focus to the new view's heading on navigation (not on first load)
  let first = true;
  installQuoteHandlers(doc);
  startRouter((route) => {
    const title = renderRoute(doc, route, quoteViews);
    if (!first) doc.querySelector('#main h1')?.focus({ preventScroll: false });
    first = false;
    log.debug('nav', `Opened ${title}`);
  });

  registerServiceWorker({ log, promptUpdate, notifyUpdatedElsewhere });
}
