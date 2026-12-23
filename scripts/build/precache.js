// Build-time precache manifest for the service worker (ARCHITECTURE §9, DEF-001).
// Pure functions: the Vite plugin (sw-plugin.js) lists dist/ and passes the files in here.
import { createHash } from 'node:crypto';

/** Files in dist/ that are never precached. */
const EXCLUDE = [
  /^sw\.js$/, // the service worker itself (the browser fetches it on its own)
  /^sw-control\.json$/, // the kill switch: always read from the network (SEC-13 #4)
  /(^|\/)LICENSE[^/]*$/i, // licence texts: shipped, but not needed to run
  /\.map$/,
  /(^|\/)\.[^/]*$/, // dot files
];

/** WASM cores: only the build the browser will use is precached (the SW picks it at install). */
const CORE = /^ocr\/core\/tesseract-core-(relaxedsimd-lstm|simd-lstm|lstm)\.wasm\.js$/;
const CORE_VARIANT = { 'relaxedsimd-lstm': 'relaxedsimd', 'simd-lstm': 'simd', lstm: 'plain' };

const sha = (data, n) => createHash('sha256').update(data).digest('hex').slice(0, n);

/** @param {string} rel path relative to dist/, with forward slashes */
export function isPrecached(rel) {
  return !EXCLUDE.some((re) => re.test(rel));
}

/**
 * @param {{ path: string, content: Buffer|string }[]} files every file in dist/ (relative paths)
 * @returns {{ version: string, entries: { url: string, revision: string }[],
 *             cores: Record<'relaxedsimd'|'simd'|'plain', { url: string, revision: string }> }}
 *   `url` is relative to the SW scope (the base path). `version` changes whenever any
 *   precached file changes, so each build gets its own cache name.
 */
export function buildPrecacheManifest(files) {
  const entries = [];
  const cores = {};
  for (const f of files) {
    const rel = f.path.replace(/\\/g, '/').replace(/^\.?\//, '');
    if (!isPrecached(rel)) continue;
    const item = { url: rel, revision: sha(f.content, 16) };
    const core = CORE.exec(rel);
    if (core) cores[CORE_VARIANT[core[1]]] = item;
    else entries.push(item);
  }
  if (!entries.some((e) => e.url === 'index.html')) throw new Error('precache: dist/index.html missing');
  entries.sort((a, b) => a.url.localeCompare(b.url));
  const all = [...entries, ...Object.values(cores)].map((e) => `${e.url} ${e.revision}`).sort();
  return { version: sha(all.join('\n'), 12), entries, cores };
}

export const MANIFEST_PLACEHOLDER = 'self.__PRECACHE_MANIFEST';

/**
 * Inserts the manifest into the service-worker source (src/sw/sw.js).
 * @param {string} template
 * @param {ReturnType<typeof buildPrecacheManifest>} manifest
 */
export function renderServiceWorker(template, manifest) {
  const parts = template.split(MANIFEST_PLACEHOLDER);
  if (parts.length !== 2) throw new Error(`precache: ${MANIFEST_PLACEHOLDER} must appear exactly once in the SW source`);
  return parts.join(JSON.stringify(manifest));
}
