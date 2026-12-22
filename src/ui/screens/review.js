// Step 2 — Review (UX-002 §11.3, REQ-006/009/010/011): thumbnail, editable slot grams and plate
// times, total time, REQ-009 mismatch warning (recomputed on every edit), highlighted blanks,
// add/remove slots and plates. Nothing is priced here.
import { quoteSession } from '../../app/quote-session.js';
import { checkReview, reviewBarMessage, newSlot, nextSlotNumber, MESSAGES } from '../../app/quote-model.js';
import { parseDuration } from '../../engine/index.js';
import { log } from '../../log/index.js';
import { h, icon, heading } from '../dom.js';
import { setActionBar, button } from '../components/action-bar.js';
import { unitField, paintField } from '../components/fields.js';

const go = (path) => { window.location.hash = `#/${path}`; };
const g2 = (x) => Number(x).toFixed(2);

/** Empty state when there is no quote in progress (direct link, reload). */
export function noQuoteView(bar, title = 'No quote in progress', text = 'Add a slicer screenshot or type the values to start a quote.') {
  setActionBar(bar, {});
  return h('section', { class: 'step-in flex flex-col items-start gap-3 rounded-2xl border border-base-300 bg-base-100 p-6', testid: 'no-quote' },
    heading(title),
    h('p', { class: 'text-base-content/70', text }),
    button('Start a new quote', { cls: 'btn btn-primary', testid: 'btn-start', onClick: () => go('new') }));
}

function thumbnail(form, image) {
  if (form.source === 'manual' || !image) {
    return h('div', { class: 'rounded-2xl border border-dashed border-base-content/50 bg-base-100 p-6 flex flex-col items-center justify-center gap-2 text-center min-h-[160px]', testid: 'review-thumbnail' },
      h('span', 'text-base-content/70', icon('img', 'w-10 h-10', 1.5)),
      h('div', { class: 'font-medium', text: 'No screenshot' }),
      h('p', { class: 'text-sm text-base-content/70', text: form.source === 'manual' ? "You're typing the values by hand." : 'The screenshot is no longer available.' }),
      button('Add a screenshot', { cls: 'btn btn-sm btn-outline', testid: 'btn-add-screenshot', onClick: () => go('new') }));
  }
  const cropped = form.notes.some((n) => /ends early/i.test(n));
  const dialogImg = h('img', { src: image.url, alt: `Slicer screenshot ${image.name}`, class: 'max-w-none' });
  const dialog = h('dialog', { class: 'modal', testid: 'zoom-dialog', attrs: { 'aria-label': `Screenshot ${image.name}` } },
    h('div', 'modal-box max-w-[95vw] w-auto p-3 sm:p-4',
      h('div', 'flex items-center justify-between gap-2 mb-2',
        h('div', { class: 'font-medium [overflow-wrap:anywhere] line-clamp-2', text: image.name }),
        button(icon('x', 'w-5 h-5'), { cls: 'btn btn-ghost btn-square min-h-11 h-11 w-11', testid: 'zoom-close', attrs: { 'aria-label': 'Close', title: 'Close' }, onClick: () => dialog.close() })),
      h('div', 'overflow-auto max-h-[80vh] bg-[#2b2b2b] rounded-lg', dialogImg)),
    h('form', { class: 'modal-backdrop', method: 'dialog' }, h('button', { type: 'submit', text: 'close' })));
  const zoomBtn = h('button', {
    type: 'button', testid: 'btn-zoom', attrs: { 'aria-label': 'Zoom the screenshot' },
    class: `relative block w-full rounded-lg overflow-hidden border border-base-300 bg-[#2b2b2b] cursor-zoom-in focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${cropped ? 'max-h-[200px]' : 'max-h-[220px] sm:max-h-[320px] lg:max-h-[560px]'}`,
    on: { click: () => { if (dialog.isConnected) dialog.showModal(); } },
  },
  h('img', { src: image.url, alt: `Slicer screenshot ${image.name}`, class: `w-full h-full object-contain object-top ${form.banner === 'failed' ? 'blur-[2px]' : ''}` }),
  h('span', 'absolute bottom-2 right-2 badge bg-base-100/90 border-base-300 gap-1 text-base-content', icon('zoom'),
    h('span', { class: 'lg:hidden', text: 'Tap to zoom' }), h('span', { class: 'hidden lg:inline', text: 'Zoom' })));
  return h('figure', { class: 'rounded-2xl border border-base-300 bg-base-100 p-3 flex flex-col gap-2', testid: 'review-thumbnail' },
    zoomBtn,
    h('figcaption', 'text-sm',
      h('div', { class: 'font-medium [overflow-wrap:anywhere] line-clamp-2', title: image.name, text: image.name }),
      h('div', { class: 'text-base-content/70', text: cropped ? 'Image ends early: the time section is missing.' : 'Read on this device — never uploaded.' })),
    dialog);
}

const addButton = (label, testid, onClick, extra = '') => h('button', {
  type: 'button', testid, on: { click: onClick },
  class: `rounded-xl border border-dashed border-base-content/50 min-h-[3rem] flex items-center justify-center gap-1 text-sm font-medium text-primary hover:bg-[var(--brand-tint)] hover:border-primary transition-colors ${extra}`,
}, icon('plus'), label);

/** Step 2 view. */
export function renderReview({ bar }) {
  const form = quoteSession.form;
  if (!form) return noQuoteView(bar);

  const root = h('section', { class: 'step-in', testid: 'step-review' });
  const banners = h('div', { class: 'grid gap-2 empty:hidden mb-4', testid: 'review-banners' });
  const fields = { slotN: [], slotG: [], plates: [], total: null, time: null };
  let barApi = null;
  // Structure changes (add/remove slot or plate) rebuild the view; focus goes to a sensible field.
  const rebuild = (focusTestid) => {
    const fresh = renderReview({ bar });
    root.replaceWith(fresh);
    fresh.querySelector(`[data-testid="${focusTestid}"]`)?.focus();
  };

  // ---- Filament per slot
  const slotCells = form.slots.map((s, i) => {
    const numInput = h('input', {
      class: 'input input-bordered input-sm w-16 text-right tabular-nums border-base-content/50', value: s.n,
      testid: `slot-number-${i}`, attrs: { inputmode: 'numeric', 'aria-label': `Slot number (row ${i + 1})`, autocomplete: 'off' },
      on: { input: (e) => { s.n = e.target.value; paint(); } },
    });
    const numErr = h('div', 'empty:hidden');
    fields.slotN.push({ input: numInput, box: numInput, helper: numErr });
    const remove = form.slots.length > 1 ? button(icon('x'), {
      cls: 'btn btn-ghost btn-sm btn-square ml-auto', testid: `btn-remove-slot-${i}`,
      attrs: { 'aria-label': `Remove slot ${s.n || i + 1}`, title: 'Remove slot' },
      onClick: () => { form.slots.splice(i, 1); log.debug('quote', 'Slot removed'); rebuild('btn-add-slot'); },
    }) : null;
    const grams = unitField({
      label: `Slot ${s.n || i + 1} grams`, hideLabel: true, value: s.g, unit: 'g', placeholder: 'e.g. 66.29', testid: `slot-grams-${i}`,
      onInput: (v) => { s.g = v; paint(); }, onChange: () => { s.c = null; paint(); },
    });
    fields.slotG.push(grams);
    return h('div', { class: 'rounded-xl border border-base-300 p-2 min-w-0', testid: `slot-row-${i}` },
      h('div', 'flex items-center gap-2 mb-1', h('span', { class: 'text-sm font-medium', text: 'Slot' }), numInput, remove),
      grams.root, numErr);
  });
  const slotsFs = h('fieldset', 'grid gap-2',
    h('legend', 'text-lg font-semibold mb-1', 'Filament per slot ',
      h('span', 'block sm:inline text-sm font-normal text-base-content/70', h('span', { class: 'hidden sm:inline', text: '· ' }), 'grams from the Total column, slot numbers as in the slicer')),
    h('div', 'grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(140px,1fr))]', ...slotCells,
      addButton('Add slot', 'btn-add-slot', () => { form.slots.push(newSlot(nextSlotNumber(form.slots))); rebuild(`slot-grams-${form.slots.length - 1}`); }, 'min-h-[96px]')));

  // ---- Total grams + breakdown
  const checkGrams = h('div', { class: 'mt-1 empty:hidden', testid: 'check-grams' });
  fields.total = unitField({
    label: 'Total grams ', labelExtra: h('span', { class: 'font-normal text-base-content/70', text: '(Total row)' }),
    value: form.total.v, unit: 'g', placeholder: 'e.g. 202.94', testid: 'total-grams',
    onInput: (v) => { form.total.v = v; paint(); }, onChange: () => { form.total.c = null; paint(); },
  });
  fields.total.root.append(checkGrams);
  const bdLabels = [['model', 'Model'], ['support', 'Support'], ['purged', 'Purged'], ['tower', 'Tower']];
  const breakdown = h('div', 'md:col-span-8 xl:col-span-9 min-w-0',
    h('div', 'text-sm font-medium mb-1', 'Breakdown ', h('span', { class: 'font-normal text-base-content/70', text: '· shown only, not used in the price' })),
    h('dl', { class: 'grid grid-cols-2 sm:grid-cols-4 gap-2', testid: 'breakdown' },
      ...bdLabels.map(([k, l]) => {
        const check = (form.breakdownCheck ?? []).includes(k);
        return h('div', { class: `rounded-lg px-3 py-2 ${check ? 'bg-warning/15 border border-warning' : 'bg-base-200'}`, testid: `breakdown-${k}` },
          h('dt', { class: 'text-xs font-medium uppercase tracking-wide text-base-content/70', text: l }),
          form.breakdown?.[k] != null
            ? h('dd', { class: 'tabular-nums whitespace-nowrap', text: `${form.breakdown[k]} g` })
            : h('dd', { class: 'text-base-content/70', text: '—' }),
          check ? h('dd', {}, h('span', { class: 'badge badge-warning badge-sm whitespace-nowrap', text: 'Check this value' })) : null);
      })));

  // ---- Print time
  const plateCells = form.plates.map((p, i) => {
    const remove = form.plates.length > 1 ? button(icon('x'), {
      cls: 'btn btn-ghost btn-sm btn-square', testid: `btn-remove-plate-${i}`,
      attrs: { 'aria-label': `Remove plate ${i + 1}`, title: 'Remove plate' },
      onClick: () => { form.plates.splice(i, 1); rebuild('btn-add-plate'); },
    }) : null;
    const f = unitField({
      label: `Plate ${i + 1}`, value: p.v, unit: null, placeholder: 'e.g. 4h15m', mode: 'text', testid: `plate-time-${i}`,
      onInput: (v) => { p.v = v; paint(); }, onChange: () => { p.c = null; paint(); },
    });
    // label and remove button share one row
    const lab = f.root.firstChild;
    lab.classList.remove('mb-1');
    f.root.prepend(h('div', 'flex items-center justify-between min-h-[2rem] mb-1', lab, remove));
    fields.plates.push(f);
    return h('div', { class: 'min-w-0', testid: `plate-row-${i}` }, f.root);
  });
  fields.time = unitField({
    label: 'Total time', value: form.time.v, unit: '', placeholder: 'e.g. 8h25m', mode: 'text', testid: 'total-time',
    onInput: (v) => { form.time.v = v; paint(); }, onChange: () => { form.time.c = null; paint(); },
  });
  const checkTime = h('div', { class: 'empty:hidden', testid: 'check-time' });
  const timeFs = h('fieldset', 'grid gap-2',
    h('legend', 'text-lg font-semibold mb-1', 'Print time ',
      h('span', 'block sm:inline text-sm font-normal text-base-content/70', h('span', { class: 'hidden sm:inline', text: '· ' }), 'format 4h15m, 45m, 1d2h5m')),
    h('div', 'grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(140px,1fr))] items-end', ...plateCells,
      addButton('Add plate', 'btn-add-plate', () => { form.plates.push({ v: '', c: null }); rebuild(`plate-time-${form.plates.length - 1}`); }),
      h('div', 'min-w-0 [grid-column:1/-1] sm:[grid-column:span_2/span_2]', fields.time.root)),
    checkTime);

  const card = h('div', 'lg:col-span-8 rounded-2xl border border-base-300 bg-base-100 p-4 sm:p-5 grid gap-5',
    h('div', 'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1', heading('Review the values'),
      h('p', { class: 'text-sm text-base-content/70', text: 'Every value can be edited. Nothing is priced until you tap Next.' })),
    slotsFs,
    h('div', 'grid gap-3 md:grid-cols-12 items-start', h('div', 'md:col-span-4 xl:col-span-3', fields.total.root), breakdown),
    timeFs);

  root.append(banners, h('div', 'grid gap-4 lg:gap-6 lg:grid-cols-12 items-start',
    h('div', 'lg:col-span-4 lg:sticky lg:top-4', thumbnail(form, quoteSession.image)), card));

  const next = button('Next: Details', {
    cls: 'btn btn-primary max-sm:flex-1', testid: 'btn-next',
    onClick: () => { if (checkReview(form).ok) go('details'); },
  });
  barApi = setActionBar(bar, {
    left: [button('Back', { cls: 'btn btn-outline', testid: 'btn-back', onClick: () => go('new') })],
    right: [next], withMessage: true,
  });

  function checkLine(target, c, badText) {
    if (!c) { target.replaceChildren(); return; }
    target.replaceChildren(c.pass
      ? h('div', 'flex items-start gap-1 text-sm text-success', icon('ok'), h('span', { text: c.message.replace(/\.$/, '') }))
      : h('div', 'flex flex-wrap items-start gap-x-2 gap-y-1 text-sm font-medium',
        h('span', { class: 'badge badge-warning badge-sm gap-1 whitespace-nowrap shrink-0', text: 'Doesn\u2019t add up' }),
        h('span', { class: 'text-base-content/70', text: badText })));
  }

  function paint() {
    const r = checkReview(form);
    const blank = form.source === 'manual' ? 'Type a value.' : MESSAGES.notRead;
    const err = (k) => (r.errors[k] === MESSAGES.notRead ? blank : r.errors[k] ?? null);
    form.slots.forEach((s, i) => {
      const nf = fields.slotN[i];
      const ne = r.errors[`slotN${i}`];
      nf.input.classList.toggle('input-error', Boolean(ne));
      nf.input.classList.toggle('border-base-content/50', !ne);
      if (ne) nf.input.setAttribute('aria-invalid', 'true'); else nf.input.removeAttribute('aria-invalid');
      nf.helper.replaceChildren(...(ne ? [h('div', 'mt-1 text-sm text-error flex items-center gap-1', icon('err'), h('span', { text: ne }))] : []));
      paintField(fields.slotG[i], { error: err(`slotG${i}`), conf: s.c });
    });
    paintField(fields.total, { error: err('total'), conf: form.total.c, amber: Boolean(r.grams && !r.grams.pass) });
    form.plates.forEach((p, i) => paintField(fields.plates[i], { error: err(`plate${i}`), conf: p.c, amber: Boolean(r.time && !r.time.pass) }));
    paintField(fields.time, { error: err('time'), conf: form.time.c, amber: Boolean(r.time && !r.time.pass) });
    const th = parseDuration(form.time.v);
    fields.time.unit.textContent = th.ok ? `= ${th.display} h` : '';

    checkLine(checkGrams, r.grams, r.grams ? `Slots ${g2(r.grams.sum)}\u00a0g vs Total ${g2(r.grams.total)}\u00a0g` : '');
    checkLine(checkTime, r.time, r.time ? r.time.message.replace(/ \(off by.*$/, '').replace('Plate times add up to', 'Plates').replace(' but Total time says ', ' vs Total ') : '');

    // Banners (max 2, DESIGN_SPEC §6.5)
    const out = [];
    if (form.banner === 'failed') {
      out.push(h('div', { class: 'alert alert-error rounded-xl py-2 grid-flow-col justify-items-start text-left', testid: 'alert-ocr-failed', attrs: { role: 'alert' } },
        icon('err', 'w-5 h-5 shrink-0'), h('div', '', h('div', { class: 'font-semibold', text: 'Couldn\u2019t read this screenshot' }),
          h('div', { class: 'text-sm', text: 'Type the values below, or go back and try a sharper screenshot.' }))));
    } else if (form.banner === 'partial' && r.missing > 0) {
      out.push(h('div', { class: 'alert rounded-xl py-2 border-error/60 bg-error/5 grid-flow-col justify-items-start text-left', testid: 'alert-ocr-partial', attrs: { role: 'alert' } },
        h('span', 'text-error', icon('err', 'w-5 h-5 shrink-0')), h('div', '', h('div', { class: 'font-semibold', text: 'Some values couldn\u2019t be read' }),
          h('div', { class: 'text-sm', text: `Type the ${r.missing} empty value${r.missing > 1 ? 's' : ''} marked in red. Check any value marked amber.` }))));
    }
    const items = [];
    if (r.grams && !r.grams.pass) {
      items.push(h('li', '', 'Slot grams add up to ', h('b', { class: 'tabular-nums', text: `${g2(r.grams.sum)} g` }), ' but Total grams says ',
        h('b', { class: 'tabular-nums', text: `${g2(r.grams.total)} g` }), ` (off by ${g2(r.grams.diff)} g; allowed ${g2(r.grams.allowed)} g).`));
    }
    if (r.time && !r.time.pass) {
      const m = /add up to (.+?) but Total time says (.+?) \(/.exec(r.time.message);
      items.push(h('li', '', 'Plate times add up to ', h('b', { class: 'tabular-nums', text: m?.[1] ?? '' }), ' but Total time says ',
        h('b', { class: 'tabular-nums', text: m?.[2] ?? '' }), ` (off by ${r.time.diff} min; allowed ${r.time.allowed} min, 1 per plate).`));
    }
    if (items.length) {
      out.push(h('div', { class: 'alert alert-warning rounded-xl py-2 items-start grid-flow-col justify-items-start text-left', testid: 'alert-mismatch', attrs: { role: 'alert' } },
        icon('warn', 'w-5 h-5 shrink-0'), h('div', 'min-w-0', h('div', { class: 'font-semibold', text: 'Numbers don\u2019t add up' }),
          h('ul', 'text-sm list-disc pl-4', ...items),
          h('div', { class: 'text-sm', text: 'Prices use the slot grams and the Total time. Fix the values below, or continue if they are right.' }))));
    }
    const sig = out.map((n) => n.dataset.testid + n.textContent).join('|');
    if (banners.dataset.sig !== sig) { banners.replaceChildren(...out); banners.dataset.sig = sig; }

    next.disabled = !r.ok;
    next.classList.toggle('btn-disabled', !r.ok);
    barApi.setMessage(reviewBarMessage(r));
  }

  paint();
  return root;
}
