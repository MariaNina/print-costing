// Storage settings ⇄ engine settings (INT-002). Pure functions: no DOM, storage or clock.
//
// Storage (DATA_DICTIONARY §2.2–2.4)          Engine (API_CONTRACT §3)
//   material.id 1, 2, … (numbers)              material.id '1', '2', … (strings)
//   printerProfile.tariffPerKwh                tariffPerKWh
//   powerProfiles [{ key, watts }]             powerProfilesWatts { PLA: 200, … }
//   printerPrice / serviceLifeHours            printer.price / printer.lifeHours
//   depreciationMode 'override' + value        printer.depreciationPerHourOverride (else null)
//   ranges { min, max, def }                   ranges { min, max, default }
//   taxOpsPct                                  fees.taxBufferPct
//   roundingStep 0 = none, 1, 5, 10            priceRounding null = none, 1, 5, 10

/** Engine material id for a storage id (engine ids are strings). */
export const toEngineMaterialId = (id) => (id == null ? null : String(id));

/** Storage material id for an engine id ('4' → 4); null when it is not a whole number. */
export function fromEngineMaterialId(id) {
  if (id == null || !/^\d+$/.test(String(id))) return null;
  return Number(id);
}

const toRange = (r) => ({ min: r?.min, max: r?.max, default: r?.def });
const fromRange = (r) => ({ min: r?.min, max: r?.max, def: r?.default });

/**
 * @param {{ materials: object[], printerProfile: object, pricingSettings: object }} s
 *   the shape returned by storage.getSettings()
 * @returns {object} settings for engine computeQuote / validateSettings
 */
export function toEngineSettings(s) {
  const p = s?.printerProfile ?? {};
  const ps = s?.pricingSettings ?? {};
  return {
    materials: (s?.materials ?? []).map((m) => ({
      id: toEngineMaterialId(m.id),
      name: m.name,
      spoolPricePerKg: m.spoolPricePerKg,
      refillPricePerKg: m.refillPricePerKg ?? null,
      useRefill: Boolean(m.useRefill),
      powerProfile: m.powerProfile,
      floorMaterialId: toEngineMaterialId(m.floorMaterialId),
      premiumPct: m.premiumPct,
    })),
    powerProfilesWatts: Object.fromEntries((p.powerProfiles ?? []).map((x) => [x.key, x.watts])),
    tariffPerKWh: p.tariffPerKwh,
    printer: {
      id: p.id == null ? null : String(p.id),
      name: p.name,
      price: p.printerPrice,
      lifeHours: p.serviceLifeHours,
      depreciationPerHourOverride: p.depreciationMode === 'override' ? (p.depreciationOverridePerHour ?? null) : null,
    },
    packaging: { direct: toRange(ps.packagingDirect), courier: toRange(ps.packagingCourier) },
    markups: { wholesale: toRange(ps.markupWholesale), retail: toRange(ps.markupRetail) },
    fees: { commissionPct: toRange(ps.commissionPct), taxBufferPct: toRange(ps.taxOpsPct) },
    feeMethod: ps.feeMethod,
    priceRounding: ps.roundingStep === 0 || ps.roundingStep == null ? null : ps.roundingStep,
    failedPrintAllowancePct: ps.failedPrintAllowancePct,
  };
}

/**
 * Engine pricing fields → a storage pricingSettings patch (for updatePricingSettings). Only the
 * pricing part maps back; materials and the printer profile keep their own storage editors.
 */
export function toStoragePricingPatch(e) {
  return {
    packagingDirect: fromRange(e?.packaging?.direct),
    packagingCourier: fromRange(e?.packaging?.courier),
    markupWholesale: fromRange(e?.markups?.wholesale),
    markupRetail: fromRange(e?.markups?.retail),
    commissionPct: fromRange(e?.fees?.commissionPct),
    taxOpsPct: fromRange(e?.fees?.taxBufferPct),
    roundingStep: e?.priceRounding == null ? 0 : e.priceRounding,
    feeMethod: e?.feeMethod,
    failedPrintAllowancePct: e?.failedPrintAllowancePct,
  };
}

/** Engine input slots carry storage ids → engine ids (the UI keeps storage ids). */
export function toEngineInput(input) {
  return {
    ...input,
    slots: (input?.slots ?? []).map((sl) => ({ ...sl, materialId: toEngineMaterialId(sl.materialId) })),
  };
}
