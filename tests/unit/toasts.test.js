import { describe, it, expect, vi, beforeEach } from 'vitest';

// SweetAlert2 needs a DOM; the unit env is node, so stub it and inspect what toast() passes.
const fire = vi.fn((opts) => opts);
vi.mock('sweetalert2/dist/sweetalert2.esm.js', () => ({ default: { mixin: () => ({ fire }) } }));
vi.mock('sweetalert2/dist/sweetalert2.css', () => ({}));

const { toast, throttleToast, shareColorSchemeQuery } = await import('../../src/ui/components/toasts.js');

describe('toast() (review #4, item 3 / SEC-001)', () => {
  beforeEach(() => {
    fire.mockClear();
    globalThis.window = { matchMedia: () => ({ matches: false }) };
  });

  it('passes the title as plain text (titleText), never as HTML title', () => {
    toast('<img src=x onerror=alert(1)>.stl', { icon: 'info', text: 'x' });
    const opts = fire.mock.calls[0][0];
    expect(opts.titleText).toBe('<img src=x onerror=alert(1)>.stl');
    expect(opts).not.toHaveProperty('title');
    expect(opts).not.toHaveProperty('html');
    expect(opts.text).toBe('x');
  });

  it('places the toast top-centre on phones and top-end otherwise', () => {
    toast('a');
    expect(fire.mock.calls[0][0].position).toBe('top-end');
    globalThis.window = { matchMedia: () => ({ matches: true }) };
    toast('b');
    expect(fire.mock.calls[1][0].position).toBe('top');
  });
});

describe('throttleToast (review #4, item 5)', () => {
  it('fires at most once per interval and again after it passes', () => {
    let t = 0;
    const fn = vi.fn();
    const throttled = throttleToast(fn, { intervalMs: 3000, now: () => t });
    for (let i = 0; i < 50; i += 1) throttled();
    expect(fn).toHaveBeenCalledTimes(1);
    t = 2999;
    throttled();
    expect(fn).toHaveBeenCalledTimes(1);
    t = 3000;
    throttled('x');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith('x');
  });

  it('defaults to a 3 s window', () => {
    let t = 1000;
    const fn = vi.fn();
    const throttled = throttleToast(fn, { now: () => t });
    throttled();
    t = 3999;
    throttled();
    expect(fn).toHaveBeenCalledTimes(1);
    t = 4000;
    throttled();
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('shareColorSchemeQuery (DEF-L007)', () => {
  it('returns one shared list for the colour-scheme query, so repeated icons add one listener', () => {
    let made = 0;
    const win = { matchMedia: (q) => { made += 1; const fns = new Set(); return { media: q, fns, addEventListener: (_t, fn) => fns.add(fn) }; } };
    shareColorSchemeQuery(win);
    const handler = () => {};
    for (let i = 0; i < 5; i++) win.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', handler);
    expect(made).toBe(1);
    expect(win.matchMedia('(prefers-color-scheme: dark)').fns.size).toBe(1);
    expect(win.matchMedia('(max-width: 767px)')).not.toBe(win.matchMedia('(max-width: 767px)'));
    shareColorSchemeQuery(win); // idempotent
    expect(win.matchMedia.sharedScheme).toBe(true);
  });
});
