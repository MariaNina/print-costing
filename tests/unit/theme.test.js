import { describe, it, expect, vi } from 'vitest';
import {
  THEMES, THEME_STORAGE_KEY, getLocalStorage, onMediaChange, resolveTheme, nextTheme, isDark, readStoredTheme, storeTheme, applyTheme,
} from '../../src/ui/theme.js';

const memoryStorage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
};
const blockedStorage = {
  getItem() { throw new Error('SecurityError'); },
  setItem() { throw new Error('QuotaExceededError'); },
};

describe('theme helpers', () => {
  it('follows the system setting when nothing is saved', () => {
    expect(resolveTheme(null, false)).toBe(THEMES.light);
    expect(resolveTheme(null, true)).toBe(THEMES.dark);
  });

  it('a saved choice wins over the system setting', () => {
    expect(resolveTheme(THEMES.light, true)).toBe(THEMES.light);
    expect(resolveTheme(THEMES.dark, false)).toBe(THEMES.dark);
  });

  it('ignores an invalid saved value', () => {
    expect(resolveTheme('printquote', true)).toBe(THEMES.dark);
    expect(readStoredTheme(memoryStorage({ [THEME_STORAGE_KEY]: 'neon' }))).toBeNull();
  });

  it('toggles between light and dark', () => {
    expect(nextTheme(THEMES.light)).toBe(THEMES.dark);
    expect(nextTheme(THEMES.dark)).toBe(THEMES.light);
    expect(nextTheme(undefined)).toBe(THEMES.dark);
    expect(isDark(THEMES.dark)).toBe(true);
    expect(isDark(THEMES.light)).toBe(false);
  });

  it('stores and reads the choice', () => {
    const s = memoryStorage();
    expect(readStoredTheme(s)).toBeNull();
    expect(storeTheme(s, THEMES.dark)).toBe(true);
    expect(s.map.get(THEME_STORAGE_KEY)).toBe('sukat-dark');
    expect(readStoredTheme(s)).toBe(THEMES.dark);
  });

  it('refuses to store an invalid theme', () => {
    const s = memoryStorage();
    expect(storeTheme(s, 'bogus')).toBe(false);
    expect(s.map.size).toBe(0);
  });

  it('survives blocked storage', () => {
    expect(readStoredTheme(blockedStorage)).toBeNull();
    expect(storeTheme(blockedStorage, THEMES.dark)).toBe(false);
    expect(readStoredTheme(undefined)).toBeNull();
  });

  it('applies the theme to <html data-theme>', () => {
    const attrs = {};
    const doc = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } };
    applyTheme(doc, THEMES.dark);
    expect(attrs['data-theme']).toBe('sukat-dark');
  });
});

describe('getLocalStorage (review #4, blocking 2)', () => {
  it('returns null instead of throwing when the localStorage getter throws', () => {
    const win = {};
    Object.defineProperty(win, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
    expect(() => getLocalStorage(win)).not.toThrow();
    expect(getLocalStorage(win)).toBeNull();
  });

  it('returns the storage when it is available', () => {
    const store = memoryStorage();
    expect(getLocalStorage({ localStorage: store })).toBe(store);
  });

  it('returns null for a missing window or storage', () => {
    expect(getLocalStorage(undefined)).toBeNull();
    expect(getLocalStorage({})).toBeNull();
  });

  it('a null store from a blocked getter flows through read/store safely', () => {
    const win = {};
    Object.defineProperty(win, 'localStorage', { get() { throw new Error('SecurityError'); } });
    const store = getLocalStorage(win);
    expect(readStoredTheme(store)).toBeNull();
    expect(storeTheme(store, THEMES.dark)).toBe(false);
  });
});

describe('onMediaChange (review #4, item 7)', () => {
  it('uses addEventListener when present', () => {
    const mql = { addEventListener: vi.fn(), addListener: vi.fn() };
    const fn = () => {};
    expect(onMediaChange(mql, fn)).toBe(true);
    expect(mql.addEventListener).toHaveBeenCalledWith('change', fn);
    expect(mql.addListener).not.toHaveBeenCalled();
  });

  it('falls back to addListener on Safari < 14', () => {
    const mql = { addListener: vi.fn() };
    const fn = () => {};
    expect(onMediaChange(mql, fn)).toBe(true);
    expect(mql.addListener).toHaveBeenCalledWith(fn);
  });

  it('returns false when neither exists', () => {
    expect(onMediaChange({}, () => {})).toBe(false);
    expect(onMediaChange(null, () => {})).toBe(false);
  });
});
