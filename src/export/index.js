// Public entry for src/export (FE-004, REQ-039): copy text, CSV and file names. The PDF builder
// lives in ./pdf.js and is loaded with a dynamic import() so jsPDF and its font stay out of the
// first load. Everything here is pure: no DOM, no storage, no clock (pass `now`).
//
// Input is the Result view model (src/ui/screens/result.js resultViewModel):
// { title, untitled, itemName, meta, notes, stats: [[label, text]], cards: [{ key, title, unit,
//   basis, highlighted, badge, headline, value, min, max, range, profitLabel, profit, margin,
//   marginValue, profitBasis }], lines: [{ label, basis, batch, piece }], total: { batch, piece },
//   footnote, quantity, orderSize, grams, printHours, engineVersion }.
// Money values are the engine's decimal strings; text fields may hold anything the user typed.
export { copyText } from './text.js';
export { buildCsv, csvText, csvNumber } from './csv.js';
export { exportFileName, dateStamp, dateTimeText } from './filename.js';
