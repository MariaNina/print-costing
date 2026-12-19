// REQ-009 consistency checks (OCR_SPEC §7, D-007). Warnings only, never auto-corrected.
// Also exported for the Review screen, which re-runs them on the edited form values.
import { formatDuration } from './timeParser.js';

export const SLOT_SUM_TOL_G = 0.05;      // REQ-009: slot grams vs Total grams
export const ROW_SUM_TOL_G = 0.025;      // components vs row Total (each value rounded to 2 dp)
export const PLATE_TOL_MIN_PER_PLATE = 1; // D-007 (3): 1 minute per plate (slicer rounding)

const cents = (x) => Math.round(Number(x) * 100);
const isNum = (x) => x !== null && x !== undefined && x !== '' && Number.isFinite(Number(x));

/**
 * @param {{ slotGrams?: Array<number|null>, totalGrams?: number|null,
 *           plateSeconds?: Array<number|null>, totalSeconds?: number|null }} v
 * @returns {Array<{ id: string, pass: boolean|null, message: string, sum?: number, total?: number, diff?: number, allowed?: number }>}
 *   pass = null when values are missing and the check cannot run.
 */
export function checkConsistency({ slotGrams = [], totalGrams = null, plateSeconds = [], totalSeconds = null } = {}) {
  const checks = [];

  if (slotGrams.length && slotGrams.every(isNum) && isNum(totalGrams)) {
    const sumC = slotGrams.reduce((a, g) => a + cents(g), 0);
    const diffC = Math.abs(sumC - cents(totalGrams));
    const pass = diffC <= Math.round(SLOT_SUM_TOL_G * 100);
    const sum = sumC / 100, total = cents(totalGrams) / 100, diff = diffC / 100;
    checks.push({
      id: 'grams-sum', pass, sum, total, diff, allowed: SLOT_SUM_TOL_G,
      message: pass
        ? `Slots add up to ${sum.toFixed(2)} g (Total ${total.toFixed(2)} g).`
        : `Slot grams add up to ${sum.toFixed(2)} g but Total grams says ${total.toFixed(2)} g (off by ${diff.toFixed(2)} g; allowed ${SLOT_SUM_TOL_G.toFixed(2)} g).`,
    });
  } else {
    checks.push({ id: 'grams-sum', pass: null, message: 'Grams check skipped: a grams value is missing.' });
  }

  if (plateSeconds.length && plateSeconds.every(isNum) && isNum(totalSeconds)) {
    const sum = plateSeconds.reduce((a, s) => a + Number(s), 0);
    const diffMin = Math.round(Math.abs(sum - totalSeconds) / 60);
    const allowed = PLATE_TOL_MIN_PER_PLATE * plateSeconds.length;
    const pass = Math.abs(sum - totalSeconds) <= allowed * 60;
    checks.push({
      id: 'time-sum', pass, sum, total: Number(totalSeconds), diff: diffMin, allowed,
      message: pass
        ? (diffMin === 0
          ? `Plates add up to ${formatDuration(sum)}.`
          : `Plates add up to ${formatDuration(sum)}, ${diffMin} min from ${formatDuration(totalSeconds)} — within ${allowed} min (slicer rounding).`)
        : `Plate times add up to ${formatDuration(sum)} but Total time says ${formatDuration(totalSeconds)} (off by ${diffMin} min; allowed ${allowed} min, ${PLATE_TOL_MIN_PER_PLATE} per plate).`,
    });
  } else {
    checks.push({ id: 'time-sum', pass: null, message: 'Time check skipped: a time value is missing.' });
  }
  return checks;
}
