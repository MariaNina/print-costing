// Quote record validation (DATA_DICTIONARY §2.6, SEC-001 SEC-04 #1–2). Used both when saving a
// quote and when importing one. Checks shape and type only, not today's business rules: a quote's
// snapshot and results are history. Rebuilds every object so only plain data is stored.
import { FORBIDDEN_KEYS, LIMITS, NUMERIC_STRING, QUOTE_SOURCES, UUID_V4 } from './constants.js';
import { checkNumber, checkString, isPlainObject } from './validate.js';

const MONEY_KEYS = new Set(['exact', 'display', 'rounded']);

/**
 * Deep-copies plain JSON-like data with limits: depth, array length, key count, string length,
 * finite numbers, forbidden keys dropped. `depth` is the depth of `value` below the quote root.
 */
export function cleanTree(value, path, errors, depth, key = '') {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) errors.push({ path, message: 'must be a finite number' });
    return value;
  }
  if (typeof value === 'string') {
    if (value.length > LIMITS.anyString) errors.push({ path, message: `must be at most ${LIMITS.anyString} characters` });
    else if (MONEY_KEYS.has(key) && !NUMERIC_STRING.test(value)) errors.push({ path, message: 'must be a number' });
    return value;
  }
  if (depth > LIMITS.quoteDepth) {
    errors.push({ path, message: 'is nested too deeply' });
    return null;
  }
  if (Array.isArray(value)) {
    if (value.length > LIMITS.arrayItems) {
      errors.push({ path, message: `must have at most ${LIMITS.arrayItems} entries` });
      return [];
    }
    return value.map((v, i) => cleanTree(v, `${path}[${i}]`, errors, depth + 1));
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).filter((k) => !FORBIDDEN_KEYS.includes(k));
    if (keys.length > LIMITS.objectKeys) {
      errors.push({ path, message: `must have at most ${LIMITS.objectKeys} fields` });
      return {};
    }
    const out = {};
    for (const k of keys) {
      if (k.length > LIMITS.objectKeyLength) {
        errors.push({ path, message: 'has a field name that is too long' });
        continue;
      }
      out[k] = cleanTree(value[k], `${path}.${k}`, errors, depth + 1, k);
    }
    return out;
  }
  errors.push({ path, message: 'must be plain data' });
  return null;
}

function requireObject(raw, key, path, errors, depth) {
  if (!isPlainObject(raw[key])) {
    errors.push({ path: `${path}.${key}`, message: 'is required' });
    return undefined;
  }
  return cleanTree(raw[key], `${path}.${key}`, errors, depth);
}

function checkUid(value, path, errors, { nullable = false } = {}) {
  if (nullable && (value === null || value === undefined)) return null;
  if (typeof value !== 'string' || !UUID_V4.test(value)) {
    errors.push({ path, message: 'must be a UUID v4' });
    return undefined;
  }
  return value.toLowerCase();
}

/**
 * Validates and rebuilds one stored quote (no local `id`). Required: uid, schemaVersion,
 * appVersion, engineVersion, createdAt, source, inputs, settingsSnapshot, results, summary.
 */
export function cleanQuote(raw, path, errors) {
  if (!isPlainObject(raw)) {
    errors.push({ path, message: 'must be an object' });
    return undefined;
  }
  const before = errors.length;
  const q = {};
  q.uid = checkUid(raw.uid, `${path}.uid`, errors);
  q.schemaVersion = checkNumber(raw.schemaVersion, `${path}.schemaVersion`, errors, { integer: true, min: 1 });
  q.appVersion = checkString(raw.appVersion, `${path}.appVersion`, errors, { min: 1, max: 40 });
  q.engineVersion = checkString(raw.engineVersion, `${path}.engineVersion`, errors, { min: 1, max: 40 });
  q.createdAt = checkNumber(raw.createdAt, `${path}.createdAt`, errors, { integer: true });
  q.itemName = checkString(raw.itemName ?? '', `${path}.itemName`, errors, { max: LIMITS.itemName });
  q.itemNameKey = q.itemName?.toLowerCase();
  q.notes = checkString(raw.notes ?? '', `${path}.notes`, errors, { max: LIMITS.notes });
  if (!QUOTE_SOURCES.includes(raw.source)) errors.push({ path: `${path}.source`, message: `must be one of ${QUOTE_SOURCES.join(', ')}` });
  else q.source = raw.source;
  q.duplicatedFromUid = checkUid(raw.duplicatedFromUid, `${path}.duplicatedFromUid`, errors, { nullable: true });
  if (raw.extracted === null || raw.extracted === undefined) q.extracted = null;
  else q.extracted = requireObject(raw, 'extracted', path, errors, 1);
  q.inputs = requireObject(raw, 'inputs', path, errors, 1);
  if (q.inputs) cleanInputs(q.inputs, `${path}.inputs`, errors);
  q.settingsSnapshot = requireObject(raw, 'settingsSnapshot', path, errors, 1);
  q.results = requireObject(raw, 'results', path, errors, 1);
  q.summary = cleanSummary(raw.summary, `${path}.summary`, errors);
  return errors.length > before ? undefined : q;
}

/** The parts of `inputs` that storage itself relies on (slot memory, History, Duplicate). */
function cleanInputs(inputs, path, errors) {
  if (!Array.isArray(inputs.slotMaterials) || inputs.slotMaterials.length < 1) {
    errors.push({ path: `${path}.slotMaterials`, message: 'needs at least one slot' });
  } else {
    const slots = new Set();
    inputs.slotMaterials.forEach((s, i) => {
      const p = `${path}.slotMaterials[${i}]`;
      if (!isPlainObject(s)) return errors.push({ path: p, message: 'must be an object' });
      const slot = checkNumber(s.slot, `${p}.slot`, errors, { integer: true, min: 1 });
      checkNumber(s.materialId, `${p}.materialId`, errors, { integer: true, min: 1 });
      checkString(s.materialName, `${p}.materialName`, errors, { min: 1, max: LIMITS.materialName });
      if (typeof s.useRefill !== 'boolean') errors.push({ path: `${p}.useRefill`, message: 'must be true or false' });
      if (slot !== undefined) {
        if (slots.has(slot)) errors.push({ path: `${p}.slot`, message: 'must be unique' });
        slots.add(slot);
      }
    });
  }
  checkNumber(inputs.quantity, `${path}.quantity`, errors, { integer: true, min: 1 });
}

const SUMMARY_KEYS = ['quantity', 'wholesale', 'retail', 'directOrder', 'ecommerce'];

function cleanSummary(raw, path, errors) {
  if (!isPlainObject(raw)) {
    errors.push({ path, message: 'is required' });
    return undefined;
  }
  const out = {};
  for (const k of SUMMARY_KEYS) {
    const v = raw[k];
    if (v === null || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && NUMERIC_STRING.test(v))) out[k] = v;
    else errors.push({ path: `${path}.${k}`, message: 'must be a number' });
  }
  return out;
}
