import { describe, it, expect } from 'vitest';
import {
  manualForm, formFromExtraction, checkReview, reviewBarMessage, nextSlotNumber, newSlot, newDetails,
  checkDetails, detailsBarMessage, applySlotMemory, effectiveRefill, slotPricePerKg, buildInput, priceQuote,
  highlightTier, formatHm, timeSeconds, MESSAGES,
} from '../../../src/app/quote-model.js';
import { blankExtraction } from '../../../src/ocr/index.js';
import { defaultMaterials, defaultPrinterProfile, defaultPricingSettings } from '../../../src/storage/index.js';

const SETTINGS = { materials: defaultMaterials(), printerProfile: defaultPrinterProfile(), pricingSettings: defaultPricingSettings() };
const PLA_BASIC = 4;

function sample01() {
  const f = manualForm();
  f.slots = [newSlot('1', '200.04'), newSlot('2', '2.90')];
  f.total.v = '202.94';
  f.plates = [{ v: '4h15m', c: null }, { v: '4h10m', c: null }];
  f.time.v = '8h25m';
  f.slots.forEach((s) => { s.materialId = PLA_BASIC; });
  return f;
}
const field = (value, confidence = 'high') => ({ value: confidence === 'low' ? null : value, confidence, missing: confidence === 'low' });

describe('formFromExtraction', () => {
  it('copies OCR values as text and marks confidence', () => {
    const f = formFromExtraction({
      status: 'partial', notes: ['Image ends early: the time section is missing.'],
      slots: [{ slot: 1, grams: field(66.29) }, { slot: 3, grams: field(67.61, 'medium') }],
      totalGrams: field(133.9),
      breakdown: { model: field(107.12), support: field(0.78), purged: field(22.19), tower: field(3.81) },
      plates: [{ plate: 1, time: { ...field('7h51m'), seconds: 28260 } }, { plate: 2, time: { ...field(null, 'low'), seconds: null } }],
      totalTime: { ...field(null, 'low'), seconds: null },
    });
    expect(f.source).toBe('ocr');
    expect(f.banner).toBe('partial');
    expect(f.slots.map((s) => [s.n, s.g, s.c])).toEqual([['1', '66.29', null], ['3', '67.61', 'medium']]);
    expect(f.total).toEqual({ v: '133.90', c: null });
    expect(f.breakdown).toEqual({ model: '107.12', support: '0.78', purged: '22.19', tower: '3.81' });
    expect(f.plates).toEqual([{ v: '7h51m', c: null }, { v: '', c: 'low' }]);
    expect(f.time).toEqual({ v: '', c: 'low' });
    expect(f.notes).toHaveLength(1);
  });

  it('DEF-010: uncertain breakdown tiles are flagged "check" (medium or not read); absent columns are not', () => {
    const f = formFromExtraction({
      status: 'partial',
      slots: [{ slot: 1, grams: field(200.04) }],
      totalGrams: field(null, 'low'),
      breakdown: { model: field(187.37, 'medium'), support: field(null, 'low'), purged: field(0.84), tower: { ...field(null, 'high'), absent: true } },
      plates: [{ plate: 1, time: { ...field('8h25m'), seconds: 30300 } }],
      totalTime: { ...field('8h25m'), seconds: 30300 },
    });
    expect(f.breakdownCheck).toEqual(['model', 'support']);
    expect(f.breakdown).toEqual({ model: '187.37', support: null, purged: '0.84', tower: null });
    expect(formFromExtraction(blankExtraction('error', 'x')).breakdownCheck).toEqual([]);
  });

  it('a failed read opens a blank, all-red form with the failed banner (REQ-010)', () => {
    for (const status of ['unreadable', 'timeout', 'error']) {
      const f = formFromExtraction(blankExtraction(status, 'x'));
      expect(f.banner).toBe('failed');
      expect(f.slots).toHaveLength(1);
      expect(f.slots[0]).toMatchObject({ n: '1', g: '', c: 'low' });
      expect(f.plates).toEqual([{ v: '', c: 'low' }]);
      expect(f.breakdown).toBeNull();
    }
  });
});

describe('checkReview', () => {
  it('passes sample-01 with no mismatch', () => {
    const r = checkReview(sample01());
    expect(r.ok).toBe(true);
    expect(r.mismatch).toBe(false);
    expect(r.grams.pass).toBe(true);
    expect(r.time.message).toBe('Plates add up to 8h 25m.');
    expect(reviewBarMessage(r)).toBeNull();
  });

  it('counts blanks as missing (highlighted) and blocks Next', () => {
    const r = checkReview(manualForm());
    expect(r.ok).toBe(false);
    expect(r.missing).toBe(4); // slot grams, total grams, plate, total time
    expect(r.errors.slotG0).toBe(MESSAGES.notRead);
    expect(reviewBarMessage(r)).toEqual({ blocking: true, text: 'Type the 4 highlighted values to continue.' });
  });

  it('validates numbers ≥ 0 and the time format', () => {
    const f = sample01();
    f.slots[0].g = '-1';
    f.total.v = '1,000';
    f.plates[0].v = '8.5h';
    f.time.v = '4h75m';
    const r = checkReview(f);
    expect(r.errors).toMatchObject({ slotG0: MESSAGES.grams, total: MESSAGES.totalGrams, plate0: MESSAGES.time, time: MESSAGES.totalTime });
    expect(r.missing).toBe(0);
    expect(reviewBarMessage(r).text).toBe('Fix the 4 values marked in red to continue.');
    expect(r.grams).toBeNull();
    expect(r.time).toBeNull();
  });

  it('accepts 0 g slots and refuses bad or duplicate slot numbers', () => {
    const f = sample01();
    f.slots[1].g = '0';
    f.total.v = '200.04';
    expect(checkReview(f).ok).toBe(true);
    f.slots[1].n = '1';
    expect(checkReview(f).errors.slotN1).toBe('Slot 1 is listed twice.');
    f.slots[1].n = '0';
    expect(checkReview(f).errors.slotN1).toBe(MESSAGES.slotNumber);
    f.slots[1].n = '2.5';
    expect(checkReview(f).errors.slotN1).toBe(MESSAGES.slotNumber);
  });

  it('REQ-009 mismatch warns but never blocks; 1 minute per plate tolerance', () => {
    const f = sample01();
    f.slots[0].g = '200.94';
    f.plates[1].v = '4h01m';
    const r = checkReview(f);
    expect(r.ok).toBe(true);
    expect(r.mismatch).toBe(true);
    expect(r.grams.message).toContain('off by 0.90 g; allowed 0.05 g');
    expect(r.time.message).toContain('off by 9 min; allowed 2 min');
    expect(reviewBarMessage(r)).toEqual({ blocking: false, text: 'Numbers don’t add up — you can still continue.' });
    f.slots[0].g = '200.04';
    f.plates[1].v = '4h08m'; // 2 min off, 2 plates → allowed
    expect(checkReview(f).mismatch).toBe(false);
    f.plates[1].v = '4h07m'; // 3 min off
    expect(checkReview(f).mismatch).toBe(true);
  });

  it('nextSlotNumber continues after the highest slot', () => {
    expect(nextSlotNumber([newSlot('1'), newSlot('3')])).toBe(4);
    expect(nextSlotNumber([newSlot('')])).toBe(1);
  });

  it('time helpers', () => {
    expect(timeSeconds('8h25m')).toBe(30300);
    expect(timeSeconds('8.5h')).toBeNull();
    expect(formatHm(30300)).toBe('8h 25m');
    expect(formatHm(2700)).toBe('45m');
  });
});

describe('checkDetails (REQ-013, 032)', () => {
  const slots = sample01().slots;
  const ids = defaultMaterials().map((m) => m.id);
  const d = (patch) => ({ ...newDetails(), qty: '4', ...patch });

  it('quantity rejects 0, decimals, blank, negatives and text', () => {
    for (const qty of ['0', '1.5', '', '  ', '-2', 'abc', '1e2']) {
      const r = checkDetails(d({ qty }), slots, ids);
      expect(r.ok, qty).toBe(false);
      expect(r.errors.qty).toBe(qty.trim() === '' ? 'Enter the quantity, a whole number, 1 or more.' : MESSAGES.whole);
    }
    expect(checkDetails(d({ qty: '4' }), slots, ids).ok).toBe(true);
  });

  it('order size whole ≥ 1, prep minutes ≥ 0 (blank = 0)', () => {
    expect(checkDetails(d({ os: '1.5' }), slots, ids).errors.os).toBe(MESSAGES.whole);
    expect(checkDetails(d({ os: '0' }), slots, ids).errors.os).toBe(MESSAGES.whole);
    expect(checkDetails(d({ prep: '-1' }), slots, ids).errors.prep).toBe(MESSAGES.prep);
    expect(checkDetails(d({ prep: '' }), slots, ids).ok).toBe(true);
    expect(checkDetails(d({ prep: '2.5' }), slots, ids).ok).toBe(true);
    const r = checkDetails(d({ os: '1.5', prep: 'x' }), slots, ids);
    expect(detailsBarMessage(r).text).toBe('Fix the 2 values marked in red to see prices.');
  });

  it('quantity and order size are capped at 100,000 (PR #7 review)', () => {
    expect(checkDetails(d({ qty: '100000', os: '100000' }), slots, ids).ok).toBe(true);
    expect(checkDetails(d({ qty: '100001' }), slots, ids).errors.qty).toBe('The quantity can be at most 100,000.');
    expect(checkDetails(d({ os: '99999999999999999999' }), slots, ids).errors.os).toBe('The order size can be at most 100,000.');
    expect(MESSAGES.wholeMax('quantity')).toBe('The quantity can be at most 100,000.');
  });

  it('every slot needs an existing material', () => {
    const s = sample01().slots;
    s[1].materialId = null;
    expect(checkDetails(d(), s, ids).errors.mat1).toBe(MESSAGES.material);
    s[1].materialId = 999;
    expect(checkDetails(d(), s, ids).errors.mat1).toBe(MESSAGES.material);
  });
});

describe('slot memory and refill (REQ-012, D-007(1))', () => {
  it('preselects the remembered material for the same slot number only when it exists', () => {
    const slots = [newSlot('1'), newSlot('3'), newSlot('5')];
    expect(applySlotMemory(slots, { 1: 4, 3: 99 }, [1, 2, 3, 4])).toBe(true);
    expect(slots.map((s) => s.materialId)).toEqual([4, null, null]);
    expect(slots[0].remembered).toBe(true);
  });

  it('keeps a chosen material and drops one that was deleted', () => {
    const slots = [newSlot('1'), newSlot('2')];
    slots[0].materialId = 2;
    slots[1].materialId = 42;
    applySlotMemory(slots, { 1: 4 }, [1, 2, 4]);
    expect(slots.map((s) => s.materialId)).toEqual([2, null]);
  });

  it('refill follows the slot choice, else the material default; no refill price → off', () => {
    const [, , , plaBasic] = defaultMaterials();
    const petg = defaultMaterials()[0];
    const s = newSlot('1');
    expect(effectiveRefill(s, plaBasic)).toBe(false);
    expect(effectiveRefill(s, { ...plaBasic, useRefill: true })).toBe(true);
    s.useRefill = true;
    expect(slotPricePerKg(s, plaBasic)).toBe(599);
    expect(effectiveRefill(s, petg)).toBe(false);
    expect(slotPricePerKg(s, petg)).toBe(499);
    expect(slotPricePerKg(s, null)).toBeNull();
  });
});

describe('pricing with the real engine', () => {
  const details = { ...newDetails(), qty: '4' };

  it('builds the engine input from the typed text', () => {
    const input = buildInput(sample01(), details);
    expect(input).toMatchObject({
      slots: [{ slot: 1, grams: '200.04', materialId: 4 }, { slot: 2, grams: '2.90', materialId: 4 }],
      plates: 2, extraPrepMinutesPerPlate: '0', quantity: '4', orderSize: '1', orderType: null, failedPrintAllowancePct: null,
    });
    expect(input.slots[0]).not.toHaveProperty('useRefill');
    expect(Number(input.totalPrintHours)).toBeCloseTo(8.416667, 6);
  });

  it('sample-01, qty 4, PLA Basic, defaults → AC-002/003 numbers', () => {
    const out = priceQuote(sample01(), details, SETTINGS);
    expect(out.ok).toBe(true);
    const r = out.result;
    expect(r.cost.batch.hardCost.display).toBe('306.82');
    expect(r.cost.perPiece.hardCost.display).toBe('76.71');
    expect([r.tiers.wholesale, r.tiers.retail, r.tiers.direct, r.tiers.ecommerce].map((t) => t.headline.rounded)).toEqual(['155', '265', '280', '345']);
    expect(r.tiers.direct.profit.perOrder.display).toBe('188.29');
    expect(r.tiers.ecommerce.profit.perOrder.display).toBe('177.92');
    expect(highlightTier(r)).toBe('retail');
  });

  it('per-slot refill and order type change the result', () => {
    const f = sample01();
    f.slots[0].useRefill = true;
    const out = priceQuote(f, { ...details, orderType: 'courier' }, SETTINGS);
    expect(out.result.slots[0].pricePerGram.display).toBe('0.599');
    expect(highlightTier(out.result)).toBe('ecommerce');
  });

  it('returns engine errors instead of throwing', () => {
    const out = priceQuote(sample01(), { ...details, qty: '0' }, SETTINGS);
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toHaveProperty('message');
  });
});
