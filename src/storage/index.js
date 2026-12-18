// Public entry for src/storage (DB-002). UI and app code import from here only, never db.js.
import { createStorage } from './storage.js';

export { createStorage, StorageError, mapDbError } from './storage.js';
export { validateSettings, formatErrors } from './validate.js';
export { parseBackup, readBackupText, validateBackup, backupFileName } from './backup.js';
export { defaultMaterials, defaultPrinterProfile, defaultPricingSettings, effectiveDepreciationPerHour } from './defaults.js';
export { DB_NAME, SCHEMA_VERSION, BACKUP_FORMAT, LIMITS, ROUNDING_STEPS, FEE_METHODS } from './constants.js';

let shared;
/** The app's single storage instance (browser IndexedDB). Call `await getStorage().open()` once at start. */
export function getStorage() {
  shared ??= createStorage();
  return shared;
}
