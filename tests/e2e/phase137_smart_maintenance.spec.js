import { test, expect } from '@playwright/test';
import fs from 'node:fs';

test.use({ extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.137' } });

const NL_PARTS_PATH = '/kettingzagen/ms-261/onderdelen/';
const DE_PARTS_PATH = '/de/kettingzagen/ms-261/ersatzteile/';
const NL_HUB_PATH = '/stihl-paspoort/';
const DE_HUB_PATH = '/de/meine-maschinen/';

async function blockRealAffiliate(page) {
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (/amazon\.|ebay\.|awin\.|bol\.com/i.test(url) && !url.startsWith('http://127.0.0.1') && !url.startsWith('http://localhost')) {
      return route.abort();
    }
    return route.continue();
  });
}

async function installTelemetrySpy(page) {
  await page.addInitScript(() => {
    try { window.__p137Events = JSON.parse(sessionStorage.getItem('__p137Events') || '[]'); } catch { window.__p137Events = []; }
    const persistEvents = () => { try { sessionStorage.setItem('__p137Events', JSON.stringify(window.__p137Events)); } catch {} };
    let current;
    Object.defineProperty(window, 'trackStihlEvent', {
      configurable: true,
      get() { return current; },
      set(fn) {
        current = typeof fn === 'function'
          ? function wrappedTrackStihlEvent(name, params = {}) {
              window.__p137Events.push({ name, params });
              persistEvents();
              return fn.call(this, name, params);
            }
          : fn;
      }
    });
    window.__p137Dialogs = [];
    window.alert = (msg) => { window.__p137Dialogs.push(String(msg)); };
    window.confirm = () => { window.__p137Dialogs.push('confirm'); return true; };
    window.prompt = () => { window.__p137Dialogs.push('prompt'); return null; };
  });
}

async function getEvents(page) {
  return page.evaluate(() => Array.isArray(window.__p137Events) ? window.__p137Events : []);
}

async function waitHubReady(page) {
  await expect(page.locator('[data-psl-hub][data-psl-hub-ready="true"]')).toBeVisible({ timeout: 15000 });
}

async function storage(page, key) {
  return page.evaluate((k) => {
    try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; }
  }, key);
}

async function assertNoPageOverflow(page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth + 1);
}

async function assertIcsHasNoSecrets(download, expectedDateCompact) {
  const filePath = await download.path();
  const content = fs.readFileSync(filePath, 'utf8');
  expect(content).toContain('BEGIN:VCALENDAR');
  expect(content).toContain('DTSTART;VALUE=DATE:' + expectedDateCompact);
  for (const forbidden of ['GEHEIM', '184592301', 'amazon.', 'ebay.', 'http://', 'https://', 'Mijn persoonlijke notitie']) {
    expect(content).not.toContain(forbidden);
  }
  return content;
}

test.describe('Phase 137 Machinegarage Smart Maintenance & Parts Watch (NL + DE, desktop + mobile)', () => {
  test('NL desktop: save from model parts and part detail, personal list fields, statuses, notes, backup/import, removal', async ({ page }) => {
    test.setTimeout(90000);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await blockRealAffiliate(page);
    await installTelemetrySpy(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto(NL_PARTS_PATH);
    const firstSave = page.locator('[data-psl-save]').nth(1);
    await expect(firstSave).toBeVisible();
    await expect(firstSave).toContainText('Onderdeel bewaren');
    const firstPartNumber = await firstSave.getAttribute('data-part-number');
    expect(firstPartNumber).toMatch(/^\d{11}$/);
    await firstSave.click();
    await expect(firstSave).toContainText('Bewaard ✓');
    await expect.poll(async () => (await getEvents(page)).some((e) => e.name === 'machinegarage_part_saved' && e.params.part_number === firstPartNumber)).toBe(true);

    // Part detail page with compatible model selection (real catalog part)
    const partHref = await page.locator('table tbody tr a[href^="/onderdeelnummer/"]').first().getAttribute('href');
    expect(partHref).toMatch(/^\/onderdeelnummer\/\d{11}\/$/);
    const detailPartNumber = partHref.replace(/\D/g, '');
    await page.goto(partHref);
    const modelSelect = page.locator('[data-psl-model-select]').first();
    await expect(modelSelect).toBeVisible();
    const optionValues = await modelSelect.locator('option').evaluateAll((opts) => opts.map((o) => o.value));
    expect(optionValues.length).toBeGreaterThan(1);
    await modelSelect.selectOption(optionValues[1]);
    const detailSave = page.locator('[data-psl-save][data-psl-use-model-select]').first();
    await detailSave.click();
    await expect(detailSave).toContainText('Bewaard ✓');

    // Hub: saved list shows both parts with explicit compatibility and availability
    await page.goto(NL_HUB_PATH);
    await waitHubReady(page);
    const savedSection = page.locator('#machinegarage-saved-parts');
    await expect(savedSection).toContainText('Bewaarde onderdelen (2)');
    await expect(savedSection).toContainText('Bewaard betekent nooit automatisch compatibel');
    const savedCards = savedSection.locator('[data-psl-saved-part]');
    await expect(savedCards).toHaveCount(2);
    await expect(savedCards.filter({ hasText: firstPartNumber })).toContainText('Compatibel (bewezen fitment)');
    await expect(savedCards.filter({ hasText: detailPartNumber }).first()).toContainText('Compatibel (bewezen fitment)');

    // No fake stock/delivery/price claims and no e-mail collection in the hub
    await expect(page.locator('#machinegarage-parts-watch')).toContainText('Geen voorraad-, leverings- of prijsclaims.');
    expect(await page.locator('#machinegarage-reminder-prep input[type="email"]').count()).toBe(0);

    // Quantity + personal note are local only
    const cardFirst = savedSection.locator(`[data-psl-saved-part="${firstPartNumber}"]`).first();
    await cardFirst.locator('input[type="number"]').fill('3');
    await cardFirst.locator('input[type="number"]').blur();
    await expect.poll(async () => {
      const list = await storage(page, 'stihl_machinegarage_parts_v1');
      return (list || []).some((p) => p.part_number === firstPartNumber && p.quantity === 3);
    }).toBe(true);
    // The first card might be the model-less copy; assert at least one record has quantity 3 and note.
    const cardWithNote = savedSection.locator(`[data-psl-saved-part="${firstPartNumber}"]`).first();
    await cardWithNote.locator('textarea').fill('Mijn persoonlijke notitie');
    await cardWithNote.locator('[data-psl-save-note]').click();
    await expect(cardWithNote).toContainText('Notitie lokaal opgeslagen');
    const storedAfterNote = await storage(page, 'stihl_machinegarage_parts_v1');
    expect(storedAfterNote.some((p) => p.note === 'Mijn persoonlijke notitie')).toBe(true);
    expect(storedAfterNote.some((p) => p.quantity === 3)).toBe(true);

    // Mark as purchased -> received -> installed
    await cardWithNote.locator('[data-psl-status-step="PURCHASED"]').click();
    await expect.poll(async () => (await storage(page, 'stihl_machinegarage_parts_v1')).some((p) => p.status === 'PURCHASED')).toBe(true);
    const purchasedCard = savedSection.locator(`[data-psl-saved-part="${firstPartNumber}"]`).first();
    await purchasedCard.locator('[data-psl-status-step="RECEIVED"]').click();
    await expect.poll(async () => (await storage(page, 'stihl_machinegarage_parts_v1')).some((p) => p.status === 'RECEIVED')).toBe(true);
    const receivedCard = savedSection.locator(`[data-psl-saved-part="${firstPartNumber}"]`).first();
    await receivedCard.locator('[data-psl-status-step="INSTALLED"]').click();
    await expect.poll(async () => (await storage(page, 'stihl_machinegarage_parts_v1')).some((p) => p.status === 'INSTALLED')).toBe(true);

    // Local backup export, removal and import
    const [backupDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-psl-backup-export="true"]').click()
    ]);
    const backupPath = await backupDownload.path();
    const backupDoc = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    expect(backupDoc.format).toBe('stihldecoder-machinegarage-parts-backup');
    expect(backupDoc.saved_parts.length).toBe(2);
    expect(backupDoc.saved_parts.some((p) => p.note === 'Mijn persoonlijke notitie')).toBe(true);
    await savedSection.locator('[data-psl-remove-saved]').first().click();
    await expect(savedSection.locator('[data-psl-saved-part]')).toHaveCount(1);
    await page.locator('input[data-psl-backup-import="true"]').setInputFiles(backupPath);
    await expect(page.locator('#machinegarage-saved-parts [data-psl-saved-part]')).toHaveCount(2);
    await expect(page.locator('[data-psl-hub-flash="true"]')).toContainText('Back-up geïmporteerd');

    // No pop-ups, no page errors, and no real affiliate link was opened
    expect(await page.evaluate(() => window.__p137Dialogs || [])).toEqual([]);
    expect(pageErrors).toEqual([]);
    await assertNoPageOverflow(page);
  });

  test('NL desktop: Parts Watch follow statuses, availability notifications, new offer never counted as new unique, consent gate', async ({ page, context }) => {
    test.setTimeout(90000);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    const telemetryPosts = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/api/telemetry/event')) telemetryPosts.push(req.url());
    });
    await blockRealAffiliate(page);
    await installTelemetrySpy(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    // Click "Onderdeel volgen" on a real model parts row without verified direct offer.
    await page.goto(NL_PARTS_PATH);
    const watchBtn = page.locator('[data-psl-watch]').first();
    await expect(watchBtn).toBeVisible();
    const watchPart = await watchBtn.getAttribute('data-part-number');
    expect(watchPart).toMatch(/^\d{11}$/);
    await watchBtn.click();
    await expect(watchBtn).toContainText('Wordt gevolgd ✓');
    await expect.poll(async () => {
      const items = await storage(page, 'stihl_machinegarage_watch_v1');
      return (items || []).some((i) => i.part_number === watchPart && i.market === 'NL');
    }).toBe(true);

    // Availability check for a watched part with a verified offer (synthetic snapshot, no real affiliate link).
    const fulfillAvailability = async (offers) => {
      await page.route('**/api/database-monitor/parts-watch.json*', (route) => {
        const url = new URL(route.request().url());
        const parts = (url.searchParams.get('parts') || '').split(',');
        const payload = { schema_version: 'phase137-parts-watch-v1', market: 'NL', parts: {} };
        for (const pn of parts) {
          if (!pn) continue;
          payload.parts[pn] = {
            part_number: pn,
            market: 'NL',
            available: offers.length > 0,
            offer_count: offers.length,
            offers,
            needs_evidence: false,
            status: offers.length > 0 ? 'AVAILABLE' : 'NO_VERIFIED_OFFER'
          };
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
      });
    };

    // First availability -> first buy opportunity notification (counts as new unique).
    await fulfillAvailability([{ provider: 'amazon', marketplace: 'amazon.nl' }]);
    await page.goto(NL_HUB_PATH);
    await waitHubReady(page);
    const notifications = page.locator('#machinegarage-parts-notifications');
    await expect(notifications).toContainText('Eerste geverifieerde koopmogelijkheid beschikbaar');
    await expect(notifications).toContainText(watchPart);
    await expect(page.locator('#machinegarage-watchlist')).toContainText('Beschikbaar');
    const afterFirst = await storage(page, 'stihl_machinegarage_watch_v1');
    const firstItem = afterFirst.find((i) => i.part_number === watchPart && i.market === 'NL');
    expect(firstItem.status).toBe('AVAILABLE');
    expect(firstItem.notification.type).toBe('FIRST_AVAILABILITY');
    expect(firstItem.notification.counts_as_new_unique_buyable).toBe(true);
    await expect.poll(async () => (await getEvents(page)).some((e) => e.name === 'machinegarage_watch_availability' && e.params.action_context === 'WATCH_AVAILABILITY_FIRST')).toBe(true);

    // A new supplier on an already buyable part is NOT a new unique buy opportunity.
    await page.unroute('**/api/database-monitor/parts-watch.json*');
    await fulfillAvailability([{ provider: 'amazon', marketplace: 'amazon.nl' }, { provider: 'ebay', marketplace: 'ebay.nl' }]);
    await page.goto(NL_HUB_PATH);
    await waitHubReady(page);
    await expect(page.locator('#machinegarage-parts-notifications')).toContainText('Nieuwe leverancier beschikbaar');
    await expect(page.locator('#machinegarage-parts-notifications')).toContainText('Geen nieuwe unieke koopmogelijkheid');
    const afterSecond = await storage(page, 'stihl_machinegarage_watch_v1');
    const secondItem = afterSecond.find((i) => i.part_number === watchPart && i.market === 'NL');
    expect(secondItem.notification.type).toBe('NEW_SUPPLIER');
    expect(secondItem.notification.counts_as_new_unique_buyable).toBe(false);
    expect(secondItem.has_ever_been_available).toBe(true);
    const eventsAfterSecond = await getEvents(page);
    expect(eventsAfterSecond.filter((e) => e.name === 'machinegarage_watch_availability' && e.params.action_context === 'WATCH_AVAILABILITY_FIRST').length).toBe(1);
    expect(eventsAfterSecond.some((e) => e.name === 'machinegarage_watch_availability' && e.params.action_context === 'WATCH_AVAILABILITY_OFFER')).toBe(true);

    // Mark notification seen, then withdrawal/expired status.
    await page.locator('[data-psl-notification-seen]').first().click();
    await expect.poll(async () => (await storage(page, 'stihl_machinegarage_watch_v1')).find((i) => i.part_number === watchPart && i.market === 'NL').notification.seen).toBe(true);
    await page.unroute('**/api/database-monitor/parts-watch.json*');
    await fulfillAvailability([]);
    await page.goto(NL_HUB_PATH);
    await waitHubReady(page);
    await expect(page.locator('#machinegarage-watchlist')).toContainText('Niet meer beschikbaar');
    const afterExpired = await storage(page, 'stihl_machinegarage_watch_v1');
    expect(afterExpired.find((i) => i.part_number === watchPart && i.market === 'NL').notification.type).toBe('OFFER_EXPIRED');

    // Remove watch item.
    await page.locator('[data-psl-remove-watch]').first().click();
    await expect(page.locator('#machinegarage-watchlist')).toContainText('Geen gevolgde onderdelen');

    // Consent gate: without consent no telemetry POST is sent, with consent it is.
    await page.unroute('**/api/database-monitor/parts-watch.json*');
    telemetryPosts.length = 0;
    await page.evaluate(() => localStorage.removeItem('stihl_machinegarage_demand_local_v1'));
    await page.goto(NL_PARTS_PATH);
    await page.locator('[data-psl-save]').nth(1).click();
    await expect(page.locator('[data-psl-save]').nth(1)).toContainText('Bewaard ✓');
    await page.waitForTimeout(500);
    expect(telemetryPosts.length, 'no telemetry request without consent').toBe(0);
    expect(await page.evaluate(() => (document.cookie.includes('stihl_cookie_consent=granted')))).toBe(false);

    const origin = new URL(page.url()).origin;
    await context.addCookies([{ name: 'stihl_cookie_consent', value: 'granted', url: origin }]);
    await page.addInitScript(() => { try { localStorage.setItem('stihl_cookie_consent', 'granted'); } catch {} });
    telemetryPosts.length = 0;
    await page.goto(NL_PARTS_PATH);
    const requestPromise = page.waitForRequest((req) => req.method() === 'POST' && req.url().includes('/api/telemetry/event'), { timeout: 10000 });
    await page.locator('[data-psl-save]').nth(2).click();
    const telemetryReq = await requestPromise;
    expect(telemetryReq.method()).toBe('POST');
    expect(telemetryReq.postData() || '').toContain('machinegarage_part_saved');
    await expect.poll(() => telemetryPosts.length).toBeGreaterThan(0);

    expect(await page.evaluate(() => window.__p137Dialogs || [])).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('NL desktop: personal maintenance tasks, costs, history, ICS export and trust checks', async ({ page }) => {
    test.setTimeout(60000);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await blockRealAffiliate(page);
    await installTelemetrySpy(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(NL_HUB_PATH);
    await waitHubReady(page);

    const tasks = page.locator('#machinegarage-personal-tasks');
    await expect(tasks).toContainText('Eigene herinneringen'.replace('Eigene', 'Eigen'));
    await expect(tasks).toContainText('gescheiden van officieel gedocumenteerde onderhoudsintervallen');
    await tasks.locator('[data-psl-task-form] input[type="text"]').fill('Ketting scherpen');
    await tasks.locator('[data-psl-task-form] input[type="date"]').fill('2027-01-15');
    await tasks.locator('[data-psl-task-add="true"]').click();
    await expect(tasks).toContainText('Ketting scherpen');
    await expect(tasks).toContainText('Eigen herinnering – geen officieel interval');
    const storedTask = (await storage(page, 'stihl_machinegarage_personal_tasks_v1'))[0];
    expect(storedTask.source).toBe('USER_PLANNED');
    expect(storedTask.official_interval).toBe(false);

    // Complete with cost
    await tasks.locator('[data-psl-task-id] input[type="number"]').fill('12.50');
    await tasks.locator('[data-psl-task-complete]').click();
    await expect(tasks.locator('[data-psl-task-history]')).toContainText('Ketting scherpen');
    await expect(tasks.locator('[data-psl-task-history]')).toContainText('€ 12,50');
    await expect(tasks.locator('[data-psl-task-history]')).toContainText('Totale kosten afgeronde taken: € 12,50');
    const completedTask = (await storage(page, 'stihl_machinegarage_personal_tasks_v1'))[0];
    expect(completedTask.status).toBe('COMPLETED');
    expect(completedTask.cost_eur).toBe(12.5);

    // Add a second planned task and export .ics (local, no e-mail, no serial/notes)
    await tasks.locator('[data-psl-task-form] input[type="text"]').fill('Luchtfilter controleren');
    await tasks.locator('[data-psl-task-form] input[type="date"]').fill('2027-01-16');
    await tasks.locator('[data-psl-task-add="true"]').click();
    await expect(tasks).toContainText('Luchtfilter controleren');
    const [icsDownload] = await Promise.all([
      page.waitForEvent('download'),
      tasks.locator('[data-psl-tasks-ics="true"]').click()
    ]);
    const icsContent = await assertIcsHasNoSecrets(icsDownload, '20270116');
    expect(icsContent).toContain('Eigen herinnering: Luchtfilter controleren');
    expect(icsContent).toContain('Geen officieel STIHL-onderhoudsinterval');

    // Trust: no pop-ups, no e-mail input, no personal data in SSR/monitor source assumptions
    expect(await page.evaluate(() => window.__p137Dialogs || [])).toEqual([]);
    expect(await page.locator('#machinegarage-parts-watch input[type="email"]').count()).toBe(0);
    expect(pageErrors).toEqual([]);
    await assertNoPageOverflow(page);
  });

  test('DE desktop parity: save from Ersatzteile, German parts list/watch/tasks, German ICS', async ({ page }) => {
    test.setTimeout(90000);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await blockRealAffiliate(page);
    await installTelemetrySpy(page);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto(DE_PARTS_PATH);
    const saveBtn = page.locator('[data-psl-save]').first();
    await expect(saveBtn).toBeVisible();
    await expect(saveBtn).toContainText('Teil merken');
    const partNumber = await saveBtn.getAttribute('data-part-number');
    await saveBtn.click();
    await expect(saveBtn).toContainText('Gemerkt ✓');
    const watchBtn = page.locator('[data-psl-watch]').first();
    await expect(watchBtn).toContainText('Teil beobachten');
    await watchBtn.click();
    await expect(watchBtn).toContainText('Wird beobachtet ✓');

    await page.goto(DE_HUB_PATH);
    await waitHubReady(page);
    const hub = page.locator('#machinegarage-parts-watch');
    await expect(hub).toContainText('Meine Teileliste & Teile-Watch');
    await expect(page.locator('#machinegarage-saved-parts')).toContainText('Gespeicherte Teile (1)');
    await expect(page.locator(`#machinegarage-saved-parts [data-psl-saved-part="${partNumber}"]`).first()).toContainText('Kompatibel (durch Fitment belegt)');
    await expect(page.locator('#machinegarage-watchlist')).toContainText('Teile-Watch');

    // Mark as purchased in German
    await page.locator('#machinegarage-saved-parts [data-psl-status-step="PURCHASED"]').first().click();
    await expect.poll(async () => (await storage(page, 'stihl_machinegarage_parts_v1')).some((p) => p.part_number === partNumber && p.status === 'PURCHASED')).toBe(true);

    // German personal task + ICS
    const tasks = page.locator('#machinegarage-personal-tasks');
    await expect(tasks).toContainText('Eigene Wartungsaufgaben');
    await tasks.locator('[data-psl-task-form] input[type="text"]').fill('Kette schärfen');
    await tasks.locator('[data-psl-task-form] input[type="date"]').fill('2027-02-02');
    await tasks.locator('[data-psl-task-add="true"]').click();
    await expect(tasks).toContainText('Kette schärfen');
    const [deIcs] = await Promise.all([
      page.waitForEvent('download'),
      tasks.locator('[data-psl-tasks-ics="true"]').click()
    ]);
    const deContent = await assertIcsHasNoSecrets(deIcs, '20270202');
    expect(deContent).toContain('PRODID:-//STIHLDecoder//Machinegarage Personal Tasks//DE');
    expect(deContent).toContain('Kein offizielles STIHL-Wartungsintervall');

    // German part page shows controls and model select
    await page.goto(`/de/ersatzteil/${partNumber}/`);
    await expect(page.locator('[data-psl-save]').first()).toBeVisible();
    await expect(page.locator('[data-psl-controls]').first()).toContainText('Teil merken');
    expect(await page.locator('[data-psl-model-select]').count()).toBeGreaterThan(0);

    expect(await page.evaluate(() => window.__p137Dialogs || [])).toEqual([]);
    expect(pageErrors).toEqual([]);
    await assertNoPageOverflow(page);
  });

  test('Mobile 360 and 390: save from model parts, hub renders without overflow, no pop-ups', async ({ browser }) => {
    test.setTimeout(90000);
    for (const width of [360, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 800 },
        isMobile: true,
        hasTouch: true,
        extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.137' }
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      await blockRealAffiliate(page);
      await installTelemetrySpy(page);

      await page.goto(NL_PARTS_PATH);
      const saveBtn = page.locator('[data-psl-save]').first();
      await expect(saveBtn).toBeVisible();
      const box = await saveBtn.boundingBox();
      expect(box.width).toBeGreaterThan(60);
      expect(box.height).toBeGreaterThanOrEqual(32);
      const pn = await saveBtn.getAttribute('data-part-number');
      await saveBtn.click();
      await expect(saveBtn).toContainText('Bewaard ✓');

      await page.goto(NL_HUB_PATH);
      await waitHubReady(page);
      await expect(page.locator('#machinegarage-saved-parts')).toBeVisible();
      await expect(page.locator(`#machinegarage-saved-parts [data-psl-saved-part="${pn}"]`).first()).toBeVisible();
      await assertNoPageOverflow(page);
      expect(await page.evaluate(() => window.__p137Dialogs || [])).toEqual([]);
      expect(pageErrors).toEqual([]);
      await context.close();
    }
  });
});
