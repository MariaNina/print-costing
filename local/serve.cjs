// Node fallback for run.bat (no dependencies). Serves ./print-costing at
// http://localhost:8765/print-costing/ , bound to localhost only.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 8765;
const BASE = '/print-costing/';
const ROOT = path.resolve(__dirname, 'print-costing');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain', '.gz': 'application/octet-stream',
};

const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { p = ''; }
  const done = (code) => { console.log(`${new Date().toTimeString().slice(0, 8)} ${code} ${p}`); };
  if (p === '/') { res.writeHead(302, { Location: BASE }).end(); return done(302); }
  if (!p.startsWith(BASE)) { res.writeHead(404).end(); return done(404); }
  let rel = p.slice(BASE.length);
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end(); return done(404);
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
  done(200);
});

server.on('error', (e) => {
  console.log(e.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. Close the other print-costing window and try again.`
    : `ERROR ${e.message}`);
  process.exit(2);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`print-costing is running at http://localhost:${PORT}${BASE}  (keep this window open; close it to stop)`);
});
