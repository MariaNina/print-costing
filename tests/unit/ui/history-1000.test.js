// FE-006 acceptance: History stays smooth with 1,000 quotes. The screen reads one page of 15 at a
// time (offset/limit), so the cost of a page does not grow with what is on screen.
import { describe, it, expect, beforeAll } from 'vitest';
import { makeEnv } from '../storage/helpers.js';
import { storedQuote } from '../../helpers/quotes.js';
import { PAGE_SIZE, pageCount, rowValues } from '../../../src/ui/screens/history-model.js';

describe('History with 1,000 saved quotes', () => {
  let storage;
  beforeAll(async () => {
    storage = await makeEnv().open();
    const base = storedQuote(0);
    const names = ['Keychain set', 'Dragon phone stand', 'Planter pot', 'Cable organizer'];
    const quotes = Array.from({ length: 1000 }, (_, i) => ({
      ...structuredClone(base),
      uid: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      itemName: `${names[i % 4]} #${i + 1}`,
      itemNameKey: `${names[i % 4]} #${i + 1}`.toLowerCase(),
      createdAt: Date.UTC(2026, 10, 1) + i * 60_000,
    }));
    await storage.db.quotes.bulkAdd(quotes);
  }, 30_000);

  it('seeds 1,000 quotes', async () => {
    expect(await storage.countQuotes()).toBe(1000);
  });

  it('first and last pages, newest first, 15 rows each', async () => {
    const first = await storage.listQuotes({ offset: 0, limit: PAGE_SIZE });
    expect(first.total).toBe(1000);
    expect(first.items).toHaveLength(15);
    expect(first.items[0].itemName).toBe('Cable organizer #1000');
    expect(first.items.map((q) => q.createdAt)).toEqual([...first.items.map((q) => q.createdAt)].sort((a, b) => b - a));
    const pages = pageCount(first.total);
    expect(pages).toBe(67);
    const last = await storage.listQuotes({ offset: (pages - 1) * PAGE_SIZE, limit: PAGE_SIZE });
    expect(last.items).toHaveLength(10);
    expect(last.items.at(-1).itemName).toBe('Keychain set #1');
    expect(rowValues(last.items[0]).retail).toBe('₱265.00');
  });

  it('search counts all matches and returns one page', async () => {
    const r = await storage.searchQuotes('dragon', { offset: 0, limit: PAGE_SIZE });
    expect(r.total).toBe(250);
    expect(r.items).toHaveLength(15);
    expect(r.items.every((q) => q.itemNameKey.includes('dragon'))).toBe(true);
    expect((await storage.searchQuotes('#1000')).total).toBe(1);
    expect((await storage.searchQuotes('lamp post')).total).toBe(0);
  });

  it('a page read and a search stay fast', async () => {
    const t0 = performance.now();
    for (let p = 0; p < 10; p += 1) await storage.listQuotes({ offset: p * 97, limit: PAGE_SIZE });
    await storage.searchQuotes('planter', { offset: 30, limit: PAGE_SIZE });
    const ms = performance.now() - t0;
    // fake-indexeddb in Node is far slower than a browser; this only guards against O(n²) work.
    expect(ms).toBeLessThan(5000);
  });
});
