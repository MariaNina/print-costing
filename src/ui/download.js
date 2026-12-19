// Saves a Blob as a file through a temporary <a download> (no server, works offline).

/** @param {Blob} blob @param {string} fileName @param {Document} [doc] */
export function downloadBlob(blob, fileName, doc = document) {
  const url = URL.createObjectURL(blob);
  const a = doc.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.hidden = true;
  doc.body.append(a);
  a.click();
  a.remove();
  // Revoke after the browser has started the download.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Copies text: async Clipboard API first, then the older execCommand('copy') on a hidden
 * textarea (http://, older Safari, permission denied). Resolves true when one of them worked.
 */
export async function copyToClipboard(text, { nav = navigator, doc = document } = {}) {
  try {
    if (nav.clipboard?.writeText) {
      await nav.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the fallback */ }
  const ta = doc.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  ta.style.opacity = '0';
  const active = doc.activeElement;
  doc.body.append(ta);
  ta.select();
  let ok;
  try { ok = doc.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  if (active && typeof active.focus === 'function') active.focus();
  return ok;
}
