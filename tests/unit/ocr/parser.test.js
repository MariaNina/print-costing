import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseText, gramCandidates, fixSlotNumbers } from '../../../src/ocr/parser.js';
import { extractFromTexts, capCandidates, MAX_COMBOS } from '../../../src/ocr/extract.js';
import { EXPECTED } from '../../fixtures/ocr/expected.js';

const VARS = ['up2_gray_inv_norm', 'up3_gray_inv', 'up3_gray_inv_thr150'];
const texts = (n) => VARS.map((v) => readFileSync(new URL(`../../fixtures/ocr/text/sample-${n}.${v}.txt`, import.meta.url), 'utf8'));
const same = (got, exp) => (typeof exp === 'number' ? got != null && Math.abs(got - exp) < 0.005 : got === exp);

const CLEAN = `Filament Model Support Purged Tower Total
1 61.11m 4.56m 0.05m 0.29m 66.01m
185.21g 13.81g 0.14g 0.88g 200.04g
2 0.71m 0.00m 0.23m 0.01m 0.96m
2.15g 0.00g 0.71g 0.04g 2.90g
Total 61.82m 4.56m 0.28m 0.30m 66.96m
187.37g 13.81g 0.84g 0.92g 202.94g
Total cost: 3.24
Time Estimation
Plate 1 4h15m
Plate 2 4h10m
Total 8h25m`;

describe('gramCandidates (OCR_SPEC §5)', () => {
  it.each([
    ['185219', [1852.19, 185.21]], ['1381g', [13.81]], ['200.049', [2000.49, 200.04]], ['6629¢g', [66.29]],
    ['715%9g', [71.59]], ['O14g', [0.14]], ['l381g', [13.81]], ['200.04', [200.04]],
  ])('%s → %j', (tok, exp) => expect(gramCandidates(tok)).toEqual(exp));
  it.each(['09m', 'g', '12', ''])('%s → no candidate', (tok) => expect(gramCandidates(tok)).toEqual([]));
});

describe('parseText', () => {
  it('reads header, rows, slot numbers and times; ignores Total cost (TC-053)', () => {
    const p = parseText(CLEAN);
    expect(p.columns).toEqual(['Model', 'Support', 'Purged', 'Tower', 'Total']);
    expect(p.rows.map((r) => [r.kind, r.slot])).toEqual([['slot', 1], ['slot', 2], ['total', null]]);
    expect(p.times).toEqual({ plates: [{ plate: 1, raw: '4h15m' }, { plate: 2, raw: '4h10m' }], total: '8h25m' });
    expect(p.sawTotalCost).toBe(true);
  });
  it('slot numbers behind swatch junk (m2, | 2, un 2)', () => {
    for (const lead of ['m2', '| 2', 'un 2', '2']) {
      expect(parseText(`${lead}   071m 000m 023m 001m 09m\n215g 000g 071g 004g 290g`).rows[0].slot).toBe(2);
    }
  });
});

describe('extractFromTexts on recorded OCR text of the 3 samples', () => {
  it.each(['01', '02', '03', '04', '05', '06'])('sample-%s: every expected value', (n) => {
    const r = extractFromTexts(texts(n));
    for (const [k, exp] of Object.entries(EXPECTED[`sample-${n}.png`])) expect(same(r.fields[k]?.value ?? null, exp), k).toBe(true);
    expect(r.status).toBe('ok');
  });
  it('sample-02 keeps slot 3 (no invented slot 2)', () => {
    expect(extractFromTexts(texts('02')).slots.map((s) => s.slot)).toEqual([1, 3]);
  });
  it('sample-03 total time: tie between 3h3m and 3h30m broken by the plate sum → 3h30m, amber', () => {
    const r = extractFromTexts(texts('03'));
    expect(r.totalTime.value).toBe('3h30m');
    expect(r.totalTime.confidence).toBe('medium');
    expect(r.uncertain).toContain('time.total');
  });
  it('clean text → all high, hours exact', () => {
    const r = extractFromTexts([CLEAN]);
    expect(r.totalTime.hours).toBeCloseTo(8 + 25 / 60, 12);
    expect(r.plates.map((p) => p.time.value)).toEqual(['4h15m', '4h10m']);
    expect(Object.values(r.fields).every((f) => f.confidence === 'high')).toBe(true);
  });
});

describe('extractFromTexts negative / edge (AC-006, REQ-005, REQ-008)', () => {
  it('meters changed → grams identical, no meters in output (TC-054)', () => {
    const a = extractFromTexts([CLEAN]);
    const b = extractFromTexts([CLEAN.replace('66.01m', '99.99m')]);
    expect(b.fields).toEqual(a.fields);
    expect(JSON.stringify(b)).not.toMatch(/66\.01|99\.99/);
  });
  it('slicer Total cost never becomes a field (TC-053)', () => {
    const r = extractFromTexts([CLEAN.replace('3.24', '123.45')]);
    expect(JSON.stringify(r.fields)).not.toMatch(/123\.45|3\.24/);
  });
  it('a row that does not add up and has weak agreement is blanked, not guessed', () => {
    const bad = CLEAN.replace('187.37g 13.81g 0.84g 0.92g 202.94g', '187.37g 13.81g 0.84g 0.92g 20.29g');
    const r = extractFromTexts([bad, CLEAN.replace('187.37g 13.81g 0.84g 0.92g 202.94g', '18737g 1381g 084g 092g 2029g')]);
    expect(r.totalGrams.value).toBeNull();
    expect(r.totalGrams.confidence).toBe('low');
    expect(r.missing).toContain('total.Total');
    expect(r.status).toBe('partial');
  });
  it('column count mismatch → that variant gives no vote', () => {
    const r = extractFromTexts([CLEAN.replace('185.21g 13.81g 0.14g 0.88g 200.04g', '185.21g 13.81g 0.14g 200.04g')]);
    expect(r.fields['slot1.Total'].value).toBeNull();
  });
  it('header without Total column (right side cropped) → no grams at all', () => {
    const cropped = CLEAN.split('\n').map((l) => l.split(' ').slice(0, 4).join(' ')).join('\n');
    const r = extractFromTexts([cropped]);
    expect(r.totalGrams.value).toBeNull();
    expect(r.slots.every((s) => s.grams.value === null)).toBe(true);
  });
  it('time section missing → times blank, note added, status partial', () => {
    const r = extractFromTexts([CLEAN.split('Time Estimation')[0]]);
    expect(r.status).toBe('partial');
    expect(r.plates).toEqual([{ plate: 1, time: expect.objectContaining({ value: null, missing: true }) }]);
    expect(r.notes).toContain('Image ends early: the time section is missing.');
  });
  it('invalid times (4h75m) get no vote; plate sum off → times not high', () => {
    expect(extractFromTexts([CLEAN.replace('Plate 1 4h15m', 'Plate 1 4h75m')]).fields['plate1.time'].value).toBeNull();
    const off = extractFromTexts([CLEAN.replace('Plate 2 4h10m', 'Plate 2 4h01m')]);
    expect(off.checks.find((c) => c.id === 'time-sum').pass).toBe(false);
    expect(off.totalTime.confidence).not.toBe('high');
  });
  it('empty / garbage text → unreadable blank form with one slot and one plate (TC-058)', () => {
    for (const t of [[''], ['lorem ipsum\n12 34'], []]) {
      const r = extractFromTexts(t);
      expect(r.status).toBe('unreadable');
      expect(r.slots).toHaveLength(1);
      expect(r.plates).toHaveLength(1);
      expect(Object.values(r.fields).every((f) => f.value === null && f.missing)).toBe(true);
    }
  });
  it('a screenshot without the Support column marks it absent, not missing', () => {
    const noSup = `Filament Model Purged Tower Total
1 61.11m 0.05m 0.29m 61.45m
185.21g 0.14g 0.88g 186.23g
Total 61.11m 0.05m 0.29m 61.45m
185.21g 0.14g 0.88g 186.23g
Time Estimation
Plate 1 4h15m
Total 4h15m`;
    const r = extractFromTexts([noSup]);
    expect(r.totalGrams.value).toBe(186.23);
    expect(r.breakdown.support).toMatchObject({ value: null, absent: true, missing: false });
    expect(r.status).toBe('ok');
  });
});

describe('combination cap (INT-002)', () => {
  it('lists under the cap come back unchanged', () => {
    const lists = [['a', 'b', 'c'], ['x', 'y']];
    expect(capCandidates(lists, () => 1)).toEqual(lists);
  });
  it('trims the least-voted candidates of the longest lists until the product fits', () => {
    const votes = { a: 3, b: 1, c: 2 };
    const lists = Array.from({ length: 20 }, () => ['a', 'b', 'c']); // 3^20 ≈ 3.5e9
    const out = capCandidates(lists, (_i, k) => votes[k]);
    expect(out.reduce((n, l) => n * l.length, 1)).toBeLessThanOrEqual(MAX_COMBOS);
    expect(out.every((l) => l.includes('a'))).toBe(true);
    expect(out.some((l) => l.includes('b'))).toBe(false); // b (fewest votes) goes first
  });
  it('99 plates × 3 disagreeing readings solve fast and keep the agreed total', () => {
    const plates = (k) => Array.from({ length: 99 }, (_, i) => `Plate ${i + 1} ${k}h${(i % 50) + 1}m`).join('\n');
    const text = (k) => `${CLEAN.split('Time Estimation')[0]}Time Estimation\n${plates(k)}\nTotal 8h25m`;
    const t0 = Date.now();
    const r = extractFromTexts([text(1), text(2), text(3)]);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r.plates).toHaveLength(99);
    expect(r.totalTime.value).toBe('8h25m');
  });
});

// sample-04 class: one filament, no Purged/Tower columns, no Total row ("Total cost:" instead).
const SINGLE = `Filament Model Support Total
1 133.32m 0.37m 133.69m
397.62g 1.11g 398.73g
Total cost: 7.97
Time Estimation
Plate 1 4h49m
Plate 2 2h47m
Total 7h36m`;

describe('tables without a Total row or with missing columns', () => {
  it('parses a 3-column header and glues units split off by a space', () => {
    const p = parseText('Filament Model Support Total\nm1  13332 m  037m  133.69 m\n397.62 g 111g 398.73 ¢g\nTotal cost: 7.97');
    expect(p.columns).toEqual(['Model', 'Support', 'Total']);
    expect(p.rows).toEqual([{ kind: 'slot', slot: 1, gramsRaw: ['397.62g', '111g', '398.73¢g'] }]);
    expect(p.sawTotalCost).toBe(true);
  });
  it('keeps a grams line whose meters line was not read as an orphan (table section only)', () => {
    const p = parseText('Filament Model Support Total\n397.629 111g 398.73 g\nTotal cost: 7.97\n12.34g 5.67g 18.01g');
    expect(p.rows).toEqual([{ kind: 'orphan', slot: null, gramsRaw: ['397.629', '111g', '398.73g'] }]);
  });
  it('single slot, no Total row → Total grams and breakdown derived from the slot, amber; Purged/Tower absent', () => {
    const r = extractFromTexts([SINGLE, SINGLE, SINGLE]);
    expect(r.status).toBe('ok');
    expect(r.slots.map((s) => [s.slot, s.grams.value, s.grams.confidence])).toEqual([[1, 398.73, 'high']]);
    expect(r.totalGrams).toMatchObject({ value: 398.73, confidence: 'medium', derived: true, missing: false });
    expect(r.breakdown.model).toMatchObject({ value: 397.62, confidence: 'medium', derived: true });
    expect(r.breakdown.support).toMatchObject({ value: 1.11, confidence: 'medium', derived: true });
    expect(r.breakdown.purged).toMatchObject({ value: null, absent: true, missing: false });
    expect(r.breakdown.tower).toMatchObject({ value: null, absent: true, missing: false });
    expect(r.notes).toContain('No Total row in the screenshot: totals are the slot sums.');
    expect(r.checks.find((c) => c.id === 'row-slot1')).toMatchObject({ pass: true, message: 'Slot 1: Model + Support = Total' });
    expect(r.missing).toEqual([]);
  });
  it('never reads "Total cost:" as grams', () => {
    const r = extractFromTexts([SINGLE]);
    expect(JSON.stringify(r.fields)).not.toMatch(/7\.97/);
    expect(r.totalGrams.value).toBe(398.73);
  });
  it('meters line lost in every variant → the lone grams line is slot 1 (noted)', () => {
    const t = SINGLE.split('\n').filter((l) => !/m$/.test(l) || /Total|Plate/.test(l)).join('\n');
    expect(t).not.toMatch(/133\.32m/);
    const r = extractFromTexts([t, t, t]);
    expect(r.fields['slot1.Total']).toMatchObject({ value: 398.73, confidence: 'high' });
    expect(r.totalGrams).toMatchObject({ value: 398.73, confidence: 'medium', derived: true });
    expect(r.notes).toContain('Filament slot number not read; assumed slot 1.');
  });
  it('orphan grams line joins the row it matches by value in another variant', () => {
    const lost = SINGLE.replace('1 133.32m 0.37m 133.69m\n', '');
    const r = extractFromTexts([SINGLE, lost, lost]);
    expect(r.fields['slot1.Total']).toMatchObject({ value: 398.73, confidence: 'high' });
    expect(r.fields['slot1.Model'].value).toBe(397.62);
    expect(r.notes).not.toContain('Filament slot number not read; assumed slot 1.');
  });
  it('two orphans in one variant of a multi-row table are not guessed into slots', () => {
    const t = 'Filament Model Total\n10.00g 10.00g\n20.00g 20.00g\nTotal cost: 1.00';
    const r = extractFromTexts([t, t, t]);
    expect(r.status).toBe('unreadable');
  });
  it('several slots, no Total row → Total grams and breakdown blank (red): the row was lost or cropped', () => {
    const t = 'Filament Model Support Total\n1 10.00m 1.00m 11.00m\n30.00g 3.00g 33.00g\n3 5.00m 0.00m 5.00m\n15.50g 0.00g 15.50g\nTotal cost: 2.00';
    const r = extractFromTexts([t, t, t]);
    expect(r.slots.map((s) => [s.slot, s.grams.value])).toEqual([[1, 33], [3, 15.5]]);
    expect(r.totalGrams).toMatchObject({ value: null, confidence: 'low', missing: true });
    expect(r.totalGrams.derived).toBeUndefined();
    expect(r.breakdown.model).toMatchObject({ value: null, missing: true });
    expect(r.missing).toContain('total.Total');
    expect(r.notes).not.toContain('No Total row in the screenshot: totals are the slot sums.');
  });
  // Mikasa's repro (PR #13 review): 2 slots, Total row and slot 1's meters line lost in every
  // variant, slot 2's grams line column-shifted in one variant.
  it('two slots, no Total row, slot 1 meters line lost → slot 1 grams never voted into slot 2; Total blank', () => {
    const head = 'Filament Model Support Total\n30.00g 3.00g 33.00g\n2 5.00m 1.00m 6.00m\n';
    const tail = '\nTotal cost: 2.00';
    const ok = `${head}5.50g 1.00g 6.50g${tail}`;
    const shifted = `${head}5.50g 1.00g6.50g${tail}`;
    const r = extractFromTexts([ok, ok, shifted]);
    expect(r.fields['slot2.Total']).toMatchObject({ value: 6.5, confidence: 'high' });
    expect(r.fields['slot2.Model'].value).toBe(5.5);
    expect(r.slots.map((s) => s.slot)).toEqual([2]);
    expect(r.totalGrams).toMatchObject({ value: null, missing: true });
    expect(JSON.stringify(r.fields)).not.toMatch(/"value":33\b/);
  });
  it('lone grams line without a "Total cost:" line (table end not seen) is not guessed into slot 1', () => {
    const t = 'Filament Model Total\n10.00g 10.00g';
    const r = extractFromTexts([t, t, t]);
    expect(r.fields['slot1.Total']?.value ?? null).toBeNull();
    expect(r.totalGrams).toMatchObject({ value: null, missing: true });
  });
  it('no Total row and a slot unreadable → Total grams blank (red), not a partial sum', () => {
    const t = 'Filament Model Total\n1 10.00m 10.00m\n30.00g 30.00g\n2 5.00m 5.00m\nTotal cost: 2.00';
    const r = extractFromTexts([t]);
    expect(r.totalGrams).toMatchObject({ value: null, confidence: 'low', missing: true });
    expect(r.missing).toContain('total.Total');
  });
  it('Model + Total only (Support, Purged, Tower not shown) still solves the row by header', () => {
    const t = 'Filament Model Total\n1 10.00m 10.00m\n30.00g 30.00g\nTotal 10.00m 10.00m\n30.00g 30.00g';
    const r = extractFromTexts([t, t]);
    expect(r.totalGrams).toMatchObject({ value: 30, confidence: 'high' });
    expect(r.totalGrams.derived).toBeUndefined();
    expect(['support', 'purged', 'tower'].every((k) => r.breakdown[k].absent)).toBe(true);
  });
});

describe('slot numbers lost or misread behind the swatch (sample-05)', () => {
  const nums = (arr) => fixSlotNumbers(arr.map((slot) => ({ slot }))).map((r) => r.slot);
  it.each([
    [[1, 2, 3, 4, 5, null, 7, 3, 9], [1, 2, 3, 4, 5, 6, 7, 8, 9]], // sample-05 up3: "[J" and "m3" for 6 and 8
    [[1, 2, 3, 4, null, null, 7, 8, 9], [1, 2, 3, 4, 5, 6, 7, 8, 9]], // "HS", "[I"
    [[null, 2, 3], [1, 2, 3]],
    [[1, 3], [1, 3]], // sample-02: a real gap is kept
    [[1, null, 4], [1, null, 4]], // 2 or 3: not forced, left unread
    [[null, 3], [null, 3]], // 1 or 2
    [[1, 2, null], [1, 2, null]], // the last row is not forced
    [[2, 1], [2, null]], // the 2nd row cannot be slot 1: that number casts no vote
    [[3, 2], [3, 2]], // two equally long chains: nothing changed
  ])('%j → %j', (inp, exp) => expect(nums(inp)).toEqual(exp));

  it('parseText applies it to the meters rows of one variant', () => {
    const t = `Filament Model Support Purged Tower Total
m1 046m 000m 016m 007m 070m
148g 000g 052g 022g 221g
LI) 046m 000m 012m 007m 066m
148g 000g 040g 022g 209g
m3 046m 000m 004m 006m 056m
148g 000g 013g 018g 179g`;
    expect(parseText(t).rows.map((r) => r.slot)).toEqual([1, 2, 3]);
  });

  it('sample-05 recorded text: 9 slots, 7 plates incl. 44m34s, Total cost ignored, all high', () => {
    const r = extractFromTexts(texts('05'));
    expect(r.slots.map((s) => s.slot)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(r.fields['plate3.time']).toMatchObject({ value: '44m34s', seconds: 44 * 60 + 34 });
    expect(Object.values(r.fields).some((f) => f.value === 12.33)).toBe(false);
    expect(Object.entries(r.fields).filter(([, f]) => f.confidence !== 'high').map(([k]) => k)).toEqual([]);
    expect(r.checks.every((c) => c.pass !== false)).toBe(true);
  });
});

describe('ambiguous time readings in the solve ("1Th20m": 1h20m or 11h20m)', () => {
  const T = (p4, total = '12h27m') => `Time Estimation\nPlate 1 4h49m\nPlate 2 2h47m\nPlate 3 3h30m\nPlate 4 ${p4}\nTotal ${total}`;
  it('other variants read it cleanly → their value, high (sample-04 at 3×)', () => {
    const r = extractFromTexts([T('1h20m'), T('1Th20m'), T('1h20m')]);
    expect(r.fields['plate4.time']).toMatchObject({ value: '1h20m', confidence: 'high' });
  });
  it('only the ambiguous reading, plate sum picks one → that value, amber (never high)', () => {
    const r = extractFromTexts([T('1Th20m')]);
    expect(r.fields['plate4.time']).toMatchObject({ value: '1h20m', confidence: 'medium', seconds: 4800 });
    expect(r.fields['plate4.time'].why).toMatch(/unclear/);
  });
  it('only the ambiguous reading, plate sum does not decide → blank (red)', () => {
    const r = extractFromTexts([T('1Th20m', '20h0m')]);
    expect(r.fields['plate4.time']).toMatchObject({ value: null, confidence: 'low', missing: true });
  });
  it('both readings close the sum (wide tolerance) → blank, not a guess', () => {
    // 1h2m vs 1h21m with 30 plates of 0m: tolerance 30 min covers both.
    const plates = Array.from({ length: 29 }, (_, i) => `Plate ${i + 2} 0m`).join('\n');
    const r = extractFromTexts([`Time Estimation\nPlate 1 1h2Tm\n${plates}\nTotal 1h10m`]);
    expect(r.fields['plate1.time']).toMatchObject({ value: null, confidence: 'low' });
  });
});

// sample-06 class: "Filament | Model" only, meters and grams of a cell on ONE line.
const MODEL_ONLY = `Filament Model
1 32.74 m 99.21 g
2 15.76 m 47.78 g
3 8.01 m 24.26 g
Total 56.51 m 171.25 g
Total cost: 2.74
Time Estimation
Plate 1 1h29m
Plate 2 46m18s
Total 2h15m`;

describe('same-line cells ("X m  Y g") and single-column tables', () => {
  it('parses a one-column header and same-line cells (meters dropped, grams kept)', () => {
    const p = parseText(MODEL_ONLY);
    expect(p.columns).toEqual(['Model']);
    expect(p.rows).toEqual([
      { kind: 'slot', slot: 1, gramsRaw: ['99.21g'], metersRaw: ['32.74m'], sameLine: true },
      { kind: 'slot', slot: 2, gramsRaw: ['47.78g'], metersRaw: ['15.76m'], sameLine: true },
      { kind: 'slot', slot: 3, gramsRaw: ['24.26g'], metersRaw: ['8.01m'], sameLine: true },
      { kind: 'total', slot: null, gramsRaw: ['171.25g'], metersRaw: ['56.51m'], sameLine: true },
    ]);
    expect(p.layout).toEqual({ sameLine: 4, twoLine: 0 });
    expect(p.sawTotalCost).toBe(true);
  });
  it('same-line cells with OCR noise: dropped dots, ¢ or 9 for g, swatch junk', () => {
    const p = parseText('Filament   Model\n1   3274m 9921g\nm2   1576 m 47.789\n3  801m 2426¢g\nTotal  5651Tm 171.25¢');
    expect(p.rows.map((r) => [r.kind, r.slot, r.gramsRaw])).toEqual([
      ['slot', 1, ['9921g']], ['slot', 2, ['47.789']], ['slot', 3, ['2426¢g']], ['total', null, ['171.25¢']],
    ]);
  });
  it('same-line cells across several columns', () => {
    const t = 'Filament Model Support Total\n1 10.00m 30.00g 1.00m 3.00g 11.00m 33.00g';
    expect(parseText(t).rows).toEqual([{ kind: 'slot', slot: 1, gramsRaw: ['30.00g', '3.00g', '33.00g'], metersRaw: ['10.00m', '1.00m', '11.00m'], sameLine: true }]);
    expect(extractFromTexts([t, t]).fields['slot1.Total']).toMatchObject({ value: 33, confidence: 'high' });
  });
  it('a two-line meters line is never read as same-line cells', () => {
    expect(parseText('1 61.11m 4.56m 0.05m 0.29m 66.01m').rows[0]).toEqual({ kind: 'slot', slot: 1, gramsRaw: null });
    expect(parseText('1 61.11m 4.56 0.05m 0.29 m').rows[0].gramsRaw).toBeNull(); // m lost: no g/¢/9 ending
  });
  it('Model-only table: the column is the Total column, all high; Support/Purged/Tower absent', () => {
    const r = extractFromTexts([MODEL_ONLY, MODEL_ONLY, MODEL_ONLY]);
    expect(r.status).toBe('ok');
    expect(r.slots.map((s) => [s.slot, s.grams.value, s.grams.confidence])).toEqual([[1, 99.21, 'high'], [2, 47.78, 'high'], [3, 24.26, 'high']]);
    expect(r.totalGrams).toMatchObject({ value: 171.25, confidence: 'high' });
    expect(r.breakdown.model).toMatchObject({ value: 171.25, confidence: 'high' });
    for (const k of ['support', 'purged', 'tower']) expect(r.breakdown[k]).toMatchObject({ value: null, absent: true, missing: false });
    expect(r.checks.find((c) => c.id === 'column-Total')).toMatchObject({ pass: true });
    expect(r.uncertain).toEqual([]);
    expect(JSON.stringify(r.fields)).not.toMatch(/2\.74|56\.51/);
  });
  it('Model-only: the column sum picks between readings ("24269" = 242.69 or 24.26)', () => {
    const t = MODEL_ONLY.replace('8.01 m 24.26 g', '801m 24269');
    const r = extractFromTexts([t, t, MODEL_ONLY]);
    expect(r.fields['slot3.Total']).toMatchObject({ value: 24.26, confidence: 'high' });
  });
  it('Model-only: a misread that breaks the column sum is never high', () => {
    const t = MODEL_ONLY.replace('47.78 g', '41.78 g');
    const r = extractFromTexts([t, t, t]);
    expect(Object.values(r.fields).filter((f) => f.value !== null && typeof f.value === 'number').every((f) => f.confidence !== 'high')).toBe(true);
    expect(r.checks.find((c) => c.id === 'grams-sum').pass).toBe(false);
  });
  it('Model-only without a Total row, one slot + "Total cost:" → derived amber totals', () => {
    const t = 'Filament Model\n1 32.74 m 99.21 g\nTotal cost: 1.20\nTime Estimation\nPlate 1 1h29m\nTotal 1h29m';
    const r = extractFromTexts([t, t]);
    expect(r.slots.map((s) => s.grams.value)).toEqual([99.21]);
    expect(r.totalGrams).toMatchObject({ value: 99.21, confidence: 'medium', derived: true });
    expect(r.breakdown.model).toMatchObject({ value: 99.21, confidence: 'medium' });
  });
  // Review PR #14: one slot + Total row agree trivially (same number, same font, same misread).
  const ONE = (slot, total) => `Filament Model\n1  ${slot}\nTotal  ${total}\nTotal cost: 1.20\nTime Estimation\nPlate 1 1h29m\nTotal 1h29m`;
  it('single slot: "99.219" on both lines in every variant is never 992.19 (grams per metre picks 99.21)', () => {
    const t = ONE('32.74 m  99.219', '32.74 m  99.219');
    const r = extractFromTexts([t, t, t]);
    for (const k of ['slot1.Total', 'total.Total', 'total.Model']) {
      expect(r.fields[k].value, k).not.toBe(992.19);
      expect([null, 99.21], k).toContain(r.fields[k].value);
    }
  });
  it('single slot: a value with an implausible grams-per-metre ratio is never high', () => {
    const t = ONE('32.74 m  992.19 g', '32.74 m  992.19 g');
    const r = extractFromTexts([t, t, t]);
    for (const k of ['slot1.Total', 'total.Total']) expect(r.fields[k].confidence, k).not.toBe('high');
  });
  it('single slot without usable meters: both readings close the column → blank, not a guess', () => {
    const t = ONE('0.50 m  99.219', '0.50 m  99.219'); // under 1 m: ratio not used
    const r = extractFromTexts([t, t, t]);
    for (const k of ['slot1.Total', 'total.Total']) expect(r.fields[k], k).toMatchObject({ value: null, confidence: 'low' });
  });
  it('single slot with a plausible ratio and a Total row stays high; no Total row → amber', () => {
    const t = ONE('32.74 m  99.21 g', '32.74 m  99.21 g');
    expect(extractFromTexts([t, t, t]).fields['total.Total']).toMatchObject({ value: 99.21, confidence: 'high' });
    const thick = ONE('12.00 m  94.80 g', '12.00 m  94.80 g'); // 2.85 mm: 7.9 g/m, nothing confirms it
    const r = extractFromTexts([thick, thick, thick]);
    for (const k of ['slot1.Total', 'total.Total']) expect(r.fields[k], k).toMatchObject({ value: 94.8, confidence: 'medium' });
  });
  it('single slot whose meters are too short for a ratio: amber, since only the Total row confirms it', () => {
    const t = ONE('0.50 m  1.49 g', '0.50 m  1.49 g');
    const r = extractFromTexts([t, t, t]);
    for (const k of ['slot1.Total', 'total.Total']) expect(r.fields[k], k).toMatchObject({ value: 1.49, confidence: 'medium' });
  });
  it('a lone "Filament Total" column is the Total column too', () => {
    const t = MODEL_ONLY.replace('Filament Model', 'Filament Total');
    const r = extractFromTexts([t, t]);
    expect(r.totalGrams).toMatchObject({ value: 171.25, confidence: 'high' });
    expect(r.breakdown.model).toMatchObject({ value: null, absent: true });
  });
  it('fail-safe: a two-line table cropped to its first column (header "Filament Model") gives no grams', () => {
    const t = 'Filament Model\n1 61.11m\n185.21g\n2 0.71m\n2.15g\nTotal 61.82m\n187.37g\nTime Estimation\nPlate 1 4h15m\nTotal 4h15m';
    const r = extractFromTexts([t, t, t]);
    for (const k of ['slot1.Total', 'slot2.Total', 'total.Total', 'total.Model']) expect(r.fields[k]?.value ?? null, k).toBeNull();
  });
  it('the header with most columns wins when a variant drops a column name', () => {
    const full = texts('01');
    const r = extractFromTexts([full[0].replace(/Tower\s+Total/, ''), full[1], full[2]]);
    expect(r.fields['total.Total'].value).toBe(202.94);
  });
});
