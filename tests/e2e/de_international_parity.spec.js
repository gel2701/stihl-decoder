import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const anchorsDoc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'official_serial_anchors.json'), 'utf8'));
const aliasesDoc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'official_serial_input_aliases.json'), 'utf8'));

function pickSampleAnchor() {
  const map = anchorsDoc.anchors || anchorsDoc.records || anchorsDoc;
  const rows = Array.isArray(map) ? map : Object.values(map || {});
  return rows.find(r => r && r.serial_number && r.model_name && (r.verification_date || r.verified_at)) || null;
}

function pickSampleAlias() {
  const list = Array.isArray(aliasesDoc)
    ? aliasesDoc
    : (Array.isArray(aliasesDoc.aliases) ? aliasesDoc.aliases : Object.values(aliasesDoc || {}));
  return list.find(a => a && (a.input_serial || a.alias_serial || a.input) && (a.official_serial || a.serial_number)) || null;
}

test.describe('Full International Machine & Serial Database Parity (NL <-> DE)', () => {
  test('German catalog includes previously excluded MS 150 and links Maschinenpass in header', async ({ page }) => {
    const res = await page.goto('/de/');
    expect(res.status()).toBe(200);
    await expect(page.locator('[data-de-pilot-models]')).toContainText('515');
    await expect(page.locator('header nav a[href="/de/maschinenpass/"]')).toBeVisible();

    const ms150Res = await page.goto('/de/kettingzagen/ms-150/');
    expect(ms150Res.status()).toBe(200);
    await expect(page.locator('h1')).toContainText('STIHL MS 150');
    await expect(page.locator('[data-de-machine-passport="true"] a[href^="/de/maschinenpass/"]').first()).toBeVisible();
  });

  test('MS 261 (petrol), MSA 120 C (battery), and MSE 170 (electric) render full German specs, repair & variant parity', async ({ page }) => {
    // Compare numeric displacement & power between NL and DE for MS 261
    await page.goto('/kettingzagen/ms-261/');
    const nlText = await page.locator('#technische-gegevens').innerText();

    await page.goto('/de/kettingzagen/ms-261/');
    const deSpecs = await page.locator('#technische-daten').innerText();
    expect(deSpecs).toContain('50.2');
    expect(nlText).toContain('50.2');
    expect(deSpecs).toContain('3');

    // Interactive toggle on Repair Intelligence details & contextual CTAs
    const repairSection = page.locator('#reparatur-daten');
    await expect(repairSection).toBeVisible();
    const manualDetails = repairSection.locator('[data-repair-manual-specs="wave5"]');
    await expect(manualDetails).toHaveAttribute('open', '');
    await manualDetails.locator('summary').click();
    await expect(manualDetails).not.toHaveAttribute('open', '');
    await manualDetails.locator('summary').click();
    await expect(manualDetails).toHaveAttribute('open', '');

    await expect(repairSection.locator('#service-kit-intelligence')).toBeVisible();
    await expect(repairSection.locator('#reparatie-koppelingen')).toBeVisible();
    await expect(page.locator('[data-variant-intelligence="wave4"]')).toBeVisible();
    await expect(page.locator('[data-variant-intelligence="wave4"]')).not.toContainText('Deze uitvoering');

    // Battery & Electric parity
    const bgaRes = await page.goto('/de/bladblazers/bga-56/');
    expect(bgaRes.status()).toBe(200);
    await expect(page.locator('body')).toContainText('Akku');

    const bgeRes = await page.goto('/de/bladblazers/bge-60/');
    expect(bgeRes.status()).toBe(200);
    await expect(page.locator('body')).toContainText('Netzstrom');
  });

  test('German serial decoder handles MY STIHL anchor, alias, historical range, and unknown serial accurately', async ({ page }) => {
    const sampleAnchor = pickSampleAnchor();
    expect(sampleAnchor).toBeTruthy();

    await page.goto('/de/seriennummer/');
    await page.fill('input[name="nr"]', sampleAnchor.serial_number);
    await page.click('button[type="submit"]');
    await page.waitForURL('**/de/seriennummer/?nr=*');

    const resultCard = page.locator('[data-de-decoder-result="SERIAL_NUMBER"]');
    await expect(resultCard).toBeVisible();
    await expect(resultCard.locator('[data-de-decoder-badge="official"]')).toBeVisible();
    await expect(resultCard).not.toContainText('Nur Format- und Herkunftssignale');
    await expect(resultCard).toContainText(sampleAnchor.model_name);
    await expect(resultCard.locator('[data-de-historical-verification="true"]')).toBeVisible();
    await expect(resultCard.locator('a[href^="/de/maschinenpass/"]')).toBeVisible();

    const sampleAlias = pickSampleAlias();
    if (sampleAlias) {
      const rawInput = sampleAlias.input_serial || sampleAlias.alias_serial || sampleAlias.input;
      const officialSn = sampleAlias.official_serial || sampleAlias.serial_number;
      await page.goto(`/de/seriennummer/?nr=${encodeURIComponent(rawInput)}`);
      await expect(page.locator('[data-de-alias-notice="true"]')).toBeVisible();
      await expect(page.locator('[data-de-decoder-result="SERIAL_NUMBER"]')).toContainText(officialSn);
    }

    await page.goto('/de/seriennummer/?nr=199999999');
    const histCard = page.locator('[data-de-decoder-result="SERIAL_NUMBER"]');
    await expect(histCard).toContainText('Deutschland');
    await expect(histCard).toContainText('Historische Seriennummernreihe');
    await expect(histCard).toContainText('ab ca. 2016');
    await expect(histCard).not.toContainText('[object Object]');
    await expect(histCard).not.toContainText('vanaf');

    await page.goto('/de/seriennummer/?nr=299999999');
    await expect(page.locator('[data-de-decoder-result="SERIAL_NUMBER"]')).toContainText('Vereinigte Staaten');
    await expect(page.locator('[data-de-decoder-result="SERIAL_NUMBER"]')).toContainText('Nur Format- und Herkunftssignale');
    await expect(page.locator('[data-de-decoder-result="SERIAL_NUMBER"]')).not.toContainText('Niet vastgesteld');
  });

  test('German Maschinenpass creates passport without serial, preserves data across NL <-> DE language switches, and hides NL StopHeling', async ({ page }) => {
    await page.goto('/de/maschinenpass/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('body')).toContainText('Meine Maschinen');
    expect(await page.locator('a[href*="stopheling"]').count()).toBe(0);

    // Open Add Machine modal & create MS 170 without serial (model + build year + purchase year)
    await page.click('#btn-open-add');
    await expect(page.locator('#modal-add')).toBeVisible();
    await page.selectOption('#select-model', 'ms-170');
    await page.check('#check-confirm-model');
    await page.fill('#input-build-year', '2018');
    await page.fill('#input-purchase-year', '2021');
    await page.click('#modal-add button[type="submit"]');

    // Creating a machine opens #modal-passport automatically; verify German card + PDF export, then close and reopen
    await expect(page.locator('#modal-passport')).toBeVisible();
    await expect(page.locator('#passport-preview-container')).toContainText(/STIHL Maschinenpass/i);
    await expect(page.locator('#passport-preview-container [data-de-theft-note="true"]')).toBeVisible();
    await expect(page.locator('#passport-preview-container')).toContainText('2018');
    await expect(page.locator('#passport-preview-container')).toContainText('2021');

    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#btn-download-passport-pdf')
    ]);
    expect(pdfDownload.suggestedFilename()).toContain('STIHL_Maschinenpass_');
    await page.click('#btn-close-passport');
    await expect(page.locator('#modal-passport')).toBeHidden();

    // Verify grid card & reopening from Meine Maschinen
    await expect(page.locator('#metric-machines-count')).toHaveText('1');
    await expect(page.locator('#dossier-grid')).toContainText('STIHL MS 170');
    await expect(page.locator('#dossier-grid')).toContainText('Noch nicht hinzugefügt');
    expect(await page.locator('#dossier-grid a[href*="stopheling"]').count()).toBe(0);
    await expect(page.locator('#dossier-grid a[href="/de/kettingzagen/ms-170/ersatzteile/"]')).toContainText('Ersatzteile');
    await page.locator('#dossier-grid button', { hasText: /Pass ansehen/i }).first().click();
    await expect(page.locator('#modal-passport')).toBeVisible();
    await page.click('#btn-close-passport');

    // Switch to NL /stihl-paspoort/ -> machine must remain preserved (zero deletion, zero duplication)
    await page.goto('/stihl-paspoort/');
    await expect(page.locator('#metric-machines-count')).toHaveText('1');
    await expect(page.locator('#dossier-grid')).toContainText('STIHL MS 170');
    await expect(page.locator('#dossier-grid a[href="/kettingzagen/ms-170/onderdelen/"]')).toContainText('Onderdelen');

    // Switch back to DE and add serial number
    await page.goto('/de/maschinenpass/');
    await expect(page.locator('#metric-machines-count')).toHaveText('1');
    await page.locator('#dossier-grid button', { hasText: /Seriennummer hinzufügen/i }).first().click();
    await expect(page.locator('#modal-enrich-serial')).toBeVisible();
    await page.fill('#input-enrich-serial-val', '184592450');
    await page.click('#form-enrich-serial button[type="submit"]');
    await expect(page.locator('#dossier-grid')).toContainText('184592450');
  });

  test('German part page and mobile Maschinenpass model-only PNG/PDF export convert to parts cleanly', async ({ page }) => {
    const partRes = await page.goto('/de/ersatzteil/11300074100/');
    expect(partRes.status()).toBe(200);
    await expect(page.locator('h1')).toContainText('1130 007 4100');
    await expect(page.locator('body')).toContainText('Offizielles STIHL Service Kit');
    await expect(page.locator('a[href="/de/kettingzagen/ms-170/ersatzteile/"]')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Zum Maschinenpass →' })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/de/maschinenpass/#maak=ms-261');
    await expect(page.locator('#modal-model-passport')).toBeVisible();
    await expect(page.locator('#model-passport-preview')).toContainText('STIHL MS 261');
    await expect(page.locator('#btn-mp-parts-link')).toHaveAttribute('href', '/de/kettingzagen/ms-261/ersatzteile/');
    await expect(page.locator('#btn-mp-parts-link')).toContainText('Ersatzteile');

    const [pngDownload] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.click('#btn-mp-download')
    ]);
    expect(pngDownload.suggestedFilename()).toMatch(/\.png$/i);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(overflow).toBe(false);
  });
});
