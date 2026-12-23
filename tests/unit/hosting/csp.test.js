import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { CSP, injectCspMeta } from '../../../scripts/build/csp.js';

const require = createRequire(import.meta.url);
const serve = require('../../../local/serve.cjs');

describe('CSP (ARCHITECTURE §8, DEF-008, SEC-14)', () => {
  it('is injected as the first element of <head>', () => {
    const html = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8');
    const out = injectCspMeta(html);
    const head = out.slice(out.indexOf('<head>') + 6);
    expect(head.trimStart().startsWith(`<meta http-equiv="Content-Security-Policy" content="${CSP}" />`)).toBe(true);
    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf('<meta charset'));
    expect(out.indexOf('<meta charset')).toBeLessThan(1024); // charset still in the first 1024 bytes
    expect(() => injectCspMeta('<html></html>')).toThrow();
  });

  it('keeps the strict policy: no unsafe-inline / unsafe-eval, same-origin connect', () => {
    expect(CSP).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(CSP).toContain("connect-src 'self'");
    expect(CSP).not.toMatch(/unsafe-inline|'unsafe-eval'/);
  });

  it('local servers send exactly the same policy', () => {
    expect(serve.CSP).toBe(CSP);
    const bat = readFileSync(new URL('../../../local/run.bat', import.meta.url), 'utf8');
    const m = /^\$csp = '(.*)'\r?$/m.exec(bat);
    expect(m).not.toBeNull();
    expect(m[1].replace(/''/g, "'")).toBe(CSP);
  });
});
