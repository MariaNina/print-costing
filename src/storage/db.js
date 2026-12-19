// Dexie database: stores and versions (DATA_DICTIONARY §1.1, §4). Only storage/ imports this file.
// Rules for later versions: additive only, keep every earlier db.version() declaration, bump
// SCHEMA_VERSION, and run the shared pure steps from migrate.js inside .upgrade().
import Dexie from 'dexie';
import { DB_NAME } from './constants.js';

export function createDb({ name = DB_NAME, indexedDB, IDBKeyRange } = {}) {
  const deps = indexedDB ? { indexedDB, IDBKeyRange } : undefined;
  const db = new Dexie(name, deps);
  db.version(1).stores({
    meta: '&key',
    materials: '++id, &nameKey, sortOrder',
    printerProfiles: '++id, isActive',
    pricingSettings: '&key',
    slotMemory: '&slot',
    quotes: '++id, &uid, createdAt, itemNameKey',
  });
  return db;
}
