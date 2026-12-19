// First-run defaults (REQ-016, 021, 023, 024, 047; API_CONTRACT §3).
const mat = (id, name, spool, refill, powerProfile, floorMaterialId = null, premiumPct = 0) => ({
  id, name, spoolPricePerKg: spool, refillPricePerKg: refill, useRefill: false, powerProfile, floorMaterialId, premiumPct,
});

export function defaultSettings() {
  return {
    materials: [
      mat('petg-basic', 'Bambu Lab PETG Basic', 499, null, 'PETG', 'pla-lite'),
      mat('pla-lite', 'Bambu Lab PLA Lite', 640, null, 'PLA'),
      mat('pla-silk-plus', 'Bambu Lab PLA Silk+', 680, null, 'PLA'),
      mat('pla-basic', 'Bambu Lab PLA Basic', 699, 599, 'PLA'),
      mat('pla-matte', 'Bambu Lab PLA Matte', 699, 599, 'PLA'),
      mat('petg-hf', 'Bambu Lab PETG HF', 699, null, 'PETG', 'pla-lite'),
      mat('pla-pure', 'Bambu Lab PLA Pure', 949, 849, 'PLA', null, 10),
    ],
    powerProfilesWatts: { PLA: 200, PETG: 250 },
    tariffPerKWh: 13,
    printer: { id: 'p2s-combo', name: 'Bambu Lab P2S Combo', price: 50919, lifeHours: 3000, depreciationPerHourOverride: null },
    packaging: { direct: { min: 10, max: 20, default: 15 }, courier: { min: 25, max: 40, default: 30 } },
    markups: { wholesale: { min: 1.9, max: 2.1, default: 2.0 }, retail: { min: 3.0, max: 3.8, default: 3.4 } },
    fees: { commissionPct: { min: 12, max: 15, default: 13.5 }, taxBufferPct: { min: 3, max: 5, default: 4 } },
    feeMethod: 'addOnTop',
    priceRounding: 5,
    failedPrintAllowancePct: 0,
  };
}
