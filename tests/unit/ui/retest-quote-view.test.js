// RETEST-001 / DQ-001 defects in the saved quote view model:
// DEF-102 ranges are the exact 2-dp min–max (same as Result, PDF, CSV); headlines stay rounded.
// DEF-103 number formats follow DESIGN_SPEC §7 (percent 1 dp, markup "2.0×", grams 2 dp, hours 2 dp).
import { describe, it, expect } from 'vitest';
import { quoteViewModel } from '../../../src/ui/screens/history-model.js';
import { storedQuote } from '../../helpers/quotes.js';

const q = { id: 7, ...storedQuote(0, { itemName: 'Keychain', createdAt: Date.UTC(2026, 11, 18, 6, 5) }) };

describe('DEF-102 quote view ranges are exact', () => {
  it('sample-01 ranges equal the Result / PDF / CSV ranges', () => {
    const vm = quoteViewModel(q);
    expect(vm.prices.map((p) => p.range)).toEqual([
      'Range ₱145.74 – ₱161.08',
      'Range ₱230.12 – ₱291.48',
      'Range ₱240.12 – ₱311.48',
      'Range ₱293.38 – ₱397.78',
    ]);
    // Headlines stay rounded to the ₱5 step.
    expect(vm.prices.map((p) => p.headline)).toEqual(['₱155.00', '₱265.00', '₱280.00', '₱345.00']);
  });
});

describe('DEF-103 quote view number formats', () => {
  const vm = quoteViewModel(q);
  const snapAll = Object.fromEntries(vm.snapshot.flatMap((g) => g.items));
  it('margins keep 1 decimal, markups 1 decimal with ×', () => {
    expect(vm.prices[1].profit).toBe('Profit ₱188.29 · margin 71.1%');
    expect(vm.prices[0].basis).toBe('2.0× markup (1.9× – 2.1×)');
    expect(vm.prices[1].basis).toBe('3.4× markup (3.0× – 3.8×)');
    expect(snapAll.Wholesale).toBe('2.0× (1.9× – 2.1×)');
    expect(snapAll.Retail).toBe('3.4× (3.0× – 3.8×)');
  });
  it('percents 1 decimal with trailing zero', () => {
    expect(snapAll['Tax and ops buffer']).toBe('4.0% (3.0% – 5.0%)');
    expect(snapAll.Commission).toBe('13.5% (12.0% – 15.0%)');
    expect(snapAll['Failed-print allowance']).toBe('0.0%');
    expect(vm.prices[3].basis).toContain('17.5% fees');
  });
  it('a whole-number margin shows one decimal (56.0%)', () => {
    const r = structuredClone(q.results);
    r.tiers.retail.marginPct = { exact: '56', display: '56.00' };
    expect(quoteViewModel({ ...q, results: r }).prices[1].profit).toMatch(/margin 56\.0%$/);
  });
  it('grams 2 dp and decimal hours 2 dp in the cost lines', () => {
    const cost = Object.fromEntries(vm.cost.map((c) => [c.label, c.note]));
    expect(cost.Filament).toBe('(202.94 g)');
    expect(cost.Electricity).toBe('(200 W × 8.42 h × ₱13.00/kWh)');
    expect(cost.Machine).toBe('(₱17.00/h × 8.42 h)');
    const j = Object.fromEntries(vm.job.map((r) => [r.label, r.value]));
    expect(j['Total filament']).toBe('202.94 g');
    const g = structuredClone(q);
    g.inputs.job.slots = [{ slot: 1, grams: 133.9 }];
    g.inputs.job.totalGrams = 133.9;
    expect(quoteViewModel(g).cost[0].note).toBe('(133.90 g)');
  });
});
