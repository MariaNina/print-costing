// sample-01 priced with the seed defaults (2 slots PLA Basic, 8h25m, 2 plates, quantity 4):
// ₱306.82 batch / ₱76.71 per piece; ₱155 / ₱265 / ₱280 / ₱345. Used by the FE-004 export tests.
import { resultViewModel } from '../../src/ui/screens/result.js';
import { priceQuote, manualForm, newSlot, newDetails } from '../../src/app/quote-model.js';
import { defaultMaterials, defaultPrinterProfile, defaultPricingSettings } from '../../src/storage/index.js';

export const seedSettings = () => ({ materials: defaultMaterials(), printerProfile: defaultPrinterProfile(), pricingSettings: defaultPricingSettings() });

export function sample01Form() {
  const f = manualForm();
  f.slots = [newSlot('1', '200.04'), newSlot('2', '2.90')];
  f.slots.forEach((s) => { s.materialId = 4; });
  f.total.v = '202.94';
  f.plates = [{ v: '4h15m', c: null }, { v: '4h10m', c: null }];
  f.time.v = '8h25m';
  return f;
}

/** { form, details, out, vm, settings } for sample-01 with optional Details changes. */
export function sample01(detailsPatch = {}, settings = seedSettings()) {
  const form = sample01Form();
  const details = { ...newDetails(), qty: '4', ...detailsPatch };
  const out = priceQuote(form, details, settings);
  if (!out.ok) throw new Error(JSON.stringify(out.errors));
  const vm = resultViewModel(out.result, out.settings, { form, details: { ...details, orderSize: out.input.orderSize }, materials: settings.materials });
  return { form, details, out, vm, settings };
}

/** 19 Dec 2026, 9:10 PM Philippine time. */
export const NOW = new Date(Date.UTC(2026, 11, 19, 13, 10));
