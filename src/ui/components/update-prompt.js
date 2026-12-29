// "A new version is ready" prompt (ARCHITECTURE §9, DEF-002). A toast that stays until the user
// answers, so a quote in progress is never lost by a surprise reload. Saved data is in IndexedDB and
// is kept either way.
import { Popup } from './toasts.js';

export const UPDATE_TEXT = Object.freeze({
  title: 'A new version is ready. Reload now?',
  text: 'Your saved quotes and settings are kept.',
  reload: 'Reload',
  later: 'Later',
});

/**
 * Only one SweetAlert2 popup can show at a time and a new one replaces the old. Waits until no
 * other popup (a confirm dialog, a toast) is open, so the prompt neither closes one nor is
 * closed right away by it. No time limit on purpose: a dialog left open for the whole visit just
 * keeps the prompt pending, which is safe (nothing reloads); the next visit offers it again.
 */
export async function waitForNoPopup({ isVisible = () => Boolean(Popup.isVisible?.()), pollMs = 1000, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  while (isVisible()) await wait(pollMs);
}

/** @returns {Promise<boolean|null>} true = Reload, false = Later, null = closed some other way */
export async function promptUpdate() {
  await waitForNoPopup();
  const phone = window.matchMedia('(max-width: 767px)').matches;
  const r = await Popup.fire({
    toast: true,
    position: phone ? 'top' : 'top-end',
    icon: 'info',
    titleText: UPDATE_TEXT.title,
    text: UPDATE_TEXT.text,
    showConfirmButton: true,
    confirmButtonText: UPDATE_TEXT.reload,
    showCancelButton: true,
    cancelButtonText: UPDATE_TEXT.later,
    customClass: { popup: 'rounded-xl bg-base-100 text-base-content', confirmButton: 'btn btn-primary btn-sm', cancelButton: 'btn btn-ghost btn-sm', actions: 'gap-2' },
    didOpen: (el) => el.setAttribute('data-testid', 'update-toast'),
  });
  if (r?.isConfirmed) return true;
  if (r?.dismiss === 'cancel') return false;
  return null;
}

export const UPDATED_ELSEWHERE_TEXT = Object.freeze({
  title: 'Sukat3D was updated in another tab — reload when ready',
  text: 'Finish or save what you are doing here first. Your saved quotes and settings are kept.',
  reload: 'Reload',
  later: 'Later',
});

/**
 * Another tab accepted an update, so this tab now runs an older build under the new worker.
 * Stays until answered, like the update prompt (no surprise reload).
 * @returns {Promise<boolean|null>} true = Reload now
 */
export async function notifyUpdatedElsewhere() {
  const phone = window.matchMedia('(max-width: 767px)').matches;
  const r = await Popup.fire({
    toast: true,
    position: phone ? 'top' : 'top-end',
    icon: 'info',
    titleText: UPDATED_ELSEWHERE_TEXT.title,
    text: UPDATED_ELSEWHERE_TEXT.text,
    showConfirmButton: true,
    confirmButtonText: UPDATED_ELSEWHERE_TEXT.reload,
    showCancelButton: true,
    cancelButtonText: UPDATED_ELSEWHERE_TEXT.later,
    customClass: { popup: 'rounded-xl bg-base-100 text-base-content', confirmButton: 'btn btn-primary btn-sm', cancelButton: 'btn btn-ghost btn-sm', actions: 'gap-2' },
    didOpen: (el) => el.setAttribute('data-testid', 'updated-elsewhere-toast'),
  });
  if (r?.isConfirmed) return true;
  if (r?.dismiss === 'cancel') return false;
  return null;
}
