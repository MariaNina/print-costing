import { describe, it, expect } from 'vitest';
import { validateSettings, formatErrors, checkNumber } from '../../../src/storage/validate.js';
import { effectiveDepreciationPerHour, defaultMaterials, defaultPrinterProfile, defaultPricingSettings } from '../../../src/storage/defaults.js';
import { defaultBundle } from './helpers.js';

const paths = (r) => r.errors.map((e) => e.path);

describe('defaults (TC-100)', () => {
  it('seed has 7 materials in order with floors and refill prices', () => {
    const m = defaultMaterials();
    expect(m.map((x) => x.name)).toEqual(['PETG Basic', 'PLA Lite', 'PLA Silk+', 'PLA Basic', 'PLA Matte', 'PETG HF', 'PLA Pure']);
    expect(m.map((x) => x.spoolPricePerKg)).toEqual([499, 640, 680, 699, 699, 699, 949]);
    expect(m.map((x) => x.refillPricePerKg)).toEqual([null, null, null, 599, 599, null, 849]);
    expect(m.map((x) => x.floorMaterialId)).toEqual([2, null, null, null, null, 2, null]);
    expect(m.map((x) => x.premiumPct)).toEqual([0, 0, 0, 0, 0, 0, 10]);
    expect(m.every((x) => x.useRefill === false)).toBe(true);
  });

  it('machine and pricing defaults match REQ-021/023/024/034/047', () => {
    const p = defaultPrinterProfile();
    expect(p).toMatchObject({ tariffPerKwh: 13, printerPrice: 50919, serviceLifeHours: 3000, depreciationMode: 'auto', isActive: 1 });
    expect(p.powerProfiles).toEqual([{ key: 'PLA', watts: 200 }, { key: 'PETG', watts: 250 }]);
    const s = defaultPricingSettings();
    expect(s).toMatchObject({ roundingStep: 5, feeMethod: 'addOnTop', failedPrintAllowancePct: 0 });
    expect(s.commissionPct).toEqual({ min: 12, max: 15, def: 13.5 });
  });

  it('returns fresh copies each call', () => {
    const a = defaultMaterials();
    a[0].name = 'changed';
    expect(defaultMaterials()[0].name).toBe('PETG Basic');
  });

  it('effective depreciation: auto ceil(50919/3000) = 17, override used when set', () => {
    expect(effectiveDepreciationPerHour(defaultPrinterProfile())).toBe(17);
    expect(effectiveDepreciationPerHour({ ...defaultPrinterProfile(), depreciationMode: 'override', depreciationOverridePerHour: 20 })).toBe(20);
  });
});

describe('validateSettings', () => {
  it('accepts the defaults and returns clean copies', () => {
    const r = validateSettings(defaultBundle());
    expect(r.ok).toBe(true);
    expect(r.value.materials).toHaveLength(7);
    expect(r.value.materials[0]).not.toHaveProperty('createdAt');
  });

  it('rejects a non-object', () => {
    expect(validateSettings(null).ok).toBe(false);
    expect(validateSettings([]).ok).toBe(false);
  });

  it('rejects blank, negative and letters on numbers (TC-103)', () => {
    const b = defaultBundle();
    b.materials[0].spoolPricePerKg = -1;
    b.materials[1].premiumPct = '';
    b.printerProfiles[0].tariffPerKwh = 'abc';
    b.pricingSettings.failedPrintAllowancePct = null;
    const r = validateSettings(b);
    expect(r.ok).toBe(false);
    expect(formatErrors(r.errors)).toEqual(expect.arrayContaining([
      'materials[0].spoolPricePerKg: must not be negative',
      'materials[1].premiumPct: is required',
      'printerProfiles[0].tariffPerKwh: must be a number',
      'pricingSettings.failedPrintAllowancePct: is required',
    ]));
  });

  it('range: equal bounds ok; min > max and default outside rejected (TC-104)', () => {
    const b = defaultBundle();
    b.pricingSettings.packagingDirect = { min: 20, max: 20, def: 20 };
    expect(validateSettings(b).ok).toBe(true);
    b.pricingSettings.packagingDirect = { min: 20.01, max: 20, def: 20 };
    b.pricingSettings.markupRetail = { min: 3, max: 3.8, def: 2.9 };
    const r = validateSettings(b);
    expect(paths(r)).toEqual(expect.arrayContaining(['pricingSettings.packagingDirect', 'pricingSettings.markupRetail.def']));
  });

  it('range: missing range and zero markup rejected; zero packaging allowed (TC-039)', () => {
    const b = defaultBundle();
    b.pricingSettings.packagingCourier = { min: 0, max: 0, def: 0 };
    expect(validateSettings(b).ok).toBe(true);
    b.pricingSettings.markupWholesale = { min: 0, max: 2, def: 1 };
    delete b.pricingSettings.taxOpsPct;
    const r = validateSettings(b);
    expect(paths(r)).toEqual(expect.arrayContaining(['pricingSettings.markupWholesale.min', 'pricingSettings.taxOpsPct']));
  });

  it('percents must be < 100 and commission.max + tax.max < 100', () => {
    const b = defaultBundle();
    b.pricingSettings.commissionPct = { min: 12, max: 95, def: 13 };
    b.pricingSettings.taxOpsPct = { min: 3, max: 5, def: 4 };
    expect(paths(validateSettings(b))).toContain('pricingSettings.taxOpsPct.max');
    b.pricingSettings.commissionPct = { min: 12, max: 100, def: 13 };
    b.pricingSettings.failedPrintAllowancePct = 100;
    expect(paths(validateSettings(b))).toEqual(expect.arrayContaining(['pricingSettings.commissionPct.max', 'pricingSettings.failedPrintAllowancePct']));
  });

  it('enums: rounding step, fee method, depreciation mode', () => {
    const b = defaultBundle();
    b.pricingSettings.roundingStep = 2;
    b.pricingSettings.feeMethod = 'x';
    b.printerProfiles[0].depreciationMode = 'manual';
    expect(paths(validateSettings(b))).toEqual(expect.arrayContaining(['pricingSettings.roundingStep', 'pricingSettings.feeMethod', 'printerProfiles[0].depreciationMode']));
    for (const step of [0, 1, 5, 10]) {
      const ok = defaultBundle();
      ok.pricingSettings.roundingStep = step;
      expect(validateSettings(ok).ok).toBe(true);
    }
  });

  it('override mode needs a value ≥ 0; auto keeps null (TC-105)', () => {
    const b = defaultBundle();
    b.printerProfiles[0].depreciationMode = 'override';
    expect(paths(validateSettings(b))).toContain('printerProfiles[0].depreciationOverridePerHour');
    b.printerProfiles[0].depreciationOverridePerHour = -1;
    expect(paths(validateSettings(b))).toContain('printerProfiles[0].depreciationOverridePerHour');
    b.printerProfiles[0].depreciationOverridePerHour = 20;
    expect(validateSettings(b).ok).toBe(true);
  });

  it('service life 0 and watts 0 rejected (TC-036, TC-103)', () => {
    const b = defaultBundle();
    b.printerProfiles[0].serviceLifeHours = 0;
    b.printerProfiles[0].powerProfiles[0].watts = 0;
    expect(paths(validateSettings(b))).toEqual(expect.arrayContaining(['printerProfiles[0].serviceLifeHours', 'printerProfiles[0].powerProfiles[0].watts']));
  });

  it('power profiles: duplicate keys, empty list, too many', () => {
    const b = defaultBundle();
    b.printerProfiles[0].powerProfiles = [{ key: 'PLA', watts: 1 }, { key: 'PLA', watts: 2 }, { key: 'PETG', watts: 3 }];
    expect(paths(validateSettings(b))).toContain('printerProfiles[0].powerProfiles[1].key');
    b.printerProfiles[0].powerProfiles = [];
    expect(paths(validateSettings(b))).toContain('printerProfiles[0].powerProfiles');
    b.printerProfiles[0].powerProfiles = Array.from({ length: 11 }, (_, i) => ({ key: `K${i}`, watts: 1 }));
    expect(paths(validateSettings(b))).toContain('printerProfiles[0].powerProfiles');
  });

  it('exactly one active printer profile; at least one profile', () => {
    const b = defaultBundle();
    b.printerProfiles.push({ ...defaultPrinterProfile(), id: 2 });
    expect(paths(validateSettings(b))).toContain('printerProfiles');
    b.printerProfiles = [];
    expect(paths(validateSettings(b))).toContain('printerProfiles');
  });

  it('material names: blank, too long, duplicate case-insensitive (TC-103)', () => {
    const b = defaultBundle();
    b.materials[0].name = '   ';
    b.materials[1].name = 'x'.repeat(61);
    b.materials[2].name = 'pla basic';
    expect(paths(validateSettings(b))).toEqual(expect.arrayContaining(['materials[0].name', 'materials[1].name', 'materials[3].name']));
  });

  it('floor: itself and unknown id rejected', () => {
    const b = defaultBundle();
    b.materials[1].floorMaterialId = 2;
    b.materials[2].floorMaterialId = 99;
    expect(paths(validateSettings(b))).toEqual(expect.arrayContaining(['materials[1].floorMaterialId', 'materials[2].floorMaterialId']));
  });

  it('material power profile must exist on the active printer', () => {
    const b = defaultBundle();
    b.materials[0].powerProfile = 'ABS';
    expect(paths(validateSettings(b))).toContain('materials[0].powerProfile');
  });

  it('material ids unique; materials list 1..200', () => {
    const b = defaultBundle();
    b.materials[1].id = 1;
    b.materials[0].floorMaterialId = null;
    b.materials[5].floorMaterialId = null;
    expect(paths(validateSettings(b))).toContain('materials[1].id');
    b.materials = [];
    expect(paths(validateSettings(b))).toContain('materials');
  });

  it('use refill is forced off when there is no refill price; trims names; drops unknown fields', () => {
    const b = defaultBundle();
    b.materials[0].useRefill = true;
    b.materials[1].name = '  PLA Lite  ';
    b.materials[1].evil = 'x';
    const r = validateSettings(b);
    expect(r.ok).toBe(true);
    expect(r.value.materials[0].useRefill).toBe(false);
    expect(r.value.materials[1].name).toBe('PLA Lite');
    expect(r.value.materials[1]).not.toHaveProperty('evil');
  });

  it('checkNumber: integer and min options', () => {
    const e = [];
    expect(checkNumber(1.5, 'a', e, { integer: true })).toBeUndefined();
    expect(checkNumber(0, 'b', e, { min: 1 })).toBeUndefined();
    expect(checkNumber(Infinity, 'c', e)).toBeUndefined();
    expect(formatErrors(e)).toEqual(['a: must be a whole number', 'b: must be at least 1', 'c: must be a number']);
  });
});
