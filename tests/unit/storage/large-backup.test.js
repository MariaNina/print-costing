// Phase 5 load defects: DEF-L001 (large Export everything re-import), DEF-L004 (search), DEF-L006
// (quote limit), DEF-009 (backup file name).
import { describe, it, expect } from 'vitest';
import { readBackupText, parseBackup, looksLikeFullBackup, backupFileName, buildBackup } from '../../../src/storage/backup.js';
import { LIMITS } from '../../../src/storage/constants.js';
import { backupJson, storedQuote } from '../../helpers/quotes.js';
import { defaultBundle, makeEnv, quoteDraft } from './helpers.js';

const MB = 1024 * 1024;

describe('DEF-L001: Export everything files are always importable', () => {
  it('exports compact JSON (no pretty-printing)', () => {
    const json = backupJson(2);
    expect(json).not.toMatch(/\n/);
    expect(json.length / 2).toBeLessThan(8 * 1024);
  });

  it('5,000-quote backup (> 20 MB) round-trips: export → parse → import → export', async () => {
    const json = backupJson(5000);
    expect(json.length).toBeGreaterThan(LIMITS.fileBytes);
    const file = new File([json], backupFileName('all', 0));
    const parsed = await parseBackup(file);
    expect(parsed.ok, JSON.stringify(parsed.errors?.slice(0, 3))).toBe(true);
    expect(parsed.backup.quotes).toHaveLength(5000);

    const env = makeEnv();
    const s = await env.open();
    const r = await s.importBackup(parsed.backup);
    expect(r).toMatchObject({ quotesAdded: 5000, quotesSkipped: 0 });
    expect(await s.countQuotes()).toBe(5000);

    const again = await s.exportEverything();
    expect(again.document.data.quotes).toHaveLength(5000);
    const reparsed = await parseBackup(new File([again.json], again.fileName));
    expect(reparsed.ok).toBe(true);
    expect(reparsed.backup.quotes.map((q) => q.uid)).toEqual(parsed.backup.quotes.map((q) => q.uid));
  }, 120_000);

  it('20,000 compact quotes fit the import size limit with room to spare', () => {
    const one = JSON.stringify(storedQuote(1)).length;
    expect(one * LIMITS.quotes).toBeLessThan(LIMITS.backupBytes * 0.7);
  });

  it('a large file that is not an Export everything backup is refused before it is read', async () => {
    let read = false;
    const head = '{"format":"something-else","scope":"all"}';
    const big = { size: 30 * MB, slice: () => new Blob([head]), text: async () => { read = true; return '{}'; } };
    const r = await readBackupText(big);
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toMatch(/larger than 20 MB/);
    expect(read).toBe(false);
    // a settings-scope header may not be large either
    const settingsHead = { size: 30 * MB, slice: () => new Blob(['{"format":"print-costing-backup","schemaVersion":1,"scope":"settings"']), text: async () => { read = true; return '{}'; } };
    expect((await readBackupText(settingsHead)).ok).toBe(false);
    expect(read).toBe(false);
  });

  it('refuses anything over the 256 MB hard cap, whatever its header', async () => {
    let read = false;
    const huge = { size: LIMITS.backupBytes + 1, slice: () => new Blob(['{"format":"print-costing-backup","scope":"all"']), text: async () => { read = true; return '{}'; } };
    const r = await readBackupText(huge);
    expect(r.errors[0].message).toMatch(/larger than 256 MB/);
    expect(read).toBe(false);
  });

  it('size must be in proportion to the quotes (padding a 2-quote file to 25 MB is refused)', async () => {
    const json = backupJson(2);
    const padded = `${json.slice(0, -1)}${' '.repeat(25 * MB)}}`;
    const r = await parseBackup(padded);
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toMatch(/2 quotes can't make a 25 MB file/);
  });

  it('keeps SEC-04 hardening on the large path: depth and prototype keys', async () => {
    const json = backupJson(4000);
    expect(json.length).toBeGreaterThan(LIMITS.fileBytes);
    const deep = `${json.slice(0, -2)},"x":${'['.repeat(100)}${']'.repeat(100)}}}`;
    expect((await readBackupText(deep)).errors[0].message).toMatch(/nested too deeply/);
    const polluted = json.replace('"notes":""', '"notes":"","__proto__":{"polluted":1}');
    const r = await readBackupText(polluted);
    expect(r.ok).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(r.data.data.quotes[0], '__proto__')).toBe(false);
    expect({}.polluted).toBeUndefined();
  }, 60_000);

  it('header sniff accepts only an Export everything header', () => {
    expect(looksLikeFullBackup('{"format":"print-costing-backup","schemaVersion":1,"appVersion":"1","exportedAt":"x","scope":"all","data":{')).toBe(true);
    expect(looksLikeFullBackup('{\n  "format": "print-costing-backup",\n  "scope": "all"')).toBe(true);
    expect(looksLikeFullBackup('{"format":"print-costing-backup","scope":"settings"')).toBe(false);
    expect(looksLikeFullBackup('[{"format":"print-costing-backup","scope":"all"}]')).toBe(false);
  });
});

describe('DEF-009: backup file name (DESIGN_SPEC §12.2)', () => {
  it('Export everything is print-costing-backup-<stamp>.json; settings stays print-costing-settings-…', () => {
    const b = defaultBundle();
    expect(buildBackup({ ...b, slotMemory: [], quotes: [], appVersion: '1', now: 0 }).fileName).toMatch(/^print-costing-backup-\d{4}-\d\d-\d\d-\d{4}\.json$/);
    expect(buildBackup({ ...b, slotMemory: [], appVersion: '1', now: 0 }).fileName).toMatch(/^print-costing-settings-/);
  });
});

describe('DEF-L006: quote limit', () => {
  it('refuses to save past the limit with a clear message', async () => {
    const env = makeEnv();
    const s = await env.open({ maxQuotes: 2 });
    expect((await s.saveQuote(quoteDraft({ itemName: 'a' }))).ok).toBe(true);
    expect((await s.saveQuote(quoteDraft({ itemName: 'b' }))).ok).toBe(true);
    await expect(s.saveQuote(quoteDraft({ itemName: 'c' }))).rejects.toMatchObject({ code: 'QUOTE_LIMIT', message: expect.stringMatching(/History is full: it holds at most 2 saved quotes/) });
    expect(await s.countQuotes()).toBe(2);
  });

  it('defaults to the DATA_DICTIONARY limit of 20,000', async () => {
    const { quoteLimitMessage } = await import('../../../src/storage/storage.js');
    expect(quoteLimitMessage()).toMatch(/20,000/);
  });

  it('refuses an import that would go past the limit and changes nothing', async () => {
    const env = makeEnv();
    const s = await env.open({ maxQuotes: 2 }); // local uid 1 collides with backup quote 1: 1 + 2 new = 3 > 2
    await s.saveQuote(quoteDraft({ itemName: 'local' }));
    const parsed = await parseBackup(backupJson(3));
    await expect(s.importBackup(parsed.backup)).rejects.toMatchObject({ code: 'QUOTE_LIMIT' });
    expect(await s.countQuotes()).toBe(1);
  });
});

describe('DEF-L004: search uses the lowercase name index', () => {
  it('finds case-insensitive matches newest first, paged, without reading every record', async () => {
    const env = makeEnv();
    const s = await env.open();
    await s.importBackup((await parseBackup(backupJson(400))).backup);
    const r = await s.searchQuotes('DRAGON', { offset: 0, limit: 15 });
    expect(r.total).toBe(100);
    expect(r.items).toHaveLength(15);
    expect(r.items[0].itemName).toBe('Dragon phone stand #398');
    expect(r.items.map((q) => q.createdAt)).toEqual([...r.items.map((q) => q.createdAt)].sort((a, b) => b - a));
    const p2 = await s.searchQuotes('dragon', { offset: 90, limit: 15 });
    expect(p2.items).toHaveLength(10);
    expect(p2.items.at(-1).itemName).toBe('Dragon phone stand #2');
    expect(await s.searchQuotes('no such thing')).toEqual({ total: 0, items: [] });
  }, 60_000);
});
