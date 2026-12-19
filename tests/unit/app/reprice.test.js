// FE-006 Duplicate: saved inputs priced with TODAY's settings as a new quote (REQ-041); the saved
// quote keeps its own numbers (AC-004).
import { describe, it, expect } from 'vitest';
import { engineInputFromSaved, summaryFromResult, repriceDuplicate, repriceErrorText } from '../../../src/app/reprice.js';
import { quoteViewModel } from '../../../src/ui/screens/history-model.js';
import { makeEnv } from '../storage/helpers.js';
import { sampleInputs, seedSettings, pricedDraft } from '../../helpers/quotes.js';

describe('engineInputFromSaved', () => {
  it('maps stored inputs to engine input (storage ids kept)', () => {
    expect(engineInputFromSaved(sampleInputs())).toEqual({
      slots: [{ slot: 1, grams: 200.04, materialId: 4, useRefill: false }, { slot: 2, grams: 2.9, materialId: 4, useRefill: false }],
      totalPrintHours: 8 + 25 / 60, plates: 2, extraPrepMinutesPerPlate: 0, quantity: 4, orderSize: 1, orderType: null, failedPrintAllowancePct: null,
    });
  });
});

describe('repriceDuplicate', () => {
  it('prices sample-01 with the seed defaults (₱155 / ₱265 / ₱280 / ₱345)', () => {
    const r = repriceDuplicate({ itemName: 'A', source: 'ocr', inputs: sampleInputs(), duplicatedFromUid: '00000000-0000-4000-8000-000000000001' }, seedSettings());
    expect(r.ok).toBe(true);
    expect(r.draft.summary).toEqual({ quantity: 4, wholesale: 155, retail: 265, directOrder: 280, ecommerce: 345 });
    expect(r.draft.results.cost.batch.electricity.display).toBe('21.88');
    expect(r.draft.duplicatedFromUid).toBe('00000000-0000-4000-8000-000000000001');
    expect(r.draft.resolved).toMatchObject({ depreciationPerHour: 17, wattsUsed: 200, powerProfileUsed: 'PLA', tariffPerKwh: 13 });
    expect(summaryFromResult(r.result, 4).retail).toBe(265);
  });

  it('uses today’s tariff (₱14 → electricity ₱23.57)', () => {
    const s = seedSettings();
    s.printerProfile.tariffPerKwh = 14;
    const r = repriceDuplicate({ itemName: 'A', source: 'ocr', inputs: sampleInputs() }, s);
    expect(r.draft.results.cost.batch.electricity.display).toBe('23.57');
    expect(r.draft.results.cost.batch.hardCost.display).toBe('308.51');
  });

  it('explains a filament that no longer exists', () => {
    const s = seedSettings();
    s.materials = s.materials.filter((m) => m.id !== 4);
    const r = repriceDuplicate({ itemName: 'A', source: 'ocr', inputs: sampleInputs() }, s);
    expect(r.ok).toBe(false);
    expect(r.message).toBe('A filament used by this quote (PLA Basic) is no longer in Settings. Add it back, or start a new quote.');
    expect(repriceErrorText([{ code: 'X', message: 'Plain.' }])).toBe('Plain.');
  });
});

describe('AC-004 through storage: an opened old quote keeps its saved numbers', () => {
  it('save A → tariff 14 → A still shows ₱21.88; Duplicate of A shows ₱23.57 as a new quote', async () => {
    const env = makeEnv();
    const storage = await env.open();
    const saved = await storage.saveQuote(pricedDraft({ settings: await storage.getSettings() }));
    expect(saved.ok).toBe(true);
    expect((await storage.updatePrinterProfile({ tariffPerKwh: 14 })).ok).toBe(true);

    const a = await storage.getQuote(saved.id);
    const vm = quoteViewModel(a);
    expect(vm.cost.find((c) => c.label === 'Electricity').value).toBe('₱21.88');
    expect(vm.snapshot[0].items[0]).toEqual(['Tariff', '₱13.00/kWh']);
    expect(vm.prices.map((p) => p.headline)).toEqual(['₱155.00', '₱265.00', '₱280.00', '₱345.00']);

    const dup = repriceDuplicate(await storage.duplicateQuoteInput(saved.id), await storage.getSettings());
    expect(dup.draft.results.cost.batch.electricity.display).toBe('23.57');
    env.clock.tick();
    const b = await storage.saveQuote(dup.draft);
    expect(b.ok).toBe(true);
    expect((await storage.getQuote(b.id)).duplicatedFromUid).toBe(a.uid);
    expect(await storage.getQuote(saved.id)).toEqual(a); // the original is unchanged
    expect((await storage.listQuotes()).items.map((q) => q.id)).toEqual([b.id, saved.id]); // newest first
  });
});
