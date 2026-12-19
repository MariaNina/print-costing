// FE-004 Result actions end to end: Save quote → stored with its snapshot, Copy prices, CSV and
// PDF downloads (PDF code loaded only on demand), phone More menu, default-prices fallback.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const DB = 'print-costing';

function watch(page, baseURL) {
  const origin = new URL(baseURL).origin;
  const errors = [];
  const foreign = [];
  const requests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    const url = r.url();
    requests.push(url);
    if (!/^(data|blob):/.test(url) && new URL(url).origin !== origin) foreign.push(url);
  });
  return {
    requests,
    check() {
      expect(errors, errors.join('\n')).toEqual([]);
      expect(foreign, foreign.join('\n')).toEqual([]);
    },
  };
}

/** sample-01 typed by hand → Details (PLA Basic ×2, quantity 4) → Result. */
async function toResult(page, { name = '', viewport = { width: 1440, height: 900 } } = {}) {
  await page.setViewportSize(viewport);
  await page.goto('./');
  await page.getByTestId('link-type-values').first().click();
  await page.getByTestId('slot-grams-0').fill('200.04');
  await page.getByTestId('btn-add-slot').click();
  await page.getByTestId('slot-grams-1').fill('2.90');
  await page.getByTestId('total-grams').fill('202.94');
  await page.getByTestId('plate-time-0').fill('4h15m');
  await page.getByTestId('btn-add-plate').click();
  await page.getByTestId('plate-time-1').fill('4h10m');
  await page.getByTestId('total-time').fill('8h25m');
  await page.getByTestId('btn-next').click();
  for (let i = 0; i < 2; i++) await page.getByTestId(`material-select-${i}`).selectOption({ label: 'PLA Basic — ₱699/kg' });
  await page.getByTestId('input-quantity').fill('4');
  if (name) await page.getByTestId('input-item-name').fill(name);
  await page.getByTestId('btn-next').click();
  await expect(page).toHaveURL(/#\/result$/);
  await expect(page.getByTestId('price-card-retail').getByTestId('price-headline')).toHaveText('₱265.00');
}

const savedQuotes = (page) => page.evaluate((name) => new Promise((resolve, reject) => {
  const req = indexedDB.open(name);
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    const tx = req.result.transaction('quotes', 'readonly');
    const all = tx.objectStore('quotes').getAll();
    all.onsuccess = () => { resolve(all.result); req.result.close(); };
    all.onerror = () => reject(all.error);
  };
}), DB);

const toastTitle = (page) => page.locator('.swal2-toast .swal2-title');

test.describe('result actions (FE-004)', () => {
  test('Save quote stores the priced numbers and the settings snapshot', async ({ page, baseURL }) => {
    const w = watch(page, baseURL);
    await toResult(page, { name: 'Keychain set' });
    await page.getByTestId('btn-save').click();
    await expect(toastTitle(page)).toHaveText('Quote saved to History');
    await expect(page.getByTestId('btn-save')).toHaveText('Saved');
    await expect(page.getByTestId('btn-save')).toBeDisabled();

    const quotes = await savedQuotes(page);
    expect(quotes).toHaveLength(1);
    const q = quotes[0];
    expect(q.itemName).toBe('Keychain set');
    expect(q.summary).toEqual({ quantity: 4, wholesale: 155, retail: 265, directOrder: 280, ecommerce: 345 });
    expect(q.results.cost.batch.hardCost.display).toBe('306.82');
    expect(q.results.cost.perPiece.hardCost.display).toBe('76.71');
    expect(q.settingsSnapshot.printerProfile.tariffPerKwh).toBe(13);
    expect(q.settingsSnapshot.resolved).toMatchObject({ tariffPerKwh: 13, depreciationPerHour: 17, wattsUsed: 200 });
    expect(q.inputs.slotMaterials.map((s) => s.materialName)).toEqual(['PLA Basic', 'PLA Basic']);

    // Changing the quote makes it saveable again; a reload keeps the saved quote.
    await page.getByTestId('btn-back').click();
    await page.getByTestId('input-quantity').fill('5');
    await page.getByTestId('btn-next').click();
    await expect(page.getByTestId('btn-save')).toHaveText('Save quote');
    await expect(page.getByTestId('btn-save')).toBeEnabled();
    await page.reload();
    expect(await savedQuotes(page)).toHaveLength(1);
    w.check();
  });

  test('Copy prices puts the four headline prices on the clipboard', async ({ page, context, baseURL }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const w = watch(page, baseURL);
    await toResult(page);
    await page.getByTestId('btn-copy').click();
    await expect(toastTitle(page)).toHaveText('Prices copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe([
      'Untitled quote',
      'Wholesale: ₱155.00 per piece',
      'Retail: ₱265.00 per piece',
      'Direct order (1 pc, incl. packaging): ₱280.00',
      'E-commerce listing (1 pc, incl. packaging and fees): ₱345.00',
    ].join('\n'));
    w.check();
  });

  test('Copy prices falls back to execCommand when the Clipboard API is missing', async ({ page, baseURL }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => undefined });
      window.__copied = [];
      document.addEventListener('copy', () => window.__copied.push(String(document.getSelection())));
    });
    const w = watch(page, baseURL);
    await toResult(page);
    await page.getByTestId('btn-copy').click();
    await expect(toastTitle(page)).toHaveText('Prices copied');
    expect(await page.evaluate(() => window.__copied)).toEqual([expect.stringContaining('Retail: ₱265.00 per piece')]);
    w.check();
  });

  test('Export CSV downloads a BOM-prefixed file with plain-number money columns', async ({ page, baseURL }) => {
    const w = watch(page, baseURL);
    await toResult(page, { name: '=HYPERLINK("http://example.invalid","x")' });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-export-csv').click()]);
    expect(dl.suggestedFilename()).toMatch(/^sukat3d-hyperlink-http-example-invalid-x-\d{4}-\d{2}-\d{2}\.csv$/);
    const buf = await readFile(await dl.path());
    expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const rows = buf.toString('utf8').replace(/^\uFEFF/, '').split('\r\n');
    expect(rows).toContain('"Item","\'=HYPERLINK(""http://example.invalid"",""x"")"');
    expect(rows).toContain('"Total hard cost","",306.82,76.71');
    expect(rows.find((r) => r.startsWith('"Wholesale"'))).toMatch(/^"Wholesale","per piece",155\.00,145\.74,161\.08,/);
    expect(rows.find((r) => r.startsWith('"E-commerce"'))).toMatch(/^"E-commerce","order of 1",345\.00,/);
    await expect(toastTitle(page)).toHaveText('CSV exported');
    await expect(page.locator('.swal2-toast .swal2-html-container')).toHaveText(dl.suggestedFilename());
    w.check();
  });

  test('Export PDF loads jsPDF only on demand and downloads a PDF', async ({ page, baseURL }) => {
    const w = watch(page, baseURL);
    await toResult(page, { name: 'Dragon phone stand' });
    const pdfChunk = (u) => /\/assets\/pdf-[\w-]+\.js$/.test(u);
    expect(w.requests.filter(pdfChunk)).toEqual([]);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-export-pdf').click()]);
    expect(w.requests.filter(pdfChunk)).toHaveLength(1);
    expect(dl.suggestedFilename()).toMatch(/^sukat3d-dragon-phone-stand-\d{4}-\d{2}-\d{2}\.pdf$/);
    const buf = await readFile(await dl.path());
    expect(buf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(20_000);
    expect(buf.toString('latin1')).toContain('/FontFile2');
    await expect(toastTitle(page)).toHaveText('PDF exported');
    w.check();
  });

  test('phones: Copy / PDF / CSV live in the More menu, Save fills the bar', async ({ page, baseURL }) => {
    const w = watch(page, baseURL);
    await toResult(page, { viewport: { width: 390, height: 844 } });
    await expect(page.getByTestId('btn-copy')).toBeHidden();
    await expect(page.getByTestId('btn-export-pdf')).toBeHidden();
    const save = await page.getByTestId('btn-save').boundingBox();
    expect(save.height).toBeGreaterThanOrEqual(44);
    expect(save.width).toBeGreaterThan(200);
    await page.getByTestId('btn-more').click();
    await expect(page.getByTestId('menu-export-csv')).toBeVisible();
    // The drop-up scales in from 95 %, so measure once the transition is done.
    await expect.poll(async () => (await page.getByTestId('menu-export-csv').boundingBox()).height).toBeGreaterThanOrEqual(44);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('menu-export-csv').click()]);
    expect(dl.suggestedFilename()).toMatch(/^sukat3d-quote-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    w.check();
  });

  test('blocked storage: Result warns about default prices and Save explains why it cannot', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', { configurable: true, get: () => ({ open() { throw new DOMException('The operation is insecure.', 'SecurityError'); } }) });
    });
    await toResult(page);
    await expect(page.getByTestId('alert-defaults')).toContainText('default materials and prices');
    await page.getByTestId('btn-save').click();
    await expect(page.locator('.swal2-popup:not(.swal2-toast) .swal2-title')).toHaveText("Couldn't save this quote");
  });
});
