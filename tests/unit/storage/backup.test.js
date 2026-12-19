import { describe, it, expect } from 'vitest';
import {
  readBackupText, validateBackup, parseBackup, jsonDepth, isoWithOffset, backupFileName, buildBackup,
} from '../../../src/storage/backup.js';
import { migrateData } from '../../../src/storage/migrate.js';
import { cleanTree } from '../../../src/storage/quote-shape.js';
import { formatErrors } from '../../../src/storage/validate.js';
import { defaultBundle } from './helpers.js';
import { readFileSync } from 'node:fs';

const v1Fixture = JSON.parse(readFileSync(new URL('./fixtures/backup-v1-all.json', import.meta.url), 'utf8'));

function settingsDoc(mutate = () => {}) {
  const b = defaultBundle();
  const doc = buildBackup({ ...b, slotMemory: [{ slot: 1, materialId: 4 }], appVersion: '1.0.0', now: 0 }).document;
  mutate(doc);
  return doc;
}
const clone = (x) => JSON.parse(JSON.stringify(x));
const paths = (r) => r.errors.map((e) => e.path);

describe('migrateData (§4.3)', () => {
  it('v1 → v1 is unchanged', () => {
    const d = { a: 1 };
    expect(migrateData(d, 1)).toBe(d);
  });
  it('runs steps in order and fails on a gap, newer or bad version', () => {
    const steps = { 1: (d) => ({ ...d, v2: true }), 2: (d) => ({ ...d, v3: true }) };
    expect(migrateData({}, 1, steps, 3)).toEqual({ v2: true, v3: true });
    expect(() => migrateData({}, 1, { 1: steps[1] }, 3)).toThrow(/No upgrade step from schema 2/);
    expect(() => migrateData({}, 2, steps, 1)).toThrow(/newer version/);
    expect(() => migrateData({}, 0)).toThrow(/at least 1/);
  });
});

describe('readBackupText (SEC-04)', () => {
  it('parses a valid string and a File', async () => {
    const text = JSON.stringify(settingsDoc());
    expect((await readBackupText(text)).ok).toBe(true);
    expect((await readBackupText(new File([text], 'b.json'))).ok).toBe(true);
  });

  it('refuses a 25 MB file before reading it', async () => {
    let read = false;
    const big = { size: 25 * 1024 * 1024, text: async () => { read = true; return '{}'; } };
    const r = await readBackupText(big);
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toMatch(/larger than 20 MB/);
    expect(read).toBe(false);
    const bigString = 'x'.repeat(21 * 1024 * 1024);
    expect((await readBackupText(bigString)).ok).toBe(false);
  });

  it('rejects not-JSON, missing input and 10,000-level nesting without throwing', async () => {
    expect(formatErrors((await readBackupText('not json')).errors)).toEqual(['The file is not valid JSON.']);
    expect((await readBackupText(undefined)).ok).toBe(false);
    const deep = '['.repeat(10000) + ']'.repeat(10000);
    const r = await readBackupText(deep);
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toMatch(/nested too deeply/);
  });

  it('jsonDepth ignores brackets inside strings and escapes', () => {
    expect(jsonDepth('{"a":"[[[[\\"{{{"}')).toBe(1);
    expect(jsonDepth('[[1],[2,[3]]]')).toBe(3);
  });

  it('drops __proto__, constructor and prototype at every level; nothing polluted (TC-113)', async () => {
    const doc = settingsDoc();
    const text = JSON.stringify(doc)
      .replace('{"format"', '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"format"')
      .replace('"name":"PETG Basic"', '"name":"PETG Basic","__proto__":{"polluted":3}');
    const r = await parseBackup(text);
    expect(r.ok).toBe(true);
    expect(({}).polluted).toBeUndefined();
    expect(Object.prototype.polluted).toBeUndefined();
    expect(Object.keys(r.backup.materials[0])).not.toContain('__proto__');
    expect(r.backup.materials[0].polluted).toBeUndefined();
  });
});

describe('validateBackup (TC-112)', () => {
  it('accepts a settings export and keeps ids and floor links', () => {
    const r = validateBackup(settingsDoc());
    expect(r.ok).toBe(true);
    expect(r.backup.scope).toBe('settings');
    expect(r.backup.quotes).toBeUndefined();
    expect(r.backup.materials[0].floorMaterialId).toBe(2);
    expect(r.backup.slotMemory).toEqual([{ slot: 1, materialId: 4 }]);
  });

  it('accepts the stored v1 full-backup fixture (upgrade baseline, §4.9)', () => {
    const r = validateBackup(clone(v1Fixture));
    expect(r.ok).toBe(true);
    expect(r.backup.quotes).toHaveLength(1);
  });

  it('rejects array, wrong format, wrong scope, bad and newer schemaVersion, missing data', () => {
    expect(validateBackup([]).ok).toBe(false);
    expect(paths(validateBackup(settingsDoc((d) => { d.format = 'other'; })))).toEqual(['format']);
    expect(paths(validateBackup(settingsDoc((d) => { d.scope = 'x'; })))).toEqual(['scope']);
    expect(paths(validateBackup(settingsDoc((d) => { d.schemaVersion = 1.5; })))).toEqual(['schemaVersion']);
    const newer = validateBackup(settingsDoc((d) => { d.schemaVersion = 99; }));
    expect(newer.errors[0].message).toBe('This file is from a newer version. Update/reload the site first.');
    expect(paths(validateBackup(settingsDoc((d) => { d.data = null; })))).toEqual(['data']);
  });

  it('lists all errors together with paths and no raw values', () => {
    const r = validateBackup(settingsDoc((d) => {
      d.data.materials[2].spoolPricePerKg = -5;
      d.data.pricingSettings.markupRetail.min = 9;
      d.data.materials[1].floorMaterialId = 2;
      d.data.materials[3].name = 'pla lite';
      d.data.printerProfiles.push({ ...d.data.printerProfiles[0], id: 2 });
      d.data.pricingSettings.commissionPct = { min: 12, max: 95, def: 13 };
      d.data.pricingSettings.taxOpsPct = { min: 3, max: 5, def: 4 };
    }));
    expect(r.ok).toBe(false);
    const lines = formatErrors(r.errors);
    expect(lines).toEqual(expect.arrayContaining([
      'materials[2].spoolPricePerKg: must not be negative',
      'pricingSettings.markupRetail: minimum must not be higher than maximum',
      'materials[1].floorMaterialId: a material cannot be its own floor',
      'materials[3].name: another material already has this name',
      'printerProfiles: exactly one printer profile must be active',
      'pricingSettings.taxOpsPct.max: commission maximum plus tax buffer maximum must be less than 100',
    ]));
    expect(lines.join('\n')).not.toContain('-5');
  });

  it('enforces structural limits: 201 materials, 2,001-char name, 65 slot rows', () => {
    const many = settingsDoc((d) => {
      d.data.materials = Array.from({ length: 201 }, (_, i) => ({ ...d.data.materials[3], id: i + 1, name: `M${i}` }));
    });
    expect(formatErrors(validateBackup(many).errors)).toContain('materials: must have at most 200 entries');
    const longName = settingsDoc((d) => { d.data.materials[0].name = 'x'.repeat(2001); });
    expect(paths(validateBackup(longName))).toContain('materials[0].name');
    const slots = settingsDoc((d) => { d.data.slotMemory = Array.from({ length: 65 }, (_, i) => ({ slot: i + 1, materialId: 1 })); });
    expect(paths(validateBackup(slots))).toContain('slotMemory');
  });

  it('drops bad slot memory rows with a note instead of failing', () => {
    const r = validateBackup(settingsDoc((d) => {
      d.data.slotMemory = [{ slot: 1, materialId: 4 }, { slot: 2, materialId: 99 }, 'junk', { slot: 1, materialId: 5 }];
    }));
    expect(r.ok).toBe(true);
    expect(r.backup.slotMemory).toEqual([{ slot: 1, materialId: 4 }]);
    expect(r.backup.notes).toHaveLength(3);
  });

  it('scope "all" requires a quotes list', () => {
    const r = validateBackup(settingsDoc((d) => { d.scope = 'all'; }));
    expect(paths(r)).toEqual(['quotes']);
  });
});

describe('quote validation on import (SEC-04 #1, TC-113)', () => {
  const allDoc = (mutateQuote) => {
    const d = clone(v1Fixture);
    mutateQuote(d.data.quotes[0], d);
    return d;
  };

  it('rejects a bad uid, missing objects, bad source, over-long notes', () => {
    const r = validateBackup(allDoc((q) => {
      q.uid = 'not-a-uuid';
      delete q.results;
      q.source = 'scanner';
      q.notes = 'n'.repeat(2001);
    }));
    expect(paths(r)).toEqual(expect.arrayContaining(['quotes[0].uid', 'quotes[0].results', 'quotes[0].source', 'quotes[0].notes']));
  });

  it('rejects non-finite numbers (1e999), non-numeric money strings and deep nesting', () => {
    const text = JSON.stringify(allDoc((q) => {
      q.results.cost.batch.electricity.exact = 'NaN; alert(1)';
      q.inputs.job.deep = { a: { b: { c: { d: { e: 1 } } } } };
    })).replace('"quantity":4,"wholesale"', '"quantity":1e999,"wholesale"');
    return parseBackup(text).then((r) => {
      expect(r.ok).toBe(false);
      expect(paths(r)).toEqual(expect.arrayContaining([
        'quotes[0].results.cost.batch.electricity.exact',
        'quotes[0].inputs.job.deep.a.b.c.d',
        'quotes[0].summary.quantity',
      ]));
    });
  });

  it('requires valid slotMaterials and quantity in inputs', () => {
    const r = validateBackup(allDoc((q) => {
      q.inputs.slotMaterials = [{ slot: 1, materialId: 4, materialName: 'A', useRefill: 'yes' }, { slot: 1, materialId: 0, materialName: '', useRefill: false }];
      q.inputs.quantity = 0;
    }));
    expect(paths(r)).toEqual(expect.arrayContaining([
      'quotes[0].inputs.slotMaterials[0].useRefill',
      'quotes[0].inputs.slotMaterials[1].slot',
      'quotes[0].inputs.slotMaterials[1].materialId',
      'quotes[0].inputs.slotMaterials[1].materialName',
      'quotes[0].inputs.quantity',
    ]));
  });

  it('limits quotes to 20,000', () => {
    const d = clone(v1Fixture);
    d.data.quotes = new Array(20001).fill(d.data.quotes[0]);
    expect(formatErrors(validateBackup(d).errors)).toEqual(['quotes: must have at most 20000 entries']);
  });

  it('cleanTree drops forbidden keys, rejects class instances, long arrays and too many keys', () => {
    const e = [];
    const obj = JSON.parse('{"a":1,"__proto__":{"x":1}}');
    expect(cleanTree(obj, 'r', e, 1)).toEqual({ a: 1 });
    cleanTree(new Date(), 'd', e, 1);
    cleanTree(new Array(1001).fill(0), 'arr', e, 1);
    cleanTree(Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`k${i}`, i])), 'o', e, 1);
    cleanTree({ ['k'.repeat(65)]: 1 }, 'kk', e, 1);
    expect(formatErrors(e)).toEqual([
      'd: must be plain data',
      'arr: must have at most 1000 entries',
      'o: must have at most 200 fields',
      'kk: has a field name that is too long',
    ]);
  });
});

describe('export helpers', () => {
  it('isoWithOffset and file name use local time', () => {
    const ms = Date.UTC(2026, 11, 18, 2, 15, 0);
    const iso = isoWithOffset(ms);
    expect(iso).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    expect(new Date(iso).getTime()).toBe(ms);
    expect(backupFileName('settings', ms)).toMatch(/^print-costing-settings-\d{4}-\d\d-\d\d-\d{4}\.json$/);
  });

  it('settings export has no quotes; "all" export drops local ids', () => {
    const b = defaultBundle();
    const s = buildBackup({ ...b, slotMemory: [], appVersion: '1', now: 0 });
    expect(s.document.scope).toBe('settings');
    expect(s.document.data).not.toHaveProperty('quotes');
    const a = buildBackup({ ...b, slotMemory: [], quotes: [{ id: 5, uid: 'u', inputs: {} }], appVersion: '1', now: 0 });
    expect(a.document.scope).toBe('all');
    expect(a.document.data.quotes[0]).not.toHaveProperty('id');
    expect(JSON.parse(a.json)).toEqual(a.document);
  });
});
