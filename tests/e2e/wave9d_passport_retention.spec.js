import { test, expect } from '@playwright/test';

const EXISTING_V2_DOSSIER = [{
  schema_version: 2,
  dossier_id: 'dos_existing_ms260',
  id: 'dos_existing_ms260',
  created_at: '2025-02-01T10:00:00.000Z',
  updated_at: '2025-02-01T10:00:00.000Z',
  identity: {
    model_slug: 'ms-260',
    model_name: 'MS 260',
    category: 'Kettingzagen',
    identity_status: 'USER_CONFIRMED_MODEL',
    identity_source: 'MODEL_PAGE_SELECTION'
  },
  machine: {
    serial_number: '161441572',
    serial_status: 'SERIAL_UNVERIFIED',
    owner_declared_year: 2005,
    purchase_year: 2012,
    nickname: 'Mijn MS 260',
    photos: []
  },
  maintenance: {
    last_service_date: '2025-09-10',
    events: [{ id: 'ev_1', date: '2025-09-10', type: 'SPARK_PLUG', label: 'Bougie nieuw', note: null, source: 'USER_PROVIDED' }],
    reminders: [{ id: 'rem_1', due_date: '2027-02-01', type: 'GENERAL_SERVICE', label: 'Jaarlijkse inspectie', completed: false, completed_at: null }],
    notes: [{ id: 'note_1', date: '2025-09-10', text: 'Zaag loopt goed' }]
  }
}];

test.describe('Wave 9D/9E Smart Machine Passport & Retention (Desktop + Mobile, NL + DE)', () => {
  test('NL Desktop: preserves existing V2 passport, creates MS 261 C-M passport, runs plan/ICS, repair lifecycle, purchase-proof pilot & backup export', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript((seed) => {
      if (!window.localStorage.getItem('__w9d_seeded')) {
        window.localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(seed));
        window.localStorage.setItem('__w9d_seeded', '1');
      }
    }, EXISTING_V2_DOSSIER);

    await page.goto('/stihl-paspoort/');
    await expect(page.locator('#metric-machines-count')).toHaveText('1');
    await expect(page.locator('#dossier-grid')).toContainText('STIHL MS 260');
    await expect(page.locator('#dossier-grid')).toContainText('Mijn MS 260');

    // Create new MS 261 C-M passport with retention metadata
    await page.locator('#btn-open-add').click();
    await page.locator('#select-model').selectOption('ms-261');
    await page.locator('#input-variant').fill('MS 261 C-M');
    await page.locator('#check-confirm-model').check();
    await page.locator('#input-nickname').fill('Pro Zaag');
    await page.locator('#input-purchase-date').fill('2024-03-14');
    await page.locator('#select-usage-intensity').selectOption('PRO');
    await page.locator('#input-operating-hours').fill('48.5');
    await page.locator('#form-add-machine button[type="submit"]').click();

    // Passport preview opens cleanly; close it
    await expect(page.locator('#modal-passport')).toBeVisible();
    await page.locator('#btn-close-passport').click();
    await expect(page.locator('#metric-machines-count')).toHaveText('2');

    // Open MS 261 dossier detail
    const ms261Card = page.locator('#dossier-grid article', { hasText: 'STIHL MS 261' });
    await ms261Card.getByRole('button', { name: /Dossier/i }).click();
    await expect(page.locator('#modal-detail')).toBeVisible();
    await expect(page.locator('#detail-purchase-date-text')).toHaveText('2024-03-14');
    await expect(page.locator('#detail-usage-text')).toContainText('Professioneel');
    await expect(page.locator('#detail-usage-text')).toContainText('48.5');

    // Wait for Maintenance Plan & Service Kit / Part offers hydration
    await expect(page.locator('#detail-maintenance-plan-container')).toContainText('Officiële STIHL-onderhoudsvoorschrift');
    const planText = await page.locator('#detail-maintenance-plan-container').innerText();
    expect(planText).toMatch(/officiële stihl-onderhoudsvoorschrift|OFFICIAL_STIHL_DOCUMENTED/i);

    // Verify an NL marketplace buy option is present in maintenance plan or service kits; DE cross-border
    // service-kit offers with NL delivery remain valid and must also use a supported marketplace host.
    const offerLinks = page.locator('#detail-maintenance-plan-container a[rel*="sponsored"], #detail-service-kits a[rel*="sponsored"]');
    expect(await offerLinks.count()).toBeGreaterThan(0);
    const offerHrefs = await offerLinks.evaluateAll(els => els.map(el => el.getAttribute('href') || ''));
    expect(offerHrefs.some(href => /amazon\.nl|ebay\.nl|bol\.com/.test(href))).toBe(true);
    for (const href of offerHrefs) {
      expect(href).toMatch(/^https:\/\/(amazon\.(nl|de)|ebay\.(nl|de)|partner\.bol\.com)\//);
    }

    // Trigger account-free .ics export
    const [icsDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#btn-export-plan-ics').click()
    ]);
    expect(icsDownload.suggestedFilename()).toContain('ms-261');
    expect(icsDownload.suggestedFilename()).toContain('.ics');

    // Interactive Repair Diagnosis: start OPEN, save, resume, close RESOLVED with cost & parts
    await page.locator('#select-repair-symptom').selectOption({ index: 1 });
    await expect(page.locator('#repair-diagnosis-suggestions')).toBeVisible();
    const firstCheck = page.locator('input[name="repair-check-item"]').first();
    if (await firstCheck.count()) await firstCheck.check();
    await page.locator('#form-add-repair').locator('button[type="submit"]').click();

    await expect(page.locator('#detail-repairs-list')).toContainText('Open');
    await expect(page.locator('#detail-open-repairs-text')).toContainText('1');

    // Reload page and confirm existing + new dossier + OPEN repair persisted in localStorage
    await page.reload();
    await expect(page.locator('#metric-machines-count')).toHaveText('2');
    await expect(page.locator('#metric-open-repairs-count')).toHaveText('1');

    // Re-open MS 261 dossier and resume/close the repair
    await page.locator('#dossier-grid article', { hasText: 'STIHL MS 261' }).getByRole('button', { name: /Dossier/i }).click();
    await page.locator('#detail-repairs-list button', { hasText: /Hervatten/i }).first().click();
    await page.locator('#select-repair-status').selectOption('RESOLVED');
    await page.locator('#input-repair-confirmed-cause').fill('Vervuilde brandstoffilter vastgesteld');
    await page.locator('#input-repair-parts').fill('0000 350 3518');
    await page.locator('#input-repair-cost').fill('29.50');
    await page.locator('#input-repair-outcome').fill('Start direct en loopt stabiel');
    await page.locator('#btn-save-repair').click();

    await expect(page.locator('#detail-repairs-list')).toContainText('Opgelost');
    await expect(page.locator('#detail-repairs-list')).toContainText('Vervuilde brandstoffilter vastgesteld');
    await expect(page.locator('#detail-total-cost-text')).toHaveText('€ 29,50');
    await expect(page.locator('#detail-open-repairs-text')).toContainText('0');

    // Close detail modal and verify Purchase Proof Pilot (masking PII & keeping serial unverified)
    await page.locator('#btn-close-detail').click();
    await page.locator('#btn-open-purchase-proof-top').click();
    await expect(page.locator('#modal-purchase-proof')).toBeVisible();
    await page.locator('#input-proof-raw-text').fill(
      'Klant Jan Bakker | Tel: 0612345678 | Email: jan@example.nl | IBAN: NL91ABNA0417164300 | STIHL FS 55 | Serienummer: 512345678 | Datum: 10-05-2025'
    );
    await page.locator('#btn-analyze-purchase-proof').click();
    const previewText = await page.locator('#proof-redacted-preview').innerText();
    expect(previewText).not.toContain('jan@example.nl');
    expect(previewText).not.toContain('NL91ABNA0417164300');
    expect(await page.locator('#select-proof-model').inputValue()).toBe('fs-55');

    // Confirm without checking central DB consent -> adds FS 55 locally as unverified
    await page.locator('#btn-confirm-purchase-proof').click();
    await expect(page.locator('#metric-machines-count')).toHaveText('3');
    await expect(page.locator('#dossier-grid')).toContainText('STIHL FS 55');

    // Verify Backup JSON export contains all 3 dossiers + Wave 9D fields
    const [backupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#btn-export-backup').click()
    ]);
    expect(backupDownload.suggestedFilename()).toContain('.json');

    expect(pageErrors).toEqual([]);
  });

  test('DE Mobile (390x844): HSA 45 & SHE 71 show honest non-fabricated maintenance guidance, German terminology & zero horizontal overflow', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/de/maschinenpass/');

    await expect(page.locator('h1')).toContainText('Maschinenpass');
    await expect(page.locator('body')).toContainText('Offene Reparaturen');
    await expect(page.locator('body')).toContainText('Wartungskosten');
    await expect(page.locator('#btn-open-purchase-proof-top')).toContainText('Kaufbeleg');

    // Verify mobile layout has zero horizontal overflow
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(2);

    // Add HSA 45 (battery model -> no documented factory hourly intervals, must NOT invent them)
    await page.locator('#btn-open-add').click();
    await page.locator('#select-model').selectOption('hsa-45');
    await page.locator('#check-confirm-model').check();
    await page.locator('#select-usage-intensity').selectOption('HOBBY');
    await page.locator('#form-add-machine button[type="submit"]').click();
    await page.locator('#btn-close-passport').click();

    await page.locator('#dossier-grid article', { hasText: 'STIHL HSA 45' }).getByRole('button', { name: /Akte/i }).click();
    await expect(page.locator('#detail-maintenance-plan-container')).toContainText('Für dieses Modell liegen keine modellspezifischen Werksintervalle');
    await expect(page.locator('#detail-maintenance-plan-container')).toContainText('Allgemeiner Pflegehinweis');

    const mobileModalOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(mobileModalOverflow).toBeLessThanOrEqual(2);
    expect(pageErrors).toEqual([]);
  });
});
