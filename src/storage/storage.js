// Storage API (DB-002). Settings with validated auto-save, reset, export/import, quotes with a
// full settings snapshot (never re-priced), History list/search, slot memory, floor-delete guard.
// All writes that touch more than one row run in one transaction (all or nothing).
import { APP_VERSION } from '../version.js';
import { buildBackup, parseBackup } from './backup.js';
import { DB_NAME, LIMITS, SCHEMA_VERSION } from './constants.js';
import { createDb } from './db.js';
import { defaultMaterials, defaultPricingSettings, defaultPrinterProfile } from './defaults.js';
import { cleanQuote } from './quote-shape.js';
import { PRICING_RANGE_KEYS, isPlainObject, validateSettings } from './validate.js';

/** Error with a stable `code` for the UI (message is user-facing text). */
export class StorageError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
    this.details = details;
  }
}

/** Maps low-level IndexedDB/Dexie errors to StorageError with a clear message. */
export function mapDbError(e) {
  if (e instanceof StorageError) return e;
  const name = e?.name ?? '';
  const inner = e?.inner?.name ?? '';
  if (name === 'VersionError' || inner === 'VersionError') {
    return new StorageError('NEWER_VERSION', 'Your saved data is from a newer version of the site. Reload to get the latest version.');
  }
  if (name === 'QuotaExceededError' || inner === 'QuotaExceededError') {
    return new StorageError('QUOTA', 'Storage full — export a backup and delete old quotes.');
  }
  return e;
}

/** DATA_DICTIONARY / SEC-04: History holds at most LIMITS.quotes quotes (DEF-L006). */
export const quoteLimitMessage = (max = LIMITS.quotes) => `History is full: it holds at most ${max.toLocaleString('en-US')} saved quotes. Export everything to keep a backup; use Export PDF or CSV for this quote.`;

const SETTINGS_TABLES = ['materials', 'printerProfiles', 'pricingSettings', 'slotMemory'];

const MATERIAL_FIELDS = ['name', 'spoolPricePerKg', 'refillPricePerKg', 'useRefill', 'powerProfile', 'floorMaterialId', 'premiumPct', 'sortOrder'];
const PROFILE_FIELDS = ['name', 'tariffPerKwh', 'powerProfiles', 'printerPrice', 'serviceLifeHours', 'depreciationMode', 'depreciationOverridePerHour'];
const PRICING_FIELDS = [...PRICING_RANGE_KEYS, 'roundingStep', 'feeMethod', 'failedPrintAllowancePct'];

/** Copies only `fields` present in `patch` onto a copy of `base` (never Object.assign of caller data). */
function applyPatch(base, patch, fields) {
  const out = structuredClone(base);
  if (!isPlainObject(patch)) return out;
  for (const f of fields) {
    if (Object.prototype.hasOwnProperty.call(patch, f)) out[f] = structuredClone(patch[f]);
  }
  return out;
}

/** Range patches may be partial: { markupRetail: { min: 3.1 } }. */
function applyPricingPatch(base, patch) {
  const out = applyPatch(base, patch, PRICING_FIELDS);
  if (!isPlainObject(patch)) return out;
  for (const k of PRICING_RANGE_KEYS) {
    if (isPlainObject(patch[k])) {
      const r = { ...base[k] };
      for (const part of ['min', 'max', 'def']) if (Object.prototype.hasOwnProperty.call(patch[k], part)) r[part] = patch[k][part];
      out[k] = r;
    }
  }
  return out;
}

const bySort = (a, b) => a.sortOrder - b.sortOrder || a.id - b.id;

/**
 * Creates a storage instance. Options (mostly for tests): name, indexedDB, IDBKeyRange,
 * now() → epoch ms, uuid() → UUID v4, persist() → Promise<boolean>, appVersion, onVersionChange(),
 * maxQuotes (default LIMITS.quotes).
 */
export function createStorage(options = {}) {
  const now = options.now ?? (() => Date.now());
  const uuid = options.uuid ?? (() => crypto.randomUUID());
  const appVersion = options.appVersion ?? APP_VERSION;
  const maxQuotes = options.maxQuotes ?? LIMITS.quotes;
  const persist = options.persist ?? (() => globalThis.navigator?.storage?.persist?.() ?? Promise.resolve(false));
  const db = createDb({ name: options.name ?? DB_NAME, indexedDB: options.indexedDB, IDBKeyRange: options.IDBKeyRange });

  // Another tab loaded a newer version: close so its upgrade can run (§4.7).
  db.on('versionchange', () => {
    db.close();
    options.onVersionChange?.();
  });

  async function readSettings() {
    const materials = (await db.materials.toArray()).sort(bySort);
    const printerProfiles = await db.printerProfiles.toArray();
    const pricingSettings = await db.pricingSettings.get('current');
    return { materials, printerProfiles, pricingSettings };
  }

  function writeDefaults(t) {
    return Promise.all([
      db.materials.clear(),
      db.printerProfiles.clear(),
      db.pricingSettings.clear(),
      db.slotMemory.clear(),
    ]).then(() => Promise.all([
      db.materials.bulkAdd(defaultMaterials(t)),
      db.printerProfiles.add(defaultPrinterProfile(t)),
      db.pricingSettings.put(defaultPricingSettings(t)),
    ]));
  }

  /** Validates the would-be settings; writes only when valid. */
  async function saveIfValid(mutate, write) {
    return db.transaction('rw', db.materials, db.printerProfiles, db.pricingSettings, async () => {
      const current = await readSettings();
      const next = mutate(current);
      const result = validateSettings(next);
      if (!result.ok) return { ok: false, errors: result.errors };
      await write(result.value);
      return { ok: true, errors: [] };
    });
  }

  const api = {
    db,

    /** Opens the DB; seeds defaults on first run only (§7). Returns { seeded }. */
    async open() {
      try {
        await db.open();
        const t = now();
        const seeded = await db.transaction('rw', db.meta, db.materials, db.printerProfiles, db.pricingSettings, db.slotMemory, async () => {
          const version = await db.meta.get('schemaVersion');
          if (version && version.value > SCHEMA_VERSION) return 'newer';
          if (!version) {
            await writeDefaults(t);
            await db.meta.bulkPut([
              { key: 'schemaVersion', value: SCHEMA_VERSION },
              { key: 'seededAt', value: t },
              { key: 'lastExportAt', value: null },
            ]);
            return true;
          }
          return false;
        });
        if (seeded === 'newer') {
          // Older cached site opening data written by a newer one: do not touch it (§4.8).
          db.close();
          throw new StorageError('NEWER_VERSION', 'Your saved data is from a newer version of the site. Reload to get the latest version.');
        }
        await db.meta.put({ key: 'lastAppVersion', value: appVersion });
        if (seeded) {
          let granted = false;
          try {
            granted = Boolean(await persist());
          } catch {
            granted = false;
          }
          await db.meta.put({ key: 'persistGranted', value: granted });
        }
        return { seeded };
      } catch (e) {
        throw mapDbError(e);
      }
    },

    close() {
      db.close();
    },

    async getMeta(key) {
      return (await db.meta.get(key))?.value;
    },

    /** { materials (display order), printerProfile (active), pricingSettings }. */
    async getSettings() {
      const { materials, printerProfiles, pricingSettings } = await readSettings();
      return { materials, printerProfile: printerProfiles.find((p) => p.isActive === 1), pricingSettings };
    },

    // ---- Auto-save (D-007(4)): each call validates the whole settings set and writes only if valid.

    async addMaterial(input) {
      let created;
      const res = await saveIfValid(
        (cur) => {
          const id = Math.max(0, ...cur.materials.map((m) => m.id)) + 1;
          const sortOrder = Math.max(0, ...cur.materials.map((m) => m.sortOrder)) + 1;
          created = applyPatch({ id, sortOrder, isSeed: false, refillPricePerKg: null, useRefill: false, floorMaterialId: null, premiumPct: 0 }, input, MATERIAL_FIELDS);
          created.id = id;
          created.isSeed = false;
          return { ...cur, materials: [...cur.materials, created] };
        },
        async (next) => {
          const clean = next.materials.find((m) => m.id === created.id);
          const t = now();
          await db.materials.add({ ...clean, createdAt: t, updatedAt: t });
        },
      );
      return res.ok ? { ...res, id: created.id } : res;
    },

    async updateMaterial(id, patch) {
      if (!(await db.materials.get(id))) return { ok: false, errors: [{ path: 'id', message: 'material not found' }] };
      return saveIfValid(
        (cur) => ({ ...cur, materials: cur.materials.map((m) => (m.id === id ? applyPatch(m, patch, MATERIAL_FIELDS) : m)) }),
        async (next) => {
          const clean = next.materials.find((m) => m.id === id);
          const old = await db.materials.get(id);
          await db.materials.put({ ...clean, createdAt: old.createdAt, updatedAt: now() });
        },
      );
    },

    /**
     * Deletes a material unless another material uses it as its price floor (D-007(6)).
     * Clears slot memory rows pointing to it. Saved quotes keep their snapshot.
     */
    async deleteMaterial(id) {
      return db.transaction('rw', db.materials, db.slotMemory, async () => {
        const all = await db.materials.toArray();
        const target = all.find((m) => m.id === id);
        if (!target) return { ok: false, code: 'NOT_FOUND', message: 'Material not found.' };
        const dependants = all.filter((m) => m.floorMaterialId === id).sort(bySort).map((m) => m.name);
        if (dependants.length) {
          return {
            ok: false,
            code: 'FLOOR_IN_USE',
            dependants,
            message: `${target.name} is the price floor of ${dependants.join(', ')}. Change their floor first.`,
          };
        }
        if (all.length === 1) return { ok: false, code: 'LAST_MATERIAL', message: 'Keep at least one material.' };
        await db.materials.delete(id);
        await db.slotMemory.filter((r) => r.materialId === id).delete();
        return { ok: true };
      });
    },

    /** Updates the active printer profile (machine, tariff, watts, depreciation). */
    async updatePrinterProfile(patch) {
      let activeId;
      return saveIfValid(
        (cur) => {
          activeId = cur.printerProfiles.find((p) => p.isActive === 1).id;
          return { ...cur, printerProfiles: cur.printerProfiles.map((p) => (p.id === activeId ? applyPatch(p, patch, PROFILE_FIELDS) : p)) };
        },
        async (next) => {
          const clean = next.printerProfiles.find((p) => p.id === activeId);
          const old = await db.printerProfiles.get(activeId);
          await db.printerProfiles.put({ ...clean, createdAt: old.createdAt, updatedAt: now() });
        },
      );
    },

    /** Updates packaging, markups, fees, rounding, fee method, failed-print allowance. */
    async updatePricingSettings(patch) {
      return saveIfValid(
        (cur) => ({ ...cur, pricingSettings: applyPricingPatch(cur.pricingSettings, patch) }),
        async (clean) => {
          await db.pricingSettings.put({ ...clean.pricingSettings, updatedAt: now() });
        },
      );
    },

    /** Replaces settings with the defaults and clears slot memory. Quotes and meta untouched (§6). */
    async resetToDefaults() {
      const t = now();
      await db.transaction('rw', db.materials, db.printerProfiles, db.pricingSettings, db.slotMemory, () => writeDefaults(t));
    },

    // ---- Export / import (REQ-026, REQ-043, D-007(5)).

    async exportSettings() {
      return exportBackup(false);
    },

    /** "Export everything": settings plus all quotes. */
    async exportEverything() {
      return exportBackup(true);
    },

    /** Reads and validates a string or File. Nothing is written. */
    parseBackup(input, opts) {
      return parseBackup(input, opts);
    },

    /**
     * Counts for the confirm step: materials, prices that differ, quotes new / already here /
     * repeated inside the file (a uid listed twice is added once; DEF-104).
     */
    async previewImport(backup) {
      const current = await db.materials.toArray();
      const byKey = new Map(current.map((m) => [m.nameKey, m]));
      const priceKeys = ['spoolPricePerKg', 'refillPricePerKg', 'premiumPct'];
      const pricesDiffer = backup.materials.filter((m) => {
        const c = byKey.get(m.nameKey);
        return !c || priceKeys.some((k) => c[k] !== m[k]);
      }).length;
      let quotesNew = 0;
      let quotesSkipped = 0;
      let quotesRepeated = 0;
      if (backup.quotes) {
        const existing = new Set(await db.quotes.orderBy('uid').keys());
        const seen = new Set();
        for (const q of backup.quotes) {
          if (seen.has(q.uid)) quotesRepeated += 1;
          else if (existing.has(q.uid)) quotesSkipped += 1;
          else quotesNew += 1;
          seen.add(q.uid);
        }
      }
      return { scope: backup.scope, materials: backup.materials.length, pricesDiffer, quotesNew, quotesSkipped, quotesRepeated };
    },

    /**
     * Applies a validated backup in one transaction: settings and slot memory replaced; quotes
     * (scope "all") ADDED, skipping any uid already stored. Existing quotes never change.
     */
    async importBackup(backup) {
      if (!backup || !Array.isArray(backup.materials)) throw new StorageError('NOT_VALIDATED', 'Validate the file with parseBackup first.');
      const t = now();
      try {
        return await db.transaction('rw', [...SETTINGS_TABLES.map((n) => db.table(n)), db.quotes], async () => {
          await Promise.all(SETTINGS_TABLES.map((n) => db.table(n).clear()));
          await db.materials.bulkAdd(backup.materials.map((m) => ({ ...m, createdAt: t, updatedAt: t })));
          await db.printerProfiles.bulkAdd(backup.printerProfiles.map((p) => ({ ...p, createdAt: t, updatedAt: t })));
          await db.pricingSettings.put({ ...backup.pricingSettings, updatedAt: t });
          await db.slotMemory.bulkPut(backup.slotMemory.map((s) => ({ ...s, updatedAt: t })));
          let added = 0;
          let skipped = 0;
          let repeated = 0;
          if (backup.quotes) {
            const existing = new Set(await db.quotes.orderBy('uid').keys());
            const seen = new Set();
            const fresh = [];
            for (const q of backup.quotes) {
              if (seen.has(q.uid)) {
                repeated += 1; // listed twice in this file: the first copy decides
                continue;
              }
              seen.add(q.uid);
              if (existing.has(q.uid)) {
                skipped += 1;
                continue;
              }
              existing.add(q.uid);
              fresh.push(structuredClone(q));
            }
            const count = existing.size - fresh.length;
            if (count + fresh.length > maxQuotes) {
              throw new StorageError('QUOTE_LIMIT', `This backup would make ${(count + fresh.length).toLocaleString('en-US')} saved quotes; History holds at most ${maxQuotes.toLocaleString('en-US')}. Nothing was changed.`);
            }
            // One bulk write instead of one add per quote (5,000+ quote restores, DEF-L001).
            for (let i = 0; i < fresh.length; i += 1000) await db.quotes.bulkAdd(fresh.slice(i, i + 1000));
            added = fresh.length;
          }
          const quotesText = backup.quotes ? `, ${added} quotes (${skipped} already here, skipped${repeated ? `; ${repeated} repeated in the file` : ''})` : '';
          return {
            materials: backup.materials.length,
            quotesAdded: added,
            quotesSkipped: skipped,
            quotesRepeated: repeated,
            notes: backup.notes ?? [],
            message: `Imported ${backup.materials.length} materials, settings${quotesText}.`,
          };
        });
      } catch (e) {
        throw mapDbError(e);
      }
    },

    // ---- Quotes (REQ-039, 041, 044; AC-004).

    /**
     * Saves a quote with a FULL deep copy of the live settings (snapshot) taken in the same
     * transaction, and remembers the material per slot (REQ-012, on save — O-7).
     * draft: { itemName?, notes?, source, duplicatedFromUid?, extracted?, inputs, results,
     *          summary, engineVersion, resolved? }. Returns { ok, id, uid } | { ok:false, errors }.
     */
    async saveQuote(draft) {
      if (!isPlainObject(draft)) return { ok: false, errors: [{ path: 'quote', message: 'must be an object' }] };
      const t = now();
      try {
        return await db.transaction('rw', db.quotes, db.slotMemory, db.materials, db.printerProfiles, db.pricingSettings, async () => {
          if ((await db.quotes.count()) >= maxQuotes) throw new StorageError('QUOTE_LIMIT', quoteLimitMessage(maxQuotes));
          const s = await readSettings();
          const snapshot = {
            snapshotVersion: SCHEMA_VERSION,
            materials: s.materials,
            printerProfile: s.printerProfiles.find((p) => p.isActive === 1),
            pricingSettings: s.pricingSettings,
            resolved: draft.resolved ?? null,
          };
          const errors = [];
          const record = cleanQuote(
            {
              uid: uuid(),
              schemaVersion: SCHEMA_VERSION,
              appVersion,
              engineVersion: draft.engineVersion,
              createdAt: t,
              itemName: draft.itemName ?? '',
              notes: draft.notes ?? '',
              source: draft.source,
              duplicatedFromUid: draft.duplicatedFromUid ?? null,
              extracted: draft.extracted ?? null,
              inputs: draft.inputs,
              settingsSnapshot: structuredClone(snapshot),
              results: draft.results,
              summary: draft.summary,
            },
            'quote',
            errors,
          );
          if (!record) return { ok: false, errors };
          const id = await db.quotes.add(record);
          const known = new Set(s.materials.map((m) => m.id));
          const rows = record.inputs.slotMaterials
            .filter((sm) => known.has(sm.materialId))
            .map((sm) => ({ slot: sm.slot, materialId: sm.materialId, updatedAt: t }));
          if (rows.length) await db.slotMemory.bulkPut(rows);
          return { ok: true, id, uid: record.uid };
        });
      } catch (e) {
        throw mapDbError(e);
      }
    },

    /** One saved quote exactly as stored, or undefined. */
    async getQuote(id) {
      return db.quotes.get(id);
    },

    async countQuotes() {
      return db.quotes.count();
    },

    /** Newest first, paged: { total, items }. */
    async listQuotes({ offset = 0, limit = 15 } = {}) {
      const total = await db.quotes.count();
      const items = await db.quotes.orderBy('createdAt').reverse().offset(offset).limit(limit).toArray();
      return { total, items };
    },

    /**
     * Case-insensitive "contains" search on item name, newest first. Blank term = full list.
     * DEF-L004: matches on the stored lowercase `itemNameKey` index with key-only cursors (no
     * record is read or cloned), then reads only the page of records shown.
     */
    async searchQuotes(term, { offset = 0, limit = 15 } = {}) {
      const key = typeof term === 'string' ? term.trim().toLowerCase().slice(0, LIMITS.itemName) : '';
      if (!key) return api.listQuotes({ offset, limit });
      return db.transaction('r', db.quotes, async () => {
        const byName = db.quotes.orderBy('itemNameKey');
        const [names, ids] = await Promise.all([byName.keys(), byName.primaryKeys()]);
        const hits = new Set();
        for (let i = 0; i < names.length; i += 1) if (names[i].includes(key)) hits.add(ids[i]);
        if (!hits.size) return { total: 0, items: [] };
        const newest = await db.quotes.orderBy('createdAt').reverse().primaryKeys();
        const ordered = newest.filter((id) => hits.has(id));
        const page = ordered.slice(offset, offset + limit);
        return { total: ordered.length, items: await db.quotes.bulkGet(page) };
      });
    },

    /**
     * Input for "Duplicate" (REQ-041): a deep copy of the saved inputs to be re-priced with
     * today's settings as a NEW quote. The original is never changed. Undefined if not found.
     */
    async duplicateQuoteInput(id) {
      const q = await db.quotes.get(id);
      if (!q) return undefined;
      return {
        itemName: q.itemName,
        notes: q.notes,
        source: q.source,
        extracted: structuredClone(q.extracted),
        inputs: structuredClone(q.inputs),
        duplicatedFromUid: q.uid,
      };
    },

    // ---- Slot memory (REQ-012).

    /** { [slot]: materialId } for remembered slots whose material still exists; stale rows removed. */
    async getSlotMemory() {
      return db.transaction('rw', db.slotMemory, db.materials, async () => {
        const rows = await db.slotMemory.toArray();
        const ids = new Set(await db.materials.toCollection().primaryKeys());
        const out = {};
        const stale = [];
        for (const r of rows) {
          if (ids.has(r.materialId)) out[r.slot] = r.materialId;
          else stale.push(r.slot);
        }
        if (stale.length) await db.slotMemory.bulkDelete(stale);
        return out;
      });
    },
  };

  async function exportBackup(withQuotes) {
    const t = now();
    const { materials, printerProfiles, pricingSettings } = await readSettings();
    const slotMemory = await db.slotMemory.toArray();
    const quotes = withQuotes ? await db.quotes.orderBy('createdAt').toArray() : undefined;
    const out = buildBackup({ materials, printerProfiles, pricingSettings, slotMemory, quotes, appVersion, now: t });
    await db.meta.put({ key: 'lastExportAt', value: t });
    return out;
  }

  return api;
}

