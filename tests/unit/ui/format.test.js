import { describe, it, expect } from 'vitest';
import { peso, pesoRate, grams, markup, pct1, pesoRange, isLoss } from '../../../src/ui/format.js';

describe('display formatting (DESIGN_SPEC §7)', () => {
  it('money: ₱ + 2 decimals with thousands commas, loss with a true minus', () => {
    expect(peso('155')).toBe('₱155.00');
    expect(peso('1250.5')).toBe('₱1,250.50');
    expect(peso('-12.5')).toBe('\u2212₱12.50');
    expect(peso('-0.001')).toBe('₱0.00');
    expect(peso('x')).toBe('—');
    expect(isLoss('-12.50')).toBe(true);
    expect(isLoss('0.00')).toBe(false);
  });
  it('rates, grams, markups, percents, ranges', () => {
    expect(pesoRate('0.699', 3, 'g')).toBe('₱0.699/g');
    expect(pesoRate('13', 2, 'kWh')).toBe('₱13.00/kWh');
    expect(grams('202.94')).toBe('202.94 g');
    expect(markup(2)).toBe('2.0\u00d7');
    expect(pct1(13.5)).toBe('13.5%');
    expect(pesoRange('145.74', '161.08')).toBe('₱145.74 \u2013 ₱161.08');
  });
});
