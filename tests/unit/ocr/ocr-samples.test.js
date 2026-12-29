// Real OCR in Node on the owner's sample screenshots (AC-001 and the sample-set accuracy), plus
// synthetic blurred / cropped / light-theme variants (AC-006: blanks, never wrong numbers).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';
import { readPng } from '../../helpers/png.js';
import { createNodeOcr, cropRgba, invertRgba, gaussianBlurRgba, nonSlicerImage } from '../../helpers/ocr-node.js';
import { EXPECTED, EXPECTED_SLOTS, EXPECTED_PLATES, EXPECTED_ABSENT, EXPECTED_DERIVED } from '../../fixtures/ocr/expected.js';

const fixture = (name) => readPng(fileURLToPath(new URL(`../../fixtures/ocr/${name}`, import.meta.url)));
const T = 60_000;
let ocr;
const timings = [];

beforeAll(async () => { ocr = await createNodeOcr(); }, T);
afterAll(async () => {
  await ocr?.terminate();
  console.log(`[ocr-samples] Node per-image ms: ${timings.map((t) => `${t.name} ${t.ms} (${t.variants} var)`).join('; ')}`);
});

const same = (got, exp) => (typeof exp === 'number' ? got != null && Math.abs(got - exp) < 0.005 : got === exp);

/** AC-006 rule: every field is either blank or exactly the expected value. */
function assertNoWrongNumbers(extraction, expected) {
  for (const [key, f] of Object.entries(extraction.fields)) {
    if (f.value === null) { expect(f.missing, key).toBe(f.confidence === 'low'); continue; }
    if (key in expected) expect(same(f.value, expected[key]), `${key}: got ${f.value}, expected ${expected[key]} or blank`).toBe(true);
  }
  // Fields that are not in EXPECTED (per-slot breakdown) may only appear for real slots/plates.
  for (const key of Object.keys(extraction.fields).filter((k) => !(k in expected))) {
    expect(key, 'no invented row').toMatch(/^slot\d+\.(Model|Support|Purged|Tower)$/);
  }
}

describe.each(Object.keys(EXPECTED))('real OCR on %s', (name) => {
  let r;
  beforeAll(async () => {
    r = await ocr.read(fixture(name), { earlyExit: false });
    timings.push({ name, ms: r.ms, variants: r.perVariant.length });
  }, T);

  it('reads every expected value (none blank, none wrong)', () => {
    const rows = Object.entries(EXPECTED[name]).map(([k, exp]) => [k, exp, r.extraction.fields[k]?.value ?? null, r.extraction.fields[k]?.confidence ?? 'missing']);
    console.log(`[ocr-samples] ${name}\n${rows.map((x) => `  ${x[0]} expected ${x[1]} got ${x[2]} (${x[3]})`).join('\n')}`);
    for (const [k, exp, got, conf] of rows) {
      expect(same(got, exp), `${k}: expected ${exp}, got ${got}`).toBe(true);
      expect(conf, k).not.toBe('low');
    }
    expect(r.extraction.status).toBe('ok');
    expect(r.extraction.missing).toEqual([]);
  });

  it('keeps the real slot and plate numbers and passes the REQ-009 checks', () => {
    expect(r.extraction.slots.map((s) => s.slot)).toEqual(EXPECTED_SLOTS[name]);
    expect(r.extraction.plates.map((p) => p.plate)).toEqual(EXPECTED_PLATES[name]);
    const byId = Object.fromEntries(r.extraction.checks.map((c) => [c.id, c]));
    expect(byId['grams-sum'].pass).toBe(true);
    expect(byId['time-sum'].pass).toBe(true);
  });

  it('marks columns not shown as absent and slot-derived totals as amber', () => {
    for (const k of EXPECTED_ABSENT[name] ?? []) {
      expect(r.extraction.fields[k], k).toMatchObject({ value: null, absent: true, missing: false });
    }
    const derived = Object.keys(r.extraction.fields).filter((k) => r.extraction.fields[k].derived);
    expect(derived.sort()).toEqual([...(EXPECTED_DERIVED[name] ?? [])].sort());
    for (const k of derived) expect(r.extraction.fields[k].confidence, k).toBe('medium');
  });

  it('never exposes meters or the slicer cost (REQ-005, REQ-008)', () => {
    const json = JSON.stringify(r.extraction.fields);
    expect(json).not.toMatch(/meter|cost/i);
    expect(Object.keys(r.extraction.fields).every((k) => /^(slot\d+|total)\.(Model|Support|Purged|Tower|Total)$|^plate\d+\.time$|^time\.total$/.test(k))).toBe(true);
  });

  it('gives the same values with early exit on (browser default)', async () => {
    const quick = await ocr.read(fixture(name));
    for (const [k, exp] of Object.entries(EXPECTED[name])) expect(same(quick.extraction.fields[k]?.value ?? null, exp), k).toBe(true);
  }, T);
});

describe('AC-006 degraded screenshots: blanks, never wrong numbers', () => {
  const s1 = () => fixture('sample-01.png');
  const exp = EXPECTED['sample-01.png'];

  it('Gaussian blur 2 px → whole form blank ("unreadable")', async () => {
    const { extraction } = await ocr.read(gaussianBlurRgba(s1(), 2));
    assertNoWrongNumbers(extraction, exp);
    expect(extraction.status).toBe('unreadable');
    expect(extraction.slots).toHaveLength(1);
    expect(extraction.plates).toHaveLength(1);
    expect(Object.values(extraction.fields).every((f) => f.value === null)).toBe(true);
  }, T);

  it('Gaussian blur 1.2 px → blanks or correct values only', async () => {
    const { extraction } = await ocr.read(gaussianBlurRgba(s1(), 1.2));
    assertNoWrongNumbers(extraction, exp);
    expect(['unreadable', 'partial', 'ok']).toContain(extraction.status);
  }, T);

  it('time section cropped off → grams read, times blank + note', async () => {
    const img = s1();
    const { extraction } = await ocr.read(cropRgba(img, 0, 0, img.width, 178));
    assertNoWrongNumbers(extraction, exp);
    expect(extraction.status).toBe('partial');
    expect(extraction.totalTime.value).toBeNull();
    expect(extraction.missing).toContain('time.total');
    expect(extraction.notes).toContain('Image ends early: the time section is missing.');
    expect(extraction.fields['slot1.Total'].value).toBe(200.04);
  }, T);

  it('right columns cropped off (no Total column) → every gram blank, times still read', async () => {
    const img = s1();
    const { extraction } = await ocr.read(cropRgba(img, 0, 0, 250, img.height));
    assertNoWrongNumbers(extraction, exp);
    expect(extraction.status).toBe('partial');
    for (const k of ['slot1.Total', 'slot2.Total', 'total.Total']) expect(extraction.fields[k]?.value ?? null, k).toBeNull();
    expect(extraction.totalGrams.value).toBeNull();
    expect(extraction.totalTime.value).toBe('8h25m');
  }, T);

  it('non-slicer image → unreadable, every field blank', async () => {
    const { extraction } = await ocr.read(nonSlicerImage());
    expect(extraction.status).toBe('unreadable');
    expect(Object.values(extraction.fields).every((f) => f.value === null && f.missing)).toBe(true);
  }, T);

  it('light theme (colour-inverted, TC-061) → all 10 values', async () => {
    const r = await ocr.read(invertRgba(s1()), { earlyExit: false });
    expect(r.dark).toBe(false);
    for (const [k, e] of Object.entries(exp)) expect(same(r.extraction.fields[k]?.value ?? null, e), k).toBe(true);
  }, T);
});
