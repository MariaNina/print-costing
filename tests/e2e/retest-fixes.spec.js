// RETEST-001 / DQ-001 defect fixes on the built app: DEF-101 (headline fit), DEF-102 (exact
// ranges on the saved quote), DEF-104 (restore wording) and DEF-L007 (20 quote cycles, no growth).
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { backupJson } from '../helpers/quotes.js';

const SAMPLE01 = readFileSync(fileURLToPath(new URL('../fixtures/ocr/sample-01.png', import.meta.url)));

function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return () => expect(errors, errors.join('\n')).toEqual([]);
}

const sideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Headlines wider than their card's content box: [text, px past the content box]. */
const overflowingHeadlines = (page) => page.getByTestId('price-headline').evaluateAll((els) => els.map((el) => {
  const card = el.closest('[data-testid^="price-card-"]');
  const cs = getComputedStyle(card);
  const inner = card.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
  const range = document.createRange();
  range.selectNodeContents(el);
  const textWidth = range.getBoundingClientRect().width;
  return [el.textContent, Math.max(textWidth - inner, el.scrollWidth - el.clientWidth)];
}).filter(([, over]) => over > 0.5));

/** Typed quote → Result. */
async function typedToResult(page, { grams = '200.04', time = '4h15m', material = 'PLA Basic', quantity = '4', orderSize } = {}) {
  await page.goto('./#/new');
  await page.getByTestId('link-type-values').first().click();
  await page.getByTestId('slot-grams-0').fill(grams);
  await page.getByTestId('total-grams').fill(grams);
  await page.getByTestId('plate-time-0').fill(time);
  await page.getByTestId('total-time').fill(time);
  await page.getByTestId('btn-next').click();
  const select = page.getByTestId('material-select-0');
  await expect(select.locator('option', { hasText: `${material} —` })).toHaveCount(1);
  const label = await select.locator('option').evaluateAll((os, m) => os.find((o) => o.textContent.startsWith(`${m} —`))?.textContent, material);
  await select.selectOption({ label });
  await page.getByTestId('input-quantity').fill(quantity);
  if (orderSize) await page.getByTestId('input-order-size').fill(String(orderSize));
  await page.getByTestId('btn-next').click();
  await expect(page.getByTestId('price-cards')).toBeVisible();
}

const WIDTHS = [320, 360, 390, 640, 768, 1024, 1100, 1180, 1280, 1366, 1440, 1920, 2560];

test.describe('DEF-101 price headlines fit their cards', () => {
  test('QA steps: ₱13,600.00 main price fits at 1024 px', async ({ page }) => {
    const check = watch(page);
    await page.setViewportSize({ width: 1024, height: 800 });
    await typedToResult(page, { grams: '3000', time: '99h59m', material: 'PLA Silk+', quantity: '1' });
    const main = page.getByTestId('price-card-retail').getByTestId('price-headline');
    await expect(main).toHaveText(/^₱\d\d,\d{3}\.00$/);
    expect(await overflowingHeadlines(page)).toEqual([]);
    check();
  });

  test('5-digit, order-total and ₱999,999.99 headlines fit at every width 320–2560', async ({ page }) => {
    test.setTimeout(90_000);
    const check = watch(page);
    await page.setViewportSize({ width: 1024, height: 800 });
    await typedToResult(page, { grams: '3000', time: '99h59m', material: 'PLA Silk+', quantity: '1', orderSize: 75 });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(50);
      expect(await overflowingHeadlines(page), `real prices at ${width}px`).toEqual([]);
      expect(await sideScroll(page), `side scroll at ${width}px`).toBeLessThanOrEqual(0);
    }
    // The longest amount asked for: ₱999,999.99 on every card (fitted the way fitHeadline does).
    await page.getByTestId('price-headline').evaluateAll((els) => els.forEach((el) => {
      el.textContent = '₱999,999.99';
      el.style.setProperty('--fit-len', String(el.textContent.length));
    }));
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(50);
      expect(await overflowingHeadlines(page), `₱999,999.99 at ${width}px`).toEqual([]);
      // still readable: never below 20 px
      const sizes = await page.getByTestId('price-headline').evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)));
      expect(Math.min(...sizes), `font size at ${width}px`).toBeGreaterThanOrEqual(20);
    }
    check();
  });

  test('short prices keep the design size (text-4xl, main price text-5xl at 1440 px)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await typedToResult(page);
    const size = (key) => page.getByTestId(`price-card-${key}`).getByTestId('price-headline').evaluate((el) => getComputedStyle(el).fontSize);
    expect(await size('retail')).toBe('48px');
    expect(await size('wholesale')).toBe('36px');
  });
});

test.describe('DEF-102 / DEF-103 saved quote view', () => {
  test('ranges are the exact amounts shown on Result; formats follow §7', async ({ page }) => {
    const check = watch(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await typedToResult(page);
    const keys = ['wholesale', 'retail', 'direct', 'ecommerce'];
    const onResult = {};
    for (const k of keys) onResult[k] = await page.getByTestId(`price-card-${k}`).getByTestId('price-range').textContent();
    expect(onResult.wholesale).toMatch(/^Range ₱\d+\.\d\d – ₱\d+\.\d\d$/);
    await page.getByTestId('btn-save').click();
    await expect(page.getByText('Quote saved to History').first()).toBeVisible();
    await page.goto('./#/history');
    await page.locator('a[href^="#/history/"]').first().click();
    await expect(page.getByTestId('quote-view')).toBeVisible();
    for (const k of keys) await expect(page.getByTestId('quote-view').getByTestId(`price-card-${k}`).getByTestId('price-range')).toHaveText(onResult[k]);
    const view = page.getByTestId('quote-view');
    await expect(view).toContainText('2.0× markup (1.9× – 2.1×)');
    await expect(view).toContainText('4.0% (3.0% – 5.0%)');
    await expect(view).toContainText(/margin \d+\.\d%/);
    await expect(view).toContainText('(200.04 g)');
    expect(await overflowingHeadlines(page)).toEqual([]);
    check();
  });
});

test.describe('DEF-104 restore wording', () => {
  test('"1 quote is added"; a uid repeated in the file is not "already here"', async ({ page }) => {
    const check = watch(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./#/settings');
    await expect(page.getByTestId('card-filaments')).toBeVisible();
    const doc = JSON.parse(backupJson(1));
    doc.data.quotes.push(doc.data.quotes[0]);
    await page.getByTestId('import-file').setInputFiles({ name: 'print-costing-backup-2026-12-23-0100.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
    const dialog = page.locator('.swal2-popup');
    await expect(dialog.getByRole('heading', { name: 'Restore this backup?' })).toBeVisible();
    await expect(dialog).toContainText('1 quote is added to History');
    await expect(dialog).toContainText('1 quote is listed twice in the file and added once');
    await expect(dialog).not.toContainText('1 quotes');
    await expect(dialog).not.toContainText('already here');
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.getByText('Settings replaced; 1 quote added to History.')).toBeVisible();
    check();
  });
});

test.describe('DEF-L007 no growth over quote cycles', () => {
  test('20 OCR quote cycles: detached DOM nodes and listeners stay flat', async ({ page }) => {
    test.setTimeout(420_000);
    const check = watch(page);
    await page.setViewportSize({ width: 1366, height: 768 });
    // A full History page (15 rows) from the start, so new rows don't count as growth.
    await page.goto('./#/settings');
    await expect(page.getByTestId('card-filaments')).toBeVisible();
    await page.getByTestId('import-file').setInputFiles({ name: 'print-costing-backup-2026-12-23-0100.json', mimeType: 'application/json', buffer: Buffer.from(backupJson(20)) });
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Backup restored' })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.swal2-container')).toHaveCount(0, { timeout: 10_000 });

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    // Note: no DOM.enable here — the DevTools DOM agent itself keeps every node it has sent alive.
    const sample = async () => {
      await expect(page.locator('.swal2-container')).toHaveCount(0, { timeout: 15_000 });
      await cdp.send('HeapProfiler.collectGarbage');
      await page.waitForTimeout(150);
      await cdp.send('HeapProfiler.collectGarbage');
      const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
      // Nodes still alive but not in the document = retained detached DOM.
      const live = await page.evaluate(() => { const w = document.createTreeWalker(document); let n = 1; while (w.nextNode()) n += 1; return n; });
      return { detached: m.Nodes - live, nodes: m.Nodes, listeners: m.JSEventListeners };
    };

    const samples = [];
    for (let c = 1; c <= 20; c++) {
      await page.evaluate(() => { window.location.hash = '#/new'; });
      // The same path as QA's script: Playwright's setInputFiles on the file input.
      await page.getByTestId('file-input').setInputFiles({ name: 'sample-01.png', mimeType: 'image/png', buffer: SAMPLE01 });
      await expect(page).toHaveURL(/#\/review$/, { timeout: 60_000 });
      await expect(page.getByTestId('slot-grams-0')).not.toHaveValue('');
      const slots = await page.locator('[data-testid^="slot-grams-"]').count();
      await page.getByTestId('btn-next').click();
      // Details loads the materials from storage before it draws the selects ("Loading
      // materials…"); counting them earlier finds 0 rows on a slow runner and picks nothing.
      const selects = page.locator('[data-testid^="material-select-"]');
      await expect(selects).toHaveCount(slots);
      for (let i = 0; i < slots; i++) await page.getByTestId(`material-select-${i}`).selectOption({ label: 'PLA Basic — ₱699/kg' });
      await page.getByTestId('input-quantity').fill(String(c));
      await page.getByTestId('input-item-name').fill(`Cycle ${c} keychain`);
      await expect(page.getByTestId('btn-next')).toBeEnabled();
      await page.getByTestId('btn-next').click();
      await expect(page.getByTestId('price-cards')).toBeVisible();
      await page.getByTestId('btn-save').click();
      await expect(page.getByText('Quote saved to History').first()).toBeVisible();
      await page.evaluate(() => { window.location.hash = '#/history'; });
      await page.getByTestId('history-table').getByTestId('btn-open').first().click();
      await expect(page.getByTestId('quote-view')).toBeVisible();
      await page.getByTestId('btn-back').click();
      await expect(page.getByTestId('view-history')).toBeVisible();
      samples.push(await sample());
    }
    const info = samples.map((s, i) => `${i + 1}: detached ${s.detached} · nodes ${s.nodes} · listeners ${s.listeners}`).join('\n');
    // Cycle 1 warms caches (OCR worker, lazy chunks); from cycle 2 on nothing may pile up.
    // Before the fix every cycle kept one more detached drop view: +5 listeners and +56 nodes
    // per cycle (QA), i.e. ≈ +90 listeners and a growing detached count over these cycles.
    expect(samples.at(-1).listeners - samples[1].listeners, info).toBeLessThanOrEqual(2);
    // Node counts follow the Activity log until its 200-entry cap (≈ cycle 14); from then on
    // (cycles 15–20, as in QA's 20 → 40 run) neither live nor detached nodes may grow.
    expect(samples.at(-1).nodes - samples[14].nodes, info).toBeLessThanOrEqual(10);
    expect(samples.at(-1).detached - samples[14].detached, info).toBeLessThanOrEqual(10);
    check();
  });
});
