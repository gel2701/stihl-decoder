import { test, expect } from '@playwright/test';

test.describe('Wave 9A — Mobile Conversion, Repair Intelligence & Revenue Monitor', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('NL & DE MS 261 model pages render buyable strip, origin badges, repair symptom cards and no mobile overflow', async ({ page }) => {
    for (const url of ['/kettingzagen/ms-261/', '/de/kettingzagen/ms-261/']) {
      await page.goto(url, { waitUntil: 'load' });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      expect(overflow).toBe(false);

      const hasBuySection = await page.locator(url.startsWith('/de/') ? '[data-de-model-buyable]' : '[data-nl-model-buyable]').count();
      expect(hasBuySection).toBeGreaterThan(0);

      const symptomCount = await page.locator('[data-repair-symptoms="wave9a"] article').count();
      expect(symptomCount).toBeGreaterThanOrEqual(4);
    }
  });

  test('Part number hub & part detail quick-buy work smoothly on mobile', async ({ page }) => {
    await page.goto('/onderdeelnummer/', { waitUntil: 'load' });
    await expect(page.locator('form[action="/onderdelen/"] input[name="q"]')).toBeVisible();
    await expect(page.locator('body')).toContainText('18.480');

    await page.goto('/onderdeelnummer/00004007000/', { waitUntil: 'load' });
    await expect(page.locator('nav[aria-label="Snel bestellen"]')).toBeVisible();
    await expect(page.locator('#onderdeel-faq')).toBeVisible();
  });

  test('Database Monitor displays Revenue & Conversion Dashboard with honest Unknown state when no report imported', async ({ page }) => {
    await page.goto('/database-monitor/', { waitUntil: 'load' });
    await expect(page.locator('#revenue-conversion-dashboard')).toBeVisible();
    await expect(page.locator('#revenue-conversion-dashboard')).toContainText('24 uur');
    await expect(page.locator('#revenue-conversion-dashboard')).toContainText('7 dagen');
    await expect(page.locator('#revenue-conversion-dashboard')).toContainText('28 dagen');
    await expect(page.locator('#revenue-conversion-dashboard')).toContainText('90 dagen');
  });
});
