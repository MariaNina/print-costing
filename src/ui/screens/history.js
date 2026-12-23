// History screen (FE-006, UX-003 HI-001/HI-002): newest-first list with search and paging
// (15 per page, read from storage page by page, so 1,000+ quotes stay smooth), a read-only view
// of one saved quote from its snapshot (AC-004), and Duplicate, which prices the saved inputs
// with today's settings as a NEW quote (REQ-041). Text goes in via textContent only (SEC-05).
import { log } from '../../log/index.js';
import { storageReady } from '../../app/storage-ready.js';
import { repriceDuplicate } from '../../app/reprice.js';
import { toast } from '../components/toasts.js';
import { h, icon, onLeave } from '../components/dom.js';
import { fitHeadline } from '../format.js';
import {
  PAGE_SIZE, clampPage, countText, pageCount, pagerItems, quoteViewModel, rowValues, showingText,
} from './history-model.js';

const SEARCH_DELAY_MS = 200;

// Kept while the app is open so "Back to history" returns to the same page and search.
const listState = { term: '', page: 1 };

/** Compares the settings that go into a quote snapshot. */
const settingsKey = (s) => JSON.stringify([s.materials, s.printerProfile, s.pricingSettings]);

function heading(text, cls = 'text-2xl font-semibold leading-tight') {
  const h1 = h('h1', { class: `${cls} outline-none`, text });
  h1.tabIndex = -1;
  return h1;
}

function errorBox(root, e, what) {
  log.error('history', `${what}: ${e?.message ?? e}`);
  root.append(h('div', { class: 'alert alert-error mt-3', attrs: { role: 'alert' }, testid: 'history-error' }, icon('err'),
    h('span', { text: e?.message ?? `${what}. Reload the page.` })));
}

/**
 * The History list view.
 * @param {{ getStorage?: () => Promise<any>, navigate?: (hash: string) => void }} [opts]
 */
export function createHistoryView({ getStorage = storageReady, navigate = (hash) => { window.location.hash = hash; } } = {}) {
  const root = h('section', { class: 'step-in flex flex-col', testid: 'view-history' });
  const h1 = heading('History');
  const count = h('p', { class: 'text-sm text-base-content/70', testid: 'history-count' });
  const head = h('div', { class: 'flex flex-wrap items-center gap-x-4 gap-y-2' },
    h('div', { class: 'mr-auto min-w-0 flex flex-wrap items-baseline gap-x-3' }, h1, count));
  const body = h('div', { class: 'mt-3' }, h('p', { class: 'text-base-content/70', text: 'Loading saved quotes…' }));
  root.append(head, body);

  let storage;
  let total = 0;
  let searchBar;
  let searchInput;
  let timer;
  let seq = 0;

  function actions(v, cardStyle) {
    const cls = cardStyle ? 'btn btn-outline border-base-content/30 h-11 min-h-11' : 'btn btn-ghost btn-sm max-xl:btn-square';
    const labelCls = cardStyle ? '' : 'max-xl:sr-only';
    const open = h('a', {
      class: cls, attrs: { href: `#/history/${v.id}`, 'aria-label': `Open ${v.title}`, title: 'Open' }, testid: 'btn-open',
    }, icon('eye', 'w-4 h-4'), h('span', { class: labelCls, text: 'Open' }));
    const dup = h('button', {
      class: cls, attrs: { type: 'button', 'aria-label': `Duplicate ${v.title} with today's settings`, title: 'Re-price with today’s settings' }, testid: 'btn-dup',
    }, icon('dup', 'w-4 h-4'), h('span', { class: labelCls, text: 'Duplicate' }));
    dup.addEventListener('click', () => navigate(`#/history/${v.id}?duplicate`));
    return [open, dup];
  }

  function noMatch(term) {
    const clear = h('button', { class: 'btn btn-outline btn-sm max-lg:h-11 mt-3', text: 'Clear search', attrs: { type: 'button' } });
    clear.addEventListener('click', () => {
      searchInput.value = '';
      listState.term = '';
      listState.page = 1;
      paint();
      searchInput.focus();
    });
    return h('div', { class: 'py-10 text-center', testid: 'history-no-match' },
      h('p', { class: 'font-medium', text: `No quotes match “${term}”.` }),
      h('p', { class: 'text-sm text-base-content/70 mt-1', text: 'Search looks at item names only.' }), clear);
  }

  function nameCell(v) {
    return h('span', { class: `block truncate ${v.untitled ? 'italic text-base-content/70' : 'font-medium'}`, text: v.title, attrs: { title: v.title } });
  }

  function table(rows, term) {
    const th = (t, sub, cls = 'text-right whitespace-nowrap') => h('th', { class: cls, attrs: { scope: 'col' } }, t,
      sub ? h('br') : null, sub ? h('span', { class: 'font-normal text-base-content/70', text: sub }) : null);
    const tbody = h('tbody');
    if (!rows.length) tbody.append(h('tr', {}, h('td', { attrs: { colspan: 8 } }, noMatch(term))));
    for (const v of rows) {
      tbody.append(h('tr', { class: 'hover:bg-base-200/60', testid: 'history-row' },
        h('td', { class: 'whitespace-nowrap tabular-nums', text: v.date }),
        h('td', { class: 'max-w-[14rem] xl:max-w-[26rem]' }, nameCell(v)),
        h('td', { class: 'text-right tabular-nums', text: v.quantity }),
        h('td', { class: 'text-right tabular-nums whitespace-nowrap', text: v.wholesale }),
        h('td', { class: 'text-right tabular-nums whitespace-nowrap', text: v.retail }),
        h('td', { class: 'text-right tabular-nums whitespace-nowrap', text: v.directOrder }),
        h('td', { class: 'text-right tabular-nums whitespace-nowrap', text: v.ecommerce }),
        h('td', { class: 'text-right whitespace-nowrap' }, ...actions(v, false))));
    }
    return h('div', { class: 'hidden lg:block overflow-x-auto rounded-xl border border-base-300 bg-base-100' },
      h('table', { class: 'table table-sm', testid: 'history-table' },
        h('thead', {}, h('tr', { class: 'bg-base-200 text-sm font-semibold text-base-content' },
          th('Date saved', null, 'whitespace-nowrap'), th('Item name', null, ''), th('Qty', null, 'text-right'),
          th('Wholesale', 'per piece'), th('Retail', 'per piece'), th('Direct order', 'order total'), th('E-commerce', 'listing price'),
          h('th', { attrs: { scope: 'col' } }, h('span', { class: 'sr-only', text: 'Actions' })))),
        tbody));
  }

  function cards(rows, term) {
    const wrap = h('div', { class: 'lg:hidden grid gap-2 md:gap-3 md:grid-cols-2' });
    if (!rows.length) wrap.append(h('div', { class: 'rounded-xl border border-base-300 bg-base-100 md:col-span-2' }, noMatch(term)));
    for (const v of rows) {
      const dl = h('dl', { class: 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm mt-2 mb-2' },
        h('dt', { class: 'text-base-content/70', text: 'Wholesale /pc' }), h('dd', { class: 'text-right tabular-nums', text: v.wholesale }),
        h('dt', { class: 'text-base-content/70', text: 'Retail /pc' }), h('dd', { class: 'text-right tabular-nums font-semibold', text: v.retail }),
        h('dt', { class: 'text-base-content/70', text: 'Direct order' }), h('dd', { class: 'text-right tabular-nums', text: v.directOrder }),
        h('dt', { class: 'text-base-content/70', text: 'E-commerce' }), h('dd', { class: 'text-right tabular-nums', text: v.ecommerce }));
      wrap.append(h('div', { class: 'rounded-xl border border-base-300 bg-base-100 p-3 flex flex-col min-w-0', testid: 'history-card' },
        h('div', { class: `line-clamp-2 break-words ${v.untitled ? 'italic text-base-content/70' : 'font-medium'}`, text: v.title, attrs: { title: v.title } }),
        h('div', { class: 'text-sm text-base-content/70 tabular-nums', text: `${v.date} · Qty ${v.quantity}` }),
        dl, h('div', { class: 'grid grid-cols-2 gap-2 mt-auto' }, ...actions(v, true))));
    }
    return wrap;
  }

  function pager(page, pages, offset, shown, matched, term) {
    const foot = h('div', { class: 'flex flex-wrap items-center gap-3 mt-3', testid: 'history-pager' },
      h('p', { class: 'text-sm text-base-content/70 mr-auto tabular-nums', text: showingText(offset, shown, matched, term), testid: 'history-showing' }));
    if (pages <= 1) return foot;
    const go = (n) => {
      listState.page = n;
      paint().then(() => root.querySelector('[data-testid="history-pager"]')?.scrollIntoView?.({ block: 'nearest' }));
    };
    const btn = (n) => {
      const on = n === page;
      const b = h('button', { class: `join-item btn btn-sm max-md:h-11 ${on ? 'btn-primary' : 'btn-outline border-base-content/50'}`, text: String(n), attrs: { type: 'button', 'aria-label': `Page ${n}`, 'aria-current': on ? 'page' : null } });
      b.addEventListener('click', () => go(n));
      return b;
    };
    const prev = h('button', { class: 'join-item btn btn-sm btn-outline border-base-content/50 max-md:h-11 max-md:min-w-11', attrs: { type: 'button', 'aria-label': 'Previous page', disabled: page === 1 }, testid: 'page-prev' },
      icon('left', 'w-4 h-4'), h('span', { class: 'hidden sm:inline', text: 'Previous' }));
    const next = h('button', { class: 'join-item btn btn-sm btn-outline border-base-content/50 max-md:h-11 max-md:min-w-11', attrs: { type: 'button', 'aria-label': 'Next page', disabled: page === pages }, testid: 'page-next' },
      h('span', { class: 'hidden sm:inline', text: 'Next' }), icon('right', 'w-4 h-4'));
    prev.addEventListener('click', () => go(page - 1));
    next.addEventListener('click', () => go(page + 1));
    const nums = h('span', { class: 'hidden sm:contents' }, ...pagerItems(page, pages).map((n) => (n === '…'
      ? h('span', { class: 'join-item btn btn-sm btn-disabled max-md:h-11', text: '…', attrs: { 'aria-hidden': 'true' } })
      : btn(n))));
    const compact = h('span', { class: 'sm:hidden join-item btn btn-sm btn-disabled max-md:h-11 tabular-nums', text: `${page} / ${pages}` });
    foot.append(h('nav', { class: 'join', attrs: { 'aria-label': 'Pages' } }, prev, nums, compact, next));
    return foot;
  }

  function emptyState() {
    const restore = h('a', { class: 'btn btn-ghost h-11', attrs: { href: '#/settings' } }, icon('up', 'w-4 h-4'), 'Restore a backup');
    return h('section', { class: 'rounded-xl border border-base-300 bg-base-100 py-16 px-4 flex flex-col items-center text-center gap-3', testid: 'history-empty' },
      h('span', { class: 'text-base-content/70' }, icon('box', 'w-12 h-12')),
      h('h2', { class: 'text-lg font-semibold', text: 'No saved quotes yet' }),
      h('p', { class: 'text-base-content/70 max-w-md', text: 'Quotes you save on the Result step show up here, newest first, with the settings they were made with.' }),
      h('div', { class: 'flex flex-wrap justify-center gap-2' },
        h('a', { class: 'btn btn-primary h-11', attrs: { href: '#/new' } }, icon('plus'), 'New quote'), restore));
  }

  function ensureSearch() {
    if (searchBar) return;
    searchInput = h('input', {
      class: 'grow min-w-0', attrs: { id: 'hist-search', type: 'search', placeholder: 'Search item names, e.g. keychain', autocomplete: 'off', maxlength: 120 }, testid: 'history-search',
    });
    searchInput.value = listState.term;
    searchInput.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        listState.term = searchInput.value;
        listState.page = 1;
        paint();
      }, SEARCH_DELAY_MS);
    });
    searchBar = h('div', { class: 'flex items-center gap-2 w-full md:w-auto max-md:sticky max-md:top-0 max-md:z-20 max-md:-mx-4 max-md:px-4 max-md:py-2 max-md:bg-base-200 max-md:order-first', testid: 'history-search-bar' },
      h('label', { class: 'text-sm font-medium whitespace-nowrap max-md:sr-only', text: 'Search by item name', attrs: { for: 'hist-search' } }),
      h('label', { class: 'input input-bordered input-sm max-md:h-11 flex items-center gap-2 border-base-content/50 min-w-0 w-full md:w-72 bg-base-100' },
        icon('search', 'w-4 h-4 text-base-content/70'), searchInput));
    head.append(searchBar);
  }

  async function paint() {
    const mine = ++seq;
    const term = listState.term.trim();
    total = await storage.countQuotes();
    if (mine !== seq) return;
    count.textContent = countText(total);
    if (!total) {
      searchBar?.remove();
      searchBar = null;
      body.replaceChildren(emptyState());
      return;
    }
    ensureSearch();
    // First count the matches, then read only one page (offset/limit in IndexedDB).
    let { total: matched, items } = await storage.searchQuotes(term, { offset: (listState.page - 1) * PAGE_SIZE, limit: PAGE_SIZE });
    const pages = pageCount(matched);
    const page = clampPage(listState.page, pages);
    if (page !== listState.page) {
      listState.page = page;
      ({ total: matched, items } = await storage.searchQuotes(term, { offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE }));
    }
    if (mine !== seq) return;
    const rows = items.map(rowValues);
    const offset = (page - 1) * PAGE_SIZE;
    body.replaceChildren(table(rows, term), cards(rows, term), matched ? pager(page, pages, offset, rows.length, matched, term) : h('span'));
  }

  // Leaving History: a pending search must not repaint (and read storage for) a gone view.
  onLeave(root, () => {
    clearTimeout(timer);
    seq += 1;
  });

  getStorage()
    .then((s) => {
      storage = s;
      return paint();
    })
    .catch((e) => {
      body.replaceChildren();
      errorBox(body, e, 'Saved quotes could not be loaded');
    });

  return root;
}

/**
 * Read-only view of one saved quote, from its saved results and settings snapshot only (AC-004).
 * With `duplicate`, prices the saved inputs with today's settings and shows the copy for review
 * before it is saved as a NEW quote.
 * @param {string} id route id
 * @param {{ duplicate?: boolean, getStorage?: () => Promise<any>, navigate?: (hash: string) => void, now?: () => number }} [opts]
 */
export function createQuoteView(id, { duplicate = false, getStorage = storageReady, navigate = (hash) => { window.location.hash = hash; }, now = () => Date.now() } = {}) {
  const root = h('section', { class: 'step-in flex flex-col gap-3', testid: duplicate ? 'view-duplicate' : 'quote-view' });
  const back = h('a', { class: 'btn btn-ghost btn-sm max-md:h-11 -ml-2 self-start', attrs: { href: '#/history' }, testid: 'btn-back' }, icon('left', 'w-4 h-4'), 'Back to history');
  const h1 = heading(duplicate ? 'Duplicate' : 'Saved quote', 'text-2xl font-semibold leading-tight line-clamp-2 break-words');
  const meta = h('p', { class: 'text-sm text-base-content/70' });
  const badge = h('span');
  const action = h('div', { class: 'flex flex-wrap gap-2 max-sm:w-full' });
  root.append(back, h('div', { class: 'flex flex-wrap items-start gap-3' }, h('div', { class: 'min-w-0 mr-auto' }, h1, meta), badge, action));
  const body = h('div', { class: 'flex flex-col gap-3' });
  root.append(body);

  const numId = /^\d+$/.test(String(id)) ? Number(id) : null;

  function render(vm) {
    h1.textContent = vm.title;
    h1.setAttribute('title', vm.title);
    h1.classList.toggle('italic', vm.untitled);
    meta.textContent = vm.meta;
    const priceCard = (p) => h('div', {
      class: `rounded-xl border p-4 min-w-0 [container-type:inline-size] ${p.highlight ? 'border-primary bg-[var(--brand-tint)]' : 'border-base-300 bg-base-100'}`,
      testid: `price-card-${p.key}`,
    },
    h('div', { class: 'text-xs font-medium uppercase tracking-wide text-base-content/70', text: p.label }),
    fitHeadline(h('div', { class: 'price-fit [--fit-cap:1.875rem] font-semibold tabular-nums tracking-tight whitespace-nowrap', text: p.headline, testid: 'price-headline' })),
    h('div', { class: 'text-sm text-base-content/70 tabular-nums', text: p.range, testid: 'price-range' }),
    h('div', { class: 'text-sm text-base-content/70', text: p.basis }),
    p.profit ? h('div', { class: `text-sm mt-1 tabular-nums ${p.loss ? 'text-error' : ''}`, text: p.loss ? `${p.profit} · Loss` : p.profit, testid: 'price-profit' }) : null);
    const tableRows = (rows, testid) => h('table', { class: 'table table-sm', testid }, h('tbody', {}, ...rows.map((r) => h('tr', { class: r.strong ? 'font-semibold' : '' },
      h('td', {}, r.label, r.note ? h('span', { class: 'font-normal text-base-content/70', text: ` ${r.note}` }) : null),
      h('td', { class: 'text-right tabular-nums whitespace-nowrap', text: r.value }))),
    ...(vm.notes ? [h('tr', {}, h('td', { text: 'Notes' }), h('td', { class: 'text-left whitespace-pre-wrap break-words', text: vm.notes }))] : [])));
    const snapshot = h('section', { class: 'xl:col-span-4 rounded-xl border border-base-300 bg-base-100 p-4 grid gap-3 content-start min-w-0', testid: 'settings-snapshot' },
      h('h2', { class: 'text-lg font-semibold' }, duplicate ? 'Settings used ' : 'Settings used ', h('span', { class: 'text-sm font-normal text-base-content/70', text: duplicate ? '(today)' : '(snapshot)' })),
      ...vm.snapshot.map((g) => h('div', {},
        h('h3', { class: 'text-xs font-medium uppercase tracking-wide text-base-content/70 mb-1', text: g.title }),
        h('dl', { class: 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 text-sm' },
          ...g.items.flatMap(([a, b]) => [h('dt', { class: 'text-base-content/70 break-words', text: a }), h('dd', { class: 'text-right tabular-nums', text: b })])))));
    const costRows = vm.cost;
    body.replaceChildren(
      h('p', {
        class: 'text-sm text-base-content/70',
        text: duplicate
          ? 'This copy is priced with today’s settings. Check it, then save it as a new quote. The original stays as it was.'
          : 'These are the numbers and settings saved with this quote. Editing Settings never changes them; Duplicate makes a new quote priced with today’s settings.',
      }),
      h('div', { class: 'grid gap-4 xl:grid-cols-12 items-start' },
        h('div', { class: 'xl:col-span-8 grid gap-4 min-w-0' },
          h('div', { class: 'grid gap-3 md:gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4' }, ...vm.prices.map(priceCard)),
          h('div', { class: 'grid gap-4 md:grid-cols-2' },
            h('section', { class: 'rounded-xl border border-base-300 bg-base-100 p-4 min-w-0', testid: 'cost-breakdown' }, h('h2', { class: 'text-lg font-semibold mb-1', text: 'Cost breakdown' }), tableRows(costRows, 'cost-table')),
            h('section', { class: 'rounded-xl border border-base-300 bg-base-100 p-4 min-w-0', testid: 'job' }, h('h2', { class: 'text-lg font-semibold mb-1', text: 'Job' }), tableRows(vm.job, 'job-table')))),
        snapshot));
  }

  async function load() {
    const storage = await getStorage();
    const q = numId === null ? undefined : await storage.getQuote(numId);
    if (!q) {
      h1.textContent = 'Quote not found';
      meta.textContent = 'It may have been made in another browser, or the link is wrong.';
      body.replaceChildren(h('a', { class: 'btn btn-primary h-11 self-start', attrs: { href: '#/history' }, text: 'Go to History' }));
      log.warn('history', `Quote ${String(id).slice(0, 12)} not found`);
      return;
    }
    if (!duplicate) {
      badge.replaceChildren(h('span', { class: 'badge badge-neutral gap-1 h-8 px-3 text-sm', testid: 'badge-readonly' }, icon('lock', 'w-4 h-4'), 'Read-only'));
      const dup = h('button', { class: 'btn btn-primary btn-sm max-md:h-11 max-sm:w-full', attrs: { type: 'button' }, testid: 'btn-duplicate' }, icon('dup', 'w-4 h-4'), 'Duplicate with today’s settings');
      dup.addEventListener('click', () => navigate(`#/history/${q.id}?duplicate`));
      action.replaceChildren(dup);
      render(quoteViewModel(q));
      log.debug('history', `Opened quote ${q.id}`);
      return;
    }
    // Duplicate: saved inputs × today's settings (the original is never written to).
    const input = await storage.duplicateQuoteInput(q.id);
    let settings = await storage.getSettings();
    let priced = repriceDuplicate(input, settings);
    if (!priced.ok) {
      log.warn('history', `Duplicate of quote ${q.id} not priced: ${priced.errors.map((e) => e.code).join(', ')}`);
      toast('Can’t duplicate this quote', { icon: 'error', text: priced.message });
      h1.textContent = 'Can’t duplicate this quote';
      meta.textContent = priced.message;
      const open = h('a', { class: 'btn btn-outline h-11 self-start', attrs: { href: `#/history/${q.id}` }, text: 'Open the saved quote' });
      body.replaceChildren(open);
      return;
    }
    const savedOn = quoteViewModel(q).meta.replace(/^Saved /, '').split(' · ')[0];
    const previewVm = () => {
      const vm = quoteViewModel({
        ...priced.draft,
        createdAt: now(),
        settingsSnapshot: { materials: settings.materials, printerProfile: settings.printerProfile, pricingSettings: settings.pricingSettings, resolved: priced.draft.resolved },
      });
      vm.meta = `Copy of the quote saved ${savedOn} · priced with today’s settings · not saved yet`;
      return vm;
    };
    badge.replaceChildren(h('span', { class: 'badge badge-warning gap-1 h-8 px-3 text-sm', text: 'Not saved yet', testid: 'badge-unsaved' }));
    const saveB = h('button', { class: 'btn btn-primary btn-sm max-md:h-11 max-sm:flex-1', attrs: { type: 'button' }, testid: 'btn-save-copy' }, icon('check', 'w-4 h-4'), 'Save as new quote');
    const cancel = h('a', { class: 'btn btn-ghost btn-sm max-md:h-11 max-sm:flex-1', attrs: { href: `#/history/${q.id}` }, text: 'Cancel' });
    saveB.addEventListener('click', async () => {
      saveB.disabled = true;
      try {
        // storage.saveQuote snapshots the settings at save time. If they changed since the
        // preview (e.g. in another tab), re-price and show the new numbers instead of saving
        // results that disagree with the snapshot (AC-004).
        const latest = await storage.getSettings();
        if (settingsKey(latest) !== settingsKey(settings)) {
          const again = repriceDuplicate(input, latest);
          if (!again.ok) throw new Error(again.message);
          settings = latest;
          priced = again;
          render(previewVm());
          saveB.disabled = false;
          log.info('history', `Settings changed while duplicating quote ${q.id}; preview re-priced`);
          toast('Settings changed', { icon: 'info', text: 'The copy was re-priced with the latest settings. Check it, then save again.' });
          return;
        }
        const res = await storage.saveQuote(priced.draft);
        if (!res.ok) throw new Error(res.errors.map((e) => `${e.path}: ${e.message}`).join('; '));
        log.info('history', `Quote ${q.id} duplicated as ${res.id}`);
        toast('Copy saved with today’s settings', { text: 'It is at the top of History. The original is unchanged.' });
        navigate(`#/history/${res.id}`);
      } catch (e) {
        saveB.disabled = false;
        log.error('history', `Duplicate save failed: ${e?.message ?? e}`);
        toast('Couldn’t save the copy', { icon: 'error', text: e?.message ?? 'See Activity for details.' });
      }
    });
    action.replaceChildren(cancel, saveB);
    render(previewVm());
  }

  load().catch((e) => errorBox(body, e, 'This quote could not be loaded'));
  return root;
}
