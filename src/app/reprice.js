// Saved quote inputs ⇄ engine input, and engine result → a storage quote draft (FE-006 Duplicate).
// Pure functions: no DOM, storage or clock. Duplicate prices the SAVED inputs with TODAY's
// settings (REQ-041); the original quote is never touched (AC-004).
import { computeQuote, ENGINE_VERSION } from '../engine/index.js';
import { toEngineInput, toEngineSettings } from './settings-adapter.js';

const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Stored `inputs` (DATA_DICTIONARY §2.6) → engine input with STORAGE material ids.
 * Run it through toEngineInput() before computeQuote().
 */
export function engineInputFromSaved(inputs) {
  const job = inputs?.job ?? {};
  const bySlot = new Map((inputs?.slotMaterials ?? []).map((sm) => [sm.slot, sm]));
  const plates = Array.isArray(job.plates) && job.plates.length ? job.plates.length : 1;
  return {
    slots: (job.slots ?? []).map((s) => {
      const sm = bySlot.get(s.slot);
      return { slot: s.slot, grams: num(s.grams), materialId: sm?.materialId ?? null, useRefill: sm ? Boolean(sm.useRefill) : null };
    }),
    totalPrintHours: num(job.totalHours),
    plates,
    extraPrepMinutesPerPlate: num(inputs?.extraPrepMinPerPlate),
    quantity: num(inputs?.quantity, 1),
    orderSize: num(inputs?.orderSize, 1),
    orderType: inputs?.orderType ?? null,
    failedPrintAllowancePct: inputs?.failedPrintAllowancePct ?? null,
  };
}

/** History row values (rounded headline ₱) from an engine result. */
export function summaryFromResult(result, quantity) {
  const h = (t) => num(result?.tiers?.[t]?.headline?.rounded, null);
  return { quantity, wholesale: h('wholesale'), retail: h('retail'), directOrder: h('direct'), ecommerce: h('ecommerce') };
}

/** `settingsSnapshot.resolved`: the values the engine actually used (DATA_DICTIONARY §2.6). */
export function resolvedFromResult(result, settings) {
  const used = result?.inputsUsed ?? {};
  const watts = num(used.powerWatts);
  const byId = new Map((settings?.materials ?? []).map((m) => [String(m.id), m]));
  const heavy = (result?.slots ?? []).find((s) => num(s.grams) > 0 && settingsWatts(settings, byId.get(String(s.materialId))) === watts);
  return {
    depreciationPerHour: num(used.depreciationPerHour),
    depreciationSource: used.depreciationSource ?? null,
    wattsUsed: watts,
    powerProfileUsed: heavy ? byId.get(String(heavy.materialId))?.powerProfile ?? null : null,
    tariffPerKwh: num(used.tariffPerKWh),
    slots: (result?.slots ?? []).map((s) => ({
      slot: s.slot,
      pricePerGramUsed: s.pricePerGram?.exact ?? null,
      floorPricePerGram: s.floorPricePerGram?.exact ?? null,
      premiumPct: byId.get(String(s.materialId))?.premiumPct ?? null,
    })),
  };
}

function settingsWatts(storageSettings, material) {
  if (!material) return null;
  const pp = (storageSettings?.printerProfile?.powerProfiles ?? []).find((p) => p.key === material.powerProfile);
  return pp ? pp.watts : null;
}

/** Turns engine error codes into one plain sentence for a toast (Rule 5: what and what to do). */
export function repriceErrorText(errors, savedInputs) {
  const unknown = (errors ?? []).find((e) => e.code === 'UNKNOWN_MATERIAL');
  if (unknown) {
    const names = (savedInputs?.slotMaterials ?? []).map((s) => s.materialName).filter(Boolean);
    const list = [...new Set(names)].join(', ');
    return `A filament used by this quote${list ? ` (${list})` : ''} is no longer in Settings. Add it back, or start a new quote.`;
  }
  const first = errors?.[0];
  return first?.message ? `${first.message}` : 'This quote cannot be priced with today’s settings.';
}

/**
 * Prices a Duplicate input (from storage.duplicateQuoteInput) with today's storage settings.
 * Returns { ok:true, draft, result } where draft is ready for storage.saveQuote(), or
 * { ok:false, errors, message }.
 */
export function repriceDuplicate(dup, storageSettings) {
  const input = engineInputFromSaved(dup?.inputs);
  const out = computeQuote(toEngineInput(input), toEngineSettings(storageSettings));
  if (!out.ok) return { ok: false, errors: out.errors, message: repriceErrorText(out.errors, dup?.inputs) };
  const byId = new Map((storageSettings?.materials ?? []).map((m) => [m.id, m]));
  const inputs = structuredClone(dup.inputs);
  // Keep names current so the new quote reads well; the slot's own refill choice is kept.
  inputs.slotMaterials = (inputs.slotMaterials ?? []).map((sm) => ({ ...sm, materialName: byId.get(sm.materialId)?.name ?? sm.materialName }));
  const draft = {
    itemName: dup.itemName ?? '',
    notes: dup.notes ?? '',
    source: dup.source,
    duplicatedFromUid: dup.duplicatedFromUid ?? null,
    extracted: dup.extracted ?? null,
    inputs,
    resolved: resolvedFromResult(out.result, storageSettings),
    results: out.result,
    summary: summaryFromResult(out.result, input.quantity),
    engineVersion: out.result.engineVersion ?? ENGINE_VERSION,
  };
  return { ok: true, draft, result: out.result };
}
