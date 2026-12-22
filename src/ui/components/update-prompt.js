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

/** @returns {Promise<boolean|null>} true = Reload, false = Later, null = closed some other way */
export async function promptUpdate() {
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
