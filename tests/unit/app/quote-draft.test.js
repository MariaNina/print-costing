import { describe, it, expect } from 'vitest';
import { buildQuoteDraft, extractedJob, summaryFromResult } from '../../../src/app/quote-draft.js';
import { formFromExtraction } from '../../../src/app/quote-model.js';
import { makeEnv } from '../storage/helpers.js';
import { sample01 } from '../../helpers/sample01.js';

function draftFor(patch, extra = {}) {
  const { form, details, out, settings } = sample01(patch);
  Object.assign(form, extra.form ?? {});
  return buildQuoteDraft({ form, details, extraction: extra.extraction ?? null, out, storageSettings: settings });
}

describe('buildQuoteDraft (FE-004 Save quote, DATA_DICTIONARY §2.6)', () => {
  it('sample-01: inputs, summary and resolved values as priced', () => {
    const d = draftFor({ name: '  Keychain set ', notes: ' for Ana ', os: '2', orderType: 'direct' });
    expect(d.itemName).toBe('Keychain set');
    expect(d.notes).toBe('for Ana');
    expect(d.source).toBe('manual');
    expect(d.extracted).toBeNull();
    expect(d.inputs.job.slots).toEqual([{ slot: 1, grams: 200.04 }, { slot: 2, grams: 2.9 }]);
    expect(d.inputs.job.totalGrams).toBe(202.94);
    expect(d.inputs.job.plates.map((p) => p.plate)).toEqual([1, 2]);
    expect(d.inputs.job.totalHours).toBeCloseTo(8 + 25 / 60, 10);
    expect(d.inputs.slotMaterials).toEqual([
      { slot: 1, materialId: 4, materialName: 'PLA Basic', useRefill: false },
      { slot: 2, materialId: 4, materialName: 'PLA Basic', useRefill: false },
    ]);
    expect(d.inputs).toMatchObject({ quantity: 4, orderSize: 2, orderType: 'direct', extraPrepMinPerPlate: 0, warnings: [] });
    expect(d.results.cost.batch.hardCost.display).toBe('306.82');
    expect(d.results.cost.perPiece.hardCost.display).toBe('76.71');
    expect(d.resolved).toMatchObject({ depreciationPerHour: 17, wattsUsed: 200, tariffPerKwh: 13, powerProfileUsed: 'PLA' });
    expect(d.resolved.slots).toHaveLength(2);
    expect(d.engineVersion).toBe(d.results.engineVersion);
  });

  it('summary holds the rounded headline prices for History', () => {
    const d = draftFor();
    expect(d.summary).toEqual({ quantity: 4, wholesale: 155, retail: 265, directOrder: 280, ecommerce: 345 });
    expect(summaryFromResult({}, 1)).toEqual({ quantity: 1, wholesale: null, retail: null, directOrder: null, ecommerce: null });
  });

  it('a mismatch warning from Review is kept with the quote', () => {
    const d = draftFor({}, { form: { total: { v: '210.00', c: null } } });
    expect(d.inputs.warnings).toHaveLength(1);
    expect(d.inputs.warnings[0]).toMatch(/202\.94/);
  });

  it('OCR quotes keep what was read (audit); a failed read counts as manual', () => {
    const ex = {
      status: 'ok',
      slots: [{ slot: 1, grams: { value: 200.04, confidence: 'high' } }, { slot: 2, grams: { value: 2.9, confidence: 'high' } }],
      totalGrams: { value: 202.94, confidence: 'high' },
      breakdown: { model: { value: 190.5 }, support: { value: 9.6 }, purged: null, tower: null },
      plates: [{ plate: 1, time: { value: '4h15m', seconds: 15300 } }, { plate: 2, time: { value: '4h10m', seconds: 15000 } }],
      totalTime: { value: '8h25m', seconds: 30300 },
    };
    const job = extractedJob(ex);
    expect(job).toMatchObject({ totalGrams: 202.94, totalHours: 30300 / 3600, modelGrams: 190.5, supportGrams: 9.6, purgedGrams: null, rawTimeText: '8h25m' });
    expect(job.plates).toEqual([{ plate: 1, hours: 4.25 }, { plate: 2, hours: 15000 / 3600 }]);
    const d = draftFor({}, { form: { source: 'ocr', banner: null }, extraction: ex });
    expect(d.source).toBe('ocr');
    expect(d.extracted.slots).toEqual([{ slot: 1, grams: 200.04 }, { slot: 2, grams: 2.9 }]);
    const failed = formFromExtraction({ status: 'unreadable' });
    expect(draftFor({}, { form: { source: failed.source, banner: failed.banner } }).source).toBe('manual');
    expect(extractedJob(null)).toBeNull();
  });

  it('saves through storage and reads back unchanged after a tariff change (AC-004)', async () => {
    const env = makeEnv();
    const st = await env.open();
    const settings = await st.getSettings();
    const { form, details, out } = sample01({ name: 'Keychain set' }, settings);
    const r = await st.saveQuote(buildQuoteDraft({ form, details, out, storageSettings: settings }));
    expect(r.ok, JSON.stringify(r.errors)).toBe(true);
    await st.updatePrinterProfile({ tariffPerKwh: 14 });
    const q = await st.getQuote(r.id);
    expect(q.itemName).toBe('Keychain set');
    expect(q.summary).toEqual({ quantity: 4, wholesale: 155, retail: 265, directOrder: 280, ecommerce: 345 });
    expect(q.results.cost.batch.electricity.display).toBe('21.88');
    expect(q.results.cost.batch.hardCost.display).toBe('306.82');
    expect(q.settingsSnapshot.printerProfile.tariffPerKwh).toBe(13);
    expect(q.settingsSnapshot.resolved.tariffPerKwh).toBe(13);
    expect((await st.listQuotes()).items.map((x) => x.id)).toEqual([r.id]);
    expect(await st.getSlotMemory()).toEqual({ 1: 4, 2: 4 });
    st.close();
  });
});
