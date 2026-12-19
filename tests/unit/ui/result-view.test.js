import { describe, it, expect } from 'vitest';
import { resultViewModel } from '../../../src/ui/screens/result.js';
import { priceQuote, manualForm, newSlot, newDetails } from '../../../src/app/quote-model.js';
import { defaultMaterials, defaultPrinterProfile, defaultPricingSettings } from '../../../src/storage/index.js';

const SETTINGS = { materials: defaultMaterials(), printerProfile: defaultPrinterProfile(), pricingSettings: defaultPricingSettings() };

function vmFor(patch = {}, slotsPatch) {
  const f = manualForm();
  f.slots = [newSlot('1', '200.04'), newSlot('2', '2.90')];
  f.slots.forEach((s) => { s.materialId = 4; });
  slotsPatch?.(f.slots);
  f.total.v = '202.94';
  f.plates = [{ v: '4h15m', c: null }, { v: '4h10m', c: null }];
  f.time.v = '8h25m';
  const d = { ...newDetails(), qty: '4', ...patch };
  const out = priceQuote(f, d, SETTINGS);
  return resultViewModel(out.result, out.settings, { form: f, details: { ...d, orderSize: out.input.orderSize }, materials: SETTINGS.materials });
}

describe('resultViewModel (UX-002 §11.5)', () => {
  it('sample-01: headlines with 2 decimals, ranges, net profit lines, retail is the main price', () => {
    const vm = vmFor();
    expect(vm.title).toBe('Untitled quote');
    expect(vm.meta).toBe('2 slots · PLA Basic · 2 plates · Quantity 4 per print · Order of 1');
    expect(vm.stats).toEqual([['Batch hard cost', '₱306.82'], ['Per piece', '₱76.71'], ['Grams', '202.94 g'], ['Print hours', '8.42 h']]);
    const c = Object.fromEntries(vm.cards.map((x) => [x.key, x]));
    expect(Object.values(c).map((x) => x.headline)).toEqual(['₱155.00', '₱265.00', '₱280.00', '₱345.00']);
    expect(c.wholesale.range).toBe('Range ₱145.74 – ₱161.08');
    expect(c.wholesale.basis).toBe('2.0× markup (1.9× – 2.1×)');
    expect(c.retail).toMatchObject({ highlighted: true, badge: 'Main price', profit: '188.29', margin: '71.05%' });
    expect(c.direct).toMatchObject({ profit: '188.29', margin: '67.25%', profitBasis: 'After ₱15.00 packaging and ₱76.71 hard cost.' });
    expect(c.ecommerce.profitBasis).toBe('After ₱60.38 platform fees, ₱30.00 packaging and ₱76.71 hard cost.');
    expect(c.ecommerce.basis).toBe('Retail × 1 + ₱30.00 packaging, + 13.5% commission + 4.0% tax buffer');
    expect(vm.lines.map((l) => l.basis)).toEqual(['202.94 g × ₱0.699/g', '200 W × 8.42 h × ₱13.00/kWh', '8.42 h × ₱17.00/h', '0% (Settings)']);
    expect(vm.total).toEqual({ batch: '306.82', piece: '76.71' });
    expect(vm.footnote).toBe('Print hours = 8h25m + 0 min prep. Lines are rounded for display; totals use full precision.');
  });

  it('order type highlights its card; order size shows in units and hard cost', () => {
    const vm = vmFor({ orderType: 'direct', os: '3', name: '  Keychain ' });
    const c = Object.fromEntries(vm.cards.map((x) => [x.key, x]));
    expect(c.direct).toMatchObject({ highlighted: true, badge: 'Your order type', unit: 'order of 3' });
    expect(c.retail.highlighted).toBe(false);
    expect(c.direct.profitBasis).toBe('After ₱15.00 packaging and ₱230.12 hard cost (3 pcs).');
    expect(vm.title).toBe('Keychain');
    expect(vmFor({ prep: '5' }).footnote).toContain('8h25m + 10 min prep');
  });

  it('mixed slot rates say "each slot’s ₱/g"', () => {
    const vm = vmFor({}, (s) => { s[0].materialId = 1; });
    expect(vm.lines[0].basis).toBe('202.94 g × each slot’s ₱/g');
    expect(vm.meta).toContain('PETG Basic, PLA Basic');
  });
});
