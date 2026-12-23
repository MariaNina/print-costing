import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createHandler, CSP } = require('../../../local/serve.cjs');

let dir; let server; let port;

/** Raw request: the path is sent exactly as given (no URL normalisation). */
function request(method, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pc-serve-'));
  const root = join(dir, 'print-costing');
  mkdirSync(join(root, 'assets'), { recursive: true });
  mkdirSync(join(root, 'ocr', 'lang'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
  writeFileSync(join(root, 'assets', 'a.js'), 'export {}');
  writeFileSync(join(root, 'ocr', 'lang', 'eng.traineddata.gz'), 'gz');
  writeFileSync(join(dir, 'secret.txt'), 'SECRET');
  mkdirSync(join(dir, 'outside'));
  writeFileSync(join(dir, 'outside', 'x.txt'), 'SECRET');
  symlinkSync(join(dir, 'secret.txt'), join(root, 'link.txt'));
  symlinkSync(join(dir, 'outside'), join(root, 'linkdir'));
  symlinkSync(join(root, 'index.html'), join(root, 'inside-link.html'));
  server = http.createServer(createHandler(root, { logLine: () => {} }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

describe('local/serve.cjs (DEF-004, SEC-14)', () => {
  it('serves GET with nosniff, the site CSP, the right type and no CORS header', async () => {
    const r = await request('GET', '/print-costing/');
    expect(r.status).toBe(200);
    expect(r.body).toContain('<title>app</title>');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toBe(CSP);
    expect(r.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.headers).not.toHaveProperty('access-control-allow-origin');
    const js = await request('GET', '/print-costing/assets/a.js');
    expect(js.headers['content-type']).toBe('text/javascript');
  });

  it('answers HEAD with headers and no body', async () => {
    const r = await request('HEAD', '/print-costing/index.html');
    expect(r.status).toBe(200);
    expect(r.body).toBe('');
    expect(r.headers['content-length']).toBe(String('<!doctype html><title>app</title>'.length));
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });

  it.each(['POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH', 'TRACE'])('refuses %s with 405 and Allow: GET, HEAD', async (m) => {
    const r = await request(m, '/print-costing/index.html');
    expect(r.status).toBe(405);
    expect(r.headers.allow).toBe('GET, HEAD');
    expect(r.body).toBe('');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
  });

  it.each([
    '/print-costing/../secret.txt',
    '/print-costing/%2e%2e/secret.txt',
    '/print-costing/%2E%2E%2Fsecret.txt',
    '/print-costing/..%5csecret.txt',
    '/print-costing/..\\secret.txt',
    '/print-costing/assets/../../secret.txt',
    '/print-costing/C:%5CWindows%5Cwin.ini',
    '/print-costing/index.html::$DATA',
    '/print-costing/index.html%00.js',
    '/print-costing//etc/passwd',
    '/print-costing/%',
    '/secret.txt',
    // symlinks that point outside the folder (realpath before the root check)
    '/print-costing/link.txt',
    '/print-costing/linkdir/x.txt',
    // segments Windows would normalise: dots/spaces only, or a trailing dot or space
    '/print-costing/.../secret.txt',
    '/print-costing/%20/index.html',
    '/print-costing/.%20/index.html',
    '/print-costing/index.html.',
    '/print-costing/index.html%20',
    '/print-costing/assets./a.js',
  ])('refuses %s with 404', async (p) => {
    const r = await request('GET', p);
    expect(r.status).toBe(404);
    expect(r.body).not.toContain('SECRET');
  });

  it('still serves a symlink that stays inside the folder', async () => {
    const r = await request('GET', '/print-costing/inside-link.html');
    expect(r.status).toBe(200);
    expect(r.body).toContain('<title>app</title>');
  });

  it('lists no directories and redirects / to the base path', async () => {
    expect((await request('GET', '/print-costing/ocr')).status).toBe(404);
    expect((await request('GET', '/print-costing/ocr/')).status).toBe(404);
    const r = await request('GET', '/');
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe('/print-costing/');
  });
});
