import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { injectCspMeta } from './scripts/build/csp.js';
import { serviceWorkerPlugin } from './scripts/build/sw-plugin.js';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// ARCHITECTURE §8: CSP as a <meta> tag, first element of <head> (DEF-008), added only to the
// production build (the dev server needs inline scripts and a websocket).
function cspMeta() {
  return {
    name: 'print-costing-csp',
    apply: 'build',
    transformIndexHtml: (html) => injectCspMeta(html),
  };
}

export default defineConfig({
  base: '/print-costing/',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  // The SW plugin runs last: it lists the finished dist/ and writes dist/sw.js (ARCHITECTURE §9).
  plugins: [cspMeta(), serviceWorkerPlugin({
    swSource: fileURLToPath(new URL('./src/sw/sw.js', import.meta.url)),
    killSource: fileURLToPath(new URL('./src/sw/sw-kill.js', import.meta.url)),
  })],
  // jsPDF lazy-imports html2canvas, dompurify and canvg for doc.html()/SVG, which the app never
  // uses (SEC-001 SEC-06 #4): stub them so they are not shipped in dist/.
  resolve: {
    alias: Object.fromEntries(['html2canvas', 'dompurify', 'canvg'].map((m) => [m, fileURLToPath(new URL('./src/export/stubs/unused-jspdf-dep.js', import.meta.url))])),
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    // The PDF chunk (jsPDF + embedded font, ~515 kB) is loaded only when "Export PDF" is pressed.
    chunkSizeWarningLimit: 600,
  },
  worker: { format: 'es' },
  preview: { port: 4173, strictPort: true },
  test: {
    include: ['tests/unit/**/*.test.js'],
    environment: 'node',
  },
});
