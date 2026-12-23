// Node fallback for run.bat (no dependencies). Serves ./print-costing at
// http://localhost:8765/print-costing/ , bound to localhost only (SEC-14, REQ-046):
// GET/HEAD only (405 otherwise), no directory listing, no path outside ./print-costing,
// X-Content-Type-Options: nosniff and the site's CSP as real headers, no CORS header.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8765;
const BASE = '/print-costing/';
// Same policy as the build's <meta> tag (scripts/build/csp.js; a unit test keeps them equal).
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; manifest-src 'self'";
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': CSP,
  'Referrer-Policy': 'no-referrer',
};
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain', '.gz': 'application/octet-stream',
  '.woff2': 'font/woff2', '.md': 'text/plain; charset=utf-8',
};

/** Segments Windows would normalise away or into something else: only dots/spaces, or a trailing dot/space. */
const BAD_SEGMENT = /^[. ]+$|[. ]$/;

/**
 * Maps a request path to a file under root, or null. Decodes once, then refuses anything
 * that could leave the folder: `..` and other dot/space-only segments, segments ending in a dot
 * or space, backslashes, `:` (drive letters, NTFS streams), NUL, and any path whose real
 * location (symlinks resolved) is outside root.
 */
function resolveFile(root, rawUrl) {
  let p;
  try { p = decodeURIComponent(new URL(rawUrl, 'http://localhost').pathname); } catch { return null; }
  if (!p.startsWith(BASE)) return null;
  let rel = p.slice(BASE.length);
  if (/[\\:\0]/.test(rel) || rel.split('/').some((seg) => seg !== '' && BAD_SEGMENT.test(seg))) return null;
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  let realRoot; let file;
  try {
    realRoot = fs.realpathSync(root);
    file = fs.realpathSync(path.resolve(root, rel));
  } catch { return null; }
  if (!file.startsWith(realRoot + path.sep)) return null;
  try {
    if (!fs.statSync(file).isFile()) return null;
  } catch { return null; }
  return file;
}

/** The request handler, exported for tests. */
function createHandler(rootDir, { logLine = console.log } = {}) {
  const root = path.resolve(rootDir);
  return (req, res) => {
    let shown;
    try { shown = new URL(req.url, 'http://localhost').pathname; } catch { shown = String(req.url); }
    const done = (code) => logLine(`${new Date().toTimeString().slice(0, 8)} ${code} ${req.method} ${shown}`);
    const send = (code, headers = {}) => { res.writeHead(code, { ...SECURITY_HEADERS, ...headers }).end(); done(code); };

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { Allow: 'GET, HEAD' });
    if (shown === '/') return send(302, { Location: BASE });
    const file = resolveFile(root, req.url);
    if (!file) return send(404);

    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': fs.statSync(file).size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') { res.end(); return done(200); }
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    return done(200);
  };
}

function start() {
  const server = http.createServer(createHandler(path.resolve(__dirname, 'print-costing')));
  server.on('error', (e) => {
    console.log(e.code === 'EADDRINUSE'
      ? `Port ${PORT} is already in use. Close the other print-costing window and try again.`
      : `ERROR ${e.message}`);
    process.exit(2);
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`print-costing is running at http://localhost:${PORT}${BASE}  (keep this window open; close it to stop)`);
  });
  return server;
}

module.exports = { createHandler, resolveFile, CSP, SECURITY_HEADERS, BASE, PORT };
if (require.main === module) start();
