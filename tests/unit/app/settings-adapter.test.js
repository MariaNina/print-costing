// INT-002: storage settings → engine settings. Seed defaults must cost the EXPECTED.md samples
// exactly as the engine's own defaults do.
import { describe, it, expect } from 'vitest';
import { computeQuote, parseDuration, validateSettings, defaultSettings } from '../../../src/engine/index.js';
import { defaultMaterials, defaultPrinterProfile, defaultPricingSettings } from '../../../src/storage/index.js';
import {
  toEngineSettings, toStoragePricingPatch, toEngineInput, toEngineMaterialId, fromEngineMaterialId,
} from '../../../src/app/settings-adapter.js';

const seed = () => ({ materials: defaultMaterials(), printerProfile: defaultPrinterProfile(), pricingSettings: defaultPricingSettings() });
const PLA_BASIC = defaultMaterials().find((m) => m.name === 'PLA Basic').id; // storage id (number)
const heads = (r) => ['wholesale', 'retail', 'direct', 'ecommerce'].map((t) => r.tiers[t].headline.rounded);
const quote = (slots, time, plates, quantity, settings = toEngineSettings(seed())) => {
  const input = toEngineInput({ slots, totalPrintHours: parseDuration(time).hours, plates, extraPrepMinutesPerPlate: 0, quantity, orderSize: 1, orderType: null, failedPrintAllowancePct: null });
  const r = computeQuote(input, settings);
  expect(r.errors).toBeUndefined();
  return r.result;
};
const sample01 = (settings) => quote([{ slot: 1, grams: '200.04', materialId: PLA_BASIC }, { slot: 2, grams: '2.90', materialId: PLA_BASIC }], '8h25m', 2, 4, settings);

describe('toEngineSettings (storage seed defaults)', () => {
  const e = toEngineSettings(seed());
  it('passes engine validation', () => expect(validateSettings(e)).toEqual({ ok: true }));
  it('maps ids, tariff, ranges and rounding', () => {
    expect(e.materials.map((m) => m.id)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(e.materials[0].floorMaterialId).toBe('2'); // PETG Basic → PLA Lite
    expect(e.materials[1].floorMaterialId).toBeNull();
    expect(e.tariffPerKWh).toBe(13);
    expect(e.powerProfilesWatts).toEqual({ PLA: 200, PETG: 250 });
    expect(e.printer).toMatchObject({ price: 50919, lifeHours: 3000, depreciationPerHourOverride: null });
    expect(e.packaging.direct).toEqual({ min: 10, max: 20, default: 15 });
    expect(e.fees.taxBufferPct).toEqual({ min: 3, max: 5, default: 4 });
    expect(e.priceRounding).toBe(5);
  });
  it('matches the engine defaults except for ids and names', () => {
    const d = defaultSettings();
    const strip = (s) => ({
      ...s,
      materials: s.materials.map((m) => ({ ...m, id: null, name: null, floorMaterialId: m.floorMaterialId != null })),
      printer: { ...s.printer, id: null, name: null },
    });
    expect(strip(e)).toEqual(strip(d));
  });
  it('roundingStep 0 → priceRounding null; override mode → override value', () => {
    const s = seed();
    s.pricingSettings.roundingStep = 0;
    Object.assign(s.printerProfile, { depreciationMode: 'override', depreciationOverridePerHour: 20 });
    const e2 = toEngineSettings(s);
    expect(e2.priceRounding).toBeNull();
    expect(e2.printer.depreciationPerHourOverride).toBe(20);
    expect(validateSettings(e2)).toEqual({ ok: true });
  });
  it('auto mode ignores a stale override value', () => {
    const s = seed();
    s.printerProfile.depreciationOverridePerHour = 99;
    expect(toEngineSettings(s).printer.depreciationPerHourOverride).toBeNull();
  });
});

describe('engine costing on storage defaults matches EXPECTED.md', () => {
  it('sample-01: qty 4, PLA Basic ₱699', () => {
    const r = sample01();
    expect([r.cost.batch.hardCost.display, r.cost.perPiece.hardCost.display]).toEqual(['306.82', '76.71']);
    expect(heads(r)).toEqual(['155', '265', '280', '345']);
  });
  it('sample-02: 6 keychains, slots 1 and 3', () => {
    const r = quote([{ slot: 1, grams: '66.29', materialId: PLA_BASIC }, { slot: 3, grams: '67.61', materialId: PLA_BASIC }], '10h18m', 3, 6);
    expect([r.cost.batch.hardCost.display, r.cost.perPiece.hardCost.display]).toEqual(['295.48', '49.25']);
    expect(heads(r)).toEqual(['100', '170', '185', '235']);
  });
  it('sample-03: qty 1', () => {
    const r = quote([{ slot: 1, grams: '71.59', materialId: PLA_BASIC }, { slot: 2, grams: '1.42', materialId: PLA_BASIC }], '3h30m', 2, 1);
    expect(r.cost.batch.hardCost.display).toBe('119.63');
    expect(heads(r)).toEqual(['240', '410', '425', '515']);
  });
  it('rounding "none" (step 0) gives 2-dp prices', () => {
    const s = seed();
    s.pricingSettings.roundingStep = 0;
    expect(sample01(toEngineSettings(s)).tiers.wholesale.headline.rounded).toBe('153.41');
  });
});

describe('reverse mapping and ids', () => {
  it('pricing patch round-trips to the storage shape', () => {
    const ps = defaultPricingSettings();
    delete ps.key;
    delete ps.updatedAt;
    expect(toStoragePricingPatch(toEngineSettings(seed()))).toEqual(ps);
    const none = toStoragePricingPatch({ ...toEngineSettings(seed()), priceRounding: null });
    expect(none.roundingStep).toBe(0);
  });
  it('material ids', () => {
    expect([toEngineMaterialId(4), toEngineMaterialId(null)]).toEqual(['4', null]);
    expect([fromEngineMaterialId('4'), fromEngineMaterialId('pla-basic'), fromEngineMaterialId(null)]).toEqual([4, null, null]);
  });
  it('toEngineInput does not change the caller input', () => {
    const input = { quantity: 1, slots: [{ slot: 1, grams: '1', materialId: 4 }] };
    expect(toEngineInput(input).slots[0].materialId).toBe('4');
    expect(input.slots[0].materialId).toBe(4);
  });
});
