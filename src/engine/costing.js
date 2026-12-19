// Costing engine (API_CONTRACT §4–6). Pure: no DOM, storage, network or clock.
// Full Decimal precision throughout; rounding only when building output strings.
import { Dec, toDec, money, pct } from './decimal.js';
import { validateSettings, validateInput } from './validate.js';

export const ENGINE_VERSION = '1.1.0';
const SCENARIOS = { headline: 'default', min: 'min', max: 'max' };

/** Auto depreciation per hour: price ÷ life hours, rounded up to the whole peso (Q-005). */
export function autoDepreciationPerHour(printerPrice, lifeHours) {
  return new Dec(String(printerPrice)).div(String(lifeHours)).ceil().toString();
}

/** Final price rounding (REQ-036): none → 2 dp half-up; 1/5/10 → ceiling to that step. */
function roundPrice(d, step) {
  return step == null ? d.toDecimalPlaces(2, Dec.ROUND_HALF_UP) : d.div(step).ceil().times(step);
}

const priceOut = (d, step) => {
  const r = roundPrice(d, step);
  return { ...money(d), rounded: step == null ? r.toFixed(2) : r.toFixed(0) };
};

/** ₱/g of a material: refill price when used and set, else spool (C1, C2). */
function perGram(m, useRefill) {
  const kg = useRefill && m.refillPricePerKg != null ? m.refillPricePerKg : m.spoolPricePerKg;
  return toDec(kg).div(1000);
}

export function computeQuote(input, settings) {
  const errors = [...(validateSettings(settings).errors ?? []), ...(validateInput(input, settings).errors ?? [])];
  if (errors.length) return { ok: false, errors };

  const byId = new Map(settings.materials.map((m) => [m.id, m]));
  const qty = toDec(input.quantity);
  const orderSize = toDec(input.orderSize ?? 1);
  const plates = toDec(input.plates);
  const allowancePct = toDec(input.failedPrintAllowancePct ?? settings.failedPrintAllowancePct);
  const allowF = pct(allowancePct).plus(1);

  // C1–C4, P1–P3, P5: per-slot rates (slot useRefill defaults from the material, D-007(1)).
  let F = new Dec(0), Fp = new Dec(0), grams = new Dec(0), premG = new Dec(0), watts = new Dec(0);
  const slots = input.slots.map((sl) => {
    const m = byId.get(sl.materialId);
    const g = toDec(sl.grams);
    const p = perGram(m, sl.useRefill ?? m.useRefill);
    const floorM = m.floorMaterialId == null ? null : byId.get(m.floorMaterialId);
    const f = floorM ? perGram(floorM, floorM.useRefill) : new Dec(0);
    const pp = Dec.max(p, f);
    F = F.plus(g.times(p));
    Fp = Fp.plus(g.times(pp));
    grams = grams.plus(g);
    premG = premG.plus(g.times(toDec(m.premiumPct)));
    // C5: a 0 g slot is ignored for power (D-008).
    if (!g.isZero()) watts = Dec.max(watts, toDec(settings.powerProfilesWatts[m.powerProfile]));
    return {
      slot: sl.slot, materialId: sl.materialId, grams: g.toString(), useRefill: Boolean(sl.useRefill ?? m.useRefill),
      pricePerGram: money(p, 3), floorPricePerGram: money(f, 3), pricingPricePerGram: money(pp, 3),
      filamentCost: money(g.times(p)), pricingFilamentCost: money(g.times(pp)),
    };
  });

  // C3, C6–C12
  const h = toDec(input.totalPrintHours).plus(toDec(input.extraPrepMinutesPerPlate ?? 0).times(plates).div(60));
  const E = watts.div(1000).times(h).times(toDec(settings.tariffPerKWh));
  const ovr = settings.printer.depreciationPerHourOverride;
  const dep = ovr != null ? toDec(ovr) : new Dec(autoDepreciationPerHour(settings.printer.price, settings.printer.lifeHours));
  const M = dep.times(h);
  const S = F.plus(E).plus(M);
  const A = S.times(pct(allowancePct));
  const H = S.plus(A);
  const h1 = H.div(qty);
  const batch = { filament: F, electricity: E, machine: M, subtotal: S, allowance: A, hardCost: H };
  const out = (o, div) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, money(v.div(div))]));

  // P4–P10
  const B = Fp.plus(E).plus(M).times(allowF).div(qty);
  const premF = pct(premG.div(grams)).plus(1);
  const step = settings.priceRounding;
  const gross = settings.feeMethod === 'grossUp';
  const pick = (path, sc) => toDec(path[SCENARIOS[sc]]);
  const scenario = (sc) => {
    const R = B.times(pick(settings.markups.retail, sc)).times(premF);
    const feeP = pct(pick(settings.fees.commissionPct, sc).plus(pick(settings.fees.taxBufferPct, sc)));
    const base = R.times(orderSize).plus(pick(settings.packaging.courier, sc));
    return {
      wholesale: B.times(pick(settings.markups.wholesale, sc)).times(premF),
      retail: R,
      direct: R.times(orderSize).plus(pick(settings.packaging.direct, sc)),
      ecommerce: gross ? base.div(new Dec(1).minus(feeP)) : base.times(feeP.plus(1)),
    };
  };
  const prices = Object.fromEntries(Object.keys(SCENARIOS).map((sc) => [sc, scenario(sc)]));

  // Profit and margin from the rounded headline (Q-004). Direct and e-commerce are net of
  // packaging and platform fees (commission + tax buffer on the listing price), per order (D-007(7), D-008).
  const head = (t) => roundPrice(prices.headline[t], step);
  const margin = (profit, price) => (price.isZero() ? null : money(profit.div(price).times(100)));
  const tier = (t, extra, profitOrder) => {
    const price = head(t);
    const perOrder = extra.unit === 'order';
    const tierOut = { ...extra };
    for (const sc of Object.keys(SCENARIOS)) tierOut[sc] = priceOut(prices[sc][t], step);
    tierOut.profit = perOrder
      ? { perPiece: money(profitOrder.div(orderSize)), perOrder: money(profitOrder) }
      : { perPiece: money(profitOrder) };
    tierOut.marginPct = margin(profitOrder, price);
    return tierOut;
  };
  const d = settings.packaging, fe = settings.fees;
  const ecomPrice = head('ecommerce');
  const platformFees = ecomPrice.times(pct(toDec(fe.commissionPct.default).plus(toDec(fe.taxBufferPct.default))));

  return {
    ok: true,
    result: {
      engineVersion: ENGINE_VERSION,
      highlightTier: input.orderType === 'direct' ? 'direct' : input.orderType === 'courier' ? 'ecommerce' : null,
      inputsUsed: {
        printHours: money(h), powerWatts: watts.toString(), tariffPerKWh: toDec(settings.tariffPerKWh).toString(),
        depreciationPerHour: dep.toString(), depreciationSource: ovr != null ? 'override' : 'auto',
        allowancePct: allowancePct.toString(), weightedPremiumPct: money(premF.minus(1).times(100)),
        feeMethod: settings.feeMethod, priceRounding: step,
      },
      slots,
      cost: { batch: out(batch, 1), perPiece: out(batch, qty) },
      pricingBase: { batchFilament: money(Fp), perPiece: money(B) },
      tiers: {
        wholesale: tier('wholesale', { unit: 'perPiece' }, head('wholesale').minus(h1)),
        retail: tier('retail', { unit: 'perPiece' }, head('retail').minus(h1)),
        direct: tier('direct', { unit: 'order', orderSize: orderSize.toNumber() },
          head('direct').minus(h1.times(orderSize)).minus(toDec(d.direct.default))),
        ecommerce: tier('ecommerce', { unit: 'order', orderSize: orderSize.toNumber(), feeMethod: settings.feeMethod, platformFees: money(platformFees) },
          ecomPrice.minus(h1.times(orderSize)).minus(toDec(d.courier.default)).minus(platformFees)),
      },
    },
  };
}
