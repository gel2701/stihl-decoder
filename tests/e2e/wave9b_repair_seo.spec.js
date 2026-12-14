import { test, expect } from '@playwright/test';

test.describe('Wave 9B — Repair Symptom Finder, Priority GSC SEO & Mobile Conversion', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Central NL & DE Repair Symptom Finders work end-to-end without mobile horizontal overflow', async ({ page }) => {
    // 1. Homepage discovery link -> NL Repair Finder
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.locator('#tab-intent-repairs')).toBeVisible();
    await page.locator('#tab-intent-repairs').click();
    await expect(page).toHaveURL(/\/storingen\/$/);

    const nlOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(nlOverflow).toBe(false);

    // Select MS 261 + symptom wont-start
    await page.locator('select[name="model"]').selectOption('ms-261');
    await page.locator('select[name="symptoom"]').selectOption('wont-start');
    await page.locator('[data-repair-finder-form="true"] button[type="submit"]').click();
    await expect(page).toHaveURL(/model=ms-261/);
    await expect(page.locator('#repair-symptom-intelligence')).toBeVisible();
    await expect(page.locator('body')).toContainText('NGK BPMR 7 A');

    // 2. DE Homepage & DE Repair Finder parity
    await page.goto('/de/', { waitUntil: 'load' });
    await expect(page.locator('h1')).toContainText('Ersatzteile');
    await expect(page.locator('header nav a[href="/de/stoerungen/"]')).toBeVisible();
    await expect(page.locator('[data-de-home-repair-link="true"]')).toBeVisible();

    await page.goto('/de/stoerungen/?modell=044&symptom=wont-start', { waitUntil: 'load' });
    const deOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(deOverflow).toBe(false);
    await expect(page.locator('h1')).toContainText('Störungssuche STIHL 044');
    await expect(page.locator('#repair-symptom-intelligence')).toBeVisible();
    await expect(page.locator('#repair-symptom-intelligence')).toContainText('Mögliche Ursachen');
  });

  test('Priority DE model 044 & Machine Passport links behave cleanly on mobile', async ({ page }) => {
    await page.goto('/de/kettingzagen/044/', { waitUntil: 'load' });
    await expect(page.locator('#technische-daten')).toContainText('70.7');
    await expect(page.locator('[data-de-model-repair-finder="044"]')).toBeVisible();

    await page.goto('/de/maschinenpass/', { waitUntil: 'load' });
    await expect(page.locator('[data-passport-repair-link="true"]')).toHaveAttribute('href', '/de/stoerungen/');
  });

  test('Protected admin revenue import fails closed without authorization in HTTP responses', async ({ request }) => {
    const res = await request.get('/admin/revenue-import/');
    expect([401, 503]).toContain(res.status());
    const apiRes = await request.post('/api/admin/revenue-import/preview', { data: { provider: 'ebay', csvText: 'x' } });
    expect([401, 503]).toContain(apiRes.status());
  });
});
