// Saved-quote fixtures priced by the real engine (sample-01: 2 slots PLA Basic, 8h25m, 2 plates,
// quantity 4 → ₱155 / ₱265 / ₱280 / ₱345 with the seed defaults). Used by unit and e2e tests.
import { defaultMaterials, defaultPricingSettings, defaultPrinterProfile } from '../../src/storage/defaults.js';
import { buildBackup } from '../../src/storage/backup.js';
import { repriceDuplicate } from '../../src/app/reprice.js';

export const seedSettings = () => ({ materials: defaultMaterials(), printerProfile: defaultPrinterProfile(), pricingSettings: defaultPricingSettings() });

/** Saved `inputs` for sample-01 (PLA Basic = storage id 4). */
export function sampleInputs({ quantity = 4, materialId = 4 } = {}) {
  return {
    job: { slots: [{ slot: 1, grams: 200.04 }, { slot: 2, grams: 2.9 }], totalGrams: 202.94, plates: [{ plate: 1, hours: 4.25 }, { plate: 2, hours: 4.1667 }], totalHours: 8 + 25 / 60 },
    slotMaterials: [1, 2].map((slot) => ({ slot, materialId, materialName: 'PLA Basic', useRefill: false })),
    quantity,
    orderSize: 1,
    orderType: null,
    extraPrepMinPerPlate: 0,
    warnings: [],
  };
}

/** A storage quote draft (for storage.saveQuote) priced with `settings`. */
export function pricedDraft({ itemName = 'Keychain set', settings = seedSettings(), inputs = sampleInputs() } = {}) {
  const r = repriceDuplicate({ itemName, notes: '', source: 'ocr', extracted: null, inputs, duplicatedFromUid: null }, settings);
  if (!r.ok) throw new Error(r.message);
  return r.draft;
}

const uid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

/** A full stored quote record (as in an Export everything file). */
export function storedQuote(i, { itemName = `Quote ${i}`, createdAt = Date.UTC(2026, 11, 1) + i * 60_000, settings = seedSettings() } = {}) {
  const d = pricedDraft({ itemName, settings });
  return {
    uid: uid(i + 1),
    schemaVersion: 1,
    appVersion: '0.1.0',
    engineVersion: d.engineVersion,
    createdAt,
    itemName: d.itemName,
    notes: '',
    source: 'ocr',
    duplicatedFromUid: null,
    extracted: null,
    inputs: d.inputs,
    settingsSnapshot: { snapshotVersion: 1, materials: settings.materials, printerProfile: settings.printerProfile, pricingSettings: settings.pricingSettings, resolved: d.resolved },
    results: d.results,
    summary: d.summary,
  };
}

/** Export everything JSON text with `n` quotes (names cycle so search has matches). */
export function backupJson(n, { names = ['Keychain set', 'Dragon phone stand', 'Planter pot 12 cm', 'Cable organizer'] } = {}) {
  const s = seedSettings();
  const base = storedQuote(0, { settings: s });
  const quotes = Array.from({ length: n }, (_, i) => ({
    ...structuredClone(base),
    uid: uid(i + 1),
    itemName: `${names[i % names.length]} #${i + 1}`,
    createdAt: Date.UTC(2026, 10, 1) + i * 3_600_000,
  }));
  return buildBackup({ materials: s.materials, printerProfiles: [s.printerProfile], pricingSettings: s.pricingSettings, slotMemory: [], quotes, appVersion: '0.1.0', now: Date.UTC(2026, 11, 18) }).json;
}
