// Storage constants (DATA_DICTIONARY §1, §5.2; SEC-001 SEC-04 limits).

export const DB_NAME = 'print-costing';
/** Data schema version: in `meta`, every quote and every export. Bump with a new db.version(). */
export const SCHEMA_VERSION = 1;
export const BACKUP_FORMAT = 'print-costing-backup';

export const LIMITS = Object.freeze({
  /** Any import file (settings backups are a few KB). */
  fileBytes: 20 * 1024 * 1024,
  /**
   * Export everything files (DEF-L001): up to 20,000 quotes at ≈7 KB each in compact JSON is
   * ≈140 MB, so "all" files may be up to 256 MB, but only when the file starts with a
   * print-costing "all" header and the size is in proportion to the quotes it holds.
   */
  backupBytes: 256 * 1024 * 1024,
  /** Size allowance per quote above `fileBytes` (old pretty-printed exports are ≈15 KB/quote). */
  quoteBytes: 64 * 1024,
  jsonDepth: 32,
  materials: 200,
  powerProfiles: 10,
  printerProfiles: 10,
  slotMemory: 64,
  quotes: 20000,
  materialName: 60,
  profileName: 60,
  powerProfileKey: 20,
  itemName: 120,
  notes: 2000,
  anyString: 2000,
  quoteDepth: 6,
  arrayItems: 1000,
  objectKeys: 200,
  objectKeyLength: 64,
});

export const ROUNDING_STEPS = Object.freeze([0, 1, 5, 10]);
export const FEE_METHODS = Object.freeze(['addOnTop', 'grossUp']);
export const DEPRECIATION_MODES = Object.freeze(['auto', 'override']);
export const QUOTE_SOURCES = Object.freeze(['ocr', 'manual']);
export const SCOPES = Object.freeze(['settings', 'all']);

/** Keys never copied from parsed or caller data (prototype pollution, SEC-04 #3). */
export const FORBIDDEN_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);

export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const NUMERIC_STRING = /^-?\d+(\.\d+)?$/;
