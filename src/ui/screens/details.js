// Step 3 — Details (UX-002 §11.4, REQ-012–015, 032): material per slot (remembers the last one
// per slot number), per-slot refill toggle, quantity, order size, extra prep, order type,
// item name and notes. Quantity and order size reject 0, decimals and blanks (REQ-013).
import { quoteSession } from '../../app/quote-session.js';
import { loadQuoteSettings } from '../../app/quote-settings.js';
import {
  checkReview, checkDetails, detailsBarMessage, applySlotMemory, effectiveRefill, slotPricePerKg, ITEM_NAME_MAX, NOTES_MAX,
} from '../../app/quote-model.js';
import { log } from '../../log/index.js';
import { h, icon, heading } from '../dom.js';
import { setActionBar, button } from '../components/action-bar.js';
import { paintField } from '../components/fields.js';
import { pesoRate, grams as fmtGrams } from '../format.js';
import { noQuoteView } from './review.js';

const go = (path) => { window.location.hash = `#/${path}`; };
const ORDER_TYPES = [[null, 'Not set'], ['direct', 'Direct / local'], ['courier', 'Courier / e-commerce']];
const kg = (x) => new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 }).format(Number(x));

/** Guard used by Details and Result: Review must be complete first. */
export function reviewBlockedView(bar) {
  setActionBar(bar, { left: [button('Back', { cls: 'btn btn-outline', testid: 'btn-back', onClick: () => go('review') })] });
  return h('section', { class: 'step-in flex flex-col items-start gap-3 rounded-2xl border border-base-300 bg-base-100 p-6', testid: 'review-incomplete' },
    heading('Finish the Review step first'),
    h('p', { class: 'text-base-content/70', text: 'Some values on the Review step are missing or not valid.' }),
    button('Go to Review', { cls: 'btn btn-primary', testid: 'btn-go-review', onClick: () => go('review') }));
}

function numberField({ label, value, help, testid, mode = 'numeric', onInput }) {
  const id = `d-${testid}`;
  const input = h('input', {
    id, value, class: 'input input-bordered w-full text-right tabular-nums border-base-content/50', testid,
    attrs: { inputmode: mode, autocomplete: 'off', 'aria-describedby': `${id}-h` },
    on: { input: (e) => onInput(e.target.value) },
  });
  const helpEl = h('div', { class: 'mt-1 text-sm text-base-content/70', text: help });
  const helper = h('div', { id: `${id}-h` }, helpEl);
  const root = h('div', 'min-w-0',
    h('label', { class: 'flex items-end xl:min-h-[2.5rem] text-sm font-medium mb-1', attrs: { for: id }, text: label }), input, helper);
  return { root, input, helper, helpEl, box: input };
}

/** Step 3 view (async: reads settings and slot memory from storage). */
export function renderDetails({ bar }) {
  const form = quoteSession.form;
  if (!form) return noQuoteView(bar);
  if (!checkReview(form).ok) return reviewBlockedView(bar);
  const d = quoteSession.details;

  const root = h('section', { class: 'step-in grid gap-4 lg:gap-6 lg:grid-cols-12 items-start', testid: 'step-details' });
  const matCard = h('div', 'lg:col-span-7 rounded-2xl border border-base-300 bg-base-100 p-4 sm:p-5',
    heading('Details'),
    h('h2', { class: 'text-lg font-semibold mt-3', text: 'Material per slot' }),
    h('p', 'text-sm text-base-content/70', 'Turn on ', h('b', { class: 'font-medium', text: 'Use refill price' }), ' for a slot loaded from a refill.'));
  const rowsBox = h('div', { class: 'grid', testid: 'material-rows' },
    h('div', 'flex items-center gap-2 py-6 text-base-content/70', h('span', { class: 'loading loading-spinner loading-sm', attrs: { 'aria-hidden': 'true' } }), 'Loading materials…'));
  matCard.append(rowsBox);

  // ---- Order card
  const fields = {};
  fields.qty = numberField({ label: 'Quantity per print', value: d.qty, help: 'Pieces from the whole print, all plates.', testid: 'input-quantity', onInput: (v) => { d.qty = v; paint(); } });
  fields.os = numberField({ label: 'Order size', value: d.os, help: 'Pieces the customer orders.', testid: 'input-order-size', onInput: (v) => { d.os = v; paint(); } });
  fields.prep = numberField({ label: 'Extra prep minutes per plate', value: d.prep, help: '', testid: 'input-extra-prep', mode: 'decimal', onInput: (v) => { d.prep = v; paint(); } });

  const otButtons = ORDER_TYPES.map(([v, l]) => h('button', {
    type: 'button', class: 'join-item btn flex-1 px-2', dataset: { ot: String(v) }, text: l,
    attrs: { role: 'radio' },
    on: {
      click: () => { d.orderType = v; paintOrderType(); },
      keydown: (e) => {
        const i = ORDER_TYPES.findIndex(([x]) => x === v);
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const j = (i + step + ORDER_TYPES.length) % ORDER_TYPES.length;
        d.orderType = ORDER_TYPES[j][0];
        paintOrderType();
        otButtons[j].focus();
      },
    },
  }));
  function paintOrderType() {
    otButtons.forEach((b, i) => {
      const on = ORDER_TYPES[i][0] === d.orderType;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      b.classList.toggle('btn-active', on);
      b.classList.toggle('btn-primary', on);
      b.classList.toggle('btn-outline', !on);
      b.classList.toggle('border-base-content/50', !on);
    });
  }
  paintOrderType();

  const counter = h('span', { class: 'tabular-nums', testid: 'item-name-count' });
  const nameInput = h('input', {
    id: 'd-name', class: 'input input-bordered w-full border-base-content/50', value: d.name, placeholder: 'e.g. Dragon keychain',
    maxLength: ITEM_NAME_MAX, testid: 'input-item-name', attrs: { autocomplete: 'off' },
    on: { input: (e) => { d.name = e.target.value; counter.textContent = `${d.name.length}/${ITEM_NAME_MAX}`; } },
  });
  counter.textContent = `${d.name.length}/${ITEM_NAME_MAX}`;
  const notes = h('textarea', {
    id: 'd-notes', rows: 2, class: 'textarea textarea-bordered w-full border-base-content/50 text-base', value: d.notes,
    placeholder: 'e.g. Customer wants pickup on Friday', maxLength: NOTES_MAX, testid: 'input-notes',
    on: { input: (e) => { d.notes = e.target.value; } },
  });

  const orderCard = h('div', 'lg:col-span-5 rounded-2xl border border-base-300 bg-base-100 p-4 sm:p-5 grid gap-4',
    h('h2', { class: 'text-lg font-semibold', text: 'Order' }),
    h('div', 'grid gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3',
      fields.qty.root, fields.os.root, fields.prep.root,
      h('div', 'min-w-0 sm:col-span-3 lg:col-span-1 xl:col-span-3',
        h('div', { class: 'block text-sm font-medium mb-1', id: 'ot-label' }, 'Order type ', h('span', { class: 'font-normal text-base-content/70', text: '(optional)' })),
        h('div', { class: 'join join-vertical sm:join-horizontal w-full', testid: 'order-type', attrs: { role: 'radiogroup', 'aria-labelledby': 'ot-label' } }, ...otButtons),
        h('div', { class: 'mt-1 text-sm text-base-content/70', text: 'Highlights the matching price.' }))),
    h('div', '',
      h('label', { class: 'block text-sm font-medium mb-1', attrs: { for: 'd-name' } }, 'Item name ', h('span', { class: 'font-normal text-base-content/70', text: '(optional)' })),
      nameInput,
      h('div', 'mt-1 text-sm text-base-content/70 flex justify-between gap-2', h('span', { text: 'Shown on the result, PDF and History.' }), counter)),
    h('div', '',
      h('label', { class: 'block text-sm font-medium mb-1', attrs: { for: 'd-notes' } }, 'Notes ', h('span', { class: 'font-normal text-base-content/70', text: '(optional)' })),
      notes));

  root.append(matCard, orderCard);

  const next = button('See prices', {
    cls: 'btn btn-primary max-sm:flex-1', testid: 'btn-next',
    onClick: () => { if (materials && checkDetails(d, form.slots, materialIds()).ok) go('result'); },
  });
  const barApi = setActionBar(bar, {
    left: [button('Back', { cls: 'btn btn-outline', testid: 'btn-back', onClick: () => go('review') })],
    right: [next], withMessage: true,
  });

  let materials = null;
  const materialIds = () => (materials ?? []).map((m) => m.id);
  const matFields = [];

  function paint() {
    const r = checkDetails(d, form.slots, materials ? materialIds() : null);
    for (const k of ['qty', 'os', 'prep']) {
      const f = fields[k];
      paintField(f, { error: r.errors[k] ?? null });
      if (!r.errors[k]) f.helper.replaceChildren(f.helpEl);
    }
    const prep = Number(d.prep || 0);
    const n = form.plates.length;
    fields.prep.helpEl.textContent = `\u00d7 ${n} plate${n > 1 ? 's' : ''} = ${Number.isFinite(prep) ? Math.round(prep * n * 100) / 100 : 0} min added to print time.`;
    matFields.forEach((mf, i) => mf.paint(r.errors[`mat${i}`] ?? null));
    const ready = materials !== null && r.ok;
    next.disabled = !ready;
    next.classList.toggle('btn-disabled', !ready);
    barApi.setMessage(materials === null ? null : detailsBarMessage(r));
  }

  function materialRow(s, i) {
    const select = h('select', {
      id: `d-mat-${i}`, class: 'select select-bordered w-full border-base-content/50', testid: `material-select-${i}`,
      attrs: { 'aria-describedby': `d-mat-${i}-h` },
    },
    h('option', { value: '', text: 'Choose a material…', disabled: true, selected: s.materialId === null }),
    ...materials.map((m) => h('option', { value: String(m.id), text: `${m.name} — ₱${kg(m.spoolPricePerKg)}/kg`, selected: m.id === s.materialId, title: m.name })));
    const hint = h('div', { id: `d-mat-${i}-h`, class: 'text-xs text-base-content/70 mt-0.5' });
    const toggle = h('input', { type: 'checkbox', class: 'toggle toggle-primary', testid: `refill-toggle-${i}` });
    const refillText = h('span', 'block text-xs text-base-content/70');
    const refillLabel = h('label', { class: 'min-h-11 flex items-center gap-3', testid: `refill-label-${i}` },
      toggle, h('span', 'text-sm leading-tight', 'Use refill price', refillText));
    const ratePhone = h('div', { class: 'col-span-4 sm:hidden text-right text-sm tabular-nums whitespace-nowrap font-medium', attrs: { 'aria-hidden': 'true' } });
    const rateWide = h('div', { class: 'hidden sm:block sm:col-span-2 text-right text-sm tabular-nums whitespace-nowrap', testid: `material-rate-${i}` });

    const refresh = () => {
      const m = materials.find((x) => x.id === s.materialId) ?? null;
      const hasRefill = Boolean(m) && m.refillPricePerKg !== null && m.refillPricePerKg !== undefined;
      toggle.disabled = !hasRefill;
      toggle.checked = effectiveRefill(s, m);
      refillLabel.classList.toggle('cursor-pointer', hasRefill);
      refillLabel.classList.toggle('opacity-60', !hasRefill);
      refillLabel.classList.toggle('cursor-not-allowed', !hasRefill);
      refillText.textContent = !m ? 'Choose a material first' : hasRefill ? `Refill ₱${kg(m.refillPricePerKg)}/kg` : 'No refill price set';
      const perKg = slotPricePerKg(s, m);
      const rate = perKg === null ? '—' : pesoRate(perKg / 1000, 3, 'g');
      ratePhone.textContent = rate;
      rateWide.textContent = rate;
      select.title = m?.name ?? '';
    };
    select.addEventListener('change', () => {
      s.materialId = Number(select.value);
      s.useRefill = null; // new material → its own refill default
      s.remembered = false;
      quoteSession.rememberMaterial(s.n, s.materialId);
      log.debug('quote', `Slot ${s.n} material set`);
      refresh();
      paint();
    });
    toggle.addEventListener('change', () => { s.useRefill = toggle.checked; refresh(); });
    refresh();

    matFields.push({
      paint(error) {
        select.classList.toggle('select-error', Boolean(error));
        select.classList.toggle('border-base-content/50', !error);
        if (error) select.setAttribute('aria-invalid', 'true'); else select.removeAttribute('aria-invalid');
        hint.replaceChildren(...(error
          ? [h('span', 'flex items-center gap-1 text-sm text-error', icon('err'), h('span', { text: error }))]
          : [s.remembered ? `Last used for slot ${s.n}` : `Filament in slot ${s.n}`]));
      },
    });

    return h('div', { class: 'grid grid-cols-12 gap-x-3 gap-y-2 items-center py-3 border-b border-base-300 last:border-0', testid: `material-row-${i}` },
      h('div', 'col-span-8 sm:col-span-2', h('div', { class: 'font-medium', text: `Slot ${s.n}` }),
        h('div', { class: 'text-sm text-base-content/70 tabular-nums whitespace-nowrap', text: fmtGrams(s.g) })),
      ratePhone,
      h('div', 'col-span-12 sm:col-span-5 min-w-0', h('label', { class: 'sr-only', attrs: { for: `d-mat-${i}` }, text: `Material for slot ${s.n}` }), select, hint),
      h('div', 'col-span-12 sm:col-span-3', refillLabel),
      rateWide);
  }

  paint();
  loadQuoteSettings().then(({ settings, memory, fromDefaults }) => {
    materials = settings.materials;
    // Session picks win over saved memory (the user chose them in this tab).
    applySlotMemory(form.slots, { ...memory, ...quoteSession.memory }, materialIds());
    rowsBox.replaceChildren(...form.slots.map(materialRow));
    if (fromDefaults) {
      rowsBox.prepend(h('div', { class: 'alert alert-warning rounded-xl py-2 my-2 text-sm', attrs: { role: 'alert' }, text: 'Saved settings could not be opened. Using the default materials and prices.' }));
    }
    paint();
  });
  return root;
}
