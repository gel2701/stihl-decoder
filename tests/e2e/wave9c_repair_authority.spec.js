import { test, expect } from '@playwright/test';

test.describe('Wave 9C — Repair Search Authority Pages & Guided Interactive Triage (Mobile)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Interactive guided diagnosis prioritizes MS 261 symptoms cleanly on mobile', async ({ page }) => {
    await page.goto('/storingen/?model=ms-261', { waitUntil: 'load' });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(overflow).toBe(false);

    await expect(page.locator('[data-guided-triage="wave9c"]')).toBeVisible();
    await expect(page.locator('#guided-triage-result')).toHaveAttribute('data-triage-status', 'needs-input');

    // Answer bougie = wet -> prioritizes non-definitive fuel/flooding check
    await page.locator('#guided-triage-form select[name="sparkPlug"]').selectOption('wet');
    await expect(page.locator('#guided-triage-result')).toHaveAttribute('data-triage-status', 'prioritized');
    await expect(page.locator('#guided-triage-result')).toContainText('Voorlopige prioritering op basis van uw antwoorden');

    // Reset back to unknown -> reverts to needs-input cleanly
    await page.locator('#guided-triage-form select[name="sparkPlug"]').selectOption('unknown');
    await expect(page.locator('#guided-triage-result')).toHaveAttribute('data-triage-status', 'needs-input');
  });

  test('Battery model HSA 45 uses battery-specific triage in German Repair Finder', async ({ page }) => {
    await page.goto('/de/stoerungen/?modell=hsa-45', { waitUntil: 'load' });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(overflow).toBe(false);

    await expect(page.locator('[data-guided-triage="wave9c"]')).toHaveAttribute('data-machine-drive', 'battery');
    await page.locator('#guided-triage-form select[name="batteryCharge"]').selectOption('no');
    await expect(page.locator('#guided-triage-result')).toHaveAttribute('data-triage-status', 'prioritized');
    await expect(page.locator('#guided-triage-result')).toContainText('Vorläufige Priorisierung');
  });

  test('Curated NL & DE Repair Authority Pages render cleanly with buy links & zero horizontal overflow', async ({ page }) => {
    await page.goto('/reparatie/ms-261-start-niet/', { waitUntil: 'load' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)).toBe(false);
    await expect(page.locator('h1')).toContainText('STIHL MS 261 start niet');
    await expect(page.locator('[data-open-guided-finder="true"]')).toBeVisible();
    await expect(page.locator('body')).toContainText('NGK BPMR 7 A');

    await page.goto('/de/reparatur/044-springt-nicht-an/', { waitUntil: 'load' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2)).toBe(false);
    await expect(page.locator('h1')).toContainText('STIHL 044 springt nicht an');
    await expect(page.locator('body')).toContainText('Mögliche Ursachen');
  });
});
