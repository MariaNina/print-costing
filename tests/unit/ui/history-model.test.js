// FE-006 History view logic: paging, row values, read-only view model from the saved record.
import { describe, it, expect } from 'vitest';
import {
  PAGE_SIZE, pageCount, clampPage, pagerItems, showingText, countText, rowValues, quoteViewModel, hoursText, quoteTitle,
} from '../../../src/ui/screens/history-model.js';
import { storedQuote } from '../../helpers/quotes.js';

describe('paging', () => {
  it('15 per page; 1,000 quotes = 67 pages', () => {
    expect(PAGE_SIZE).toBe(15);
    expect(pageCount(0)).toBe(1);
    expect(pageCount(15)).toBe(1);
    expect(pageCount(16)).toBe(2);
    expect(pageCount(1000)).toBe(67);
    expect(clampPage(99, 67)).toBe(67);
    expect(clampPage(0, 67)).toBe(1);
    expect(clampPage('x', 3)).toBe(1);
  });
  it('page buttons with gaps', () => {
    expect(pagerItems(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pagerItems(1, 67)).toEqual([1, 2, '…', 66, 67]);
    expect(pagerItems(10, 67)).toEqual([1, 2, '…', 9, 10, 11, '…', 66, 67]);
    expect(pagerItems(67, 67)).toEqual([1, 2, '…', 66, 67]);
    expect(pagerItems(3, 67)).toEqual([1, 2, 3, 4, '…', 66, 67]);
  });
  it('texts', () => {
    expect(showingText(0, 15, 1000)).toBe('Showing 1–15 of 1,000');
    expect(showingText(990, 10, 1000, 'key')).toBe('Showing 991–1,000 of 1,000 matching “key”');
    expect(countText(1)).toBe('1 saved quote · newest first · times in Philippine time');
    expect(countText(1000)).toBe('1,000 saved quotes · newest first · times in Philippine time');
    expect(hoursText(8 + 25 / 60)).toBe('8h 25m');
    expect(hoursText(0.75)).toBe('45m');
    expect(quoteTitle({ itemName: '' })).toBe('Untitled quote');
  });
});

describe('rows and the read-only view', () => {
  const q = { id: 7, ...storedQuote(0, { itemName: 'Dragon <b>stand</b>', createdAt: Date.UTC(2026, 11, 18, 6, 5) }) };
  it('row values come from summary', () => {
    expect(rowValues(q)).toEqual({
      id: 7, title: 'Dragon <b>stand</b>', untitled: false, date: '18 Dec 2026, 2:05 PM', quantity: '4',
      wholesale: '₱155.00', retail: '₱265.00', directOrder: '₱280.00', ecommerce: '₱345.00',
    });
    expect(rowValues({ ...q, itemName: '' }).untitled).toBe(true);
  });
  it('view model shows the saved results and snapshot', () => {
    const vm = quoteViewModel(q);
    expect(vm.meta).toBe('Saved 18 Dec 2026, 2:05 PM · Quantity 4 · Order size 1 · From screenshot');
    expect(vm.prices.map((p) => [p.key, p.headline, p.highlight])).toEqual([
      ['wholesale', '₱155.00', false], ['retail', '₱265.00', true], ['direct', '₱280.00', false], ['ecommerce', '₱345.00', false],
    ]);
    expect(vm.prices[0].range).toBe('Range ₱150.00 – ₱165.00');
    expect(vm.prices[1].profit).toBe('Profit ₱188.29 · margin 71.1%');
    expect(vm.prices[3].basis).toBe('Order of 1 · incl. ₱30.00 packaging + 17.5% fees, added on top');
    expect(vm.cost.map((c) => c.value)).toEqual(['₱141.86', '₱21.88', '₱143.08', '₱0.00', '₱306.82', '₱76.71']);
    expect(vm.job[0]).toEqual({ label: 'Slot 1 · PLA Basic', value: '200.04 g' });
    expect(vm.job.find((r) => r.label === 'Print time').value).toBe('8h 25m');
    const machine = Object.fromEntries(vm.snapshot[0].items);
    expect(machine).toMatchObject({ Tariff: '₱13.00/kWh', 'Power used': 'PLA · 200 W', Depreciation: '₱17.00/h (auto)' });
    expect(vm.snapshot.at(-1).items).toContainEqual(['Rounding', 'Up to ₱5']);
  });
  it('a partial record never throws; missing values show —', () => {
    const vm = quoteViewModel({ id: 1, createdAt: 0, summary: {}, inputs: { quantity: 1 } });
    expect(vm.prices[0].headline).toBe('—');
    expect(vm.cost[0].value).toBe('—');
  });
});
