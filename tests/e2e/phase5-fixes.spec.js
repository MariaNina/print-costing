// Phase 5 defect fixes on the built app: QA-REG-001 DEF-005/006/007/009/010 and QA-LOAD-MNK
// DEF-L001, L007, M002, M003, M004.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { backupJson } from '../helpers/quotes.js';

const Q60 = fileURLToPath(new URL('../fixtures/ocr/sample-01-q60.jpg', import.meta.url));
const MINUS = '\u2212';

function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return () => expect(errors, errors.join('\n')).toEqual([]);
}

/** Typed sample: one slot 200.04 g, 4h15m, PLA Basic, quantity 4 → Result. */
async function typedToResult(page, { orderSize } = {}) {
  await page.goto('./#/new');
  await page.getByTestId('link-type-values').first().click();
  await page.getByTestId('slot-grams-0').fill('200.04');
  await page.getByTestId('total-grams').fill('200.04');
  await page.getByTestId('plate-time-0').fill('4h15m');
  await page.getByTestId('total-time').fill('4h15m');
  await page.getByTestId('btn-next').click();
  await page.getByTestId('material-select-0').selectOption({ label: 'PLA Basic — ₱699/kg' });
  await page.getByTestId('input-quantity').fill('4');
  if (orderSize) await page.getByTestId('input-order-size').fill(String(orderSize));
  await page.getByTestId('btn-next').click();
  await expect(page.getByTestId('price-cards')).toBeVisible();
}

const sideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Headlines that are wider than their card's content box. */
const overflowingHeadlines = (page) => page.getByTestId('price-headline').evaluateAll((els) => els.filter((el) => {
  const card = el.parentElement;
  const cs = getComputedStyle(card);
  const inner = card.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
  return el.scrollWidth > inner + 0.5;
}).map((el) => el.textContent));

test.describe('quote flow fixes', () => {
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1440, height: 900 }));

  test('DEF-005: completed steps in the step bar are buttons that go back', async ({ page }) => {
    const check = watch(page);
    await typedToResult(page);
    const steps = page.getByTestId('step-bar').locator('.steps');
    await expect(steps.locator('button[data-go]')).toHaveCount(3);
    await expect(steps.locator('li[aria-current="step"] button')).toHaveCount(0);
    await steps.getByRole('button', { name: 'Review' }).click();
    await expect(page).toHaveURL(/#\/review$/);
    await expect(page.getByTestId('slot-grams-0')).toHaveValue('200.04');
    await expect(steps.locator('button[data-go]')).toHaveCount(1);
    await steps.getByRole('button', { name: 'New quote' }).click();
    await expect(page).toHaveURL(/#\/new$/);
    check();
  });

  test('DEF-006: a negative margin uses U+2212 and the error colour', async ({ page }) => {
    const check = watch(page);
    await page.goto('./#/settings');
    for (const part of ['min', 'def', 'max']) await page.locator(`#f-markupWholesale-${part}`).fill('0.5');
    await expect(page.getByTestId('save-status')).toContainText('Saved', { timeout: 5000 });
    await page.waitForTimeout(500);
    await typedToResult(page);
    const card = page.getByTestId('price-card-wholesale');
    const margin = card.getByTestId('price-margin');
    await expect(margin).toHaveText(new RegExp(`^${MINUS}\\d+\\.\\d\\d%$`));
    await expect(margin).toHaveClass(/text-error/);
    await expect(card.getByTestId('price-profit')).toContainText(`${MINUS}₱`);
    await expect(card.getByTestId('price-profit')).toContainText('Loss');
    await expect(page.getByTestId('price-card-retail').getByTestId('price-margin')).not.toHaveClass(/text-error/);
    check();
  });

  test('DEF-M002 + DEF-M004: order of 100,000 fits at 1024 px on Result and the saved quote', async ({ page }) => {
    const check = watch(page);
    await page.setViewportSize({ width: 1024, height: 700 });
    await typedToResult(page, { orderSize: 100000 });
    await expect(page.getByTestId('result-meta')).toContainText('Order of 100,000');
    await expect(page.getByTestId('price-card-direct')).toContainText('order of 100,000');
    expect(await overflowingHeadlines(page)).toEqual([]);
    expect(await sideScroll(page)).toBeLessThanOrEqual(0);
    await page.getByTestId('btn-save').click();
    await expect(page.getByText('Quote saved to History').first()).toBeVisible();
    await page.goto('./#/history');
    await page.locator('a[href^="#/history/"]').first().click();
    await expect(page.getByTestId('quote-view')).toBeVisible();
    await expect(page.getByTestId('price-headline').first()).toBeVisible();
    await expect(page.getByTestId('job-table')).toContainText('4 · 100,000');
    await expect(page.getByTestId('quote-view')).toContainText('Order size 100,000');
    expect(await overflowingHeadlines(page)).toEqual([]);
    expect(await sideScroll(page)).toBeLessThanOrEqual(0);
    check();
  });

  test('DEF-010: low-quality JPEG flags the breakdown tiles amber "Check this value"', async ({ page }) => {
    test.setTimeout(90_000);
    const check = watch(page);
    await page.goto('./#/new');
    await page.getByTestId('file-input').setInputFiles(Q60);
    await expect(page).toHaveURL(/#\/review$/, { timeout: 60_000 });
    await expect(page.getByTestId('total-grams')).toHaveValue('');
    for (const k of ['model', 'support', 'purged', 'tower']) {
      const tile = page.getByTestId(`breakdown-${k}`);
      await expect(tile).toContainText('Check this value');
      await expect(tile).toHaveClass(/bg-warning/);
    }
    check();
  });

  test('DEF-L007: listeners do not pile up across quote cycles (toasts)', async ({ page }) => {
    test.setTimeout(120_000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const listeners = async () => {
      await page.evaluate(() => { window.location.hash = '#/settings'; });
      await expect(page.getByTestId('card-filaments')).toBeVisible();
      await page.waitForTimeout(300);
      await cdp.send('HeapProfiler.collectGarbage');
      return (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSEventListeners').value;
    };
    const counts = [];
    for (let i = 0; i < 4; i++) {
      await typedToResult(page);
      await page.getByTestId('btn-save').click();
      await expect(page.getByText('Quote saved to History').first()).toBeVisible();
      await expect(page.getByText('Quote saved to History')).toHaveCount(0, { timeout: 6000 });
      counts.push(await listeners());
    }
    expect(counts.at(-1), counts.join(', ')).toBeLessThanOrEqual(counts[1]);
  });
});

test.describe('Settings / History fixes', () => {
  test('DEF-M003: Edit filament tapped while leaving Settings raises no error (phone)', async ({ page }) => {
    const check = watch(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('./#/settings');
    await expect(page.getByRole('button', { name: 'Edit PETG Basic' })).toBeVisible();
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'Edit PETG Basic');
      window.location.hash = '#/new';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      b.click();
    });
    await expect(page.getByTestId('view-new')).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByTestId('filament-sheet')).toHaveCount(0);
    check();
  });

  test('DEF-009 + DEF-L001: Export everything is print-costing-backup-…json and a 3,000-quote backup (> 20 MB) restores', async ({ page }) => {
    test.setTimeout(180_000);
    const check = watch(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./#/settings');
    await expect(page.getByTestId('card-filaments')).toBeVisible();
    const big = Buffer.from(backupJson(3000));
    expect(big.length).toBeGreaterThan(20 * 1024 * 1024);
    await page.getByTestId('import-file').setInputFiles({ name: 'print-costing-backup-2026-12-18-1405.json', mimeType: 'application/json', buffer: big });
    await expect(page.getByRole('heading', { name: 'Restore this backup?' })).toBeVisible({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Backup restored' })).toBeVisible({ timeout: 90_000 });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-export-all').first().click()]);
    expect(dl.suggestedFilename()).toMatch(/^print-costing-backup-\d{4}-\d\d-\d\d-\d{4}\.json$/);
    await page.goto('./#/history');
    await expect(page.getByTestId('view-history')).toContainText('3,000 saved quotes');
    await page.getByRole('searchbox').fill('dragon');
    await expect(page.getByTestId('view-history')).toContainText('of 750 matching', { timeout: 10_000 });
    check();
  });

  for (const vp of [{ name: '768 mouse', width: 768, height: 1024, touch: false }, { name: '1280 touch', width: 1280, height: 800, touch: true }]) {
    test(`DEF-007: Settings, History and quote view controls are at least 44 px (${vp.name})`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.touch, isMobile: vp.touch, baseURL: test.info().project.use.baseURL });
      const page = await context.newPage();
      await page.goto('./#/settings');
      await expect(page.getByTestId('card-filaments')).toBeVisible();
      if (vp.touch) expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      const small = () => page.evaluate(() => {
        const sel = 'button, a.btn, input:not([type=hidden]):not(.toggle):not([type=file]), select, summary, label:has(> .toggle)';
        return [...document.querySelectorAll(`#main ${sel}, .app-header ${sel}`)].filter((el) => {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return false;
          if (el.closest('.input')) return false; // the input's own label box is measured instead
          return r.height < 43.5;
        }).map((el) => `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 30)} ${Math.round(el.getBoundingClientRect().height)}`);
      });
      const inputs = () => page.evaluate(() => [...document.querySelectorAll('#main label.input')].filter((el) => el.getBoundingClientRect().height && el.getBoundingClientRect().height < 43.5).length);
      expect(await small()).toEqual([]);
      expect(await inputs()).toBe(0);
      await page.goto('./#/history');
      await expect(page.getByTestId('view-history')).toBeVisible();
      expect(await small()).toEqual([]);
      expect(await inputs()).toBe(0);
      await context.close();
    });
  }
});
