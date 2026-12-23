// Step 4 — Result (UX-002 §11.5, REQ-025, 029, 036, 037, 047): hard-cost breakdown, four price
// cards (headline rounded per Settings shown with 2 decimals, min–max range, profit and margin;
// direct and e-commerce profit are net of packaging and platform fees, D-007/D-008).
// Every visit re-prices the current quote with the live settings (instant recalculation, REQ-038).
import { quoteSession } from '../../app/quote-session.js';
import { loadQuoteSettings, openStorage } from '../../app/quote-settings.js';
import { checkReview, checkDetails, priceQuote, highlightTier } from '../../app/quote-model.js';
import { buildQuoteDraft } from '../../app/quote-draft.js';
import { copyText, buildCsv, exportFileName } from '../../export/index.js';
import { log } from '../../log/index.js';
import { h, icon, heading } from '../dom.js';
import { setActionBar, button } from '../components/action-bar.js';
import { toast, Popup } from '../components/toasts.js';
import { downloadBlob, copyToClipboard } from '../download.js';
import { peso, pesoRange, pesoRate, grams as fmtGrams, markup, pct1, isLoss, count, marginPct, fitHeadline } from '../format.js';
import { noQuoteView } from './review.js';
import { reviewBlockedView } from './details.js';

const go = (path) => { window.location.hash = `#/${path}`; };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function money(value, testid) {
  const loss = isLoss(value);
  return h('div', { class: `text-base font-semibold tabular-nums whitespace-nowrap ${loss ? 'text-error' : ''}`, testid },
    peso(value), loss ? ' Loss' : '');
}

/**
 * Builds the view model for the Result screen from the engine output (pure; unit-tested).
 * @param {object} result engine result
 * @param {object} settings engine settings (toEngineSettings shape)
 * @param {{ form, details, materials }} ctx
 */
export function resultViewModel(result, settings, { form, details, materials }) {
  const t = result.tiers;
  const os = Number(details.orderSize ?? details.os);
  const hl = highlightTier(result);
  const h1Exact = Number(result.cost.perPiece.hardCost.exact);
  const hardOrder = (h1Exact * os).toFixed(2);
  const pk = settings.packaging;
  const fees = settings.fees;
  const mk = settings.markups;
  const tierCard = (key, title, unit, basis, x) => ({
    key, title, unit, basis,
    highlighted: key === hl,
    badge: key === hl ? (result.highlightTier ? 'Your order type' : 'Main price') : null,
    headline: peso(x.headline.rounded),
    value: x.headline.rounded,
    min: x.min.display,
    max: x.max.display,
    range: `Range ${pesoRange(x.min.display, x.max.display)}`,
    order: key === 'direct' || key === 'ecommerce',
    profitLabel: key === 'direct' || key === 'ecommerce' ? 'Net profit \u00b7 order' : 'Profit \u00b7 piece',
    marginValue: x.marginPct ? x.marginPct.display : null,
    profit: key === 'direct' || key === 'ecommerce' ? x.profit.perOrder.display : x.profit.perPiece.display,
    margin: x.marginPct ? marginPct(x.marginPct.display) : '—',
    marginLoss: x.marginPct ? Number(x.marginPct.display) < 0 : false,
    profitBasis: key === 'direct'
      ? `After ${peso(pk.direct.default)} packaging and ${peso(hardOrder)} hard cost${os > 1 ? ` (${count(os)} pcs)` : ''}.`
      : key === 'ecommerce'
        ? `After ${peso(x.platformFees.display)} platform fees, ${peso(pk.courier.default)} packaging and ${peso(hardOrder)} hard cost${os > 1 ? ` (${count(os)} pcs)` : ''}.`
        : null,
  });
  const cards = [
    tierCard('wholesale', 'Wholesale', 'per piece', `${markup(mk.wholesale.default)} markup (${markup(mk.wholesale.min)} \u2013 ${markup(mk.wholesale.max)})`, t.wholesale),
    tierCard('retail', 'Retail', 'per piece', `${markup(mk.retail.default)} markup (${markup(mk.retail.min)} \u2013 ${markup(mk.retail.max)})`, t.retail),
    tierCard('direct', 'Direct order', `order of ${count(os)}`, `Retail \u00d7 ${count(os)} + ${peso(pk.direct.default)} packaging`, t.direct),
    tierCard('ecommerce', 'E-commerce', `order of ${count(os)}`,
      `Retail \u00d7 ${count(os)} + ${peso(pk.courier.default)} packaging, ${settings.feeMethod === 'grossUp' ? 'grossed up for' : '+'} ${pct1(fees.commissionPct.default)} commission + ${pct1(fees.taxBufferPct.default)} tax buffer`, t.ecommerce),
  ];

  const used = result.inputsUsed;
  const rates = [...new Set(result.slots.map((s) => s.pricePerGram.display))];
  const totalGrams = form.slots.reduce((a, s) => a + Number(s.g), 0);
  const cb = result.cost.batch;
  const cp = result.cost.perPiece;
  const lines = [
    { label: 'Filament', basis: `${fmtGrams(totalGrams)} \u00d7 ${rates.length === 1 ? pesoRate(rates[0], 3, 'g') : 'each slot\u2019s \u20b1/g'}`, batch: cb.filament.display, piece: cp.filament.display },
    { label: 'Electricity', basis: `${used.powerWatts} W \u00d7 ${used.printHours.display} h \u00d7 ${pesoRate(used.tariffPerKWh, 2, 'kWh')}`, batch: cb.electricity.display, piece: cp.electricity.display },
    { label: 'Machine', basis: `${used.printHours.display} h \u00d7 ${pesoRate(used.depreciationPerHour, 2, 'h')}`, batch: cb.machine.display, piece: cp.machine.display },
    { label: 'Failed-print allowance', basis: `${used.allowancePct}% (Settings)`, batch: cb.allowance.display, piece: cp.allowance.display },
  ];
  const matNames = [...new Set(form.slots.map((s) => materials.find((m) => m.id === s.materialId)?.name).filter(Boolean))];
  const prepMin = Math.round(Number(details.prep || 0) * form.plates.length * 100) / 100;
  const meta = [plural(form.slots.length, 'slot'), matNames.join(', '), plural(form.plates.length, 'plate'),
    `Quantity ${count(details.qty)} per print`, `Order of ${count(os)}`].filter(Boolean).join(' \u00b7 ');
  return {
    title: details.name.trim() || 'Untitled quote',
    untitled: !details.name.trim(),
    itemName: details.name.trim(),
    meta,
    notes: details.notes.trim(),
    stats: [
      ['Batch hard cost', peso(cb.hardCost.display)],
      ['Per piece', peso(cp.hardCost.display)],
      ['Grams', fmtGrams(totalGrams)],
      ['Print hours', `${used.printHours.display} h`],
    ],
    // Highlighted card first on phones (CSS order), all four in reading order otherwise.
    cards,
    lines,
    total: { batch: cb.hardCost.display, piece: cp.hardCost.display },
    // Plain values for the exports (src/export: copy text, CSV, PDF).
    quantity: Number(details.qty),
    orderSize: os,
    grams: totalGrams.toFixed(2),
    printHours: used.printHours.display,
    engineVersion: result.engineVersion,
    footnote: `Print hours = ${String(form.time.v).trim()} + ${prepMin} min prep. Lines are rounded for display; totals use full precision.`,
  };
}

function priceCard(c) {
  return h('article', {
    class: `rounded-2xl border p-4 sm:p-5 flex flex-col gap-1 min-w-0 [container-type:inline-size] ${c.highlighted ? 'border-primary border-2 bg-[var(--brand-tint)] shadow-md order-first sm:order-none' : 'border-base-300 bg-base-100'}`,
    testid: `price-card-${c.key}`, attrs: { 'aria-label': `${c.title}, ${c.unit}` },
  },
  h('div', 'flex items-center justify-between gap-2 min-h-[1.5rem]',
    h('span', { class: 'text-xs font-semibold uppercase tracking-wide text-base-content/70', text: `${c.title} \u00b7 ${c.unit}` }),
    c.badge ? h('span', { class: 'badge badge-primary badge-sm whitespace-nowrap', text: c.badge, testid: 'price-badge' }) : null),
  fitHeadline(h('div', {
    // text-4xl, highlighted text-5xl from 1024 px, shrunk to fit long amounts (DEF-101)
    class: `price-fit ${c.highlighted ? '[--fit-cap:2.25rem] lg:[--fit-cap:3rem] text-primary' : '[--fit-cap:2.25rem]'} font-bold tabular-nums tracking-tight whitespace-nowrap`,
    testid: 'price-headline', text: c.headline,
  })),
  h('div', { class: 'text-sm text-base-content/70 tabular-nums', testid: 'price-range', text: c.range }),
  h('div', { class: 'text-sm text-base-content/70', testid: 'price-basis', text: c.basis }),
  h('div', 'mt-auto pt-3',
    h('div', 'border-t border-base-300 pt-3 grid grid-cols-2 gap-2 text-sm',
      h('div', '', h('div', { class: 'text-base-content/70', text: c.profitLabel }), money(c.profit, 'price-profit')),
      h('div', '', h('div', { class: 'text-base-content/70', text: 'Margin' }),
        h('div', { class: `text-base font-semibold tabular-nums whitespace-nowrap ${c.marginLoss ? 'text-error' : ''}`, testid: 'price-margin', text: c.margin }))),
    c.profitBasis ? h('div', { class: 'text-xs text-base-content/70 mt-1', testid: 'price-profit-basis', text: c.profitBasis }) : null));
}

function costBreakdown(vm) {
  const row = (label, basis, batch, piece, cls = '') => h('tr', cls,
    h('td', 'min-w-0', h('div', { text: label }), basis ? h('div', { class: 'text-sm text-base-content/70', text: basis }) : null),
    h('td', { class: 'text-right tabular-nums whitespace-nowrap', text: peso(batch) }),
    h('td', { class: 'text-right tabular-nums whitespace-nowrap', text: peso(piece) }));
  const item = (l) => h('li', 'py-2.5 border-b border-base-300 last:border-0',
    h('div', 'flex items-baseline justify-between gap-3', h('span', { class: 'font-medium', text: l.label }), h('span', { class: 'tabular-nums whitespace-nowrap', text: peso(l.batch) })),
    h('div', 'flex items-baseline justify-between gap-3 text-sm text-base-content/70',
      h('span', { class: 'min-w-0 [overflow-wrap:anywhere]', text: l.basis }), h('span', { class: 'tabular-nums whitespace-nowrap', text: `${peso(l.piece)} / pc` })));
  return h('div', { class: 'lg:col-span-5 xl:col-span-4 rounded-2xl border border-base-300 bg-base-100 p-4 sm:p-5 min-w-0', testid: 'cost-breakdown' },
    h('h2', { class: 'text-lg font-semibold mb-1', text: 'Hard cost' }),
    h('table', { class: 'table table-sm hidden sm:table', testid: 'cost-table' },
      h('thead', '', h('tr', 'text-sm text-base-content', h('th', { text: 'Cost' }), h('th', { class: 'text-right', text: 'Batch' }), h('th', { class: 'text-right', text: 'Per piece' }))),
      h('tbody', '', ...vm.lines.map((l) => row(l.label, l.basis, l.batch, l.piece)),
        row('Total hard cost', '', vm.total.batch, vm.total.piece, 'font-semibold border-t-2 border-base-300'))),
    h('ul', { class: 'sm:hidden', testid: 'cost-list' }, ...vm.lines.map(item),
      h('li', 'pt-3 mt-1 border-t-2 border-base-300 flex items-baseline justify-between gap-3 font-semibold',
        h('span', { text: 'Total hard cost' }),
        h('span', 'text-right tabular-nums', h('span', { class: 'block', text: peso(vm.total.batch) }),
          h('span', { class: 'block text-sm font-normal text-base-content/70', text: `${peso(vm.total.piece)} / pc` })))),
    h('p', { class: 'text-xs text-base-content/70 mt-2', text: vm.footnote }));
}

function resultView(vm) {
  return h('section', { class: 'step-in grid gap-4 lg:gap-6', testid: 'step-result' },
    h('div', 'flex flex-wrap items-end justify-between gap-x-6 gap-y-3',
      h('div', 'min-w-0 flex-1 basis-[22rem]',
        h('div', { class: 'text-xs font-semibold uppercase tracking-wide text-primary', text: 'Quote result' }),
        (() => { const t = heading(vm.title, 'text-2xl sm:text-3xl font-semibold line-clamp-2 break-words'); t.title = vm.title; t.dataset.testid = 'result-item-name'; return t; })(),
        h('p', { class: 'text-sm text-base-content/70 mt-1 break-words', testid: 'result-meta', text: vm.meta + (vm.notes ? ` \u00b7 Notes: ${vm.notes}` : '') })),
      h('dl', { class: 'grid grid-cols-2 sm:grid-cols-4 gap-2 w-full sm:w-auto shrink-0', testid: 'result-stats' },
        ...vm.stats.map(([a, b]) => h('div', 'rounded-xl border border-base-300 bg-base-100 px-3 py-2',
          h('dt', { class: 'text-xs sm:text-sm text-base-content/70 whitespace-nowrap', text: a }),
          h('dd', { class: 'text-lg sm:text-xl font-semibold tabular-nums whitespace-nowrap', text: b }))))),
    h('div', 'grid gap-4 lg:gap-6 lg:grid-cols-12 items-start',
      h('div', { class: 'lg:col-span-7 xl:col-span-8 grid gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-2', testid: 'price-cards' },
        h('h2', { class: 'sr-only', text: 'Prices' }), ...vm.cards.map(priceCard)),
      costBreakdown(vm)));
}

function errorView(errors) {
  return h('section', { class: 'step-in grid gap-3', testid: 'step-result' },
    heading('Couldn\u2019t price this quote'),
    h('div', { class: 'alert alert-error rounded-xl items-start grid-flow-col justify-items-start text-left', testid: 'alert-price-error', attrs: { role: 'alert' } },
      icon('err', 'w-5 h-5 shrink-0'),
      h('div', 'min-w-0', h('div', { class: 'font-semibold', text: 'Check the values or the Settings' }),
        h('ul', 'text-sm list-disc pl-4', ...errors.slice(0, 6).map((e) => h('li', { text: e.message }))))));
}

/** Step 4 view (async: reads the live settings, then prices with the engine). */
export function renderResult({ bar }) {
  const form = quoteSession.form;
  if (!form) return noQuoteView(bar);
  if (!checkReview(form).ok) return reviewBlockedView(bar);
  const d = quoteSession.details;
  if (!checkDetails(d, form.slots).ok) {
    setActionBar(bar, { left: [button('Back', { cls: 'btn btn-outline', testid: 'btn-back', onClick: () => go('details') })] });
    return h('section', { class: 'step-in flex flex-col items-start gap-3 rounded-2xl border border-base-300 bg-base-100 p-6', testid: 'details-incomplete' },
      heading('Finish the Details step first'),
      h('p', { class: 'text-base-content/70', text: 'Choose a material for every slot and enter the quantity and order size.' }),
      button('Go to Details', { cls: 'btn btn-primary', testid: 'btn-go-details', onClick: () => go('details') }));
  }

  const back = () => button('Back', { cls: 'btn btn-outline', testid: 'btn-back', onClick: () => go('details') });
  setActionBar(bar, { left: [back()] });
  const holder = h('div', { class: 'contents', testid: 'view-result' },
    h('div', { class: 'flex items-center gap-2 py-6 text-base-content/70', attrs: { role: 'status' } },
      h('span', { class: 'loading loading-spinner loading-sm', attrs: { 'aria-hidden': 'true' } }), heading('Pricing…', 'text-base font-normal')));
  loadQuoteSettings().then(({ settings, fromDefaults }) => {
    const out = priceQuote(form, d, settings);
    if (!out.ok) {
      log.warn('quote', 'Quote could not be priced', { codes: out.errors.map((e) => e.code) });
      holder.replaceChildren(errorView(out.errors));
      return;
    }
    const vm = resultViewModel(out.result, out.settings, { form, details: { ...d, orderSize: out.input.orderSize }, materials: settings.materials });
    log.info('quote', 'Quote priced', {
      engine: out.result.engineVersion, batch: out.result.cost.batch.hardCost.display,
      retail: out.result.tiers.retail.headline.rounded,
    });
    const focused = document.activeElement === document.querySelector('#main h1');
    const view = resultView(vm);
    // PR #7 review: Result is where people quote from, so repeat the default-prices warning here.
    if (fromDefaults) view.prepend(defaultsAlert());
    holder.replaceChildren(view);
    if (focused) holder.querySelector('h1')?.focus();
    const draft = () => buildQuoteDraft({ form, details: d, extraction: quoteSession.extraction, out, storageSettings: settings });
    setActionBar(bar, { left: [back()], right: resultActions(vm, { draft, fromDefaults }) });
  });
  return holder;
}

function defaultsAlert() {
  return h('div', { class: 'alert alert-warning rounded-xl py-2 text-sm items-start grid-flow-col justify-items-start text-left', testid: 'alert-defaults', attrs: { role: 'alert' } },
    icon('warn', 'w-5 h-5 shrink-0'),
    h('span', { text: 'Saved settings could not be opened. These prices use the default materials and prices.' }));
}

// ---- Result actions (FE-004, REQ-039; DESIGN_SPEC §11.5 action bar).

/** Disables a button and shows a spinner while `work` runs (its own request only). */
async function busyWhile(btn, work) {
  if (btn.disabled) return;
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  const spin = h('span', { class: 'loading loading-spinner loading-xs', attrs: { 'aria-hidden': 'true' } });
  btn.prepend(spin);
  try {
    await work();
  } finally {
    spin.remove();
    btn.removeAttribute('aria-busy');
    btn.disabled = false;
  }
}

function failed(title, text) {
  Popup.fire({ icon: 'error', titleText: title, text });
}

export async function copyPrices(vm) {
  const text = copyText(vm);
  if (await copyToClipboard(text)) {
    log.info('export', 'Prices copied');
    toast('Prices copied');
    return;
  }
  // Last resort: show the text so it can be copied by hand.
  log.warn('export', 'Clipboard not available; showing the text to copy');
  Popup.fire({ icon: 'info', titleText: 'Copy the prices', text: 'Your browser blocked copying. Select the text and copy it.', input: 'textarea', inputValue: text, inputAttributes: { readonly: 'readonly', 'aria-label': 'Prices to copy' } });
}

async function exportPdf(vm) {
  const now = new Date();
  const name = exportFileName(vm.itemName, 'pdf', now);
  try {
    const { quotePdfBlob } = await import('../../export/pdf.js');
    downloadBlob(quotePdfBlob(vm, { now }), name);
  } catch (e) {
    log.error('export', 'PDF export failed', { message: e?.message ?? String(e) });
    failed("Couldn't make the PDF", 'Try again. If it keeps failing, export the CSV instead.');
    return;
  }
  log.info('export', 'PDF exported');
  toast('PDF exported', { text: name });
}

function exportCsv(vm) {
  const now = new Date();
  const name = exportFileName(vm.itemName, 'csv', now);
  downloadBlob(new Blob([buildCsv(vm, { now })], { type: 'text/csv;charset=utf-8' }), name);
  log.info('export', 'CSV exported');
  toast('CSV exported', { text: name });
}

async function saveQuote({ draft, fromDefaults }, btn) {
  if (fromDefaults) {
    failed("Couldn't save this quote", 'Saved settings could not be opened, so History is not available in this browser right now. Export a PDF or CSV instead.');
    return;
  }
  const st = await openStorage();
  if (!st) {
    failed("Couldn't save this quote", 'This browser is blocking site storage. Export a PDF or CSV instead.');
    return;
  }
  let r;
  try {
    r = await st.saveQuote(draft());
  } catch (e) {
    log.error('storage', 'Quote could not be saved', { message: e?.message ?? String(e) });
    failed("Couldn't save this quote", e?.message ?? 'Try again.');
    return;
  }
  if (!r.ok) {
    log.error('storage', 'Quote rejected by storage', { errors: r.errors.slice(0, 5) });
    failed("Couldn't save this quote", `${r.errors[0]?.path ?? 'quote'} ${r.errors[0]?.message ?? 'is not valid'}.`);
    return;
  }
  quoteSession.markSaved();
  log.info('storage', 'Quote saved', { id: r.id });
  setSaved(btn);
  toast('Quote saved to History');
}

function setSaved(btn) {
  btn.replaceChildren(icon('ok'), 'Saved');
  btn.disabled = true;
  btn.title = 'Saved to History. Change the quote to save it again.';
}

/** Action bar buttons: Copy prices · Export PDF · Export CSV · Save quote (phones: ⋯ More menu). */
export function resultActions(vm, ctx) {
  const run = (fn) => (e) => { const b = e.currentTarget; busyWhile(b, () => fn(b)); };
  const copy = run(() => copyPrices(vm));
  const pdf = run(() => exportPdf(vm));
  const csv = run(() => exportCsv(vm));
  const closeMenu = () => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); };
  const item = (label, testid, fn) => h('li', '', button(label, { cls: 'min-h-11', testid, onClick: (e) => { fn(e); closeMenu(); } }));
  const more = h('div', 'dropdown dropdown-top dropdown-end sm:hidden',
    h('div', { class: 'btn btn-outline btn-square', testid: 'btn-more', tabIndex: 0, attrs: { role: 'button', 'aria-label': 'More actions', 'aria-haspopup': 'menu' } }, '⋯'),
    h('ul', { class: 'dropdown-content menu bg-base-100 rounded-box border border-base-300 shadow-lg w-52 p-2 mb-2 z-30', tabIndex: 0 },
      item('Copy prices', 'menu-copy', copy), item('Export PDF', 'menu-export-pdf', pdf), item('Export CSV', 'menu-export-csv', csv)));
  const save = button('Save quote', { cls: 'btn btn-primary max-sm:flex-1', testid: 'btn-save', onClick: (e) => { const b = e.currentTarget; busyWhile(b, () => saveQuote(ctx, b)).then(() => { if (quoteSession.saved) setSaved(b); }); } });
  if (quoteSession.saved) setSaved(save);
  return [
    more,
    button('Copy prices', { cls: 'btn btn-ghost hidden sm:inline-flex', testid: 'btn-copy', onClick: copy }),
    button('Export PDF', { cls: 'btn btn-outline hidden sm:inline-flex', testid: 'btn-export-pdf', onClick: pdf }),
    button('Export CSV', { cls: 'btn btn-outline hidden sm:inline-flex', testid: 'btn-export-csv', onClick: csv }),
    save,
  ];
}
