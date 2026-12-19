// @vitest-environment jsdom
// PR #6 review fixes, checked on the real Settings / History views (jsdom + fake-indexeddb):
// a pending auto-save survives leaving Settings (D-007(4)), leaving drops the screen-size
// listeners, the commission/tax cross-field error clears, Reset reports a failure, an import
// reads its file once, the search timer stops on leave, and Duplicate never saves results that
// disagree with the snapshot (AC-004).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../src/ui/components/toasts.js', () => ({
  toast: vi.fn(),
  Popup: { fire: vi.fn(async () => ({ isConfirmed: true })) },
}));

const { toast, Popup } = await import('../../../src/ui/components/toasts.js');
const { createSettingsView } = await import('../../../src/ui/screens/settings.js');
const { createHistoryView, createQuoteView } = await import('../../../src/ui/screens/history.js');
const { leaveView } = await import('../../../src/ui/components/dom.js');
const { makeEnv } = await import('../storage/helpers.js');
const { pricedDraft } = await import('../../helpers/quotes.js');

/** matchMedia stub that counts live `change` listeners. */
function stubMatchMedia() {
  const live = { size: 0 };
  window.matchMedia = (query) => {
    const mine = new Set();
    return {
      matches: false,
      media: query,
      addEventListener: (_t, fn) => { if (!mine.has(fn)) { mine.add(fn); live.size += 1; } },
      removeEventListener: (_t, fn) => { if (mine.delete(fn)) live.size -= 1; },
    };
  };
  return live;
}

const until = async (fn, ms = 3000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

async function openSettings() {
  const storage = await makeEnv().open();
  const root = createSettingsView({ getStorage: async () => storage });
  document.body.append(root);
  await until(() => root.querySelector('[data-f="tariffPerKwh"]'));
  return { storage, root };
}

function type(input, value) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

let listeners;
beforeEach(() => {
  listeners = stubMatchMedia();
  vi.clearAllMocks();
  document.body.replaceChildren();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Settings auto-save when leaving the screen (review blocking item)', () => {
  it('a valid edit is still saved when the view is detached inside the 350 ms debounce', async () => {
    const { storage, root } = await openSettings();
    const spy = vi.spyOn(storage, 'updatePrinterProfile');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    type(root.querySelector('[data-f="tariffPerKwh"]'), '14.50');
    root.remove(); // user tapped another tab right away
    vi.advanceTimersByTime(400);
    vi.useRealTimers();
    expect(spy).toHaveBeenCalledWith({ tariffPerKwh: 14.5 });
    await until(() => spy.mock.results.length);
    await spy.mock.results[0].value;
    expect((await storage.getSettings()).printerProfile.tariffPerKwh).toBe(14.5);
  });

  it('leaving (route change) saves pending edits at once, without waiting for the debounce', async () => {
    const { storage, root } = await openSettings();
    const spy = vi.spyOn(storage, 'updatePrinterProfile');
    type(root.querySelector('[data-f="tariffPerKwh"]'), '15');
    leaveView(root);
    expect(spy).toHaveBeenCalledWith({ tariffPerKwh: 15 });
    await spy.mock.results[0].value;
    expect((await storage.getSettings()).printerProfile.tariffPerKwh).toBe(15);
  });

  it('an invalid edit is never saved, also on leave', async () => {
    const { storage, root } = await openSettings();
    const spy = vi.spyOn(storage, 'updatePrinterProfile');
    type(root.querySelector('[data-f="tariffPerKwh"]'), '-3');
    leaveView(root);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('Settings screen-size listeners', () => {
  it('are removed when the view is left, so visits do not pile them up', async () => {
    for (let i = 0; i < 3; i += 1) {
      const { root } = await openSettings();
      expect(listeners.size).toBe(2);
      leaveView(root);
      root.remove();
      expect(listeners.size).toBe(0);
    }
  });
});

describe('Commission + tax cross-field check', () => {
  it('lowering the tax max clears the commission error and saves the typed commission', async () => {
    const { storage, root } = await openSettings();
    const cMax = root.querySelector('[data-f="commissionPct.max"]');
    type(root.querySelector('[data-f="commissionPct.def"]'), '90');
    type(cMax, '96'); // 96 + saved tax max 5 ≥ 100
    expect(root.querySelector('#e-commissionPct').textContent).toMatch(/less than 100%/);
    type(root.querySelector('[data-f="taxOpsPct.max"]'), '3');
    type(root.querySelector('[data-f="taxOpsPct.def"]'), '3');
    await until(() => !root.querySelector('#e-commissionPct').textContent);
    let p = (await storage.getSettings()).pricingSettings;
    for (let i = 0; i < 100 && p.commissionPct.max !== 96; i += 1) {
      await new Promise((r) => setTimeout(r, 20)); // the re-checked commission saves after 350 ms
      p = (await storage.getSettings()).pricingSettings;
    }
    expect(p.taxOpsPct).toEqual({ min: 3, max: 3, def: 3 });
    expect(p.commissionPct).toEqual({ min: 12, max: 96, def: 90 });
    leaveView(root);
  });
});

describe('Reset to defaults', () => {
  it('a storage failure shows an error toast and keeps the screen', async () => {
    const { storage, root } = await openSettings();
    vi.spyOn(storage, 'resetToDefaults').mockRejectedValue(new Error('Disk is full'));
    root.querySelector('[data-testid="btn-reset"]').click();
    await until(() => toast.mock.calls.length);
    expect(toast).toHaveBeenCalledWith('Reset failed', expect.objectContaining({ icon: 'error' }));
    expect(Popup.fire).toHaveBeenCalled();
    leaveView(root);
  });
});

describe('Import', () => {
  it('a rejected file is read once and its filament names are listed', async () => {
    const { root } = await openSettings();
    const doc = { format: 'print-costing-backup', scope: 'settings', schemaVersion: 1, data: { materials: [{ name: 'Weird PLA', spoolPricePerKg: -1 }] } };
    const text = vi.fn(async () => JSON.stringify(doc));
    const file = { name: 'bad.json', size: 200, text };
    const input = root.querySelector('[data-testid="import-file"]');
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    await until(() => root.querySelector('[data-testid="alert-import-error"]'));
    expect(text).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[data-testid="alert-import-error"]').textContent).toContain('bad.json');
    leaveView(root);
  });
});

describe('History', () => {
  it('leaving stops a pending search from reading storage', async () => {
    const storage = await makeEnv().open();
    await storage.saveQuote(pricedDraft());
    const root = createHistoryView({ getStorage: async () => storage });
    document.body.append(root);
    await until(() => root.querySelector('[data-testid="history-search"]'));
    const spy = vi.spyOn(storage, 'searchQuotes');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    type(root.querySelector('[data-testid="history-search"]'), 'key');
    leaveView(root);
    root.remove();
    vi.advanceTimersByTime(500);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 100)); // room for a stray paint() to reach storage
    expect(spy).not.toHaveBeenCalled();
  });

  it('Duplicate re-prices instead of saving when settings changed after the preview (AC-004)', async () => {
    const storage = await makeEnv().open();
    const { id } = await storage.saveQuote(pricedDraft());
    const navigate = vi.fn();
    const root = createQuoteView(String(id), { duplicate: true, getStorage: async () => storage, navigate });
    document.body.append(root);
    await until(() => root.querySelector('[data-testid="btn-save-copy"]'));
    const before = root.querySelector('[data-testid="cost-table"]').textContent;
    // Settings change in another tab while the preview is open.
    const s = await storage.getSettings();
    await storage.updatePrinterProfile({ tariffPerKwh: s.printerProfile.tariffPerKwh + 5 });
    const save = vi.spyOn(storage, 'saveQuote');
    root.querySelector('[data-testid="btn-save-copy"]').click();
    await until(() => toast.mock.calls.length);
    expect(toast).toHaveBeenCalledWith('Settings changed', expect.anything());
    expect(save).not.toHaveBeenCalled();
    expect(root.querySelector('[data-testid="cost-table"]').textContent).not.toBe(before);
    // Second click saves; results and snapshot agree.
    root.querySelector('[data-testid="btn-save-copy"]').click();
    await until(() => navigate.mock.calls.length);
    const copy = await storage.getQuote(Number(navigate.mock.calls[0][0].split('/').pop()));
    expect(copy.settingsSnapshot.printerProfile.tariffPerKwh).toBe(s.printerProfile.tariffPerKwh + 5);
    expect(copy.settingsSnapshot.resolved.tariffPerKwh).toBe(s.printerProfile.tariffPerKwh + 5);
  });
});
