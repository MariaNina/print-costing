// History screen view logic (FE-006): paging, row values, read-only quote view values.
// Pure functions. The list reads `summary` and the viewer reads `results` and
// `settingsSnapshot` exactly as saved: nothing is recomputed from live settings (AC-004).
import { formatDateTime, formatPeso } from './settings-model.js';
import { pct1, markup as fmtMarkup, grams as fmtGrams, count as fmtCountShared } from '../format.js';

export const PAGE_SIZE = 15;

export { formatDateTime, formatPeso };

export function pageCount(total, size = PAGE_SIZE) {
  return Math.max(1, Math.ceil(total / size));
}

/** Keeps a page number inside 1..pages. */
export function clampPage(page, pages) {
  return Math.min(Math.max(1, Math.trunc(Number(page) || 1)), pages);
}

/**
 * Page buttons with gaps, e.g. [1, 2, '…', 9, 10, 11, '…', 66, 67].
 * Up to 7 pages: all of them.
 */
export function pagerItems(page, pages) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const set = [...new Set([1, 2, page - 1, page, page + 1, pages - 1, pages].filter((n) => n >= 1 && n <= pages))].sort((a, b) => a - b);
  const out = [];
  let prev = 0;
  for (const n of set) {
    if (n - prev > 1) out.push('…');
    out.push(n);
    prev = n;
  }
  return out;
}

/** "Showing 1–15 of 1,000" (+ matching "term"). */
export function showingText(offset, count, total, term) {
  if (!total) return '';
  const fmt = (n) => n.toLocaleString('en-PH');
  return `Showing ${fmt(offset + 1)}–${fmt(offset + count)} of ${fmt(total)}${term ? ` matching “${term}”` : ''}`;
}

/** "12 saved quotes · newest first · times in Philippine time". */
export function countText(total) {
  return `${total.toLocaleString('en-PH')} saved ${total === 1 ? 'quote' : 'quotes'} · newest first · times in Philippine time`;
}

export const quoteTitle = (q) => (q?.itemName ? q.itemName : 'Untitled quote');

/** Values for one History row / card (from `summary` only). */
export function rowValues(q) {
  const s = q?.summary ?? {};
  return {
    id: q.id,
    title: quoteTitle(q),
    untitled: !q?.itemName,
    date: formatDateTime(q.createdAt),
    quantity: Number(s.quantity ?? q?.inputs?.quantity ?? 0).toLocaleString('en-PH'),
    wholesale: formatPeso(s.wholesale),
    retail: formatPeso(s.retail),
    directOrder: formatPeso(s.directOrder),
    ecommerce: formatPeso(s.ecommerce),
  };
}

const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
const peso = (v) => formatPeso(v);
const money2 = (m) => peso(m?.display ?? m?.exact ?? m);
const rounded = (m) => peso(m?.rounded ?? m?.display ?? m);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
/** Fixed decimals with a thousands separator (DESIGN_SPEC §7: trailing zeros kept). */
const fmtNum = (v, dp = 2) => (num(v) === null ? '—' : num(v).toLocaleString('en-PH', { minimumFractionDigits: dp, maximumFractionDigits: dp }));
/** Whole count with a thousands separator: 100000 → "100,000" (DEF-M004). */
const fmtCount = (v) => (num(v) === null ? '—' : fmtCountShared(Math.trunc(num(v))));
// Shared §7 formats (DEF-103): percent 1 dp ("4.0%"), markup "2.0×", grams "133.90 g", hours "10.30 h".
const fmtPct = (v) => (num(v) === null ? '—' : pct1(v));
const fmtX = (v) => (num(v) === null ? '—' : fmtMarkup(v));
const fmtG = (v) => (num(v) === null ? '—' : fmtGrams(v));
const fmtH = (v) => (num(v) === null ? '—' : `${fmtNum(v, 2)} h`);
const range = (r, fmt) => (r ? `${fmt(r.def)} (${fmt(r.min)} – ${fmt(r.max)})` : '—');
const pesoRange = (r) => (r ? `${peso(r.def)} (${peso(r.min)} – ${peso(r.max)})` : '—');
/** Exact 2-dp range, as on Result, PDF and CSV (DEF-102; decision: headlines rounded, ranges exact). */
const exactRange = (t) => `Range ${money2(t.min)} – ${money2(t.max)}`;

/** "8h 25m" from decimal hours. */
export function hoursText(hours) {
  const n = num(hours);
  if (n === null) return '—';
  const total = Math.round(n * 60);
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return hh ? `${hh}h ${mm}m` : `${mm}m`;
}

/**
 * Everything the read-only quote view shows, from the saved record only.
 * Missing parts (older or partial records) show as '—'.
 */
export function quoteViewModel(q) {
  const r = q?.results ?? {};
  const snap = q?.settingsSnapshot ?? {};
  const ps = snap.pricingSettings ?? {};
  const pp = snap.printerProfile ?? {};
  const res = snap.resolved ?? {};
  const inputs = q?.inputs ?? {};
  const job = inputs.job ?? {};
  const tier = (t) => get(r, `tiers.${t}`) ?? {};
  const margin = (t) => {
    const m = tier(t).marginPct;
    if (m == null) return null;
    const v = fmtNum(m.display ?? m.exact ?? m, 1);
    return `${v.replace(/^-/, '\u2212')}%`; // true minus for a loss (DEF-006)
  };
  const profit = (t, key = 'perPiece') => {
    const p = tier(t).profit;
    const v = p?.[key] ?? p;
    return v == null ? null : money2(v);
  };
  const orderSize = inputs.orderSize ?? 1;
  const feePct = (num(ps.commissionPct?.def) ?? 0) + (num(ps.taxOpsPct?.def) ?? 0);
  const fees = ps.feeMethod === 'grossUp' ? 'grossed up' : 'added on top';
  const hl = r.highlightTier ?? (inputs.orderType === 'direct' ? 'direct' : inputs.orderType === 'courier' ? 'ecommerce' : 'retail');

  const prices = [
    {
      key: 'wholesale', label: 'Wholesale · per piece', headline: rounded(tier('wholesale').headline),
      range: exactRange(tier('wholesale')),
      basis: `${fmtX(ps.markupWholesale?.def)} markup (${fmtX(ps.markupWholesale?.min)} – ${fmtX(ps.markupWholesale?.max)})`,
      profit: profit('wholesale') ? `Profit ${profit('wholesale')}${margin('wholesale') ? ` · margin ${margin('wholesale')}` : ''}` : null,
    },
    {
      key: 'retail', label: 'Retail · per piece', headline: rounded(tier('retail').headline),
      range: exactRange(tier('retail')),
      basis: `${fmtX(ps.markupRetail?.def)} markup (${fmtX(ps.markupRetail?.min)} – ${fmtX(ps.markupRetail?.max)})`,
      profit: profit('retail') ? `Profit ${profit('retail')}${margin('retail') ? ` · margin ${margin('retail')}` : ''}` : null,
    },
    {
      key: 'direct', label: 'Direct order', headline: rounded(tier('direct').headline),
      range: exactRange(tier('direct')),
      basis: `Order of ${fmtCount(orderSize)} · incl. ${peso(ps.packagingDirect?.def)} packaging`,
      profit: profit('direct', 'perOrder') ? `Profit ${profit('direct', 'perOrder')}${margin('direct') ? ` · margin ${margin('direct')}` : ''}` : null,
    },
    {
      key: 'ecommerce', label: 'E-commerce listing', headline: rounded(tier('ecommerce').headline),
      range: exactRange(tier('ecommerce')),
      basis: `Order of ${fmtCount(orderSize)} · incl. ${peso(ps.packagingCourier?.def)} packaging + ${fmtPct(feePct)} fees, ${fees}`,
      profit: profit('ecommerce', 'perOrder') ? `Profit ${profit('ecommerce', 'perOrder')}${margin('ecommerce') ? ` · margin ${margin('ecommerce')}` : ''}` : null,
    },
  ].map((p) => ({ ...p, highlight: p.key === hl, loss: (p.profit ?? '').includes('\u2212') }));

  const b = get(r, 'cost.batch') ?? {};
  const pc = get(r, 'cost.perPiece') ?? {};
  const totalGrams = job.totalGrams ?? (job.slots ?? []).reduce((a, s) => a + (num(s.grams) ?? 0), 0);
  const hours = get(r, 'inputsUsed.printHours.exact') ?? job.totalHours;
  const watts = get(r, 'inputsUsed.powerWatts') ?? res.wattsUsed;
  const tariff = get(r, 'inputsUsed.tariffPerKWh') ?? res.tariffPerKwh ?? pp.tariffPerKwh;
  const dep = get(r, 'inputsUsed.depreciationPerHour') ?? res.depreciationPerHour;
  const depSource = get(r, 'inputsUsed.depreciationSource') ?? res.depreciationSource ?? pp.depreciationMode;
  const allowance = get(r, 'inputsUsed.allowancePct') ?? ps.failedPrintAllowancePct;
  const qty = inputs.quantity ?? q?.summary?.quantity;

  const cost = [
    { label: 'Filament', note: `(${fmtG(totalGrams)})`, value: money2(b.filament) },
    { label: 'Electricity', note: `(${fmtNum(watts, 0)} W × ${fmtH(hours)} × ${peso(tariff)}/kWh)`, value: money2(b.electricity) },
    { label: 'Machine', note: `(${peso(dep)}/h × ${fmtH(hours)})`, value: money2(b.machine) },
    { label: 'Failed-print allowance', note: `(${fmtPct(allowance)})`, value: money2(b.allowance) },
    { label: 'Batch hard cost', value: money2(b.hardCost), strong: true },
    { label: 'Hard cost per piece', note: `(÷ ${fmtCount(qty)})`, value: money2(pc.hardCost ?? get(r, 'hardCostPerPiece')), strong: true },
  ];

  const names = new Map((inputs.slotMaterials ?? []).map((s) => [s.slot, s.materialName]));
  const jobRows = [
    ...(job.slots ?? []).map((s) => ({ label: `Slot ${s.slot} · ${names.get(s.slot) ?? '—'}`, value: fmtG(s.grams) })),
    { label: 'Total filament', value: fmtG(totalGrams) },
    { label: 'Print time', note: `(${(job.plates ?? []).length || 1} ${((job.plates ?? []).length || 1) === 1 ? 'plate' : 'plates'}, ${fmtCount(inputs.extraPrepMinPerPlate ?? 0)} min prep)`, value: hoursText(job.totalHours) },
    { label: 'Quantity · order size', value: `${fmtCount(qty)} · ${fmtCount(orderSize)}` },
  ];

  const usedMaterials = [...new Set((inputs.slotMaterials ?? []).map((s) => s.materialId))]
    .map((id) => (snap.materials ?? []).find((m) => m.id === id))
    .filter(Boolean);
  const matName = (id) => (snap.materials ?? []).find((m) => m.id === id)?.name ?? 'None';
  const watt = (key) => (pp.powerProfiles ?? []).find((p) => p.key === key)?.watts;

  const snapshot = [
    {
      title: 'Machine and electricity',
      items: [
        ['Tariff', `${peso(pp.tariffPerKwh)}/kWh`],
        ['Power used', res.powerProfileUsed ? `${res.powerProfileUsed} · ${fmtNum(res.wattsUsed ?? watt(res.powerProfileUsed), 0)} W` : `${fmtNum(watts, 0)} W`],
        ['Depreciation', `${peso(dep)}/h (${depSource === 'override' ? 'override' : 'auto'})`],
        ['Printer price · life', `${peso(pp.printerPrice)} · ${fmtNum(pp.serviceLifeHours, 0)} h`],
      ],
    },
    {
      title: usedMaterials.length > 1 ? 'Filaments used' : 'Filament used',
      items: usedMaterials.flatMap((m) => [
        [m.name, `${peso(m.spoolPricePerKg)}/kg spool${m.refillPricePerKg != null ? ` · ${peso(m.refillPricePerKg)}/kg refill` : ''}`],
        ['Price floor · premium', `${m.floorMaterialId ? matName(m.floorMaterialId) : 'None'} · ${fmtPct(m.premiumPct)}`],
      ]),
    },
    {
      title: 'Packaging per order',
      items: [['Direct / local', pesoRange(ps.packagingDirect)], ['Courier / e-commerce', pesoRange(ps.packagingCourier)]],
    },
    {
      title: 'Markups, fees and rounding',
      items: [
        ['Wholesale', range(ps.markupWholesale, fmtX)],
        ['Retail', range(ps.markupRetail, fmtX)],
        ['Commission', range(ps.commissionPct, fmtPct)],
        ['Tax and ops buffer', range(ps.taxOpsPct, fmtPct)],
        ['Fee method', ps.feeMethod === 'grossUp' ? 'Gross up' : ps.feeMethod === 'addOnTop' ? 'Add on top' : '—'],
        ['Rounding', ps.roundingStep === 0 ? 'None' : ps.roundingStep ? `Up to ₱${ps.roundingStep}` : '—'],
        ['Failed-print allowance', fmtPct(ps.failedPrintAllowancePct)],
      ],
    },
  ].filter((g) => g.items.length);

  const source = q?.source === 'ocr' ? 'From screenshot' : 'Typed in';
  return {
    title: quoteTitle(q),
    untitled: !q?.itemName,
    meta: `Saved ${q?.createdAt ? formatDateTime(q.createdAt) : '—'} · Quantity ${fmtCount(qty)} · Order size ${fmtCount(orderSize)} · ${source}`,
    notes: q?.notes ?? '',
    prices,
    cost,
    job: jobRows,
    snapshot,
    duplicated: Boolean(q?.duplicatedFromUid),
  };
}
