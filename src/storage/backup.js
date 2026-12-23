// JSON backup format, safe parsing and import validation (DATA_DICTIONARY §5, SEC-001 SEC-04).
// Pure functions: no database access. JSON.parse only (never eval); size checked before reading;
// nesting depth checked before parsing; forbidden keys removed at every level by the reviver.
import { BACKUP_FORMAT, FORBIDDEN_KEYS, LIMITS, SCHEMA_VERSION, SCOPES } from './constants.js';
import { migrateData } from './migrate.js';
import { cleanQuote } from './quote-shape.js';
import { checkNumber, isPlainObject, validateSettings } from './validate.js';

const fail = (message, path = '') => ({ ok: false, errors: [{ path, message }] });

/** Byte size of a string as UTF-8. */
function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

/** Deepest bracket nesting outside strings; stops early once over `limit`. */
export function jsonDepth(text, limit = Infinity) {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 92) i += 1; // backslash: skip escaped char
      else if (c === 34) inString = false;
    } else if (c === 34) inString = true;
    else if (c === 123 || c === 91) {
      depth += 1;
      if (depth > max) {
        max = depth;
        if (max > limit) return max;
      }
    } else if (c === 125 || c === 93) depth -= 1;
  }
  return max;
}

const reviver = (key, value) => (FORBIDDEN_KEYS.includes(key) ? undefined : value);

const mb = (bytes) => Math.round(bytes / 1048576);

/** True when the first bytes of a file look like an Export everything backup (format + scope "all"). */
export function looksLikeFullBackup(head) {
  return /^\s*\{[\s\S]*?"format"\s*:\s*"print-costing-backup"/.test(head) && /"scope"\s*:\s*"all"/.test(head);
}

const HEAD_BYTES = 64 * 1024;

/**
 * Size check before the whole file is read (SEC-04). Files up to `maxBytes` (20 MB) are always
 * read. Larger files up to `maxBackupBytes` (256 MB) are read only when their first 64 KB is an
 * Export everything header, so a large random file is refused without loading it (DEF-L001).
 */
async function checkSize(size, readHead, { maxBytes, maxBackupBytes }) {
  if (size <= maxBytes) return null;
  if (size > maxBackupBytes) return fail(`The file is larger than ${mb(maxBackupBytes)} MB.`);
  if (!looksLikeFullBackup(await readHead())) {
    return fail(`The file is larger than ${mb(maxBytes)} MB. Only an Export everything backup may be larger (up to ${mb(maxBackupBytes)} MB).`);
  }
  return null;
}

/**
 * Reads a backup from a string or a File/Blob. Returns { ok:true, data, bytes } (parsed, cleaned of
 * forbidden keys) or { ok:false, errors }.
 */
export async function readBackupText(input, { maxBytes = LIMITS.fileBytes, maxBackupBytes = LIMITS.backupBytes } = {}) {
  let text;
  let bytes;
  if (typeof input === 'string') {
    bytes = byteLength(input);
    const bad = await checkSize(bytes, async () => input.slice(0, HEAD_BYTES), { maxBytes, maxBackupBytes });
    if (bad) return bad;
    text = input;
  } else if (input && typeof input.size === 'number' && typeof input.text === 'function') {
    bytes = input.size;
    const head = async () => (typeof input.slice === 'function' ? input.slice(0, HEAD_BYTES).text() : '');
    const bad = await checkSize(bytes, head, { maxBytes, maxBackupBytes });
    if (bad) return bad;
    text = await input.text();
  } else {
    return fail('No file to import.');
  }
  if (jsonDepth(text, LIMITS.jsonDepth) > LIMITS.jsonDepth) return fail('The file is nested too deeply to be a backup.');
  let data;
  try {
    data = JSON.parse(text, reviver);
  } catch {
    return fail('The file is not valid JSON.');
  }
  return { ok: true, data, bytes };
}

/**
 * Validates parsed backup data. Returns { ok:true, backup } with clean settings, slot memory and
 * (scope "all") quotes, plus notes for dropped rows; or { ok:false, errors } listing every problem.
 */
export function validateBackup(parsed, { bytes = 0, maxBytes = LIMITS.fileBytes, quoteBytes = LIMITS.quoteBytes } = {}) {
  if (!isPlainObject(parsed)) return fail('The file is not a print-costing backup (top level must be an object).');
  if (parsed.format !== BACKUP_FORMAT) return fail('is not a print-costing backup', 'format');
  if (!SCOPES.includes(parsed.scope)) return fail(`must be one of ${SCOPES.join(', ')}`, 'scope');
  const vErrors = [];
  const version = checkNumber(parsed.schemaVersion, 'schemaVersion', vErrors, { integer: true, min: 1 });
  if (vErrors.length) return { ok: false, errors: vErrors };
  if (version > SCHEMA_VERSION) return fail('This file is from a newer version. Update/reload the site first.', 'schemaVersion');
  if (!isPlainObject(parsed.data)) return fail('is required', 'data');

  let data;
  try {
    data = migrateData(parsed.data, version);
  } catch (e) {
    return fail(e.message, 'schemaVersion');
  }

  const settings = validateSettings({
    materials: data.materials,
    printerProfiles: data.printerProfiles,
    pricingSettings: data.pricingSettings,
  });
  const errors = [...settings.errors];
  const notes = [];

  // Slot memory: bad rows are dropped with a note, not a failure (§5.2 rule 9).
  const slotMemory = [];
  const rawSlots = data.slotMemory ?? [];
  if (!Array.isArray(rawSlots)) errors.push({ path: 'slotMemory', message: 'must be a list' });
  else if (rawSlots.length > LIMITS.slotMemory) errors.push({ path: 'slotMemory', message: `must have at most ${LIMITS.slotMemory} entries` });
  else if (settings.ok) {
    const ids = new Set(settings.value.materials.map((m) => m.id));
    const seen = new Set();
    rawSlots.forEach((row, i) => {
      const e = [];
      const slot = isPlainObject(row) ? checkNumber(row.slot, 's', e, { integer: true, min: 1 }) : undefined;
      const materialId = isPlainObject(row) ? checkNumber(row.materialId, 'm', e, { integer: true, min: 1 }) : undefined;
      if (e.length || !isPlainObject(row) || !ids.has(materialId) || seen.has(slot)) {
        notes.push(`slotMemory[${i}] dropped (unknown material or bad row)`);
        return;
      }
      seen.add(slot);
      slotMemory.push({ slot, materialId });
    });
  }

  let quotes;
  if (parsed.scope === 'all') {
    quotes = [];
    if (!Array.isArray(data.quotes)) errors.push({ path: 'quotes', message: 'must be a list' });
    else if (data.quotes.length > LIMITS.quotes) errors.push({ path: 'quotes', message: `must have at most ${LIMITS.quotes} entries` });
    else if (bytes > maxBytes + data.quotes.length * quoteBytes) {
      // A large file must be large because of its quotes (DEF-L001: size in proportion to content).
      errors.push({ path: 'quotes', message: `${data.quotes.length} quotes can't make a ${mb(bytes)} MB file; it is not an unchanged Export everything backup` });
    }
    else {
      data.quotes.forEach((q, i) => {
        const clean = cleanQuote(q, `quotes[${i}]`, errors);
        if (clean) quotes.push(clean);
      });
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    backup: { scope: parsed.scope, ...settings.value, slotMemory, quotes, notes },
  };
}

/** Reads and validates in one step: string or File → { ok, backup } | { ok:false, errors }. */
export async function parseBackup(input, opts) {
  const read = await readBackupText(input, opts);
  if (!read.ok) return read;
  return validateBackup(read.data, { bytes: read.bytes, ...opts });
}

const pad = (n) => String(n).padStart(2, '0');

/** ISO 8601 in local time with offset, e.g. 2026-12-18T10:15:00+08:00. */
export function isoWithOffset(ms) {
  const d = new Date(ms);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * print-costing-settings-… / print-costing-backup-YYYY-MM-DD-HHmm.json in local time
 * (DESIGN_SPEC §12.2: Export everything is a "backup" file; DEF-009).
 */
export function backupFileName(scope, ms) {
  const d = new Date(ms);
  const word = scope === 'all' ? 'backup' : scope;
  return `print-costing-${word}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}

const MATERIAL_EXPORT = ['id', 'name', 'spoolPricePerKg', 'refillPricePerKg', 'useRefill', 'powerProfile', 'floorMaterialId', 'premiumPct', 'sortOrder', 'isSeed'];
const PROFILE_EXPORT = ['id', 'name', 'isActive', 'tariffPerKwh', 'powerProfiles', 'printerPrice', 'serviceLifeHours', 'depreciationMode', 'depreciationOverridePerHour'];
const PRICING_EXPORT = ['packagingDirect', 'packagingCourier', 'markupWholesale', 'markupRetail', 'commissionPct', 'taxOpsPct', 'roundingStep', 'feeMethod', 'failedPrintAllowancePct'];
const QUOTE_EXPORT = ['uid', 'schemaVersion', 'appVersion', 'engineVersion', 'createdAt', 'itemName', 'notes', 'source', 'duplicatedFromUid', 'extracted', 'inputs', 'settingsSnapshot', 'results', 'summary'];

const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, structuredClone(obj[k] ?? null)]));

/**
 * Builds the export document as compact JSON (DEF-L001/L005: pretty-printing doubled the size,
 * ≈14.5 KB → ≈7 KB per quote, so 20,000 quotes fit the import limit).
 * `quotes` given → scope "all", else "settings".
 */
export function buildBackup({ materials, printerProfiles, pricingSettings, slotMemory, quotes, appVersion, now }) {
  const scope = quotes ? 'all' : 'settings';
  const data = {
    materials: materials.map((m) => pick(m, MATERIAL_EXPORT)),
    printerProfiles: printerProfiles.map((p) => pick(p, PROFILE_EXPORT)),
    pricingSettings: pick(pricingSettings, PRICING_EXPORT),
    slotMemory: slotMemory.map((s) => ({ slot: s.slot, materialId: s.materialId })),
  };
  if (quotes) data.quotes = quotes.map((q) => pick(q, QUOTE_EXPORT));
  const doc = { format: BACKUP_FORMAT, schemaVersion: SCHEMA_VERSION, appVersion, exportedAt: isoWithOffset(now), scope, data };
  return { scope, fileName: backupFileName(scope, now), json: JSON.stringify(doc), document: doc };
}
