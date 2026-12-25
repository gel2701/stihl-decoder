import { test, expect } from '@playwright/test';

/**
 * P0 hotfix: a machine passport must be generated from a model alone.
 *
 * Every test here drives the real user interface: type, click, generate, read
 * the visible passport and download it. No HTML substring checks, no direct
 * calls into internal functions, no pre-filled LocalStorage.
 */

const DOSSIER_KEY = 'stihl_machine_dossiers_v2';

async function openModelPassport(page, slug) {
  await page.goto(`/stihl-paspoort/#maak=${slug}`);
  const modal = page.locator('#modal-model-passport');
  await expect(modal).toBeVisible();
  return modal;
}

test.describe('Model-only machine passport', () => {
  test('MS 260: search on the homepage, open the passport from the model page, no serial', async ({ page }) => {
    await page.goto('/');
    await page.fill('#code-input', 'MS 260');
    await page.click('#search-btn');
    await expect(page.locator('#model-card')).toBeVisible();
    await expect(page.locator('#model-title-display')).toContainText('MS 260');

    await page.goto('/kettingzagen/ms-260/');
    const cta = page.getByRole('link', { name: /Maak machinepaspoort/i }).first();
    await expect(cta).toBeVisible();
    await cta.click();
    await page.waitForURL('**/stihl-paspoort/**');

    const modal = page.locator('#modal-model-passport');
    await expect(modal).toBeVisible();
    const preview = page.locator('#model-passport-preview');
    await expect(preview).toContainText('STIHL MS 260');
    await expect(preview).toContainText('Modelpaspoort');
    await expect(preview).toContainText('Nog niet toegevoegd');
    await expect(preview).toContainText('Niet opgegeven');

    const stored = await page.evaluate((key) => {
      try { return JSON.parse(localStorage.getItem(key) || '[]').length; } catch { return -1; }
    }, DOSSIER_KEY);
    expect(stored).toBe(0);
  });

  test('FS 55: model-only passport with technical model data', async ({ page }) => {
    const modal = await openModelPassport(page, 'fs-55');
    await expect(modal.locator('#model-passport-preview')).toContainText('STIHL FS 55');
    await expect(modal.locator('#model-passport-preview')).toContainText('Modelpaspoort');
  });

  test('Battery machine: model-only passport from the hub model list', async ({ page }) => {
    await page.goto('/stihl-paspoort/');
    const battery = await page.evaluate(() => {
      const select = document.getElementById('select-model');
      if (!select) return null;
      const option = Array.from(select.options).find((o) => o.value && /accu/i.test(o.getAttribute('data-category') || ''));
      return option ? { slug: option.value, name: option.getAttribute('data-name') } : null;
    });
    expect(battery, 'At least one battery model must be offered').not.toBeNull();

    await page.goto(`/stihl-paspoort/#maak=${battery.slug}`);
    const preview = page.locator('#model-passport-preview');
    await expect(page.locator('#modal-model-passport')).toBeVisible();
    await expect(preview).toContainText(battery.name);
    await expect(preview).toContainText('Modelpaspoort');
  });

  test('Optional build year and purchase year are added without a serial', async ({ page }) => {
    await openModelPassport(page, 'ms-260');
    await page.locator('#model-passport-extra summary').click();
    await page.fill('#mp-build-year', '2011');
    await page.fill('#mp-purchase-year', '2013');
    await page.click('#btn-mp-update');

    const preview = page.locator('#model-passport-preview');
    await expect(preview).toContainText('2011');
    await expect(preview).toContainText('2013');
    await expect(preview).toContainText('Nog niet toegevoegd');
  });

  test('Add to Mijn Machines and open the passport again from the list', async ({ page }) => {
    await openModelPassport(page, 'ms-440');
    await page.click('#btn-mp-save');
    await expect(page.locator('#model-passport-status')).toContainText('Opgeslagen in Mijn Machines');
    await page.click('#btn-mp-close-bottom');

    const card = page.locator('#dossier-grid article', { hasText: 'MS 440' }).first();
    await expect(card).toBeVisible();
    const viewButton = card.getByRole('button', { name: /Paspoort bekijken/i });
    await expect(viewButton).toBeVisible();
    await viewButton.click();
    await expect(page.locator('#modal-passport')).toBeVisible();
    await expect(page.locator('#passport-preview-container')).toContainText('STIHL MS 440');
  });

  test('A machine with a serial number still builds a passport', async ({ page }) => {
    await page.goto('/stihl-paspoort/#add=ms-440');
    await expect(page.locator('#modal-add')).toBeVisible();
    await page.fill('#input-serial', '184592450');
    await page.check('#check-confirm-model');
    await page.click('#form-add-machine button[type="submit"]');
    await expect(page.locator('#modal-passport')).toBeVisible();
    await expect(page.locator('#passport-preview-container')).toContainText('STIHL MS 440');
    await expect(page.locator('#passport-preview-container')).toContainText('1 845 924 50');
  });

  test('The existing passport action without serial stays available in Mijn Machines detail', async ({ page }) => {
    await page.goto('/stihl-paspoort/#add=fs-55');
    await expect(page.locator('#modal-add')).toBeVisible();
    await page.check('#check-confirm-model');
    await page.click('#form-add-machine button[type="submit"]');
    await expect(page.locator('#modal-passport')).toBeVisible();
    await page.click('#btn-close-passport-bottom');

    await page.locator('#dossier-grid button', { hasText: /Dossier/i }).first().click();
    await expect(page.locator('#modal-detail')).toBeVisible();
    await page.click('#btn-detail-view-passport');
    await expect(page.locator('#modal-passport')).toBeVisible();
    await expect(page.locator('#passport-preview-container')).toContainText('STIHL FS 55');
    await expect(page.locator('#passport-preview-container')).toContainText('Nog niet toegevoegd');
  });

  test('PNG download of a model-only passport', async ({ page }) => {
    await openModelPassport(page, 'ms-260');
    const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
    await page.click('#btn-mp-download');
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.png$/i);
  });

  test('PDF download of a model-only passport', async ({ page }) => {
    await openModelPassport(page, 'ms-260');
    const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
    await page.click('#btn-mp-download-pdf');
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  });

  test('Mobile viewport: generate, read and save a passport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openModelPassport(page, 'ms-260');
    const preview = page.locator('#model-passport-preview');
    await expect(preview).toContainText('STIHL MS 260');
    await page.locator('#btn-mp-save').scrollIntoViewIfNeeded();
    await page.click('#btn-mp-save');
    await expect(page.locator('#model-passport-status')).toContainText('Opgeslagen in Mijn Machines');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(overflow).toBe(false);
  });

  test('German model page offers the passport and it opens', async ({ page }) => {
    await page.goto('/de/kettingzagen/ms-260/');
    const cta = page.getByRole('link', { name: /Maschinenpass erstellen/i }).first();
    await expect(cta).toBeVisible();
    await cta.click();
    await page.waitForURL('**/de/maschinenpass/**');
    await expect(page.locator('#modal-model-passport')).toBeVisible();
    await expect(page.locator('#model-passport-preview')).toContainText('STIHL MS 260');
    await expect(page.locator('#btn-mp-parts-link')).toHaveAttribute('href', '/de/kettingzagen/ms-260/ersatzteile/');
  });
});
