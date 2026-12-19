// Small DOM helpers for the screens: createElement + textContent only (never innerHTML with data).

/**
 * @param {string} tag
 * @param {string|object} [props] class string, or { class, text, attrs, dataset, on, ...properties }
 * @param {...(Node|string|null|undefined|false)} children
 */
export function h(tag, props, ...children) {
  const node = document.createElement(tag);
  const p = typeof props === 'string' ? { class: props } : (props ?? {});
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = String(v);
    else if (k === 'attrs') for (const [a, av] of Object.entries(v)) { if (av !== undefined && av !== null && av !== false) node.setAttribute(a, av === true ? '' : String(av)); }
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'testid') node.dataset.testid = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    else node[k] = v;
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

// Heroicons-style outline paths (static strings, never data).
const ICONS = {
  warn: ['M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z'],
  err: [['circle', { cx: 12, cy: 12, r: 9 }], 'M12 8v5m0 3h.01'],
  ok: ['m5 12 4.5 4.5L19 7'],
  x: ['M6 6l12 12M18 6 6 18'],
  plus: ['M12 5v14M5 12h14'],
  img: [['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }], ['circle', { cx: 9, cy: 10, r: 2 }], 'm21 16-5-5-9 9'],
  up: ['M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 7.97', 'M12 12v8m0-8-3 3m3-3 3 3'],
  zoom: [['circle', { cx: 11, cy: 11, r: 6.5 }], 'm20 20-4.2-4.2M11 8.5v5M8.5 11h5'],
  lock: [['rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }], 'M8 11V8a4 4 0 0 1 8 0v3'],
};

/** Decorative inline SVG icon (aria-hidden). */
export function icon(name, cls = 'w-4 h-4 shrink-0', strokeWidth = 2) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', cls);
  for (const part of ICONS[name] ?? []) {
    const [tag, attrs] = typeof part === 'string' ? ['path', { d: part }] : part;
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    svg.append(n);
  }
  return svg;
}

/** Visible heading for a view; focusable so the router can move focus to it. */
export function heading(text, cls = 'text-2xl font-semibold') {
  const n = h('h1', cls, text);
  n.tabIndex = -1;
  return n;
}
