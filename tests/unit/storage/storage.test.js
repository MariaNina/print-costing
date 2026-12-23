import { describe, it, expect } from 'vitest';
import { IDBKeyRange } from 'fake-indexeddb';
import { createStorage, mapDbError, StorageError, getStorage } from '../../../src/storage/index.js';
import { makeEnv, quoteDraft, electricity } from './helpers.js';

const errPaths = (r) => r.errors.map((e) => e.path);

describe('open and first run (§7)', () => {
  it('seeds defaults once and records meta', async () => {
    const env = makeEnv();
    const s = await env.open();
    const { materials, printerProfile, pricingSettings } = await s.getSettings();
    expect(materials.map((m) => m.name)[0]).toBe('PETG Basic');
    expect(materials).toHaveLength(7);
    expect(printerProfile.tariffPerKwh).toBe(13);
    expect(pricingSettings.failedPrintAllowancePct).toBe(0);
    expect(await s.getMeta('schemaVersion')).toBe(1);
    expect(await s.getMeta('persistGranted')).toBe(true);
    expect(await s.getMeta('lastAppVersion')).toBe('1.0.0-test');
    expect(await s.getMeta('lastExportAt')).toBeNull();
    s.close();
  });

  it('never re-seeds over user data on the next open (TC-125)', async () => {
    const env = makeEnv();
    const s1 = await env.open();
    await s1.updatePrinterProfile({ tariffPerKwh: 14 });
    s1.close();
    const s2 = createStorage({ indexedDB: env.factory, IDBKeyRange, persist: async () => true });
    expect(await s2.open()).toEqual({ seeded: false });
    expect((await s2.getSettings()).printerProfile.tariffPerKwh).toBe(14);
    s2.close();
  });

  it('stores persistGranted false when persist() throws', async () => {
    const env = makeEnv();
    const s = await env.open({ persist: async () => { throw new Error('no'); } });
    expect(await s.getMeta('persistGranted')).toBe(false);
  });

  it('data from a newer site version gives NEWER_VERSION and is left alone (§4.8)', async () => {
    const env = makeEnv();
    const v1 = await env.open();
    v1.close();
    // A newer site version added a store and bumped the data schema.
    await new Promise((resolve, reject) => {
      const req = env.factory.open('print-costing', 999);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('extra');
        req.transaction.objectStore('meta').put({ key: 'schemaVersion', value: 2 });
        req.transaction.objectStore('meta').put({ key: 'lastAppVersion', value: '2.0.0' });
      };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    });
    const s = createStorage({ indexedDB: env.factory, IDBKeyRange, appVersion: '1.0.0' });
    await expect(s.open()).rejects.toMatchObject({ code: 'NEWER_VERSION' });
    const check = createStorage({ indexedDB: env.factory, IDBKeyRange });
    await check.db.open();
    expect((await check.db.meta.get('lastAppVersion')).value).toBe('2.0.0');
    expect(await check.db.materials.count()).toBe(7);
    check.close();
  });

  it('closes and notifies when another tab upgrades (§4.7)', async () => {
    const env = makeEnv();
    let notified = false;
    const s = await env.open({ onVersionChange: () => { notified = true; } });
    await new Promise((resolve, reject) => {
      const req = env.factory.open('print-costing', 999);
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    });
    expect(notified).toBe(true);
    expect(s.db.isOpen()).toBe(false);
  });

  it('getStorage returns one shared instance', () => {
    expect(getStorage()).toBe(getStorage());
  });
});

describe('mapDbError', () => {
  it('maps quota and version errors, passes others through', () => {
    expect(mapDbError({ name: 'QuotaExceededError' })).toMatchObject({ code: 'QUOTA' });
    expect(mapDbError({ name: 'AbortError', inner: { name: 'QuotaExceededError' } })).toMatchObject({ code: 'QUOTA' });
    expect(mapDbError({ name: 'VersionError' })).toBeInstanceOf(StorageError);
    const other = new Error('x');
    expect(mapDbError(other)).toBe(other);
  });
});

describe('materials auto-save (D-007(4), TC-101/102/103)', () => {
  it('adds a material with the next id and sort order', async () => {
    const s = await makeEnv().open();
    const r = await s.addMaterial({ name: ' PLA Test ', spoolPricePerKg: 700, refillPricePerKg: 600, powerProfile: 'PLA', premiumPct: 5, id: 1, isSeed: true });
    expect(r).toMatchObject({ ok: true, id: 8 });
    const m = (await s.getSettings()).materials.at(-1);
    expect(m).toMatchObject({ id: 8, name: 'PLA Test', nameKey: 'pla test', sortOrder: 8, isSeed: false, useRefill: false });
  });

  it('rejects an invalid new material and stores nothing', async () => {
    const s = await makeEnv().open();
    const r = await s.addMaterial({ name: 'pla basic', spoolPricePerKg: -1, powerProfile: 'ABS', premiumPct: 0 });
    expect(r.ok).toBe(false);
    expect(errPaths(r)).toEqual(expect.arrayContaining(['materials[7].name', 'materials[7].spoolPricePerKg', 'materials[7].powerProfile']));
    expect((await s.getSettings()).materials).toHaveLength(7);
  });

  it('updates one field and keeps the rest', async () => {
    const s = await makeEnv().open();
    expect((await s.updateMaterial(4, { spoolPricePerKg: 720, useRefill: true })).ok).toBe(true);
    const m = (await s.getSettings()).materials.find((x) => x.id === 4);
    expect(m).toMatchObject({ spoolPricePerKg: 720, refillPricePerKg: 599, useRefill: true, name: 'PLA Basic' });
  });

  it('invalid update is not stored (reload shows last valid value)', async () => {
    const s = await makeEnv().open();
    const r = await s.updateMaterial(2, { floorMaterialId: 2 });
    expect(errPaths(r)).toEqual(['materials[1].floorMaterialId']);
    expect((await s.updateMaterial(4, { name: '' })).ok).toBe(false);
    expect((await s.updateMaterial(99, { name: 'x' })).ok).toBe(false);
    const m = (await s.getSettings()).materials;
    expect(m.find((x) => x.id === 2).floorMaterialId).toBeNull();
    expect(m.find((x) => x.id === 4).name).toBe('PLA Basic');
  });

  it('blocks deleting a price-floor material and names the dependants (TC-102)', async () => {
    const s = await makeEnv().open();
    const r = await s.deleteMaterial(2);
    expect(r).toMatchObject({ ok: false, code: 'FLOOR_IN_USE', dependants: ['PETG Basic', 'PETG HF'] });
    expect(r.message).toContain('PETG Basic, PETG HF');
    expect((await s.getSettings()).materials).toHaveLength(7);
  });

  it('deletes a material and clears slot memory pointing to it (TC-081)', async () => {
    const s = await makeEnv().open();
    await s.saveQuote(quoteDraft({ slots: [[1, 5], [3, 6]] }));
    expect(await s.getSlotMemory()).toEqual({ 1: 5, 3: 6 });
    expect(await s.deleteMaterial(5)).toEqual({ ok: true });
    expect(await s.getSlotMemory()).toEqual({ 3: 6 });
    expect((await s.getSettings()).materials.map((m) => m.id)).not.toContain(5);
  });

  it('delete: unknown id and last material refused', async () => {
    const s = await makeEnv().open();
    expect(await s.deleteMaterial(99)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    await s.updateMaterial(1, { floorMaterialId: null });
    await s.updateMaterial(6, { floorMaterialId: null });
    for (const id of [1, 2, 3, 4, 5, 6]) expect((await s.deleteMaterial(id)).ok).toBe(true);
    expect(await s.deleteMaterial(7)).toMatchObject({ ok: false, code: 'LAST_MATERIAL' });
  });
});

describe('printer profile and pricing auto-save', () => {
  it('saves a valid tariff, watts and override; rejects invalid ones', async () => {
    const s = await makeEnv().open();
    expect((await s.updatePrinterProfile({ tariffPerKwh: 14, powerProfiles: [{ key: 'PLA', watts: 210 }, { key: 'PETG', watts: 250 }] })).ok).toBe(true);
    expect((await s.updatePrinterProfile({ depreciationMode: 'override', depreciationOverridePerHour: 20 })).ok).toBe(true);
    const bad = await s.updatePrinterProfile({ serviceLifeHours: 0, depreciationOverridePerHour: -1 });
    expect(errPaths(bad)).toEqual(['printerProfiles[0].serviceLifeHours', 'printerProfiles[0].depreciationOverridePerHour']);
    // removing a key materials use is refused
    expect((await s.updatePrinterProfile({ powerProfiles: [{ key: 'PLA', watts: 200 }] })).ok).toBe(false);
    const p = (await s.getSettings()).printerProfile;
    expect(p).toMatchObject({ tariffPerKwh: 14, depreciationMode: 'override', depreciationOverridePerHour: 20, serviceLifeHours: 3000 });
    expect(p.powerProfiles[0].watts).toBe(210);
  });

  it('saves a partial range patch; refuses min > max and unknown enums', async () => {
    const s = await makeEnv().open();
    expect((await s.updatePricingSettings({ markupRetail: { min: 3.1 }, feeMethod: 'grossUp', roundingStep: 0, failedPrintAllowancePct: 5 })).ok).toBe(true);
    const bad = await s.updatePricingSettings({ packagingDirect: { min: 30 }, roundingStep: 3 });
    expect(errPaths(bad)).toEqual(['pricingSettings.packagingDirect', 'pricingSettings.roundingStep']);
    const ps = (await s.getSettings()).pricingSettings;
    expect(ps.markupRetail).toEqual({ min: 3.1, max: 3.8, def: 3.4 });
    expect(ps).toMatchObject({ feeMethod: 'grossUp', roundingStep: 0, failedPrintAllowancePct: 5 });
    expect(ps.packagingDirect.min).toBe(10);
  });

  it('ignores unknown and forbidden patch keys', async () => {
    const s = await makeEnv().open();
    const patch = JSON.parse('{"__proto__":{"polluted":1},"tariffPerKwh":15,"isActive":0,"id":9}');
    expect((await s.updatePrinterProfile(patch)).ok).toBe(true);
    const p = (await s.getSettings()).printerProfile;
    expect(p).toMatchObject({ id: 1, isActive: 1, tariffPerKwh: 15 });
    expect(({}).polluted).toBeUndefined();
    expect((await s.updatePricingSettings(null)).ok).toBe(true);
  });
});

describe('reset to defaults (TC-108)', () => {
  it('restores settings, clears slot memory, keeps quotes and meta', async () => {
    const s = await makeEnv().open();
    await s.updatePrinterProfile({ tariffPerKwh: 20 });
    await s.updatePricingSettings({ markupRetail: { def: 3.5 } });
    await s.addMaterial({ name: 'Extra', spoolPricePerKg: 1, powerProfile: 'PLA', premiumPct: 0 });
    const q = await s.saveQuote(quoteDraft());
    const before = await s.getQuote(q.id);
    await s.resetToDefaults();
    const st = await s.getSettings();
    expect(st.materials).toHaveLength(7);
    expect(st.printerProfile.tariffPerKwh).toBe(13);
    expect(st.pricingSettings.markupRetail.def).toBe(3.4);
    expect(await s.getSlotMemory()).toEqual({});
    expect(await s.getQuote(q.id)).toEqual(before);
    expect(await s.getMeta('schemaVersion')).toBe(1);
  });
});

describe('quotes (REQ-039/041/044)', () => {
  it('saves with a full deep-copied settings snapshot and slot memory', async () => {
    const s = await makeEnv().open();
    const draft = quoteDraft();
    const r = await s.saveQuote(draft);
    expect(r).toMatchObject({ ok: true, id: 1 });
    const q = await s.getQuote(r.id);
    expect(q.uid).toBe(r.uid);
    expect(q.settingsSnapshot.materials).toHaveLength(7);
    expect(q.settingsSnapshot.printerProfile.tariffPerKwh).toBe(13);
    expect(q.settingsSnapshot.pricingSettings.key).toBe('current');
    expect(q.settingsSnapshot.resolved.depreciationPerHour).toBe(17);
    expect(q).toMatchObject({ schemaVersion: 1, appVersion: '1.0.0-test', engineVersion: '1.0.0', itemNameKey: 'sample one', duplicatedFromUid: null });
    // mutating the caller's draft afterwards does not change the stored quote
    draft.results.cost.batch.electricity.display = '0.00';
    expect((await s.getQuote(r.id)).results.cost.batch.electricity.display).toBe('21.88');
    expect(await s.getSlotMemory()).toEqual({ 1: 4, 2: 4 });
  });

  it('rejects invalid drafts and writes nothing', async () => {
    const s = await makeEnv().open();
    expect((await s.saveQuote(null)).ok).toBe(false);
    const d = quoteDraft();
    d.inputs.quantity = 0;
    d.source = 'fax';
    d.results = 'x';
    d.itemName = 'n'.repeat(121);
    d.engineVersion = '';
    const r = await s.saveQuote(d);
    expect(errPaths(r)).toEqual(expect.arrayContaining(['quote.inputs.quantity', 'quote.source', 'quote.results', 'quote.itemName', 'quote.engineVersion']));
    const d2 = quoteDraft();
    d2.results.decimal = new Date();
    expect((await s.saveQuote(d2)).ok).toBe(false);
    expect(await s.countQuotes()).toBe(0);
    expect(await s.getSlotMemory()).toEqual({});
  });

  it('AC-004 / TC-124: old quote keeps ₱21.88 after tariff ₱14.00 and a reload', async () => {
    const env = makeEnv();
    const s = await env.open();
    const tariffA = (await s.getSettings()).printerProfile.tariffPerKwh;
    const a = await s.saveQuote(quoteDraft({ itemName: 'A', tariff: tariffA }));
    expect((await s.updatePrinterProfile({ tariffPerKwh: 14 })).ok).toBe(true);
    env.clock.tick();
    const tariffB = (await s.getSettings()).printerProfile.tariffPerKwh;
    const b = await s.saveQuote(quoteDraft({ itemName: 'B', tariff: tariffB }));
    s.close();

    const reopened = await env.open();
    const qa = await reopened.getQuote(a.id);
    const qb = await reopened.getQuote(b.id);
    expect(qa.results.cost.batch.electricity.display).toBe('21.88');
    expect(Number(qa.results.cost.batch.electricity.exact)).toBeCloseTo(electricity(13), 12);
    expect(qa.settingsSnapshot.printerProfile.tariffPerKwh).toBe(13);
    expect(qa.results.cost.batch.hardCost.display).toBe('306.82');
    expect(qb.results.cost.batch.electricity.display).toBe('23.57');
    expect(qb.settingsSnapshot.printerProfile.tariffPerKwh).toBe(14);
  });

  it('TC-127: rename/delete material, change rates, import, reset — saved quote byte-identical', async () => {
    const s = await makeEnv().open();
    const a = await s.saveQuote(quoteDraft());
    const before = JSON.stringify(await s.getQuote(a.id));
    await s.updateMaterial(4, { name: 'Renamed' });
    await s.deleteMaterial(4);
    await s.updatePrinterProfile({ tariffPerKwh: 30, printerPrice: 1 });
    await s.updatePricingSettings({ markupWholesale: { min: 1, max: 5, def: 4 } });
    const exported = await s.exportSettings();
    await s.importBackup((await s.parseBackup(exported.json)).backup);
    await s.resetToDefaults();
    expect(JSON.stringify(await s.getQuote(a.id))).toBe(before);
  });

  it('lists newest first with paging (TC-120, TC-126)', async () => {
    const env = makeEnv();
    const s = await env.open();
    for (const name of ['sample-01', 'sample-02', 'sample-03']) {
      await s.saveQuote(quoteDraft({ itemName: name }));
      env.clock.tick();
    }
    const all = await s.listQuotes();
    expect(all.total).toBe(3);
    expect(all.items.map((q) => q.itemName)).toEqual(['sample-03', 'sample-02', 'sample-01']);
    const page2 = await s.listQuotes({ offset: 2, limit: 2 });
    expect(page2.items.map((q) => q.itemName)).toEqual(['sample-01']);
  });

  it('same-millisecond quotes still list newest first', async () => {
    const s = await makeEnv().open();
    await s.saveQuote(quoteDraft({ itemName: 'first' }));
    await s.saveQuote(quoteDraft({ itemName: 'second' }));
    expect((await s.listQuotes()).items.map((q) => q.itemName)).toEqual(['second', 'first']);
  });

  it('searches by name: partial, case-insensitive, no match, blank, markup as text (TC-121)', async () => {
    const env = makeEnv();
    const s = await env.open();
    for (const name of ['Red keychain', 'Vase', 'KEYCHAIN blue', '<b>bold</b>']) {
      await s.saveQuote(quoteDraft({ itemName: name }));
      env.clock.tick();
    }
    expect((await s.searchQuotes('keychain')).items.map((q) => q.itemName)).toEqual(['KEYCHAIN blue', 'Red keychain']);
    expect((await s.searchQuotes('KEY')).total).toBe(2);
    expect(await s.searchQuotes('zzz')).toEqual({ total: 0, items: [] });
    expect((await s.searchQuotes('  ')).total).toBe(4);
    expect((await s.searchQuotes(undefined)).total).toBe(4);
    expect((await s.searchQuotes('<b>')).items[0].itemName).toBe('<b>bold</b>');
    expect((await s.searchQuotes('e', { offset: 1, limit: 1 })).items).toHaveLength(1);
  });

  it('empty history and missing ids', async () => {
    const s = await makeEnv().open();
    expect(await s.listQuotes()).toEqual({ total: 0, items: [] });
    expect(await s.getQuote(42)).toBeUndefined();
    expect(await s.duplicateQuoteInput(42)).toBeUndefined();
  });

  it('duplicate gives a deep copy of the inputs and links the original (TC-123)', async () => {
    const s = await makeEnv().open();
    const a = await s.saveQuote(quoteDraft({ itemName: 'Orig' }));
    const dup = await s.duplicateQuoteInput(a.id);
    expect(dup).toMatchObject({ itemName: 'Orig', source: 'ocr', duplicatedFromUid: a.uid });
    dup.inputs.quantity = 99;
    expect((await s.getQuote(a.id)).inputs.quantity).toBe(4);
    const b = await s.saveQuote({ ...quoteDraft({ tariff: 14 }), ...dup });
    expect(b.ok).toBe(true);
    expect((await s.getQuote(b.id)).duplicatedFromUid).toBe(a.uid);
    expect(await s.countQuotes()).toBe(2);
  });
});

describe('slot memory (REQ-012, TC-080)', () => {
  it('is empty on first run, written on save per slot, latest wins', async () => {
    const env = makeEnv();
    const s = await env.open();
    expect(await s.getSlotMemory()).toEqual({});
    await s.saveQuote(quoteDraft({ slots: [[1, 5], [3, 6]] }));
    await s.saveQuote(quoteDraft({ slots: [[1, 4], [2, 3]] }));
    expect(await s.getSlotMemory()).toEqual({ 1: 4, 2: 3, 3: 6 });
  });

  it('ignores and removes rows whose material no longer exists', async () => {
    const s = await makeEnv().open();
    await s.db.slotMemory.put({ slot: 9, materialId: 99, updatedAt: 0 });
    await s.saveQuote(quoteDraft({ slots: [[1, 99]] }));
    expect(await s.getSlotMemory()).toEqual({});
    expect(await s.db.slotMemory.count()).toBe(0);
  });
});

describe('export / import (REQ-026, REQ-043, D-007(5), TC-109–113)', () => {
  it('export settings: scope settings, no quotes, updates lastExportAt', async () => {
    const env = makeEnv();
    const s = await env.open();
    await s.saveQuote(quoteDraft());
    const out = await s.exportSettings();
    expect(out.fileName).toMatch(/^print-costing-settings-\d{4}-\d\d-\d\d-\d{4}\.json$/);
    const doc = JSON.parse(out.json);
    expect(doc).toMatchObject({ format: 'print-costing-backup', schemaVersion: 1, scope: 'settings' });
    expect(doc.data).not.toHaveProperty('quotes');
    expect(doc.data.materials).toHaveLength(7);
    expect(doc.data.slotMemory).toEqual([{ slot: 1, materialId: 4 }, { slot: 2, materialId: 4 }]);
    expect(await s.getMeta('lastExportAt')).toBe(env.clock.get());
  });

  it('settings round trip: change 3 settings, import, equal to export; quotes untouched (TC-110)', async () => {
    const s = await makeEnv().open();
    const q = await s.saveQuote(quoteDraft());
    const exported = await s.exportSettings();
    const before = await s.getSettings();
    await s.updatePrinterProfile({ tariffPerKwh: 20 });
    await s.updateMaterial(4, { spoolPricePerKg: 1 });
    await s.updatePricingSettings({ roundingStep: 10 });
    const parsed = await s.parseBackup(exported.json);
    expect(parsed.ok).toBe(true);
    expect(await s.previewImport(parsed.backup)).toEqual({ scope: 'settings', materials: 7, pricesDiffer: 1, quotesNew: 0, quotesSkipped: 0, quotesRepeated: 0 });
    const res = await s.importBackup(parsed.backup);
    expect(res.message).toBe('Imported 7 materials, settings.');
    const after = await s.getSettings();
    const strip = (x) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'createdAt' || k === 'updatedAt' ? undefined : v)));
    expect(strip(after)).toEqual(strip(before));
    expect(after.materials[0].floorMaterialId).toBe(2);
    expect(await s.getQuote(q.id)).toBeDefined();
    expect(await s.countQuotes()).toBe(1);
  });

  it('export everything → import elsewhere adds quotes; again skips them all (TC-111)', async () => {
    const env = makeEnv();
    const src = await env.open();
    for (const n of ['one', 'two', 'three']) {
      await src.saveQuote(quoteDraft({ itemName: n }));
      env.clock.tick();
    }
    const out = await src.exportEverything();
    expect(out.fileName).toMatch(/^print-costing-backup-\d{4}-\d\d-\d\d-\d{4}\.json$/);
    expect(JSON.parse(out.json).data.quotes).toHaveLength(3);

    const target = await makeEnv().open();
    await target.saveQuote(quoteDraft({ itemName: 'local' }));
    const p = await target.parseBackup(new File([out.json], out.fileName));
    expect(await target.previewImport(p.backup)).toMatchObject({ quotesNew: 2, quotesSkipped: 1 });
    // the target's uid generator restarted, so its own first quote collides with "one"
    const r1 = await target.importBackup(p.backup);
    expect(r1).toMatchObject({ quotesAdded: 2, quotesSkipped: 1 });
    const r2 = await target.importBackup(p.backup);
    expect(r2.message).toBe('Imported 7 materials, settings, 0 quotes (3 already here, skipped).');
    expect(await target.countQuotes()).toBe(3);
    const noId = (q) => Object.fromEntries(Object.entries(q).filter(([k]) => k !== 'id'));
    const srcQuotes = (await src.listQuotes()).items.map(noId);
    const imported = (await target.listQuotes()).items.filter((q) => q.itemName !== 'local').map(noId);
    expect(imported).toEqual(srcQuotes.filter((q) => q.itemName !== 'one'));
  });

  it('duplicate uids inside one file are added once', async () => {
    const env = makeEnv();
    const src = await env.open();
    await src.saveQuote(quoteDraft());
    const doc = JSON.parse((await src.exportEverything()).json);
    doc.data.quotes.push(doc.data.quotes[0]);
    const target = createStorage({ indexedDB: makeEnv().factory, IDBKeyRange, persist: async () => false });
    await target.open();
    const p = await target.parseBackup(JSON.stringify(doc));
    // DEF-104: an in-file repeat is not "already here"
    expect(await target.previewImport(p.backup)).toMatchObject({ quotesNew: 1, quotesSkipped: 0, quotesRepeated: 1 });
    expect(await target.importBackup(p.backup)).toMatchObject({ quotesAdded: 1, quotesSkipped: 0, quotesRepeated: 1 });
    expect(await target.countQuotes()).toBe(1);
  });

  it('DEF-104: 4 quotes in the file, 2 already here + 1 repeat → 1 added, 2 already here, 1 repeat', async () => {
    const env = makeEnv();
    const src = await env.open();
    for (const n of ['a', 'b', 'c']) {
      await src.saveQuote(quoteDraft({ itemName: n }));
      env.clock.tick();
    }
    const doc = JSON.parse((await src.exportEverything()).json);
    doc.data.quotes.push(doc.data.quotes[2]); // repeat of a quote the target doesn't have
    const keep = doc.data.quotes.slice(0, 2); // the target already has these two
    const target = createStorage({ indexedDB: makeEnv().factory, IDBKeyRange, persist: async () => false });
    await target.open();
    const seed = { ...doc, data: { ...doc.data, quotes: keep } };
    await target.importBackup((await target.parseBackup(JSON.stringify(seed))).backup);
    const p = await target.parseBackup(JSON.stringify(doc));
    expect(p.backup.quotes).toHaveLength(4);
    expect(await target.previewImport(p.backup)).toMatchObject({ quotesNew: 1, quotesSkipped: 2, quotesRepeated: 1 });
    expect(await target.importBackup(p.backup)).toMatchObject({ quotesAdded: 1, quotesSkipped: 2, quotesRepeated: 1 });
    expect(await target.countQuotes()).toBe(3);
  });

  it('invalid files are rejected and nothing is written (TC-112)', async () => {
    const s = await makeEnv().open();
    const doc = JSON.parse((await s.exportSettings()).json);
    doc.data.materials[0].spoolPricePerKg = -1;
    const p = await s.parseBackup(JSON.stringify(doc));
    expect(p.ok).toBe(false);
    await expect(s.importBackup(undefined)).rejects.toMatchObject({ code: 'NOT_VALIDATED' });
    expect((await s.getSettings()).materials[0].spoolPricePerKg).toBe(499);
  });

  it('import is all or nothing: a failing write leaves settings and quotes unchanged', async () => {
    const s = await makeEnv().open();
    await s.saveQuote(quoteDraft());
    const p = await s.parseBackup((await s.exportSettings()).json);
    // bypass validation to force a unique-index failure mid-transaction
    p.backup.materials[1] = { ...p.backup.materials[1], nameKey: p.backup.materials[0].nameKey };
    p.backup.pricingSettings.roundingStep = 10;
    await expect(s.importBackup(p.backup)).rejects.toBeTruthy();
    const st = await s.getSettings();
    expect(st.materials).toHaveLength(7);
    expect(st.pricingSettings.roundingStep).toBe(5);
    expect(await s.getSlotMemory()).toEqual({ 1: 4, 2: 4 });
    expect(await s.countQuotes()).toBe(1);
  });

  it('hostile import: prototype pollution does not reach objects or storage (TC-113)', async () => {
    const s = await makeEnv().open();
    const json = (await s.exportEverything()).json.replace('"format"', '"__proto__": {"polluted": 1}, "format"');
    const p = await s.parseBackup(json);
    expect(p.ok).toBe(true);
    await s.importBackup(p.backup);
    expect(({}).polluted).toBeUndefined();
    expect(await s.parseBackup({ size: 25 * 1024 * 1024, text: async () => '{}' })).toMatchObject({ ok: false });
  });
});
