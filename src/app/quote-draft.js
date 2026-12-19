// Result → storage quote draft (FE-004 "Save quote", REQ-039/044, DATA_DICTIONARY §2.6). Pure: no
// DOM, storage or clock. storage.saveQuote() adds the settings snapshot itself (same transaction)
// and stores `draft.resolved` in it, so History shows the numbers exactly as priced (AC-004).
// NOTE: summaryFromResult/resolvedFromResult mirror src/app/reprice.js from PR #6 (Duplicate);
// fold them into one module once both are on main.
import { checkReview, effectiveRefill, timeSeconds } from './quote-model.js';

const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const num = (v, fallback = null) => {
  const s = str(v);
  if (s === '') return fallback;
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
};
const hours = (text) => {
  const sec = timeSeconds(str(text));
  return sec === null ? null : sec / 3600;
};

/** History row values (rounded headline ₱) from an engine result. */
export function summaryFromResult(result, quantity) {
  const h = (t) => num(result?.tiers?.[t]?.headline?.rounded);
  return { quantity, wholesale: h('wholesale'), retail: h('retail'), directOrder: h('direct'), ecommerce: h('ecommerce') };
}

/** `settingsSnapshot.resolved`: the values the engine actually used (DATA_DICTIONARY §2.6). */
export function resolvedFromResult(result, storageSettings) {
  const used = result?.inputsUsed ?? {};
  const watts = num(used.powerWatts, 0);
  const byId = new Map((storageSettings?.materials ?? []).map((m) => [String(m.id), m]));
  const profiles = storageSettings?.printerProfile?.powerProfiles ?? [];
  const wattsOf = (m) => profiles.find((p) => p.key === m?.powerProfile)?.watts ?? null;
  const heavy = (result?.slots ?? []).find((s) => num(s.grams, 0) > 0 && wattsOf(byId.get(String(s.materialId))) === watts);
  return {
    depreciationPerHour: num(used.depreciationPerHour, 0),
    depreciationSource: used.depreciationSource ?? null,
    wattsUsed: watts,
    powerProfileUsed: heavy ? byId.get(String(heavy.materialId))?.powerProfile ?? null : null,
    tariffPerKwh: num(used.tariffPerKWh, 0),
    slots: (result?.slots ?? []).map((s) => ({
      slot: s.slot,
      pricePerGramUsed: s.pricePerGram?.exact ?? null,
      floorPricePerGram: s.floorPricePerGram?.exact ?? null,
      premiumPct: byId.get(String(s.materialId))?.premiumPct ?? null,
    })),
  };
}

/** What OCR read before the user's edits (audit only): `inputs.job` shape plus rawTimeText. */
export function extractedJob(ex) {
  if (!ex || typeof ex !== 'object') return null;
  const v = (f) => num(f?.value);
  const sec = (f) => (Number.isFinite(f?.seconds) ? f.seconds / 3600 : null);
  return {
    slots: (ex.slots ?? []).map((s) => ({ slot: num(s.slot), grams: v(s.grams) })),
    totalGrams: v(ex.totalGrams),
    plates: (ex.plates ?? []).map((p, i) => ({ plate: num(p.plate, i + 1), hours: sec(p.time) })),
    totalHours: sec(ex.totalTime),
    modelGrams: v(ex.breakdown?.model),
    supportGrams: v(ex.breakdown?.support),
    purgedGrams: v(ex.breakdown?.purged),
    towerGrams: v(ex.breakdown?.tower),
    rawTimeText: typeof ex.totalTime?.value === 'string' ? ex.totalTime.value.slice(0, 40) : null,
  };
}

/**
 * Storage draft for saveQuote() from the quote session and a successful priceQuote() output.
 * @param {{ form, details, extraction, out: { result, input }, storageSettings }} p
 */
export function buildQuoteDraft({ form, details, extraction = null, out, storageSettings }) {
  const byId = new Map((storageSettings?.materials ?? []).map((m) => [m.id, m]));
  const review = checkReview(form);
  const bd = form.breakdown;
  const quantity = num(details.qty);
  const inputs = {
    job: {
      slots: form.slots.map((s) => ({ slot: num(s.n), grams: num(s.g, 0) })),
      totalGrams: num(form.total.v, 0),
      plates: form.plates.map((p, i) => ({ plate: i + 1, hours: hours(p.v) ?? 0 })),
      totalHours: hours(form.time.v) ?? 0,
      modelGrams: num(bd?.model),
      supportGrams: num(bd?.support),
      purgedGrams: num(bd?.purged),
      towerGrams: num(bd?.tower),
    },
    slotMaterials: form.slots.map((s) => {
      const m = byId.get(s.materialId);
      return { slot: num(s.n), materialId: s.materialId, materialName: m?.name ?? `Material ${s.materialId}`, useRefill: effectiveRefill(s, m) };
    }),
    quantity,
    orderSize: num(details.os, 1),
    orderType: details.orderType ?? null,
    extraPrepMinPerPlate: num(details.prep, 0),
    warnings: [review.grams, review.time].filter((c) => c && c.pass === false).map((c) => c.message),
  };
  return {
    itemName: str(details.name),
    notes: str(details.notes),
    source: form.source === 'ocr' && form.banner !== 'failed' ? 'ocr' : 'manual',
    duplicatedFromUid: null,
    extracted: form.source === 'ocr' ? extractedJob(extraction) : null,
    inputs,
    resolved: resolvedFromResult(out.result, storageSettings),
    results: out.result,
    summary: summaryFromResult(out.result, quantity),
    engineVersion: out.result.engineVersion,
  };
}
