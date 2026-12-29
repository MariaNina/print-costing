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
const lastTimeToken = (s) => tokens(s).filter((t) => /\d/.test(t)).pop() ?? null;

/**
 * @param {string} text OCR text of one variant
 * A grams line with no meters line above it (Tesseract drops the line right under the header
 * rule in single-slot screenshots, sample-04) is kept as kind 'orphan'; extract.js attaches it
 * to a row by value, or to slot 1 when the table shows a single row.
 * @returns {{ columns: string[]|null, rows: Array<{kind:'slot'|'total'|'orphan', slot:number|null, gramsRaw:string[]|null}>,
 *             times: { plates: Array<{plate:number, raw:string|null}>, total: string|null }, sawTimeSection: boolean, sawTotalCost: boolean }}
 */
export function parseText(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out = { columns: null, rows: [], times: { plates: [], total: null }, sawTimeSection: false, sawTotalCost: false };
  let pendingRow = null, inTime = false, inTable = false;
  for (const line of lines) {
    const toks = tableTokens(line);
    if (/filament/i.test(line) && /total/i.test(line)) {               // header row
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
    // A meters line (slot N or Total). Meters are never turned into numbers (REQ-008).
    const meterToks = toks.filter((t) => /[mM]$/.test(t) && /\d/.test(t));
    if (meterToks.length >= 2) {
      const isTotal = /^total\b/i.test(line);
      let slot = null;
      if (!isTotal) {
        const lead = line.slice(0, Math.max(0, line.indexOf(meterToks[0].replace(/[mM]+$/, '')))).replace(/[Il|](?=\s*$)/, '1');
        const sm = /(?:^|[^0-9])(\d{1,2})\s*$/.exec(lead);
        slot = sm ? parseInt(sm[1], 10) : null;
      }
      pendingRow = { kind: isTotal ? 'total' : 'slot', slot, gramsRaw: null };
      out.rows.push(pendingRow);
      continue;
    }
    if (!isGramsLine(toks)) continue;
    if (pendingRow && !pendingRow.gramsRaw) {
      pendingRow.gramsRaw = toks;
      pendingRow = null;
    } else if (inTable) {
      out.rows.push({ kind: 'orphan', slot: null, gramsRaw: toks });
    }
  }
  return out;
}
