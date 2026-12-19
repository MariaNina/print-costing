// Votes across preprocessing variants, solves rows with arithmetic, assigns per-field confidence
// and builds the public Extraction object (OCR_SPEC §5–7, REQ-006/009/010, AC-006).
import { parseText, gramCandidates, COLS_KNOWN } from './parser.js';
import { parseTime } from './timeParser.js';
import { checkConsistency, ROW_SUM_TOL_G, SLOT_SUM_TOL_G, PLATE_TOL_MIN_PER_PLATE } from './checks.js';

/**
 * Field: { value, raw, confidence: 'high'|'medium'|'low', missing, why }.
 *   value is null whenever confidence is 'low' (blank + red in the form, AC-006); raw keeps the
 *   best reading for debugging only and must never be shown as a value.
 * TimeField adds { hours, seconds } (null when blank).
 *
 * Extraction: {
 *   status: 'ok'|'partial'|'unreadable'|'rejected'|'timeout'|'cancelled'|'error', message,
 *   slots: [{ slot, grams: Field }], totalGrams: Field,
 *   breakdown: { model, support, purged, tower: Field },   // Total row, display only
 *   plates: [{ plate, time: TimeField }], totalTime: TimeField,
 *   fields: { 'slot1.Total', 'total.Total', 'total.Model', …, 'plate1.time', 'time.total': Field },
 *   checks: [...checkConsistency(), ...row checks], missing: [field keys], uncertain: [field keys],
 *   notes: [string], image: {...}|null, timings: {...}|null }
 */

const field = (value, confidence, why, extra = {}) => ({
  value: confidence === 'low' ? null : value,
  raw: value ?? null,
  confidence,
  missing: confidence === 'low',
  why,
  ...extra,
});
const blankField = (why = 'not read') => field(null, 'low', why);
const blankTime = (why = 'not read') => ({ ...blankField(why), hours: null, seconds: null });

const cartesian = (lists) => lists.reduce((acc, l) => acc.flatMap((a) => l.map((x) => [...a, x])), [[]]);

/** Most combinations a row or time solve may try (k^n grows fast: 3 readings × 99 plates). */
export const MAX_COMBOS = 4096;

/**
 * Trims candidate lists so their cartesian product stays ≤ `max`: repeatedly drops the
 * least-voted candidate (the later one on a tie) from the longest list. Lists already under the
 * cap come back unchanged, so normal screenshots solve exactly as before.
 * @param {Array<Array<*>>} lists candidates per cell
 * @param {(i: number, key: *) => number} votesOf votes of `key` in cell `i`
 */
export function capCandidates(lists, votesOf, max = MAX_COMBOS) {
  const out = lists.map((l) => [...l]);
  const size = () => out.reduce((n, l) => n * l.length, 1);
  while (size() > max) {
    const i = out.reduce((best, l, j) => (l.length > out[best].length ? j : best), 0);
    let drop = 0;
    out[i].forEach((k, j) => { if (votesOf(i, k) <= votesOf(i, out[i][drop])) drop = j; });
    out[i].splice(drop, 1);
  }
  return out;
}

function solveRow(cells) {
  // cells[i] = Map(value → votes). Prefer combos where components sum to the row Total.
  const lists = capCandidates(cells.map((m) => (m.size ? [...m.keys()] : [null])), (i, v) => (v === null ? 0 : cells[i].get(v)));
  let best = null;
  for (const combo of cartesian(lists)) {
    const votes = combo.reduce((s, v, i) => s + (v === null ? 0 : cells[i].get(v)), 0);
    let ok = false;
    if (combo.length >= 2 && combo.every((v) => v !== null)) {
      const comp = combo.slice(0, -1).reduce((a, b) => a + Math.round(b * 100), 0);
      ok = Math.abs(comp - Math.round(combo[combo.length - 1] * 100)) <= Math.round(ROW_SUM_TOL_G * 100);
    }
    const score = (ok ? 1000 : 0) + votes;
    if (!best || score > best.score) best = { combo, ok, score };
  }
  return best;
}

function gramConfidence(v, ok, support) {
  if (v === null) return 'low';
  if (ok) return support >= 0.5 ? 'high' : 'medium';
  return support >= 0.67 ? 'medium' : 'low';
}

const TIME_TOL_S = PLATE_TOL_MIN_PER_PLATE * 60;

function solveTimes(parsed, nVar) {
  const voteMap = (raws) => {
    const m = new Map();
    for (const r of raws) {
      const p = parseTime(r);
      if (p.valid) m.set(p.normalized, { seconds: p.seconds, votes: (m.get(p.normalized)?.votes || 0) + 1 });
    }
    return m;
  };
  const plateNums = [...new Set(parsed.flatMap((p) => p.times.plates.map((x) => x.plate)))]
    .filter((n) => n >= 1 && n <= 99).sort((a, b) => a - b);
  const plateMaps = plateNums.map((n) => voteMap(parsed.map((p) => p.times.plates.find((x) => x.plate === n)?.raw)));
  const totalMap = voteMap(parsed.map((p) => p.times.total));
  // Choose the combination that maximises votes, preferring one whose plate sum matches the
  // total within D-007 tolerance (1 min per plate) — same idea as the grams row solve.
  const maps = [...plateMaps, totalMap];
  const lists = capCandidates(maps.map((m) => (m.size ? [...m.keys()] : [null])), (i, k) => (k === null ? 0 : maps[i].get(k).votes));
  let best = null;
  for (const combo of cartesian(lists)) {
    const votes = combo.reduce((s, k, i) => s + (k === null ? 0 : maps[i].get(k).votes), 0);
    let ok = false;
    if (plateNums.length && combo.every((k) => k !== null)) {
      const sum = combo.slice(0, -1).reduce((a, k, i) => a + maps[i].get(k).seconds, 0);
      ok = Math.abs(sum - maps[maps.length - 1].get(combo[combo.length - 1]).seconds) <= TIME_TOL_S * plateNums.length;
    }
    const score = (ok ? 1000 : 0) + votes;
    if (!best || score > best.score) best = { combo, ok, score };
  }
  const conf = (k, m) => {
    if (k === null) return 'low';
    const support = m.get(k).votes / nVar;
    if (best.ok) return support >= 0.5 ? 'high' : 'medium';
    return support >= 0.5 ? 'medium' : 'low'; // stricter than OCR_SPEC §6: a lone unchecked reading is blanked
  };
  const mk = (k, m) => {
    const c = conf(k, m);
    const why = best.ok ? 'plate times add up to the total' : 'plate times could not be checked against the total';
    const seconds = k === null ? null : m.get(k).seconds;
    return { ...field(k, c, k === null ? 'not read' : why), hours: c === 'low' ? null : seconds / 3600, seconds: c === 'low' ? null : seconds };
  };
  const plates = plateNums.map((n, i) => ({ plate: n, time: mk(best.combo[i], plateMaps[i]) }));
  const totalTime = mk(best.combo[best.combo.length - 1], totalMap);
  return { plates, totalTime, sumOk: best.ok };
}

/** Blank extraction: the form opens with every field blank and highlighted (REQ-010, TC-058). */
export function blankExtraction(status, message, extra = {}) {
  const slots = [{ slot: 1, grams: blankField() }];
  const plates = [{ plate: 1, time: blankTime() }];
  const totalGrams = blankField(), totalTime = blankTime();
  const breakdown = { model: blankField(), support: blankField(), purged: blankField(), tower: blankField() };
  const fields = {
    'slot1.Total': slots[0].grams, 'total.Total': totalGrams,
    'total.Model': breakdown.model, 'total.Support': breakdown.support, 'total.Purged': breakdown.purged, 'total.Tower': breakdown.tower,
    'plate1.time': plates[0].time, 'time.total': totalTime,
  };
  return {
    status, message, slots, totalGrams, breakdown, plates, totalTime, fields,
    checks: checkConsistency({}), missing: Object.keys(fields), uncertain: [], notes: [],
    image: null, timings: null, ...extra,
  };
}

export const UNREADABLE_MESSAGE = "Couldn't read this screenshot. Type the values.";

/**
 * @param {string[]} texts OCR text, one per preprocessing variant
 * @returns {object} Extraction (see top of file)
 */
export function extractFromTexts(texts) {
  const parsed = texts.map(parseText);
  const nVar = Math.max(1, parsed.length);
  const header = parsed.map((p) => p.columns).find((c) => c && c.length);
  const columns = header || COLS_KNOWN;
  // Without a Total column at the end (e.g. right side cropped) no gram value can be trusted.
  const gramsUsable = columns.length >= 2 && columns[columns.length - 1] === 'Total';
  const nCols = columns.length;

  const groups = new Map();
  for (const p of parsed) {
    for (const row of p.rows) {
      if (row.kind === 'slot' && (row.slot === null || row.slot < 1)) continue;
      const key = row.kind === 'total' ? 'total' : `slot${row.slot}`;
      if (!groups.has(key)) groups.set(key, { kind: row.kind, slot: row.slot, cells: columns.map(() => new Map()) });
      const g = groups.get(key);
      if (!row.gramsRaw || !gramsUsable) continue;
      const gt = row.gramsRaw.filter((t) => /\d/.test(t));
      if (gt.length !== nCols) continue;              // column shift: this variant casts no vote
      gt.forEach((t, i) => gramCandidates(t).forEach((v, k) => {
        const m = g.cells[i];
        m.set(v, (m.get(v) || 0) + (k === 0 ? 1 : 0.9));
      }));
    }
  }

  const fields = {};
  const rowChecks = [];
  const slots = [];
  let totalRow = null;
  const keys = [...groups.keys()].sort((a, b) => (a === 'total') - (b === 'total') || groups.get(a).slot - groups.get(b).slot);
  for (const key of keys) {
    const g = groups.get(key);
    const sol = solveRow(g.cells);
    const row = {};
    columns.forEach((c, i) => {
      const v = sol.combo[i];
      const support = v === null ? 0 : g.cells[i].get(v) / nVar;
      row[c] = field(v, gramConfidence(v, sol.ok, support), v === null ? 'not read' : sol.ok ? 'row sum closes' : 'row sum does not close');
      fields[`${key}.${c}`] = row[c];
    });
    rowChecks.push({ id: `row-${key}`, pass: sol.combo.every((v) => v !== null) ? sol.ok : null, message: `${key === 'total' ? 'Total row' : `Slot ${g.slot}`}: Model + Support + Purged + Tower = Total` });
    if (g.kind === 'total') totalRow = row;
    else slots.push({ slot: g.slot, grams: row.Total || blankField() });
  }
  slots.sort((a, b) => a.slot - b.slot);

  const totalGrams = totalRow?.Total || blankField();
  fields['total.Total'] = totalGrams;
  const pick = (c) => (totalRow && totalRow[c]) || (header && !header.includes(c)
    ? { ...field(null, 'high', 'column not shown in this screenshot'), absent: true }
    : blankField());
  const breakdown = { model: pick('Model'), support: pick('Support'), purged: pick('Purged'), tower: pick('Tower') };
  ['Model', 'Support', 'Purged', 'Tower'].forEach((c) => { fields[`total.${c}`] = breakdown[c.toLowerCase()]; });

  // Column check (slots vs Total row) only lowers trust: a failing column turns 'high' → 'medium'.
  if (totalRow && slots.length) {
    columns.slice(0, -1).forEach((c) => {
      const vals = keys.filter((k) => k !== 'total').map((k) => fields[`${k}.${c}`]?.value);
      const tot = totalRow[c]?.value;
      if (tot == null || vals.some((v) => v == null)) return;
      const ok = Math.abs(vals.reduce((a, v) => a + Math.round(v * 100), 0) - Math.round(tot * 100)) <= Math.round(SLOT_SUM_TOL_G * 100);
      rowChecks.push({ id: `column-${c}`, pass: ok, message: `${c}: slots add up to the Total row` });
      if (!ok && totalRow[c].confidence === 'high') { totalRow[c].confidence = 'medium'; totalRow[c].why = 'column sum does not match'; }
    });
  }

  const { plates, totalTime } = solveTimes(parsed, nVar);
  plates.forEach((p) => { fields[`plate${p.plate}.time`] = p.time; });
  fields['time.total'] = totalTime;

  const formChecks = () => checkConsistency({
    slotGrams: slots.map((s) => s.grams.value),
    totalGrams: totalGrams.value,
    plateSeconds: plates.map((p) => p.time.seconds),
    totalSeconds: totalTime.seconds,
  });
  let checks = [...formChecks(), ...rowChecks];
  // REQ-009 slot-sum failure: the Total grams cannot be trusted as 'high'.
  // A gram value whose own row does not close AND that breaks the slot sum is blanked (never a
  // silent wrong number, OCR_SPEC §9 JPEG case), even if several variants agreed on it.
  const gramsCheck = checks.find((c) => c.id === 'grams-sum');
  if (gramsCheck.pass === false) {
    for (const f of [totalGrams, ...slots.map((s) => s.grams)]) {
      if (f.confidence === 'high') { f.confidence = 'medium'; f.why = 'slots do not add up to the total'; }
      else if (f.confidence === 'medium' && f.why === 'row sum does not close') {
        Object.assign(f, { value: null, confidence: 'low', missing: true, why: 'row sum and slot sum do not close' });
      }
    }
    checks = [...formChecks(), ...rowChecks]; // the checks describe what the form will show
  }

  const notes = [];
  if (!parsed.some((p) => p.sawTimeSection)) notes.push('Image ends early: the time section is missing.');
  if (!header) notes.push('Table header not found.');

  const anyRead = Object.values(fields).some((f) => f.value !== null);
  if (!anyRead) {
    return blankExtraction('unreadable', UNREADABLE_MESSAGE, { notes });
  }

  // The form always shows at least one slot and one plate row.
  const outSlots = slots.length ? slots : [{ slot: 1, grams: blankField() }];
  if (!slots.length) fields['slot1.Total'] = outSlots[0].grams;
  const outPlates = plates.length ? plates : [{ plate: 1, time: blankTime() }];
  if (!plates.length) fields['plate1.time'] = outPlates[0].time;

  const formKeys = [
    ...outSlots.map((s) => `slot${s.slot}.Total`), 'total.Total',
    ...outPlates.map((p) => `plate${p.plate}.time`), 'time.total',
  ];
  const missing = formKeys.filter((k) => fields[k].missing);
  const uncertain = Object.keys(fields).filter((k) => fields[k].confidence === 'medium');
  const status = missing.length ? 'partial' : 'ok';
  return {
    status,
    message: missing.length ? `Some values couldn't be read. Type the ${missing.length} empty value(s) marked in red.` : null,
    slots: outSlots, totalGrams, breakdown, plates: outPlates, totalTime, fields, checks,
    missing, uncertain, notes, image: null, timings: null,
  };
}
