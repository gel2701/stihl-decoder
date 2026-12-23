import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://www.stihldecoder.nl';
const OUT_DIR = path.resolve('output/phase136/production');
fs.mkdirSync(OUT_DIR, { recursive: true });

const checks = [];
function add(name, pass, detail = '') {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

async function fetchText(pathname, { redirect = 'follow' } = {}) {
  const res = await fetch(`${BASE}${pathname}`, { redirect, headers: { 'x-forwarded-for': '198.51.100.136' } });
  return { status: res.status, location: res.headers.get('location'), text: await res.text() };
}

const seed = [
  {
    schema_version: 2,
    dossier_id: 'dos_live_ms260',
    id: 'dos_live_ms260',
    created_at: '2025-02-01T10:00:00.000Z',
    updated_at: '2026-11-15T10:00:00.000Z',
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
      nickname: 'Live MS 260',
      photos: []
    },
    maintenance: {
      last_service_date: '2026-11-15',
      events: [{ id: 'ev_live_1', date: '2026-11-15', type: 'SPARK_PLUG', label: 'Bougie vervangen', cost_eur: 29.5, source: 'USER_PROVIDED' }],
      reminders: [{ id: 'rem_live_1', due_date: '2027-03-01', type: 'GENERAL_SERVICE', label: 'Voorjaarsbeurt', completed: false }],
      notes: [{ id: 'note_live_1', date: '2026-11-15', text: 'LIVE_PRIVATE_NOTE' }]
    },
    repairs: []
  },
  {
    schema_version: 2,
    dossier_id: 'dos_live_ms261',
    id: 'dos_live_ms261',
    created_at: '2026-05-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
    identity: {
      model_slug: 'ms-261',
      model_name: 'MS 261',
      category: 'Kettingzagen',
      identity_status: 'EXACT_MODEL_IDENTIFIED',
      identity_source: 'OFFICIAL_STIHL_LOOKUP'
    },
    machine: {
      serial_number: '184592301',
      serial_status: 'SERIAL_OFFICIALLY_VERIFIED',
      owner_declared_year: 2019,
      verified_build_year: 2018,
      nickname: 'Live Pro Zaag',
      usage_intensity: 'PRO',
      photos: []
    },
    maintenance: {
      last_service_date: '2026-12-01',
      events: [{ id: 'ev_live_2', date: '2026-12-01', type: 'GENERAL_SERVICE', label: 'Grote beurt', cost_eur: 64.95, source: 'USER_PROVIDED' }],
      reminders: [{ id: 'rem_live_2', due_date: '2027-01-15', type: 'AIR_FILTER', label: 'Luchtfilter controleren', completed: false }],
      notes: []
    },
    repairs: [{ id: 'rep_live_1', date: '2026-12-10', status: 'OPEN', symptom_title: 'Koud starten moeilijk' }]
  }
];

async function run() {
  const version = await fetchText('/api/version');
  let versionJson = {};
  try { versionJson = JSON.parse(version.text); } catch {}
  add('production version commit is Phase 136', String(versionJson.commit || '').startsWith('845f9ca0') && versionJson.environment === 'production', `${versionJson.commit} / ${versionJson.environment}`);
  add('production database connected and analytics schema ready', versionJson.database?.connected === true && versionJson.database?.analytics_schema_ready === true, JSON.stringify(versionJson.database || {}));

  for (const alias of ['/mijn-machines', '/mijn-machines/']) {
    const r = await fetchText(alias, { redirect: 'manual' });
    add(`${alias} returns 301 to canonical NL hub`, r.status === 301 && r.location === `${BASE}/stihl-paspoort/`, `${r.status} → ${r.location}`);
  }
  const aliasQuery = await fetchText('/mijn-machines/?utm=verify', { redirect: 'manual' });
  add('/mijn-machines/?utm=verify keeps query on 301', aliasQuery.status === 301 && aliasQuery.location === `${BASE}/stihl-paspoort/?utm=verify`, `${aliasQuery.status} → ${aliasQuery.location}`);

  const nlHub = await fetchText('/stihl-paspoort/');
  add('NL hub HTTP 200 with Machinegarage sections', nlHub.status === 200 && ['id="machinegarage-journey"', 'id="machinegarage-overview"', 'id="machinegarage-overview-body"', 'id="machinegarage-reminder-prep"', 'data-reminder-email-status="not-active"', 'Mijn Machinegarage'].every((m) => nlHub.text.includes(m)));
  add('NL hub collects no e-mail input', !nlHub.text.includes('type="email"') && !/name=["']email["']/i.test(nlHub.text));
  add('NL hub canonical stays /stihl-paspoort/', nlHub.text.includes('rel="canonical" href="https://www.stihldecoder.nl/stihl-paspoort/"'));

  const deHub = await fetchText('/de/meine-maschinen/');
  add('DE /de/meine-maschinen/ HTTP 200 German hub', deHub.status === 200 && deHub.text.includes('<html lang="de"') && deHub.text.includes('Meine Maschinengarage'));
  add('DE hub canonical points to /de/maschinenpass/ (no duplicate indexable page)', deHub.text.includes('rel="canonical" href="https://www.stihldecoder.nl/de/maschinenpass/"'));
  add('DE hub hides NL StopHeling claim and e-mail inputs', !deHub.text.includes('stopheling.nl') && !deHub.text.includes('type="email"'));

  const home = await fetchText('/');
  add('NL homepage navigation + decoder result garage entrance', home.status === 200 && home.text.includes('Mijn Machinegarage') && home.text.includes('stihl-paspoort/#dossier-grid'));
  const model = await fetchText('/kettingzagen/ms-261/');
  add('NL model page Machinegarage entrance', model.status === 200 && model.text.includes('Mijn Machinegarage') && model.text.includes('/stihl-paspoort/#add=ms-261'));
  const parts = await fetchText('/kettingzagen/ms-261/onderdelen/');
  add('NL model parts page Machinegarage entrance', parts.status === 200 && parts.text.includes('Voeg toe aan Mijn Machinegarage'));
  const deHome = await fetchText('/de/');
  add('DE navigation exposes /de/meine-maschinen/', deHome.status === 200 && deHome.text.includes('href="/de/meine-maschinen/"'));
  const deModel = await fetchText('/de/kettingzagen/ms-261/');
  add('DE model page Machinegarage entrance', deModel.status === 200 && deModel.text.includes('href="/de/meine-maschinen/'));

  const anchorsDoc = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'official_serial_anchors.json'), 'utf8'));
  const anchorMap = anchorsDoc.anchors || anchorsDoc.records || anchorsDoc;
  const anchorRows = Array.isArray(anchorMap) ? anchorMap : Object.values(anchorMap || {});
  const anchor = anchorRows.find((r) => r && r.serial_number && r.model_name && (r.verification_date || r.verified_at));
  const deDecoder = await fetchText(`/de/seriennummer/?nr=${encodeURIComponent(anchor.serial_number)}`);
  add('DE decoder result links to Meine Maschinengarage', deDecoder.status === 200 && deDecoder.text.includes('href="/de/meine-maschinen/'));

  const buyableRes = await fetchText('/api/database-monitor/buyable-parts.json');
  let buyable = {};
  try { buyable = JSON.parse(buyableRes.text); } catch {}
  const buySummary = buyable.summary || buyable;
  add('Affiliate buyable snapshot still available and active', buyableRes.status === 200 && (Number(buySummary.active_offers_total) >= 18000 || Number(buySummary.total_active_offers) >= 18000 || JSON.stringify(buySummary).includes('18409')), `${buySummary.active_offers_total ?? buySummary.total_active_offers ?? 'keys:' + Object.keys(buySummary).slice(0, 8).join(',')} / unique ${buySummary.unique_parts_count ?? buySummary.unique_buyable_parts_count ?? '?'}`);

  const browser = await chromium.launch({ headless: true });
  const live = {};
  try {
    // NL desktop with 2 seeded machines (local-first; server never receives dossier data)
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'nl-NL', extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.137' } });
      await context.addInitScript((data) => {
        localStorage.setItem('stihl_cookie_consent', 'denied');
        localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(data));
      }, seed);
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      const resp = await page.goto(`${BASE}/stihl-paspoort/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#machinegarage-overview-body');
      await page.waitForTimeout(2500);
      const cardCount = await page.locator('#dossier-grid article').count();
      const overviewRows = await page.locator('#machinegarage-overview-body [data-garage-overview-machine]').count();
      const hrefs = await page.locator('#dossier-grid [data-garage-parts] a[data-garage-offer="true"]').evaluateAll((els) => els.map((el) => el.getAttribute('href') || ''));
      const nlMarketOk = hrefs.length > 0 && hrefs.every((href) => /amazon\.nl|ebay\.nl/.test(href)) && hrefs.every((href) => !/amazon\.de|ebay\.de/.test(href));
      await page.screenshot({ path: path.join(OUT_DIR, 'live-nl-desktop-multiple-machines.png'), fullPage: true });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#dossier-grid [data-garage-calendar-export="true"]').first().click()
      ]);
      const ics = fs.readFileSync(await download.path(), 'utf8');
      const icsPrivate = ics.includes('BEGIN:VCALENDAR')
        && !['161441572', '184592301', 'LIVE_PRIVATE_NOTE', 'amazon.', 'ebay.', 'http://', 'https://'].some((s) => ics.includes(s));
      add('Live NL desktop: two local machines, overview, verified NL parts, private ICS, zero overflow', resp.status() === 200 && cardCount === 2 && overviewRows === 2 && nlMarketOk && icsPrivate && overflow <= 2 && pageErrors.length === 0,
        `cards=${cardCount}, overview=${overviewRows}, offers=${hrefs.length}, overflow=${overflow}, icsPrivate=${icsPrivate}, pageErrors=${pageErrors.length}`);
      live.nlDesktop = { cardCount, overviewRows, offerCount: hrefs.length, nlMarketOk, icsPrivate, overflow, pageErrors };
      await context.close();
    }
    // DE mobile 390 with same seeded machines (local store shared between NL and DE)
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE', extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.138' } });
      await context.addInitScript((data) => {
        localStorage.setItem('stihl_cookie_consent', 'denied');
        localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify(data));
      }, seed);
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      const resp = await page.goto(`${BASE}/de/meine-maschinen/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#machinegarage-overview-body');
      await page.waitForTimeout(2500);
      const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
      const text = await page.locator('#dossier-grid').innerText();
      const hrefs = await page.locator('#dossier-grid [data-garage-parts] a[data-garage-offer="true"]').evaluateAll((els) => els.map((el) => el.getAttribute('href') || ''));
      const deMarketOk = hrefs.every((href) => /amazon\.de|ebay\.de/.test(href)) && hrefs.every((href) => !/amazon\.nl|ebay\.nl/.test(href));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: path.join(OUT_DIR, 'live-de-mobile-390-multiple-machines.png'), fullPage: true });
      add('Live DE mobile 390: German parity, canonical, DE market offers, zero overflow', resp.status() === 200 && canonical === `${BASE}/de/maschinenpass/` && text.includes('Nachweisstatus: Modell durch Benutzer bestätigt') && text.includes('Baujahr: 2005 (durch Benutzer angegeben)') && text.includes('Wartungshistorie: 1 Eintrag') && deMarketOk && overflow <= 2 && pageErrors.length === 0,
        `offers=${hrefs.length}, overflow=${overflow}, canonical=${canonical}, pageErrors=${pageErrors.length}`);
      live.deMobile = { canonical, offerCount: hrefs.length, deMarketOk, overflow, pageErrors };
      await context.close();
    }
    // NL mobile 360 one machine
    {
      const context = await browser.newContext({ viewport: { width: 360, height: 780 }, locale: 'nl-NL', extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.139' } });
      await context.addInitScript((data) => {
        localStorage.setItem('stihl_cookie_consent', 'denied');
        localStorage.setItem('stihl_machine_dossiers_v2', JSON.stringify([data[0]]));
      }, seed);
      const page = await context.newPage();
      const resp = await page.goto(`${BASE}/stihl-paspoort/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#machinegarage-overview-body');
      await page.waitForTimeout(2000);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const count = await page.locator('#dossier-grid article').count();
      await page.screenshot({ path: path.join(OUT_DIR, 'live-nl-mobile-360-one-machine.png'), fullPage: true });
      add('Live NL mobile 360: one machine and zero horizontal overflow', resp.status() === 200 && count === 1 && overflow <= 2, `cards=${count}, overflow=${overflow}`);
      live.nlMobile360 = { count, overflow };
      await context.close();
    }
  } finally {
    await browser.close();
  }

  const failures = checks.filter((c) => !c.pass);
  const out = {
    schema: 'phase136-production-verification-v1',
    generated_at: new Date().toISOString(),
    base_url: BASE,
    production_commit: versionJson.commit || null,
    overall_passed: failures.length === 0,
    checks_total: checks.length,
    checks_passed: checks.length - failures.length,
    failures,
    checks,
    affiliate_buyable_snapshot: buySummary,
    live_browser: live,
    notes: {
      affiliate_links_opened: 0,
      telemetry_pii: 'only fixed safe fields; no serial, notes or e-mail collected'
    }
  };
  fs.writeFileSync(path.join(OUT_DIR, 'production_verification.json'), JSON.stringify(out, null, 2));
  console.log(`OVERALL ${out.overall_passed ? 'PASS' : 'FAIL'} ${out.checks_passed}/${out.checks_total}`);
  if (!out.overall_passed) process.exitCode = 1;
}

run().catch((err) => {
  console.error('Production verification failed:', err);
  process.exit(1);
});
