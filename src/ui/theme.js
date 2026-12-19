// Light/dark theme (DESIGN_SPEC §5, §12.1): follow prefers-color-scheme until the
// user picks one with the header toggle; the pick is kept in localStorage.

export const THEMES = Object.freeze({ light: 'sukat', dark: 'sukat-dark' });
export const THEME_STORAGE_KEY = 'print-costing.theme';

const valid = (t) => t === THEMES.light || t === THEMES.dark;

/** Stored choice wins; otherwise the system setting decides. */
export function resolveTheme(stored, prefersDark) {
  if (valid(stored)) return stored;
  return prefersDark ? THEMES.dark : THEMES.light;
}

export function nextTheme(current) {
  return current === THEMES.dark ? THEMES.light : THEMES.dark;
}

export function isDark(theme) {
  return theme === THEMES.dark;
}

/**
 * Returns window.localStorage, or null when touching it throws (SecurityError when
 * site data / cookies are blocked, some sandboxed iframes). Never throws.
 * @param {{ localStorage?: Storage }} win
 */
export function getLocalStorage(win) {
  try {
    return win?.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Subscribes to a MediaQueryList's change event; falls back to the legacy
 * addListener() for Safari < 14. Returns false when neither exists.
 */
export function onMediaChange(mql, handler) {
  if (typeof mql?.addEventListener === 'function') {
    mql.addEventListener('change', handler);
    return true;
  }
  if (typeof mql?.addListener === 'function') {
    mql.addListener(handler);
    return true;
  }
  return false;
}

/** Reads the saved theme; returns null when missing, invalid or storage is blocked. */
export function readStoredTheme(storage) {
  try {
    const v = storage?.getItem(THEME_STORAGE_KEY) ?? null;
    return valid(v) ? v : null;
  } catch {
    return null;
  }
}

/** Saves the theme; returns false when storage is unavailable (private mode, quota). */
export function storeTheme(storage, theme) {
  if (!valid(theme)) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

export function applyTheme(doc, theme) {
  doc.documentElement.setAttribute('data-theme', theme);
}
