// Display formatting (DESIGN_SPEC §7). Inputs are the engine's decimal strings; these helpers only
// format them for display, they never round prices themselves (the engine already did).

const pesoFmt = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const numFmt = (dp) => new Intl.NumberFormat('en-PH', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const MINUS = '\u2212';

/** ₱1,250.00 — negative values as −₱12.50 (true minus). */
export function peso(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const s = pesoFmt.format(Math.abs(n)).replace(/^PHP\s?/, '₱');
  return n < 0 && Math.abs(n) >= 0.005 ? `${MINUS}${s}` : s;
}

/** ₱0.699/g style rate with a fixed number of decimals. */
export function pesoRate(value, dp, unit) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `₱${numFmt(dp).format(n)}/${unit}`;
}

/** 202.94 g */
export const grams = (value) => `${numFmt(2).format(Number(value))} g`;

/** 2.0× */
export const markup = (value) => `${Number(value).toFixed(1)}\u00d7`;

/** 13.5% (1 decimal) */
export const pct1 = (value) => `${Number(value).toFixed(1)}%`;

/** 2-decimal string from an engine display value, or a number. */
export const fixed2 = (value) => Number(value).toFixed(2);

/** Range: ₱145.74 – ₱161.08 (en dash, spaces). */
export const pesoRange = (a, b) => `${peso(a)} \u2013 ${peso(b)}`;

/** True when a money value is below zero (a loss). */
export const isLoss = (value) => Number(value) <= -0.005;
