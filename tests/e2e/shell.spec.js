import { test, expect } from '@playwright/test';

const WIDTHS = [360, 390, 768, 1024, 1366, 1440, 1920, 2560];
const ROUTES = ['#/new', '#/review', '#/result', '#/history', '#/settings'];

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

test.describe('navigation', () => {
  test('top nav on tablet+ switches views and marks the current item', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page).toHaveURL(/#\/new$/);
    await expect(page.getByTestId('tab-bar')).toBeHidden();
    const nav = page.getByTestId('top-nav');
    await expect(nav.getByRole('link', { name: 'Quote' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('step-bar').locator('.steps')).toBeVisible();
    await expect(page.getByTestId('step-compact')).toBeHidden();

    await nav.getByRole('link', { name: 'History' }).click();
    await expect(page).toHaveURL(/#\/history$/);
    await expect(page.locator('#main h1')).toHaveText('History');
    await expect(page.locator('#main h1')).toBeFocused();
    await expect(nav.getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Quote' })).not.toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('step-bar')).toBeHidden();
    await expect(page).toHaveTitle('History · Sukat3D');

    await nav.getByRole('link', { name: 'Settings' }).click();
    await expect(page.locator('#main h1')).toHaveText('Settings');
    await page.goBack();
    await expect(page.locator('#main h1')).toHaveText('History');
    await page.getByTestId('app-logo').click();
    await expect(page.locator('#main h1')).toHaveText('New quote');
    check();
  });

  test('bottom tab bar on phones', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('./#/history');
    await expect(page.getByTestId('top-nav')).toBeHidden();
    const tabs = page.getByTestId('tab-bar');
    await expect(tabs).toBeVisible();
    // tab bar stays at the bottom of the viewport
    const box = await tabs.boundingBox();
    expect(Math.round(box.y + box.height)).toBe(844);
    await tabs.getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(tabs.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    await tabs.getByRole('link', { name: 'Quote' }).click();
    await expect(page.locator('#main h1')).toHaveText('New quote');
    check();
  });

  test('quote steps: steps bar on tablet+, "Step N of 4" + progress on phones', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto('./#/details');
    const steps = page.getByTestId('step-bar').locator('.steps li');
    await expect(steps).toHaveText(['New quote', 'Review', 'Details', 'Result']);
    await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step');
    await expect(page.getByTestId('step-bar').locator('.step-primary')).toHaveCount(3);

    await page.setViewportSize({ width: 360, height: 740 });
    const compact = page.getByTestId('step-compact');
    await expect(compact).toBeVisible();
    await expect(page.getByTestId('step-bar').locator('.steps')).toBeHidden();
    await expect(compact).toContainText('Step 3 of 4 · Details');
    await expect(compact).toContainText('Next: Result');
    await expect(compact.locator('progress')).toHaveAttribute('value', '3');
    await expect(compact.locator('progress')).toHaveAttribute('aria-hidden', 'true');
    await page.goto('./#/result');
    await expect(compact).toContainText('Step 4 of 4 · Result');
    await expect(compact).not.toContainText('Next:');
    check();
  });

  test('unknown route falls back to New quote', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.goto('./#/does-not-exist');
    await expect(page).toHaveURL(/#\/new$/);
    await expect(page.locator('#main h1')).toHaveText('New quote');
    check();
  });

  test('malformed history id falls back to New quote (no crash)', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.goto('./#/history/%E0');
    await expect(page).toHaveURL(/#\/new$/);
    await expect(page.locator('#main h1')).toHaveText('New quote');
    check();
  });

  test('blocked site data: app still boots when localStorage throws', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() { throw new DOMException('blocked', 'SecurityError'); },
      });
    });
    await page.goto('./');
    await expect(page.locator('#main h1')).toHaveText('New quote');
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sukat-dark');
    check();
  });

  test('log list is not an aria-live region', async ({ page }) => {
    await page.goto('./');
    await expect(page.getByTestId('log-list')).not.toHaveAttribute('aria-live', /.*/);
  });

  test('short landscape phone: nav in header, tab bar hidden, compact step bar', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.setViewportSize({ width: 740, height: 360 });
    await page.goto('./#/review');
    await expect(page.getByTestId('top-nav')).toBeVisible();
    await expect(page.getByTestId('tab-bar')).toBeHidden();
    await expect(page.getByTestId('step-compact')).toBeVisible();
    check();
  });
});

test.describe('theme', () => {
  test('follows the system dark setting on first load', async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ colorScheme: 'dark', baseURL });
    const page = await ctx.newPage();
    await page.goto('./');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sukat-dark');
    await ctx.close();
  });

  test('toggle switches light/dark, is logged and persists after reload', async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ colorScheme: 'light', baseURL });
    const page = await ctx.newPage();
    const check = watch(page, baseURL);
    await page.goto('./');
    const html = page.locator('html');
    const toggle = page.getByTestId('theme-toggle');
    await expect(html).toHaveAttribute('data-theme', 'sukat');
    await expect(toggle).toHaveAttribute('aria-label', 'Switch to dark theme');
    const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

    await toggle.click();
    await expect(html).toHaveAttribute('data-theme', 'sukat-dark');
    await expect(toggle).toHaveAttribute('aria-label', 'Switch to light theme');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(lightBg);
    expect(await page.evaluate(() => localStorage.getItem('print-costing.theme'))).toBe('sukat-dark');
    await expect(page.getByTestId('log-list')).toContainText('Theme set to dark');

    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'sukat-dark');
    await toggle.click();
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'sukat');
    check();
    await ctx.close();
  });
});

test.describe('activity log and toasts', () => {
  test('log panel is collapsible and shows entries newest first', async ({ page, baseURL }) => {
    const check = watch(page, baseURL);
    await page.goto('./');
    const panel = page.getByTestId('log-panel');
    await expect(page.getByTestId('log-list')).toBeHidden();
    await panel.locator('summary').click();
    await expect(panel).toHaveAttribute('open', '');
    await expect(page.getByTestId('log-list').locator('li').last()).toContainText('started');
    await page.getByTestId('top-nav').getByRole('link', { name: 'History' }).click();
    // Newest first. Background entries (OCR engine ready, offline ready) may land at any moment,
    // so check the order of the two entries this test causes, not the very first row.
    const rows = page.getByTestId('log-list').locator('li');
    await expect(rows.filter({ hasText: 'Opened History' })).toHaveCount(1);
    const texts = await rows.allTextContents();
    expect(texts.findIndex((t) => t.includes('Opened History'))).toBeLessThan(texts.findIndex((t) => t.includes('started')));
    await expect(page.getByTestId('log-empty')).toBeHidden();
    await panel.locator('summary').click();
    await expect(page.getByTestId('log-list')).toBeHidden();
    check();
  });

  test('an uncaught error is logged and shows an error toast', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() => setTimeout(() => { throw new Error('Boom for test'); }));
    const popup = page.locator('.swal2-toast');
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('Something went wrong');
    await expect(page.getByTestId('log-list').locator('li[data-level="error"]')).toContainText('Boom for test');
  });
});

test.describe('responsive', () => {
  for (const width of WIDTHS) {
    test(`no horizontal overflow at ${width}px`, async ({ page, baseURL }) => {
      const check = watch(page, baseURL);
      await page.setViewportSize({ width, height: width < 768 ? 800 : 900 });
      for (const hash of ROUTES) {
        await page.goto(`./${hash}`);
        await page.getByTestId('log-panel').locator('summary').click();
        await expect(page.locator('#main h1')).toBeVisible();
        const res = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const past = [...document.querySelectorAll('body *')]
            .filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > vw + 0.5)
            .map((n) => n.tagName + (n.dataset.testid ? `[${n.dataset.testid}]` : ''));
          return { scroll: document.documentElement.scrollWidth, vw, past };
        });
        expect(res.scroll, `${hash} scrollWidth`).toBeLessThanOrEqual(res.vw);
        expect(res.past, `${hash} elements past the right edge`).toEqual([]);
      }
      // content width cap: 90rem (root 16/17/18 px)
      const main = await page.locator('#main').boundingBox();
      const root = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
      expect(main.width).toBeLessThanOrEqual(90 * root + 0.5);
      if (width >= 1920) expect(root).toBe(width >= 2560 ? 18 : 17);
      check();
    });
  }

  for (const width of [360, 390]) {
    test(`touch targets are at least 44px at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('./');
      const targets = [
        page.getByTestId('theme-toggle'),
        page.getByTestId('app-logo'),
        page.getByTestId('log-panel').locator('summary'),
        ...['Quote', 'History', 'Settings'].map((n) => page.getByTestId('tab-bar').getByRole('link', { name: n })),
      ];
      for (const t of targets) {
        const b = await t.boundingBox();
        expect(b.height, await t.evaluate((n) => n.outerHTML.slice(0, 60))).toBeGreaterThanOrEqual(44);
        expect(b.width).toBeGreaterThanOrEqual(44);
      }
    });
  }

  test('reduced motion turns animations off', async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', baseURL });
    const page = await ctx.newPage();
    await page.goto('./');
    const anim = await page.locator('#main .step-in').evaluate((n) => getComputedStyle(n).animationName);
    expect(anim).toBe('none');
    await ctx.close();
  });
});
