// Kill-switch service worker (SEC-13 #4, docs/sw-kill-switch.md). NOT used by normal builds.
// `SW_KILL=1 npm run build` writes this file as dist/sw.js instead of the caching worker. Browsers
// check sw.js for changes on every visit (and at least once a day), bypassing the HTTP cache, so
// every installed copy of the app picks this up with no action from the user:
// install → take over at once → delete this app's caches → unregister → reload open pages once
// (they then load from the network, and the page does not register a worker again while
// sw-control.json says "disabled"). It has no fetch handler, so it never serves anything.
const PREFIX = 'print-costing-precache-';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith(PREFIX)).map((n) => caches.delete(n)));
    await self.registration.unregister();
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    await Promise.all(pages.map((c) => c.navigate(c.url).catch(() => {})));
  })());
});
