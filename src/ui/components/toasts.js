// SweetAlert2 wrapper (DESIGN_SPEC §6.8). Uses the JS build WITHOUT auto-injected
// styles plus its CSS bundled by Vite, so CSP style-src 'self' holds (ARCHITECTURE §8).
import Swal from 'sweetalert2/dist/sweetalert2.esm.js';
import 'sweetalert2/dist/sweetalert2.css';

/**
 * DEF-L007: every SweetAlert2 icon adds a `change` listener to a NEW
 * matchMedia('(prefers-color-scheme: dark)') list and never removes it, so each toast left one
 * more listener (and its MediaQueryList) behind. Its handler is one shared function, so handing
 * Swal the same list every time lets addEventListener de-duplicate it: one listener, ever.
 * @param {Window} [win]
 */
export function shareColorSchemeQuery(win = globalThis.window) {
  if (!win?.matchMedia || win.matchMedia.sharedScheme) return;
  const original = win.matchMedia.bind(win);
  const SCHEME = '(prefers-color-scheme: dark)';
  let shared = null;
  const matchMedia = (query) => (query === SCHEME ? (shared ??= original(query)) : original(query));
  matchMedia.sharedScheme = true;
  win.matchMedia = matchMedia;
}
shareColorSchemeQuery();

/**
 * Dialogs styled with the DaisyUI theme.
 * SECURITY (SEC-001): SweetAlert2's `title`, `html` and `footer` options are parsed
 * as HTML. Never pass untrusted data (file names, OCR text, user input) to them;
 * use `titleText` / `text` instead, which set plain text only.
 */
export const Popup = Swal.mixin({
  buttonsStyling: false,
  customClass: {
    popup: 'rounded-xl bg-base-100 text-base-content',
    confirmButton: 'btn btn-primary',
    cancelButton: 'btn btn-ghost',
    denyButton: 'btn btn-error btn-outline',
    actions: 'gap-2',
  },
  reverseButtons: true,
});

/**
 * Short confirmation toast: top-end on tablet+, top-centre on phones, 2.5 s.
 * @param {string} title
 * @param {{ icon?: 'success'|'error'|'warning'|'info', text?: string }} [opts]
 */
export function toast(title, { icon = 'success', text } = {}) {
  const phone = window.matchMedia('(max-width: 767px)').matches;
  return Popup.fire({
    toast: true,
    position: phone ? 'top' : 'top-end',
    timer: 2500,
    showConfirmButton: false,
    icon,
    titleText: title,
    text,
  });
}

/**
 * Wraps a toast function so it fires at most once per `intervalMs`; extra calls
 * inside the window are dropped (callers still log every error themselves).
 * @param {(...args: any[]) => unknown} toastFn
 * @param {{ intervalMs?: number, now?: () => number }} [opts]
 */
export function throttleToast(toastFn, { intervalMs = 3000, now = () => Date.now() } = {}) {
  let last = -Infinity;
  return (...args) => {
    const t = now();
    if (t - last < intervalMs) return undefined;
    last = t;
    return toastFn(...args);
  };
}

export { Swal };
