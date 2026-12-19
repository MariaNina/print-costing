// Costing engine tests: API_CONTRACT §9 fixtures F1–F6, EXPECTED.md samples 01–03, engine TCs.
import { describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import {
  computeQuote, parseDuration, checkPlateTimes, defaultSettings, autoDepreciationPerHour,
  validateSettings, validateInput, ENGINE_VERSION,
} from '../../src/engine/index.js';
import { Dec, money } from '../../src/engine/decimal.js';

const PB = 'pla-basic';
const S1 = [{ slot: 1, grams: '200.04', materialId: PB }, { slot: 2, grams: '2.90', materialId: PB }];
const hours = (t) => parseDuration(t).hours;
const F1_INPUT = { slots: S1, totalPrintHours: hours('8h25m'), plates: 2, extraPrepMinutesPerPlate: 0, quantity: 4, orderSize: 1, orderType: null, failedPrintAllowancePct: null };
const settings = (over = {}) => ({ ...defaultSettings(), ...over });
const at = (o, path) => path.split('.').reduce((x, k) => x[k], o);

function run(input = {}, over = {}) {
  const r = computeQuote({ ...F1_INPUT, ...input }, settings(over));
  expect(r.errors).toBeUndefined();
  return r.result;
}
/** Headline rounded prices: wholesale / retail / direct / e-commerce. */
const heads = (r) => ['wholesale', 'retail', 'direct', 'ecommerce'].map((t) => r.tiers[t].headline.rounded);
const disp = (r, path) => at(r, path).display;
const codes = (r) => r.errors.map((e) => e.code);
const fields = (r) => r.errors.map((e) => e.field);

describe('F1 AC-002/003 — sample-01, PLA Basic ×2, qty 4 (TC-001..004)', () => {
  const r = run();
  it('hard cost (AC-002)', () => {
    expect(r.engineVersion).toBe(ENGINE_VERSION);
    expect(r.inputsUsed.printHours.display).toBe('8.42');
    expect(r.inputsUsed.powerWatts).toBe('200');
    expect(r.inputsUsed.depreciationPerHour).toBe('17');
    expect(r.inputsUsed.depreciationSource).toBe('auto');
    expect(r.slots[0].pricePerGram.display).toBe('0.699');
    for (const [p, v] of Object.entries({
      'cost.batch.filament': '141.86', 'cost.batch.electricity': '21.88', 'cost.batch.machine': '143.08',
      'cost.batch.allowance': '0.00', 'cost.batch.hardCost': '306.82', 'cost.perPiece.hardCost': '76.71', 'pricingBase.perPiece': '76.71',
    })) expect(disp(r, p), p).toBe(v);
    // exact values to ≥ 6 dp (§9)
    expect(new Decimal(r.cost.batch.filament.exact).toFixed(6)).toBe('141.855060');
    expect(new Decimal(r.cost.batch.electricity.exact).toFixed(6)).toBe('21.883333');
    expect(new Decimal(r.cost.batch.hardCost.exact).toFixed(6)).toBe('306.821727');
    expect(new Decimal(r.cost.perPiece.hardCost.exact).toFixed(6)).toBe('76.705432');
  });
  it('headline, min and max prices (AC-003)', () => {
    const exp = {
      wholesale: [['153.41', '155'], ['145.74', '150'], ['161.08', '165']],
      retail: [['260.80', '265'], ['230.12', '235'], ['291.48', '295']],
      direct: [['275.80', '280'], ['240.12', '245'], ['311.48', '315']],
      ecommerce: [['341.69', '345'], ['293.38', '295'], ['397.78', '400']],
    };
    for (const [t, rows] of Object.entries(exp)) {
      ['headline', 'min', 'max'].forEach((sc, i) => {
        expect([r.tiers[t][sc].display, r.tiers[t][sc].rounded], `${t}.${sc}`).toEqual(rows[i]);
      });
    }
  });
  it('profit and margin from rounded headline; direct/e-commerce net of packaging and fees (Q-004, D-007(7))', () => {
    expect(r.tiers.wholesale.profit.perPiece.display).toBe('78.29');
    expect(r.tiers.wholesale.marginPct.display).toBe('50.51');
    expect(new Decimal(r.tiers.wholesale.profit.perPiece.exact).toFixed(6)).toBe('78.294568');
    expect(r.tiers.retail.profit.perPiece.display).toBe('188.29');
    expect(r.tiers.retail.marginPct.display).toBe('71.05');
    expect(r.tiers.direct.profit.perOrder.display).toBe('188.29'); // 280 − 76.71 − 15
    expect(r.tiers.direct.marginPct.display).toBe('67.25');
    expect(r.tiers.ecommerce.platformFees.display).toBe('60.38'); // 345 × 17.5%
    expect(r.tiers.ecommerce.profit.perOrder.display).toBe('177.92');
    expect(r.tiers.ecommerce.marginPct.display).toBe('51.57');
  });
});

describe('fixtures F2–F5', () => {
  it('F2 gross up (AC-003, TC-005)', () => {
    const r = run({}, { feeMethod: 'grossUp' });
    expect(r.tiers.ecommerce.feeMethod).toBe('grossUp');
    expect([r.tiers.ecommerce.headline.display, r.tiers.ecommerce.headline.rounded]).toEqual(['352.48', '355']);
    expect([r.tiers.ecommerce.min.display, r.tiers.ecommerce.max.display]).toEqual(['300.14', '414.35']);
    expect([r.tiers.ecommerce.min.rounded, r.tiers.ecommerce.max.rounded]).toEqual(['305', '415']);
    expect(heads(r)).toEqual(['155', '265', '280', '355']);
    expect(r.tiers.ecommerce.profit.perOrder.display).toBe('186.17'); // 355 − 76.71 − 30 − 62.125
    expect(r.tiers.ecommerce.marginPct.display).toBe('52.44');
  });
  it('F3 tariff ₱14 (AC-004, TC-006)', () => {
    const r = run({}, { tariffPerKWh: 14 });
    expect(disp(r, 'cost.batch.electricity')).toBe('23.57');
    expect(disp(r, 'cost.batch.hardCost')).toBe('308.51');
    expect(disp(r, 'cost.perPiece.hardCost')).toBe('77.13');
    expect(['wholesale', 'retail', 'direct', 'ecommerce'].map((t) => r.tiers[t].headline.display)).toEqual(['154.25', '262.23', '277.23', '343.37']);
    expect(heads(r)).toEqual(['155', '265', '280', '345']);
    expect(r.tiers.wholesale.profit.perPiece.display).toBe('77.87');
    expect(r.tiers.wholesale.marginPct.display).toBe('50.24');
  });
  it('F4 PETG Basic slot 1: 250 W, PLA Lite floor for prices only (AC-005, TC-007)', () => {
    const r = run({ slots: [{ slot: 1, grams: '200.04', materialId: 'petg-basic' }, S1[1]] });
    expect(r.inputsUsed.powerWatts).toBe('250');
    expect(r.slots[0].pricePerGram.exact).toBe('0.499');
    expect(r.slots[0].pricingPricePerGram.exact).toBe('0.64');
    expect(r.slots[0].floorPricePerGram.exact).toBe('0.64');
    for (const [p, v] of Object.entries({
      'cost.batch.filament': '101.85', 'cost.batch.electricity': '27.35', 'cost.batch.machine': '143.08',
      'cost.batch.hardCost': '272.28', 'cost.perPiece.hardCost': '68.07', 'pricingBase.batchFilament': '130.05', 'pricingBase.perPiece': '75.12',
    })) expect(disp(r, p), p).toBe(v);
    expect(['wholesale', 'retail', 'direct', 'ecommerce'].map((t) => r.tiers[t].headline.display)).toEqual(['150.25', '255.42', '270.42', '335.36']);
    expect(heads(r)).toEqual(['155', '260', '275', '340']);
    expect(r.tiers.wholesale.profit.perPiece.display).toBe('86.93');
    expect(r.tiers.wholesale.marginPct.display).toBe('56.08');
  });
  it('F5 auto depreciation 50,919 ÷ 3,000 → 17 (Q-005)', () => {
    expect(autoDepreciationPerHour(50919, 3000)).toBe('17');
    expect(autoDepreciationPerHour(51000, 3000)).toBe('17');
  });
});

describe('samples from EXPECTED.md (TC-008, TC-009)', () => {
  it('sample-02: 6 keychains, slots 1 and 3', () => {
    const r = run({ slots: [{ slot: 1, grams: '66.29', materialId: PB }, { slot: 3, grams: '67.61', materialId: PB }], totalPrintHours: hours('10h18m'), plates: 3, quantity: 6 });
    expect(r.inputsUsed.printHours.display).toBe('10.30');
    expect(['filament', 'electricity', 'machine', 'hardCost'].map((k) => r.cost.batch[k].display)).toEqual(['93.60', '26.78', '175.10', '295.48']);
    expect(disp(r, 'cost.perPiece.hardCost')).toBe('49.25');
    expect(heads(r)).toEqual(['100', '170', '185', '235']);
    expect(['wholesale', 'retail', 'direct', 'ecommerce'].map((t) => [r.tiers[t].headline.display, r.tiers[t].min.display, r.tiers[t].max.display])).toEqual([
      ['98.49', '93.57', '103.42'], ['167.44', '147.74', '187.13'], ['182.44', '157.74', '207.13'], ['231.99', '198.65', '272.56'],
    ]);
    expect([r.tiers.wholesale.profit.perPiece.display, r.tiers.wholesale.marginPct.display]).toEqual(['50.75', '50.75']);
    expect([r.tiers.retail.profit.perPiece.display, r.tiers.retail.marginPct.display]).toEqual(['120.75', '71.03']);
    expect(r.tiers.direct.profit.perOrder.display).toBe('120.75');
    expect(r.tiers.ecommerce.profit.perOrder.display).toBe('114.63');
  });
  it('sample-03: qty 1, single-digit minutes', () => {
    const r = run({ slots: [{ slot: 1, grams: '71.59', materialId: PB }, { slot: 2, grams: '1.42', materialId: PB }], totalPrintHours: hours('3h30m'), plates: 2, quantity: 1 });
    expect(r.inputsUsed.printHours.display).toBe('3.50');
    expect(['filament', 'electricity', 'machine', 'hardCost'].map((k) => r.cost.batch[k].display)).toEqual(['51.03', '9.10', '59.50', '119.63']);
    expect(disp(r, 'cost.perPiece.hardCost')).toBe('119.63');
    expect(heads(r)).toEqual(['240', '410', '425', '515']);
    expect(['wholesale', 'retail', 'direct', 'ecommerce'].map((t) => [r.tiers[t].headline.display, r.tiers[t].min.display, r.tiers[t].max.display])).toEqual([
      ['239.27', '227.30', '251.23'], ['406.76', '358.90', '454.61'], ['421.76', '368.90', '474.61'], ['513.19', '441.49', '593.53'],
    ]);
    expect([r.tiers.wholesale.profit.perPiece.display, r.tiers.wholesale.marginPct.display]).toEqual(['120.37', '50.15']);
    expect([r.tiers.retail.profit.perPiece.display, r.tiers.retail.marginPct.display]).toEqual(['290.37', '70.82']);
  });
  it('sample-01 net profit: direct ₱188.29, e-commerce ₱177.92', () => {
    const r = run();
    expect([r.tiers.direct.profit.perOrder.display, r.tiers.ecommerce.profit.perOrder.display]).toEqual(['188.29', '177.92']);
  });
});

describe('materials, refill, premium and floor (TC-010..014, TC-021, TC-027)', () => {
  it('refill on per slot uses ₱599 (TC-010)', () => {
    const r = run({ slots: S1.map((s) => ({ ...s, useRefill: true })) });
    expect(r.slots[0].pricePerGram.display).toBe('0.599');
    expect([disp(r, 'cost.batch.filament'), disp(r, 'cost.batch.hardCost'), disp(r, 'cost.perPiece.hardCost')]).toEqual(['121.56', '286.53', '71.63']);
    expect(heads(r)).toEqual(['145', '245', '260', '325']);
  });
  it('slot useRefill defaults from the material and can override it (D-007(1))', () => {
    const s = defaultSettings();
    s.materials.find((m) => m.id === PB).useRefill = true;
    const def = computeQuote(F1_INPUT, s).result;
    expect(def.slots[0].useRefill).toBe(true);
    expect(def.cost.batch.filament.display).toBe('121.56');
    const off = computeQuote({ ...F1_INPUT, slots: S1.map((x) => ({ ...x, useRefill: false })) }, s).result;
    expect(off.cost.batch.filament.display).toBe('141.86');
  });
  it('refill on a material with no refill price uses spool (TC-011)', () => {
    const r = run({ slots: S1.map((s) => ({ ...s, materialId: 'pla-lite', useRefill: true })) });
    expect(r.slots[0].pricePerGram.exact).toBe('0.64');
  });
  it('premium 10% raises prices only (TC-012)', () => {
    const r = run({ slots: S1.map((s) => ({ ...s, materialId: 'pla-pure' })) });
    expect([disp(r, 'cost.batch.filament'), disp(r, 'cost.batch.hardCost'), disp(r, 'cost.perPiece.hardCost')]).toEqual(['192.59', '357.56', '89.39']);
    expect(r.inputsUsed.weightedPremiumPct.display).toBe('10.00');
    expect(['wholesale', 'retail', 'direct', 'ecommerce'].map((t) => r.tiers[t].headline.display)).toEqual(['196.66', '334.32', '349.32', '428.07']);
    expect(heads(r)).toEqual(['200', '335', '350', '430']);
  });
  it('mixed materials: premium weighted by grams (TC-013)', () => {
    const r = run({ slots: [{ ...S1[0], materialId: 'pla-pure' }, S1[1]] });
    expect(r.inputsUsed.weightedPremiumPct.display).toBe('9.86');
    expect(disp(r, 'cost.batch.hardCost')).toBe('356.83');
    expect([r.tiers.wholesale.headline.display, r.tiers.wholesale.headline.rounded]).toEqual(['196.00', '200']);
    expect([r.tiers.retail.headline.display, r.tiers.retail.headline.rounded]).toEqual(['333.20', '335']);
  });
  it('material with no floor uses its own price (TC-014)', () => {
    const r = run({ slots: [{ ...S1[0], materialId: 'pla-lite' }, S1[1]] });
    expect(disp(r, 'pricingBase.batchFilament')).toBe('130.05');
    expect(disp(r, 'cost.batch.filament')).toBe('130.05');
    expect([disp(r, 'cost.batch.hardCost'), disp(r, 'cost.perPiece.hardCost')]).toEqual(['295.02', '73.75']);
    expect(r.slots[0].floorPricePerGram.exact).toBe('0');
    expect(heads(r)).toEqual(['150', '255', '270', '330']);
  });
  it('full precision, no early rounding (TC-021)', () => {
    const s = defaultSettings();
    s.materials.find((m) => m.id === PB).spoolPricePerKg = '699.50';
    const r = computeQuote(F1_INPUT, s).result;
    expect(r.slots[0].pricePerGram.exact).toBe('0.6995');
    expect([disp(r, 'cost.batch.filament'), disp(r, 'cost.perPiece.hardCost'), r.tiers.wholesale.headline.display]).toEqual(['141.96', '76.73', '153.46']);
  });
  it('a 0 g PETG slot adds nothing and is ignored for power (TC-027, D-008)', () => {
    const r = run({ slots: [...S1, { slot: 3, grams: 0, materialId: 'petg-basic' }] });
    expect(r.inputsUsed.powerWatts).toBe('200');
    expect(r.inputsUsed.weightedPremiumPct.display).toBe('0.00');
    expect(heads(r)).toEqual(['155', '265', '280', '345']);
    expect(disp(r, 'cost.batch.hardCost')).toBe('306.82');
  });
});

describe('quote options (TC-015..020, TC-022, TC-023, TC-039)', () => {
  it('failed-print allowance 5% from settings and per quote (TC-015)', () => {
    for (const r of [run({}, { failedPrintAllowancePct: 5 }), run({ failedPrintAllowancePct: '5' })]) {
      expect([disp(r, 'cost.batch.allowance'), disp(r, 'cost.batch.hardCost'), disp(r, 'cost.perPiece.hardCost')]).toEqual(['15.34', '322.16', '80.54']);
      expect(r.inputsUsed.allowancePct).toBe('5');
      expect(heads(r)).toEqual(['165', '275', '290', '360']);
    }
  });
  it('extra prep 10 min × 2 plates (TC-016)', () => {
    const r = run({ extraPrepMinutesPerPlate: 10 });
    expect(r.inputsUsed.printHours.display).toBe('8.75');
    expect(['electricity', 'machine', 'hardCost'].map((k) => r.cost.batch[k].display)).toEqual(['22.75', '148.75', '313.36']);
    expect(disp(r, 'cost.perPiece.hardCost')).toBe('78.34');
    expect(heads(r)).toEqual(['160', '270', '285', '350']);
  });
  it('order size 3: packaging once per order (TC-017)', () => {
    const r = run({ orderSize: 3 });
    expect(heads(r)).toEqual(['155', '265', '800', '955']);
    expect([r.tiers.direct.headline.display, r.tiers.ecommerce.headline.display]).toEqual(['797.40', '954.56']);
    expect(r.tiers.direct.orderSize).toBe(3);
    expect(r.tiers.ecommerce.max.display).toBe('1097.33');
    // net per order = 800 − 3 × 76.705432 − 15
    expect(r.tiers.direct.profit.perOrder.display).toBe('554.88');
    expect(r.tiers.direct.profit.perPiece.display).toBe('184.96');
  });
  it.each([
    [null, ['153.41', '260.80', '275.80', '341.69']],
    [1, ['154', '261', '276', '342']],
    [5, ['155', '265', '280', '345']],
    [10, ['160', '270', '280', '350']],
  ])('price rounding %s (TC-018)', (step, expected) => {
    const r = run({}, { priceRounding: step });
    expect(heads(r)).toEqual(expected);
    expect(r.tiers.wholesale.min.display).toBe('145.74');
    expect(disp(r, 'cost.batch.hardCost')).toBe('306.82');
    if (step === null) expect([r.tiers.wholesale.profit.perPiece.display, r.tiers.wholesale.marginPct.display]).toEqual(['76.70', '50.00']);
  });
  it.each([['155.00', '155'], ['155.000001', '160'], ['150.01', '155'], ['152.4999', '155']])('rounding is a ceiling from the exact value: %s → %s (TC-019)', (base, expected) => {
    // pricing base B = per-piece hard cost; wholesale = B × 1 → choose an override so B equals `base`.
    const r = run({ slots: [{ slot: 1, grams: '1000', materialId: 'x' }], totalPrintHours: 0, quantity: 1 }, {
      materials: [{ id: 'x', name: 'x', spoolPricePerKg: base, refillPricePerKg: null, useRefill: false, powerProfile: 'PLA', floorMaterialId: null, premiumPct: 0 }],
      markups: { wholesale: { min: 1, max: 1, default: 1 }, retail: { min: 3, max: 3.8, default: 3.4 } },
    });
    expect(r.tiers.wholesale.headline.exact).toBe(new Decimal(base).toString());
    expect(r.tiers.wholesale.headline.rounded).toBe(expected);
  });
  it('depreciation override ₱20 (TC-020)', () => {
    const s = defaultSettings();
    s.printer.depreciationPerHourOverride = 20;
    const r = computeQuote(F1_INPUT, s).result;
    expect(r.inputsUsed.depreciationSource).toBe('override');
    expect(['machine', 'hardCost'].map((k) => r.cost.batch[k].display)).toEqual(['168.33', '332.07']);
    expect(disp(r, 'cost.perPiece.hardCost')).toBe('83.02');
    expect(heads(r)).toEqual(['170', '285', '300', '370']);
  });
  it('loss when price is below hard cost (TC-022)', () => {
    const r = run({}, { markups: { wholesale: { min: 0.5, max: 0.5, default: 0.5 }, retail: { min: 3, max: 3.8, default: 3.4 } } });
    expect(r.tiers.wholesale.headline.rounded).toBe('40');
    expect(r.tiers.wholesale.profit.perPiece.display).toBe('-36.71');
    expect(r.tiers.wholesale.marginPct.display).toBe('-91.76');
    expect(r.tiers.retail.headline.rounded).toBe('265');
  });
  it('quantity 2 (TC-023)', () => {
    const r = run({ quantity: 2 });
    expect([disp(r, 'cost.batch.hardCost'), disp(r, 'cost.perPiece.hardCost')]).toEqual(['306.82', '153.41']);
    expect(heads(r)).toEqual(['310', '525', '540', '650']);
  });
  it('zero and equal-bounds values are valid (TC-039)', () => {
    const s = defaultSettings();
    s.materials.find((m) => m.id === PB).refillPricePerKg = 0;
    s.packaging.direct = { min: 15, max: 15, default: 15 };
    s.markups.retail = { min: 3.4, max: 3.4, default: 3.4 };
    s.tariffPerKWh = 0;
    const r = computeQuote(F1_INPUT, s).result;
    expect(r.cost.batch.electricity.display).toBe('0.00');
    expect([r.tiers.direct.min.display, r.tiers.direct.max.display]).toEqual([r.tiers.direct.headline.display, r.tiers.direct.headline.display]);
    expect(r.tiers.direct.headline.display).toBe('257.20');
  });
  it('orderType only sets highlightTier', () => {
    expect(run({ orderType: 'direct' }).highlightTier).toBe('direct');
    expect(run({ orderType: 'courier' }).highlightTier).toBe('ecommerce');
    expect(run().highlightTier).toBeNull();
    expect(heads(run({ orderType: 'courier' }))).toEqual(heads(run()));
  });
  it('deterministic and isolated from the global Decimal config (TC-041)', () => {
    const first = JSON.stringify(run());
    for (let i = 0; i < 1000; i++) expect(JSON.stringify(computeQuote(F1_INPUT, settings()).result)).toBe(first);
    Decimal.set({ precision: 5, rounding: Decimal.ROUND_DOWN });
    try {
      expect(JSON.stringify(run())).toBe(first);
    } finally {
      Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });
    }
  });
});

describe('parseDuration (F6, TC-025, TC-026, TC-030)', () => {
  it.each([
    ['4h15m', '4.25', '4.25'], ['45m', '0.75', '0.75'], ['1d2h5m', null, '26.08'], ['12m30s', null, '0.21'],
    ['8h25m', null, '8.42'], ['4h10m', null, '4.17'], ['8h', '8', '8.00'], ['4h 15m', '4.25', '4.25'], ['4H15M', '4.25', '4.25'],
    ['1h5m', null, '1.08'], ['  2h25m ', null, '2.42'],
  ])('%s → %s / %s', (text, exact, display) => {
    const r = parseDuration(text);
    expect(r.ok).toBe(true);
    if (exact) expect(r.hours).toBe(exact);
    expect(r.display).toBe(display);
  });
  it('exact repeating fractions and sample-03 sum', () => {
    expect(new Decimal(hours('1d2h5m')).toFixed(6)).toBe('26.083333');
    expect(new Decimal(hours('12m30s')).toFixed(6)).toBe('0.208333');
    expect(new Decimal(hours('8h25m')).toFixed(6)).toBe('8.416667');
    expect(new Decimal(hours('1h5m')).toFixed(6)).toBe('1.083333');
    expect(new Decimal(hours('2h25m')).plus(hours('1h5m')).toString()).toBe(hours('3h30m'));
  });
  it.each([
    ['', 'TIME_EMPTY'], ['   ', 'TIME_EMPTY'], [null, 'TIME_EMPTY'],
    ['8.5h', 'TIME_FORMAT'], ['25', 'TIME_FORMAT'], ['5m4h', 'TIME_FORMAT'], ['4h4h', 'TIME_FORMAT'], ['abc', 'TIME_FORMAT'],
    ['4x', 'TIME_FORMAT'], ['-1h', 'TIME_FORMAT'], ['4h75m', 'TIME_FORMAT'], ['1d25h', 'TIME_FORMAT'], ['1m60s', 'TIME_FORMAT'],
  ])('%j → %s', (text, code) => {
    const r = parseDuration(text);
    expect(r.ok).toBe(false);
    expect(r.hours).toBeUndefined();
    expect(r.error.code).toBe(code);
    expect(r.error.message).toContain('4h15m');
  });
});

describe('checkPlateTimes — 1 min per plate (REQ-009, D-007(3), TC-064 data)', () => {
  it.each([
    [['4h15m', '4h10m'], '8h25m', true, '0'],
    [['4h15m', '4h12m'], '8h25m', true, '2'],
    [['4h15m', '4h13m'], '8h25m', false, '3'],
    [['4h15m', '4h1m'], '8h25m', false, '9'],
    [['7h51m', '1h14m', '1h14m'], '10h18m', true, '1'],
    [['2h25m', '1h5m'], '3h30m', true, '0'],
  ])('%j vs %s → consistent %s (off %s min)', (plates, total, consistent, off) => {
    const r = checkPlateTimes(plates, total);
    expect(r.ok).toBe(true);
    expect(r.consistent).toBe(consistent);
    expect(r.offMinutes).toBe(off);
    expect(r.allowedMinutes).toBe(plates.length);
  });
  it('reports bad time strings with their field', () => {
    expect(fields(checkPlateTimes(['4h', 'x'], '8h'))).toEqual(['plateTimes[1]']);
    expect(checkPlateTimes(['4h'], '').errors[0]).toMatchObject({ code: 'TIME_EMPTY', field: 'totalTime' });
  });
});

describe('validation errors (TC-031..038, TC-040)', () => {
  const bad = (input, over) => {
    const r = computeQuote({ ...F1_INPUT, ...input }, typeof over === 'function' ? over(defaultSettings()) : settings(over));
    expect(r.ok).toBe(false);
    expect(r.result).toBeUndefined();
    for (const e of r.errors) expect(e.message.length).toBeGreaterThan(10);
    return r;
  };
  it('defaults are valid', () => {
    expect(validateSettings(defaultSettings())).toEqual({ ok: true });
    expect(validateInput(F1_INPUT, defaultSettings())).toEqual({ ok: true });
  });
  it.each(['', null, undefined, 'abc', NaN, Infinity])('REQUIRED for %j', (v) => {
    expect(codes(bad({}, { tariffPerKWh: v }))).toEqual(['REQUIRED']);
    expect(bad({ slots: [{ ...S1[0], grams: v }, S1[1]] }).errors[0]).toMatchObject({ code: 'REQUIRED', field: 'slots[0].grams' });
    expect(codes(bad({ totalPrintHours: v }))).toEqual(['REQUIRED']);
  });
  it.each([-0.01, -1, '-1'])('NEGATIVE for %j on every setting and input number', (v) => {
    const paths = [
      'materials.0.spoolPricePerKg', 'materials.3.refillPricePerKg', 'materials.0.premiumPct', 'tariffPerKWh', 'powerProfilesWatts.PLA',
      'printer.price', 'printer.lifeHours', 'printer.depreciationPerHourOverride', 'packaging.direct.min', 'packaging.courier.default',
      'markups.wholesale.min', 'markups.retail.min', 'fees.commissionPct.min', 'fees.taxBufferPct.min', 'failedPrintAllowancePct',
    ];
    for (const p of paths) {
      const r = bad({}, (s) => {
        const keys = p.split('.');
        keys.slice(0, -1).reduce((o, k) => o[k], s)[keys.at(-1)] = v;
        return s;
      });
      expect(codes(r), p).toContain('NEGATIVE');
      expect(r.errors.find((e) => e.code === 'NEGATIVE').field).toBe(p.replace(/\.(\d+)\./, '[$1].'));
    }
    expect(bad({ slots: [{ ...S1[0], grams: v }, S1[1]] }).errors[0]).toMatchObject({ code: 'NEGATIVE', field: 'slots[0].grams' });
    expect(bad({ extraPrepMinutesPerPlate: v }).errors[0]).toMatchObject({ code: 'NEGATIVE', field: 'extraPrepMinutesPerPlate' });
    expect(bad({ totalPrintHours: v }).errors[0]).toMatchObject({ code: 'NEGATIVE', field: 'totalPrintHours' });
  });
  it('MIN_GT_MAX on every range (TC-032)', () => {
    const cases = { 'markups.retail': [4.0, 3.8], 'markups.wholesale': [2.2, 2.1], 'packaging.direct': [21, 20], 'packaging.courier': [41, 40], 'fees.commissionPct': [16, 15], 'fees.taxBufferPct': [6, 5] };
    for (const [path, [min, max]] of Object.entries(cases)) {
      const r = bad({}, (s) => {
        Object.assign(path.split('.').reduce((o, k) => o[k], s), { min, max });
        return s;
      });
      expect(r.errors).toEqual([expect.objectContaining({ code: 'MIN_GT_MAX', field: `${path}.min` })]);
    }
    const r = bad({}, (s) => ((s.markups.retail = { min: 4.0, max: 3.8, default: 3.4 }), s));
    expect(r.errors[0].message).toBe('Retail markup minimum (4) is higher than its maximum (3.8). Lower the minimum or raise the maximum.');
  });
  it('NOT_INTEGER / MIN_ONE / REQUIRED for quantity, order size, plates (TC-033)', () => {
    expect(codes(bad({ quantity: 0 }))).toEqual(['MIN_ONE']);
    expect(codes(bad({ quantity: -1 }))).toEqual(['MIN_ONE']);
    expect(codes(bad({ quantity: 1.5 }))).toEqual(['NOT_INTEGER']);
    expect(codes(bad({ quantity: '' }))).toEqual(['REQUIRED']);
    expect(codes(bad({ orderSize: 0 }))).toEqual(['MIN_ONE']);
    expect(codes(bad({ orderSize: 2.5 }))).toEqual(['NOT_INTEGER']);
    expect(codes(bad({ plates: 0 }))).toEqual(['MIN_ONE']);
    expect(codes(bad({ plates: 1.5 }))).toEqual(['NOT_INTEGER']);
    expect(run({ quantity: 1, orderSize: 1, plates: 1 }).cost.perPiece.hardCost.display).toBe('306.82');
    expect(run({ orderSize: undefined, extraPrepMinutesPerPlate: undefined }).tiers.direct.orderSize).toBe(1);
  });
  it('NO_SLOTS and ZERO_GRAMS (TC-034)', () => {
    expect(codes(bad({ slots: [] }))).toEqual(['NO_SLOTS']);
    expect(codes(bad({ slots: S1.map((s) => ({ ...s, grams: 0 })) }))).toEqual(['ZERO_GRAMS']);
  });
  it('UNKNOWN_MATERIAL / UNKNOWN_POWER_PROFILE (TC-035)', () => {
    expect(bad({ slots: [{ ...S1[0], materialId: '999' }] }).errors).toEqual([expect.objectContaining({ code: 'UNKNOWN_MATERIAL', field: 'slots[0].materialId' })]);
    expect(bad({}, (s) => ((s.materials[1].floorMaterialId = '999'), s)).errors).toEqual([expect.objectContaining({ code: 'UNKNOWN_MATERIAL', field: 'materials[1].floorMaterialId' })]);
    expect(bad({}, (s) => ((s.materials[3].powerProfile = 'ABS'), s)).errors).toEqual([expect.objectContaining({ code: 'UNKNOWN_POWER_PROFILE', field: 'materials[3].powerProfile' })]);
  });
  it('LIFE_HOURS_ZERO unless an override is set (TC-036)', () => {
    expect(codes(bad({}, (s) => ((s.printer.lifeHours = 0), s)))).toEqual(['LIFE_HOURS_ZERO']);
    const s = defaultSettings();
    s.printer.lifeHours = 0;
    s.printer.depreciationPerHourOverride = 17;
    expect(computeQuote(F1_INPUT, s).result.cost.batch.machine.display).toBe('143.08');
  });
  it('FEES_TOO_HIGH for gross up at ≥ 100% (TC-037)', () => {
    const fees = (cMax, tMax) => (s) => ((s.feeMethod = 'grossUp'), (s.fees.commissionPct.max = cMax), (s.fees.taxBufferPct.max = tMax), s);
    expect(codes(bad({}, fees(96, 5)))).toEqual(['FEES_TOO_HIGH']);
    expect(codes(bad({}, fees(95, 5)))).toEqual(['FEES_TOO_HIGH']);
    const r = computeQuote(F1_INPUT, fees(94.99, 5)(defaultSettings()));
    expect(r.ok).toBe(true);
    expect(Number(r.result.tiers.ecommerce.max.exact)).toBeGreaterThan(0);
    expect(computeQuote(F1_INPUT, fees(96, 5)((defaultSettings()))).ok).toBe(false);
    expect(computeQuote(F1_INPUT, ((s) => ((s.fees.commissionPct.max = 96), (s.fees.taxBufferPct.max = 5), s))(defaultSettings())).ok).toBe(true); // add on top: no limit
  });
  it('BAD_ENUM (TC-038)', () => {
    expect(bad({}, { feeMethod: 'net' }).errors).toEqual([expect.objectContaining({ code: 'BAD_ENUM', field: 'feeMethod' })]);
    expect(bad({}, { priceRounding: 2 }).errors).toEqual([expect.objectContaining({ code: 'BAD_ENUM', field: 'priceRounding' })]);
    expect(bad({}, { priceRounding: 3 }).errors[0].code).toBe('BAD_ENUM');
    expect(bad({ orderType: 'wholesale' }).errors).toEqual([expect.objectContaining({ code: 'BAD_ENUM', field: 'orderType' })]);
    expect(bad({ slots: [{ ...S1[0], useRefill: 'yes' }] }).errors).toEqual([expect.objectContaining({ code: 'BAD_ENUM', field: 'slots[0].useRefill' })]);
  });
  it('failed-print allowance limits (TC-040)', () => {
    expect(codes(bad({}, { failedPrintAllowancePct: -1 }))).toEqual(['NEGATIVE']);
    expect(codes(bad({}, { failedPrintAllowancePct: '' }))).toEqual(['REQUIRED']);
    expect(codes(bad({}, { failedPrintAllowancePct: 100 }))).toEqual(['OUT_OF_RANGE']);
    expect(codes(bad({}, { failedPrintAllowancePct: 150 }))).toEqual(['OUT_OF_RANGE']);
    expect(codes(bad({ failedPrintAllowancePct: 100 }))).toEqual(['OUT_OF_RANGE']);
    expect(run({}, { failedPrintAllowancePct: 99.99 }).inputsUsed.allowancePct).toBe('99.99');
  });
  it('collects several errors at once and returns no result', () => {
    const r = bad({ quantity: 0, plates: 1.5 }, { tariffPerKWh: -1 });
    expect(codes(r).sort()).toEqual(['MIN_ONE', 'NEGATIVE', 'NOT_INTEGER']);
  });
});

describe('money() never uses exponent form (INT-002)', () => {
  it.each([
    ['0.000000001', '0.000000001', '0.00'],
    ['0.00000012345', '0.00000012345', '0.00'],
    ['123456789012345678901234.5', '123456789012345678901234.5', '123456789012345678901234.50'],
    ['1e25', '10000000000000000000000000', '10000000000000000000000000.00'],
    ['76.7054318', '76.7054318', '76.71'],
  ])('%s', (v, exact, display) => {
    const m = money(new Dec(v));
    expect(m).toEqual({ exact, display });
    expect(m.exact).not.toMatch(/e/i);
  });
});
