import { test, expect } from '@playwright/test';

/**
 * Phase 135 — Clarity UX Recovery & Conversion Optimization browser journeys.
 *
 * These tests drive the real UI for the twelve required regressions:
 * passport model picking + validation, homepage intents (serial, part, model),
 * German model search + variants, German serial fallback, Dutch part flow,
 * mobile touch/overflow, existing passport persistence and privacy/commercial
 * safety.
 */

// The server rate-limits /api/decode to 60 requests per minute per client IP.
// Keep this spec in its own bucket so it neither exhausts the shared localhost
// bucket of the older specs nor depends on their request volume.
test.use({ extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.135' } });

test.beforeEach(async ({ page }) => {
  // Keep the consent banner out of the functional journeys; consent logic is
  // asserted separately in test 12.
  await page.addInitScript(() => {
    try {
      if (!localStorage.getItem('stihl_cookie_consent')) {
        localStorage.setItem('stihl_cookie_consent', 'denied');
      }
    } catch (e) {}
  });
});

async function dismissCookieBanner(page) {
  const reject = page.locator('#cookie-reject-btn');
  if (await reject.isVisible({ timeout: 300 }).catch(() => false)) {
    await reject.click({ force: true });
  }
}

async function openPassportModal(page) {
  await page.goto('/stihl-paspoort/');
  await dismissCookieBanner(page);
  await page.locator('#btn-open-add').click();
  await expect(page.locator('#modal-add')).toBeVisible();
}

test.describe('Phase 135 Clarity UX journeys', () => {
  test('1. Machinepassport with an exact model (MS 260) works without a serial number', async ({ page }) => {
    await openPassportModal(page);
    await page.locator('#input-variant').fill('C-BE');
    await page.locator('#search-model-input').fill('MS 260');

    await expect(page.locator('#model-selected-indicator')).toBeVisible();
    await expect(page.locator('#model-selected-indicator')).toContainText('STIHL MS 260');
    await expect(page.locator('#select-model')).toHaveValue('ms-260');

    await page.locator('#btn-add-generate-passport').click();
    const modal = page.locator('#modal-model-passport');
    await expect(modal).toBeVisible();
    await expect(page.locator('#model-passport-preview')).toContainText('STIHL MS 260');
    await expect(page.locator('#model-passport-preview')).toContainText('Modelpaspoort');
    await expect(page.locator('#model-passport-preview')).toContainText('Nog niet toegevoegd');
    await expect(page.locator('#input-serial')).toHaveValue('');
  });

  test('2. No model selected: inline error, focus, no data loss, successful second attempt', async ({ page }) => {
    await openPassportModal(page);
    await page.locator('#input-variant').fill('C-BE');
    await page.locator('#input-nickname').fill('Zaag schuur');
    await page.locator('#input-build-year').fill('2012');

    await page.locator('#btn-add-generate-passport').click();
    const error = page.locator('#add-error-model');
    await expect(error).toBeVisible();
    await expect(error).toHaveText('Selecteer eerst het juiste STIHL-model uit de resultaten.');
    await expect(page.locator('#add-error-model')).toHaveCount(1);

    // Click again without changes: still one message, focus stays on the model field.
    await page.locator('#btn-add-generate-passport').click();
    await expect(page.locator('#add-error-model')).toHaveCount(1);
    const focusedId = await page.evaluate(() => document.activeElement && document.activeElement.id);
    expect(['search-model-input', 'select-model']).toContain(focusedId);

    // All entered data is preserved.
    await expect(page.locator('#input-variant')).toHaveValue('C-BE');
    await expect(page.locator('#input-nickname')).toHaveValue('Zaag schuur');
    await expect(page.locator('#input-build-year')).toHaveValue('2012');

    await page.locator('#search-model-input').fill('MS 260');
    await expect(error).toBeHidden();
    await page.locator('#btn-add-generate-passport').click();
    await expect(page.locator('#modal-model-passport')).toBeVisible();
    const preview = page.locator('#model-passport-preview');
    await expect(preview).toContainText('STIHL MS 260');
    await expect(preview).toContainText('C-BE');
    await expect(preview).toContainText('2012');
  });

  test('3. Multiple model matches never auto-pick a wrong variant', async ({ page }) => {
    await openPassportModal(page);
    await page.locator('#search-model-input').fill('MS 26');
    const results = page.locator('#model-search-results');
    await expect(results).toBeVisible();
    const buttons = results.locator('.model-result-btn');
    expect(await buttons.count()).toBeGreaterThan(1);
    await expect(page.locator('#select-model')).toHaveValue('');
    await expect(page.locator('#model-selected-indicator')).toBeHidden();

    const ms261 = results.locator('.model-result-btn', { hasText: 'MS 261' }).first();
    await expect(ms261).toBeVisible();
    await ms261.click();
    await expect(page.locator('#model-selected-indicator')).toContainText('STIHL MS 261');
    await expect(page.locator('#select-model')).toHaveValue('ms-261');
    await page.locator('#btn-add-generate-passport').click();
    await expect(page.locator('#model-passport-preview')).toContainText('STIHL MS 261');
    await expect(page.locator('#model-passport-preview')).not.toContainText('STIHL MS 260');
  });

  test('4. Homepage serial: loading state, double-click guard, result, error recovery and explicit intent', async ({ page }) => {
    await page.goto('/');
    await dismissCookieBanner(page);

    let decodeRequests = 0;
    await page.route('**/api/decode*', async (route) => {
      decodeRequests += 1;
      await new Promise((resolve) => setTimeout(resolve, 250));
      await route.continue();
    });

    const input = page.locator('#code-input');
    await input.fill('113012345');
    await expect(page.locator('#search-btn-text')).toHaveText('Controleer serienummer');
    await page.evaluate(() => {
      const btn = document.getElementById('search-btn');
      btn.click();
      btn.click();
    });
    await expect(page.locator('#decode-loading-state')).toBeVisible();
    await expect(page.locator('#result-card')).toBeVisible({ timeout: 10000 });
    expect(decodeRequests).toBe(1);

    // Explicit intent never flips silently for a different number type.
    await page.unroute('**/api/decode*');
    await page.locator('#tab-intent-parts').click();
    await expect(page.locator('#search-intent-suggestion')).toBeVisible();
    await expect(page.locator('#search-intent-suggestion-btn')).toHaveText('Controleer serienummer');
    await expect(page.locator('#search-btn-text')).toHaveText('Zoek onderdelen');
    await page.locator('#search-btn').click();
    // The conflicting search is blocked: no new request, value is preserved.
    await expect(input).toHaveValue('113012345');
    await expect(page.locator('#search-intent-suggestion')).toBeVisible();
    await page.locator('#search-intent-suggestion-btn').click();
    await expect(page.locator('#search-intent-mode-label')).toContainText('Zoekmodus: serienummer');
    await expect(page.locator('#result-card')).toBeVisible({ timeout: 10000 });
    await expect(input).toHaveValue('113012345');

    // Server error: clear message, entered value preserved, button restored.
    await page.route('**/api/decode*', (route) => route.fulfill({ status: 500, body: 'error' }));
    await input.fill('184592301');
    await page.locator('#search-btn').click();
    await expect(page.locator('#empty-state')).toBeVisible();
    await expect(page.locator('#empty-state')).toContainText('De analyse kon niet worden uitgevoerd. Probeer het opnieuw.');
    await expect(input).toHaveValue('184592301');
    await expect(page.locator('#search-btn')).toBeEnabled();
    await expect(page.locator('#search-btn-text')).toHaveText('Controleer serienummer');
  });

  test('5. Homepage 11-digit part number navigates to the exact part page', async ({ page }) => {
    await page.goto('/');
    await dismissCookieBanner(page);
    await page.locator('#code-input').fill('1123 120 1612');
    await expect(page.locator('#search-btn-text')).toHaveText('Zoek onderdeel');
    await page.locator('#search-btn').click();

    await expect(page.locator('#warning-card')).toBeVisible({ timeout: 10000 });
    const detailLink = page.locator('#warn-part-detail-link');
    await expect(page.locator('#warn-part-detail-cta')).toBeVisible();
    await expect(detailLink).toHaveAttribute('href', '/onderdeelnummer/11231201612/');
    await Promise.all([
      page.waitForURL('**/onderdeelnummer/11231201612/'),
      detailLink.click()
    ]);
    await expect(page.locator('h1')).toContainText('1123');
    await expect(page.locator('main')).toContainText('1123 120 1612');
  });

  test('6. Homepage model FS 350 leads to the model card and the parts route', async ({ page }) => {
    await page.goto('/');
    await dismissCookieBanner(page);
    await page.locator('#code-input').fill('FS 350');
    await expect(page.locator('#search-btn-text')).toHaveText('Zoek onderdelen');
    await page.locator('#search-btn').click();

    await expect(page.locator('#model-card')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#model-title-display')).toContainText('FS 350');
    const partsBtn = page.locator('#model-card-parts-btn');
    await expect(partsBtn).toHaveAttribute('href', '/bosmaaiers/fs-350/onderdelen/');
    await Promise.all([
      page.waitForURL('**/bosmaaiers/fs-350/onderdelen/'),
      partsBtn.click()
    ]);
    await expect(page.locator('h1')).toContainText('FS 350');
  });

  test('7. German model search: whole card opens the model; direct parts and repair links stay separate', async ({ page }) => {
    await page.goto('/de/modelle/?q=MS%20260');
    await dismissCookieBanner(page);
    const card = page.locator('[data-de-model-card="ms-260"]');
    await expect(card).toBeVisible();
    await expect(card.locator('[data-de-model-primary-link="true"]')).toHaveAttribute('href', '/de/kettingzagen/ms-260/');
    await expect(card.locator('[data-de-model-parts-link="true"]')).toHaveAttribute('href', '/de/kettingzagen/ms-260/ersatzteile/');
    await expect(card.locator('[data-de-model-repair-link="true"]')).toHaveAttribute('href', '/de/stoerungen/?modell=ms-260');

    // Clicking the formerly dead category text ("Motorsägen · Baureihe …") now opens the model page.
    await Promise.all([
      page.waitForURL('**/de/kettingzagen/ms-260/'),
      card.locator('.de-model-card-primary span span').nth(1).click()
    ]);
    await expect(page.locator('h1')).toContainText('MS 260');
    const back = page.locator('[data-de-back-to-search="true"]');
    await expect(back).toBeVisible();
    await Promise.all([
      page.waitForURL('**/de/modelle/'),
      back.click()
    ]);

    await page.goto('/de/modelle/?q=MS%20260');
    await dismissCookieBanner(page);
    await Promise.all([
      page.waitForURL('**/de/kettingzagen/ms-260/ersatzteile/'),
      page.locator('[data-de-model-card="ms-260"] [data-de-model-parts-link="true"]').click()
    ]);
    await expect(page.locator('h1')).toContainText('MS 260');
  });

  test('8. German model variants: spelling variants work without false verification claims', async ({ page }) => {
    const cases = [
      { q: 'MS 260/C', fallback: true },
      { q: 'MS 260 C', fallback: true },
      { q: 'MS260', fallback: false },
      { q: 'ms 260', fallback: false }
    ];
    for (const entry of cases) {
      await page.goto(`/de/modelle/?q=${encodeURIComponent(entry.q)}`);
      await dismissCookieBanner(page);
      const card = page.locator('[data-de-model-card="ms-260"]');
      await expect(card, `query ${entry.q} must find MS 260`).toBeVisible();
      const fallback = page.locator('[data-de-variant-fallback="true"]');
      if (entry.fallback) {
        await expect(fallback).toBeVisible();
        await expect(fallback).toContainText('nicht als geprüft bestätigt');
      } else {
        await expect(fallback).toHaveCount(0);
      }
      const html = await page.content();
      expect(html).not.toContain('Offizieller Modellnachweis');
      expect(html).not.toContain('Gegarandeerd passend');
    }

    await page.goto('/de/modelle/?q=ZZZ-UNBEKANNT-9999');
    await expect(page.locator('main')).toContainText('Keine Modelle gefunden');
    await page.goto('/de/modelle/?q=MS%2026');
    await expect(page.locator('[data-de-model-card]')).not.toHaveCount(1);
  });

  test('9. German serial fallback: unidentified serial offers manual model entry without upgrading evidence', async ({ page }) => {
    await page.goto('/de/seriennummer/?nr=113012345');
    await dismissCookieBanner(page);
    await expect(page.locator('[data-de-decoder-result="SERIAL_NUMBER"]')).toBeVisible();
    await expect(page.locator('main')).toContainText('Modell nicht bestätigt');
    const fallback = page.locator('[data-de-decoder-fallback="manual-model"]');
    await expect(fallback).toBeVisible();
    const queryInput = fallback.locator('input[name="q"]');
    await expect(queryInput).toHaveValue('');
    await expect(page.locator('[data-de-decoder-badge="official"]')).toHaveCount(0);
    await expect(page.locator('[data-de-decoder-model-search-link="true"]')).toHaveAttribute('href', '/de/modelle/');

    await queryInput.fill('MS 260');
    await Promise.all([
      page.waitForURL(/\/de\/modelle\/\?q=MS(\+|%20)260/),
      fallback.locator('button[type="submit"]').click()
    ]);
    await expect(page.locator('[data-de-model-card="ms-260"]')).toBeVisible();
    await Promise.all([
      page.waitForURL('**/de/kettingzagen/ms-260/ersatzteile/'),
      page.locator('[data-de-model-card="ms-260"] [data-de-model-parts-link="true"]').click()
    ]);
    await expect(page.locator('main')).toContainText('MS 260');
  });

  test('10. Mobile 360px and 390px: no overflow, usable touch targets, visible validation, working model picker', async ({ page }) => {
    for (const viewport of [{ width: 360, height: 640 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);

      // German model cards and touch targets.
      await page.goto('/de/modelle/?q=MS%20260');
      await dismissCookieBanner(page);
      const card = page.locator('[data-de-model-card="ms-260"]');
      await expect(card).toBeVisible();
      const primaryBox = await card.locator('[data-de-model-primary-link="true"]').boundingBox();
      expect(primaryBox.height).toBeGreaterThanOrEqual(44);
      for (const selector of ['[data-de-model-parts-link="true"]', '[data-de-model-repair-link="true"]']) {
        const box = await card.locator(selector).boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);

      // Passport modal: error visible, data kept, model chosen, passport opens.
      await openPassportModal(page);
      await page.locator('#input-variant').fill('C-BE');
      await page.locator('#btn-add-generate-passport').click();
      const error = page.locator('#add-error-model');
      await expect(error).toBeVisible();
      await expect(error).toBeInViewport();
      await expect(page.locator('#search-model-input')).toBeInViewport();
      await expect(page.locator('#input-variant')).toHaveValue('C-BE');
      await page.locator('#search-model-input').fill('MS 260');
      const resultButton = page.locator('#model-search-results .model-result-btn').first();
      if (await resultButton.isVisible({ timeout: 300 }).catch(() => false)) {
        await resultButton.click();
      }
      await expect(page.locator('#model-selected-indicator')).toContainText('STIHL MS 260');
      await page.locator('#btn-add-generate-passport').click();
      await expect(page.locator('#modal-model-passport')).toBeVisible();
      await expect(page.locator('#model-passport-preview')).toContainText('STIHL MS 260');
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
      await page.locator('#btn-close-model-passport').click();
    }
  });

  test('11. Existing passport functions keep working: save, reopen and parts link', async ({ page }) => {
    await page.goto('/stihl-paspoort/#maak=fs-55');
    await dismissCookieBanner(page);
    const modal = page.locator('#modal-model-passport');
    await expect(modal).toBeVisible();
    await expect(page.locator('#model-passport-preview')).toContainText('STIHL FS 55');
    await page.locator('#btn-mp-save').click();
    await expect(page.locator('#model-passport-status')).toContainText('Opgeslagen in Mijn Machines');
    await expect(page.locator('#btn-mp-parts-link')).toHaveAttribute('href', /\/onderdelen\/$/);
    await page.locator('#btn-mp-close-bottom').click();
    const card = page.locator('#dossier-grid article', { hasText: 'FS 55' }).first();
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: /Paspoort bekijken/i }).click();
    await expect(page.locator('#modal-passport')).toBeVisible();
    await expect(page.locator('#passport-preview-container')).toContainText('STIHL FS 55');
  });

  test('12. Privacy and commercial safety: consent-gated Clarity, no form data in analytics, offers and SEO kept', async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem('stihl_cookie_consent', 'denied'); } catch (e) {}
    });
    await page.goto('/');
    await expect(page.locator('script[data-stihl-clarity]')).toHaveCount(0);

    await page.locator('#code-input').fill('113012345');
    await page.locator('#search-btn').click();
    await expect(page.locator('#result-card')).toBeVisible({ timeout: 10000 });
    const dataLayer = await page.evaluate(() => JSON.stringify(window.dataLayer || []));
    expect(dataLayer).not.toContain('113012345');
    expect(await page.locator('script[data-stihl-clarity]').count()).toBe(0);

    // Known part page: canonical kept, existing affiliate buttons still rendered, no offer removed.
    const response = await page.goto('/onderdeelnummer/11231201612/');
    expect(response.status()).toBe(200);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://www.stihldecoder.nl/onderdeelnummer/11231201612/');
    const buyLinks = page.locator('a[data-provider]');
    expect(await buyLinks.count()).toBeGreaterThan(0);
    const firstHref = await buyLinks.first().getAttribute('href');
    expect(firstHref).toMatch(/^https:\/\/(www\.)?(amazon\.(nl|de)|ebay\.(nl|de)|partner\.bol\.com)\//);
    await expect(buyLinks.first()).toHaveAttribute('rel', /sponsored/);

    // Search result pages keep noindex; German model search stays noindex.
    const germanSearch = await page.goto('/de/modelle/?q=MS%20260');
    expect(germanSearch.status()).toBe(200);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  });
});
