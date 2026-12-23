// Content-Security-Policy of the built site (ARCHITECTURE §8). One source for the build's <meta>
// tag; local/serve.cjs and local/run.bat send the same policy as a real header (SEC-14), and a
// unit test checks that their copies match this one.
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "img-src 'self' blob: data:",
  "style-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "manifest-src 'self'",
].join('; ');

/**
 * Puts the CSP <meta> as the very first element of <head> (TC-139, DEF-008), so it applies before
 * any other element (the charset meta still sits well inside the first 1024 bytes).
 * @param {string} html
 * @param {string} [csp]
 */
export function injectCspMeta(html, csp = CSP) {
  const tag = `<meta http-equiv="Content-Security-Policy" content="${csp}" />`;
  const out = html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n    ${tag}`);
  if (out === html) throw new Error('injectCspMeta: no <head> in index.html');
  return out;
}
