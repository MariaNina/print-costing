import { describe, it, expect } from 'vitest';
import { parseTime, formatDuration } from '../../../src/ocr/timeParser.js';

describe('timeParser happy path (OCR_SPEC §8, REQ-007)', () => {
  it.each([
    ['4h15m', 4.25], ['45m', 0.75], ['8h', 8], ['4h 15m', 4.25], ['1h5m', 1 + 5 / 60],
    ['1d2h5m', 26 + 5 / 60], ['12m30s', 12.5 / 60], ['10h18m', 10.3], ['30s', 30 / 3600],
  ])('%s → %f h', (raw, hours) => {
    const r = parseTime(raw);
    expect(r.valid).toBe(true);
    expect(r.hours).toBeCloseTo(hours, 10);
  });
  it('fixes OCR digit confusions only before a unit', () => {
    expect(parseTime('4hl5m').normalized).toBe('4h15m');
    expect(parseTime('4hO5m').normalized).toBe('4h05m');
    expect(parseTime('Th5m').normalized).toBe('1h5m');
  });
  it('formats seconds for messages', () => {
    expect(formatDuration(8 * 3600 + 25 * 60)).toBe('8h 25m');
    expect(formatDuration(45 * 60)).toBe('45m');
  });
});

describe('timeParser negative / edge', () => {
  it.each(['', '   ', null, undefined, 'abc', '4h75m', '1d25h', '1m60s', '8.5h', '25', '5m4h', '4h4h', '4x', '-1h', '1hS5m', '~~'])(
    '%s → invalid, no value', (raw) => {
      const r = parseTime(raw);
      expect(r.valid).toBe(false);
      expect(r.hours).toBeNull();
    },
  );
});

describe('timeParser delegates to the engine parseDuration (INT-002)', () => {
  it('unpadded minutes (sample-03 "1h5m") keep exact seconds', () => {
    expect(parseTime('1h5m')).toEqual({ valid: true, hours: 3900 / 3600, normalized: '1h5m', seconds: 3900 });
    expect(parseTime('1d2h5m').seconds).toBe(93900);
  });
  it('upper-case units stay invalid on the OCR path (the engine alone accepts them)', () => {
    expect(parseTime('4H15M').valid).toBe(false);
  });
});
