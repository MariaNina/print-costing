// Slicer time strings → hours (OCR_SPEC §8, REQ-007). Pure JS.
// The engine owns the format and range rules (API_CONTRACT §7, parseDuration). This module only
// adds the OCR clean-up (digit confusions, spaces, stray glyphs) and the seconds/number shape the
// extraction needs, then delegates the parse to parseDuration (INT-002: one parser, no copy).
import { parseDuration } from '../engine/index.js';

const UNITS = 'dhms';
// Glyphs Tesseract reads in place of a digit in this font. A stray one may be the digit or junk
// next to a real digit ("1Th20m" = "1h20m" or "11h20m"), so it gives both readings.
const LOOKALIKE = { T: '1', i: '1', '!': '1', ']': '1', '[': '1', '&': '8', B: '8', S: '5', Z: '2' };
/** Most stray glyphs one time string may hold before it is treated as noise. */
const MAX_STRAY = 2;

/** Engine parse of an already clean string → { normalized, seconds } or null. */
function parseClean(s) {
  if (s === '' || !/^[0-9dhms]+$/.test(s)) return null;
  const r = parseDuration(s);
  if (!r.ok) return null;
  // Every part is a whole number of seconds, so rounding only removes Decimal tail digits.
  return { normalized: s, seconds: Math.round(Number(r.hours) * 3600) };
}

/**
 * Every valid reading of an OCR time string, deduplicated by normalized text.
 *  - O/o → 0 and I/l/| → 1 where a digit is expected (no other reading: these never stand alone).
 *  - A leading T right before a unit is a 1 ("Th5m" → "1h5m": a unit needs a number before it).
 *  - Any other stray glyph (T, &, S, …) is either its look-alike digit or junk to drop; both
 *    readings are tried and the engine's range rules remove the impossible ones
 *    ("4h&49m" → only "4h49m", since 849 minutes is out of range).
 * Upper-case unit letters (H/M/D) and unknown symbols stay invalid on the OCR path.
 * @param {string|null|undefined} raw
 * @returns {Array<{normalized: string, seconds: number}>}
 */
export function timeCandidates(raw) {
  if (raw == null) return [];
  let s = String(raw).trim().replace(/\s+/g, '');
  if (s === '') return [];
  s = s.replace(/[OoIl|](?=[0-9OoIl|]*[dhms])/g, (ch) => (/[Oo]/.test(ch) ? '0' : '1'));
  s = s.replace(/^T(?=[dh])/, '1');
  const chars = [...s];
  const stray = chars.map((c, i) => (/[0-9]/.test(c) || UNITS.includes(c) ? -1 : i)).filter((i) => i >= 0);
  if (stray.length > MAX_STRAY || stray.some((i) => !(chars[i] in LOOKALIKE))) return [];
  const out = new Map();
  for (let mask = 0; mask < 1 << stray.length; mask++) {
    const t = chars.map((c, i) => {
      const k = stray.indexOf(i);
      if (k < 0) return c;
      return mask & (1 << k) ? LOOKALIKE[c] : '';
    }).join('');
    const p = parseClean(t);
    if (p && !out.has(p.normalized)) out.set(p.normalized, p);
  }
  return [...out.values()];
}

/**
 * @param {string|null|undefined} raw e.g. "4h15m", "1h5m", "1d2h5m", "12m30s", "4h 15m"
 * @returns {{ valid: boolean, hours: number|null, normalized: string|null, seconds: number|null, ambiguous?: true, candidates?: Array<{normalized:string, seconds:number}> }}
 *   valid only when exactly one reading is possible. Several readings → invalid with
 *   `ambiguous: true` and the `candidates`; the caller may pick one only with outside evidence
 *   (other variants, the plate sum) and must not show it as certain.
 */
export function parseTime(raw) {
  const bad = { valid: false, hours: null, normalized: null, seconds: null };
  const c = timeCandidates(raw);
  if (c.length === 1) return { valid: true, hours: c[0].seconds / 3600, normalized: c[0].normalized, seconds: c[0].seconds };
  if (c.length > 1) return { ...bad, ambiguous: true, candidates: c };
  return bad;
}

/** Seconds → "8h 25m" style text for messages. */
export function formatDuration(seconds) {
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60), m = totalMin % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}
