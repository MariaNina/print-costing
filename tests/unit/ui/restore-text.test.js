// DEF-104: restore confirm wording — plurals and in-file repeats.
import { describe, it, expect } from 'vitest';
import { plural, restoreConfirmText, restoreDoneText } from '../../../src/ui/screens/settings-model.js';

describe('DEF-104 restore texts', () => {
  it('plural', () => {
    expect(plural(1, 'quote')).toBe('1 quote');
    expect(plural(0, 'quote')).toBe('0 quotes');
    expect(plural(5000, 'quote')).toBe('5,000 quotes');
  });
  it('1 new quote is singular', () => {
    const t = restoreConfirmText('b.json', { materials: 7, quotesNew: 1, quotesSkipped: 0, quotesRepeated: 0 });
    expect(t).toBe('“b.json” is an Export everything file: settings (7 filaments) and 1 saved quote. Your settings are replaced. 1 quote is added to History. The same quote is never added twice.');
    expect(t).not.toMatch(/1 quotes/);
  });
  it('a uid repeated in the file is not counted as "already here"', () => {
    const t = restoreConfirmText('b.json', { materials: 1, quotesNew: 1, quotesSkipped: 2, quotesRepeated: 1 });
    expect(t).toContain('settings (1 filament) and 4 saved quotes');
    expect(t).toContain('1 quote is added to History; 2 quotes already here are kept; 1 quote is listed twice in the file and added once.');
  });
  it('done toast', () => {
    expect(restoreDoneText({ quotesAdded: 1 })).toBe('Settings replaced; 1 quote added to History.');
    expect(restoreDoneText({ quotesAdded: 3 })).toBe('Settings replaced; 3 quotes added to History.');
  });
});
