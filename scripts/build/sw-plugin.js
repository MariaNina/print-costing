// Vite plugin: after the build is written, list dist/, build the precache manifest and write
// dist/sw.js from src/sw/sw.js (DEF-001). No Workbox: the worker is ~150 lines we own and test.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { buildPrecacheManifest, renderServiceWorker } from './precache.js';

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile())
    .map((d) => join(d.parentPath ?? d.path, d.name));
}

/**
 * Kill switch (SEC-13 #4, docs/sw-kill-switch.md), chosen at build time:
 * - SW_CONTROL=disabled: dist/sw-control.json says "disabled" (the normal worker removes itself).
 * - SW_KILL=1: also replaces dist/sw.js with the no-op kill worker (src/sw/sw-kill.js).
 * @param {{ SW_KILL?: string, SW_CONTROL?: string }} env
 */
export function killSwitchMode(env) {
  if (env.SW_KILL === '1') return 'kill';
  if (env.SW_CONTROL === 'disabled') return 'disabled';
  return 'enabled';
}

/** @param {{ swSource: string, killSource?: string, env?: Record<string, string|undefined> }} opts absolute paths of the SW sources */
export function serviceWorkerPlugin({ swSource, killSource, env = process.env }) {
  let outDir = 'dist';
  return {
    name: 'print-costing-sw',
    apply: 'build',
    configResolved(config) { outDir = resolve(config.root, config.build.outDir); },
    closeBundle() {
      // Builds that are not the app (e.g. the e2e OCR harness) have no index.html: no SW for them.
      if (!existsSync(join(outDir, 'index.html'))) return;
      const files = listFiles(outDir).map((abs) => ({ path: relative(outDir, abs).split('\\').join('/'), content: readFileSync(abs) }));
      const manifest = buildPrecacheManifest(files);
      const mode = killSwitchMode(env);
      if (mode !== 'enabled') writeFileSync(join(outDir, 'sw-control.json'), '{ "serviceWorker": "disabled" }\n');
      if (mode === 'kill') {
        if (!killSource) throw new Error('sw-plugin: SW_KILL=1 needs killSource');
        writeFileSync(join(outDir, 'sw.js'), readFileSync(killSource, 'utf8'));
        this.warn?.('SW_KILL=1: dist/sw.js is the kill-switch worker (clears caches and unregisters)');
        return;
      }
      if (mode === 'disabled') this.warn?.('SW_CONTROL=disabled: dist/sw-control.json turns the service worker off');
      writeFileSync(join(outDir, 'sw.js'), renderServiceWorker(readFileSync(swSource, 'utf8'), manifest));
      const kb = (n) => `${Math.round(n / 1024)} kB`;
      const size = (rel) => files.find((f) => f.path === rel)?.content.length ?? 0;
      const total = manifest.entries.reduce((s, e) => s + size(e.url), 0);
      this.info?.(`sw.js: version ${manifest.version}, ${manifest.entries.length} files (${kb(total)}) + 1 of ${Object.keys(manifest.cores).length} OCR cores`);
    },
  };
}
