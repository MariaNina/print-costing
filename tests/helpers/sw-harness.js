// Runs a service-worker script in Node with fake self / caches / clients / fetch, so its event
// handlers can be tested directly (SEC-13). Only what sw.js and sw-kill.js use is faked.
import { vi } from 'vitest';

/** A Response with the read-only fields the SW checks set as we like. */
export function resp(body, { status = 200, type = 'basic', redirected = false, json = false } = {}) {
  const r = new Response(json ? JSON.stringify(body) : body, { status, headers: json ? { 'Content-Type': 'application/json' } : {} });
  Object.defineProperty(r, 'type', { value: type });
  Object.defineProperty(r, 'redirected', { value: redirected });
  return r;
}

class FakeCache {
  constructor() { this.map = new Map(); }
  async match(url) { const r = this.map.get(typeof url === 'string' ? url : url.url); return r ? r.clone() : undefined; }
  async put(url, res) { this.map.set(typeof url === 'string' ? url : url.url, res); }
  async keys() { return [...this.map.keys()].map((url) => ({ url })); }
}

export class FakeCacheStorage {
  constructor() { this.stores = new Map(); }
  async open(name) { if (!this.stores.has(name)) this.stores.set(name, new FakeCache()); return this.stores.get(name); }
  async keys() { return [...this.stores.keys()]; }
  async delete(name) { return this.stores.delete(name); }
  async has(name) { return this.stores.has(name); }
}

/**
 * @param {string} source the SW script (rendered: no manifest placeholder left)
 * @param {{ scope?: string, routes?: Record<string, () => Response>, caches?: FakeCacheStorage, windows?: string[] }} o
 */
export function loadServiceWorker(source, { scope = 'https://example.test/print-costing/', routes = {}, caches = new FakeCacheStorage(), windows = [] } = {}) {
  const listeners = {};
  const pages = windows.map((url) => ({ url, navigate: vi.fn(async () => {}) }));
  const self = {
    addEventListener: (t, fn) => { (listeners[t] ??= []).push(fn); },
    registration: { scope, unregister: vi.fn(async () => true) },
    clients: { matchAll: vi.fn(async () => pages), claim: vi.fn(async () => {}) },
    skipWaiting: vi.fn(),
  };
  const fetch = vi.fn(async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    const route = routes[url];
    if (!route) return resp('not found', { status: 404 });
    return route();
  });
  new Function('self', 'caches', 'fetch', source)(self, caches, fetch);

  /** Fires an extendable event; resolves when every waitUntil/respondWith promise settles. */
  async function fire(type, extra = {}) {
    const waits = [];
    let response;
    const event = { ...extra, waitUntil: (p) => waits.push(p), respondWith: (p) => { response = p; } };
    for (const fn of listeners[type] ?? []) fn(event);
    const res = await response;
    await Promise.all(waits);
    return { responded: response !== undefined, response: res };
  }
  const request = (url, mode = 'no-cors') => ({ method: 'GET', url, mode });
  return { self, caches, fetch, pages, fire, request };
}
