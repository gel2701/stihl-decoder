import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { attachIntegrityGates } from './e2e-gates.js';

const rootDir = process.cwd();
const anchorsDoc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'official_serial_anchors.json'), 'utf8'));

function pickSampleAnchor() {
  const map = anchorsDoc.anchors || anchorsDoc.records || anchorsDoc;
  const rows = Array.isArray(map) ? map : Object.values(map || {});
  return rows.find((r) => r && r.serial_number && r.model_name && !String(r.model_name).toLowerCase().includes('fs 55')) || null;
}

/**
 * Generates a valid single-page PDF with real Type1 Helvetica text stream and valid xref table.
 */
function buildMinimalPdfBuffer(lines = []) {
  const escaped = lines.map((l) => String(l).replace(/[()\\]/g, '\\$&'));
  const textOps = escaped.map((l, idx) => `(${l}) Tj ${idx < escaped.length - 1 ? '0 -18 Td' : ''}`).join('\n');
  const streamBody = `BT\n/F1 12 Tf\n50 740 Td\n${textOps}\nET`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}\nendstream\nendobj\n`
  ];

  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += obj;
  }
  const xrefOffset = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(out, 'utf8');
}

/**
 * Creates a clean black-on-white receipt PNG screenshot for browser-local Tesseract OCR verification.
 */
async function createReceiptPngBuffer(browser) {
  const ctx = await browser.newContext({ viewport: { width: 840, height: 320 } });
  const tmpPage = await ctx.newPage();
  await attachIntegrityGates(tmpPage);
  await tmpPage.setContent(`
    <html>
      <body style="margin:0;padding:32px;background:#ffffff;color:#000000;font-family:monospace;font-size:32px;font-weight:bold;line-height:1.6;">
        <div>RECHNUNG STIHL</div>
        <div>Model: STIHL MS 261</div>
        <div>Serial: 184592301</div>
        <div>Datum: 2025-05-10</div>
      </body>
    </html>
  `);
  const pngBuffer = await tmpPage.screenshot({ type: 'png' });
  await ctx.close();
  return pngBuffer;
}

test.describe('Wave 9F — Machine Identity, Passport Pilot 2.0, Serial Lookup & Guided Triage (NL + DE)', () => {
  test('PDF upload + denied central consent + older machine / recent purchase year decoupling (NL & DE)', async ({ page }) => {
    for (const localeUrl of ['/stihl-paspoort/', '/de/maschinenpass/']) {
      await page.goto(localeUrl, { waitUntil: 'domcontentloaded' });
      await page.evaluate(() => localStorage.clear());
      await page.reload({ waitUntil: 'domcontentloaded' });

      // Ensure consent checkbox is NOT calling itself anonymous when sending serial
      const consentLabel = await page.locator('label[for="check-proof-central-consent"]').textContent();
      expect(consentLabel || '').not.toMatch(/anonymisiert|geanonimiseerd/i);

      let obsCalls = 0;
      await page.route('**/api/field-observation', async (route) => {
        obsCalls += 1;
        await route.continue();
      });

      await page.click('#btn-open-purchase-proof-top');
      await expect(page.locator('#modal-purchase-proof')).toBeVisible();

      const pdfBuffer = buildMinimalPdfBuffer([
        'STIHL Factuur',
        'Klantnaam: Jan Jansen',
        'IBAN NL91ABNA0417164300',
        'Machine: STIHL MS 260 40 cm .325',
        'Serienummer: 184592301',
        'Aankoopdatum: 14-03-2025'
      ]);

      await page.setInputFiles('#input-proof-file', {
        name: 'stihl-ms260-factuur.pdf',
        mimeType: 'application/pdf',
        buffer: pdfBuffer
      });

      await expect(page.locator('#proof-extract-status')).toContainText(/PDF/i, { timeout: 20000 });
      await expect(page.locator('#select-proof-model')).toHaveValue('ms-260');
      await expect(page.locator('#input-proof-serial')).toHaveValue('184592301');
      await expect(page.locator('#input-proof-date')).toHaveValue('2025-03-14');

      // Deny central consent explicitly
      await expect(page.locator('#check-proof-central-consent')).not.toBeChecked();
      await page.click('#btn-confirm-purchase-proof');

      await expect(page.locator('#modal-purchase-proof')).toBeHidden();
      expect(obsCalls).toBe(0);

      // Verify local dossier kept purchase_year=2025 WITHOUT fabricating build_year=2025
      const dossiers = await page.evaluate(() => JSON.parse(localStorage.getItem('stihl_machine_dossiers_v2') || '[]'));
      expect(dossiers.length).toBe(1);
      expect(dossiers[0].identity.model_slug).toBe('ms-260');
      expect(dossiers[0].machine.purchase_year).toBe(2025);
      expect(dossiers[0].machine.owner_declared_year ?? null).toBeNull();
      expect(dossiers[0].machine.verified_build_year ?? null).toBeNull();
      expect(dossiers[0].machine.serial_status).toBe('SERIAL_UNVERIFIED');
    }
  });

  test('Photo OCR extraction + consented field observation without buildYearEstimate', async ({ page, browser }) => {
    const pngBuffer = await createReceiptPngBuffer(browser);
    await page.goto('/stihl-paspoort/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'domcontentloaded' });

    let capturedBody = null;
    await page.route('**/api/field-observation', async (route) => {
      capturedBody = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          status: 'PURCHASE_DOCUMENT_REPORTED',
          pipelineStatus: 'PURCHASE_DOCUMENT_REPORTED',
          officialSerialVerified: false,
          purchaseYearSeparateFromBuildYear: true
        })
      });
    });

    await page.click('#btn-open-purchase-proof-top');
    await page.setInputFiles('#input-proof-file', {
      name: 'kassabon-ms261.png',
      mimeType: 'image/png',
      buffer: pngBuffer
    });

    // Wait for local offline Tesseract OCR to finish (checkmark status)
    await expect(page.locator('#proof-extract-status')).toContainText(/✓.*OCR/i, { timeout: 35000 });
    const rawOcr = await page.locator('#input-proof-raw-text').inputValue();
    expect(rawOcr.toUpperCase()).toContain('STIHL');

    // Confirm values manually if OCR varied on digit fonts, check consent, submit
    await page.selectOption('#select-proof-model', 'ms-261');
    await page.fill('#input-proof-serial', '184592301');
    await page.fill('#input-proof-date', '2025-05-10');
    await page.check('#check-proof-central-consent');
    await page.click('#btn-confirm-purchase-proof');

    await expect(page.locator('#modal-purchase-proof')).toBeHidden();
    expect(capturedBody).not.toBeNull();
    expect(capturedBody.consent).toBe(true);
    expect(capturedBody.serial).toBe('184592301');
    expect(capturedBody.observationSource).toBe('PURCHASE_DOCUMENT');
    expect(capturedBody.purchaseDate).toBe('2025-05-10');
    expect(capturedBody.purchaseYear).toBe(2025);
    expect(capturedBody.buildYearEstimate).toBeUndefined();
  });

  test('Lazy serial enrichment resolves unknown serial, official verified serial, and conflicting model', async ({ page }) => {
    const anchor = pickSampleAnchor();
    expect(anchor).not.toBeNull();

    await page.goto('/de/maschinenpass/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'domcontentloaded' });

    // Create FS 55 machine dossier via UI
    await page.click('#btn-open-add');
    await page.selectOption('#select-model', 'fs-55');
    await page.check('#check-confirm-model');
    await page.click('#form-add-machine button[type="submit"]');
    await page.click('#btn-close-passport');
    await expect(page.locator('#dossier-grid')).toContainText('FS 55');

    // Enrich FS 55 directly with conflicting official anchor serial via /api/passport/serial-lookup
    const fs55Card = page.locator('#dossier-grid article', { hasText: 'STIHL FS 55' });
    await fs55Card.getByRole('button', { name: /Seriennummer hinzufügen/i }).click();

    const [lookupRes] = await Promise.all([
      page.waitForResponse((res) => res.url().includes('/api/passport/serial-lookup') && res.status() === 200),
      (async () => {
        await page.fill('#input-enrich-serial-val', String(anchor.serial_number));
        await page.click('#form-enrich-serial button[type="submit"]');
      })()
    ]);
    const lookupJson = await lookupRes.json();
    expect(lookupJson.official_serial_anchors.length).toBe(1);

    await expect(page.locator('#modal-conflict')).toBeVisible();
    await expect(page.locator('#conflict-official-display')).toContainText(anchor.model_name);
    await page.click('#btn-conflict-keep');
    await expect(page.locator('#modal-conflict')).toBeHidden();

    // Verify unknown serial stays SERIAL_UNVERIFIED cleanly
    await page.click('#btn-open-add');
    await page.selectOption('#select-model', 'ms-260');
    await page.check('#check-confirm-model');
    await page.click('#form-add-machine button[type="submit"]');
    await page.click('#btn-close-passport');
    const ms260Card = page.locator('#dossier-grid article', { hasText: 'STIHL MS 260' });
    await ms260Card.getByRole('button', { name: /Seriennummer hinzufügen/i }).click();
    await page.fill('#input-enrich-serial-val', '170000001');
    await page.click('#form-enrich-serial button[type="submit"]');
    await expect(ms260Card).toContainText('170000001');
  });

  test('Interactive diagnosis assistant NL & DE (Desktop + Mobile) enforces drive-specific triage across Petrol, M-Tronic, Removable/Integrated Battery, and 230V Electric', async ({ page }) => {
    const mobileCases = [
      {
        url: '/storingen/?model=ms-261',
        drive: 'PETROL_2STROKE',
        check: async () => {
          await page.selectOption('#guided-triage-form select[name="sparkPlug"]', 'no-spark');
          await expect(page.locator('#guided-triage-result')).toHaveAttribute('data-triage-status', 'prioritized');
        }
      },
      {
        url: '/de/stoerungen/?modell=ms-261-c-m',
        drive: 'M_TRONIC',
        check: async () => {
          await expect(page.locator('#guided-triage-form')).toContainText(/M-Tronic/i);
          await page.selectOption('#guided-triage-form select[name="airFilter"]', 'dirty');
          await expect(page.locator('#guided-triage-result')).toHaveAttribute('data-triage-status', 'prioritized');
        }
      },
      {
        url: '/storingen/?model=msa-120',
        drive: 'BATTERY_REMOVABLE',
        check: async () => {
          await expect(page.locator('#guided-triage-form select[name="contacts"]')).toHaveCount(1);
          await expect(page.locator('#guided-triage-form select[name="cranking"]')).toHaveCount(0);
        }
      },
      {
        url: '/de/stoerungen/?modell=hsa-45',
        drive: 'BATTERY_INTEGRATED',
        check: async () => {
          await expect(page.locator('#guided-triage-form select[name="batteryCharge"]')).toHaveCount(1);
          await expect(page.locator('#guided-triage-form select[name="contacts"]')).toHaveCount(0);
          await expect(page.locator('#guided-triage-form option[value="no-chain-oil"]')).toHaveCount(0);
          await page.selectOption('#guided-triage-form select[name="batteryCharge"]', 'no');
          await expect(page.locator('#guided-triage-result')).toHaveAttribute('data-triage-status', 'prioritized');
        }
      },
      {
        url: '/storingen/?model=she-71',
        drive: 'CORDED_ELECTRIC',
        check: async () => {
          await expect(page.locator('#guided-triage-form select[name="powerSupply"]')).toHaveCount(1);
          await expect(page.locator('#guided-triage-form select[name="cranking"]')).toHaveCount(0);
          await expect(page.locator('#guided-triage-form select[name="batteryCharge"]')).toHaveCount(0);
          await expect(page.locator('#guided-triage-form option[value="no-chain-oil"]')).toHaveCount(0);
        }
      }
    ];

    for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(vp);
      for (const tc of mobileCases) {
        const res = await page.goto(tc.url, { waitUntil: 'domcontentloaded' });
        expect(res.status()).toBe(200);
        await expect(page.locator('[data-guided-triage="wave9c"]')).toHaveAttribute('data-drive-profile', tc.drive);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        expect(overflow).toBe(false);
        await tc.check();
      }
    }
  });
});
