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

test('Desktop: Ambiguous MS 260 dual revisions, evidence separation, and newly enriched BG 86 specs', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const reject = page.locator('#cookie-reject-btn');
  if (await reject.isVisible()) await reject.click();

  // 1. Ambiguous MS 260 must show BOTH documented revisions (48.7 cc / 2.4 kW and 50.2 cc / 2.6 kW)
  await page.locator('#code-input').fill('MS 260');
  await page.locator('#search-btn').click();
  await expect(page.locator('#model-card')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#model-revision-box')).toBeVisible();
  await expect(page.locator('#model-revision-box')).toContainText('48,7 cm³');
  await expect(page.locator('#model-revision-box')).toContainText('2,4 kW');
  await expect(page.locator('#model-revision-box')).toContainText('50,2 cm³');
  await expect(page.locator('#model-revision-box')).toContainText('2,6 kW');

  // 2. 161441572 cleanly distinguishes imported MY STIHL & derived factory code
  await page.locator('#code-input').fill('161441572');
  await page.locator('#search-btn').click();
  await expect(page.locator('#result-card')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#res-country')).toContainText('afgeleid van fabriekscode');
  await expect(page.locator('#serial-specs-badge')).toContainText('Geïmporteerd MY STIHL-bewijs');
  await expect(page.locator('#serial-specs-badge')).toContainText('2026-11-30');

  // 3. Newly enriched model page (/bladblazers/bg-86/) displays recovered official specs
  await page.goto('/bladblazers/bg-86/');
  await expect(page.locator('#technische-gegevens')).toContainText('27.2 cc');
  await expect(page.locator('#technische-gegevens')).toContainText('0.8 kW');

  // 4. Canonical /kettingzagen/ms-260/ page displays dual-revision ambiguity block
  await page.goto('/kettingzagen/ms-260/');
  await expect(page.locator('#technische-gegevens')).toContainText('48,7 cm³');
  await expect(page.locator('#technische-gegevens')).toContainText('50,2 cm³');

  // 5. Wave 2 newly enriched battery, electric, historic chainsaw & dual-gen models render cleanly
  await page.goto('/kettingzagen/msa-120/');
  await expect(page.locator('#technische-gegevens')).toContainText('36 V');
  await expect(page.locator('#technische-gegevens')).toContainText('2.3 kg');

  await page.goto('/heggenscharen/hse-81/');
  await expect(page.locator('#technische-gegevens')).toContainText('230 V');
  await expect(page.locator('#technische-gegevens')).toContainText('0.65 kW');

  await page.goto('/kettingzagen/051/');
  await expect(page.locator('#technische-gegevens')).toContainText('89 cc');

  await page.goto('/kettingzagen/ms-400/');
  await expect(page.locator('#technische-gegevens')).toContainText('66,8 cm³');
  await expect(page.locator('#technische-gegevens')).toContainText('62,6 cm³');

  // 6. Wave 3 source classification honesty & newly recovered models
  await page.goto('/kettingzagen/051/');
  await expect(page.locator('#technische-gegevens')).toContainText('89 cc');
  await expect(page.locator('#technische-gegevens')).toContainText('Onafhankelijk historisch archief');
  await expect(page.locator('#bron-status')).toContainText('AcresInternet');

  await page.goto('/kettingzagen/ms-380/');
  await expect(page.locator('#technische-gegevens')).toContainText('72.2 cc');
  await expect(page.locator('#technische-gegevens')).toContainText('3.9 kW');
  await expect(page.locator('#bron-status')).toContainText('extern');

  await page.goto('/bosmaaiers/fs-311/');
  await expect(page.locator('#technische-gegevens')).toContainText('36.3 cc');
  await expect(page.locator('#technische-gegevens')).toContainText('1.4 kW');

  await page.goto('/heggenscharen/hs-202/');
  await expect(page.locator('h1')).toContainText('HS 202');

  // 7. Wave 4 Repair & Variant Intelligence on model pages
  await page.goto('/kettingzagen/ms-260/');
  await expect(page.locator('[data-repair-intelligence="wave4"]')).toContainText('30 Nm');
  await expect(page.locator('[data-variant-intelligence="wave4"]')).toContainText('MS 260');

  // 8. Wave 5 Repair-to-Parts, 2-MIX Variant Accuracy & Newly Recovered Models
  await expect(page.locator('[data-repair-to-parts="wave5"]')).toBeVisible();
  await expect(page.locator('[data-repair-to-parts="wave5"] a[href*="/onderdeelnummer/"]').first()).toBeVisible();
  await page.goto('/bosmaaiers/fs-55/');
  await expect(page.locator('h1')).toContainText('FS 55');
  await expect(page.locator('[data-variant-intelligence="wave4"]')).toContainText('2-MIX:');
  await expect(page.locator('[data-variant-intelligence="wave4"]')).toContainText('géén M-Tronic');
  await expect(page.locator('[data-variant-intelligence="wave4"]')).not.toContainText('M-Tronic:');
  await page.goto('/bladblazers/br-500/');
  await expect(page.locator('#technische-gegevens')).toContainText('64.8');

  // 9. Wave 6 Commercial Acceleration, Consolidation, Dutch Localization & Consent Telemetry
  await page.goto('/kettingzagen/ms-261/');
  await expect(page.locator('[data-service-kit-intelligence="wave6"]')).toBeVisible();
  await expect(page.locator('[data-service-kit-intelligence="wave6"]')).toContainText('Service Kit 11');

  await page.goto('/onderdeelnummer/11231201612/');
  await expect(page.locator('h1')).toContainText('1123 120 1612');
  await expect(page.locator('body')).toContainText('Luchtfilter');
  await expect(page.locator('body')).toContainText('Koop bij Amazon');
  await expect(page.locator('body')).toContainText('Origineel STIHL');
  await expect(page.locator('body')).not.toContainText('B0DPKJSV2N');

  await page.goto('/onderdeelnummer/11231201613/');
  await expect(page.locator('body')).toContainText('Koop bij Amazon');
  await expect(page.locator('body')).toContainText('Origineel STIHL');
  await expect(page.locator('body')).toContainText('Aftermarket');
  await expect(page.locator('body')).not.toContainText('Bekijk passend alternatief');
  await expect(page.locator('body')).not.toContainText('B0DPCHJ2TD');

  await page.goto('/de/modelle/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.locator('body')).not.toContainText('Bekijk op Amazon');
  await expect(page.locator('body')).not.toContainText('Koop bij Amazon');

  // Cookie consent granted -> handleAffiliateClick emits revenue_status OUTBOUND_CLICK_UNCONFIRMED without PII.
  // Playwright is inherently automated (WebDriver flag + HeadlessChrome UA), and the
  // production click handler intentionally suppresses GA events for automated traffic.
  // Present human browser signals for this consent-event check so the human path is exercised.
  await page.addInitScript(() => {
    try {
      Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
      Object.defineProperty(navigator, 'userAgent', {
        get: () => 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        configurable: true
      });
    } catch {}
  });
  await page.goto('/onderdeelnummer/11231201612/');
  await page.evaluate(() => {
    window.__capturedGtag = [];
    window.gtag = (...args) => window.__capturedGtag.push(args);
    localStorage.setItem('stihl_cookie_consent', 'granted');
    if (typeof window.initGoogleAnalytics === 'function') window.initGoogleAnalytics();
  });
  const payload = await page.evaluate(() => {
    window.__capturedGtag = [];
    const link = document.querySelector('a[data-provider="amazon"][data-offer-position]');
    if (!link) return null;
    const position = Number(link.getAttribute('data-offer-position'));
    link.addEventListener('click', (e) => e.preventDefault());
    link.click();
    return { events: window.__capturedGtag, position };
  });
  expect(payload && Array.isArray(payload.events) && payload.events.length > 0).toBeTruthy();
  const clickEvt = payload.events.find((args) => args[0] === 'event' && args[1] === 'affiliate_click');
  expect(clickEvt).toBeTruthy();
  expect(clickEvt[2].revenue_status).toBe('OUTBOUND_CLICK_UNCONFIRMED');
  expect(clickEvt[2].offer_position).toBe(payload.position);
  expect(clickEvt[2].offer_position).toBeGreaterThanOrEqual(1);
});
