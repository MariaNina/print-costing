// Settings and input validation (API_CONTRACT §8, REQ-027). Returns every error, never throws for bad data.
import { Dec, toDec } from './decimal.js';

const RANGES = {
  'packaging.direct': 'Direct packaging', 'packaging.courier': 'Courier packaging',
  'markups.wholesale': 'Wholesale markup', 'markups.retail': 'Retail markup',
  'fees.commissionPct': 'Commission %', 'fees.taxBufferPct': 'Tax buffer %',
};
const ROUNDING = [null, 1, 5, 10];
const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

function collector() {
  const errors = [];
  const add = (code, field, message) => errors.push({ code, field, message });
  /** Required number ≥ 0; returns the Decimal or null (error added). */
  const num = (field, v, label = field) => {
    const d = toDec(v);
    if (d === null) add('REQUIRED', field, `${label} is missing or not a number. Enter a number.`);
    else if (d.isNeg() && !d.isZero()) add('NEGATIVE', field, `${label} (${v}) is below 0. Enter 0 or more.`);
    else return d;
    return null;
  };
  /** Whole number ≥ 1. */
  const count = (field, v) => {
    const d = toDec(v);
    if (d === null) add('REQUIRED', field, `${field} is missing or not a number. Enter a whole number, 1 or more.`);
    else if (!d.isInteger()) add('NOT_INTEGER', field, `${field} (${v}) must be a whole number. Enter 1, 2, 3…`);
    else if (d.lt(1)) add('MIN_ONE', field, `${field} (${v}) must be 1 or more.`);
  };
  /** Percentage ≥ 0 and < 100. */
  const allowance = (field, v) => {
    const d = num(field, v, 'Failed-print allowance %');
    if (d && d.gte(100)) add('OUT_OF_RANGE', field, `Failed-print allowance (${v}%) must be below 100%. Enter 0 to 99.99.`);
  };
  return { errors, add, num, count, allowance };
}

const result = (errors) => (errors.length ? { ok: false, errors } : { ok: true });

export function validateSettings(s) {
  const c = collector();
  const materials = Array.isArray(s?.materials) ? s.materials : [];
  if (!Array.isArray(s?.materials) || materials.length === 0) c.add('REQUIRED', 'materials', 'Add at least one filament.');
  const ids = new Set(materials.map((m) => m?.id));
  const watts = s?.powerProfilesWatts ?? {};
  for (const [k, w] of Object.entries(watts)) c.num(`powerProfilesWatts.${k}`, w, `${k} power (W)`);
  materials.forEach((m, i) => {
    const f = `materials[${i}]`;
    c.num(`${f}.spoolPricePerKg`, m?.spoolPricePerKg, 'Spool price per kg');
    if (m?.refillPricePerKg != null) c.num(`${f}.refillPricePerKg`, m.refillPricePerKg, 'Refill price per kg');
    c.num(`${f}.premiumPct`, m?.premiumPct, 'Price premium %');
    if (!Object.hasOwn(watts, m?.powerProfile)) {
      c.add('UNKNOWN_POWER_PROFILE', `${f}.powerProfile`, `Power profile "${m?.powerProfile}" is not set up. Pick ${Object.keys(watts).join(' or ')}.`);
    }
    if (m?.floorMaterialId != null && !ids.has(m.floorMaterialId)) {
      c.add('UNKNOWN_MATERIAL', `${f}.floorMaterialId`, `Price-floor filament "${m.floorMaterialId}" does not exist. Pick another filament or none.`);
    }
  });
  c.num('tariffPerKWh', s?.tariffPerKWh, 'Electricity tariff');
  c.num('printer.price', s?.printer?.price, 'Printer price');
  const life = c.num('printer.lifeHours', s?.printer?.lifeHours, 'Service life (hours)');
  const override = s?.printer?.depreciationPerHourOverride;
  if (override != null) c.num('printer.depreciationPerHourOverride', override, 'Depreciation per hour');
  else if (life?.isZero()) c.add('LIFE_HOURS_ZERO', 'printer.lifeHours', 'Service life must be more than 0 hours, or set a depreciation per hour.');
  for (const [path, label] of Object.entries(RANGES)) {
    const r = get(s, path) ?? {};
    const [min, max] = ['min', 'max', 'default'].map((k) => c.num(`${path}.${k}`, r[k], `${label} ${k}`));
    if (min && max && min.gt(max)) {
      c.add('MIN_GT_MAX', `${path}.min`, `${label} minimum (${r.min}) is higher than its maximum (${r.max}). Lower the minimum or raise the maximum.`);
    }
  }
  if (!['addOnTop', 'grossUp'].includes(s?.feeMethod)) c.add('BAD_ENUM', 'feeMethod', 'Fee method must be "addOnTop" or "grossUp".');
  if (!ROUNDING.includes(s?.priceRounding)) c.add('BAD_ENUM', 'priceRounding', 'Price rounding must be none, ₱1, ₱5 or ₱10.');
  c.allowance('failedPrintAllowancePct', s?.failedPrintAllowancePct);
  if (s?.feeMethod === 'grossUp') {
    const tooHigh = ['min', 'default', 'max'].some((k) => {
      const a = toDec(get(s, `fees.commissionPct.${k}`));
      const b = toDec(get(s, `fees.taxBufferPct.${k}`));
      return a && b && a.plus(b).gte(100);
    });
    if (tooHigh) c.add('FEES_TOO_HIGH', 'fees', 'With gross up, commission % + tax buffer % must stay below 100%. Lower one of them.');
  }
  return result(c.errors);
}

export function validateInput(input, settings) {
  const c = collector();
  const ids = new Set((settings?.materials ?? []).map((m) => m?.id));
  const slots = Array.isArray(input?.slots) ? input.slots : [];
  if (slots.length === 0) c.add('NO_SLOTS', 'slots', 'Add at least one filament slot.');
  let total = new Dec(0);
  let gramsOk = true;
  slots.forEach((sl, i) => {
    const g = c.num(`slots[${i}].grams`, sl?.grams, `Slot ${sl?.slot ?? i + 1} grams`);
    if (g) total = total.plus(g);
    else gramsOk = false;
    if (!ids.has(sl?.materialId)) c.add('UNKNOWN_MATERIAL', `slots[${i}].materialId`, `Filament "${sl?.materialId}" does not exist. Pick a filament from the list.`);
    if (sl?.useRefill != null && typeof sl.useRefill !== 'boolean') c.add('BAD_ENUM', `slots[${i}].useRefill`, 'Use refill must be on or off.');
  });
  if (slots.length && gramsOk && total.isZero()) c.add('ZERO_GRAMS', 'slots', 'Total grams is 0. Enter the grams for at least one slot.');
  c.num('totalPrintHours', input?.totalPrintHours, 'Total print time');
  c.count('plates', input?.plates);
  c.count('quantity', input?.quantity);
  if (input?.orderSize !== undefined) c.count('orderSize', input.orderSize);
  if (input?.extraPrepMinutesPerPlate !== undefined) c.num('extraPrepMinutesPerPlate', input.extraPrepMinutesPerPlate, 'Extra prep minutes');
  if (![undefined, null, 'direct', 'courier'].includes(input?.orderType)) c.add('BAD_ENUM', 'orderType', 'Order type must be direct, courier or none.');
  if (input?.failedPrintAllowancePct != null) c.allowance('failedPrintAllowancePct', input.failedPrintAllowancePct);
  return result(c.errors);
}
