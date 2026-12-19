import { describe, it, expect } from 'vitest';
import { createLogger, log } from '../../src/log/index.js';

describe('logger', () => {
  it('records level, category, message and optional data', () => {
    const t = new Date('2026-12-19T00:00:00Z');
    const l = createLogger({ now: () => t });
    l.info('nav', 'Opened History');
    l.error('ocr', 'Failed', { code: 1 });
    const [a, b] = l.entries();
    expect(a).toEqual({ id: 1, ts: t, level: 'info', category: 'nav', message: 'Opened History' });
    expect(b).toMatchObject({ id: 2, level: 'error', category: 'ocr', data: { code: 1 } });
  });

  it('keeps only the newest max entries', () => {
    const l = createLogger({ max: 3 });
    for (let i = 1; i <= 5; i++) l.debug('x', `m${i}`);
    expect(l.entries().map((e) => e.message)).toEqual(['m3', 'm4', 'm5']);
  });

  it('notifies subscribers until they unsubscribe; a throwing listener does not break logging', () => {
    const l = createLogger();
    const got = [];
    l.subscribe(() => { throw new Error('boom'); });
    const off = l.subscribe((e) => got.push(e.message));
    l.warn('a', 'one');
    off();
    l.warn('a', 'two');
    expect(got).toEqual(['one']);
    expect(l.entries()).toHaveLength(2);
  });

  it('entries() returns a copy', () => {
    const l = createLogger();
    l.info('a', 'b');
    l.entries().pop();
    expect(l.entries()).toHaveLength(1);
  });

  it('exports an app-wide logger', () => {
    expect(typeof log.info).toBe('function');
  });
});
