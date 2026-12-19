// Slicer time strings, e.g. "1d2h5m", "8h25m", "12m30s" (API_CONTRACT §7, REQ-007).
import { Dec } from './decimal.js';

const RE = /^(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?$/i;
const fail = (code, message) => ({ ok: false, error: { code, field: 'time', message } });
const FORMAT_MSG = 'Use the slicer format, e.g. 4h15m.';

export function parseDuration(text) {
  const s = text === null || text === undefined ? '' : String(text).trim();
  if (s === '') return fail('TIME_EMPTY', `Enter a time. ${FORMAT_MSG}`);
  const m = RE.exec(s);
  if (!m || m.slice(1).every((g) => g === undefined)) return fail('TIME_FORMAT', `"${s}" is not a time. ${FORMAT_MSG}`);
  const [d, h, min, sec] = m.slice(1).map((g) => (g === undefined ? null : Number(g)));
  // A unit below a larger one must stay in its range (1d25h, 4h75m, 1m60s are misreads).
  if ((d !== null && h > 23) || ((d ?? h) !== null && min > 59) || ((d ?? h ?? min) !== null && sec > 59)) {
    return fail('TIME_FORMAT', `"${s}" has a unit out of range (hours 0–23 after days, minutes and seconds 0–59). ${FORMAT_MSG}`);
  }
  const hours = new Dec(d ?? 0).times(24).plus(h ?? 0).plus(new Dec(min ?? 0).div(60)).plus(new Dec(sec ?? 0).div(3600));
  return { ok: true, hours: hours.toString(), display: hours.toFixed(2, Dec.ROUND_HALF_UP) };
}

/**
 * Plate times vs total time (REQ-009, D-007(3)): allowed difference is 1 minute per plate,
 * because the slicer rounds each plate to the minute.
 */
export function checkPlateTimes(plateTimes, totalTime) {
  const total = parseDuration(totalTime);
  if (!total.ok) return { ok: false, errors: [{ ...total.error, field: 'totalTime' }] };
  const errors = [];
  let sum = new Dec(0);
  plateTimes.forEach((t, i) => {
    const r = parseDuration(t);
    if (r.ok) sum = sum.plus(r.hours);
    else errors.push({ ...r.error, field: `plateTimes[${i}]` });
  });
  if (errors.length) return { ok: false, errors };
  const offMinutes = sum.minus(total.hours).abs().times(60);
  const allowedMinutes = plateTimes.length;
  return {
    ok: true,
    consistent: offMinutes.lte(allowedMinutes),
    sumHours: sum.toString(),
    totalHours: total.hours,
    offMinutes: offMinutes.toDecimalPlaces(0, Dec.ROUND_HALF_UP).toString(),
    allowedMinutes,
  };
}
