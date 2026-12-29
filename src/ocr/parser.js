// Layout parser for the slicer "slice summary" panel (OCR_SPEC §4–5). Pure JS.
// Input: the OCR text of one preprocessing variant. Output: raw rows/times for voting.

export const COLS_KNOWN = ['Model', 'Support', 'Purged', 'Tower', 'Total'];

/**
 * Grams token → candidate numbers (OCR_SPEC §5). Every value has exactly 2 decimals; Tesseract
 * often drops the '.' and reads the unit 'g' as '9' or '¢', so the decimal is placed here.
 */
export function gramCandidates(tok) {
  const t = String(tok).replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  const hasUnit = /[g¢]\W*$/.test(t);
  const digits = t.replace(/[^0-9]/g, '');
  if (digits.length < 3) return [];                 // "0.00" is the shortest valid value
  const c = [+(`${digits.slice(0, -2)}.${digits.slice(-2)}`)];
  if (!hasUnit && /9$/.test(digits) && digits.length >= 4) {
    c.push(+(`${digits.slice(0, -3)}.${digits.slice(-3, -1)}`)); // 'g' read as '9'
  }
  return [...new Set(c)];
}

const tokens = (line) => line.trim().split(/\s+/).filter(Boolean);
/**
 * Table tokens: a unit Tesseract split off its number ("133.69 m", "398.73 ¢g") is glued back
 * on, so a spaced cell still counts as one meters/grams token. Only after a token with ≥2
 * digits, so swatch junk next to a slot number ("m 1") is never glued.
 */
const tableTokens = (line) => tokens(line).reduce((acc, t) => {
  if (/^[mMg¢]{1,2}$/.test(t) && acc.length && /\d.*\d/.test(acc[acc.length - 1]) && !/[mMg¢]$/.test(acc[acc.length - 1])) {
    acc[acc.length - 1] += t;
  } else acc.push(t);
  return acc;
}, []);
const isGramsLine = (toks) => toks.length >= 2
  && toks.filter((t) => /\d/.test(t)).length >= toks.length - 1
  && !toks.some((t) => /^[0-9.]+[mM]$/.test(t));
const isMeterTok = (t) => /[mM]$/.test(t) && /\d/.test(t);
/** A grams cell read on the same line as its meters: unit 'g' (or its misreads '¢', '9') at the end. */
const isSameLineGramTok = (t) => /\d/.test(t) && !isMeterTok(t) && /[g¢9]\W*$/.test(t);
/**
 * Same-line cells ("32.74 m   99.21 g", sample-06): after the row label the tokens alternate
 * meters, grams, meters, grams… Returns { grams, meters } tokens, or null when the line is not
 * exactly that shape. A two-line table's meters line usually fails it, but not always: in a 2- or
 * 4-column table "1 32.74 m 33.19" (last 'm' lost, value ending in 9) does qualify. That is
 * harmless: extract.js drops a row whose grams count is not the column count, and the real
 * grams line under it falls through as an orphan.
 */
function sameLineGrams(toks) {
  const first = toks.findIndex(isMeterTok);
  if (first < 0) return null;
  const data = toks.slice(first);
  if (data.length < 2 || data.length % 2) return null;
  for (let i = 0; i < data.length; i += 2) {
    if (!isMeterTok(data[i]) || !isSameLineGramTok(data[i + 1])) return null;
  }
  return { grams: data.filter((_, i) => i % 2 === 1), meters: data.filter((_, i) => i % 2 === 0) };
}
const lastTimeToken = (s) => tokens(s).filter((t) => /\d/.test(t)).pop() ?? null;

/**
 * Slot numbers sit behind a colour swatch and are often lost ("LI)", "[J") or misread ("m3" for
 * 8). Rows are listed in ascending slot order, so: keep the longest chain of read numbers that
 * can be in order (each step at least as large as the rows between), drop read numbers outside
 * it, and fill unread rows only where the chain forces the number (a run of k unread rows between
 * slots a and a+k+1, or before slot k+1 at the top). Several equally long chains → nothing is
 * changed (no guessing). Mutates and returns `slotRows`.
 * @param {Array<{slot:number|null}>} slotRows slot rows of one variant, in text order
 */
export function fixSlotNumbers(slotRows) {
  const known = slotRows.map((r, i) => ({ i, v: r.slot })).filter((k) => k.v != null && k.v >= 1 && k.v >= k.i + 1);
  if (!known.length) return slotRows;
  const len = known.map(() => 1), ways = known.map(() => 1), prev = known.map(() => -1);
  known.forEach((b, j) => {
    for (let a = 0; a < j; a++) {
      if (known[a].v - known[a].i > b.v - b.i) continue; // b.v - a.v >= b.i - a.i
      if (len[a] + 1 > len[j]) { len[j] = len[a] + 1; ways[j] = ways[a]; prev[j] = a; }
      else if (len[a] + 1 === len[j]) ways[j] += ways[a];
    }
  });
  const max = Math.max(...len);
  const ends = known.map((_, j) => j).filter((j) => len[j] === max);
  if (ends.reduce((s, j) => s + ways[j], 0) !== 1) return slotRows;
  const chain = new Set();
  for (let j = ends[0]; j >= 0; j = prev[j]) chain.add(known[j].i);
  slotRows.forEach((r, i) => { if (!chain.has(i)) r.slot = null; });
  const anchors = [{ i: -1, v: 0 }, ...[...chain].sort((a, b) => a - b).map((i) => ({ i, v: slotRows[i].slot }))];
  for (let k = 1; k < anchors.length; k++) {
    const a = anchors[k - 1], b = anchors[k];
    if (b.v - a.v === b.i - a.i) for (let i = a.i + 1; i < b.i; i++) slotRows[i].slot = a.v + (i - a.i);
  }
  return slotRows;
}

/**
 * @param {string} text OCR text of one variant
 * A grams line with no meters line above it (Tesseract drops the line right under the header
 * rule in single-slot screenshots, sample-04) is kept as kind 'orphan'; extract.js attaches it
 * to a row by value, or to slot 1 when the table shows a single row.
 * @returns {{ columns: string[]|null, rows: Array<{kind:'slot'|'total'|'orphan', slot:number|null, gramsRaw:string[]|null}>,
 *             times: { plates: Array<{plate:number, raw:string|null}>, total: string|null }, sawTimeSection: boolean, sawTotalCost: boolean,
 *             layout: { sameLine: number, twoLine: number } }}
 *   Rows read from same-line cells carry `sameLine: true`. `layout` counts the table rows read in
 *   each layout (two-line: meters line, then a grams line under it).
 */
export function parseText(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out = { columns: null, rows: [], times: { plates: [], total: null }, sawTimeSection: false, sawTotalCost: false, layout: { sameLine: 0, twoLine: 0 } };
  let pendingRow = null, inTime = false, inTable = false;
  for (const line of lines) {
    const toks = tableTokens(line);
    // Header row: "Filament" plus at least one known column name ("Filament  Model" in sample-06).
    if (/filament/i.test(line) && toks.some((t) => COLS_KNOWN.some((c) => c.toLowerCase() === t.toLowerCase()))) {
      out.columns = toks.filter((t) => COLS_KNOWN.some((c) => c.toLowerCase() === t.toLowerCase()))
        .map((t) => COLS_KNOWN.find((c) => c.toLowerCase() === t.toLowerCase()));
      inTable = true;
      continue;
    }
    if (/time\s*estimation/i.test(line)) { inTime = true; out.sawTimeSection = true; pendingRow = null; inTable = false; continue; }
    if (/total\s*cost/i.test(line)) { out.sawTotalCost = true; pendingRow = null; inTable = false; continue; } // REQ-005: ignored
    if (inTime) {
      const pm = /plate\s*([0-9Il]{1,2})\b(.*)$/i.exec(line);
      if (pm) { out.times.plates.push({ plate: parseInt(pm[1].replace(/[Il]/g, '1'), 10), raw: lastTimeToken(pm[2]) }); continue; }
      const tm = /^total\b(.*)$/i.exec(line);
      if (tm) out.times.total = lastTimeToken(tm[1]);
      continue;
    }
    // A meters line (slot N or Total). Meters never become field values (REQ-008).
    const meterToks = toks.filter(isMeterTok);
    const sameLine = meterToks.length ? sameLineGrams(toks) : null;
    if (meterToks.length >= 2 || sameLine) {
      const isTotal = /^total\b/i.test(line);
      let slot = null;
      if (!isTotal) {
        const lead = line.slice(0, Math.max(0, line.indexOf(meterToks[0].replace(/[mM]+$/, '')))).replace(/[Il|](?=\s*$)/, '1');
        const sm = /(?:^|[^0-9])(\d{1,2})\s*$/.exec(lead);
        slot = sm ? parseInt(sm[1], 10) : null;
      }
      if (sameLine) {
        // metersRaw is kept for extract.js's grams-per-metre plausibility check only; meters
        // never become a field value (REQ-008).
        out.rows.push({ kind: isTotal ? 'total' : 'slot', slot, gramsRaw: sameLine.grams, metersRaw: sameLine.meters, sameLine: true });
        out.layout.sameLine++;
        pendingRow = null;
        continue;
      }
      pendingRow = { kind: isTotal ? 'total' : 'slot', slot, gramsRaw: null };
      out.rows.push(pendingRow);
      continue;
    }
    if (!isGramsLine(toks)) continue;
    if (pendingRow && !pendingRow.gramsRaw) {
      pendingRow.gramsRaw = toks;
      out.layout.twoLine++;
      pendingRow = null;
    } else if (inTable) {
      out.rows.push({ kind: 'orphan', slot: null, gramsRaw: toks });
    }
  }
  fixSlotNumbers(out.rows.filter((r) => r.kind === 'slot'));
  return out;
}
