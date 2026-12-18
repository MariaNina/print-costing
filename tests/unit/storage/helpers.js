// Shared test helpers for the storage module (fake-indexeddb, deterministic clock and uuids).
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createStorage } from '../../../src/storage/index.js';
import { defaultMaterials, defaultPricingSettings, defaultPrinterProfile } from '../../../src/storage/defaults.js';

export function makeEnv() {
  const factory = new IDBFactory();
  let t = Date.UTC(2026, 11, 18, 2, 0, 0);
  let n = 0;
  const env = {
    factory,
    clock: { tick: (ms = 1000) => (t += ms), get: () => t },
    open: async (extra = {}) => {
      const s = createStorage({
        indexedDB: factory,
        IDBKeyRange,
        now: () => t,
        uuid: () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, '0')}`,
        persist: async () => true,
        appVersion: '1.0.0-test',
        ...extra,
      });
      await s.open();
      return s;
    },
  };
  return env;
}

export function defaultBundle() {
  return { materials: defaultMaterials(), printerProfiles: [defaultPrinterProfile()], pricingSettings: defaultPricingSettings() };
}

/** Electricity for sample-01: 200 W × 8h25m × tariff (AC-004), full precision. */
export function electricity(tariff) {
  return 0.2 * (8 + 25 / 60) * tariff;
}

/** A quote draft as the UI would hand it over after the engine priced it (sample-01, PLA Basic ×2). */
export function quoteDraft({ itemName = 'Sample one', tariff = 13, slots = [[1, 4], [2, 4]] } = {}) {
  const e = electricity(tariff);
  return {
    itemName,
    notes: '',
    source: 'ocr',
    engineVersion: '1.0.0',
    extracted: { totalGrams: 202.94, rawTimeText: '8h25m' },
    inputs: {
      job: { slots: [{ slot: 1, grams: 200.04 }, { slot: 2, grams: 2.9 }], totalGrams: 202.94, plates: [{ plate: 1, hours: 4.25 }, { plate: 2, hours: 4.1667 }], totalHours: 8.41667 },
      slotMaterials: slots.map(([slot, materialId]) => ({ slot, materialId, materialName: 'PLA Basic', useRefill: false })),
      quantity: 4,
      orderSize: 1,
      orderType: null,
      extraPrepMinPerPlate: 0,
      warnings: [],
    },
    resolved: { depreciationPerHour: 17, wattsUsed: 200, powerProfileUsed: 'PLA', tariffPerKwh: tariff },
    results: {
      engineVersion: '1.0.0',
      cost: { batch: { electricity: { exact: String(e), display: e.toFixed(2) }, hardCost: { exact: '306.82', display: '306.82' } } },
      tiers: { wholesale: { headline: { exact: '153.41', display: '153.41', rounded: '155' } } },
    },
    summary: { quantity: 4, wholesale: 155, retail: 265, directOrder: 280, ecommerce: 345 },
  };
}
