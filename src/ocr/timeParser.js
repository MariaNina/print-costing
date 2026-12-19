// Slicer time strings → hours (OCR_SPEC §8, REQ-007). Pure JS.
// The engine owns the format and range rules (API_CONTRACT §7, parseDuration). This module only
// adds the OCR clean-up (digit confusions, spaces, the stray 'T') and the seconds/number shape the
// extraction needs, then delegates the parse to parseDuration (INT-002: one parser, no copy).
import { parseDuration } from '../engine/index.js';

/**
 * @param {string|null|undefined} raw e.g. "4h15m", "1h5m", "1d2h5m", "12m30s", "4h 15m"
 * @returns {{ valid: boolean, hours: number|null, normalized: string|null, seconds: number|null }}
 */
export function parseTime(raw) {
  const bad = { valid: false, hours: null, normalized: null, seconds: null };
  if (raw == null) return bad;
  let s = String(raw).trim().replace(/\s+/g, '');
  if (s === '') return bad;
  // OCR fixes only where a digit is expected (before a unit letter or another digit).
  s = s.replace(/[OoIl|](?=[0-9OoIl|]*[dhms])/g, (ch) => (/[Oo]/.test(ch) ? '0' : '1'));
  // A leading 'T' right before a unit is a '1' (seen: "Th5m" for "1h5m").
  s = s.replace(/^T(?=[dh])/, '1');
  // OCR text is lower-case only; the engine also accepts "4H15M", the OCR path never did.
  if (/[A-Z]/.test(s)) return bad;
  const r = parseDuration(s);
  if (!r.ok) return bad;
  // Every part is a whole number of seconds, so rounding only removes Decimal tail digits.
  const seconds = Math.round(Number(r.hours) * 3600);
  return { valid: true, hours: seconds / 3600, normalized: s, seconds };
}

/** Seconds → "8h 25m" style text for messages. */
export function formatDuration(seconds) {
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60), m = totalMin % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}
