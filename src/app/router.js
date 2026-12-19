// Hash router (ARCHITECTURE §9: hash routes so GitHub Pages never needs a 404 trick).
// Pure helpers are exported for unit tests; startRouter() wires them to window.

export const DEFAULT_HASH = '#/new';

/** The four quote steps, in order (DESIGN_SPEC §6.7 labels). */
export const QUOTE_STEPS = [
  { path: 'new', label: 'New quote' },
  { path: 'review', label: 'Review' },
  { path: 'details', label: 'Details' },
  { path: 'result', label: 'Result' },
];

/**
 * Turns a location hash into a route.
 * @param {string} hash e.g. "#/review", "#/history/12", "" or "#/nope"
 * @returns {{ name: 'quote'|'history'|'settings', step?: number, id?: string, known: boolean }}
 */
export function parseHash(hash) {
  const path = String(hash ?? '').replace(/^#\/?/, '').replace(/\/+$/, '');
  const [head = '', id, ...rest] = path.split('/');
  const stepIndex = QUOTE_STEPS.findIndex((s) => s.path === head);
  if (stepIndex >= 0 && id === undefined) return { name: 'quote', step: stepIndex + 1, known: true };
  if (head === 'settings' && id === undefined) return { name: 'settings', known: true };
  if (head === 'history' && rest.length === 0) {
    if (id === undefined) return { name: 'history', known: true };
    if (id !== '') {
      // A malformed escape (e.g. "%E0") makes decodeURIComponent throw URIError;
      // treat it as an unknown route so the app falls back to #/new instead of crashing.
      try {
        return { name: 'history', id: decodeURIComponent(id), known: true };
      } catch {
        return { name: 'quote', step: 1, known: false };
      }
    }
  }
  return { name: 'quote', step: 1, known: false };
}

/** Builds the hash for a route (inverse of parseHash for known routes). */
export function routeToHash(route) {
  if (route.name === 'settings') return '#/settings';
  if (route.name === 'history') return route.id ? `#/history/${encodeURIComponent(route.id)}` : '#/history';
  const step = QUOTE_STEPS[(route.step ?? 1) - 1] ?? QUOTE_STEPS[0];
  return `#/${step.path}`;
}

/** Which main-nav item (Quote / History / Settings) a route belongs to. */
export function navKey(route) {
  return route.name;
}

/**
 * Starts listening to hash changes. Unknown or empty hashes are replaced with
 * the default route (no extra history entry).
 * @param {(route: ReturnType<typeof parseHash>) => void} onChange
 * @param {Window} [win]
 * @returns {() => void} stop function
 */
export function startRouter(onChange, win = window) {
  const handle = () => {
    const route = parseHash(win.location.hash);
    if (!route.known) {
      win.history.replaceState(null, '', DEFAULT_HASH);
    }
    onChange(route);
  };
  win.addEventListener('hashchange', handle);
  handle();
  return () => win.removeEventListener('hashchange', handle);
}
