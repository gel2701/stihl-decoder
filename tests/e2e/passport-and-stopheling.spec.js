import { test, expect } from '@playwright/test';

async function runPassportAndStopHelingFlow(page, viewport, testInfo) {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => {
    window.__copiedClipboardText = null;
    try {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => { window.__copiedClipboardText = text; }
        },
        configurable: true
      });
    } catch {}
  });
  await page.goto('/');

  const reject = page.locator('#cookie-reject-btn');
  if (await reject.isVisible()) await reject.click();

  // 1. Decode mandatory regression serial 161441572
  await page.locator('#code-input').fill('161441572');
  await page.locator('#search-btn').click();
  await expect(page.locator('#result-card')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#res-model')).toContainText('MS 260 C-B');
  await expect(page.locator('#res-fuel-type')).toContainText('Benzine (2-takt)');
  await expect(page.locator('#res-series-chip')).toContainText('1121');
  await expect(page.locator('#spec-disp')).toContainText('50.2 cc');
  await expect(page.locator('#spec-power')).toContainText('2.6 kW');

  // 2. StopHeling Direct Action on search result
  const stopBtn = page.locator('#res-check-stopheling-btn');
  await expect(stopBtn).toBeVisible();
  await expect(stopBtn).toHaveAttribute('href', 'https://www.stopheling.nl/');
  await expect(stopBtn).toHaveAttribute('target', '_blank');
  await expect(stopBtn).toContainText('Controleer nu via StopHeling');

  // Copy clean serial without spaces
  const copyBtn = page.locator('#res-copy-serial-btn');
  await expect(copyBtn).toBeVisible();
  await copyBtn.click();
  const copied = await page.evaluate(() => window.__copiedClipboardText);
  expect(copied).toBe('161441572');

  // Clicking StopHeling toggles label without altering evidence checkbox
  await stopBtn.evaluate((el) => el.addEventListener('click', (e) => e.preventDefault()));
  await stopBtn.click();
  await expect(stopBtn).toContainText('Opnieuw controleren');
  await expect(page.locator('#stopheling-user-checkbox')).not.toBeChecked();

  // 3. Save to Mijn Machines and inspect Digital Machine Passport on /stihl-paspoort/
  await page.locator('#res-save-dossier-btn').click();
  await expect(page.locator('#save-dossier-modal')).toBeVisible();
  await page.locator('#modal-dossier-save-btn').click();
  await expect(page.locator('#toast-notification')).toContainText('Machinepaspoort aangemaakt');

  await page.goto('/stihl-paspoort/');
  await expect(page.locator('#dossier-grid')).toContainText('MS 260');
  await expect(page.locator('#dossier-grid')).toContainText('Benzine (2-takt)');
  await expect(page.locator('#dossier-grid')).toContainText('Controleer nu via StopHeling');

  // Verify StopHeling Direct Action on Mijn Machines card
  const listStopLink = page.locator('#dossier-grid a', { hasText: 'Controleer nu via StopHeling' }).first();
  await expect(listStopLink).toHaveAttribute('href', 'https://www.stopheling.nl/');
  await listStopLink.evaluate((el) => el.addEventListener('click', (e) => e.preventDefault()));
  await listStopLink.click();
  await expect(page.locator('#dossier-grid a', { hasText: 'Opnieuw controleren' }).first()).toBeVisible();

  await page.locator('#dossier-grid button', { hasText: 'Paspoort bekijken' }).first().click();
  const passportModal = page.locator('#modal-passport');
  await expect(passportModal).toBeVisible({ timeout: 5000 });
  const passportCard = page.locator('#stihl-passport-card');
  await expect(passportCard).toContainText('MS 260 C-B');
  await expect(passportCard).toContainText('Benzine (2-takt)');
  await expect(passportCard).toContainText('Duitsland (Waiblingen)');
  await expect(passportCard).toContainText('50.2 cc');
  await expect(passportCard).toContainText('2.6 kW');
  await expect(passportCard).toContainText('0458-172-0121-A');
  await expect(passportCard).not.toContainText('ms260_body');
  await expect(passportCard).toContainText('Serie 1121');
  await expect(passportCard).toContainText('https://www.stopheling.nl/');
  await expect(passportCard.locator('text=Aandrijvingstype').locator('..')).not.toContainText('Niet vastgesteld');

  const screenshotTag = viewport.width >= 1000 ? 'desktop' : 'mobile';
  await passportModal.screenshot({
    path: testInfo.outputPath(`corrected_machine_passport_${screenshotTag}.png`)
  });

  const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
  await page.locator('#btn-download-passport').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^STIHL_Machinepaspoort_ms-260(?:-c-b)?_.*\.png$/);
  await download.saveAs(testInfo.outputPath(`exported_passport_${screenshotTag}.png`));
}

test('Desktop: 161441572 MS 260 C-B specs, Mijn Machines passport & StopHeling direct action', async ({ page }, testInfo) => {
  await runPassportAndStopHelingFlow(page, { width: 1440, height: 900 }, testInfo);
});

test('Mobile: 161441572 MS 260 C-B specs, Mijn Machines passport & StopHeling direct action', async ({ page }, testInfo) => {
  await runPassportAndStopHelingFlow(page, { width: 390, height: 844 }, testInfo);
});
