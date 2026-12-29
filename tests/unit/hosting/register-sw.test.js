import { describe, it, expect, vi } from 'vitest';
import { registerServiceWorker, removeServiceWorker, swDisabledByControl } from '../../../src/sw/register-sw.js';

class Emitter {
  constructor() { this.l = {}; }
  addEventListener(t, fn) { (this.l[t] ??= []).push(fn); }
  emit(t, e) { for (const fn of this.l[t] ?? []) fn(e); }
}
class FakeWorker extends Emitter {
  constructor(state = 'installing') { super(); this.state = state; this.postMessage = vi.fn(); }
  set(state) { this.state = state; this.emit('statechange'); }
}
function setup({ controller = true, waiting = null, installing = null, active = new FakeWorker('activated') } = {}) {
  const reg = Object.assign(new Emitter(), { waiting, installing, active, update: vi.fn(async () => {}) });
  const sw = Object.assign(new Emitter(), { controller: controller ? {} : null, register: vi.fn(async () => reg) });
  const doc = Object.assign(new Emitter(), { visibilityState: 'visible' });
  const entries = [];
  const log = Object.fromEntries(['debug', 'info', 'warn'].map((lv) => [lv, (c, m) => entries.push(`${lv} ${c} ${m}`)]));
  const reload = vi.fn();
  const win = new Emitter();
  const timers = [];
  const setTimer = vi.fn((fn, ms) => timers.push({ fn, ms }));
  const setRepeat = vi.fn((fn, ms) => timers.push({ fn, ms, repeat: true }));
  const clock = { t: 1_000_000 };
  const now = () => clock.t;
  return { reg, sw, doc, log, entries, reload, win, timers, setTimer, setRepeat, clock, now, nav: { serviceWorker: sw } };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('registerServiceWorker (DEF-002, SEC-13)', () => {
  it('registers sw.js at the base path with the base path as scope; nothing in dev', async () => {
    const s = setup();
    await registerServiceWorker({ ...s, base: '/print-costing/', enabled: true, promptUpdate: async () => false });
    expect(s.sw.register).toHaveBeenCalledWith('/print-costing/sw.js', { scope: '/print-costing/', updateViaCache: 'none' });
    const d = setup();
    expect(await registerServiceWorker({ ...d, base: '/x/', enabled: false, promptUpdate: async () => false })).toBeNull();
    expect(d.sw.register).not.toHaveBeenCalled();
  });

  it('first visit: logs "Ready to work offline" when the worker activates; no prompt', async () => {
    const inst = new FakeWorker('installing');
    const s = setup({ controller: false, installing: inst, active: null });
    const promptUpdate = vi.fn();
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate });
    inst.set('installed');
    inst.set('activated');
    expect(s.entries).toContain('info offline Ready to work offline');
    expect(promptUpdate).not.toHaveBeenCalled();
  });

  it('waiting worker + Reload: SKIP_WAITING is sent and the page reloads once it takes over', async () => {
    const waiting = new FakeWorker('installed');
    const s = setup({ waiting });
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate: async () => true });
    await flush();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(s.reload).not.toHaveBeenCalled();
    s.sw.emit('controllerchange');
    expect(s.reload).toHaveBeenCalledTimes(1);
    expect(s.entries).toContain('info update A new version is ready');
  });

  it('Later: no SKIP_WAITING, no reload, not asked again in this page', async () => {
    const waiting = new FakeWorker('installed');
    const s = setup({ waiting });
    const promptUpdate = vi.fn(async () => false);
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate });
    await flush();
    s.sw.emit('controllerchange'); // e.g. another tab accepted: still no surprise reload here
    s.doc.emit('visibilitychange');
    await flush();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(s.reload).not.toHaveBeenCalled();
    expect(promptUpdate).toHaveBeenCalledTimes(1);
  });

  it('an update found while the app is open triggers the prompt once installed', async () => {
    const s = setup();
    const promptUpdate = vi.fn(async () => true);
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate });
    const next = new FakeWorker('installing');
    s.reg.installing = next;
    s.reg.emit('updatefound');
    s.reg.installing = null;
    s.reg.waiting = next;
    next.set('installed');
    await flush();
    expect(promptUpdate).toHaveBeenCalledTimes(1);
    expect(next.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('a toast closed by something else is offered again on the next check', async () => {
    const waiting = new FakeWorker('installed');
    const s = setup({ waiting });
    const promptUpdate = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(true);
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate });
    await flush();
    s.doc.emit('visibilitychange');
    await flush(); await flush();
    expect(promptUpdate).toHaveBeenCalledTimes(2);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('logs "No update available" at DEBUG and warns when registration fails or SW is missing', async () => {
    const s = setup();
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate: async () => false });
    await flush();
    s.clock.t += 10 * 60 * 1000;
    s.doc.emit('visibilitychange');
    await flush();
    expect(s.entries).toContain('debug update No update available (back in view)');
    const f = setup();
    f.sw.register = vi.fn(async () => { throw new Error('blocked'); });
    expect(await registerServiceWorker({ ...f, base: '/p/', enabled: true, promptUpdate: async () => false })).toBeNull();
    expect(f.entries.some((e) => e.startsWith('warn offline'))).toBe(true);
    const n = setup();
    expect(await registerServiceWorker({ ...n, nav: {}, base: '/p/', enabled: true, promptUpdate: async () => false })).toBeNull();
    expect(n.entries[0]).toMatch(/^warn offline/);
  });
});

describe('registerServiceWorker: update checks reach users on an old version', () => {
  it('checks on load only when no worker controls the page (hard reload), not on the first visit', async () => {
    const hard = setup({ controller: false });
    await registerServiceWorker({ ...hard, base: '/p/', enabled: true, promptUpdate: async () => false });
    expect(hard.reg.update).toHaveBeenCalledTimes(1);
    // A controlled load is left to the browser's own navigation check: a second update job at the
    // same moment races it (a skipWaiting worker could stay waiting, sw-kill-switch.spec.js).
    const s = setup();
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate: async () => false });
    expect(s.reg.update).not.toHaveBeenCalled();
    const f = setup({ controller: false, active: null, installing: new FakeWorker('installing') });
    await registerServiceWorker({ ...f, base: '/p/', enabled: true, promptUpdate: async () => false });
    expect(f.reg.update).not.toHaveBeenCalled();
  });

  it("the browser's load check finds a new build: prompt once it is installed", async () => {
    const s = setup();
    const next = new FakeWorker('installing');
    const promptUpdate = vi.fn(async () => true);
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate });
    s.reg.installing = next; s.reg.emit('updatefound');
    await flush();
    s.reg.installing = null; s.reg.waiting = next;
    next.set('installed');
    await flush();
    expect(promptUpdate).toHaveBeenCalledTimes(1);
    expect(next.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('a worker already waiting at page load is offered once (not again by the load check)', async () => {
    const waiting = new FakeWorker('installed');
    const s = setup({ waiting });
    const promptUpdate = vi.fn(() => new Promise(() => {})); // toast stays open
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate });
    await flush();
    expect(promptUpdate).toHaveBeenCalledTimes(1);
  });

  it('checks again on back/forward-cache restore, when back online and every hour while visible', async () => {
    const s = setup();
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate: async () => false });
    await flush();
    s.clock.t += 10 * 60 * 1000;
    s.win.emit('pageshow', { persisted: false });
    await flush();
    expect(s.reg.update).toHaveBeenCalledTimes(0);
    s.clock.t += 10 * 60 * 1000;
    s.win.emit('pageshow', { persisted: true });
    await flush();
    s.clock.t += 10 * 60 * 1000;
    s.win.emit('online');
    await flush();
    const hourly = s.timers.find((t) => t.repeat);
    expect(hourly.ms).toBe(60 * 60 * 1000);
    hourly.fn();
    await flush();
    s.doc.visibilityState = 'hidden';
    hourly.fn(); // hidden tab: no check
    await flush();
    expect(s.reg.update).toHaveBeenCalledTimes(3);
  });

  it('view/online/restore checks keep a 10 min gap; hourly checks do not wait', async () => {
    const s = setup();
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate: async () => false });
    await flush();
    for (let i = 0; i < 5; i++) { s.doc.emit('visibilitychange'); s.win.emit('online'); s.win.emit('pageshow', { persisted: true }); await flush(); }
    expect(s.reg.update).not.toHaveBeenCalled(); // the browser just checked on load: no fetch
    s.clock.t += 9 * 60 * 1000 + 59_999;
    s.doc.emit('visibilitychange'); await flush();
    expect(s.reg.update).not.toHaveBeenCalled();
    s.clock.t += 1;
    s.doc.emit('visibilitychange'); await flush();
    s.doc.emit('visibilitychange'); await flush();
    expect(s.reg.update).toHaveBeenCalledTimes(1);
    s.timers.find((t) => t.repeat).fn(); await flush(); // hourly runs regardless of the gap
    expect(s.reg.update).toHaveBeenCalledTimes(2);
    s.doc.emit('visibilitychange'); await flush(); // ...and counts as the latest check
    expect(s.reg.update).toHaveBeenCalledTimes(2);
    const hard = setup({ controller: false }); // hard reload: our load check runs and starts the gap
    await registerServiceWorker({ ...hard, base: '/p/', enabled: true, promptUpdate: async () => false });
    await flush();
    hard.doc.emit('visibilitychange'); await flush();
    expect(hard.reg.update).toHaveBeenCalledTimes(1);
  });

  it('a failing install is not retried on every tab switch (each retry would refetch the precache)', async () => {
    const s = setup();
    s.reg.update = vi.fn(async () => { const w = new FakeWorker('installing'); s.reg.installing = w; s.reg.emit('updatefound'); s.reg.installing = null; w.set('redundant'); });
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate: async () => false });
    await flush();
    for (let i = 0; i < 40; i++) { s.clock.t += 30_000; s.doc.emit('visibilitychange'); await flush(); } // 20 min of tab switching
    expect(s.reg.update).toHaveBeenCalledTimes(2);
    expect(s.entries.filter((e) => e.includes('could not be downloaded'))).toHaveLength(2);
  });

  it('re-offers after a closed prompt stop after 3 per worker', async () => {
    const waiting = new FakeWorker('installed');
    const s = setup({ waiting });
    const promptUpdate = vi.fn(async () => null);
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate });
    await flush();
    let fired = 0;
    for (let i = 0; i < 10; i++) { const t = s.timers.find((x) => !x.repeat); if (!t) break; s.timers.splice(s.timers.indexOf(t), 1); t.fn(); fired++; await flush(); }
    expect(fired).toBe(3); // no 4th timer: the prompt does not come back every 15 s forever
    const calls = promptUpdate.mock.calls.length;
    s.clock.t += 10 * 60 * 1000;
    s.doc.emit('visibilitychange'); await flush();
    expect(promptUpdate).toHaveBeenCalledTimes(calls + 1); // the next update check still offers it
  });

  it('a prompt replaced by another popup is shown again after a short delay', async () => {
    const waiting = new FakeWorker('installed');
    const s = setup({ waiting });
    const promptUpdate = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(true);
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate });
    await flush();
    const again = s.timers.find((t) => !t.repeat);
    expect(again.ms).toBe(15_000);
    again.fn();
    await flush();
    expect(promptUpdate).toHaveBeenCalledTimes(2);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
  });

  it('Later is respected by every later check in this page', async () => {
    const waiting = new FakeWorker('installed');
    const s = setup({ waiting });
    const promptUpdate = vi.fn(async () => false);
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate });
    await flush();
    s.win.emit('online'); s.doc.emit('visibilitychange'); s.timers.find((t) => t.repeat).fn();
    await flush();
    expect(promptUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('registerServiceWorker: offline-ready log', () => {
  it('logs "Ready to work offline" once even when the worker is seen twice', async () => {
    const inst = new FakeWorker('installing');
    const s = setup({ controller: false, installing: inst, active: null });
    await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate: async () => false });
    s.reg.emit('updatefound'); // same worker reported again
    inst.set('activated');
    expect(s.entries.filter((e) => e.includes('Ready to work offline'))).toHaveLength(1);
  });
});

const control = (body, { ok = true, redirected = false } = {}) => vi.fn(async () => ({ ok, redirected, json: async () => body }));
function fakeCaches(names) {
  const set = new Set(names);
  return { set, keys: async () => [...set], delete: vi.fn(async (n) => set.delete(n)) };
}

describe('registerServiceWorker: kill switch (SEC-13 #4)', () => {
  const withKill = (s, extra = {}) => {
    const ours = { scope: 'https://x.test/p/', unregister: vi.fn(async () => true) };
    const other = { scope: 'https://x.test/other-site/', unregister: vi.fn(async () => true) };
    s.sw.getRegistrations = vi.fn(async () => [ours, other]);
    const cacheStorage = fakeCaches(['print-costing-precache-abc', 'other-site-cache']);
    const store = new Map();
    const session = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    return { ours, other, cacheStorage, session, store, opts: { ...s, base: '/p/', origin: 'https://x.test', enabled: true, promptUpdate: async () => false, cacheStorage, session, ...extra } };
  };

  it('"disabled": does not register, unregisters only our worker, deletes only our caches, reloads once', async () => {
    const s = setup();
    const k = withKill(s, { fetchImpl: control({ serviceWorker: 'disabled' }) });
    expect(await registerServiceWorker(k.opts)).toBeNull();
    expect(s.sw.register).not.toHaveBeenCalled();
    expect(k.ours.unregister).toHaveBeenCalledTimes(1);
    expect(k.other.unregister).not.toHaveBeenCalled();
    expect([...k.cacheStorage.set]).toEqual(['other-site-cache']);
    expect(s.reload).toHaveBeenCalledTimes(1);
    expect(k.opts.fetchImpl).toHaveBeenCalledWith('/p/sw-control.json', expect.objectContaining({ cache: 'no-store' }));
    expect(s.entries).toContain('warn offline Offline mode is switched off for this site');
    // The reloaded page (still "disabled") does not reload again.
    await registerServiceWorker(k.opts);
    expect(s.reload).toHaveBeenCalledTimes(1);
  });

  it('"disabled" on a page that no worker controls: cleans up, no reload', async () => {
    const s = setup({ controller: false });
    const k = withKill(s, { fetchImpl: control({ serviceWorker: 'disabled' }) });
    await registerServiceWorker(k.opts);
    expect(s.reload).not.toHaveBeenCalled();
    expect(k.ours.unregister).toHaveBeenCalled();
  });

  it('enabled, missing, redirected, broken or offline control file: registers as usual', async () => {
    for (const fetchImpl of [
      control({ serviceWorker: 'enabled' }),
      control(null, { ok: false }),
      control({ serviceWorker: 'disabled' }, { redirected: true }),
      vi.fn(async () => ({ ok: true, json: async () => { throw new SyntaxError('bad'); } })),
      vi.fn(async () => { throw new TypeError('Failed to fetch'); }),
    ]) {
      const s = setup();
      const k = withKill(s, { fetchImpl });
      k.store.set('pc-sw-killed-reload', '1');
      expect(await registerServiceWorker(k.opts)).toBe(s.reg);
      expect(k.ours.unregister).not.toHaveBeenCalled();
      expect(k.cacheStorage.set.has('print-costing-precache-abc')).toBe(true);
      expect(k.store.has('pc-sw-killed-reload')).toBe(false); // re-armed for a later kill
    }
  });

  it('offline (navigator.onLine false): the flag is not requested', async () => {
    const s = setup();
    const k = withKill(s, { fetchImpl: control({ serviceWorker: 'disabled' }) });
    expect(await registerServiceWorker({ ...k.opts, nav: { serviceWorker: s.sw, onLine: false } })).toBe(s.reg);
    expect(k.opts.fetchImpl).not.toHaveBeenCalled();
  });

  it('helpers: swDisabledByControl and removeServiceWorker', async () => {
    expect(await swDisabledByControl('/p/', control({ serviceWorker: 'disabled' }))).toBe(true);
    expect(await swDisabledByControl('/p/', control({ serviceWorker: 'off' }))).toBe(false);
    const sw = { getRegistrations: async () => [{ scope: 'https://x.test/p/', unregister: async () => true }] };
    expect(await removeServiceWorker({ sw, cacheStorage: fakeCaches([]), scope: 'https://x.test/p/' })).toBe(1);
  });
});

describe('registerServiceWorker: update accepted in another tab (SEC-002)', () => {
  it('shows "updated in another tab" once; Reload reloads, Later does not', async () => {
    for (const [answer, reloads] of [[true, 1], [false, 0]]) {
      const s = setup();
      const notifyUpdatedElsewhere = vi.fn(async () => answer);
      await registerServiceWorker({ ...s, base: '/p/', enabled: true, promptUpdate: async () => false, notifyUpdatedElsewhere });
      s.sw.controller = { next: true };
      s.sw.emit('controllerchange');
      await flush();
      s.sw.emit('controllerchange');
      await flush();
      expect(notifyUpdatedElsewhere).toHaveBeenCalledTimes(1);
      expect(s.reload).toHaveBeenCalledTimes(reloads);
      expect(s.entries).toContain('info update Sukat3D was updated in another tab');
    }
  });

  it('not on the first install (clients.claim) and not after this tab pressed Reload', async () => {
    const first = setup({ controller: false, installing: new FakeWorker('installing'), active: null });
    const n1 = vi.fn();
    await registerServiceWorker({ ...first, base: '/p/', enabled: true, promptUpdate: async () => false, notifyUpdatedElsewhere: n1 });
    first.sw.controller = {};
    first.sw.emit('controllerchange');
    await flush();
    expect(n1).not.toHaveBeenCalled();
    expect(first.reload).not.toHaveBeenCalled();

    const waiting = new FakeWorker('installed');
    const mine = setup({ waiting });
    const n2 = vi.fn();
    await registerServiceWorker({ ...mine, base: '/p/', enabled: true, promptUpdate: async () => true, notifyUpdatedElsewhere: n2 });
    await flush();
    mine.sw.emit('controllerchange');
    expect(n2).not.toHaveBeenCalled();
    expect(mine.reload).toHaveBeenCalledTimes(1);
  });
});
