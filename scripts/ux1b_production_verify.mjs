/**
 * UX-1B production verification (read-only browser checks).
 *
 * Runs against production by default. Never clicks an external affiliate link
 * and never performs a test purchase: affiliate destinations are inspected
 * from href attributes only. External affiliate/analytics requests are blocked
 * or ignored; at the end the run asserts that no affiliate host was opened.
 *
 * Usage:
 *   node scripts/ux1b_production_verify.mjs
 *   UX1B_BASE_URL=https://www.stihldecoder.nl UX1B_REQUIRE_VISUAL_FINDER=1 node scripts/ux1b_production_verify.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { getSafeModelPath, getSafeModelPartsPath, getSafeCategorySlug, getSafeModelSlug } from '../src/publicationRules.js';
import { getDeModelPath, getDeModelPartsPath } from '../src/i18n/dePublication.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const BASE = (process.env.UX1B_BASE_URL || 'https://www.stihldecoder.nl').replace(/\/$/, '');
const REQUIRE_VISUAL_FINDER = process.env.UX1B_REQUIRE_VISUAL_FINDER === '1';
const SHOTS = path.join(rootDir, 'output', 'ux1b', 'screenshots');
const OUT_DIR = path.join(rootDir, 'output', 'ux1b');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const results = [];
let failed = 0;
const externalAffiliateRequests = [];
const pageErrorsAll = [];

function model(slug, name) {
  const m = database.models.find((x) => x.slug === slug || (x.id && String(x.id).replace(/_/g, '-') === slug) || x.model_name === name);
  if (!m) throw new Error(`model missing in local catalog: ${slug}`);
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

function attachGuards(page, errors) {
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => { errors.push(e.message); pageErrorsAll.push(e.message); });
  page.on('request', (req) => {
    if (req.method() === 'GET' && /(amazon\.|ebay\.|awin\.|bol\.com|manomano\.)/i.test(req.url())) {
      externalAffiliateRequests.push(req.url());
    }
  });
}

async function safeGoto(page, url) {
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(150);
  return res;
}

const buyableBefore = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'production_before_buyable.json'), 'utf8'));
const versionSnapshot = await (await fetch(`${BASE}/api/version`, { headers: { 'User-Agent': 'STIHLDecoder-UX1B-verify/1.0' } })).json();
const buyableNow = await (await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { headers: { 'User-Agent': 'STIHLDecoder-UX1B-verify/1.0' } })).json();
fs.writeFileSync(path.join(OUT_DIR, 'production_after_buyable.json'), `${JSON.stringify(buyableNow, null, 2)}\n`, 'utf8');

await check('production version is live and healthy', async () => {
  if (versionSnapshot.environment !== 'production') throw new Error(`environment=${versionSnapshot.environment}`);
  if (!versionSnapshot.database?.connected || !versionSnapshot.database?.persistent) throw new Error('database not connected/persistent');
  return `${versionSnapshot.commit?.slice(0, 8)} deployed ${versionSnapshot.deployed_at}`;
});

await check('existing affiliate offers preserved (production buyable snapshot)', async () => {
  const beforeUnique = Number(buyableBefore.unique_parts_count);
  const afterUnique = Number(buyableNow.unique_parts_count);
  const beforeActive = Number(buyableBefore.active_offers_total);
  const afterActive = Number(buyableNow.active_offers_total);
  if (afterUnique < beforeUnique) throw new Error(`unique buyable parts dropped ${beforeUnique} -> ${afterUnique}`);
  if (afterActive < beforeActive) throw new Error(`ACTIVE offers dropped ${beforeActive} -> ${afterActive}`);
  const amazon = Number(buyableNow.amazon_active_offers_count);
  const ebay = Number(buyableNow.ebay_active_offers_count);
  if (amazon < Number(buyableBefore.amazon_active_offers_count)) throw new Error('Amazon ACTIVE offers dropped');
  if (ebay < Number(buyableBefore.ebay_active_offers_count)) throw new Error('eBay ACTIVE offers dropped');
  return `unique ${beforeUnique}->${afterUnique}; active ${beforeActive}->${afterActive}; amazon ${amazon}; ebay ${ebay}`;
});

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
const desktop = await browser.newContext({
  viewport: { width: 1366, height: 900 },
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
});
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
});
// Sticky CTA hides while the cookie banner is open; production validation tests the consented state.
await mobile.addCookies([{ name: 'stihl_cookie_consent', value: 'granted', url: BASE }]);
await mobile.addInitScript(() => { try { localStorage.setItem('stihl_cookie_consent', 'granted'); } catch (e) {} });

const desktopPage = await desktop.newPage();
const desktopErrors = [];
attachGuards(desktopPage, desktopErrors);
const mobilePage = await mobile.newPage();
const mobileErrors = [];
attachGuards(mobilePage, mobileErrors);
const dePage = await desktop.newPage();
const deErrors = [];
attachGuards(dePage, deErrors);

// 1. NL model pages: commercial actions, navigation, no overflow.
for (const [slug, name] of [['ms-192', 'MS 192'], ['ms-211', 'MS 211'], ['ms-260', 'MS 260'], ['ms-261', 'MS 261'], ['fs-65', 'FS 65'], ['ts-360', 'TS 360'], ['ap-500-s', 'AP 500 S']]) {
  await check(`NL model page commercial actions (${name})`, async () => {
    const m = model(slug, name);
    const res = await safeGoto(desktopPage, `${BASE}${getSafeModelPath(m)}`);
    if (res.status() !== 200) throw new Error(`HTTP ${res.status()}`);
    await desktopPage.waitForSelector('[data-model-commercial-actions="true"]', { state: 'visible' });
    const input = await desktopPage.locator('#model-page-parts-q').inputValue();
    if (!input.toUpperCase().includes(name.split(' ')[0])) throw new Error(`search input missing model name: ${input}`);
    const navLinks = await desktopPage.locator('header nav a').count();
    if (navLinks < 1) throw new Error('header navigation missing');
    const overflow = await desktopPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) throw new Error(`horizontal overflow ${overflow}px`);
    if (slug === 'ms-260') await shot(desktopPage, 'nl-desktop-ms260-model');
    return getSafeModelPath(m);
  });
}

// 2. NL viewer: MS 260 position -> part -> buy button; MS 192 variant viewer.
await check('NL MS 260 viewer: position -> part -> buy button in panel', async () => {
  const m = model('ms-260', 'MS 260');
  const res = await safeGoto(desktopPage, `${BASE}${getSafeModelPartsPath(m)}`);
  if (res.status() !== 200) throw new Error(`HTTP ${res.status()}`);
  const viewer = desktopPage.locator('[data-diagram-viewer="true"]');
  await viewer.waitFor({ state: 'visible' });
  const nodes = desktopPage.locator('[data-diagram-position-node="true"]');
  const nodeCount = await nodes.count();
  if (nodeCount < 1) throw new Error('viewer has 0 position nodes');
  let foundBuy = false;
  let foundDetail = '';
  let foundPos = '';
  const attempts = Math.min(nodeCount, 25);
  for (let i = 0; i < attempts; i += 1) {
    await nodes.nth(i).click();
    await desktopPage.waitForSelector('[data-diagram-panel-content="true"]:not(.hidden)');
    const panel = await desktopPage.evaluate(() => {
      const buyLinks = [...document.querySelectorAll('[data-diagram-panel-buy="true"] a[href]')].map((a) => ({
        href: a.getAttribute('href') || '',
        tag: a.getAttribute('data-affiliate-tag') || a.getAttribute('data-provider') || ''
      }));
      return {
        pos: document.querySelector('[data-diagram-panel-position="true"]')?.textContent || '',
        number: document.querySelector('[data-diagram-panel-number="true"]')?.textContent || '',
        name: document.querySelector('[data-diagram-panel-name="true"]')?.textContent || '',
        href: document.querySelector('[data-diagram-panel-detail-link="true"]')?.getAttribute('href') || '',
        compat: document.querySelector('[data-diagram-panel-compat="true"]')?.textContent || '',
        hasReplacementRow: Boolean(document.querySelector('[data-diagram-panel-replacement-row="true"]:not(.hidden)')),
        buyLinks
      };
    });
    if (!panel.pos || !panel.number || !panel.name || !panel.href.startsWith('/onderdeelnummer/')) throw new Error(`incomplete panel: ${JSON.stringify(panel)}`);
    if (REQUIRE_VISUAL_FINDER && !panel.compat.includes('STIHL MS 260')) throw new Error('panel compatibility missing');
    if (panel.buyLinks.length > 0) {
      const buy = panel.buyLinks[0];
      if (!/(amazon\.|ebay\.)/i.test(buy.href)) throw new Error(`panel buy link is not a marketplace URL: ${buy.href}`);
      if (!/[?&](tag|campid|mkrid|mkevt|mkcid|toolid|pubref|customid)=/i.test(buy.href)) throw new Error(`panel buy link lacks affiliate tracking: ${buy.href}`);
      foundBuy = true;
      foundDetail = panel.href;
      foundPos = panel.pos;
      break;
    }
  }
  if (!foundBuy) throw new Error('no direct buy button found in first 25 viewer positions');
  await shot(desktopPage, 'nl-desktop-ms260-viewer');
  return `pos=${foundPos} detail=${foundDetail} buy=tracked`;
});

await check('NL MS 192 C-E variant viewer and correct part link', async () => {
  const m = model('ms-192', 'MS 192');
  const res = await safeGoto(desktopPage, `${BASE}${getSafeModelPartsPath(m)}?variant=c_e#diagram-viewer`);
  if (res.status() !== 200) throw new Error(`HTTP ${res.status()}`);
  if (REQUIRE_VISUAL_FINDER) {
    await desktopPage.locator('[data-variant-prompt="true"], [data-parts-visual-finder="true"]').first().waitFor({ state: 'visible' }).catch(() => {});
  }
  const viewer = desktopPage.locator('[data-diagram-viewer="true"]');
  await viewer.waitFor({ state: 'visible' });
  const nodes = desktopPage.locator('[data-diagram-position-node="true"]');
  const count = await nodes.count();
  if (count < 1) throw new Error('MS 192 C-E viewer has 0 nodes');
  const nodePart = await nodes.first().getAttribute('data-part-number');
  await nodes.first().click();
  await desktopPage.waitForSelector('[data-diagram-panel-content="true"]:not(.hidden)');
  const href = await desktopPage.locator('[data-diagram-panel-detail-link="true"]').getAttribute('href');
  if (href !== `/onderdeelnummer/${nodePart}/`) throw new Error(`MS 192 detail link ${href} does not match ${nodePart}`);
  await shot(desktopPage, 'nl-desktop-ms192-variant-viewer');
  return `nodes=${count} part=${nodePart}`;
});

if (REQUIRE_VISUAL_FINDER) {
  await check('NL visual part-type finder: hotspot shows name, OEM, compatibility, replacement/buy route', async () => {
    const m = model('ms-192', 'MS 192');
    await safeGoto(desktopPage, `${BASE}${getSafeModelPartsPath(m)}?variant=c_e`);
    const finder = desktopPage.locator('[data-parts-visual-finder="true"]');
    await finder.waitFor({ state: 'visible' });
    const buttons = finder.locator('[data-visual-type]');
    if ((await buttons.count()) < 4) throw new Error('visual finder has too few recognized part types');
    await finder.locator('[data-visual-type="sparkplug"], [data-visual-type="carburetor"]').first().click();
    await desktopPage.waitForSelector('[data-visual-panel-content="true"]:not(.hidden)');
    const panel = await desktopPage.evaluate(() => {
      const root = document.querySelector('[data-parts-visual-finder="true"]');
      const firstCard = root.querySelector('[data-visual-panel-list] article');
      const buyLinks = [...(firstCard ? firstCard.querySelectorAll('a[href]') : [])].map((a) => a.getAttribute('href') || '');
      return {
        title: root.querySelector('[data-visual-panel-title]')?.textContent || '',
        count: firstCard ? root.querySelectorAll('[data-visual-panel-list] article').length : 0,
        text: firstCard ? firstCard.innerText : '',
        links: buyLinks
      };
    });
    if (!panel.count) throw new Error('visual panel empty');
    if (!/STIHL MS 192/.test(panel.text)) throw new Error(`compatibility missing in visual panel: ${panel.text.slice(0, 120)}`);
    if (!/\d{4}\s\d{3}\s\d{3}|\d{11}/.test(panel.text)) throw new Error('OEM part number missing in visual panel');
    const tracked = panel.links.some((href) => /(amazon\.|ebay\.)/i.test(href) && /[?&](tag|campid|mkrid|mkevt|mkcid|toolid|pubref|customid)=/i.test(href));
    const detail = panel.links.some((href) => href.startsWith('/onderdeelnummer/'));
    if (!tracked && !detail) throw new Error('visual panel has no buy link or detail route');
    await shot(desktopPage, 'nl-desktop-ms192-visual-finder');
    return `type=${panel.title} items=${panel.count} trackedBuy=${tracked}`;
  });
}

// 3. Searches NL.
await check('NL search MS 182 Griffschale -> 1148 791 0600', async () => {
  await safeGoto(desktopPage, `${BASE}/onderdelen/?q=${encodeURIComponent('MS 182 Griffschale')}`);
  const body = await desktopPage.locator('main').innerText();
  if (!body.includes('1148 791 0600')) throw new Error('part 1148 791 0600 not shown');
  await shot(desktopPage, 'nl-desktop-search-ms182');
  return '1148 791 0600 shown';
});

await check('NL search FS 65 Walbro -> 4170 120 0602', async () => {
  await safeGoto(desktopPage, `${BASE}/onderdelen/?q=${encodeURIComponent('FS 65 Walbro')}`);
  const body = await desktopPage.locator('main').innerText();
  if (!body.includes('4170 120 0602')) throw new Error('part 4170 120 0602 not shown');
  await shot(desktopPage, 'nl-desktop-search-fs65-walbro');
  return '4170 120 0602 shown';
});

await check('NL search MS 260 carburateur returns results with buy routes', async () => {
  await safeGoto(desktopPage, `${BASE}/onderdelen/?q=${encodeURIComponent('MS 260 carburateur')}`);
  const count = await desktopPage.locator('[data-parts-search-result], article, [data-search-result]').count();
  const cards = await desktopPage.locator('a[href^="/onderdeelnummer/"]').count();
  if (cards < 1) throw new Error(`no part links returned (result nodes ${count})`);
  const body = await desktopPage.locator('main').innerText();
  if (/geen resultaten|0 onderdelen gevonden/i.test(body) && cards < 1) throw new Error('empty search state');
  return `partLinks=${cards}`;
});

// 4. Part detail buy link and return route on NL + DE.
await check('NL part detail keeps verified buy link and back-to-results', async () => {
  await safeGoto(desktopPage, `${BASE}/onderdelen/?q=${encodeURIComponent('MS 182 Griffschale')}`);
  const partLink = desktopPage.locator('a[href="/onderdeelnummer/11487910600/"]:visible').first();
  await Promise.all([desktopPage.waitForURL(/\/onderdeelnummer\/11487910600\//), partLink.click()]);
  await desktopPage.locator('#back-to-search-results').waitFor({ state: 'visible' });
  const buy = await desktopPage.evaluate(() => [...document.querySelectorAll('a[href]')]
    .map((a) => ({ href: a.getAttribute('href') || '', sponsored: /sponsored/i.test(a.getAttribute('rel') || '') }))
    .filter((a) => /(amazon\.|ebay\.)/i.test(a.href)));
  if (buy.length < 1) throw new Error('no verified affiliate buy link on part detail');
  const tracked = buy.some((b) => /[?&](tag|campid|mkrid|mkevt|mkcid|toolid|pubref|customid)=/i.test(b.href));
  if (!tracked) throw new Error('affiliate link on part detail has no tracking parameters');
  await shot(desktopPage, 'nl-desktop-part-11487910600');
  return `buyLinks=${buy.length} tracked=${tracked}`;
});

// 5. DE parity.
for (const [slug, name] of [['ms-192', 'MS 192'], ['fs-65', 'FS 65'], ['ms-260', 'MS 260'], ['ts-360', 'TS 360'], ['ap-500-s', 'AP 500 S']]) {
  await check(`DE model + parts page (${name})`, async () => {
    const m = model(slug, name);
    const res = await safeGoto(dePage, `${BASE}${getDeModelPath(m)}`);
    if (res.status() !== 200) throw new Error(`model HTTP ${res.status()}`);
    await dePage.waitForSelector('[data-de-model-commercial-actions="true"]', { state: 'visible' });
    if (slug === 'fs-65') {
      const href = decodeURIComponent(await dePage.locator('[data-de-spec-parts-link="vergaser"]').getAttribute('href'));
      if (!href.includes('Walbro')) throw new Error(`DE carburetor link missing Walbro: ${href}`);
      await shot(dePage, 'de-desktop-fs65-model');
      const res2 = await safeGoto(dePage, `${BASE}${getDeModelPartsPath(m)}`);
      if (res2.status() !== 200) throw new Error(`parts HTTP ${res2.status()}`);
      const viewer = dePage.locator('[data-diagram-viewer="true"]');
      await viewer.waitFor({ state: 'visible' });
      if (await dePage.locator('[data-diagram-position-node="true"]').count() < 1) throw new Error('DE viewer has 0 nodes');
    }
    if (slug === 'ms-260') {
      const res2 = await safeGoto(dePage, `${BASE}${getDeModelPartsPath(m)}`);
      if (res2.status() !== 200) throw new Error(`parts HTTP ${res2.status()}`);
      await dePage.locator('[data-diagram-viewer="true"]').waitFor({ state: 'visible' });
      await dePage.locator('[data-diagram-position-node="true"]').first().click();
      await dePage.waitForSelector('[data-diagram-panel-content="true"]:not(.hidden)');
      await shot(dePage, 'de-desktop-ms260-viewer');
    }
    return getDeModelPath(m);
  });
}

await check('DE search MS 182 Griffschale and FS 65 Walbro + no-results', async () => {
  let res = await safeGoto(dePage, `${BASE}/de/ersatzteile/?q=${encodeURIComponent('MS 182 Griffschale')}`);
  if (res.status() !== 200) throw new Error(`DE search HTTP ${res.status()}`);
  let body = await dePage.locator('main').innerText();
  if (!body.includes('1148 791 0600')) throw new Error('DE search missing 1148 791 0600');
  await shot(dePage, 'de-desktop-search-ms182');
  await safeGoto(dePage, `${BASE}/de/ersatzteile/?q=${encodeURIComponent('FS 65 Walbro')}`);
  body = await dePage.locator('main').innerText();
  if (!body.includes('4170 120 0602')) throw new Error('DE search missing 4170 120 0602');
  const partLink = dePage.locator('a[href="/de/ersatzteil/41701200602/"]:visible').first();
  await Promise.all([dePage.waitForURL(/\/de\/ersatzteil\/41701200602\//), partLink.click()]);
  await dePage.locator('#de-back-to-search-results').waitFor({ state: 'visible' });
  const deBuy = await dePage.evaluate(() => [...document.querySelectorAll('a[href]')]
    .map((a) => a.getAttribute('href') || '')
    .filter((href) => /(amazon\.|ebay\.)/i.test(href)));
  if (deBuy.length < 1) throw new Error('no verified buy link on DE part detail');
  await shot(dePage, 'de-desktop-part-41701200602');
  await safeGoto(dePage, `${BASE}/de/ersatzteile/?q=${encodeURIComponent('zzzxnonexistentpart999')}`);
  body = await dePage.locator('main').innerText();
  if (!/Keine Teile/i.test(body)) throw new Error('DE no-results state missing');
  return `DE part buyLinks=${deBuy.length}`;
});

await check('DE passport page shows garage/passport distinction without serial', async () => {
  const res = await safeGoto(dePage, `${BASE}/de/maschinenpass/`);
  if (res.status() !== 200) throw new Error(`HTTP ${res.status()}`);
  const note = dePage.locator('[data-garage-passport-distinction="true"]');
  await note.waitFor({ state: 'visible' });
  const text = await note.innerText();
  if (!/Maschinengarage/.test(text) || !/Maschinenpass/.test(text)) throw new Error(`distinction incomplete: ${text}`);
  await shot(dePage, 'de-desktop-maschinenpass');
  return text.slice(0, 80);
});

// 6. NL passport without serial number (AP 500 S, Clarity case).
await check('NL AP 500 S passport without serial: no serial required, follow-up action present', async () => {
  await safeGoto(desktopPage, `${BASE}/stihl-paspoort/#add=ap-500-s`);
  await desktopPage.waitForSelector('#modal-add:not(.hidden)', { timeout: 10000 });
  const checkbox = desktopPage.locator('#check-confirm-model');
  if (await checkbox.count() && !(await checkbox.isChecked())) await checkbox.check({ force: true });
  await desktopPage.locator('#form-add-machine button[type="submit"]').click();
  await desktopPage.waitForSelector('#modal-passport:not(.hidden)', { timeout: 10000 });
  await desktopPage.waitForTimeout(300);
  const detail = await desktopPage.evaluate(() => {
    const modal = document.getElementById('modal-passport');
    const text = modal ? modal.innerText : '';
    const addBtn = [...(modal ? modal.querySelectorAll('button,a') : [])].find((el) => /Serienummer toevoegen/i.test(el.textContent || ''));
    return {
      hasModel: /AP 500 S/.test(text),
      hasMissingSerial: /Nog niet toegevoegd|Niet ingevuld/.test(text),
      hasAddAction: Boolean(addBtn && addBtn.offsetParent !== null),
      hasDistinction: Boolean(document.querySelector('[data-garage-passport-distinction="true"]'))
    };
  });
  if (!detail.hasModel) throw new Error('passport modal does not show AP 500 S');
  if (!detail.hasMissingSerial) throw new Error('passport does not mark missing serial');
  if (!detail.hasAddAction) throw new Error('passport lacks visible "Serienummer toevoegen" action');
  if (!detail.hasDistinction) throw new Error('garage vs passport distinction missing');
  await shot(desktopPage, 'nl-desktop-passport-ap500s');
  return detail;
});

// 7. Mobile: navigation, sticky CTA, viewer interaction, DE parity.
for (const [slug, name] of [['ms-192', 'MS 192'], ['ms-260', 'MS 260']]) {
  await check(`NL mobile navigation + sticky CTA (${name})`, async () => {
    const m = model(slug, name);
    await safeGoto(mobilePage, `${BASE}${getSafeModelPath(m)}`);
    const sticky = mobilePage.locator('[data-sticky-mobile-cta="true"]');
    await sticky.waitFor({ state: 'visible' });
    const box = await sticky.boundingBox();
    if (!box || box.y + box.height > 850) throw new Error(`sticky CTA not at bottom: ${JSON.stringify(box)}`);
    const overflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) throw new Error(`horizontal overflow ${overflow}px`);
    const nav = await mobilePage.locator('header nav a').count();
    if (nav < 1) throw new Error('mobile navigation missing');
    await shot(mobilePage, `nl-mobile-${slug}-model`);
    return `sticky y=${Math.round(box.y)} h=${Math.round(box.height)} overflow=${overflow}`;
  });
}

await check('NL mobile MS 192 C-E viewer tap -> part panel', async () => {
  const m = model('ms-192', 'MS 192');
  await safeGoto(mobilePage, `${BASE}${getSafeModelPartsPath(m)}?variant=c_e#diagram-viewer`);
  const viewer = mobilePage.locator('[data-diagram-viewer="true"]');
  await viewer.waitFor({ state: 'visible' });
  const nodes = mobilePage.locator('[data-diagram-position-node="true"]');
  if (await nodes.count() < 1) throw new Error('mobile MS 192 C-E viewer has 0 nodes');
  await nodes.first().click();
  await mobilePage.waitForSelector('[data-diagram-panel-content="true"]:not(.hidden)');
  const overflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 1) throw new Error(`mobile overflow ${overflow}px`);
  await shot(mobilePage, 'nl-mobile-ms192-variant-viewer');
  return 'panel visible, no overflow';
});

await check('DE mobile FS 65 model navigation + sticky CTA', async () => {
  const m = model('fs-65', 'FS 65');
  await safeGoto(mobilePage, `${BASE}${getDeModelPath(m)}`);
  const overflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 1) throw new Error(`DE mobile horizontal overflow ${overflow}px`);
  const nav = await mobilePage.locator('header nav a').count();
  if (nav < 1) throw new Error('DE mobile navigation missing');
  const sticky = mobilePage.locator('[data-sticky-mobile-cta="true"]');
  await sticky.waitFor({ state: 'visible' });
  await shot(mobilePage, 'de-mobile-fs65-model');
  return 'visible, no overflow';
});

await check('no uncaught JavaScript errors on tested pages', async () => {
  const errors = [...desktopErrors, ...mobileErrors, ...deErrors];
  if (errors.length > 0) throw new Error(errors.slice(0, 3).join(' | '));
  return '0 page errors';
});

await check('no external affiliate link was opened during validation', async () => {
  if (externalAffiliateRequests.length > 0) throw new Error(`affiliate requests: ${externalAffiliateRequests.slice(0, 3).join(', ')}`);
  return '0 affiliate requests';
});

await browser.close();
const summary = {
  base: BASE,
  generatedAt: new Date().toISOString(),
  require_visual_finder: REQUIRE_VISUAL_FINDER,
  production_version: versionSnapshot,
  buyable_snapshot: {
    unique_parts_count: buyableNow.unique_parts_count,
    active_offers_total: buyableNow.active_offers_total,
    amazon_active_offers_count: buyableNow.amazon_active_offers_count,
    ebay_active_offers_count: buyableNow.ebay_active_offers_count
  },
  passed: results.length - failed,
  failed,
  results
};
const outName = process.env.UX1B_OUTPUT_NAME || 'production_verification.json';
fs.writeFileSync(path.join(OUT_DIR, outName), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
console.log(`\nUX-1B production verification: ${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
