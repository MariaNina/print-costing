import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseText, gramCandidates } from '../../../src/ocr/parser.js';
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
  it.each(['01', '02', '03', '04'])('sample-%s: every expected value', (n) => {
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
  it('several slots, no Total row → Total grams is the sum of the slot totals', () => {
    const t = 'Filament Model Support Total\n1 10.00m 1.00m 11.00m\n30.00g 3.00g 33.00g\n3 5.00m 0.00m 5.00m\n15.50g 0.00g 15.50g\nTotal cost: 2.00';
    const r = extractFromTexts([t, t, t]);
    expect(r.slots.map((s) => s.slot)).toEqual([1, 3]);
    expect(r.totalGrams).toMatchObject({ value: 48.5, confidence: 'medium', derived: true, why: 'no Total row: sum of the slots' });
    expect(r.breakdown.model.value).toBe(45.5);
    expect(r.checks.find((c) => c.id === 'grams-sum').pass).toBe(true);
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
