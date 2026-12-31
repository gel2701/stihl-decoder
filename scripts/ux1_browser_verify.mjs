/**
 * UX-1 browser verification (desktop + mobile, NL + DE).
 * Run against a local server: UX1_BASE_URL=http://127.0.0.1:3003 node scripts/ux1_browser_verify.mjs
 * Writes screenshots to output/ux1/screenshots and a JSON report next to them.
 * Does NOT open external affiliate links or perform test purchases.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { getSafeModelPath, getSafeModelPartsPath } from '../src/publicationRules.js';
import { getDeModelPath, getDeModelPartsPath } from '../src/i18n/dePublication.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const BASE = process.env.UX1_BASE_URL || 'http://127.0.0.1:3003';
const SHOTS = path.join(rootDir, 'output', 'ux1', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const results = [];
let failed = 0;

function model(slug, name) {
  const m = database.models.find((x) => x.slug === slug || (x.id && String(x.id).replace(/_/g, '-') === slug) || x.model_name === name);
  if (!m) throw new Error(`model missing: ${slug}`);
  return m;
}

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail ?? null });
    console.log(`PASS ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  } catch (error) {
    failed += 1;
    results.push({ name, ok: false, error: error.message });
    console.error(`FAIL ${name} — ${error.message}`);
  }
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
const desktop = await browser.newContext({ viewport: { width: 1366, height: 900 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' });
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
// Sticky CTA intentionally hides while the cookie banner is open; test the consented mobile state.
await mobile.addCookies([{ name: 'stihl_cookie_consent', value: 'granted', url: BASE }]);
await mobile.addInitScript(() => { try { localStorage.setItem('stihl_cookie_consent', 'granted'); } catch (e) {} });
for (const ctx of [desktop, mobile]) ctx.setDefaultTimeout(10000);

const modelSlugs = [
  ['ms-192', 'MS 192'],
  ['ms-182', 'MS 182'],
  ['ms-211', 'MS 211'],
  ['ms-260', 'MS 260'],
  ['ms-261', 'MS 261'],
  ['fs-65', 'FS 65'],
  ['ts-360', 'TS 360'],
  ['ap-500-s', 'AP 500 S']
];
const viewerModels = new Set(['ms-182', 'ms-211', 'ms-260', 'ms-261', 'fs-65', 'ts-360']);

// 1. Model pages NL desktop/mobile: commercial actions + sticky mobile CTA; no page errors.
const desktopPage = await desktop.newPage();
desktopPage.setDefaultTimeout(10000);
const desktopErrors = [];
desktopPage.on('pageerror', (e) => desktopErrors.push(e.message));

for (const [slug, name] of modelSlugs) {
  const m = model(slug, name);
  await check(`NL model page commercial actions (${name})`, async () => {
    const res = await desktopPage.goto(`${BASE}${getSafeModelPath(m)}`, { waitUntil: 'domcontentloaded' });
    if (res.status() !== 200) throw new Error(`HTTP ${res.status()}`);
    await desktopPage.waitForSelector('[data-model-commercial-actions="true"]', { state: 'visible' });
    const searchInput = await desktopPage.locator('#model-page-parts-q').inputValue();
    if (!searchInput.toUpperCase().includes(name.split(' ')[0])) throw new Error(`search input missing model name: ${searchInput}`);
    return getSafeModelPath(m);
  });
}

const mobilePage = await mobile.newPage();
mobilePage.setDefaultTimeout(10000);
const mobileErrors = [];
mobilePage.on('pageerror', (e) => mobileErrors.push(e.message));
for (const [slug, name] of [['ms-192', 'MS 192'], ['fs-65', 'FS 65'], ['ms-260', 'MS 260'], ['ap-500-s', 'AP 500 S']]) {
  const m = model(slug, name);
  await check(`NL mobile sticky CTA visible without overflow (${name})`, async () => {
    await mobilePage.goto(`${BASE}${getSafeModelPath(m)}`, { waitUntil: 'domcontentloaded' });
    const sticky = mobilePage.locator('[data-sticky-mobile-cta="true"]');
    await sticky.waitFor({ state: 'visible' });
    const box = await sticky.boundingBox();
    if (!box || box.y + box.height > 850) throw new Error(`sticky not at bottom: ${JSON.stringify(box)}`);
    const overflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) throw new Error(`horizontal overflow ${overflow}px`);
    await shot(mobilePage, `nl-mobile-model-${slug}`);
    return `sticky y=${Math.round(box.y)} h=${Math.round(box.height)} overflow=${overflow}`;
  });
}

// 2. NL parts pages: viewer, position -> part -> buy panel, zoom; MS 192 no fabricated viewer.
for (const [slug, name] of modelSlugs) {
  const m = model(slug, name);
  await check(`NL parts page viewer contract (${name})`, async () => {
    const res = await desktopPage.goto(`${BASE}${getSafeModelPartsPath(m)}`, { waitUntil: 'domcontentloaded' });
    if (res.status() !== 200) throw new Error(`HTTP ${res.status()}`);
    const viewer = desktopPage.locator('[data-diagram-viewer="true"]');
    if (await viewer.count()) {
      await viewer.waitFor({ state: 'visible' });
      const nodes = await desktopPage.locator('[data-diagram-position-node="true"]').count();
      if (nodes < 1) throw new Error('viewer has 0 position nodes');
      await desktopPage.locator('[data-diagram-position-node="true"]').first().click();
      await desktopPage.waitForSelector('[data-diagram-panel-content="true"]:not(.hidden)');
      const panel = await desktopPage.evaluate(() => ({
        pos: document.querySelector('[data-diagram-panel-position="true"]')?.textContent || '',
        href: document.querySelector('[data-diagram-panel-detail-link="true"]')?.getAttribute('href') || '',
        selectedRows: document.querySelectorAll('.diagram-row-selected').length
      }));
      if (!panel.pos) throw new Error('selected position not shown in panel');
      if (!panel.href.startsWith('/onderdeelnummer/')) throw new Error(`bad detail link ${panel.href}`);
      if (panel.selectedRows < 1) throw new Error('part row not highlighted');
      const before = await desktopPage.locator('[data-diagram-canvas="true"]').getAttribute('style');
      await desktopPage.locator('[data-diagram-zoom="in"]').click();
      const after = await desktopPage.locator('[data-diagram-canvas="true"]').getAttribute('style');
      if (before === after) throw new Error('zoom did not change canvas transform');
      if (slug === 'ms-260') await shot(desktopPage, 'nl-desktop-ms260-parts-diagram');
      return `nodes=${nodes} pos=${panel.pos} rows=${panel.selectedRows}`;
    }
    if (slug !== 'ms-192') throw new Error('viewer missing for model with verified positions');
    await desktopPage.waitForSelector('[data-parts-list-actions="true"], table, article', { state: 'visible' }).catch(() => {});
    return 'no viewer (0 verified positions), no fabricated nodes';
  });
}

// 3. NL commercial route: FS 65 carburetor spec link -> search results -> part detail -> back to results.
await check('NL FS 65 carburetor spec link routes to Walbro parts search', async () => {
  const m = model('fs-65', 'FS 65');
  await desktopPage.goto(`${BASE}${getSafeModelPath(m)}`, { waitUntil: 'domcontentloaded' });
  const link = desktopPage.locator('[data-spec-parts-link="carburateur"]');
  await link.waitFor({ state: 'visible' });
  const href = decodeURIComponent(await link.getAttribute('href'));
  if (!href.includes('FS 65') || !href.includes('Walbro')) throw new Error(`unexpected href ${href}`);
  await Promise.all([desktopPage.waitForURL(/\/onderdelen\/\?q=/, { waitUntil: 'domcontentloaded' }), link.click()]);
  await desktopPage.waitForLoadState('domcontentloaded');
  const text = await desktopPage.locator('main').innerText();
  if (!/4170 120 0602|Carburateur Wyl-135/i.test(text)) throw new Error('Walbro carburetor not shown');
  await shot(desktopPage, 'nl-desktop-fs65-walbro-search');
  return href;
});

await check('chainsaw diagnosis page puts parts before technical checklist (NL + DE)', async () => {
  await desktopPage.goto(`${BASE}/gidsen/stihl-kettingzaag-start-niet/?model=ms-261#diagnose`, { waitUntil: 'domcontentloaded' });
  const quick = desktopPage.locator('[data-diagnosis-quick-parts="true"]');
  await quick.waitFor({ state: 'visible' });
  const href = decodeURIComponent(await quick.getAttribute('href'));
  if (!href.includes('/kettingzagen/ms-261/onderdelen/')) throw new Error(`NL diagnosis parts link unexpected: ${href}`);
  const order = await desktopPage.evaluate(() => {
    const parts = document.querySelector('[data-diagnosis-parts="true"]');
    const steps = document.querySelector('.start-diagnosis-check ul.list-disc');
    return parts && steps ? Boolean(parts.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING) : false;
  });
  if (!order) throw new Error('NL parts block does not precede technical steps');
  await shot(desktopPage, 'nl-desktop-diagnosis-ms261');
  await desktopPage.goto(`${BASE}/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=ms-261#diagnose`, { waitUntil: 'domcontentloaded' });
  const deQuick = desktopPage.locator('[data-diagnosis-quick-parts="true"]');
  await deQuick.waitFor({ state: 'visible' });
  const deHref = decodeURIComponent(await deQuick.getAttribute('href'));
  if (!deHref.includes('/de/kettingzagen/ms-261/ersatzteile/')) throw new Error(`DE diagnosis parts link unexpected: ${deHref}`);
  return `NL ${href} | DE ${deHref}`;
});

await check('NL search MS 182 Griffschale -> part detail -> back preserves results', async () => {
  await desktopPage.goto(`${BASE}/onderdelen/?q=${encodeURIComponent('MS 182 Griffschale')}`, { waitUntil: 'domcontentloaded' });
  const body = await desktopPage.locator('main').innerText();
  if (!body.includes('1148 791 0600')) throw new Error('part 1148 791 0600 not shown');
  await shot(desktopPage, 'nl-desktop-search-ms182-griffschale');
  const partLink = desktopPage.locator('a[href="/onderdeelnummer/11487910600/"]:visible').first();
  await Promise.all([desktopPage.waitForURL(/\/onderdeelnummer\/11487910600\//, { waitUntil: 'domcontentloaded' }), partLink.click()]);
  await desktopPage.waitForLoadState('domcontentloaded');
  const back = desktopPage.locator('#back-to-search-results');
  await back.waitFor({ state: 'visible' });
  await shot(desktopPage, 'nl-desktop-part-11487910600');
  await Promise.all([desktopPage.waitForURL(/\/onderdelen\/\?q=/, { waitUntil: 'domcontentloaded' }), back.click()]);
  await desktopPage.waitForLoadState('domcontentloaded');
  const q = await desktopPage.locator('#parts-query-input, input[name="q"]').first().inputValue();
  if (!q.includes('MS 182 Griffschale')) throw new Error(`query lost after back: ${q}`);
  return `query preserved: ${q}`;
});

await check('NL search preserves model filter and no-results state keeps query', async () => {
  await desktopPage.goto(`${BASE}/onderdelen/?q=carburateur&model=ms-182`, { waitUntil: 'domcontentloaded' });
  const hidden = await desktopPage.locator('input[name="model"]').first().inputValue().catch(() => '');
  if (hidden !== 'ms-182') throw new Error(`model filter hidden value: "${hidden}"`);
  const linkHrefs = await desktopPage.locator('a[href*="model=ms-182"]').count();
  if (linkHrefs < 1) throw new Error('filter/pagination links dropped model=ms-182');
  await desktopPage.goto(`${BASE}/onderdelen/?q=${encodeURIComponent('zzzxnonexistentpart999')}`, { waitUntil: 'domcontentloaded' });
  const body = await desktopPage.locator('main').innerText();
  if (!/geen|niet gevonden|0 onderdelen/i.test(body)) throw new Error('no-results message missing');
  const q = await desktopPage.locator('input[name="q"]').first().inputValue();
  if (!q.includes('zzzxnonexistentpart999')) throw new Error('no-results query not preserved');
});

// 4. DE parity: model page, parts viewer, search, part detail, passport note.
desktop.setDefaultTimeout(10000);
mobile.setDefaultTimeout(10000);
const dePage = await desktop.newPage();
dePage.setDefaultTimeout(10000);
const deErrors = [];
dePage.on('pageerror', (e) => deErrors.push(e.message));

for (const [slug, name] of [['ms-182', 'MS 182'], ['fs-65', 'FS 65'], ['ms-260', 'MS 260'], ['ts-360', 'TS 360'], ['ap-500-s', 'AP 500 S']]) {
  const m = model(slug, name);
  await check(`DE model + parts parity (${name})`, async () => {
    const res = await dePage.goto(`${BASE}${getDeModelPath(m)}`, { waitUntil: 'domcontentloaded' });
    if (res.status() !== 200) throw new Error(`model HTTP ${res.status()}`);
    await dePage.waitForSelector('[data-de-model-commercial-actions="true"]', { state: 'visible' });
    if (slug === 'fs-65') {
      const href = decodeURIComponent(await dePage.locator('[data-de-spec-parts-link="vergaser"]').getAttribute('href'));
      if (!href.includes('Walbro')) throw new Error(`DE carburetor link missing Walbro: ${href}`);
      await shot(dePage, 'de-desktop-fs65-model');
    }
    const res2 = await dePage.goto(`${BASE}${getDeModelPartsPath(m)}`, { waitUntil: 'domcontentloaded' });
    if (res2.status() !== 200) throw new Error(`parts HTTP ${res2.status()}`);
    if (await dePage.locator('[data-diagram-viewer="true"]').count()) {
      await dePage.waitForSelector('[data-diagram-viewer="true"]', { state: 'visible' });
      const nodes = await dePage.locator('[data-diagram-position-node="true"]').count();
      if (nodes < 1) throw new Error('DE viewer has 0 nodes');
      const detailLinks = await dePage.locator('a[href^="/de/ersatzteil/"]').count();
      if (detailLinks < 1) throw new Error('DE detail links missing');
      if (slug === 'ms-260') await shot(dePage, 'de-desktop-ms260-parts-diagram');
      return `nodes=${nodes}`;
    }
    if (slug !== 'ms-192') throw new Error('DE viewer missing for model with verified positions');
    return 'no viewer (0 verified positions)';
  });
}

await check('DE search MS 182 Griffschale and FS 65 Walbro', async () => {
  let res = await dePage.goto(`${BASE}/de/ersatzteile/?q=${encodeURIComponent('MS 182 Griffschale')}`, { waitUntil: 'domcontentloaded' });
  if (res.status() !== 200) throw new Error(`DE search HTTP ${res.status()}`);
  let body = await dePage.locator('main').innerText();
  if (!body.includes('1148 791 0600')) throw new Error('DE search missing 1148 791 0600');
  await shot(dePage, 'de-desktop-search-ms182-griffschale');
  await dePage.goto(`${BASE}/de/ersatzteile/?q=${encodeURIComponent('FS 65 Walbro')}`, { waitUntil: 'domcontentloaded' });
  body = await dePage.locator('main').innerText();
  if (!body.includes('4170 120 0602')) throw new Error('DE search missing Walbro carburetor');
  const partLink = dePage.locator('a[href="/de/ersatzteil/41701200602/"]:visible').first();
  await Promise.all([dePage.waitForURL(/\/de\/ersatzteil\/41701200602\//, { waitUntil: 'domcontentloaded' }), partLink.click()]);
  await dePage.waitForLoadState('domcontentloaded');
  await dePage.locator('#de-back-to-search-results').waitFor({ state: 'visible' });
  await shot(dePage, 'de-desktop-part-41701200602');
  await dePage.goto(`${BASE}/de/ersatzteile/?q=${encodeURIComponent('zzzxnonexistentpart999')}`, { waitUntil: 'domcontentloaded' });
  body = await dePage.locator('main').innerText();
  if (!/Keine Teile/i.test(body)) throw new Error('DE no-results state missing');
});

// 5. Telemetry with consent: funnel events fire and carry no serial/PII.
const consentDesktop = await browser.newContext({ viewport: { width: 1366, height: 900 }, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' });
const telEvents = [];
const networkBeacons = [];
await consentDesktop.addCookies([{ name: 'stihl_cookie_consent', value: 'granted', url: BASE }]);
await consentDesktop.exposeFunction('__ux1RecordBeacon', (body) => {
  try { telEvents.push(JSON.parse(body)); } catch (e) {}
});
await consentDesktop.addInitScript(() => {
  try { localStorage.setItem('stihl_cookie_consent', 'granted'); } catch (e) {}
  try {
    const orig = navigator.sendBeacon ? navigator.sendBeacon.bind(navigator) : null;
    if (orig && !navigator.__ux1Wrapped) {
      navigator.__ux1Wrapped = true;
      navigator.sendBeacon = function(url, data) {
        try {
          if (String(url).includes('/api/telemetry/event') && data && typeof data.text === 'function') {
            data.text().then(function(t) { try { window.__ux1RecordBeacon(t); } catch (e) {} });
          }
        } catch (e) {}
        return orig(url, data);
      };
    }
  } catch (e) {}
});
consentDesktop.setDefaultTimeout(10000);
const telPage = await consentDesktop.newPage();
telPage.setDefaultTimeout(10000);
telPage.on('request', (req) => {
  if (req.url().includes('/api/telemetry/event') && req.method() === 'POST') networkBeacons.push(req.url());
});
const telErrors = [];
telPage.on('pageerror', (e) => telErrors.push(e.message));

await check('telemetry funnel events fire on search, diagram, and part detail', async () => {
  await telPage.goto(`${BASE}/onderdelen/?q=${encodeURIComponent('MS 182 Griffschale')}`, { waitUntil: 'domcontentloaded' });
  await telPage.waitForTimeout(700);
  const m260 = model('ms-260', 'MS 260');
  await telPage.goto(`${BASE}${getSafeModelPartsPath(m260)}`, { waitUntil: 'domcontentloaded' });
  await telPage.waitForTimeout(300);
  const telViewer = telPage.locator('[data-diagram-viewer="true"]');
  if (await telViewer.count()) {
    await telViewer.scrollIntoViewIfNeeded();
    await telPage.waitForTimeout(600);
  }
  const firstNode = telPage.locator('[data-diagram-position-node="true"]').first();
  if (await firstNode.count()) {
    await firstNode.click();
    await telPage.waitForTimeout(400);
  }
  await telPage.goto(`${BASE}/onderdeelnummer/11487910600/`, { waitUntil: 'domcontentloaded' });
  await telPage.waitForTimeout(900);
  const names = telEvents.map((e) => e.event_type);
  for (const required of ['parts_search', 'parts_search_success', 'parts_diagram_open', 'parts_diagram_position_click', 'part_detail_view']) {
    if (!names.includes(required)) throw new Error(`missing event ${required}; got ${[...new Set(names)].join(',')}`);
  }
  if (names.some((n) => n === 'affiliate_click')) throw new Error('unexpected affiliate_click during passive telemetry check');
  if (networkBeacons.length < 3) throw new Error(`expected real telemetry requests, got ${networkBeacons.length}`);
  const serialized = JSON.stringify(telEvents);
  if (/serienummer|serial_number|\b\d{9}\b/.test(serialized)) throw new Error('telemetry payload contains serial field or 9-digit serial-like value');
  return `events=${[...new Set(names)].join(',')} requests=${networkBeacons.length}`;
});

// 6. AP 500 S passport flow (NL) with consent, verify passport_start / passport_complete and missing-serial action.
await check('AP 500 S passport: start/complete events and follow-up action for missing serial', async () => {
  telEvents.length = 0;
  await telPage.goto(`${BASE}/stihl-paspoort/#add=ap-500-s`, { waitUntil: 'domcontentloaded' });
  await telPage.waitForSelector('#modal-add:not(.hidden)', { timeout: 8000 });
  await shot(telPage, 'nl-desktop-passport-ap500s-add');
  telPage.once('dialog', (d) => d.accept());
  const checkbox = telPage.locator('#check-confirm-model');
  if (await checkbox.count() && !(await checkbox.isChecked())) await checkbox.check({ force: true });
  await telPage.locator('#form-add-machine button[type="submit"]').click();
  await telPage.waitForSelector('#modal-passport:not(.hidden)', { timeout: 8000 });
  await telPage.waitForTimeout(500);
  const detail = await telPage.evaluate(() => {
    const modal = document.getElementById('modal-passport');
    const text = modal ? modal.innerText : '';
    const addBtn = [...(modal ? modal.querySelectorAll('button,a') : [])].find((el) => /Serienummer toevoegen/i.test(el.textContent || ''));
    return {
      hasModel: /AP 500 S/.test(text),
      hasNoSerialStatus: /Nog niet toegevoegd|Niet ingevuld/.test(text),
      hasAddAction: Boolean(addBtn && addBtn.offsetParent !== null),
      hasGarageDistinction: Boolean(document.querySelector('[data-garage-passport-distinction="true"]')),
      textSample: text.slice(0, 140)
    };
  });
  if (!detail.hasModel) throw new Error('passport modal does not show AP 500 S');
  if (!detail.hasNoSerialStatus) throw new Error('passport modal does not mark missing serial');
  if (!detail.hasAddAction) throw new Error('passport modal lacks visible "Serienummer toevoegen" follow-up action');
  if (!detail.hasGarageDistinction) throw new Error('garage vs passport distinction missing');
  await shot(telPage, 'nl-desktop-passport-ap500s-detail');
  const names = telEvents.map((e) => e.event_type);
  for (const required of ['passport_start', 'passport_complete']) {
    if (!names.includes(required)) throw new Error(`missing ${required}; got ${[...new Set(names)].join(',')}`);
  }
  return { hasModel: detail.hasModel, hasAddAction: detail.hasAddAction, events: [...new Set(names)].join(',') };
});

await check('DE passport page shows garage/passport distinction without serial', async () => {
  const res = await dePage.goto(`${BASE}/de/maschinenpass/`, { waitUntil: 'domcontentloaded' });
  if (res.status() !== 200) throw new Error(`HTTP ${res.status()}`);
  const note = dePage.locator('[data-garage-passport-distinction="true"]');
  await note.waitFor({ state: 'visible' });
  const text = await note.innerText();
  if (!/Maschinengarage/.test(text) || !/Maschinenpass/.test(text)) throw new Error(`distinction incomplete: ${text}`);
  await shot(dePage, 'de-desktop-maschinenpass');
  return text.slice(0, 90);
});

// 7. Consent gating: no telemetry requests without consent, mandatory for privacy.
await check('no telemetry requests without consent', async () => {
  const noConsent = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const p = await noConsent.newPage();
  const sent = [];
  p.on('request', (req) => { if (req.url().includes('/api/telemetry/event')) sent.push(req.url()); });
  await p.goto(`${BASE}/onderdelen/?q=${encodeURIComponent('MS 182 Griffschale')}`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(500);
  await p.goto(`${BASE}/onderdeelnummer/11487910600/`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(500);
  await noConsent.close();
  if (sent.length > 0) throw new Error(`telemetry sent without consent: ${sent.length}`);
  return '0 requests without consent';
});

await check('no uncaught JavaScript errors on tested pages', async () => {
  const errors = [...desktopErrors, ...mobileErrors, ...deErrors, ...telErrors];
  if (errors.length > 0) throw new Error(errors.slice(0, 3).join(' | '));
  return '0 page errors';
});

await browser.close();
const summary = { base: BASE, generatedAt: new Date().toISOString(), passed: results.length - failed, failed, results };
fs.writeFileSync(path.join(rootDir, 'output', 'ux1', 'browser_verification.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(`\nUX-1 browser verification: ${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
