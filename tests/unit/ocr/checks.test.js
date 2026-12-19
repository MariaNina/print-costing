import { describe, it, expect } from 'vitest';
import { checkConsistency } from '../../../src/ocr/checks.js';

const h = (hh, mm) => hh * 3600 + mm * 60;
const byId = (checks) => Object.fromEntries(checks.map((c) => [c.id, c]));

describe('REQ-009 grams check, tolerance 0.05 g (TC-063)', () => {
  it.each([[2.90, true], [2.95, true], [2.96, false]])('slot 2 = %f → pass %s', (g2, pass) => {
    expect(byId(checkConsistency({ slotGrams: [200.04, g2], totalGrams: 202.94 }))['grams-sum'].pass).toBe(pass);
  });
  it('explains the mismatch', () => {
    const c = byId(checkConsistency({ slotGrams: [200.04, 3.80], totalGrams: 202.94 }))['grams-sum'];
    expect(c.message).toBe('Slot grams add up to 203.84 g but Total grams says 202.94 g (off by 0.90 g; allowed 0.05 g).');
  });
  it('accepts numeric strings typed in the form and skips when a value is blank', () => {
    expect(byId(checkConsistency({ slotGrams: ['200.04', '2.90'], totalGrams: '202.94' }))['grams-sum'].pass).toBe(true);
    expect(byId(checkConsistency({ slotGrams: [200.04, null], totalGrams: 202.94 }))['grams-sum'].pass).toBeNull();
    expect(byId(checkConsistency({ slotGrams: [200.04, ''], totalGrams: 202.94 }))['grams-sum'].pass).toBeNull();
  });
});

describe('REQ-009 plate time check, 1 min per plate (D-007, TC-064)', () => {
  const total = h(8, 25);
  it.each([[h(4, 10), true, 0], [h(4, 12), true, 2], [h(4, 13), false, 3]])('2 plates, plate 2 = %i s → pass %s', (p2, pass, diff) => {
    const c = byId(checkConsistency({ plateSeconds: [h(4, 15), p2], totalSeconds: total }))['time-sum'];
    expect(c.pass).toBe(pass);
    expect(c.diff).toBe(diff);
    expect(c.allowed).toBe(2);
  });
  it('off by 9 min message', () => {
    const c = byId(checkConsistency({ plateSeconds: [h(4, 15), h(4, 1)], totalSeconds: total }))['time-sum'];
    expect(c.message).toBe('Plate times add up to 8h 16m but Total time says 8h 25m (off by 9 min; allowed 2 min, 1 per plate).');
  });
  it('sample-02: 3 plates 1 min over → within 3 min', () => {
    const c = byId(checkConsistency({ plateSeconds: [h(7, 51), h(1, 14), h(1, 14)], totalSeconds: h(10, 18) }))['time-sum'];
    expect(c.pass).toBe(true);
    expect(c.message).toBe('Plates add up to 10h 19m, 1 min from 10h 18m — within 3 min (slicer rounding).');
  });
  it('skips when a time is missing', () => {
    expect(byId(checkConsistency({ plateSeconds: [h(4, 15), null], totalSeconds: total }))['time-sum'].pass).toBeNull();
    expect(byId(checkConsistency({}))['time-sum'].pass).toBeNull();
  });
});
