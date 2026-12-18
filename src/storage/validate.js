// Settings validation (DATA_DICTIONARY §2, §5.2 rules 4–8; REQ-027).
// Every function builds NEW plain objects field by field from known keys only, so unknown
// fields and keys such as __proto__ never reach storage (SEC-04 #3). Error messages name
// the path and the rule, never the raw value (SEC-04 #5).
import {
  DEPRECIATION_MODES,
  FEE_METHODS,
  LIMITS,
  ROUNDING_STEPS,
} from './constants.js';

const RANGE_FIELDS = [
  ['packagingDirect', {}],
  ['packagingCourier', {}],
  ['markupWholesale', { positive: true }],
  ['markupRetail', { positive: true }],
  ['commissionPct', { below100: true }],
  ['taxOpsPct', { below100: true }],
];
export const PRICING_RANGE_KEYS = RANGE_FIELDS.map(([k]) => k);

export function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** Formats errors as "path: message" lines. */
export function formatErrors(errors) {
  return errors.map((e) => (e.path ? `${e.path}: ${e.message}` : e.message));
}

function err(errors, path, message) {
  errors.push({ path, message });
}

/**
 * Checks a number. Options: nullable, integer, positive (> 0), below100 (< 100), min (default 0).
 * Returns the number, null (nullable), or undefined when invalid.
 */
export function checkNumber(value, path, errors, opts = {}) {
  if (value === null || value === undefined || value === '') {
    if (opts.nullable && value === null) return null;
    if (opts.nullable && value === '') return null;
    err(errors, path, 'is required');
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    err(errors, path, 'must be a number');
    return undefined;
  }
  const min = opts.min ?? 0;
  if (value < min) {
    err(errors, path, min === 0 ? 'must not be negative' : `must be at least ${min}`);
    return undefined;
  }
  if (opts.integer && !Number.isInteger(value)) {
    err(errors, path, 'must be a whole number');
    return undefined;
  }
  if (opts.positive && value <= 0) {
    err(errors, path, 'must be greater than 0');
    return undefined;
  }
  if (opts.below100 && value >= 100) {
    err(errors, path, 'must be less than 100');
    return undefined;
  }
  return value;
}

export function checkString(value, path, errors, { min = 0, max = LIMITS.anyString } = {}) {
  if (typeof value !== 'string') {
    err(errors, path, min > 0 ? 'is required' : 'must be text');
    return undefined;
  }
  const s = value.trim();
  if (s.length < min) {
    err(errors, path, 'is required');
    return undefined;
  }
  if (s.length > max) {
    err(errors, path, `must be at most ${max} characters`);
    return undefined;
  }
  return s;
}

function checkBool(value, path, errors) {
  if (typeof value !== 'boolean') {
    err(errors, path, 'must be true or false');
    return undefined;
  }
  return value;
}

function checkEnum(value, allowed, path, errors) {
  if (!allowed.includes(value)) {
    err(errors, path, `must be one of ${allowed.join(', ')}`);
    return undefined;
  }
  return value;
}

function checkRange(raw, path, errors, opts) {
  if (!isPlainObject(raw)) {
    err(errors, path, 'is required');
    return undefined;
  }
  const before = errors.length;
  const r = {
    min: checkNumber(raw.min, `${path}.min`, errors, opts),
    max: checkNumber(raw.max, `${path}.max`, errors, opts),
    def: checkNumber(raw.def, `${path}.def`, errors, opts),
  };
  if (errors.length > before) return undefined;
  if (r.min > r.max) err(errors, path, 'minimum must not be higher than maximum');
  else if (r.def < r.min || r.def > r.max) err(errors, `${path}.def`, 'default must be between minimum and maximum');
  return errors.length > before ? undefined : r;
}

/** One material, without cross-checks. `requireId` for import/stored rows. */
export function cleanMaterial(raw, path, errors, { requireId = true } = {}) {
  if (!isPlainObject(raw)) {
    err(errors, path, 'must be an object');
    return undefined;
  }
  const m = {};
  if (requireId) m.id = checkNumber(raw.id, `${path}.id`, errors, { integer: true, min: 1 });
  m.name = checkString(raw.name, `${path}.name`, errors, { min: 1, max: LIMITS.materialName });
  m.nameKey = m.name?.toLowerCase();
  m.spoolPricePerKg = checkNumber(raw.spoolPricePerKg, `${path}.spoolPricePerKg`, errors);
  m.refillPricePerKg = checkNumber(raw.refillPricePerKg ?? null, `${path}.refillPricePerKg`, errors, { nullable: true });
  m.useRefill = checkBool(raw.useRefill ?? false, `${path}.useRefill`, errors);
  // Use-refill only works with a refill price; the form saves false when refill is blank.
  if (m.refillPricePerKg === null) m.useRefill = false;
  m.powerProfile = checkString(raw.powerProfile, `${path}.powerProfile`, errors, { min: 1, max: LIMITS.powerProfileKey });
  m.floorMaterialId = checkNumber(raw.floorMaterialId ?? null, `${path}.floorMaterialId`, errors, { nullable: true, integer: true, min: 1 });
  m.premiumPct = checkNumber(raw.premiumPct, `${path}.premiumPct`, errors);
  m.sortOrder = checkNumber(raw.sortOrder, `${path}.sortOrder`, errors, { integer: true, min: 1 });
  m.isSeed = checkBool(raw.isSeed ?? false, `${path}.isSeed`, errors);
  return m;
}

export function cleanPrinterProfile(raw, path, errors) {
  if (!isPlainObject(raw)) {
    err(errors, path, 'must be an object');
    return undefined;
  }
  const p = {};
  p.id = checkNumber(raw.id, `${path}.id`, errors, { integer: true, min: 1 });
  p.name = checkString(raw.name, `${path}.name`, errors, { min: 1, max: LIMITS.profileName });
  if (raw.isActive !== 0 && raw.isActive !== 1) err(errors, `${path}.isActive`, 'must be 0 or 1');
  else p.isActive = raw.isActive;
  p.tariffPerKwh = checkNumber(raw.tariffPerKwh, `${path}.tariffPerKwh`, errors);
  p.powerProfiles = [];
  if (!Array.isArray(raw.powerProfiles) || raw.powerProfiles.length < 1) {
    err(errors, `${path}.powerProfiles`, 'needs at least one power profile');
  } else if (raw.powerProfiles.length > LIMITS.powerProfiles) {
    err(errors, `${path}.powerProfiles`, `must have at most ${LIMITS.powerProfiles} entries`);
  } else {
    const keys = new Set();
    raw.powerProfiles.forEach((pp, i) => {
      const pPath = `${path}.powerProfiles[${i}]`;
      if (!isPlainObject(pp)) return err(errors, pPath, 'must be an object');
      const key = checkString(pp.key, `${pPath}.key`, errors, { min: 1, max: LIMITS.powerProfileKey });
      const watts = checkNumber(pp.watts, `${pPath}.watts`, errors, { positive: true });
      if (key !== undefined) {
        if (keys.has(key)) err(errors, `${pPath}.key`, 'must be unique');
        keys.add(key);
      }
      p.powerProfiles.push({ key, watts });
    });
  }
  p.printerPrice = checkNumber(raw.printerPrice, `${path}.printerPrice`, errors);
  p.serviceLifeHours = checkNumber(raw.serviceLifeHours, `${path}.serviceLifeHours`, errors, { positive: true });
  p.depreciationMode = checkEnum(raw.depreciationMode, DEPRECIATION_MODES, `${path}.depreciationMode`, errors);
  p.depreciationOverridePerHour = checkNumber(
    raw.depreciationOverridePerHour ?? null,
    `${path}.depreciationOverridePerHour`,
    errors,
    { nullable: p.depreciationMode !== 'override' },
  );
  return p;
}

export function cleanPricingSettings(raw, path, errors) {
  if (!isPlainObject(raw)) {
    err(errors, path, 'must be an object');
    return undefined;
  }
  const s = { key: 'current' };
  for (const [k, opts] of RANGE_FIELDS) s[k] = checkRange(raw[k], `${path}.${k}`, errors, opts);
  if (s.commissionPct && s.taxOpsPct && s.commissionPct.max + s.taxOpsPct.max >= 100) {
    err(errors, `${path}.taxOpsPct.max`, 'commission maximum plus tax buffer maximum must be less than 100');
  }
  s.roundingStep = checkEnum(raw.roundingStep, ROUNDING_STEPS, `${path}.roundingStep`, errors);
  s.feeMethod = checkEnum(raw.feeMethod, FEE_METHODS, `${path}.feeMethod`, errors);
  s.failedPrintAllowancePct = checkNumber(raw.failedPrintAllowancePct, `${path}.failedPrintAllowancePct`, errors, { below100: true });
  return s;
}

/**
 * Validates a full settings bundle with cross-checks (unique names, floor links, power profile keys,
 * exactly one active printer). Returns { ok, errors, value } where value holds clean copies.
 */
export function validateSettings(bundle) {
  const errors = [];
  if (!isPlainObject(bundle)) return { ok: false, errors: [{ path: '', message: 'settings must be an object' }] };

  const printerProfiles = [];
  if (!Array.isArray(bundle.printerProfiles) || bundle.printerProfiles.length < 1) {
    err(errors, 'printerProfiles', 'needs at least one printer profile');
  } else if (bundle.printerProfiles.length > LIMITS.printerProfiles) {
    err(errors, 'printerProfiles', `must have at most ${LIMITS.printerProfiles} entries`);
  } else {
    bundle.printerProfiles.forEach((p, i) => printerProfiles.push(cleanPrinterProfile(p, `printerProfiles[${i}]`, errors)));
    const active = printerProfiles.filter((p) => p?.isActive === 1);
    if (active.length !== 1) err(errors, 'printerProfiles', 'exactly one printer profile must be active');
    const ids = new Set();
    printerProfiles.forEach((p, i) => {
      if (p?.id === undefined) return;
      if (ids.has(p.id)) err(errors, `printerProfiles[${i}].id`, 'must be unique');
      ids.add(p.id);
    });
  }
  const activeProfile = printerProfiles.find((p) => p?.isActive === 1);
  const powerKeys = new Set((activeProfile?.powerProfiles ?? []).map((pp) => pp.key));

  const materials = [];
  if (!Array.isArray(bundle.materials) || bundle.materials.length < 1) {
    err(errors, 'materials', 'needs at least one material');
  } else if (bundle.materials.length > LIMITS.materials) {
    err(errors, 'materials', `must have at most ${LIMITS.materials} entries`);
  } else {
    bundle.materials.forEach((m, i) => materials.push(cleanMaterial(m, `materials[${i}]`, errors)));
    const ids = new Set(materials.map((m) => m?.id).filter((id) => id !== undefined));
    const seenIds = new Set();
    const seenNames = new Set();
    materials.forEach((m, i) => {
      if (!m) return;
      const p = `materials[${i}]`;
      if (m.id !== undefined) {
        if (seenIds.has(m.id)) err(errors, `${p}.id`, 'must be unique');
        seenIds.add(m.id);
      }
      if (m.nameKey !== undefined) {
        if (seenNames.has(m.nameKey)) err(errors, `${p}.name`, 'another material already has this name');
        seenNames.add(m.nameKey);
      }
      if (m.floorMaterialId !== null && m.floorMaterialId !== undefined) {
        if (m.floorMaterialId === m.id) err(errors, `${p}.floorMaterialId`, 'a material cannot be its own floor');
        else if (!ids.has(m.floorMaterialId)) err(errors, `${p}.floorMaterialId`, 'must be an existing material');
      }
      if (m.powerProfile !== undefined && activeProfile && !powerKeys.has(m.powerProfile)) {
        err(errors, `${p}.powerProfile`, 'must match a power profile of the active printer');
      }
    });
  }

  const pricingSettings = cleanPricingSettings(bundle.pricingSettings, 'pricingSettings', errors);
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [], value: { materials, printerProfiles, pricingSettings } };
}

export { has };
