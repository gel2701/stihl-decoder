import { test, expect } from '@playwright/test';
import { attachIntegrityGates } from './e2e-gates.js';

test.describe('Critical Homepage User Journeys', () => {

  test('A. Homepage laadt met HTTP 200, zonder errors en met kerncontrols', async ({ page }) => {
    const gates = await attachIntegrityGates(page);

    const response = await page.goto('/');
    expect(response?.status()).toBe(200);

    const input = page.locator('#code-input');
    const btn = page.locator('#search-btn');

    await expect(input).toBeVisible();
    await expect(btn).toBeVisible();
    await expect(btn).toHaveText(/Zoeken|Analyseer/);
    expect(await page.locator('script[src*="cdn.tailwindcss.com"]').count()).toBe(0);
    await expect(page.locator('link[rel="stylesheet"][href^="/css/tailwind.css"]')).toHaveCount(1);
    const modelRequests = [];
    page.on('request', request => {
      if (request.url().includes('/api/models')) modelRequests.push(request.url());
    });
    await page.reload();
    await page.waitForTimeout(300);
    expect(modelRequests).toHaveLength(0);

    // Wait a brief moment to ensure all async browser modules load completely
    await page.waitForTimeout(500);
    gates.assertClean('Homepage Load');
  });

  test('B. Serienummer analyse via klik op Analyseer toont resultaatkaart', async ({ page }) => {
    const gates = await attachIntegrityGates(page);
    await page.goto('/');

    const input = page.locator('#code-input');
    const btn = page.locator('#search-btn');
    const resultCard = page.locator('#result-card');
    const serialDisplay = page.locator('#res-serial-display');
    const modelDisplay = page.locator('#res-model');

    await input.fill('163118080');
    await btn.click();

    await expect(resultCard).toBeVisible({ timeout: 5000 });
    await expect(serialDisplay).toContainText('163118080'.replace(/(\d)(\d{3})(\d{3})(\d{2})/, '$1 $2 $3 $4'));
    await expect(modelDisplay).toContainText('MS 440-Z');

    gates.assertClean('Serial Click Journey');
  });

  test('C. Serienummer analyse via Enter-toets levert hetzelfde resultaat', async ({ page }) => {
    const gates = await attachIntegrityGates(page);
    await page.goto('/');

    const input = page.locator('#code-input');
    const resultCard = page.locator('#result-card');
    const serialDisplay = page.locator('#res-serial-display');
    const modelDisplay = page.locator('#res-model');

    await input.fill('163118080');
    await input.press('Enter');

    await expect(resultCard).toBeVisible({ timeout: 5000 });
    await expect(serialDisplay).toContainText('1 631 180 80');
    await expect(modelDisplay).toContainText('MS 440-Z');

    gates.assertClean('Serial Enter Journey');
  });

  test('D. Modelnaam analyse toont modelkaart met correcte specificaties', async ({ page }) => {
    const gates = await attachIntegrityGates(page);
    await page.goto('/');

    const input = page.locator('#code-input');
    const btn = page.locator('#search-btn');
    const modelCard = page.locator('#model-card');
    const modelTitle = page.locator('#model-title-display');
    const fuelDisplay = page.locator('#model-card-fuel');

    await input.fill('MS 261 C-M');
    await btn.click();

    await expect(modelCard).toBeVisible({ timeout: 5000 });
    await expect(modelTitle).toContainText('MS 261 C-M');
    await expect(fuelDisplay).toContainText('Benzine');

    gates.assertClean('Model Search Journey');
  });

  test('E. Onderdeelnummer analyse toont waarschuwingskaart en modelgroep', async ({ page }) => {
    const gates = await attachIntegrityGates(page);
    await page.goto('/');

    const input = page.locator('#code-input');
    const btn = page.locator('#search-btn');
    const warningCard = page.locator('#warning-card');
    const partNoDisplay = page.locator('#warn-part-no');
    const modelGroupDisplay = page.locator('#warn-model-group');

    await input.fill('11210210800');
    await btn.click();

    await expect(warningCard).toBeVisible({ timeout: 5000 });
    await expect(partNoDisplay).toContainText('1121 021 0800');
    await expect(modelGroupDisplay).toContainText(/MS 260 \/ 026.*familie/);

    gates.assertClean('Part Number Journey');
  });

  test('F. Model-only paspoort flow is direct zichtbaar en opslaan zonder serienummer werkt', async ({ page }) => {
    const gates = await attachIntegrityGates(page);
    await page.goto('/');

    const input = page.locator('#code-input');
    const btn = page.locator('#search-btn');
    const modelCard = page.locator('#model-card');
    const passportBtn = page.locator('#model-card-passport-btn');

    await input.fill('MS 210');
    await btn.click();

    await expect(modelCard).toBeVisible({ timeout: 5000 });
    await expect(passportBtn).toBeVisible();
    await expect(passportBtn).toContainText('Maak machinepaspoort');
    await expect(modelCard).toContainText('Machinepaspoort');

    // The passport is generated straight away. No dossier, serial or confirm step.
    await passportBtn.click();
    await page.waitForURL('**/stihl-paspoort/**');
    const passportModal = page.locator('#modal-model-passport');
    await expect(passportModal).toBeVisible();
    await expect(page.locator('#model-passport-preview')).toContainText('STIHL MS 210');
    await expect(page.locator('#model-passport-preview')).toContainText('Nog niet toegevoegd');
    const storedBeforeSave = await page.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('stihl_machine_dossiers_v2') || '[]').length; } catch { return -1; }
    });
    expect(storedBeforeSave).toBe(0);

    // Saving is a separate action and ends with a visible passport link in the list.
    await page.locator('#btn-mp-save').click();
    await expect(page.locator('#model-passport-status')).toContainText('Opgeslagen in Mijn Machines');
    await page.locator('#btn-mp-close-bottom').click();
    await expect(page.locator('#dossier-grid')).toContainText('MS 210');
    await expect(page.locator('#dossier-grid button', { hasText: 'Paspoort bekijken' }).first()).toBeVisible();

    gates.assertClean('Model-Only Passport Creation Journey');
  });

  test('F2. Mobiel machinepaspoort op homepage blijft scrollbaar en opslaan bereikbaar', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    await page.goto('/');

    const rejectCookies = page.locator('#cookie-reject-btn');
    if (await rejectCookies.isVisible()) await rejectCookies.click();

    await page.locator('#code-input').fill('MS 260');
    await page.locator('#search-btn').click();
    await expect(page.locator('#model-card-passport-btn')).toBeVisible();
    await page.locator('#model-card-passport-btn').click();
    await page.waitForURL('**/stihl-paspoort/**');

    const modal = page.locator('#modal-model-passport');
    const preview = page.locator('#model-passport-preview');
    const saveButton = page.locator('#btn-mp-save');
    await expect(modal).toBeVisible();
    await expect(preview).toBeVisible();
    await expect(preview).toContainText('STIHL MS 260');

    await saveButton.scrollIntoViewIfNeeded();
    await expect(saveButton).toBeInViewport();
    await saveButton.click();
    await expect(page.locator('#model-passport-status')).toContainText('Opgeslagen in Mijn Machines');
    await page.locator('#btn-mp-close-bottom').click();
    await expect(page.locator('#dossier-grid')).toContainText('MS 260');
  });

  test('F3. Een officieel herkend serienummer downloadt direct een PNG zonder StopHeling of formulier', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await page.goto('/');
    const reject = page.locator('#cookie-reject-btn');
    if (await reject.isVisible()) await reject.click();

    await page.locator('#code-input').fill('161441572');
    await page.locator('#search-btn').click();
    await expect(page.locator('#result-card')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#res-model')).toContainText('MS 260 C-B');
    const downloadButton = page.locator('#res-download-passport-btn');
    await expect(downloadButton).toBeVisible();
    await expect(page.locator('#res-show-serial-on-passport')).not.toBeChecked();
    await expect(page.locator('#save-dossier-modal')).toBeHidden();

    const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
    await downloadButton.click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^STIHL_Machinepaspoort_.*\.png$/);
    await expect(page.locator('#save-dossier-modal')).toBeHidden();
    // Not completing a theft check or filling an extra form is intentional.
    await expect(page.locator('#stopheling-user-checkbox')).not.toBeChecked();
  });

  test('G. Fase 3: Directe onderdelensectie toont direct bruikbare onderdelen voor gevonden model', async ({ page }) => {
    const gates = await attachIntegrityGates(page);
    await page.goto('/');

    const input = page.locator('#code-input');
    const btn = page.locator('#search-btn');
    const directPartsSection = page.locator('#model-direct-parts-section');
    const directPartsTitle = page.locator('#model-direct-parts-title-model');
    const directPartsGrid = page.locator('#model-direct-parts-grid');
    const allPartsBtn = page.locator('#model-direct-parts-all-btn');

    await input.fill('MS 260');
    await btn.click();

    await expect(directPartsSection).toBeVisible({ timeout: 5000 });
    await expect(directPartsTitle).toContainText('MS 260');
    await expect(directPartsGrid).toBeVisible();

    // Must show compact parts cards
    const cards = directPartsGrid.locator('> div');
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(4);

    // Check first card details
    const firstCard = cards.first();
    await expect(firstCard).toContainText('Bevestigde compatibiliteit');
    await expect(firstCard).not.toContainText('Gegarandeerd passend');
    await expect(firstCard.locator('a[href^="/onderdeelnummer/"]')).toBeVisible();

    // Bottom CTA: Bekijk alle onderdelen voor MS 260
    await expect(allPartsBtn).toBeVisible();
    await expect(allPartsBtn).toHaveAttribute('href', '/kettingzagen/ms-260/onderdelen/');

    gates.assertClean('Phase 3 Direct Parts Journey');
  });

  test('H. Machinepaspoort is direct zichtbaar en de PNG-export werkt zonder serienummer', async ({ page }) => {
    const gates = await attachIntegrityGates(page);

    // Deterministic QR image so the canvas export never depends on a third party
    const qrPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.context().route(/api\.qrserver\.com/, route => route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: qrPng
    }));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    const passportCard = page.locator('#tab-intent-passport');
    await expect(passportCard).toBeVisible();
    await expect(passportCard).toContainText('Gratis STIHL Machinepaspoort');
    await expect(passportCard).toContainText('Ook zonder serienummer');
    await expect(passportCard).toContainText('Maak gratis Machinepaspoort');
    await expect(passportCard).toHaveAttribute('href', '/stihl-paspoort/#nieuw');
    await expect(page.locator('#tab-intent-partno')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(passportCard).toBeVisible();
    await expect(passportCard).toContainText('Maak gratis Machinepaspoort');

    // Complete the real consent flow before interacting with the passport form.
    // Rejecting optional analytics must never prevent creating or downloading a passport.
    const rejectCookies = page.locator('#cookie-reject-btn');
    if (await rejectCookies.isVisible()) {
      await rejectCookies.click();
      await expect(page.locator('#cookie-consent-banner')).toBeHidden();
    }

    await passportCard.click();
    await page.waitForURL('**/stihl-paspoort/**');
    await expect(page.locator('#btn-open-create-modal')).toBeVisible();
    await expect(page.locator('#modal-add')).toBeVisible();

    await page.selectOption('#select-model', 'ms-440');
    await page.check('#check-confirm-model');
    await page.click('#form-add-machine button[type="submit"]');
    // Saving ends with the passport directly on screen; close it to reach the list.
    await page.click('#btn-close-passport-bottom');
    await expect(page.locator('#modal-passport')).toBeHidden();

    const passportBtn = page.locator('#dossier-grid button', { hasText: 'Paspoort bekijken' }).first();
    await expect(passportBtn).toBeVisible();
    await passportBtn.click();

    await expect(page.locator('#modal-passport')).toBeVisible();
    await expect(page.locator('#passport-preview-container')).toContainText('Nog niet toegevoegd');
    await expect(page.locator('#check-show-serial-export')).not.toBeChecked();

    const downloadPromise = page.waitForEvent('download', { timeout: 20000 });
    await page.click('#btn-download-passport');
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^STIHL_Machinepaspoort_ms-440_\d{4}-\d{2}-\d{2}\.png$/);

    gates.assertClean('Phase 79 Passport Journey');
  });

  test('I. Phase 81.2: Directe onderdelenresultaten direct onder zoekveld (desktop, mobiel, Enter, laadstatus)', async ({ page }) => {
    const gates = await attachIntegrityGates(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    const input = page.locator('#code-input');
    const loadingState = page.locator('#decode-loading-state');
    const directPartsSection = page.locator('#model-direct-parts-section');
    const directPartsHeading = page.locator('#model-direct-parts-heading');
    const specsDetails = page.locator('#model-specs-details');
    const allPartsBtn = page.locator('#model-direct-parts-all-btn');

    // Simulate slow /api/decode on first request to verify immediate loading indicator
    let delayedOnce = false;
    await page.route('**/api/decode?*', async (route) => {
      if (!delayedOnce) {
        delayedOnce = true;
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      await route.continue();
    });

    await input.fill('MS 261');
    await input.press('Enter');

    await expect(loadingState).toBeVisible({ timeout: 2000 });
    await expect(directPartsSection).toBeVisible({ timeout: 5000 });
    await expect(loadingState).toBeHidden();

    // Direct parts heading shows model & receives accessible keyboard focus
    await expect(directPartsHeading).toContainText('Onderdelen voor STIHL MS 261');
    await expect(directPartsHeading).toBeFocused();

    // Collapsible specs start collapsed and sit BELOW direct parts
    await expect(specsDetails).toBeVisible();
    const isSpecsOpen = await specsDetails.evaluate((el) => el.open);
    expect(isSpecsOpen).toBe(false);

    const partsBox = await directPartsSection.boundingBox();
    const specsBox = await specsDetails.boundingBox();
    expect(partsBox).not.toBeNull();
    expect(specsBox).not.toBeNull();
    expect(partsBox.y).toBeLessThan(specsBox.y);

    // Expanding specs works
    await specsDetails.locator('summary').click();
    expect(await specsDetails.evaluate((el) => el.open)).toBe(true);

    // All parts CTA points to MS 261 parts page
    await expect(allPartsBtn).toBeVisible();
    await expect(allPartsBtn).toContainText('Bekijk alle onderdelen voor MS 261');
    await expect(allPartsBtn).toHaveAttribute('href', '/kettingzagen/ms-261/onderdelen/');

    // Consecutive search on mobile viewport
    await page.setViewportSize({ width: 390, height: 844 });
    await input.fill('FS 55');
    await page.locator('#search-btn').click();

    await expect(directPartsHeading).toContainText('Onderdelen voor STIHL FS 55', { timeout: 5000 });
    expect(await specsDetails.evaluate((el) => el.open)).toBe(false);

    // Unknown query shows clear empty state
    await input.fill('ONBEKEND_MODEL_XYZ_999');
    await page.locator('#search-btn').click();
    await expect(page.locator('#empty-state')).toBeVisible({ timeout: 5000 });

    gates.assertClean('Phase 81.2 Homepage Direct Parts UX Journey');
  });

});
