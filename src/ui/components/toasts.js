// SweetAlert2 wrapper (owner: Front End). Uses the JS build WITHOUT auto-injected
// styles plus its CSS bundled by Vite, so CSP style-src 'self' holds (ARCHITECTURE §8).
import Swal from 'sweetalert2/dist/sweetalert2.esm.js';
import 'sweetalert2/dist/sweetalert2.css';

export { Swal };
