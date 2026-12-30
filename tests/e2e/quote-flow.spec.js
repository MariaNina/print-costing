// Quote flow end to end (FE-002 / FE-003): typed values, OCR of sample-01, validation, responsive.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const SAMPLE_01 = fileURLToPath(new URL('../fixtures/ocr/sample-01.png', import.meta.url));
const SAMPLE_04 = fileURLToPath(new URL('../fixtures/ocr/sample-04.png', import.meta.url));
const SAMPLE_04_ORIGINAL = fileURLToPath(new URL('../fixtures/ocr/sample-04-original.png', import.meta.url));
const SAMPLE_05 = fileURLToPath(new URL('../fixtures/ocr/sample-05.png', import.meta.url));
const SAMPLE_06 = fileURLToPath(new URL('../fixtures/ocr/sample-06.png', import.meta.url));

/** Collects console errors and requests to other origins for the whole test. */
function watch(page, baseURL) {
  const origin = new URL(baseURL).origin;
  const errors = [];
  const foreign = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    const url = r.url();
    if (!/^(data|blob):/.test(url) && new URL(url).origin !== origin) foreign.push(url);
  });
  return () => {
    expect(errors, errors.join('\n')).toEqual([]);
    expect(foreign, foreign.join('\n')).toEqual([]);
  };
}

/** Types sample-01 on the Review step (slots 200.04 g + 2.90 g, plates 4h15m + 4h10m). */
async function typeSample01(page) {
  await page.getByTestId('link-type-values').first().click();
  await expect(page).toHaveURL(/#\/review$/);
  await page.getByTestId('slot-grams-0').fill('200.04');
  await page.getByTestId('btn-add-slot').click();
  await expect(page.getByTestId('slot-number-1')).toHaveValue('2');
  await expect(page.getByTestId('slot-grams-1')).toBeFocused();
  await page.getByTestId('slot-grams-1').fill('2.90');
  await page.getByTestId('total-grams').fill('202.94');
  await page.getByTestId('plate-time-0').fill('4h15m');
  await page.getByTestId('btn-add-plate').click();
  await page.getByTestId('plate-time-1').fill('4h10m');
  await page.getByTestId('total-time').fill('8h25m');
}

async function pickPlaBasic(page, slots = 2) {
  for (let i = 0; i < slots; i++) {
    await page.getByTestId(`material-select-${i}`).selectOption({ label: 'PLA Basic — ₱699/kg' });
  }
}

test.describe('quote flow', () => {
  test('sample-01 typed by hand: qty 4, PLA Basic, defaults → AC-002/003 numbers', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await typeSample01(page);
    await expect(page.getByTestId('check-grams')).toContainText('Slots add up to 202.94 g');
    await expect(page.getByTestId('check-time')).toContainText('Plates add up to 8h 25m');
    await expect(page.getByTestId('alert-mismatch')).toHaveCount(0);
    await expect(page.getByTestId('total-time').locator('xpath=..')).toContainText('= 8.42 h');
    await page.getByTestId('btn-next').click();

    await expect(page).toHaveURL(/#\/details$/);
    await expect(page.getByTestId('material-row-0')).toBeVisible();
    await pickPlaBasic(page);
    await expect(page.getByTestId('material-rate-0')).toHaveText('₱0.699/g');
    await page.getByTestId('input-quantity').fill('4');
    await page.getByTestId('btn-next').click();

    await expect(page).toHaveURL(/#\/result$/);
    const stats = page.getByTestId('result-stats');
    await expect(stats).toContainText('₱306.82');
    await expect(stats).toContainText('₱76.71');
    await expect(stats).toContainText('202.94 g');
    await expect(stats).toContainText('8.42 h');
    await expect(page.getByTestId('result-item-name')).toHaveText('Untitled quote');

    const card = (k) => page.getByTestId(`price-card-${k}`);
    await expect(card('wholesale').getByTestId('price-headline')).toHaveText('₱155.00');
    await expect(card('retail').getByTestId('price-headline')).toHaveText('₱265.00');
    await expect(card('direct').getByTestId('price-headline')).toHaveText('₱280.00');
    await expect(card('ecommerce').getByTestId('price-headline')).toHaveText('₱345.00');
    await expect(card('wholesale').getByTestId('price-range')).toHaveText('Range ₱145.74 – ₱161.08');
    await expect(card('ecommerce').getByTestId('price-range')).toHaveText('Range ₱293.38 – ₱397.78');
    await expect(card('wholesale').getByTestId('price-profit')).toHaveText('₱78.29');
    await expect(card('wholesale').getByTestId('price-margin')).toHaveText('50.51%');
    await expect(card('retail').getByTestId('price-margin')).toHaveText('71.05%');
    // Net of packaging and platform fees (D-007/D-008)
    await expect(card('direct').getByTestId('price-profit')).toHaveText('₱188.29');
    await expect(card('direct').getByTestId('price-margin')).toHaveText('67.25%');
    await expect(card('ecommerce').getByTestId('price-profit')).toHaveText('₱177.92');
    await expect(card('ecommerce').getByTestId('price-margin')).toHaveText('51.57%');
    await expect(card('ecommerce').getByTestId('price-profit-basis')).toHaveText('After ₱60.38 platform fees, ₱30.00 packaging and ₱76.71 hard cost.');
    await expect(card('retail').getByTestId('price-badge')).toHaveText('Main price');
    await expect(page.getByTestId('cost-table')).toContainText('202.94 g × ₱0.699/g');
    await expect(page.getByTestId('cost-table')).toContainText('200 W × 8.42 h × ₱13.00/kWh');
    await expect(page.getByTestId('cost-table')).toContainText('8.42 h × ₱17.00/h');

    // Instant recalculation: Back, change order type and size, prices follow; nothing typed is lost.
    await page.getByTestId('btn-back').click();
    await expect(page.getByTestId('input-quantity')).toHaveValue('4');
    await page.getByTestId('order-type').getByRole('radio', { name: 'Courier / e-commerce' }).click();
    await page.getByTestId('input-order-size').fill('2');
    await page.getByTestId('input-item-name').fill('Dragon <b>keychain</b>');
    await page.getByTestId('btn-next').click();
    await expect(card('ecommerce').getByTestId('price-badge')).toHaveText('Your order type');
    await expect(card('retail').getByTestId('price-badge')).toHaveCount(0);
    await expect(card('direct')).toContainText('DIRECT ORDER · ORDER OF 2', { ignoreCase: true });
    await expect(card('direct').getByTestId('price-headline')).toHaveText('₱540.00'); // 260.7985 × 2 + 15 = 536.60 → ₱5 up
    // Item name is shown as text, never parsed as HTML
    await expect(page.getByTestId('result-item-name')).toHaveText('Dragon <b>keychain</b>');
    await page.getByTestId('btn-back').click();
    await page.getByTestId('btn-back').click();
    await expect(page.getByTestId('slot-grams-0')).toHaveValue('200.04');
    check();
  });

  test('quantity rejects 0, decimals and blank (REQ-013); order size too', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.goto('./');
    await typeSample01(page);
    await page.getByTestId('btn-next').click();
    await pickPlaBasic(page);
    const qty = page.getByTestId('input-quantity');
    const next = page.getByTestId('btn-next');
    const row = qty.locator('xpath=..');
    for (const bad of ['0', '1.5', '', '-2', 'abc']) {
      await qty.fill(bad);
      await expect(qty).toHaveAttribute('aria-invalid', 'true');
      await expect(next).toBeDisabled();
      await expect(row).toContainText(bad === '' ? 'Enter the quantity, a whole number, 1 or more.' : 'Enter a whole number, 1 or more.');
      await expect(page.getByTestId('bar-msg')).toContainText('Fix the 1 value marked in red to see prices.');
    }
    await qty.fill('4');
    await expect(qty).not.toHaveAttribute('aria-invalid', 'true');
    await expect(next).toBeEnabled();
    await page.getByTestId('input-order-size').fill('1.5');
    await expect(next).toBeDisabled();
    await page.getByTestId('input-extra-prep').fill('-1');
    await expect(page.getByTestId('bar-msg')).toContainText('Fix the 2 values marked in red');
    await page.getByTestId('input-order-size').fill('1');
    await page.getByTestId('input-extra-prep').fill('5');
    await expect(page.getByTestId('input-extra-prep').locator('xpath=..')).toContainText('× 2 plates = 10 min added to print time.');
    await expect(next).toBeEnabled();
    // Direct link to Result with bad details shows a guard, not a crash
    await qty.fill('0');
    await page.goto('./#/result');
    await expect(page.getByTestId('details-incomplete')).toBeVisible();
    check();
  });

  test('review: blanks highlighted, time format, mismatch warning, add/remove rows', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.goto('./');
    await page.getByTestId('link-type-values').first().click();
    const next = page.getByTestId('btn-next');
    await expect(next).toBeDisabled();
    await expect(page.getByTestId('bar-msg')).toContainText('Type the 4 highlighted values to continue.');
    await expect(page.getByTestId('slot-grams-0')).toHaveAttribute('aria-invalid', 'true');

    await page.getByTestId('slot-grams-0').fill('-3');
    await expect(page.getByTestId('slot-row-0')).toContainText('Enter grams, 0 or more (e.g. 66.29).');
    await page.getByTestId('slot-grams-0').fill('200.94');
    await page.getByTestId('total-grams').fill('202.94');
    await page.getByTestId('plate-time-0').fill('8.5h');
    await expect(page.getByTestId('plate-row-0')).toContainText('Use the slicer format, e.g. 4h15m.');
    await page.getByTestId('plate-time-0').fill('4h15m');
    await page.getByTestId('btn-add-plate').click();
    await page.getByTestId('plate-time-1').fill('4h01m');
    await page.getByTestId('total-time').fill('8h25m');
    await page.getByTestId('btn-add-slot').click();
    await page.getByTestId('slot-grams-1').fill('2.90');

    const alert = page.getByTestId('alert-mismatch');
    await expect(alert).toContainText('Slot grams add up to 203.84 g but Total grams says 202.94 g (off by 0.90 g; allowed 0.05 g).');
    await expect(alert).toContainText('Plate times add up to 8h 16m but Total time says 8h 25m (off by 9 min; allowed 2 min, 1 per plate).');
    await expect(page.getByTestId('check-grams')).toContainText('Doesn’t add up');
    await expect(page.getByTestId('check-grams')).toContainText('Slots 203.84\u00a0g vs Total 202.94\u00a0g');
    await expect(next).toBeEnabled();
    await expect(page.getByTestId('bar-msg')).toContainText('Numbers don’t add up — you can still continue.');

    // 1 minute per plate tolerance: 4h15m + 4h09m vs 8h25m is within 2 min
    await page.getByTestId('plate-time-1').fill('4h09m');
    await page.getByTestId('slot-grams-0').fill('200.04');
    await expect(alert).toHaveCount(0);
    await expect(page.getByTestId('check-time')).toContainText('1 min from 8h 25m — within 2 min (slicer rounding)');

    // Duplicate slot numbers are refused; removing a slot clears the error
    await page.getByTestId('slot-number-1').fill('1');
    await expect(page.getByTestId('slot-row-1')).toContainText('Slot 1 is listed twice.');
    await expect(next).toBeDisabled();
    await page.getByTestId('btn-remove-slot-1').click();
    await expect(page.getByTestId('slot-row-1')).toHaveCount(0);
    await page.getByTestId('btn-remove-plate-1').click();
    await expect(page.getByTestId('plate-row-1')).toHaveCount(0);
    check();
  });

  test('sample-01 screenshot via Browse: OCR fills Review with no edits (AC-001)', async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const check = watch(page, baseURL);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('./');
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('btn-browse').click();
    await (await chooser).setFiles(SAMPLE_01);
    await expect(page).toHaveURL(/#\/review$/, { timeout: 60_000 });
    await expect(page.getByTestId('slot-grams-0')).toHaveValue('200.04');
    await expect(page.getByTestId('slot-grams-1')).toHaveValue('2.90');
    await expect(page.getByTestId('total-grams')).toHaveValue('202.94');
    await expect(page.getByTestId('plate-time-0')).toHaveValue('4h15m');
    await expect(page.getByTestId('plate-time-1')).toHaveValue('4h10m');
    await expect(page.getByTestId('total-time')).toHaveValue('8h25m');
    await expect(page.getByTestId('breakdown')).toContainText('187.37 g');
    await expect(page.getByTestId('review-thumbnail')).toContainText('sample-01.png');
    await page.getByTestId('btn-zoom').click();
    await expect(page.getByTestId('zoom-dialog')).toHaveJSProperty('open', true);
    await page.getByTestId('zoom-close').click();
    await expect(page.getByTestId('zoom-dialog')).toHaveJSProperty('open', false);
    await page.getByTestId('btn-zoom').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('zoom-dialog')).toHaveJSProperty('open', false);
    await expect(page.getByTestId('btn-next')).toBeEnabled();
    check();
  });

  for (const [label, file] of [['sample-04', SAMPLE_04], ['sample-04-original (full-resolution screenshot)', SAMPLE_04_ORIGINAL]]) test(`${label} (one filament, no Total row) via Browse: slot and derived Total filled, Total amber`, async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const check = watch(page, baseURL);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('./');
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('btn-browse').click();
    await (await chooser).setFiles(file);
    await expect(page).toHaveURL(/#\/review$/, { timeout: 60_000 });
    await expect(page.getByTestId('slot-grams-0')).toHaveValue('398.73');
    await expect(page.getByTestId('slot-grams-1')).toHaveCount(0);
    await expect(page.getByTestId('total-grams')).toHaveValue('398.73');
    await expect(page.getByTestId('total-grams').locator('xpath=ancestor::*[contains(@class,"input-warning")][1]')).toHaveCount(1);
    await expect(page.getByTestId('total-grams').locator('xpath=ancestor::*[contains(@class,"input-error")]')).toHaveCount(0);
    for (const [i, t] of ['4h49m', '2h47m', '3h30m', '1h20m'].entries()) await expect(page.getByTestId(`plate-time-${i}`)).toHaveValue(t);
    await expect(page.getByTestId('total-time')).toHaveValue('12h27m');
    await expect(page.getByTestId('breakdown-model')).toContainText('397.62 g');
    await expect(page.getByTestId('breakdown-support')).toContainText('1.11 g');
    await expect(page.getByTestId('btn-next')).toBeEnabled();
    check();
  });

  test('sample-05 (9 slots, small text, 44m34s) via Browse: every value filled, none red', async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const check = watch(page, baseURL);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('./');
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('btn-browse').click();
    await (await chooser).setFiles(SAMPLE_05);
    await expect(page).toHaveURL(/#\/review$/, { timeout: 60_000 });
    const grams = ['419.16', '209.02', '2.21', '25.51', '2.10', '2.09', '2.10', '1.79', '2.25'];
    for (const [i, g] of grams.entries()) await expect(page.getByTestId(`slot-grams-${i}`)).toHaveValue(g);
    await expect(page.getByTestId('slot-grams-9')).toHaveCount(0);
    await expect(page.getByTestId('total-grams')).toHaveValue('666.24');
    const times = ['5h47m', '4h7m', '44m34s', '2h31m', '2h31m', '2h31m', '1h19m'];
    for (const [i, t] of times.entries()) await expect(page.getByTestId(`plate-time-${i}`)).toHaveValue(t);
    await expect(page.getByTestId('total-time')).toHaveValue('19h30m');
    await expect(page.locator('.input-error')).toHaveCount(0);
    await expect(page.getByTestId('breakdown-model')).toContainText('653.75 g');
    await expect(page.getByTestId('btn-next')).toBeEnabled();
    check();
  });

  test('sample-06 (Model column only, meters and grams on one line) via Browse: every value filled, none red or amber', async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const check = watch(page, baseURL);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('./');
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('btn-browse').click();
    await (await chooser).setFiles(SAMPLE_06);
    await expect(page).toHaveURL(/#\/review$/, { timeout: 60_000 });
    for (const [i, g] of ['99.21', '47.78', '24.26'].entries()) await expect(page.getByTestId(`slot-grams-${i}`)).toHaveValue(g);
    await expect(page.getByTestId('slot-grams-3')).toHaveCount(0);
    await expect(page.getByTestId('total-grams')).toHaveValue('171.25');
    for (const [i, t] of ['1h29m', '46m18s', '29m7s', '2h29m'].entries()) await expect(page.getByTestId(`plate-time-${i}`)).toHaveValue(t);
    await expect(page.getByTestId('total-time')).toHaveValue('5h13m');
    await expect(page.locator('.input-error')).toHaveCount(0);
    await expect(page.locator('.input-warning')).toHaveCount(0);
    await expect(page.getByTestId('breakdown-model')).toContainText('171.25 g');
    for (const k of ['support', 'purged', 'tower']) await expect(page.getByTestId(`breakdown-${k}`)).not.toHaveClass(/border-warning/);
    await expect(page.getByTestId('btn-next')).toBeEnabled();
    check();
  });

  test('wrong file type is refused with a clear message', async ({ page }) => {
    await page.goto('./');
    const chooser = page.waitForEvent('filechooser');
    await page.getByTestId('btn-browse').click();
    await (await chooser).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.locator('.swal2-popup')).toContainText("That file isn't a PNG or JPG. Choose a screenshot image.");
    await expect(page).toHaveURL(/#\/new$/);
  });

  test('direct links without a quote show a friendly empty state', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    for (const r of ['review', 'details', 'result']) {
      await page.goto(`./#/${r}`);
      await expect(page.getByTestId('no-quote')).toBeVisible();
    }
    await page.getByTestId('btn-start').click();
    await expect(page).toHaveURL(/#\/new$/);
    check();
  });
});

test.describe('quote flow fits every screen (REQ-048)', () => {
  for (const [w, hgt] of [[360, 740], [390, 844], [768, 1024], [1024, 768], [1440, 900], [2560, 1440]]) {
    test(`${w}×${hgt}: no horizontal scroll on any step, 44 px touch targets on phones`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: hgt });
      await page.goto('./');
      const noHScroll = async () => {
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(over).toBeLessThanOrEqual(0);
      };
      await noHScroll();
      await typeSample01(page);
      await noHScroll();
      await page.getByTestId('btn-next').click();
      await pickPlaBasic(page);
      await page.getByTestId('input-quantity').fill('4');
      await noHScroll();
      if (w < 768) {
        for (const id of ['refill-label-0', 'btn-back', 'btn-next']) {
          const box = await page.getByTestId(id).boundingBox();
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
      }
      await page.getByTestId('btn-next').click();
      await expect(page.getByTestId('price-card-retail').getByTestId('price-headline')).toHaveText('₱265.00');
      await noHScroll();
      if (w < 640) {
        await expect(page.getByTestId('cost-list')).toBeVisible();
        await expect(page.getByTestId('cost-table')).toBeHidden();
        // highlighted card comes first on phones
        const first = await page.getByTestId('price-cards').locator('article').evaluateAll((els) => {
          const sorted = els.map((e) => ({ id: e.dataset.testid, y: e.getBoundingClientRect().top })).sort((a, b) => a.y - b.y);
          return sorted[0].id;
        });
        expect(first).toBe('price-card-retail');
      } else {
        await expect(page.getByTestId('cost-table')).toBeVisible();
      }
    });
  }
});
