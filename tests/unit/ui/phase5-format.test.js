// Phase 5 UI defects in the pure view logic: DEF-006 (negative margin), DEF-M004 (order size
// thousands separator), DEF-M002 (long headlines shrink to fit).
import { describe, it, expect } from 'vitest';
import { count, marginPct, fitHeadline, peso } from '../../../src/ui/format.js';
import { formatPeso } from '../../../src/ui/screens/settings-model.js';
import { quoteViewModel } from '../../../src/ui/screens/history-model.js';
import { resultViewModel } from '../../../src/ui/screens/result.js';
import { copyText } from '../../../src/export/text.js';
import { priceQuote, manualForm, newSlot, newDetails } from '../../../src/app/quote-model.js';
import { defaultMaterials, defaultPrinterProfile, defaultPricingSettings } from '../../../src/storage/index.js';
import { storedQuote, seedSettings, sampleInputs, pricedDraft } from '../../helpers/quotes.js';

const MINUS = '\u2212';

function vmFor(details = {}, pricing = (p) => p) {
  const settings = { materials: defaultMaterials(), printerProfile: defaultPrinterProfile(), pricingSettings: pricing(defaultPricingSettings()) };
  const f = manualForm();
  f.slots = [newSlot('1', '200.04'), newSlot('2', '2.90')];
  f.slots.forEach((s) => { s.materialId = 4; });
  f.total.v = '202.94';
  f.plates = [{ v: '4h15m', c: null }, { v: '4h10m', c: null }];
  f.time.v = '8h25m';
  const d = { ...newDetails(), qty: '4', ...details };
  const out = priceQuote(f, d, settings);
  if (!out.ok) throw new Error(JSON.stringify(out.errors));
  return resultViewModel(out.result, out.settings, { form: f, details: { ...d, orderSize: out.input.orderSize }, materials: settings.materials });
}
const halfWholesale = (p) => ({ ...p, markupWholesale: { min: 0.5, def: 0.5, max: 0.5 } });

describe('format helpers', () => {
  it('count groups thousands', () => {
    expect(count(100000)).toBe('100,000');
    expect(count('1500')).toBe('1,500');
    expect(count(7)).toBe('7');
  });
  it('marginPct uses a true minus', () => {
    expect(marginPct('-91.76')).toBe(`${MINUS}91.76%`);
    expect(marginPct('71.05')).toBe('71.05%');
    expect(marginPct(null)).toBe('—');
  });
  it('formatPeso (History, Settings) uses a true minus like peso()', () => {
    expect(formatPeso(-36.71)).toBe(`${MINUS}₱36.71`);
    expect(peso(-36.71)).toBe(`${MINUS}₱36.71`);
  });
  it('fitHeadline sets the fitted length from the text (DEF-101)', () => {
    const el = { textContent: '₱999,999.99', style: { props: {}, setProperty(k, v) { this.props[k] = v; } } };
    fitHeadline(el);
    expect(el.style.props['--fit-len']).toBe('11');
    fitHeadline(el, '₱5.00');
    expect(el.style.props['--fit-len']).toBe('6');
  });
});

describe('DEF-006 negative margin on Result', () => {
  it('margin −91.76% with U+2212 and flagged as a loss', () => {
    const c = Object.fromEntries(vmFor({}, halfWholesale).cards.map((x) => [x.key, x]));
    expect(c.wholesale.margin).toBe(`${MINUS}91.76%`);
    expect(c.wholesale.marginLoss).toBe(true);
    expect(c.retail.marginLoss).toBe(false);
  });
});

describe('DEF-M004 order size thousands separator', () => {
  it('Result meta, card units, profit basis and copy text', () => {
    const vm = vmFor({ os: '100000' });
    const c = Object.fromEntries(vm.cards.map((x) => [x.key, x]));
    expect(vm.meta).toContain('Order of 100,000');
    expect(c.direct.unit).toBe('order of 100,000');
    expect(c.direct.basis).toContain('Retail × 100,000');
    expect(c.direct.profitBasis).toContain('(100,000 pcs)');
    expect(copyText(vm)).toContain('Direct order (100,000 pcs');
  });

  it('saved quote view: meta and Job table', () => {
    const s = seedSettings();
    const q = storedQuote(1, { settings: s });
    const d = pricedDraft({ settings: s, inputs: { ...sampleInputs(), orderSize: 100000 } });
    const vm = quoteViewModel({ ...q, inputs: d.inputs, results: d.results, summary: d.summary });
    expect(vm.meta).toContain('Order size 100,000');
    expect(vm.job.find((r) => r.label === 'Quantity · order size').value).toBe('4 · 100,000');
    expect(vm.prices.find((p) => p.key === 'direct').basis).toContain('Order of 100,000');
  });

  it('saved quote view: a loss shows a true minus and is flagged', () => {
    const s = { ...seedSettings(), pricingSettings: halfWholesale(seedSettings().pricingSettings) };
    const q = storedQuote(1, { settings: s });
    const vm = quoteViewModel(q);
    const w = vm.prices.find((p) => p.key === 'wholesale');
    expect(w.profit).toContain(`${MINUS}₱`);
    expect(w.profit).toMatch(new RegExp(`margin ${MINUS}\\d`));
    expect(w.loss).toBe(true);
    expect(vm.prices.find((p) => p.key === 'retail').loss).toBe(false);
  });
});
