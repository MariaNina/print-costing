// Default settings (DATA_DICTIONARY §2.2–2.4). Public by design (D-005): no secrets.
// Used by first-run seed, reset to defaults and future upgrades. Always returns fresh copies.

/** Seed materials in display order. `floor` is resolved to an id when seeding. */
const SEED_MATERIALS = [
  { name: 'PETG Basic', spoolPricePerKg: 499, refillPricePerKg: null, powerProfile: 'PETG', floor: 'PLA Lite', premiumPct: 0 },
  { name: 'PLA Lite', spoolPricePerKg: 640, refillPricePerKg: null, powerProfile: 'PLA', floor: null, premiumPct: 0 },
  { name: 'PLA Silk+', spoolPricePerKg: 680, refillPricePerKg: null, powerProfile: 'PLA', floor: null, premiumPct: 0 },
  { name: 'PLA Basic', spoolPricePerKg: 699, refillPricePerKg: 599, powerProfile: 'PLA', floor: null, premiumPct: 0 },
  { name: 'PLA Matte', spoolPricePerKg: 699, refillPricePerKg: 599, powerProfile: 'PLA', floor: null, premiumPct: 0 },
  { name: 'PETG HF', spoolPricePerKg: 699, refillPricePerKg: null, powerProfile: 'PETG', floor: 'PLA Lite', premiumPct: 0 },
  // premiumPct 10 is a placeholder until Q-001 is answered.
  { name: 'PLA Pure', spoolPricePerKg: 949, refillPricePerKg: 849, powerProfile: 'PLA', floor: null, premiumPct: 10 },
];

/** Seed materials with ids 1..7 and floor links resolved. */
export function defaultMaterials(now = 0) {
  const ids = new Map(SEED_MATERIALS.map((m, i) => [m.name, i + 1]));
  return SEED_MATERIALS.map((m, i) => ({
    id: i + 1,
    name: m.name,
    nameKey: m.name.toLowerCase(),
    spoolPricePerKg: m.spoolPricePerKg,
    refillPricePerKg: m.refillPricePerKg,
    useRefill: false,
    powerProfile: m.powerProfile,
    floorMaterialId: m.floor ? ids.get(m.floor) : null,
    premiumPct: m.premiumPct,
    sortOrder: i + 1,
    isSeed: true,
    createdAt: now,
    updatedAt: now,
  }));
}

export function defaultPrinterProfile(now = 0) {
  return {
    id: 1,
    name: 'My printer',
    isActive: 1,
    tariffPerKwh: 13,
    powerProfiles: [{ key: 'PLA', watts: 200 }, { key: 'PETG', watts: 250 }],
    printerPrice: 50919,
    serviceLifeHours: 3000,
    depreciationMode: 'auto',
    depreciationOverridePerHour: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function defaultPricingSettings(now = 0) {
  return {
    key: 'current',
    packagingDirect: { min: 10, max: 20, def: 15 },
    packagingCourier: { min: 25, max: 40, def: 30 },
    markupWholesale: { min: 1.9, max: 2.1, def: 2.0 },
    markupRetail: { min: 3.0, max: 3.8, def: 3.4 },
    commissionPct: { min: 12, max: 15, def: 13.5 },
    taxOpsPct: { min: 3, max: 5, def: 4 },
    roundingStep: 5,
    feeMethod: 'addOnTop',
    failedPrintAllowancePct: 0,
    updatedAt: now,
  };
}

/** Effective machine cost per hour: auto = ceil(price ÷ life) to the whole peso (Q-005), else the override. */
export function effectiveDepreciationPerHour(profile) {
  if (profile.depreciationMode === 'override') return profile.depreciationOverridePerHour;
  return Math.ceil(profile.printerPrice / profile.serviceLifeHours);
}
