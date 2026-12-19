// Shared, pure migration steps (DATA_DICTIONARY §4.3). Used by Dexie upgrades and by JSON import
// so an old backup upgrades the same way an old browser does. Steps only ADD fields with defaults
// where missing and never touch quotes' inputs, settingsSnapshot or results (§4.4–4.5).
import { SCHEMA_VERSION } from './constants.js';

/** step[n] migrates backup `data` from schema n to n+1. Empty while only v1 exists. */
const STEPS = {};

/**
 * Migrates parsed backup data from `from` to SCHEMA_VERSION. Returns new data; throws for
 * a newer or unknown version.
 */
export function migrateData(data, from, steps = STEPS, to = SCHEMA_VERSION) {
  if (!Number.isInteger(from) || from < 1) throw new Error('schemaVersion must be a whole number of at least 1');
  if (from > to) throw new Error('This file is from a newer version. Update/reload the site first.');
  let out = data;
  for (let v = from; v < to; v += 1) {
    const step = steps[v];
    if (typeof step !== 'function') throw new Error(`No upgrade step from schema ${v}`);
    out = step(out);
  }
  return out;
}
