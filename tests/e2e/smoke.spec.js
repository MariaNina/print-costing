import { test, expect } from '@playwright/test';

test('page loads with no console errors and no requests to other origins', async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  const consoleErrors = [];
  const foreign = [];

  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => consoleErrors.push(err.message));
  page.on('request', (req) => {
    const url = req.url();
    if (/^(data|blob):/.test(url)) return;
    if (new URL(url).origin !== origin) foreign.push(url);
  });

  await page.goto('./');
  await expect(page.locator('#main h1')).toHaveText('New quote');
  await expect(page.getByTestId('app-version')).toHaveText(/^v\d+\.\d+\.\d+/);
  // CSP meta is present in the built page (ARCHITECTURE §8)
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /connect-src 'self'/);
  // Sukat3D DaisyUI theme is active and its CSS is bundled
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'sukat');
  const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--p').trim());
  expect(primary).not.toBe('');
  // OCR model is served by the site itself
  const model = await page.request.get('ocr/lang/eng.traineddata.gz');
  expect(model.status()).toBe(200);

  await page.waitForLoadState('networkidle');
  expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
  expect(foreign, foreign.join('\n')).toEqual([]);
});
