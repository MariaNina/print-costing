// Quote flow view logic (FE-002 / FE-003): pure functions, no DOM, no storage, no clock.
// Review and Details keep what the user typed as strings; the engine gets those strings
// (API_CONTRACT §1: "the UI should pass the text the user typed") so no float rounding sneaks in.
import { parseDuration, computeQuote } from '../engine/index.js';
import { checkConsistency } from '../ocr/index.js';
import { toEngineInput, toEngineSettings } from './settings-adapter.js';

export const MESSAGES = Object.freeze({
  notRead: 'Not read — type it',
  grams: 'Enter grams, 0 or more (e.g. 66.29).',
  totalGrams: 'Enter grams, 0 or more (e.g. 202.94).',
  time: 'Use the slicer format, e.g. 4h15m.',
  totalTime: 'Use the slicer format, e.g. 8h25m.',
  slotBlank: 'Type the slot number.',
  slotNumber: 'Slot number must be a whole number, 1 or more.',
  slotTwice: (n) => `Slot ${n} is listed twice.`,
  whole: 'Enter a whole number, 1 or more.',
  wholeBlank: (label) => `Enter the ${label}, a whole number, 1 or more.`,
  wholeMax: (label) => `The ${label} can be at most 100,000.`,
  prep: 'Enter minutes, 0 or more.',
  material: 'Choose a material.',
});

export const ITEM_NAME_MAX = 120;
/** Highest quantity per print / order size accepted (PR #7 review: no 1e20 orders). */
export const PIECES_MAX = 100000;
export const NOTES_MAX = 2000;

const GRAMS_RE = /^\d+(\.\d+)?$/;
const WHOLE_RE = /^\d+$/;
const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();

/** "8h 25m" style text for messages (whole minutes). */
export function formatHm(seconds) {
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** Seconds for a valid slicer time string, else null. */
export function timeSeconds(text) {
  const r = parseDuration(text);
  return r.ok ? Math.round(Number(r.hours) * 3600) : null;
}

/** OCR confidence → field state: 'low' = blank + red, 'medium' = amber "Check this value". */
const confidenceOf = (f) => (f?.confidence === 'low' ? 'low' : f?.confidence === 'medium' ? 'medium' : null);
const gramsText = (f) => (f?.value === null || f?.value === undefined ? '' : Number(f.value).toFixed(2));
const timeText = (f) => {
  if (f?.value === null || f?.value === undefined) return '';
  return typeof f.value === 'string' ? f.value : formatHm(f.seconds ?? 0).replace(/\s+/g, '');
};

/** Empty form for "Type values instead": one slot, one plate, nothing highlighted. */
export function manualForm() {
  return {
    source: 'manual',
    banner: null,
    notes: [],
    slots: [newSlot('1')],
    total: { v: '', c: null },
    breakdown: null,
    plates: [{ v: '', c: null }],
    time: { v: '', c: null },
  };
}

export function newSlot(n, grams = '', c = null) {
  return { n: String(n), g: grams, c, materialId: null, useRefill: null };
}

/**
 * Review form from an OCR Extraction (src/ocr extract.js shape).
 * Failed reads (unreadable / timeout / error) give a blank, all-red form with the failed banner.
 */
export function formFromExtraction(ex) {
  const failed = ['unreadable', 'timeout', 'error'].includes(ex?.status);
  const slots = (ex?.slots?.length ? ex.slots : [{ slot: 1, grams: null }]).map((s) => newSlot(
    s.slot ?? '', gramsText(s.grams), confidenceOf(s.grams) ?? (failed ? 'low' : null),
  ));
  const bd = ex?.breakdown;
  const bdVal = (f) => (f && f.value !== null && f.value !== undefined ? Number(f.value).toFixed(2) : null);
  const breakdown = bd && !failed ? {
    model: bdVal(bd.model), support: bdVal(bd.support), purged: bdVal(bd.purged), tower: bdVal(bd.tower),
  } : null;
  return {
    source: 'ocr',
    banner: failed ? 'failed' : ex?.status === 'partial' ? 'partial' : null,
    notes: Array.isArray(ex?.notes) ? ex.notes.slice() : [],
    slots,
    total: { v: gramsText(ex?.totalGrams), c: confidenceOf(ex?.totalGrams) ?? (failed ? 'low' : null) },
    breakdown: breakdown && Object.values(breakdown).some((v) => v !== null) ? breakdown : null,
    // DEF-010 (OCR_SPEC §9, TC-060): breakdown tiles read with medium/low confidence are flagged
    // amber "Check this value" (display only, so never red). Columns the slicer did not show are not.
    breakdownCheck: bd && !failed
      ? ['model', 'support', 'purged', 'tower'].filter((k) => bd[k] && !bd[k].absent && (bd[k].confidence === 'medium' || bd[k].confidence === 'low'))
      : [],
    plates: (ex?.plates?.length ? ex.plates : [{ time: null }]).map((p) => ({
      v: timeText(p.time), c: confidenceOf(p.time) ?? (failed ? 'low' : null),
    })),
    time: { v: timeText(ex?.totalTime), c: confidenceOf(ex?.totalTime) ?? (failed ? 'low' : null) },
  };
}

/** Next free slot number (max + 1) for "Add slot". */
export function nextSlotNumber(slots) {
  const used = slots.map((s) => (WHOLE_RE.test(str(s.n)) ? Number(s.n) : 0));
  return Math.max(0, ...used) + 1;
}

/**
 * Validates the Review form on the edited values and re-runs the REQ-009 checks (OCR_SPEC §7).
 * errors keys: slotN{i}, slotG{i}, total, plate{i}, time.
 * @returns {{ errors: Record<string,string>, missing: number, nErr: number,
 *   grams: object|null, time: object|null, mismatch: boolean, ok: boolean }}
 */
export function checkReview(form) {
  const errors = {};
  let missing = 0;
  const seen = new Set();
  form.slots.forEach((s, i) => {
    const n = str(s.n);
    if (n === '') { errors[`slotN${i}`] = MESSAGES.slotBlank; missing++; }
    else if (!WHOLE_RE.test(n) || Number(n) < 1) errors[`slotN${i}`] = MESSAGES.slotNumber;
    else if (seen.has(Number(n))) errors[`slotN${i}`] = MESSAGES.slotTwice(Number(n));
    if (WHOLE_RE.test(n)) seen.add(Number(n));
    const g = str(s.g);
    if (g === '') { errors[`slotG${i}`] = MESSAGES.notRead; missing++; }
    else if (!GRAMS_RE.test(g)) errors[`slotG${i}`] = MESSAGES.grams;
  });
  const total = str(form.total.v);
  if (total === '') { errors.total = MESSAGES.notRead; missing++; }
  else if (!GRAMS_RE.test(total)) errors.total = MESSAGES.totalGrams;
  form.plates.forEach((p, i) => {
    const v = str(p.v);
    if (v === '') { errors[`plate${i}`] = MESSAGES.notRead; missing++; }
    else if (timeSeconds(v) === null) errors[`plate${i}`] = MESSAGES.time;
  });
  const t = str(form.time.v);
  if (t === '') { errors.time = MESSAGES.notRead; missing++; }
  else if (timeSeconds(t) === null) errors.time = MESSAGES.totalTime;

  const gramsOk = form.slots.every((_, i) => !errors[`slotG${i}`]) && !errors.total;
  const timeOk = form.plates.every((_, i) => !errors[`plate${i}`]) && !errors.time;
  const checks = checkConsistency({
    slotGrams: gramsOk ? form.slots.map((s) => str(s.g)) : [],
    totalGrams: gramsOk ? total : null,
    plateSeconds: timeOk ? form.plates.map((p) => timeSeconds(p.v)) : [],
    totalSeconds: timeOk ? timeSeconds(t) : null,
  });
  const pick = (id) => {
    const c = checks.find((x) => x.id === id);
    return c && c.pass !== null ? c : null;
  };
  const grams = pick('grams-sum');
  const time = pick('time-sum');
  const nErr = Object.keys(errors).length;
  return { errors, missing, nErr, grams, time, mismatch: Boolean((grams && !grams.pass) || (time && !time.pass)), ok: nErr === 0 };
}

/** Bar message under Review's Next button (DESIGN_SPEC §11.1). */
export function reviewBarMessage(r) {
  if (!r.ok) {
    return r.missing
      ? { blocking: true, text: `Type the ${r.missing} highlighted value${r.missing > 1 ? 's' : ''} to continue.` }
      : { blocking: true, text: `Fix the ${r.nErr} value${r.nErr > 1 ? 's' : ''} marked in red to continue.` };
  }
  if (r.mismatch) return { blocking: false, text: 'Numbers don’t add up — you can still continue.' };
  return null;
}

/** Fresh Details values (order fields). Materials live on the form's slots. */
export function newDetails() {
  return { qty: '', os: '1', prep: '0', name: '', notes: '', orderType: null };
}

/**
 * Picks the material for each slot that has none yet: remembered for that slot number
 * (REQ-012), only if the material still exists. Returns true when something changed.
 * @param {object[]} slots form slots
 * @param {Record<string|number, number>} memory slot number → material id
 * @param {number[]} materialIds existing material ids
 */
export function applySlotMemory(slots, memory, materialIds) {
  const ids = new Set(materialIds);
  let changed = false;
  for (const s of slots) {
    if (s.materialId !== null && ids.has(s.materialId)) continue;
    if (s.materialId !== null && !ids.has(s.materialId)) { s.materialId = null; changed = true; }
    const m = memory?.[Number(s.n)];
    if (m !== undefined && ids.has(m)) { s.materialId = m; s.remembered = true; changed = true; }
  }
  return changed;
}

/** Refill toggle state actually used: the slot's choice, else the material default (D-007(1)). */
export function effectiveRefill(slot, material) {
  if (!material || material.refillPricePerKg === null || material.refillPricePerKg === undefined) return false;
  return slot.useRefill ?? Boolean(material.useRefill);
}

/** ₱/kg the slot pays (C1) — for the "₱0.699/g" hint next to the select. */
export function slotPricePerKg(slot, material) {
  if (!material) return null;
  return effectiveRefill(slot, material) ? material.refillPricePerKg : material.spoolPricePerKg;
}

/**
 * Details validation (REQ-013, 032, 014): quantity and order size whole 1–100,000 (rejects 0, 1.5, blank),
 * extra prep minutes ≥ 0 (blank = 0), a material for every slot.
 */
export function checkDetails(details, slots = [], materialIds = null) {
  const errors = {};
  const whole = (v, label) => {
    const s = str(v);
    if (s === '') return MESSAGES.wholeBlank(label);
    if (!WHOLE_RE.test(s) || Number(s) < 1) return MESSAGES.whole;
    if (Number(s) > PIECES_MAX) return MESSAGES.wholeMax(label);
    return null;
  };
  const q = whole(details.qty, 'quantity');
  if (q) errors.qty = q;
  const o = whole(details.os, 'order size');
  if (o) errors.os = o;
  const p = str(details.prep);
  if (p !== '' && !GRAMS_RE.test(p)) errors.prep = MESSAGES.prep;
  const ids = materialIds ? new Set(materialIds) : null;
  slots.forEach((s, i) => {
    if (s.materialId === null || s.materialId === undefined || (ids && !ids.has(s.materialId))) errors[`mat${i}`] = MESSAGES.material;
  });
  return { errors, nErr: Object.keys(errors).length, ok: Object.keys(errors).length === 0 };
}

export function detailsBarMessage(r) {
  if (r.ok) return null;
  return { blocking: true, text: `Fix the ${r.nErr} value${r.nErr > 1 ? 's' : ''} marked in red to see prices.` };
}

/** Engine input (API_CONTRACT §2) with storage material ids; the adapter maps them. */
export function buildInput(form, details) {
  const hours = parseDuration(str(form.time.v));
  return {
    slots: form.slots.map((s) => ({
      slot: Number(str(s.n)),
      grams: str(s.g),
      materialId: s.materialId,
      ...(s.useRefill === null || s.useRefill === undefined ? {} : { useRefill: s.useRefill }),
    })),
    totalPrintHours: hours.ok ? hours.hours : null,
    plates: form.plates.length,
    extraPrepMinutesPerPlate: str(details.prep) === '' ? '0' : str(details.prep),
    quantity: str(details.qty),
    orderSize: str(details.os),
    orderType: details.orderType ?? null,
    failedPrintAllowancePct: null,
  };
}

/**
 * Prices the quote with the real engine.
 * @param {{materials, printerProfile, pricingSettings}} storageSettings storage.getSettings() shape
 * @returns {{ ok: true, result, input, settings } | { ok: false, errors }}
 */
export function priceQuote(form, details, storageSettings) {
  const input = buildInput(form, details);
  const settings = toEngineSettings(storageSettings);
  const out = computeQuote(toEngineInput(input), settings);
  return out.ok ? { ok: true, result: out.result, input, settings } : { ok: false, errors: out.errors };
}

/** Which price card is highlighted: the engine's highlightTier, else retail ("Main price"). */
export function highlightTier(result) {
  return result?.highlightTier ?? 'retail';
}
