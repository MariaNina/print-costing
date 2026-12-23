// Service worker (ARCHITECTURE §9, SEC-13, DEF-001/002). Source file: the build writes dist/sw.js
// from it with the precache manifest filled in (scripts/build/sw-plugin.js). Not bundled, no imports.
//
// - Install: precache the app shell, every built asset (incl. the lazy PDF chunk and the preprocess
//   worker), the tesseract worker, the English model and the one WASM core this browser will use.
//   Files whose revision did not change are copied from the previous cache, not downloaded again.
// - Fetch: same-origin GETs inside the scope only. Precached files cache-first; navigations to the
//   app get the cached index.html; an OCR core that was not precached is cached on first use.
//   Anything else goes to the network untouched (never another origin, SEC-01).
// - Update: a new worker waits until the page asks it to take over (user pressed Reload, SEC-13 #2).
// - Activate: caches of older versions are deleted.

/** @type {{ version: string, entries: { url: string, revision: string }[], cores: Record<string, { url: string, revision: string }> }} */
const MANIFEST = self.__PRECACHE_MANIFEST;

const PREFIX = 'print-costing-precache-';
const CACHE = PREFIX + MANIFEST.version;
const INDEX_KEY = '__precache-index.json'; // { url: revision } of what this cache holds
const SCOPE = new URL(self.registration.scope);
const abs = (rel) => new URL(rel, SCOPE).href;
const INDEX_URL = abs('index.html');

// WASM feature tests: the same bytes wasm-feature-detect uses, in the same order tesseract.js
// checks them (getCore.js), so the SW precaches exactly the core the OCR worker will load.
const SIMD = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11];
const RELAXED_SIMD = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11];
function wasmOk(bytes) {
  try { return WebAssembly.validate(new Uint8Array(bytes)); } catch { return false; }
}
function pickCore() {
  if (wasmOk(RELAXED_SIMD)) return MANIFEST.cores.relaxedsimd;
  if (wasmOk(SIMD)) return MANIFEST.cores.simd;
  return MANIFEST.cores.plain;
}

/** url (absolute, no query) → revision, for everything that is precached up front. */
const PRECACHE = new Map(MANIFEST.entries.map((e) => [abs(e.url), e.revision]));
const CORES = new Map(Object.values(MANIFEST.cores).filter(Boolean).map((e) => [abs(e.url), e.revision]));

let firstInstall = false;

async function readIndex(cache) {
  const res = await cache.match(abs(INDEX_KEY));
  return res ? res.json() : {};
}

/** A response from an older cache with the same revision, so unchanged files are not downloaded again. */
async function fromOldCaches(url, revision) {
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX) || name === CACHE) continue;
    const cache = await caches.open(name);
    if ((await readIndex(cache))[url] !== revision) continue;
    const hit = await cache.match(url);
    if (hit) return hit;
  }
  return null;
}

async function fetchForCache(url) {
  const res = await fetch(url, { cache: 'no-cache', credentials: 'same-origin' });
  if (!res.ok || res.type !== 'basic') throw new Error(`precache: ${url} → ${res.status} ${res.type}`);
  return res;
}

async function precache() {
  firstInstall = !(await caches.keys()).some((n) => n.startsWith(PREFIX));
  const cache = await caches.open(CACHE);
  const want = new Map(PRECACHE);
  const core = pickCore();
  if (core) want.set(abs(core.url), core.revision);
  const index = {};
  await Promise.all([...want].map(async ([url, revision]) => {
    const res = (await fromOldCaches(url, revision)) ?? (await fetchForCache(url));
    await cache.put(url, res);
    index[url] = revision;
  }));
  await cache.put(abs(INDEX_KEY), new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));
}

self.addEventListener('install', (event) => {
  // No skipWaiting() here: an update waits for the user's "Reload" (DEF-002). The very first
  // install has no older worker, so it activates straight away anyway.
  event.waitUntil(precache());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n)));
    // First install only: take control of the open page so the OCR files it loads from now on are
    // served (and, for a core, cached) here. Same build as the page, so nothing changes under it.
    if (firstInstall) await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const type = event.data?.type;
  if (type === 'SKIP_WAITING') self.skipWaiting();
  else if (type === 'GET_VERSION') event.source?.postMessage({ type: 'VERSION', version: MANIFEST.version });
});

async function cacheFirst(url, request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) return hit;
  return fetch(request);
}

async function coreOnFirstUse(url, request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') {
    await cache.put(url, res.clone());
    const index = await readIndex(cache);
    index[url] = CORES.get(url);
    await cache.put(abs(INDEX_KEY), new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const u = new URL(request.url);
  if (u.origin !== SCOPE.origin || !u.pathname.startsWith(SCOPE.pathname)) return;
  const url = u.origin + u.pathname;

  if (request.mode === 'navigate') {
    if (url === SCOPE.href || url === INDEX_URL) event.respondWith(cacheFirst(INDEX_URL, request));
    return;
  }
  if (u.search) return; // precached files are requested without a query
  if (PRECACHE.has(url)) event.respondWith(cacheFirst(url, request));
  else if (CORES.has(url)) event.respondWith(coreOnFirstUse(url, request));
});
