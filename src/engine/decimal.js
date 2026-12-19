// Engine-local Decimal (API_CONTRACT §5): a clone, so no other code can change its config.
import Decimal from 'decimal.js';

export const Dec = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/** Decimal from a JS number or decimal string; null if blank, not a number or not finite. */
export function toDec(v) {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  const s = String(v).trim();
  if (s === '' || !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null;
  return new Dec(s);
}

/**
 * { exact, display } with display at `dp` decimals, half-up. `exact` is the full value in plain
 * notation: toFixed() never switches to exponent form (toString gives "1e-7" or "1e+21").
 */
export const money = (d, dp = 2) => ({ exact: d.toFixed(), display: d.toFixed(dp, Dec.ROUND_HALF_UP) });

export const pct = (d) => d.div(100);
