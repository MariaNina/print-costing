// SweetAlert2 wrapper (DESIGN_SPEC §6.8). Uses the JS build WITHOUT auto-injected
// styles plus its CSS bundled by Vite, so CSP style-src 'self' holds (ARCHITECTURE §8).
import Swal from 'sweetalert2/dist/sweetalert2.esm.js';
import 'sweetalert2/dist/sweetalert2.css';

/** Dialogs styled with the DaisyUI theme. */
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
    title,
    text,
  });
}

export { Swal };
