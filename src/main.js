// Boot (scaffold). Later: logger, storage open, router start (ARCHITECTURE §3).
import './ui/styles/main.css';
import { APP_VERSION } from './version.js';
import { registerServiceWorker } from './sw/register-sw.js';
import './ui/components/toasts.js';

const versionEl = document.querySelector('[data-testid="app-version"]');
if (versionEl) versionEl.textContent = `v${APP_VERSION}`;

const app = document.getElementById('app');
if (app) {
  const p = app.querySelector('p');
  if (p) p.textContent = 'Scaffold ready. Screens arrive in FE-001.';
}

registerServiceWorker();
