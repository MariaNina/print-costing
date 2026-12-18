// Slicer time strings → hours (OCR_SPEC §8, REQ-007). Pure JS.
// NOTE (INT-002): the engine owns parseDuration (API_CONTRACT §7). It is not on main yet, so the
// OCR module keeps this internal parser. Differences on purpose: it also fixes OCR digit
// confusions and rejects out-of-range parts (4h75m), which parseDuration does not do. When the
// engine lands, keep the OCR clean-up here and delegate the arithmetic to parseDuration.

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
  const m = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
  if (!m) return bad;
  const [d, h, mi, se] = m.slice(1).map((x) => (x === undefined ? null : parseInt(x, 10)));
  const outOfRange = (h !== null && d !== null && h > 23)
    || (mi !== null && (d !== null || h !== null) && mi > 59)
    || (se !== null && (mi !== null || h !== null || d !== null) && se > 59);
  if (outOfRange) return bad;
  const seconds = (d || 0) * 86400 + (h || 0) * 3600 + (mi || 0) * 60 + (se || 0);
  return { valid: true, hours: seconds / 3600, normalized: s, seconds };
}

/** Seconds → "8h 25m" style text for messages. */
export function formatDuration(seconds) {
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60), m = totalMin % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}
