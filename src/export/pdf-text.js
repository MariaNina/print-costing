// Plain-text helpers for the PDF (pure, no jsPDF): characters the embedded font can draw, and
// peso formatting (DESIGN_SPEC §7; same output as src/ui/format.js peso()).

// Keep in sync with RANGES in scripts/make-pdf-font.py.
const PDF_CHARS = [[0x20, 0x7e], [0xa0, 0x17f], [0x2010, 0x2014], [0x2018, 0x201e], [0x2022, 0x2022], [0x2026, 0x2026], [0x20b1, 0x20b1], [0x2212, 0x2212]];
const drawable = (cp) => PDF_CHARS.some(([a, b]) => cp >= a && cp <= b);

/**
 * Text the PDF font can draw: NFC, tabs → space, other control characters dropped, anything
 * outside the font's character set (emoji, CJK…) → "?". Line breaks are kept for wrapping.
 */
export function pdfSafe(value) {
  const s = String(value ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (ch === '\n') out += ch;
    else if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
    else out += drawable(cp) ? ch : '?';
  }
  return out;
}

const pesoFmt = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₱1,250.00; negative as −₱12.50 (true minus); '—' when not a number. */
export function pdfPeso(value) {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return '\u2014';
  const s = `\u20b1${pesoFmt.format(Math.abs(n))}`;
  return n <= -0.005 ? `\u2212${s}` : s;
}

export const isLossValue = (value) => Number(value) <= -0.005;
