import { describe, it, expect, vi } from 'vitest';
import { registerServiceWorker } from '../../../src/sw/register-sw.js';

class Emitter {
  constructor() { this.l = {}; }
  addEventListener(t, fn) { (this.l[t] ??= []).push(fn); }
  emit(t) { for (const fn of this.l[t] ?? []) fn(); }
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
  return { reg, sw, doc, log, entries, reload, nav: { serviceWorker: sw } };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('registerServiceWorker (DEF-002, SEC-13)', () => {
  it('registers sw.js at the base path with the base path as scope; nothing in dev', async () => {
    const s = setup();
    await registerServiceWorker({ ...s, base: '/print-costing/', enabled: true, promptUpdate: async () => false });
    expect(s.sw.register).toHaveBeenCalledWith('/print-costing/sw.js', { scope: '/print-costing/' });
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
    s.doc.emit('visibilitychange');
    await flush();
    expect(s.entries).toContain('debug update No update available');
    const f = setup();
    f.sw.register = vi.fn(async () => { throw new Error('blocked'); });
    expect(await registerServiceWorker({ ...f, base: '/p/', enabled: true, promptUpdate: async () => false })).toBeNull();
    expect(f.entries.some((e) => e.startsWith('warn offline'))).toBe(true);
    const n = setup();
    expect(await registerServiceWorker({ ...n, nav: {}, base: '/p/', enabled: true, promptUpdate: async () => false })).toBeNull();
    expect(n.entries[0]).toMatch(/^warn offline/);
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
