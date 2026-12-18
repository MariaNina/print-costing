// Service worker STUB (OPS-002 scaffold). Installs and takes no action on fetch,
// so the network behaves exactly as without it. The real offline cache
// (precache incl. /ocr/, update prompt) replaces this file later (ARCHITECTURE §9).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
