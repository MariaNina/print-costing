// Build-time stand-in for jsPDF's optional html2canvas / dompurify / canvg imports (vite.config.js
// alias). The app never calls doc.html() or SVG import (SEC-001 SEC-06 #4), so these are not shipped.
export default function unavailable() {
  throw new Error('Not available in this app.');
}
