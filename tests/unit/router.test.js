import { describe, it, expect, vi } from 'vitest';
import { parseHash, routeToHash, startRouter, DEFAULT_HASH } from '../../src/app/index.js';

describe('parseHash', () => {
  it.each([
    ['#/new', { name: 'quote', step: 1, known: true }],
    ['#/review', { name: 'quote', step: 2, known: true }],
    ['#/details', { name: 'quote', step: 3, known: true }],
    ['#/result', { name: 'quote', step: 4, known: true }],
    ['#/history', { name: 'history', known: true }],
    ['#/history/', { name: 'history', known: true }],
    ['#/settings', { name: 'settings', known: true }],
    ['#/history/q%2012', { name: 'history', id: 'q 12', known: true }],
  ])('%s', (hash, route) => {
    expect(parseHash(hash)).toEqual(route);
  });

  it.each(['', '#', '#/', '#/nope', '#/settings/x', '#/history/1/2', '#/new/1', undefined, null])(
    'falls back to step 1 for %s',
    (hash) => {
      expect(parseHash(hash)).toEqual({ name: 'quote', step: 1, known: false });
    },
  );
});

describe('routeToHash', () => {
  it.each(['#/new', '#/review', '#/details', '#/result', '#/history', '#/settings', '#/history/q%2012'])(
    'round-trips %s',
    (hash) => {
      expect(routeToHash(parseHash(hash))).toBe(hash);
    },
  );
  it('clamps an out-of-range step to New quote', () => {
    expect(routeToHash({ name: 'quote', step: 9 })).toBe('#/new');
  });
});

function fakeWindow(hash) {
  const listeners = {};
  return {
    location: { hash },
    history: { replaceState: vi.fn() },
    addEventListener: (t, fn) => { listeners[t] = fn; },
    removeEventListener: vi.fn((t) => { delete listeners[t]; }),
    fire(t) { listeners[t]?.(); },
    listeners,
  };
}

describe('startRouter', () => {
  it('renders the current route at once and on every hashchange', () => {
    const win = fakeWindow('#/settings');
    const seen = [];
    startRouter((r) => seen.push(r.name), win);
    win.location.hash = '#/history';
    win.fire('hashchange');
    expect(seen).toEqual(['settings', 'history']);
    expect(win.history.replaceState).not.toHaveBeenCalled();
  });

  it('replaces an unknown hash with the default route', () => {
    const win = fakeWindow('#/bogus');
    const onChange = vi.fn();
    startRouter(onChange, win);
    expect(win.history.replaceState).toHaveBeenCalledWith(null, '', DEFAULT_HASH);
    expect(onChange).toHaveBeenCalledWith({ name: 'quote', step: 1, known: false });
  });

  it('stop() removes the listener', () => {
    const win = fakeWindow('#/new');
    const stop = startRouter(() => {}, win);
    stop();
    expect(win.listeners.hashchange).toBeUndefined();
  });
});

describe('malformed history ids (review #4, blocking 1)', () => {
  it.each(['#/history/%E0', '#/history/%', '#/history/%ZZ', '#/history/abc%E0%A4'])('%s → unknown route, no throw', (hash) => {
    expect(() => parseHash(hash)).not.toThrow();
    expect(parseHash(hash)).toEqual({ name: 'quote', step: 1, known: false });
  });

  it('still decodes valid escapes', () => {
    expect(parseHash('#/history/a%20b')).toEqual({ name: 'history', id: 'a b', known: true });
  });

  it('startRouter falls back to #/new instead of throwing', () => {
    const listeners = {};
    const win = {
      location: { hash: '#/history/%E0' },
      history: { replaceState: vi.fn() },
      addEventListener: (t, f) => { listeners[t] = f; },
      removeEventListener: () => {},
    };
    const onChange = vi.fn();
    expect(() => startRouter(onChange, win)).not.toThrow();
    expect(win.history.replaceState).toHaveBeenCalledWith(null, '', DEFAULT_HASH);
    expect(onChange).toHaveBeenCalledWith({ name: 'quote', step: 1, known: false });
  });
});
