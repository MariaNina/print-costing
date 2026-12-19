// FE-005 Settings view logic: inline validation (REQ-027), filament editor, delete guard (D-007 6).
import { describe, it, expect } from 'vitest';
import {
  parseField, fieldMessage, checkRange, feesTooHigh, validateMaterialDraft, materialToDraft, deleteBlockedText,
  floorUsers, storageErrorLines, formatPeso, listJoin, autoDepreciation, saveStatusText, countErrors, toInputText,
  lastExportText, formatDateTime,
} from '../../../src/ui/screens/settings-model.js';
import { defaultMaterials } from '../../../src/storage/defaults.js';

describe('parseField', () => {
  it.each([
    ['12.5', 12.5], ['0', 0], ['50,919', 50919], [' 3 ', 3], ['.5', 0.5],
  ])('%s → %s', (t, v) => expect(parseField(t)).toEqual({ value: v, code: null }));
  it('blank is required unless optional', () => {
    expect(parseField('').code).toBe('blank');
    expect(parseField('   ').code).toBe('blank');
    expect(parseField('', { optional: true })).toEqual({ value: null, code: null });
  });
  it('rejects negatives, text, zero (gt0) and ≥ 100 (lt100)', () => {
    expect(parseField('-2').code).toBe('neg');
    expect(parseField('abc').code).toBe('nan');
    expect(parseField('1e3').code).toBe('nan');
    expect(parseField('0', { gt0: true }).code).toBe('zero');
    expect(parseField('100', { lt100: true }).code).toBe('ge100');
    expect(parseField('99.9', { lt100: true }).code).toBeNull();
  });
  it('messages say what is wrong and what to do', () => {
    expect(fieldMessage('neg', 'Electricity tariff')).toBe("Electricity tariff can't be negative. Enter 0 or more.");
    expect(fieldMessage('blank', 'Spool price')).toBe('Spool price is required. Enter a number.');
    expect(fieldMessage(null, 'x')).toBeNull();
  });
});

describe('checkRange', () => {
  it('accepts min ≤ default ≤ max', () => {
    expect(checkRange({ min: '1.9', max: '2.1', def: '2' })).toEqual({ ok: true, msgs: [], bad: {}, value: { min: 1.9, max: 2.1, def: 2 } });
  });
  it('rejects min > max with both values in the message', () => {
    const r = checkRange({ min: '2.3', max: '2.1', def: '2.2' }, {}, 'Wholesale markup');
    expect(r.ok).toBe(false);
    expect(r.bad).toEqual({ min: true, max: true });
    expect(r.msgs).toEqual(["Min (2.3) can't be more than max (2.1). Lower the min or raise the max."]);
  });
  it('rejects blank and negative parts, naming each', () => {
    const r = checkRange({ min: '-1', max: '40', def: '' }, {}, 'Courier / e-commerce order');
    expect(r.bad).toEqual({ min: true, def: true });
    expect(r.msgs).toEqual([
      "Courier / e-commerce order min can't be negative. Enter 0 or more.",
      'Courier / e-commerce order default is required. Enter a number.',
    ]);
  });
  it('rejects a default outside min–max', () => {
    expect(checkRange({ min: '10', max: '20', def: '25' }).msgs).toEqual(['Default (25) must be between min and max.']);
  });
  it('applies field options (markup > 0, percent < 100)', () => {
    expect(checkRange({ min: '0', max: '2', def: '1' }, { gt0: true }).bad).toEqual({ min: true });
    expect(checkRange({ min: '12', max: '100', def: '13' }, { lt100: true }).bad).toEqual({ max: true });
  });
  it('fees: commission max + tax max must stay under 100', () => {
    expect(feesTooHigh({ max: 60 }, { max: 40 })).toMatch(/less than 100%/);
    expect(feesTooHigh({ max: 15 }, { max: 5 })).toBeNull();
  });
});

describe('filament editor', () => {
  const mats = defaultMaterials();
  it('round-trips a material through the draft', () => {
    const d = materialToDraft(mats[3]);
    expect(d).toMatchObject({ id: 4, name: 'PLA Basic', spool: '699.00', refill: '599.00', premium: '0', powerProfile: 'PLA' });
    const v = validateMaterialDraft(d, mats);
    expect(v.ok).toBe(true);
    expect(v.patch).toEqual({ name: 'PLA Basic', spoolPricePerKg: 699, refillPricePerKg: 599, useRefill: false, powerProfile: 'PLA', floorMaterialId: null, premiumPct: 0 });
  });
  it('rejects blank name, duplicate name, negative and blank prices', () => {
    expect(validateMaterialDraft({ ...materialToDraft(null), powerProfile: 'PLA' }, mats).errors).toEqual({
      name: 'Enter a filament name.', spool: 'Spool price is required. Enter a number.',
    });
    const dup = validateMaterialDraft({ ...materialToDraft(null), name: ' pla basic ', spool: '-5', refill: 'x', premium: '-1', powerProfile: 'PLA' }, mats);
    expect(dup.errors).toEqual({
      name: 'A filament called “pla basic” already exists.',
      spool: "Spool price can't be negative. Enter 0 or more.",
      refill: 'Refill price: enter a number, like 12.50.',
      premium: "Premium can't be negative. Enter 0 or more.",
    });
  });
  it('blank refill turns use-refill off', () => {
    const v = validateMaterialDraft({ ...materialToDraft(mats[0]), refill: '', useRefill: true }, mats);
    expect(v.patch.useRefill).toBe(false);
    expect(v.patch.refillPricePerKg).toBeNull();
  });
});

describe('delete guard (D-007 item 6)', () => {
  const mats = defaultMaterials();
  it('PLA Lite is the floor of PETG Basic and PETG HF', () => {
    expect(floorUsers(2, mats).map((m) => m.name)).toEqual(['PETG Basic', 'PETG HF']);
    const t = deleteBlockedText(mats[1], mats);
    expect(t.title).toBe("Can't delete PLA Lite");
    expect(t.text).toBe('PETG Basic and PETG HF use PLA Lite as their price floor, so their selling prices depend on it. To delete PLA Lite, first edit those filaments and set Price floor to another filament or None.');
    expect(t.firstUser.name).toBe('PETG Basic');
  });
  it('a filament nobody uses as a floor can be deleted', () => {
    expect(deleteBlockedText(mats[4], mats)).toBeNull();
  });
});

describe('formatting and status', () => {
  it('formats pesos and lists', () => {
    expect(formatPeso(50919)).toBe('₱50,919.00');
    expect(formatPeso(null)).toBe('—');
    expect(listJoin(['A'])).toBe('A');
    expect(listJoin(['A', 'B', 'C'])).toBe('A, B and C');
    expect(toInputText(13, { money: true })).toBe('13.00');
    expect(toInputText(null)).toBe('');
  });
  it('auto depreciation rounds up to the peso (Q-005)', () => {
    expect(autoDepreciation(50919, 3000)).toEqual({ raw: 50919 / 3000, up: 17 });
    expect(autoDepreciation(1, 0)).toBeNull();
  });
  it('counts fields with errors for the status chip', () => {
    const m = new Map([['a', ['x']], ['b', []], ['c', ['y', 'z']]]);
    expect(countErrors(m)).toBe(2);
    expect(saveStatusText(0)).toBe('Saved');
    expect(saveStatusText(1)).toBe('1 field to fix · not saved');
    expect(saveStatusText(3)).toBe('3 fields to fix · not saved');
  });
  it('dates are shown in Philippine time', () => {
    expect(formatDateTime(Date.UTC(2026, 11, 18, 6, 5))).toBe('18 Dec 2026, 2:05 PM');
    expect(lastExportText(null)).toBe('Last export: never.');
  });
  it('storage errors read as plain lines', () => {
    const mats = defaultMaterials();
    expect(storageErrorLines([
      { path: 'materials[2].spoolPricePerKg', message: 'must not be negative' },
      { path: 'printerProfiles[0].tariffPerKwh', message: 'is required' },
      { path: 'pricingSettings.packagingCourier', message: 'minimum must not be higher than maximum' },
      { path: '', message: 'The file is not valid JSON.' },
    ], { materials: mats })).toEqual([
      'Filament 3 “PLA Silk+”, spool price: must not be negative',
      'Machine, electricity tariff: is required',
      'Courier / e-commerce order: minimum must not be higher than maximum',
      'The file is not valid JSON.',
    ]);
  });
});

describe('toInputText decimals', () => {
  it('keeps at least dp decimals', () => {
    expect(toInputText(2, { dp: 1 })).toBe('2.0');
    expect(toInputText(13.5, { dp: 1 })).toBe('13.5');
    expect(toInputText(1.95, { dp: 1 })).toBe('1.95');
  });
});
