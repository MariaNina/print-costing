import { describe, it, expect } from 'vitest';
import { parseTime, timeCandidates, formatDuration } from '../../../src/ocr/timeParser.js';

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
  it('seconds without hours (sample-05 "44m34s")', () => {
    expect(parseTime('44m34s')).toEqual({ valid: true, hours: 2674 / 3600, normalized: '44m34s', seconds: 2674 });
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
    expect(parseTime('4h15M').valid).toBe(false);
    expect(parseTime('4H15m').valid).toBe(false);
  });
});

describe('timeParser OCR glyph confusions (stray letters, look-alike digits)', () => {
  it.each([
    ['4h&49m', '4h49m'], // '&' as 8 gives 849 min (out of range): only the drop is valid
    ['Th5m', '1h5m'], ['l9h3Om', '19h30m'], ['|h19m', '1h19m'],
    ['4hTm', '4h1m'], // 'T' where a digit must be: "4hm" is no time
  ])('%s → %s (only one reading)', (raw, norm) => {
    const r = parseTime(raw);
    expect(r.valid).toBe(true);
    expect(r.normalized).toBe(norm);
  });
  it.each([
    ['1Th20m', ['1h20m', '11h20m']], // sample-04 plate 4 at 3×
    ['1Th19m', ['1h19m', '11h19m']], // sample-05 plate 7 at 3× thr150
    ['1hS5m', ['1h5m', '1h55m']], ['T5m', ['5m', '15m']],
    ['2h3]m', ['2h3m', '2h31m']],
  ])('%s → ambiguous, no value, candidates %j', (raw, cands) => {
    const r = parseTime(raw);
    expect(r).toMatchObject({ valid: false, hours: null, normalized: null, seconds: null, ambiguous: true });
    expect(r.candidates.map((c) => c.normalized).sort()).toEqual([...cands].sort());
    expect(timeCandidates(raw).length).toBe(2);
  });
  it.each(['4H15M', '1x2h', '1h~5m', '1TTTh', '4h&&&m'])('%s → no reading (unknown glyph or too much noise)', (raw) => {
    expect(timeCandidates(raw)).toEqual([]);
    expect(parseTime(raw).ambiguous).toBeUndefined();
  });
});
