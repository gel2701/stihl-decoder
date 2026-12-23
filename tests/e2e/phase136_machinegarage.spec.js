import { test, expect } from '@playwright/test';
import fs from 'node:fs';

test.use({ extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.136' } });

const EXISTING_V2_DOSSIER = [{
  schema_version: 2,
  dossier_id: 'dos_p136_existing_ms260',
  id: 'dos_p136_existing_ms260',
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
    events: [{ id: 'ev_1', date: '2025-09-10', type: 'SPARK_PLUG', label: 'Bougie nieuw', note: 'GEHEIM_V2_NOTITIE', cost_eur: 12.5, source: 'USER_PROVIDED' }],
    reminders: [{ id: 'rem_1', due_date: '2027-02-01', type: 'GENERAL_SERVICE', label: 'Jaarlijkse inspectie', completed: false, completed_at: null }],
    notes: [{ id: 'note_1', date: '2025-09-10', text: 'GEHEIM_V2_NOTITIE' }]
  }
}];

async function installTelemetrySpy(page) {
  await page.addInitScript(() => {
    window.__p136Events = [];
    let current;
    Object.defineProperty(window, 'trackStihlEvent', {
      configurable: true,
      get() { return current; },
      set(fn) {
        current = typeof fn === 'function'
          ? function wrappedTrackStihlEvent(name, params = {}) {
              window.__p136Events.push({ name, params });
              return fn.call(this, name, params);
            }
          : fn;
      }
    });
  });
}

async function getEvents(page) {
  return page.evaluate(() => Array.isArray(window.__p136Events) ? window.__p136Events : []);
}

async function assertIcsIsPrivate(download, expectedDateCompact) {
  const filePath = await download.path();
  const content = fs.readFileSync(filePath, 'utf8');
  expect(content).toContain('BEGIN:VCALENDAR');
  if (expectedDateCompact) expect(content).toContain(`DTSTART;VALUE=DATE:${expectedDateCompact}`);
  for (const forbidden of ['161441572', '184592301', 'GEHEIM_V2_NOTITIE', 'GEHEIM_NOTITIE', 'amazon.', 'ebay.', 'http://', 'https://']) {
    expect(content).not.toContain(forbidden);
  }
  return content;
}

test.describe('Phase 136 Mijn Machinegarage (NL + DE, desktop + mobile)', () => {
  test('NL desktop: empty garage, model-only add, overview, relevant verified parts, reminders, maintenance, costs, repair, calendar export & multiple machines', async ({ page, context }) => {
    test.setTimeout(60000);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await installTelemetrySpy(page);
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (/amazon\.|ebay\./i.test(url)) return route.abort();
      return route.continue();
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/stihl-paspoort/');

    // Empty garage journey and honest reminder-prep copy (no email collection)
    await expect(page.locator('#machinegarage-journey')).toBeVisible();
    await expect(page.locator('#machinegarage-overview-body')).toContainText('Je Machinegarage is nog leeg');
    await expect(page.locator('#machinegarage-reminder-prep')).toContainText('verzamelen nog geen e-mailadressen');
    expect(await page.locator('#machinegarage-reminder-prep input[type="email"]').count()).toBe(0);
    expect(await page.locator('#machinegarage-reminder-prep input').count()).toBe(0);
    expect((await getEvents(page)).some((e) => e.name === 'machinegarage_opened')).toBe(true);

    // Journey step 3 opens the add modal; add model-only without serial
    await page.locator('#machinegarage-journey [data-garage-journey-step="save"]').click();
    await expect(page.locator('#modal-add')).toBeVisible();
    await page.selectOption('#select-model', 'ms-170');
    await page.check('#check-confirm-model');
    await page.fill('#input-nickname', 'Tuinzaag');
    await page.fill('#input-build-year', '2018');
    await page.click('#form-add-machine button[type="submit"]');
    await expect(page.locator('#modal-passport')).toBeVisible();
    await page.click('#btn-close-passport');

    await expect(page.locator('#metric-machines-count')).toHaveText('1');
    const card = page.locator('#dossier-grid article', { hasText: 'STIHL MS 170' }).first();
    await expect(card).toContainText('Tuinzaag');
    await expect(card).toContainText('Bewijsstatus: Model door gebruiker bevestigd');
    await expect(card).toContainText('Bouwjaar: 2018 (door gebruiker opgegeven)');
    await expect(card).toContainText('Nog niet toegevoegd');
    await expect(card).toContainText('Onderhoudshistorie: 0 registraties');
    await expect(card.locator('[data-garage-history-list="true"]')).toContainText('Nog geen onderhoudsregistraties.');
    await expect(card.locator('[data-garage-build-year-source="OWNER_DECLARED"]')).toHaveCount(1);
    await expect(card.locator('[data-garage-serial-status="SERIAL_OFFICIALLY_VERIFIED"]')).toHaveCount(0);

    // Overview summary + next actions for one machine
    await expect(page.locator('#machinegarage-overview-body [data-garage-stat="machines"]')).toContainText('1');
    await expect(page.locator('#machinegarage-overview-body [data-garage-overview-machine]')).toHaveCount(1);
    await expect(page.locator('#machinegarage-overview-body')).toContainText('Volgende stappen per machine');

    // Relevant verified parts: only existing engine offers for NL market
    const offerLinks = card.locator('[data-garage-parts] a[data-garage-offer="true"]');
    await expect.poll(async () => offerLinks.count(), { timeout: 15000 }).toBeGreaterThan(0);
    const offerHrefs = await offerLinks.evaluateAll((els) => els.map((el) => el.getAttribute('href') || ''));
    expect(offerHrefs.every((href) => /amazon\.nl|ebay\.nl/.test(href))).toBe(true);
    expect(offerHrefs.some((href) => /amazon\.de|ebay\.de/.test(href))).toBe(false);
    const firstRel = await offerLinks.first().getAttribute('rel');
    expect(firstRel).toContain('sponsored');

    // Affiliate click from Machinegarage tracked and keeps provider/part only
    await offerLinks.first().click();
    await expect.poll(async () => (await getEvents(page)).some((e) => e.name === 'machinegarage_affiliate_click')).toBe(true);
    const affEvent = (await getEvents(page)).find((e) => e.name === 'machinegarage_affiliate_click');
    expect(affEvent.params.section_context).toBe('machinegarage');
    expect(affEvent.params.provider).toMatch(/amazon|ebay/);
    expect(JSON.stringify(affEvent.params)).not.toMatch(/161441572|Tuinzaag|GEHEIM/);

    // Click to relevant parts from the garage card (prevent navigation to stay on hub)
    await page.evaluate(() => {
      const link = document.querySelector('#dossier-grid [data-garage-parts-link]');
      link.addEventListener('click', (e) => e.preventDefault(), { once: true });
      link.click();
    });
    await expect.poll(async () => (await getEvents(page)).some((e) => e.name === 'machinegarage_parts_click')).toBe(true);

    // Reminder planning from card opens detail and focuses date field
    await card.locator('[data-garage-schedule-reminder="true"]').click();
    await expect(page.locator('#modal-detail')).toBeVisible();
    await expect(page.locator('#input-rem-date')).toBeFocused();
    await page.fill('#input-rem-date', '2027-03-01');
    await page.fill('#input-rem-label', 'Voorjaarsbeurt');
    await page.click('#form-add-reminder button[type="submit"]');
    await expect(page.locator('#detail-reminders-list')).toContainText('Voorjaarsbeurt');
    await expect.poll(async () => (await getEvents(page)).some((e) => e.name === 'maintenance_plan_created')).toBe(true);

    // Detail reminder .ics export: private, valid and consent-architecture event
    const [detailIcsDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#detail-reminders-list button', { hasText: '.ics' }).first().click()
    ]);
    await assertIcsIsPrivate(detailIcsDownload, '20270301');
    await expect.poll(async () => (await getEvents(page)).some((e) => e.name === 'machinegarage_calendar_export')).toBe(true);

    // Register maintenance event with cost and private note
    await page.fill('#input-event-date', '2026-11-15');
    await page.fill('#input-event-label', 'Bougie vervangen');
    await page.fill('#input-event-cost', '29.50');
    await page.fill('#input-event-note', 'GEHEIM_NOTITIE');
    await page.click('#form-add-event button[type="submit"]');
    await expect(page.locator('#detail-events-list')).toContainText('Bougie vervangen');
    await expect.poll(async () => (await getEvents(page)).some((e) => e.name === 'maintenance_added')).toBe(true);

    // Register an open repair
    await page.selectOption('#select-repair-symptom', { index: 1 });
    await page.click('#form-add-repair button[type="submit"]');
    await expect(page.locator('#detail-repairs-list')).toContainText('Open');
    await page.click('#btn-close-detail');
    await expect(page.locator('#modal-detail')).toBeHidden();

    // Card now reflects history, cost, planned maintenance and open repair
    await expect(card).toContainText('Onderhoudshistorie: 1 registratie');
    await expect(card.locator('[data-garage-history-list="true"]')).toContainText('Bougie vervangen');
    await expect(card.locator('[data-garage-history-list="true"]')).toContainText('€ 29,50');
    await expect(card.locator('[data-garage-open-repair]')).toHaveCount(1);
    await expect(card).toContainText('Bougie vervangen');
    await expect(card).toContainText('€ 29,50');
    await expect(card).toContainText('Open reparaties: 1');
    await expect(card).toContainText('2027-03-01');

    // Card agenda (.ics) export
    const [cardIcsDownload] = await Promise.all([
      page.waitForEvent('download'),
      card.locator('[data-garage-calendar-export="true"]').click()
    ]);
    expect(cardIcsDownload.suggestedFilename()).toContain('agenda.ics');
    await assertIcsIsPrivate(cardIcsDownload, '20270301');

    // Add second machine without any serial or build year
    await page.locator('#btn-open-add').click();
    await page.selectOption('#select-model', 'ms-261');
    await page.check('#check-confirm-model');
    await page.fill('#input-nickname', 'Zaag 2');
    await page.click('#form-add-machine button[type="submit"]');
    await expect(page.locator('#modal-passport')).toBeVisible();
    await page.click('#btn-close-passport');

    await expect(page.locator('#metric-machines-count')).toHaveText('2');
    await expect(page.locator('#dossier-grid article')).toHaveCount(2);
    await expect(page.locator('#machinegarage-overview-body [data-garage-overview-machine]')).toHaveCount(2);
    await expect(page.locator('#machinegarage-overview-body [data-garage-stat="machines"]')).toContainText('2');

    // Existing backup/import tools remain present
    await expect(page.locator('#btn-export-backup')).toBeVisible();
    await expect(page.locator('#btn-import-backup-trigger')).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('DE mobile 390px: preserves existing V2 dossier after update, German parity, private calendar export, model-only add and no overflow', async ({ page }) => {
    test.setTimeout(60000);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await installTelemetrySpy(page);
    await page.addInitScript((seed) => {
      if (!window.localStorage.getItem('__p136_seeded')) {
        window.localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(seed));
        window.localStorage.setItem('__p136_seeded', '1');
      }
    }, EXISTING_V2_DOSSIER);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/de/meine-maschinen/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('body')).toContainText('Meine Maschinengarage');
    await expect(page.locator('#machinegarage-reminder-prep')).toContainText('E-Mail-Erinnerungen sind vorbereitet');
    expect(await page.locator('#machinegarage-reminder-prep input').count()).toBe(0);
    expect(await page.locator('a[href*="stopheling"]').count()).toBe(0);

    // Existing V2 dossier preserved, evidence and user data separated in German
    await expect(page.locator('#metric-machines-count')).toHaveText('1');
    const card = page.locator('#dossier-grid article', { hasText: 'STIHL MS 260' }).first();
    await expect(card).toContainText('Mijn MS 260');
    await expect(card).toContainText('Nachweisstatus: Modell durch Benutzer bestätigt');
    await expect(card).toContainText('Baujahr: 2005 (durch Benutzer angegeben)');
    await expect(card).toContainText('Wartungshistorie: 1 Eintrag');
    await expect(card.locator('[data-garage-history-list="true"]')).toContainText('Bougie nieuw');
    await expect(card).toContainText('12,50');
    await expect(card).toContainText('Offene Reparaturen: 0');
    await expect(card.locator('[data-garage-build-year-source="OWNER_DECLARED"]')).toHaveCount(1);

    // DE offers respect the German market only (if present for this model)
    const offerLinks = card.locator('[data-garage-parts] a[data-garage-offer="true"]');
    await page.waitForTimeout(1500);
    const deOfferHrefs = await offerLinks.evaluateAll((els) => els.map((el) => el.getAttribute('href') || ''));
    expect(deOfferHrefs.some((href) => /amazon\.nl|ebay\.nl/.test(href))).toBe(false);

    // Card calendar export from preserved dossier is private and German
    const [deIcsDownload] = await Promise.all([
      page.waitForEvent('download'),
      card.locator('[data-garage-calendar-export="true"]').click()
    ]);
    expect(deIcsDownload.suggestedFilename()).toContain('kalender.ics');
    const deIcsContent = await assertIcsIsPrivate(deIcsDownload, '20270201');
    expect(deIcsContent).toContain('PRODID:-//STIHLDecoder//Maschinenpass//DE');

    // Plan reminder opens detail & focuses the date input; close without saving
    await card.locator('[data-garage-schedule-reminder="true"]').click();
    await expect(page.locator('#modal-detail')).toBeVisible();
    await expect(page.locator('#input-rem-date')).toBeFocused();
    await page.click('#btn-close-detail');

    // Model-only machine without serial in German hub: no official proof status
    await page.locator('#btn-open-add').click();
    await page.selectOption('#select-model', 'hsa-45');
    await page.check('#check-confirm-model');
    await page.fill('#input-nickname', 'Akku Heckenschere');
    await page.click('#form-add-machine button[type="submit"]');
    await expect(page.locator('#modal-passport')).toBeVisible();
    await page.click('#btn-close-passport');
    await expect(page.locator('#metric-machines-count')).toHaveText('2');
    const hsaCard = page.locator('#dossier-grid article', { hasText: 'STIHL HSA 45' }).first();
    await expect(hsaCard).toContainText('Seriennummer: Noch nicht hinzugefügt');
    await expect(hsaCard).toContainText('Nachweisstatus: Modell durch Benutzer bestätigt');
    await expect(hsaCard.locator('[data-garage-serial-status="SERIAL_OFFICIALLY_VERIFIED"]')).toHaveCount(0);
    await expect(page.locator('#machinegarage-overview-body [data-garage-overview-machine]')).toHaveCount(2);

    // Mobile layout must not overflow horizontally
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(2);

    // Switch to NL hub: same local dossier store, Dutch UI, no duplication
    await page.goto('/stihl-paspoort/');
    await expect(page.locator('#metric-machines-count')).toHaveText('2');
    await expect(page.locator('#dossier-grid')).toContainText('STIHL MS 260');
    await expect(page.locator('#dossier-grid')).toContainText('STIHL HSA 45');
    await expect(page.locator('#machinegarage-overview-body')).toContainText('Volgende stappen per machine');
    const nlOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(nlOverflow).toBeLessThanOrEqual(2);

    // 360px compact viewport check
    await page.setViewportSize({ width: 360, height: 780 });
    const compactOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(compactOverflow).toBeLessThanOrEqual(2);

    expect(pageErrors).toEqual([]);
  });
});
