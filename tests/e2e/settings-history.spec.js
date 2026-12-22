// FE-005 / FE-006 end to end: Settings edits with inline validation and auto-save, filament
// add / delete guard, backup restore, History list / search / paging, open read-only (AC-004)
// and Duplicate with today's settings.
import { test, expect } from '@playwright/test';
import { backupJson } from '../helpers/quotes.js';

function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return () => expect(errors, errors.join('\n')).toEqual([]);
}

/** Restores an Export everything file with `n` quotes through Settings → Import. */
async function restoreBackup(page, n) {
  await page.goto('./#/settings');
  await expect(page.getByTestId('card-filaments')).toBeVisible();
  await page.getByTestId('import-file').setInputFiles({ name: 'print-costing-backup-2026-12-18-1405.json', mimeType: 'application/json', buffer: Buffer.from(backupJson(n)) });
  await expect(page.getByRole('heading', { name: 'Restore this backup?' })).toBeVisible();
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Backup restored' })).toBeVisible();
}

const tariff = (page) => page.locator('#f-tariffPerKwh');

test.describe('Settings (FE-005)', () => {
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1440, height: 900 }));

  test('an edit made right before leaving Settings is still saved (review fix)', async ({ page }) => {
    const check = watch(page);
    await page.goto('./#/settings');
    await expect(tariff(page)).toBeVisible();
    await tariff(page).fill('16.25');
    await page.evaluate(() => { window.location.hash = '#/history'; }); // well inside the 350 ms debounce
    await expect(page.getByTestId('view-history')).toBeVisible();
    await page.goto('./#/settings');
    await expect(tariff(page)).toHaveValue('16.25');
    check();
  });

  test('four groups, auto-save, inline validation, saved values survive a reload', async ({ page }) => {
    const check = watch(page);
    await page.goto('./#/settings');
    for (const id of ['card-filaments', 'card-machine', 'card-packaging', 'card-markups']) await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId('filaments-table').getByTestId('filament-row')).toHaveCount(7);
    const status = page.getByTestId('save-status');
    await expect(status).toContainText('Saved');

    // Negative tariff: message, red field, status says not saved.
    await tariff(page).fill('-2');
    await expect(page.locator('#e-tariffPerKwh')).toHaveText("Electricity tariff can't be negative. Enter 0 or more.");
    await expect(tariff(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(status).toContainText('1 field to fix · not saved');

    // Blank courier default + wholesale min > max.
    await page.locator('#f-packagingCourier-def').fill('');
    await expect(page.locator('#e-packagingCourier')).toContainText('Courier / e-commerce order default is required. Enter a number.');
    await page.locator('#f-markupWholesale-min').fill('2.3');
    await expect(page.locator('#e-markupWholesale')).toHaveText("Min (2.3) can't be more than max (2.1). Lower the min or raise the max.");
    await expect(status).toContainText('3 fields to fix · not saved');

    // Fix them; valid values save on their own.
    await tariff(page).fill('14');
    await page.locator('#f-packagingCourier-def').fill('35');
    await page.locator('#f-markupWholesale-min').fill('1.8');
    await expect(status).toContainText('Saved');
    await expect(page.locator('#e-tariffPerKwh')).toBeEmpty();
    await page.getByTestId('rounding').getByRole('radio', { name: '₱10' }).click();
    await expect(page.getByTestId('rounding').getByRole('radio', { name: '₱10' })).toHaveAttribute('aria-checked', 'true');
    await page.locator('#f-failedPrintAllowancePct').fill('100');
    await expect(page.locator('#e-failedPrintAllowancePct')).toHaveText('Failed-print allowance must be less than 100%.');
    await page.locator('#f-failedPrintAllowancePct').fill('5');
    await expect(status).toContainText('Saved');
    await page.waitForTimeout(600); // let the last debounced save land

    await page.reload();
    await expect(tariff(page)).toHaveValue('14.00');
    await expect(page.locator('#f-packagingCourier-def')).toHaveValue('35.00');
    await expect(page.locator('#f-markupWholesale-min')).toHaveValue('1.8');
    await expect(page.locator('#f-failedPrintAllowancePct')).toHaveValue('5.0');
    await expect(page.getByTestId('rounding').getByRole('radio', { name: '₱10' })).toHaveAttribute('aria-checked', 'true');

    // Reset to defaults.
    await page.getByTestId('btn-reset').click();
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings reset to defaults' })).toBeVisible();
    await expect(tariff(page)).toHaveValue('13.00');
    check();
  });

  test('filaments: add with validation, delete blocked for a price floor, delete allowed otherwise', async ({ page }) => {
    const check = watch(page);
    await page.goto('./#/settings');
    await page.getByTestId('btn-add-filament').click();
    const row = page.getByTestId('filament-row-edit');
    await row.getByLabel('Filament name').fill('PLA Basic');
    await row.getByLabel('Spool price per kg').fill('-1');
    await row.getByRole('button', { name: 'Save filament' }).click();
    const errs = page.getByTestId('filament-errors');
    await expect(errs).toContainText('A filament called “PLA Basic” already exists.');
    await expect(errs).toContainText("Spool price can't be negative. Enter 0 or more.");
    await page.getByTestId('filament-row-edit').getByLabel('Filament name').fill('PLA Galaxy');
    await page.getByTestId('filament-row-edit').getByLabel('Spool price per kg').fill('820');
    await page.getByTestId('filament-row-edit').getByRole('button', { name: 'Save filament' }).click();
    await expect(page.getByTestId('filaments-table').getByTestId('filament-row')).toHaveCount(8);
    await expect(page.getByTestId('filaments-table')).toContainText('PLA Galaxy');

    // PLA Lite is the price floor of PETG Basic and PETG HF.
    await page.getByRole('button', { name: 'Delete PLA Lite' }).first().click();
    await expect(page.getByRole('heading', { name: "Can't delete PLA Lite" })).toBeVisible();
    await expect(page.locator('.swal2-html-container')).toContainText('PETG Basic and PETG HF use PLA Lite as their price floor');
    await page.getByRole('button', { name: 'Edit PETG Basic' }).click();
    await expect(page.getByTestId('filament-row-edit').getByLabel('Filament name')).toHaveValue('PETG Basic');
    await page.getByTestId('filament-row-edit').getByRole('button', { name: 'Cancel editing' }).click();

    await page.getByRole('button', { name: 'Delete PLA Galaxy' }).first().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByTestId('filaments-table').getByTestId('filament-row')).toHaveCount(7);
    check();
  });

  test('a bad import file lists its problems and changes nothing', async ({ page }) => {
    const check = watch(page);
    await page.goto('./#/settings');
    await expect(page.getByTestId('card-filaments')).toBeVisible();
    const bad = JSON.parse(backupJson(0));
    bad.data.materials[2].spoolPricePerKg = -5;
    bad.data.printerProfiles[0].tariffPerKwh = '';
    await page.getByTestId('import-file').setInputFiles({ name: '<img src=x onerror=alert(1)>.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) });
    const alert = page.getByTestId('alert-import-error');
    await expect(alert).toContainText('Couldn\'t import “<img src=x onerror=alert(1)>.json”. Nothing was changed.');
    await expect(alert).toContainText('Filament 3 “PLA Silk+”, spool price: must not be negative');
    await expect(alert.locator('img')).toHaveCount(0);
    check();
  });

  test('phone: accordion groups, filament cards, edit sheet, no sideways scroll', async ({ page }) => {
    const check = watch(page);
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('./#/settings');
    await expect(page.getByTestId('filament-card')).toHaveCount(7);
    await expect(page.getByTestId('card-machine')).not.toHaveAttribute('open', '');
    await page.getByTestId('card-machine').locator('summary').click();
    await expect(tariff(page)).toBeVisible();
    const box = await tariff(page).locator('xpath=..').boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    await page.getByTestId('filament-card').first().getByRole('button', { name: 'Edit PETG Basic' }).click();
    const sheet = page.getByTestId('filament-sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Spool price per kg').fill('');
    await sheet.getByTestId('sheet-save').click();
    await expect(page.getByTestId('filament-sheet').getByTestId('filament-errors')).toContainText('Spool price is required. Enter a number.');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('filament-sheet')).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    check();
  });
});

test.describe('History (FE-006)', () => {
  test('open a saved quote read-only; settings changes do not touch it (AC-004); Duplicate re-prices', async ({ page }) => {
    const check = watch(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await restoreBackup(page, 1);
    await page.goto('./#/history');
    await expect(page.getByTestId('history-count')).toContainText('1 saved quote');
    const row = page.getByTestId('history-table').getByTestId('history-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Keychain set #1');
    await expect(row).toContainText('₱265.00');

    await row.getByRole('link', { name: /Open/ }).click();
    await expect(page.getByTestId('quote-view')).toBeVisible();
    await expect(page.getByTestId('badge-readonly')).toBeVisible();
    await expect(page.getByTestId('cost-table')).toContainText('₱21.88');
    await expect(page.getByTestId('settings-snapshot')).toContainText('₱13.00/kWh');
    const url = page.url();

    // Change the tariff to 14, then open the old quote again: it still shows ₱21.88.
    await page.goto('./#/settings');
    await tariff(page).fill('14');
    await expect(page.getByTestId('save-status')).toContainText('Saved');
    await page.waitForTimeout(600);
    await page.goto(url);
    await expect(page.getByTestId('cost-table')).toContainText('₱21.88');
    await expect(page.getByTestId('settings-snapshot')).toContainText('₱13.00/kWh');

    // Duplicate: priced with today's ₱14 tariff, saved as a new quote; original unchanged.
    await page.getByTestId('btn-duplicate').click();
    await expect(page.getByTestId('view-duplicate')).toBeVisible();
    await expect(page.getByTestId('badge-unsaved')).toBeVisible();
    await expect(page.getByTestId('cost-table')).toContainText('₱23.57');
    await page.getByTestId('btn-save-copy').click();
    await expect(page.getByTestId('quote-view')).toBeVisible();
    await expect(page.getByTestId('cost-table')).toContainText('₱23.57');
    await page.getByTestId('btn-back').click();
    await expect(page.getByTestId('history-count')).toContainText('2 saved quotes');
    await expect(page.getByTestId('history-row')).toHaveCount(2);
    await page.goto(url);
    await expect(page.getByTestId('cost-table')).toContainText('₱21.88');
    check();
  });

  test('1,000 quotes: paged list, search, phone cards', async ({ page }) => {
    test.setTimeout(90_000);
    const check = watch(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await restoreBackup(page, 1000);
    await page.goto('./#/history');
    await expect(page.getByTestId('history-count')).toContainText('1,000 saved quotes');
    await expect(page.getByTestId('history-row')).toHaveCount(15);
    await expect(page.getByTestId('history-row').first()).toContainText('#1000');
    await expect(page.getByTestId('history-showing')).toHaveText('Showing 1–15 of 1,000');
    await page.getByRole('button', { name: 'Page 67' }).click();
    await expect(page.getByTestId('history-showing')).toHaveText('Showing 991–1,000 of 1,000');
    await expect(page.getByTestId('history-row')).toHaveCount(10);

    await page.getByTestId('history-search').fill('dragon');
    await expect(page.getByTestId('history-showing')).toHaveText('Showing 1–15 of 250 matching “dragon”');
    await page.getByTestId('history-search').fill('lamp post');
    await expect(page.getByTestId('history-no-match').first()).toBeAttached();
    await page.getByRole('button', { name: 'Clear search' }).first().click();
    await expect(page.getByTestId('history-showing')).toHaveText('Showing 1–15 of 1,000');

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('history-card')).toHaveCount(15);
    await expect(page.getByTestId('history-table')).toBeHidden();
    const open = page.getByTestId('history-card').first().getByTestId('btn-open');
    expect((await open.boundingBox()).height).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    check();
  });

  test('empty state', async ({ page }) => {
    await page.goto('./#/history');
    await expect(page.getByTestId('history-empty')).toBeVisible();
    await expect(page.getByTestId('history-count')).toContainText('0 saved quotes');
  });
});
