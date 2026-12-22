// App shell: nav state, step bar and placeholder views for each route.
import { QUOTE_STEPS } from '../app/index.js';
import { createSettingsView } from './screens/settings.js';
import { createHistoryView, createQuoteView } from './screens/history.js';
import { leaveView } from './components/dom.js';

const VIEW_TITLES = { history: 'History', settings: 'Settings' };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Marks the current Quote / History / Settings item in both navs. */
export function setActiveNav(doc, key) {
  doc.querySelectorAll('[data-nav]').forEach((a) => {
    if (a.dataset.nav === key) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

/** Step bar: DaisyUI steps on ≥640 px, "Step n of 4" + progress bar below (DESIGN_SPEC §6.7, §11.1). */
export function renderStepBar(container, step) {
  const ul = el('ul', 'steps w-full py-2 text-sm hidden sm:grid');
  QUOTE_STEPS.forEach((s, i) => {
    const n = i + 1;
    const li = el('li', `step${n <= step ? ' step-primary' : ''}${n === step ? ' font-semibold' : ''}`);
    li.dataset.content = n < step ? '✓' : String(n);
    if (n < step) {
      // DEF-005: completed steps are buttons (DESIGN_SPEC §11.1 "reachable steps are buttons data-go").
      const b = el('button', 'link link-hover min-h-11 px-1', s.label);
      b.type = 'button';
      b.dataset.go = String(n);
      b.addEventListener('click', () => { container.ownerDocument.defaultView.location.hash = `#/${s.path}`; });
      li.append(b);
    } else li.append(el('span', '', s.label));
    if (n === step) li.setAttribute('aria-current', 'step');
    ul.append(li);
  });

  const compact = el('div', 'sm:hidden py-2');
  compact.dataset.testid = 'step-compact';
  const line = el('div', 'flex items-baseline justify-between gap-2 text-sm');
  const where = el('span', 'min-w-0', `Step ${step} of 4 · `);
  where.append(el('b', '', QUOTE_STEPS[step - 1].label));
  line.append(where);
  if (step < QUOTE_STEPS.length) line.append(el('span', 'text-base-content/70 truncate', `Next: ${QUOTE_STEPS[step].label}`));
  const bar = el('progress', 'progress progress-primary w-full h-1.5 mt-1.5');
  bar.value = step;
  bar.max = QUOTE_STEPS.length;
  bar.setAttribute('aria-hidden', 'true'); // visible "Step N of 4" text already says this
  compact.append(line, bar);

  container.replaceChildren(ul, compact);
}

/** Empty placeholder view; the real screens replace it. */
function placeholder(title) {
  const wrap = el('section', 'step-in flex flex-col gap-2');
  const h1 = el('h1', 'text-2xl font-semibold', title);
  h1.tabIndex = -1;
  wrap.append(h1, el('p', 'text-base-content/70', 'This screen is not built yet.'));
  return wrap;
}

/** Built screens (FE-005 Settings, FE-006 History); other routes keep the placeholder. */
function screenFor(route) {
  if (route.name === 'settings') return createSettingsView();
  if (route.name === 'history' && route.id) {
    const [id, flag] = route.id.split('?');
    return createQuoteView(id, { duplicate: flag === 'duplicate' });
  }
  if (route.name === 'history') return createHistoryView();
  return null;
}

/** View key for a route: 'new' | 'review' | 'details' | 'result' | 'history' | 'settings'. */
export function viewKey(route) {
  return route.name === 'quote' ? QUOTE_STEPS[route.step - 1].path : route.name;
}

/**
 * Renders a route into the shell.
 * @param {Document} doc
 * @param {object} route from parseHash
 * @param {Record<string, (ctx: { doc: Document, route: object, bar: HTMLElement }) => HTMLElement>} [views]
 *   screen renderers by view key; a route without one shows the placeholder
 * @returns {string} the view title (used for document.title)
 */
export function renderRoute(doc, route, views = {}) {
  const main = doc.getElementById('main');
  const region = doc.getElementById('stepbar-region');
  setActiveNav(doc, route.name);

  let title;
  if (route.name === 'quote') {
    title = QUOTE_STEPS[route.step - 1].label;
    region.hidden = false;
    renderStepBar(doc.getElementById('stepbar'), route.step);
  } else {
    title = VIEW_TITLES[route.name];
    region.hidden = true;
  }
  // Let the old view finish pending saves and drop its listeners before it is replaced.
  for (const old of main.children) leaveView(old);
  // Each view owns the sticky action bar; start every route with it empty and hidden.
  const bar = doc.getElementById('bar');
  if (bar) {
    bar.replaceChildren();
    bar.hidden = true;
  }
  const render = views[viewKey(route)];
  const view = (render ? render({ doc, route, bar }) : null) ?? screenFor(route) ?? placeholder(title);
  view.dataset.testid ??= `view-${route.name}`;
  main.replaceChildren(view);
  doc.title = `${title} · Sukat3D`;
  return title;
}
