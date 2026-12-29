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
  // `closing[i]` = the set of values cell i takes across ALL closing combos: more than one means
  // the arithmetic cannot pick the reading (e.g. a single slot and its Total row, which always
  // agree with each other).
  const lists = capCandidates(cells.map((m) => (m.size ? [...m.keys()] : [null])), (i, v) => (v === null ? 0 : cells[i].get(v)));
  let best = null;
  const closing = cells.map(() => new Set());
  for (const combo of cartesian(lists)) {
    const votes = combo.reduce((s, v, i) => s + (v === null ? 0 : cells[i].get(v)), 0);
    let ok = false;
    if (combo.length >= 2 && combo.every((v) => v !== null)) {
      const comp = combo.slice(0, -1).reduce((a, b) => a + Math.round(b * 100), 0);
      ok = Math.abs(comp - Math.round(combo[combo.length - 1] * 100)) <= Math.round(ROW_SUM_TOL_G * 100);
    }
    if (ok) combo.forEach((v, i) => closing[i].add(v));
    const score = (ok ? 1000 : 0) + votes;
    if (!best || score > best.score) best = { combo, ok, score };
  }
  return { ...best, ambiguous: closing.map((set) => set.size > 1) };
}

/**
 * Grams per metre of 1.75 mm filament: PLA ≈ 2.98, PETG ≈ 3.05, ABS ≈ 2.50, ASA ≈ 2.57, nylon
 * ≈ 2.74. Only same-line cells carry their meters next to the grams; a ratio outside this band
 * (a dropped or doubled decimal: "99.219" read as 992.19 g for 32.74 m = 30 g/m) is never
 * 'high'. Exotic filaments (metal-filled, 2.85 mm) fall outside too and are shown amber: safe.
 */
export const GRAMS_PER_M = { min: 2.4, max: 3.4 };
const MIN_RATIO_METERS = 1; // under 1 m the 2-decimal rounding makes the ratio meaningless
const metersValue = (tok) => {
  const d = String(tok).replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/[^0-9]/g, '');
  return d.length >= 3 ? +(`${d.slice(0, -2)}.${d.slice(-2)}`) : null;
};
/** true / false when the grams-per-metre ratio is (im)plausible, null when it cannot be told. */
function ratioPlausible(grams, meters) {
  if (grams == null || meters == null || meters < MIN_RATIO_METERS) return null;
  const r = grams / meters;
  return r >= GRAMS_PER_M.min && r <= GRAMS_PER_M.max;
}
const topKey = (m) => [...m.entries()].reduce((b, e) => (!b || e[1] > b[1] ? e : b), null)?.[0] ?? null;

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
      // An ambiguous reading ("1Th20m": 1h20m or 11h20m) splits its one vote across its
      // readings, so on its own it never reaches 'high'; other variants or the plate sum decide.
      const opts = p.valid ? [p] : p.ambiguous ? p.candidates : [];
      for (const o of opts) {
        const prev = m.get(o.normalized);
        m.set(o.normalized, { seconds: o.seconds, votes: (prev?.votes || 0) + 1 / opts.length, clean: Boolean(prev?.clean || p.valid) });
      }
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
  const sumCloses = (combo) => {
    if (!plateNums.length || combo.some((k) => k === null)) return false;
    const sum = combo.slice(0, -1).reduce((a, k, i) => a + maps[i].get(k).seconds, 0);
    return Math.abs(sum - maps[maps.length - 1].get(combo[combo.length - 1]).seconds) <= TIME_TOL_S * plateNums.length;
  };
  let best = null;
  for (const combo of cartesian(lists)) {
    const votes = combo.reduce((s, k, i) => s + (k === null ? 0 : maps[i].get(k).votes), 0);
    const ok = sumCloses(combo);
    const score = (ok ? 1000 : 0) + votes;
    if (!best || score > best.score) best = { combo, ok, score };
  }
  // A key that only ambiguous readings back is kept (amber) only when the plate sum picks it out:
  // if another reading in the same cell also closes the sum, the cell stays blank.
  const unique = (i) => lists[i].every((k) => k === best.combo[i] || !sumCloses(best.combo.map((x, j) => (j === i ? k : x))));
  const conf = (k, m, i) => {
    if (k === null) return 'low';
    const support = m.get(k).votes / nVar;
    if (!m.get(k).clean) return best.ok && unique(i) ? 'medium' : 'low';
    if (best.ok) return support >= 0.5 ? 'high' : 'medium';
    return support >= 0.5 ? 'medium' : 'low'; // stricter than OCR_SPEC §6: a lone unchecked reading is blanked
  };
  const mk = (k, m, i) => {
    const c = conf(k, m, i);
    const why = k !== null && !m.get(k).clean
      ? (c === 'low' ? 'unclear reading (OCR glyph could be a digit or junk)' : 'unclear reading: the plate sum picks this one')
      : best.ok ? 'plate times add up to the total' : 'plate times could not be checked against the total';
    const seconds = k === null ? null : m.get(k).seconds;
    return { ...field(k, c, k === null ? 'not read' : why), hours: c === 'low' ? null : seconds / 3600, seconds: c === 'low' ? null : seconds };
  };
  const plates = plateNums.map((n, i) => ({ plate: n, time: mk(best.combo[i], plateMaps[i], i) }));
  const totalTime = mk(best.combo[best.combo.length - 1], totalMap, maps.length - 1);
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
  // The header with the most columns wins (one variant may drop a column name; first on a tie).
  const header = parsed.map((p) => p.columns).filter((c) => c && c.length)
    .reduce((best, c) => (!best || c.length > best.length ? c : best), null);
  // Single-column table ("Filament | Model", sample-06): the only column is also the Total
  // column. Trusted only when it is named Total, or when every row was read with same-line cells
  // ("32.74 m  99.21 g"): a multi-column screenshot whose right side was cropped off shows
  // two-line cells (meters line, grams line), so its first column is never taken as the Total.
  const sameLineSeen = parsed.some((p) => p.layout.sameLine > 0);
  const twoLineSeen = parsed.some((p) => p.layout.twoLine > 0);
  const singleCol = Boolean(header && header.length === 1 && (header[0] === 'Total' || (sameLineSeen && !twoLineSeen)));
  const aliasCol = singleCol && header[0] !== 'Total' ? header[0] : null; // e.g. 'Model' = 'Total'
  const columns = singleCol ? ['Total'] : header || COLS_KNOWN;
  // Without a Total column at the end (e.g. right side cropped) no gram value can be trusted.
  const gramsUsable = columns[columns.length - 1] === 'Total' && (columns.length >= 2 || singleCol);
  const nCols = columns.length;

  const groups = new Map();
  // Grams tokens of a row → candidate lists per column, or null when this variant casts no vote.
  const cellCandidates = (row) => {
    if (!row.gramsRaw || !gramsUsable) return null;
    const gt = row.gramsRaw.filter((t) => /\d/.test(t));
    if (gt.length !== nCols) return null;            // column shift: this variant casts no vote
    return gt.map((t) => gramCandidates(t));
  };
  const vote = (g, cands) => cands.forEach((list, i) => list.forEach((v, k) => {
    const m = g.cells[i];
    m.set(v, (m.get(v) || 0) + (k === 0 ? 1 : 0.9));
  }));
  const groupFor = (key, kind, slot) => {
    if (!groups.has(key)) groups.set(key, { kind, slot, cells: columns.map(() => new Map()), meters: columns.map(() => new Map()) });
    return groups.get(key);
  };
  const orphansByVariant = [];
  // Per variant: the slot rows that came with a grams line (a leftover orphan never joins those).
  const slotsWithGrams = [];
  for (const p of parsed) {
    const orphans = [];
    const withGrams = new Set();
    for (const row of p.rows) {
      if (row.kind === 'orphan') { const c = cellCandidates(row); if (c) orphans.push(c); continue; }
      if (row.kind === 'slot' && (row.slot === null || row.slot < 1)) continue;
      if (row.kind === 'slot' && row.gramsRaw) withGrams.add(row.slot);
      const g = groupFor(row.kind === 'total' ? 'total' : `slot${row.slot}`, row.kind, row.slot);
      const cands = cellCandidates(row);
      if (cands) vote(g, cands);
      if (cands && row.metersRaw?.length === nCols) {
        row.metersRaw.forEach((t, i) => { const m = metersValue(t); if (m !== null) g.meters[i].set(m, (g.meters[i].get(m) || 0) + 1); });
      }
    }
    orphansByVariant.push(orphans);
    slotsWithGrams.push(withGrams);
  }
  // Orphan grams lines (meters line not read): attach by value to the one row whose Total cell
  // already holds one of the orphan's Total candidates. With no Total row, at most one slot
  // row in the whole table and a "Total cost:" line (the table really ended: single-filament
  // layout), the leftover orphan (≤1 per variant) is that single slot's grams — but only in a
  // variant where that slot row has no grams line of its own. Otherwise, in a multi-filament
  // screenshot that lost its Total row, one slot's grams could be voted into another slot.
  const named = [...groups.values()];
  const leftovers = orphansByVariant.map((orphans) => orphans.filter((cands) => {
    const hits = named.filter((g) => cands[nCols - 1].some((v) => g.cells[nCols - 1].has(v)));
    if (hits.length !== 1) return true;
    vote(hits[0], cands);
    return false;
  }));
  const notes = [];
  const slotGroups = named.filter((g) => g.kind === 'slot');
  const sawTotalCost = parsed.some((p) => p.sawTotalCost);
  // A grams line left over that no row could take is evidence of a slot row we did not read.
  let unplaced = leftovers.some((l) => l.length);
  if (!groups.has('total') && sawTotalCost && slotGroups.length <= 1 && leftovers.every((l) => l.length <= 1)) {
    const slot = slotGroups[0]?.slot ?? 1;
    const usable = leftovers.map((l, i) => (parsed[i].sawTotalCost && !slotsWithGrams[i].has(slot) ? l : []));
    if (usable.some((l) => l.length)) {
      const g = slotGroups[0] || groupFor('slot1', 'slot', 1);
      if (!slotGroups.length) notes.push('Filament slot number not read; assumed slot 1.');
      usable.forEach((l) => l.forEach((cands) => vote(g, cands)));
      unplaced = usable.some((l, i) => l.length !== leftovers[i].length);
    }
  }

  const fields = {};
  const rowChecks = [];
  const slots = [];
  let totalRow = null;
  const keys = [...groups.keys()].sort((a, b) => (a === 'total') - (b === 'total') || groups.get(a).slot - groups.get(b).slot);
  // Same-line cells: a gram reading whose grams-per-metre ratio is implausible is dropped when
  // another reading of the same cell is plausible ("99.219" → 99.21, not 992.19, for 32.74 m).
  const metersAt = (g, i) => topKey(g.meters[i]);
  for (const g of groups.values()) {
    g.cells = g.cells.map((m, i) => {
      const verdict = [...m.keys()].map((v) => ratioPlausible(v, metersAt(g, i)));
      return verdict.some((x) => x === true) ? new Map([...m].filter((_, k) => verdict[k] !== false)) : m;
    });
  }
  const slotKeys = keys.filter((k) => k !== 'total');
  // Single column: a row has nothing to add up, so the check is the column instead — the slots
  // solved together with the Total row (slot1 + slot2 + … = Total), same scoring as solveRow.
  let colSol = null;
  if (singleCol && keys.length) {
    colSol = solveRow(keys.map((k) => groups.get(k).cells[0]));
    if (!groups.has('total')) colSol.ok = false; // no Total row: nothing confirms the slots
    rowChecks.push({ id: 'column-Total', pass: groups.has('total') && colSol.combo.every((v) => v !== null) ? colSol.ok : null, message: 'Total: slots add up to the Total row' });
  }
  // A single slot and its Total row show the same number in the same font, so a misread repeats
  // on both lines and "slot = Total" closes trivially. That is only trusted ('high') when the
  // grams-per-metre ratio of both cells is plausible too; otherwise the column is amber at best.
  const singleSlotUnconfirmed = colSol && slotKeys.length < 2 && !keys.every((k) => ratioPlausible(colSol.combo[keys.indexOf(k)], metersAt(groups.get(k), 0)) === true);
  for (const [ki, key] of keys.entries()) {
    const g = groups.get(key);
    const sol = colSol ? { combo: [colSol.combo[ki]], ok: colSol.ok, ambiguous: [colSol.ambiguous[ki]] } : solveRow(g.cells);
    const okWhy = colSol ? 'slots add up to the Total row' : 'row sum closes';
    const badWhy = colSol ? 'slots could not be checked against the Total row' : 'row sum does not close';
    const row = {};
    columns.forEach((c, i) => {
      const v = sol.combo[i];
      const support = v === null ? 0 : g.cells[i].get(v) / nVar;
      if (colSol && sol.ok && sol.ambiguous[i]) {
        // Two readings both close the column (same rule as solveTimes' unique()): blank, never a guess.
        row[c] = field(v, 'low', 'two readings both add up to the Total row');
      } else {
        row[c] = field(v, gramConfidence(v, sol.ok, support), v === null ? 'not read' : sol.ok ? okWhy : badWhy);
        if (row[c].confidence === 'high' && ratioPlausible(v, metersAt(g, i)) === false) {
          row[c].confidence = 'medium'; row[c].why = 'grams per metre out of range for filament';
        } else if (row[c].confidence === 'high' && singleSlotUnconfirmed) {
          row[c].confidence = 'medium'; row[c].why = 'one slot: only its Total row confirms it';
        }
      }
      fields[`${key}.${c}`] = row[c];
    });
    if (aliasCol) { row[aliasCol] = row.Total; fields[`${key}.${aliasCol}`] = row.Total; }
    if (!row.Total) { row.Total = blankField('no Total column in the screenshot'); fields[`${key}.Total`] = row.Total; }
    if (!colSol) rowChecks.push({ id: `row-${key}`, pass: sol.combo.every((v) => v !== null) ? sol.ok : null, message: `${key === 'total' ? 'Total row' : `Slot ${g.slot}`}: ${columns.slice(0, -1).join(' + ')} = Total` });
    if (g.kind === 'total') totalRow = row;
    else slots.push({ slot: g.slot, grams: row.Total || blankField() });
  }
  slots.sort((a, b) => a.slot - b.slot);

  // No Total row (single-filament screenshots show "Total cost:" right under the slot): the
  // totals are the slot's values, shown amber ('medium', "check") and marked derived — never
  // 'high' because nothing on screen confirms them. Only for exactly one slot and a "Total cost:"
  // line: multi-filament screenshots always show a Total row, so 2+ slots without one means the
  // row was lost or cropped and a whole slot row may be gone too; the Total stays blank (red).
  // The same when a grams line was left unplaced (its slot row's meters line was not read).
  const derive = (c) => {
    const vals = slots.map((s) => fields[`slot${s.slot}.${c}`]);
    if (!vals.length || vals.some((f) => !f || f.value === null)) return blankField('no Total row and a slot value is missing');
    const sum = vals.reduce((a, f) => a + Math.round(f.value * 100), 0) / 100;
    return { ...field(sum, 'medium', 'no Total row: taken from the only slot'), derived: true };
  };
  const derived = !totalRow && slots.length === 1 && sawTotalCost && !unplaced && gramsUsable;
  if (derived) notes.push('No Total row in the screenshot: totals are the slot sums.');
  const totalGrams = totalRow?.Total || (derived ? derive('Total') : blankField());
  fields['total.Total'] = totalGrams;
  // A column is "absent" only when the header is whole (ends with Total, or a trusted single
  // column); a header cut off on the right says nothing about the columns past the cut.
  const pick = (c) => (totalRow && totalRow[c]) || (header && gramsUsable && !header.includes(c)
    ? { ...field(null, 'high', 'column not shown in this screenshot'), absent: true }
    : derived ? derive(c) : blankField());
  const breakdown = { model: pick('Model'), support: pick('Support'), purged: pick('Purged'), tower: pick('Tower') };
  if (aliasCol && !totalRow && derived) breakdown[aliasCol.toLowerCase()] = totalGrams; // same column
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
