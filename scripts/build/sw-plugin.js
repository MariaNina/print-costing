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

/** @param {{ swSource: string }} opts absolute path of the SW source */
export function serviceWorkerPlugin({ swSource }) {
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
      writeFileSync(join(outDir, 'sw.js'), renderServiceWorker(readFileSync(swSource, 'utf8'), manifest));
      const kb = (n) => `${Math.round(n / 1024)} kB`;
      const size = (rel) => files.find((f) => f.path === rel)?.content.length ?? 0;
      const total = manifest.entries.reduce((s, e) => s + size(e.url), 0);
      this.info?.(`sw.js: version ${manifest.version}, ${manifest.entries.length} files (${kb(total)}) + 1 of ${Object.keys(manifest.cores).length} OCR cores`);
    },
  };
}
