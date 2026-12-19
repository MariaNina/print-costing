// Settings and slot memory for the quote flow, read through the storage public entry.
// If IndexedDB is blocked or broken the flow still prices with the default settings and says so.
import { getStorage, defaultMaterials, defaultPrinterProfile, defaultPricingSettings } from '../storage/index.js';
import { log } from '../log/index.js';

let opening = null;

/** Opens the app's storage once; resolves to the storage instance, or null when it cannot open. */
export function openStorage() {
  opening ??= getStorage().open().then(
    () => getStorage(),
    (e) => {
      log.warn('storage', `Saved settings could not be opened; using the default settings. ${e?.message ?? ''}`.trim());
      return null;
    },
  );
  return opening;
}

const defaults = () => ({
  materials: defaultMaterials(0),
  printerProfile: defaultPrinterProfile(0),
  pricingSettings: defaultPricingSettings(0),
});

/**
 * @returns {Promise<{ settings: {materials, printerProfile, pricingSettings}, memory: Record<number, number>, fromDefaults: boolean }>}
 */
export async function loadQuoteSettings() {
  const st = await openStorage();
  if (!st) return { settings: defaults(), memory: {}, fromDefaults: true };
  try {
    const [settings, memory] = await Promise.all([st.getSettings(), st.getSlotMemory()]);
    return { settings, memory, fromDefaults: false };
  } catch (e) {
    log.warn('storage', `Settings could not be read; using the default settings. ${e?.message ?? ''}`.trim());
    return { settings: defaults(), memory: {}, fromDefaults: true };
  }
}
