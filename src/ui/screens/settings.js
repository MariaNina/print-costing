// Settings screen (FE-005, UX-003 ST-001). Four groups (Filaments, Machine & electricity,
// Packaging, Markups/fees/rounding) plus Backup and reset. Auto-save: every valid change is
// saved at once (D-007 item 4); invalid fields show a message and are not saved.
// All user and imported text goes in through textContent (SEC-001 SEC-05).
import { log } from '../../log/index.js';
import { storageReady } from '../../app/storage-ready.js';
import { readBackupText, validateBackup } from '../../storage/index.js';
import { Popup, toast } from '../components/toasts.js';
import { downloadText, errorLine, h, icon, onLeave } from '../components/dom.js';
import {
  MACHINE_FIELDS, RANGES, autoDepreciation, checkRange, countErrors, deleteBlockedText, feesTooHigh,
  fieldMessage, floorUsers, formatPeso, lastExportText, materialToDraft, parseField, saveStatusText,
  storageErrorLines, toInputText, validateMaterialDraft,
} from './settings-model.js';

const SAVE_DELAY_MS = 350;
const FEE_PAIR = { commissionPct: 'taxOpsPct', taxOpsPct: 'commissionPct' };
const mq = (q) => window.matchMedia(q).matches;
const isPhone = () => mq('(max-width: 767px)');
const isWide = () => mq('(min-width: 1024px)');

/**
 * Builds the Settings view. Returns the section at once (heading first, for focus); the data
 * fills in when storage is ready.
 * @param {{ getStorage?: () => Promise<any> }} [opts]
 */
export function createSettingsView({ getStorage = storageReady } = {}) {
  const root = h('section', { class: 'step-in flex flex-col gap-3', testid: 'view-settings' });
  const h1 = h('h1', { class: 'text-2xl font-semibold leading-tight outline-none', text: 'Settings' });
  h1.tabIndex = -1;
  const chip = h('span', { class: 'max-md:basis-full', attrs: { role: 'status' }, testid: 'save-status' });
  const toolbar = h('div', { class: 'hidden md:flex flex-wrap gap-2', testid: 'settings-toolbar' });
  root.append(
    h('div', { class: 'flex flex-wrap items-center gap-x-3 gap-y-2' },
      h('div', { class: 'min-w-0 mr-auto flex flex-wrap items-baseline gap-x-3' }, h1,
        h('p', { class: 'text-sm text-base-content/70', text: 'Changes apply to new quotes only.' })),
      chip, toolbar),
  );
  const bannerSlot = h('div', { class: 'contents' });
  const grid = h('div', { class: 'grid gap-3 md:gap-4 xl:gap-3 lg:grid-cols-2 xl:grid-cols-12' }, h('p', { class: 'text-base-content/70', text: 'Loading settings…', testid: 'settings-loading' }));
  const fileInput = h('input', { class: 'hidden', attrs: { type: 'file', accept: '.json,application/json', 'aria-hidden': 'true', tabindex: '-1' }, testid: 'import-file' });
  root.append(bannerSlot, grid, fileInput);

  /** View state. */
  const st = {
    storage: null,
    s: null, // { materials, printerProfile, pricingSettings }
    errors: new Map(), // field key → string[]
    groupOf: new Map(), // field key → group key
    acc: { filaments: true },
    editing: null, // null | 'new' | material id
    draft: null,
    lastExport: null,
    importProblems: null, // { fileName, lines }
    justSaved: false,
  };
  const timers = new Map(); // field key → { id, fn } (pending debounced save)
  const rechecks = new Map(); // range key → re-runs that row's checks (cross-field fees rule)
  const badges = new Map();

  // ---------- status chip + group badges
  function refreshStatus() {
    const n = countErrors(st.errors);
    chip.replaceChildren();
    if (n) {
      chip.append(h('span', {
        class: 'badge badge-error gap-1 h-8 px-3 text-sm whitespace-nowrap',
        attrs: { title: 'Fields with errors are not saved. New quotes keep using the last saved values.' },
      }, icon('err', 'w-4 h-4'), saveStatusText(n)));
    } else {
      chip.append(h('span', {
        class: `inline-flex items-center gap-1 text-sm text-success whitespace-nowrap${st.justSaved ? ' saved-pulse' : ''}`,
        attrs: { title: 'Each valid change is saved automatically.' },
      }, icon('ok', 'w-4 h-4'), h('span', { class: 'font-medium', text: 'Saved' }),
      h('span', { class: 'text-base-content/70 hidden sm:inline', text: st.justSaved ? '· just now' : '· changes save automatically' })));
    }
    for (const [group, el] of badges) {
      let c = 0;
      for (const [k, v] of st.errors) if (st.groupOf.get(k) === group && v.length) c += 1;
      el.replaceChildren();
      if (c) el.append(h('span', { class: 'badge badge-error badge-sm whitespace-nowrap', text: `${c} to fix` }));
      if (c && isPhone()) el.closest('details').open = true; // a group with errors opens itself
    }
  }

  function setErrors(key, msgs) {
    if (msgs?.length) st.errors.set(key, msgs);
    else st.errors.delete(key);
  }

  // ---------- saving
  async function save(kind, patch, key) {
    const fn = { pricing: 'updatePricingSettings', printer: 'updatePrinterProfile' }[kind];
    try {
      const res = await st.storage[fn](patch);
      if (!res.ok) {
        const lines = storageErrorLines(res.errors, { materials: st.s.materials });
        setErrors(key, lines);
        renderFieldErrors(key);
        refreshStatus();
        log.warn('settings', `Not saved: ${res.errors.length} problem(s) in ${key}`);
        return false;
      }
      st.s = await st.storage.getSettings();
      st.justSaved = true;
      refreshStatus();
      refreshSummaries();
      log.info('settings', `Saved ${key}`);
      return true;
    } catch (e) {
      log.error('settings', `Save failed: ${e?.message ?? e}`);
      toast('Couldn’t save', { icon: 'error', text: e?.message ?? 'See Activity for details.' });
      return false;
    }
  }

  // A pending save always runs, even after the user has left Settings (D-007(4)); leaving
  // flushes it at once (see onLeave below), so the next screen reads the new value.
  function saveLater(key, fn) {
    cancelSave(key);
    const id = setTimeout(() => {
      timers.delete(key);
      fn();
    }, SAVE_DELAY_MS);
    timers.set(key, { id, fn });
  }

  function cancelSave(key) {
    clearTimeout(timers.get(key)?.id);
    timers.delete(key);
  }

  /** Drops every pending save (the values are about to be replaced). */
  function cancelAllSaves() {
    for (const t of timers.values()) clearTimeout(t.id);
    timers.clear();
  }

  /** Runs every pending save now. */
  function flushSaves() {
    const pending = [...timers.values()];
    timers.clear();
    for (const t of pending) {
      clearTimeout(t.id);
      t.fn();
    }
  }

  // ---------- field error rendering (in place, so typing keeps focus)
  const errorSlots = new Map(); // key → { slot, inputs: Map(part → label el) }

  function renderFieldErrors(key, bad) {
    const reg = errorSlots.get(key);
    if (!reg) return;
    const msgs = st.errors.get(key) ?? [];
    reg.slot.replaceChildren(...msgs.map(errorLine));
    for (const [part, wrap] of reg.inputs) {
      const isBad = bad ? Boolean(bad[part]) : msgs.length > 0;
      wrap.classList.toggle('input-error', isBad);
      wrap.classList.toggle('border-base-content/50', !isBad);
      const input = wrap.querySelector('input');
      if (isBad) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }

  /** Bordered input with optional prefix/suffix. */
  function numberInput({ id, value, aria, pre, suf, describedBy }) {
    const input = h('input', {
      class: 'grow min-w-0 w-full text-right tabular-nums',
      attrs: { id, inputmode: 'decimal', autocomplete: 'off', 'aria-label': aria, 'aria-describedby': describedBy, type: 'text' },
    });
    input.value = value;
    const wrap = h('label', { class: 'input input-bordered input-sm max-md:h-11 flex items-center gap-1.5 border-base-content/50' },
      pre ? h('span', { class: 'text-base-content/70 text-sm', text: pre }) : null,
      input,
      suf ? h('span', { class: 'text-base-content/70 text-sm whitespace-nowrap', text: suf }) : null);
    return { input, wrap };
  }

  /** One labelled number field with auto-save. */
  function singleField({ key, group, label, value, pre, suf, opts, onValid, help }) {
    st.groupOf.set(key, group);
    const errId = `e-${key}`;
    const { input, wrap } = numberInput({ id: `f-${key}`, value, aria: label, pre, suf, describedBy: errId });
    input.dataset.f = key;
    const slot = h('div', { attrs: { id: errId } });
    errorSlots.set(key, { slot, inputs: new Map([['v', wrap]]) });
    input.addEventListener('input', () => {
      const r = parseField(input.value, opts);
      setErrors(key, r.code ? [fieldMessage(r.code, label)] : []);
      renderFieldErrors(key);
      refreshStatus();
      if (!r.code) saveLater(key, () => onValid(r.value));
      else cancelSave(key);
    });
    const lab = h('label', { class: 'block text-sm font-medium mb-1', text: label, attrs: { for: `f-${key}` } });
    const out = h('div', { class: 'min-w-0' }, lab, wrap, slot, help ? h('p', { class: 'text-sm text-base-content/70 mt-1', text: help }) : null);
    renderFieldErrors(key);
    return out;
  }

  /** Min / max / default row for a pricingSettings range (stacked = labels above each cell). */
  function rangeRow(def, stacked) {
    const key = def.key;
    st.groupOf.set(key, def.group);
    const cur = st.s.pricingSettings[key];
    const errId = `e-${key}`;
    const cells = {};
    const inputs = new Map();
    const parts = [['min', 'Min'], ['max', 'Max'], ['def', 'Default']];
    const cellEls = parts.map(([p, lab]) => {
      const { input, wrap } = numberInput({
        id: `f-${key}-${p}`, value: toInputText(cur?.[p], { money: def.money, dp: def.dp }), aria: `${def.label} ${lab.toLowerCase()}`,
        pre: def.pre, suf: def.suf, describedBy: errId,
      });
      input.dataset.f = `${key}.${p}`;
      cells[p] = input;
      inputs.set(p, wrap);
      return h('div', { class: 'min-w-0' },
        h('span', { class: `${stacked ? 'hidden' : 'md:hidden'} block text-xs font-medium uppercase tracking-wide text-base-content/70 mb-0.5`, text: lab, attrs: { 'aria-hidden': 'true' } }),
        wrap);
    });
    const slot = h('div', { class: stacked ? 'col-span-3' : 'col-span-3 md:col-span-4', attrs: { id: errId } });
    errorSlots.set(key, { slot, inputs });
    const onInput = () => {
      const texts = { min: cells.min.value, max: cells.max.value, def: cells.def.value };
      const r = checkRange(texts, def.opts, def.label);
      let msgs = r.msgs;
      if (r.ok && (key === 'commissionPct' || key === 'taxOpsPct')) {
        const other = key === 'commissionPct' ? st.s.pricingSettings.taxOpsPct : st.s.pricingSettings.commissionPct;
        const tooHigh = key === 'commissionPct' ? feesTooHigh(r.value, other) : feesTooHigh(other, r.value);
        if (tooHigh) msgs = [tooHigh];
      }
      setErrors(key, msgs);
      renderFieldErrors(key, msgs.length && r.ok ? { max: true } : r.bad);
      refreshStatus();
      if (!msgs.length) {
        saveLater(key, async () => {
          const ok = await save('pricing', { [key]: r.value }, key);
          // Commission + tax must stay under 100%: once one side is saved, re-check the other
          // side, so its error clears (and its typed value saves) without retyping.
          const other = FEE_PAIR[key];
          if (ok && other && st.errors.get(other)?.length) rechecks.get(other)?.();
        });
      }
      else cancelSave(key);
    };
    Object.values(cells).forEach((i) => i.addEventListener('input', onInput));
    rechecks.set(key, onInput);
    const grid = stacked ? 'grid-cols-3' : 'grid-cols-3 md:grid-cols-[minmax(0,1fr)_repeat(3,6.5rem)]';
    const row = h('div', { class: `grid ${grid} gap-x-2 gap-y-1 items-center py-1`, testid: `range-${key}` },
      h('div', { class: `${stacked ? 'col-span-3' : 'col-span-3 md:col-span-1'} min-w-0` },
        h('span', { class: 'text-sm font-medium', text: def.label }),
        def.money ? h('span', { class: 'text-sm text-base-content/70', text: ' (₱ per order)' }) : null),
      ...cellEls, slot);
    renderFieldErrors(key);
    return row;
  }

  function rangeHead(stacked) {
    const cls = stacked
      ? 'grid grid-cols-3 gap-x-2'
      : 'hidden md:grid grid-cols-[minmax(0,1fr)_repeat(3,6.5rem)] gap-x-2';
    return h('div', { class: `${cls} text-xs font-medium uppercase tracking-wide text-base-content/70 pb-1 border-b border-base-300`, attrs: { 'aria-hidden': 'true' } },
      stacked ? null : h('span'),
      ...['Min', 'Max', 'Default'].map((t) => h('span', { class: 'text-right pr-2', text: t })));
  }

  /** Radio-style button group (fee method, rounding). */
  function joinGroup(label, options, current, onPick, testid) {
    const g = h('div', { class: 'join w-full', attrs: { role: 'radiogroup', 'aria-label': label }, testid });
    options.forEach(([v, text]) => {
      const on = v === current;
      const b = h('button', {
        class: `join-item btn btn-sm max-md:h-11 flex-1 ${on ? 'btn-primary' : 'btn-outline border-base-content/50'}`,
        text, attrs: { type: 'button', role: 'radio', 'aria-checked': String(on) },
      });
      b.addEventListener('click', () => { if (!on) onPick(v); });
      g.append(b);
    });
    return g;
  }

  // ---------- group card (accordion on phones, open card from 768 px)
  const summaries = new Map(); // group → () => string
  const summaryEls = new Map();

  function card(key, title, body, { extra, cls = '', testid, summary } = {}) {
    const badge = h('span');
    badges.set(key, badge);
    const sub = h('span', { class: 'md:hidden block text-sm text-base-content/70 break-words' });
    if (summary) {
      summaries.set(key, summary);
      summaryEls.set(key, sub);
      sub.textContent = summary();
    }
    const d = h('details', { class: `acc relative rounded-xl border border-base-300 bg-base-100 min-w-0 ${cls}`, testid },
      h('summary', { class: 'flex items-center gap-2 px-4 max-md:min-h-14 max-md:py-2 md:pt-3 md:pb-2 max-md:cursor-pointer rounded-xl list-none [&::-webkit-details-marker]:hidden' },
        h('span', { class: 'min-w-0 mr-auto' }, h('h2', { class: 'text-lg font-semibold leading-tight', text: title }), sub),
        badge,
        h('span', { class: 'md:hidden text-base-content/70 acc-chev' }, icon('chev'))),
      extra ? h('div', { class: 'px-4 pb-2 md:pb-0 md:absolute md:top-2.5 md:right-4 flex flex-wrap items-center justify-end gap-x-3 gap-y-2' }, ...extra) : null,
      h('div', { class: `px-4 pb-4${extra ? ' md:pt-3' : ''}` }, body));
    d.dataset.acc = key;
    d.open = !isPhone() || Boolean(st.acc[key]);
    d.querySelector('summary').addEventListener('click', (e) => {
      if (!isPhone()) e.preventDefault(); // not collapsible from 768 px
    });
    d.addEventListener('toggle', () => { if (isPhone()) st.acc[key] = d.open; });
    return d;
  }

  function refreshSummaries() {
    for (const [k, fn] of summaries) summaryEls.get(k).textContent = fn();
  }

  // ---------- Filaments
  const watts = (key) => st.s.printerProfile.powerProfiles.find((p) => p.key === key)?.watts;
  const matName = (id) => st.s.materials.find((m) => m.id === id)?.name;
  const pct = (v) => `${Number(v)}%`;

  function refillToggle(m, cls = '') {
    const dis = m.refillPricePerKg == null;
    const t = h('input', {
      class: `toggle toggle-primary ${cls}`,
      attrs: { type: 'checkbox', 'aria-label': `Use refill price for ${m.name}`, title: dis ? 'Add a refill price to use this' : 'Use refill price', disabled: dis },
    });
    t.checked = Boolean(m.useRefill) && !dis;
    t.addEventListener('change', async () => {
      const res = await st.storage.updateMaterial(m.id, { useRefill: t.checked });
      if (!res.ok) {
        t.checked = !t.checked;
        toast('Not saved', { icon: 'error', text: storageErrorLines(res.errors, { materials: st.s.materials }).join(' ') });
        return;
      }
      st.s = await st.storage.getSettings();
      st.justSaved = true;
      refreshStatus();
      toast(`${m.name}: ${t.checked ? 'refill price on' : 'spool price on'}`);
      log.info('settings', `Filament ${m.id}: use refill ${t.checked ? 'on' : 'off'}`);
    });
    return t;
  }

  function rowActions(m) {
    const edit = h('button', { class: 'btn btn-ghost btn-sm btn-square max-lg:h-11 max-lg:w-11', attrs: { type: 'button', 'aria-label': `Edit ${m.name}`, title: 'Edit' } }, icon('edit'));
    edit.dataset.edit = String(m.id);
    const del = h('button', { class: 'btn btn-ghost btn-sm btn-square text-error max-lg:h-11 max-lg:w-11', attrs: { type: 'button', 'aria-label': `Delete ${m.name}`, title: 'Delete' } }, icon('trash'));
    del.dataset.del = String(m.id);
    edit.addEventListener('click', () => startEdit(m.id));
    del.addEventListener('click', () => askDelete(m.id));
    return [edit, del];
  }

  function editorControls() {
    const d = st.draft;
    const errs = d.errors ?? {};
    const text = (k, { aria, pre, suf, cls = '', name = false }) => {
      const input = h('input', {
        class: `grow min-w-0 w-full ${name ? '' : 'text-right tabular-nums'}`,
        attrs: name ? { maxlength: 60, placeholder: 'e.g. PLA Galaxy', 'aria-label': aria, autocomplete: 'off' } : { inputmode: 'decimal', 'aria-label': aria, autocomplete: 'off' },
      });
      input.value = d[k] ?? '';
      input.dataset.d = k;
      if (errs[k]) input.setAttribute('aria-invalid', 'true');
      input.addEventListener('input', () => {
        d[k] = input.value;
        if (k === 'refill') {
          const dis = input.value.trim() === '';
          use.disabled = dis;
          if (dis) { use.checked = false; d.useRefill = false; }
        }
      });
      return h('label', { class: `input input-bordered input-sm max-lg:h-11 flex items-center gap-1 ${errs[k] ? 'input-error' : 'border-base-content/50'} ${cls}` },
        pre ? h('span', { class: 'text-base-content/70 text-sm', text: pre }) : null, input,
        suf ? h('span', { class: 'text-base-content/70 text-sm', text: suf }) : null);
    };
    const refillBlank = String(d.refill ?? '').trim() === '';
    const use = h('input', { class: 'toggle toggle-primary', attrs: { type: 'checkbox', 'aria-label': 'Use refill price', disabled: refillBlank } });
    use.checked = d.useRefill && !refillBlank;
    use.addEventListener('change', () => { d.useRefill = use.checked; });
    const power = h('select', { class: 'select select-bordered select-sm max-lg:h-11 w-full border-base-content/50', attrs: { 'aria-label': 'Power profile' } });
    st.s.printerProfile.powerProfiles.forEach((p) => {
      const o = h('option', { text: p.key, attrs: { value: p.key } });
      o.selected = p.key === d.powerProfile;
      power.append(o);
    });
    power.addEventListener('change', () => { d.powerProfile = power.value; });
    const floor = h('select', { class: 'select select-bordered select-sm max-lg:h-11 w-full border-base-content/50', attrs: { 'aria-label': 'Price floor filament' } });
    floor.append(h('option', { text: 'None', attrs: { value: '' } }));
    st.s.materials.filter((m) => m.id !== d.id).forEach((m) => {
      const o = h('option', { text: m.name, attrs: { value: String(m.id) } });
      o.selected = d.floorMaterialId === m.id;
      floor.append(o);
    });
    floor.addEventListener('change', () => { d.floorMaterialId = floor.value ? Number(floor.value) : null; });
    const errLines = h('div', { testid: 'filament-errors' }, ...Object.values(errs).filter(Boolean).map(errorLine));
    return {
      name: text('name', { aria: 'Filament name', name: true }),
      spool: text('spool', { aria: 'Spool price per kg', pre: '₱' }),
      refill: text('refill', { aria: 'Refill price per kg (leave blank if none)', pre: '₱' }),
      use, power, floor,
      premium: text('premium', { aria: 'Price premium percent', suf: '%' }),
      errLines,
    };
  }

  function filamentTable() {
    const tbody = h('tbody');
    const rows = [...st.s.materials];
    for (const m of rows) {
      if (st.editing === m.id && isWide()) { tbody.append(...editRow()); continue; }
      const tr = h('tr', { class: 'hover:bg-base-200/60', testid: 'filament-row' },
        h('td', { class: 'max-w-[14rem]' }, h('span', { class: 'block truncate font-medium', text: m.name, attrs: { title: m.name } })),
        h('td', { class: 'text-right tabular-nums whitespace-nowrap', text: formatPeso(m.spoolPricePerKg) }),
        h('td', { class: 'text-right tabular-nums whitespace-nowrap' }, m.refillPricePerKg == null
          ? h('span', { class: 'text-base-content/70', text: '—', attrs: { 'aria-label': 'No refill price' } })
          : formatPeso(m.refillPricePerKg)),
        h('td', {}, refillToggle(m, 'toggle-sm')),
        h('td', { class: 'whitespace-nowrap' }, m.powerProfile, h('span', { class: 'text-base-content/70', text: ` · ${watts(m.powerProfile) ?? '—'} W` })),
        h('td', { class: 'max-w-[10rem]' }, h('span', { class: `block truncate${m.floorMaterialId ? '' : ' text-base-content/70'}`, text: m.floorMaterialId ? matName(m.floorMaterialId) ?? '—' : 'None' })),
        h('td', { class: 'text-right tabular-nums whitespace-nowrap', text: pct(m.premiumPct) }),
        h('td', { class: 'text-right whitespace-nowrap' }, ...rowActions(m)));
      tbody.append(tr);
    }
    if (st.editing === 'new' && isWide()) tbody.append(...editRow());
    const th = (t, cls = '') => h('th', { class: cls, text: t, attrs: { scope: 'col' } });
    return h('div', { class: 'hidden lg:block overflow-x-auto rounded-lg border border-base-300' },
      h('table', { class: 'table table-sm', testid: 'filaments-table' },
        h('thead', {}, h('tr', { class: 'bg-base-200 text-sm font-semibold text-base-content' },
          th('Filament'), th('Spool ₱/kg', 'text-right whitespace-nowrap'), th('Refill ₱/kg', 'text-right whitespace-nowrap'),
          th('Use refill'), th('Power profile'), th('Price floor'), th('Premium', 'text-right'),
          h('th', { attrs: { scope: 'col' } }, h('span', { class: 'sr-only', text: 'Actions' })))),
        tbody));
  }

  function editButtons() {
    const saveB = h('button', { class: 'btn btn-primary btn-sm btn-square', attrs: { type: 'button', 'aria-label': 'Save filament', title: 'Save' }, testid: 'filament-save' }, icon('check'));
    const cancel = h('button', { class: 'btn btn-ghost btn-sm btn-square', attrs: { type: 'button', 'aria-label': 'Cancel editing', title: 'Cancel' } }, icon('x'));
    saveB.addEventListener('click', saveDraft);
    cancel.addEventListener('click', cancelEdit);
    return [saveB, cancel];
  }

  function editRow() {
    const c = editorControls();
    const tr = h('tr', { class: 'bg-[var(--brand-tint)] align-top', testid: 'filament-row-edit' },
      h('td', { class: 'min-w-[8rem]' }, c.name), h('td', { class: 'w-32' }, c.spool), h('td', { class: 'w-32' }, c.refill),
      h('td', { class: 'pt-3' }, c.use), h('td', { class: 'w-24' }, c.power), h('td', { class: 'min-w-[7rem]' }, c.floor),
      h('td', { class: 'w-24' }, c.premium), h('td', { class: 'text-right whitespace-nowrap' }, ...editButtons()));
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') saveDraft();
      if (e.key === 'Escape') cancelEdit();
    });
    const out = [tr];
    if (c.errLines.childElementCount) out.push(h('tr', { class: 'bg-[var(--brand-tint)]' }, h('td', { attrs: { colspan: 8 }, class: 'pt-0' }, c.errLines)));
    return out;
  }

  function filamentCards() {
    return h('div', { class: 'lg:hidden grid gap-2 sm:grid-cols-2' }, ...st.s.materials.map((m) => {
      const users = floorUsers(m.id, st.s.materials);
      const dl = h('dl', { class: 'grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-sm mt-1' },
        h('dt', { class: 'text-base-content/70', text: 'Spool/kg' }), h('dd', { class: 'text-right tabular-nums pr-2', text: formatPeso(m.spoolPricePerKg) }),
        h('dt', { class: 'text-base-content/70', text: 'Refill/kg' }), h('dd', { class: 'text-right tabular-nums', text: m.refillPricePerKg == null ? '—' : formatPeso(m.refillPricePerKg) }),
        h('dt', { class: 'text-base-content/70', text: 'Floor' }), h('dd', { class: 'text-right break-words pr-2', text: m.floorMaterialId ? matName(m.floorMaterialId) ?? '—' : 'None' }),
        h('dt', { class: 'text-base-content/70', text: 'Premium' }), h('dd', { class: 'text-right tabular-nums', text: pct(m.premiumPct) }));
      return h('div', { class: 'rounded-lg border border-base-300 p-3 min-w-0 flex flex-col', testid: 'filament-card' },
        h('div', { class: 'flex items-start gap-1' },
          h('div', { class: 'min-w-0 mr-auto pt-1' }, h('div', { class: 'font-medium break-words', text: m.name }),
            h('div', { class: 'text-sm text-base-content/70', text: `${m.powerProfile} · ${watts(m.powerProfile) ?? '—'} W` })),
          ...rowActions(m)),
        dl,
        users.length ? h('p', { class: 'text-xs text-base-content/70 mt-1', text: `Price floor for ${users.map((u) => u.name).join(', ')}` }) : null,
        h('label', { class: 'mt-auto pt-1 flex items-center justify-between gap-2 min-h-11 border-t border-base-300 cursor-pointer' },
          h('span', { class: 'text-sm', text: 'Use refill price' }), refillToggle(m)));
    }));
  }

  // Phone / tablet editor: a bottom sheet (DaisyUI modal on <dialog>: Esc and backdrop close it).
  let sheet = null;
  function openSheet() {
    closeSheet();
    // DEF-M003: a tap can land in the same tick as leaving Settings; a detached view can't show a modal.
    if (!root.isConnected) return;
    const c = editorControls();
    const isNew = st.editing === 'new';
    const title = h('h2', { class: 'text-lg font-semibold mb-3', text: isNew ? 'Add filament' : `Edit ${matName(st.editing) ?? ''}`, attrs: { id: 'sheet-title' } });
    const lab = (t, x, cls = '') => h('div', { class: `min-w-0 ${cls}` }, h('span', { class: 'block text-sm font-medium mb-1', text: t }), x);
    const saveB = h('button', { class: 'btn btn-primary h-11', attrs: { type: 'button' }, testid: 'sheet-save' }, icon('check', 'w-4 h-4'), 'Save filament');
    const cancel = h('button', { class: 'btn btn-ghost h-11', text: 'Cancel', attrs: { type: 'button' } });
    saveB.addEventListener('click', saveDraft);
    cancel.addEventListener('click', cancelEdit);
    const box = h('div', { class: 'modal-box w-full sm:max-w-lg max-h-[92dvh] pb-[max(1rem,env(safe-area-inset-bottom))]' },
      h('div', { class: 'sm:hidden mx-auto mb-2 h-1.5 w-10 rounded-full bg-base-300', attrs: { 'aria-hidden': 'true' } }),
      title,
      h('div', { class: 'grid grid-cols-2 gap-3' },
        lab('Name', c.name, 'col-span-2'), lab('Spool ₱/kg', c.spool), lab('Refill ₱/kg', c.refill),
        lab('Power profile', c.power), lab('Premium', c.premium), lab('Price floor', c.floor, 'col-span-2'),
        h('label', { class: 'col-span-2 flex items-center justify-between gap-2 min-h-11 cursor-pointer' },
          h('span', { class: 'text-sm' }, 'Use refill price ', h('span', { class: 'text-base-content/70', text: '(needs a refill price)' })), c.use),
        h('p', { class: 'col-span-2 text-sm text-base-content/70 -mt-1', text: 'Price floor and premium change selling prices only, never hard cost.' }),
        h('div', { class: 'col-span-2' }, c.errLines)),
      h('div', { class: 'grid grid-cols-2 gap-2 mt-3' }, cancel, saveB));
    const backdrop = h('form', { class: 'modal-backdrop', attrs: { method: 'dialog' } }, h('button', { text: 'Close', attrs: { type: 'submit', tabindex: '-1' } }));
    const dlg = h('dialog', { class: 'modal modal-bottom sm:modal-middle', attrs: { 'aria-labelledby': 'sheet-title' }, testid: 'filament-sheet' }, box, backdrop);
    sheet = dlg;
    // Esc / backdrop close = Cancel. A sheet replaced by a newer one (re-shown with errors) is ignored.
    dlg.addEventListener('close', () => { if (sheet === dlg && st.editing !== null) cancelEdit(); });
    dlg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); saveDraft(); } });
    root.append(dlg);
    dlg.showModal();
    box.querySelector('[data-d="name"]')?.focus();
  }
  function closeSheet() {
    if (!sheet) return;
    const s = sheet;
    sheet = null;
    if (s.open) s.close();
    s.remove();
  }

  function startEdit(id) {
    if (st.editing !== null) cancelEdit(false);
    st.editing = id;
    const m = id === 'new' ? null : st.s.materials.find((x) => x.id === id);
    st.draft = materialToDraft(m);
    if (!m) st.draft.powerProfile = st.s.printerProfile.powerProfiles[0]?.key ?? '';
    st.draft.errors = {};
    showEditor();
  }

  function showEditor() {
    if (isWide()) {
      renderFilaments();
      filamentsSlot.querySelector('[data-testid="filament-row-edit"] [data-d="name"]')?.focus();
    } else {
      renderFilaments();
      openSheet();
    }
  }

  function cancelEdit(rerender = true) {
    st.editing = null;
    st.draft = null;
    closeSheet();
    if (rerender) renderFilaments();
  }

  async function saveDraft() {
    const d = st.draft;
    if (!d) return;
    const v = validateMaterialDraft(d, st.s.materials);
    if (!v.ok) {
      d.errors = v.errors;
      showEditor();
      return;
    }
    const isNew = st.editing === 'new';
    const res = isNew ? await st.storage.addMaterial(v.patch) : await st.storage.updateMaterial(st.editing, v.patch);
    if (!res.ok) {
      d.errors = { storage: storageErrorLines(res.errors, { materials: st.s.materials }).join(' ') };
      showEditor();
      return;
    }
    st.s = await st.storage.getSettings();
    st.editing = null;
    st.draft = null;
    closeSheet();
    st.justSaved = true;
    renderFilaments();
    refreshStatus();
    refreshSummaries();
    toast(isNew ? `${v.patch.name} added` : `${v.patch.name} saved`);
    log.info('settings', isNew ? `Filament ${res.id} added` : 'Filament updated');
  }

  async function askDelete(id) {
    const m = st.s.materials.find((x) => x.id === id);
    if (!m) return;
    const blocked = deleteBlockedText(m, st.s.materials);
    if (blocked) {
      const r = await Popup.fire({
        icon: 'error', titleText: blocked.title, text: blocked.text,
        confirmButtonText: 'OK', showDenyButton: true, denyButtonText: 'Edit',
        customClass: { popup: 'rounded-xl bg-base-100 text-base-content', confirmButton: 'btn btn-primary', denyButton: 'btn btn-outline', actions: 'gap-2' },
        // Button labels are HTML in SweetAlert2: set the name as plain text.
        didOpen: () => { Popup.getDenyButton().textContent = `Edit ${blocked.firstUser.name}`; },
      });
      log.info('settings', `Delete blocked: filament ${id} is a price floor`);
      if (r.isDenied) startEdit(blocked.firstUser.id);
      return;
    }
    const r = await Popup.fire({
      icon: 'warning', titleText: `Delete ${m.name}?`, text: 'It’s removed from the filament list. Saved quotes keep their own copy.',
      showCancelButton: true, confirmButtonText: 'Delete', cancelButtonText: 'Cancel',
      customClass: { popup: 'rounded-xl bg-base-100 text-base-content', confirmButton: 'btn btn-error', cancelButton: 'btn btn-ghost', actions: 'gap-2' },
    });
    if (!r.isConfirmed) return;
    const res = await st.storage.deleteMaterial(id);
    if (!res.ok) {
      toast(`Can't delete ${m.name}`, { icon: 'error', text: res.message });
      return;
    }
    if (st.editing === id) cancelEdit(false);
    st.s = await st.storage.getSettings();
    renderFilaments();
    refreshSummaries();
    toast(`${m.name} deleted`);
    log.info('settings', `Filament ${id} deleted`);
  }

  const filamentsSlot = h('div');
  const addBtn = h('button', { class: 'btn btn-outline btn-sm max-lg:h-11 max-md:w-full', attrs: { type: 'button' }, testid: 'btn-add-filament' }, icon('plus', 'w-4 h-4'), 'Add filament');
  addBtn.addEventListener('click', () => startEdit('new'));
  const countEl = h('span', { class: 'text-sm text-base-content/70 whitespace-nowrap max-md:hidden' });
  function renderFilaments() {
    filamentsSlot.replaceChildren(filamentTable(), filamentCards());
    addBtn.disabled = st.editing !== null && isWide();
    countEl.textContent = `${st.s.materials.length} filaments`;
  }

  function filamentsCard() {
    renderFilaments();
    return card('filaments', 'Filaments', filamentsSlot, {
      extra: [h('span', { class: 'text-sm text-base-content/70 min-w-0 hidden xl:block', text: 'Price floor and premium change selling prices only, never hard cost.' }), countEl, addBtn],
      cls: 'lg:col-span-2 xl:col-span-8', testid: 'card-filaments', summary: () => `${st.s.materials.length} filaments`,
    });
  }

  // ---------- Machine & electricity
  function machineCard() {
    const p = st.s.printerProfile;
    const fields = {};
    for (const f of MACHINE_FIELDS) {
      fields[f.key] = singleField({
        key: f.key, group: 'machine', label: f.label, value: toInputText(p[f.key], { money: f.money }), pre: f.pre, suf: f.suf, opts: f.opts,
        onValid: (v) => save('printer', { [f.key]: v }, f.key).then(paintDep),
      });
    }
    const wattFields = p.powerProfiles.map((pp) => singleField({
      key: `watts.${pp.key}`, group: 'machine', label: `${pp.key} power`, value: String(pp.watts), suf: 'W', opts: { gt0: true },
      onValid: (v) => {
        const list = st.s.printerProfile.powerProfiles.map((x) => (x.key === pp.key ? { ...x, watts: v } : x));
        return save('printer', { powerProfiles: list }, `watts.${pp.key}`).then(() => renderFilaments());
      },
    }));
    // Depreciation: auto (price ÷ life, rounded up) or the owner's override.
    const depValue = h('span', { class: 'text-xl font-semibold tabular-nums whitespace-nowrap', testid: 'dep-auto' });
    const why = h('p', { class: 'text-sm text-base-content/70 mt-1', attrs: { id: 'dep-why' } });
    const toggle = h('input', { class: 'toggle toggle-primary', attrs: { type: 'checkbox', 'aria-describedby': 'dep-why' }, testid: 'dep-override' });
    toggle.checked = p.depreciationMode === 'override';
    const overrideSlot = h('div', { class: 'mt-2 max-w-[14rem]' });
    function paintDep() {
      const cur = st.s.printerProfile;
      const a = autoDepreciation(cur.printerPrice, cur.serviceLifeHours);
      const over = cur.depreciationMode === 'override';
      depValue.textContent = a ? `${formatPeso(a.up)}/h` : '—';
      depValue.classList.toggle('line-through', over);
      depValue.classList.toggle('text-base-content/70', over);
      why.textContent = a
        ? `Auto: ${formatPeso(cur.printerPrice)} ÷ ${cur.serviceLifeHours.toLocaleString('en-PH')} h = ${formatPeso(a.raw)}, rounded up to the peso.`
        : 'Fix printer price and service life to calculate it.';
    }
    function paintOverride() {
      overrideSlot.replaceChildren();
      setErrors('depreciationOverridePerHour', []);
      if (!toggle.checked) return;
      overrideSlot.append(singleField({
        key: 'depreciationOverridePerHour', group: 'machine', label: 'Your rate', pre: '₱', suf: '/h', opts: {},
        value: toInputText(st.s.printerProfile.depreciationOverridePerHour, { money: true }),
        onValid: (v) => save('printer', { depreciationMode: 'override', depreciationOverridePerHour: v }, 'depreciationOverridePerHour').then(paintDep),
      }));
    }
    toggle.addEventListener('change', async () => {
      const cur = st.s.printerProfile;
      const patch = toggle.checked
        ? { depreciationMode: 'override', depreciationOverridePerHour: cur.depreciationOverridePerHour ?? autoDepreciation(cur.printerPrice, cur.serviceLifeHours)?.up ?? 0 }
        : { depreciationMode: 'auto' };
      await save('printer', patch, 'depreciationMode');
      paintOverride();
      paintDep();
      refreshStatus();
    });
    paintDep();
    paintOverride();
    const dep = h('div', { class: 'col-span-2 sm:col-span-6 rounded-lg bg-base-200 p-3', testid: 'depreciation' },
      h('div', { class: 'flex flex-wrap items-center gap-x-3 gap-y-2' }, h('span', { class: 'text-sm font-medium', text: 'Machine depreciation' }), depValue,
        h('label', { class: 'ml-auto flex items-center gap-2 text-sm cursor-pointer max-md:min-h-11' }, toggle, 'Override')),
      why, overrideSlot);
    const w = (c, x) => h('div', { class: `${c} min-w-0` }, x);
    const body = h('div', { class: 'grid gap-3 grid-cols-2 sm:grid-cols-6' },
      w('col-span-2 sm:col-span-3', fields.tariffPerKwh), w('col-span-2 sm:col-span-3', fields.printerPrice),
      ...wattFields.map((f) => w('col-span-1 sm:col-span-2', f)),
      w('col-span-2 sm:col-span-2', fields.serviceLifeHours), dep);
    return card('machine', 'Machine & electricity', body, {
      cls: 'xl:col-span-4', testid: 'card-machine',
      summary: () => {
        const cur = st.s.printerProfile;
        const a = autoDepreciation(cur.printerPrice, cur.serviceLifeHours);
        const rate = cur.depreciationMode === 'override' ? `${formatPeso(cur.depreciationOverridePerHour)}/h (override)` : a ? `${formatPeso(a.up)}/h` : '—';
        return `${formatPeso(cur.tariffPerKwh)}/kWh · depreciation ${rate}`;
      },
    });
  }

  // ---------- Packaging
  function packagingCard() {
    const body = h('div', {}, rangeHead(true), ...RANGES.filter((r) => r.group === 'packaging').map((r) => rangeRow(r, true)),
      h('p', { class: 'text-sm text-base-content/70 mt-2', text: 'Charged once per order. Default drives the headline price.' }));
    return card('packaging', 'Packaging', body, {
      cls: 'xl:col-span-4', testid: 'card-packaging',
      summary: () => `Direct ${formatPeso(st.s.pricingSettings.packagingDirect.def)} · courier ${formatPeso(st.s.pricingSettings.packagingCourier.def)} per order`,
    });
  }

  // ---------- Markups, fees and rounding
  function markupsCard() {
    const ps = st.s.pricingSettings;
    const allow = singleField({
      key: 'failedPrintAllowancePct', group: 'markups', label: 'Failed-print allowance', value: toInputText(ps.failedPrintAllowancePct, { dp: 1 }), suf: '%', opts: { lt100: true },
      help: 'Added to hard cost to cover failed prints. 0% = off.',
      onValid: (v) => save('pricing', { failedPrintAllowancePct: v }, 'failedPrintAllowancePct'),
    });
    const left = h('div', { class: 'min-w-0' }, rangeHead(false), ...RANGES.filter((r) => r.group === 'markups').map((r) => rangeRow(r, false)),
      h('div', { class: 'border-t border-base-300 mt-1 pt-2 max-w-[16rem]' }, allow));
    const right = h('div', { class: 'grid gap-4 content-start min-w-0' });
    function paintRight() {
      const cur = st.s.pricingSettings;
      const feeHelp = cur.feeMethod === 'addOnTop'
        ? 'Listing = (retail + courier packaging) × (1 + commission + tax).'
        : 'Listing = (retail + courier packaging) ÷ (1 − commission − tax).';
      const rHelp = cur.roundingStep === 0 ? 'Final prices are shown to the centavo. Costs are never rounded.' : `Final prices round up to the nearest ₱${cur.roundingStep}. Costs are never rounded.`;
      right.replaceChildren(
        h('div', {}, h('span', { class: 'block text-sm font-medium mb-1', text: 'E-commerce fee method' }),
          joinGroup('E-commerce fee method', [['addOnTop', 'Add on top'], ['grossUp', 'Gross up']], cur.feeMethod,
            (v) => save('pricing', { feeMethod: v }, 'feeMethod').then(paintRight), 'fee-method'),
          h('p', { class: 'text-sm text-base-content/70 mt-1', text: feeHelp })),
        h('div', {}, h('span', { class: 'block text-sm font-medium mb-1', text: 'Price rounding' }),
          joinGroup('Price rounding', [[0, 'None'], [1, '₱1'], [5, '₱5'], [10, '₱10']], cur.roundingStep,
            (v) => save('pricing', { roundingStep: v }, 'roundingStep').then(paintRight), 'rounding'),
          h('p', { class: 'text-sm text-base-content/70 mt-1', text: rHelp })));
    }
    paintRight();
    const body = h('div', { class: 'grid gap-x-6 gap-y-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]' }, left, right);
    return card('markups', 'Markups, fees and rounding', body, {
      cls: 'lg:col-span-2 xl:col-span-8', testid: 'card-markups',
      summary: () => {
        const cur = st.s.pricingSettings;
        return `Retail ${cur.markupRetail.def}× · fees ${cur.feeMethod === 'addOnTop' ? 'added on top' : 'grossed up'} · ${cur.roundingStep ? `round ₱${cur.roundingStep}` : 'no rounding'}`;
      },
    });
  }

  // ---------- Backup and reset (REQ-026, REQ-043, D-007 item 5)
  function backupButtons(stack) {
    const b = stack ? 'btn btn-outline h-11 w-full justify-start' : 'btn btn-outline btn-sm';
    const mk = (cls, ic, text, testid, title, fn) => {
      const x = h('button', { class: cls, attrs: { type: 'button', title }, testid: stack ? `${testid}-m` : testid }, icon(ic, 'w-4 h-4'), text);
      x.addEventListener('click', fn);
      return x;
    };
    return [
      mk(b, 'up', 'Import', 'btn-import', 'Import a settings file or an Export everything backup', () => fileInput.click()),
      mk(b, 'down', 'Export settings', 'btn-export', 'Settings only', () => doExport(false)),
      mk(b, 'archive', 'Export everything', 'btn-export-all', 'Settings and all saved quotes, for a full backup', () => doExport(true)),
      mk(stack ? 'btn btn-outline btn-error h-11 w-full justify-start' : 'btn btn-outline btn-error btn-sm', 'reset', 'Reset to defaults', 'btn-reset', 'Put every setting back to the original values', askReset),
    ];
  }

  function reminder() {
    return h('div', { class: 'alert flex items-start text-left bg-info/10 border-info/30 py-2', attrs: { role: 'note' }, testid: 'backup-reminder' },
      h('span', { class: 'text-info' }, icon('info')),
      h('p', { class: 'text-sm' }, h('b', { class: 'font-semibold', text: 'Stored in this browser only.' }),
        ' Settings and saved quotes live in this browser on this device. Clearing browser data deletes them, so use ',
        h('b', { class: 'font-semibold', text: 'Export everything' }), ' now and then. ',
        h('span', { class: 'text-base-content/70', text: lastExportText(st.lastExport) })));
  }

  function backupCard() {
    const d = h('details', { class: 'acc md:hidden rounded-xl border border-base-300 bg-base-100 min-w-0', testid: 'card-backup' },
      h('summary', { class: 'flex items-center gap-2 px-4 min-h-14 py-2 cursor-pointer rounded-xl list-none [&::-webkit-details-marker]:hidden' },
        h('span', { class: 'min-w-0 mr-auto' }, h('h2', { class: 'text-lg font-semibold leading-tight', text: 'Backup and reset' }),
          h('span', { class: 'block text-sm text-base-content/70 truncate', text: lastExportText(st.lastExport) })),
        h('span', { class: 'text-base-content/70 acc-chev' }, icon('chev'))),
      h('div', { class: 'px-4 pb-4 grid gap-2' }, reminder(), ...backupButtons(true)));
    d.open = Boolean(st.acc.backup);
    d.addEventListener('toggle', () => { st.acc.backup = d.open; });
    return d;
  }

  async function doExport(all) {
    try {
      const out = all ? await st.storage.exportEverything() : await st.storage.exportSettings();
      downloadText(out.fileName, out.json);
      st.lastExport = await st.storage.getMeta('lastExportAt');
      const quotes = out.document?.data?.quotes?.length;
      toast(all ? 'Everything exported' : 'Settings exported', {
        text: all ? `Saved ${out.fileName} (settings + ${quotes ?? 0} saved quotes) to your Downloads.` : `Saved ${out.fileName} to your Downloads. Saved quotes are not in it.`,
      });
      log.info('settings', all ? `Exported everything (${quotes ?? 0} quotes)` : 'Exported settings');
      renderBanner();
      grid.querySelector('[data-testid="card-backup"]')?.replaceWith(backupCard());
    } catch (e) {
      log.error('settings', `Export failed: ${e?.message ?? e}`);
      toast('Export failed', { icon: 'error', text: e?.message ?? 'See Activity for details.' });
    }
  }

  async function askReset() {
    const r = await Popup.fire({
      icon: 'warning', titleText: 'Reset all settings to defaults?',
      text: 'Filaments, machine, packaging and pricing go back to the original values. Saved quotes don’t change.',
      showCancelButton: true, showDenyButton: true, confirmButtonText: 'Reset', denyButtonText: 'Export settings first', cancelButtonText: 'Cancel',
      customClass: { popup: 'rounded-xl bg-base-100 text-base-content', confirmButton: 'btn btn-error', denyButton: 'btn btn-outline', cancelButton: 'btn btn-ghost', actions: 'gap-2' },
    });
    if (r.isDenied) return doExport(false);
    if (!r.isConfirmed) return undefined;
    try {
      cancelAllSaves();
      await st.storage.resetToDefaults();
      log.info('settings', 'Settings reset to defaults');
      await reload();
      toast('Settings reset to defaults');
    } catch (e) {
      log.error('settings', `Reset failed: ${e?.message ?? e}`);
      toast('Reset failed', { icon: 'error', text: `${e?.message ?? 'See Activity for details.'} Your settings were not changed.` });
    }
    return undefined;
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    await importFile(file);
  });

  async function importFile(file) {
    const fileName = String(file.name ?? 'file');
    // Read the file once: the same parsed data is validated and, on failure, used to name the
    // file's filaments in the problem list (plain text only).
    const raw = await readBackupText(file);
    const list = raw.ok && Array.isArray(raw.data?.data?.materials) ? raw.data.data.materials : [];
    const names = list.map((m) => (typeof m?.name === 'string' ? m.name.slice(0, 60) : ''));
    const parsed = raw.ok ? validateBackup(raw.data, { bytes: raw.bytes }) : raw;
    if (!parsed.ok) {
      const materials = names.map((name) => ({ name }));
      st.importProblems = { fileName, lines: storageErrorLines(parsed.errors, { materials }) };
      renderBanner();
      log.warn('settings', `Import rejected: ${parsed.errors.length} problem(s)`);
      return;
    }
    st.importProblems = null;
    renderBanner();
    const p = await st.storage.previewImport(parsed.backup);
    const all = p.scope === 'all';
    const r = await Popup.fire({
      icon: 'question',
      titleText: all ? 'Restore this backup?' : 'Replace your settings?',
      text: all
        ? `“${fileName}” is an Export everything file: settings (${p.materials} filaments) and ${p.quotesNew + p.quotesSkipped} saved quotes. Your settings are replaced. ${p.quotesNew} quotes are added to History; ${p.quotesSkipped} already here are kept, and the same quote is never added twice.`
        : `Use the settings in “${fileName}” (${p.materials} filaments)? Your current settings are replaced. Saved quotes are kept.`,
      showCancelButton: true, showDenyButton: true,
      confirmButtonText: all ? 'Restore' : 'Import',
      denyButtonText: all ? 'Export everything first' : 'Export current first',
      cancelButtonText: 'Cancel',
      customClass: { popup: 'rounded-xl bg-base-100 text-base-content', confirmButton: 'btn btn-primary', denyButton: 'btn btn-outline', cancelButton: 'btn btn-ghost', actions: 'gap-2' },
    });
    if (r.isDenied) return doExport(all);
    if (!r.isConfirmed) return undefined;
    try {
      cancelAllSaves(); // the import replaces every setting; an older typed value must not win
      const res = await st.storage.importBackup(parsed.backup);
      log.info('settings', all ? `Backup restored: ${res.quotesAdded} quotes added, ${res.quotesSkipped} skipped` : 'Settings imported');
      await reload();
      toast(all ? 'Backup restored' : 'Settings imported', {
        text: all ? `Settings replaced; ${res.quotesAdded} quotes added to History.` : `${res.materials} filaments and all settings loaded.`,
      });
    } catch (e) {
      log.error('settings', `Import failed: ${e?.message ?? e}`);
      toast('Import failed', { icon: 'error', text: `${e?.message ?? 'Nothing was changed.'}` });
    }
    return undefined;
  }

  function renderBanner() {
    if (!st.importProblems) {
      bannerSlot.replaceChildren(h('div', { class: 'hidden md:block' }, reminder()));
      return;
    }
    const { fileName, lines } = st.importProblems;
    const shown = lines.slice(0, 12);
    const more = lines.length - shown.length;
    const again = h('button', { class: 'btn btn-sm max-lg:h-11', text: 'Choose another file', attrs: { type: 'button' } });
    const dismiss = h('button', { class: 'btn btn-sm btn-ghost max-lg:h-11', text: 'Dismiss', attrs: { type: 'button' } });
    again.addEventListener('click', () => fileInput.click());
    dismiss.addEventListener('click', () => { st.importProblems = null; renderBanner(); });
    bannerSlot.replaceChildren(h('div', { class: 'alert alert-error flex flex-col lg:flex-row items-start gap-x-4 gap-y-2 text-left py-3', attrs: { role: 'alert' }, testid: 'alert-import-error' },
      h('div', { class: 'flex items-start gap-2 min-w-0 flex-1' }, icon('err', 'w-6 h-6'),
        h('div', { class: 'min-w-0' },
          h('h3', { class: 'font-semibold break-words' }, `Couldn't import “${fileName}”. Nothing was changed. `,
            h('span', { class: 'font-normal text-sm', text: `Fix ${lines.length === 1 ? 'this problem' : `these ${lines.length} problems`} in the file, or choose another file:` })),
          h('ul', { class: 'text-sm list-disc pl-5 mt-1 break-words' }, ...shown.map((l) => h('li', { text: l })),
            more > 0 ? h('li', { text: `…and ${more} more.` }) : null))),
      h('div', { class: 'flex gap-2 shrink-0 max-lg:w-full max-lg:pl-8' }, again, dismiss)));
  }

  // ---------- page
  async function reload() {
    st.s = await st.storage.getSettings();
    st.lastExport = await st.storage.getMeta('lastExportAt');
    st.errors.clear();
    st.groupOf.clear();
    errorSlots.clear();
    rechecks.clear();
    badges.clear();
    summaries.clear();
    summaryEls.clear();
    st.editing = null;
    st.draft = null;
    closeSheet();
    toolbar.replaceChildren(...backupButtons(false));
    renderBanner();
    grid.replaceChildren(filamentsCard(), machineCard(), packagingCard(), markupsCard(), backupCard());
    st.justSaved = false;
    refreshStatus();
  }

  // Crossing 768 / 1024 px (rotate, resize): accordion and filament layout follow.
  const onBreakpoint = () => {
    if (!root.isConnected) {
      mqPhone.removeEventListener?.('change', onBreakpoint);
      mqWide.removeEventListener?.('change', onBreakpoint);
      return;
    }
    if (!st.s) return;
    grid.querySelectorAll('details[data-acc]').forEach((d) => { d.open = !isPhone() || Boolean(st.acc[d.dataset.acc]); });
    if (st.editing !== null) {
      closeSheet();
      showEditor();
    }
  };
  const mqPhone = window.matchMedia('(max-width: 767px)');
  const mqWide = window.matchMedia('(min-width: 1024px)');
  mqPhone.addEventListener?.('change', onBreakpoint);
  mqWide.addEventListener?.('change', onBreakpoint);

  // Leaving Settings (route change): save what is pending now and drop the screen-size listeners.
  onLeave(root, () => {
    flushSaves();
    mqPhone.removeEventListener?.('change', onBreakpoint);
    mqWide.removeEventListener?.('change', onBreakpoint);
  });

  refreshStatus();
  getStorage()
    .then(async (storage) => {
      st.storage = storage;
      await reload();
    })
    .catch((e) => {
      log.error('settings', `Storage unavailable: ${e?.message ?? e}`);
      grid.replaceChildren(h('div', { class: 'alert alert-error', attrs: { role: 'alert' }, testid: 'settings-error' },
        icon('err'), h('span', { text: e?.message ?? 'Settings could not be loaded. Reload the page.' })));
    });

  return root;
}
