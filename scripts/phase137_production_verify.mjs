import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const BASE = String(argValue('base', 'https://www.stihldecoder.nl')).replace(/\/+$/, '');
const OUT_DIR = path.resolve(argValue('out-dir', 'output/phase137/production'));
fs.mkdirSync(OUT_DIR, { recursive: true });

const checks = [];
function add(name, pass, detail = '') {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

async function fetchText(pathname, { redirect = 'follow' } = {}) {
  try {
    const res = await fetch(`${BASE}${pathname}`, { redirect, headers: { 'x-forwarded-for': '198.51.100.137' }, signal: AbortSignal.timeout(30000) });
    return { status: res.status, location: res.headers.get('location'), headers: res.headers, text: await res.text() };
  } catch (error) {
    return { status: 0, location: null, headers: new Headers(), text: '', error: String(error?.message || error) };
  }
}

async function run() {
  const version = await fetchText('/api/version');
  let versionJson = {};
  try { versionJson = JSON.parse(version.text); } catch {}
  add('production version is live and production environment', version.status === 200 && Boolean(versionJson.commit) && versionJson.environment === 'production' && versionJson.commit !== 'c423b61373f1a6dfb3a5230f72436ccf540843af', `${versionJson.commit} / ${versionJson.environment}`);
  add('production database connected and analytics schema ready', versionJson.database?.connected === true && versionJson.database?.analytics_schema_ready === true, JSON.stringify(versionJson.database || {}));

  const nlHub = await fetchText('/stihl-paspoort/');
  add('NL hub HTTP 200 with Phase 137 personal parts/Watch section', nlHub.status === 200 && [
    'id="machinegarage-parts-watch"',
    'data-psl-hub="true"',
    '/src/parts/PartsListPageControls.js',
    'Mijn onderdelenlijst & Parts Watch'
  ].every((m) => nlHub.text.includes(m)));
  add('NL hub has no e-mail input and keeps canonical', !nlHub.text.includes('type="email"') && !/name=["']email["']/i.test(nlHub.text) && nlHub.text.includes('rel="canonical" href="https://www.stihldecoder.nl/stihl-paspoort/"'));

  const deHub = await fetchText('/de/meine-maschinen/');
  add('DE hub HTTP 200 with German Phase 137 section and canonical', deHub.status === 200 && deHub.text.includes('id="machinegarage-parts-watch"') && deHub.text.includes('Meine Teileliste & Teile-Watch') && deHub.text.includes('/src/parts/PartsListPageControls.js') && deHub.text.includes('rel="canonical" href="https://www.stihldecoder.nl/de/maschinenpass/"'));
  add('DE hub has no e-mail input', !deHub.text.includes('type="email"'));

  const nlParts = await fetchText('/kettingzagen/ms-261/onderdelen/');
  add('NL model parts page HTTP 200 with save/watch controls', nlParts.status === 200 && nlParts.text.includes('data-psl-save') && nlParts.text.includes('data-psl-watch') && nlParts.text.includes('Onderdeel bewaren') && nlParts.text.includes('PartsListPageControls.js') && nlParts.text.includes('Bewaard betekent nooit automatisch compatibel'));
  const deParts = await fetchText('/de/kettingzagen/ms-261/ersatzteile/');
  add('DE model parts page HTTP 200 with save/watch controls', deParts.status === 200 && deParts.text.includes('data-psl-save') && deParts.text.includes('data-psl-watch') && deParts.text.includes('Teil merken') && deParts.text.includes('PartsListPageControls.js'));
  const nlPartDetail = await fetchText('/onderdeelnummer/00000071900/');
  add('NL part page HTTP 200 with save control and compatible-model select', nlPartDetail.status === 200 && nlPartDetail.text.includes('data-psl-save') && nlPartDetail.text.includes('data-psl-model-select') && nlPartDetail.text.includes('PartsListPageControls.js'));

  const pslJs = await fetchText('/src/parts/PersonalPartsList.js');
  const controlsJs = await fetchText('/src/parts/PartsListPageControls.js');
  const demandJs = await fetchText('/src/affiliate/UserDemandSignal.js');
  add('local-first modules are served; server demand module stays non-public', pslJs.status === 200 && controlsJs.status === 200 && demandJs.status === 404, `psl=${pslJs.status}, controls=${controlsJs.status}, demand=${demandJs.status}`);

  const watchRes = await fetchText('/api/database-monitor/parts-watch.json');
  let watchJson = null;
  try { watchJson = JSON.parse(watchRes.text); } catch {}
  add('parts-watch endpoint is read-only, noindex and bounded', watchRes.status === 200 && String(watchRes.headers.get('x-robots-tag') || '').includes('noindex') && watchJson && watchJson.parts && typeof watchJson.parts === 'object' && !Array.isArray(watchJson.parts) && Object.keys(watchJson.parts).length <= 60, `status=${watchRes.status}, norobots=${watchRes.headers.get('x-robots-tag')}, parts=${watchJson?.parts ? Object.keys(watchJson.parts).length : 'n/a'}`);
  add('parts-watch payload exposes no price, stock or URL claims', Boolean(watchJson) && !JSON.stringify(watchJson).match(/"(price|stock|url|offer_url|delivery_time|quantity_available)"/i), watchJson ? Object.keys(watchJson).join(',') : '');

  const monitor = await fetchText('/database-monitor/');
  add('Database Monitor shows Machinegarage & User Demand section', monitor.status === 200 && monitor.text.includes('machinegarage-user-demand-monitor') && monitor.text.includes('Machinegarage') && monitor.text.includes('User Demand') && monitor.text.includes('NOT_MEASURED') && monitor.text.includes('NOT_OBSERVABLE'));

  const analyticsRes = await fetchText('/api/database-monitor/analytics-summary.json');
  let analytics = null;
  try { analytics = JSON.parse(analyticsRes.text); } catch {}
  const mgUsage = analytics?.machinegarage_usage || {};
  const demandIntel = analytics?.user_demand_intelligence || null;
  const demandKeys = ['parts_saved', 'parts_watched', 'watch_first_availability', 'watch_offers', 'maintenance_completed', 'returning_visitors'];
  add('analytics summary exposes Phase 137 Machinegarage metrics and User Demand intelligence', analyticsRes.status === 200 && demandKeys.every((k) => Object.prototype.hasOwnProperty.call(mgUsage, k)) && Boolean(demandIntel) && ['NO_PRODUCTION_DEMAND_YET', 'MEASURED_CONSENTED_ACTIONS'].includes(demandIntel.status), `demand=${demandIntel?.status}, signals=${demandIntel?.totals?.deduped_signals}`);

  const buyableRes = await fetchText('/api/database-monitor/buyable-parts.json');
  let buyable = {};
  try { buyable = JSON.parse(buyableRes.text); } catch {}
  const buySummary = buyable.summary || buyable;
  const activeCount = Number(buySummary.active_offers_total ?? buySummary.total_active_offers ?? buySummary.active_offers ?? 0);
  const uniqueCount = Number(buySummary.unique_parts_count ?? buySummary.unique_buyable_parts_count ?? 0);
  add('Affiliate buyable snapshot unchanged and active (no regression)', buyableRes.status === 200 && activeCount >= 18409 && uniqueCount >= 8227, `active=${activeCount}, unique=${uniqueCount}`);

  const browser = await chromium.launch({ headless: true });
  const live = {};
  const blockExternal = async (context) => {
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (/amazon\.|ebay\.|awin\.|bol\.com/i.test(url) && !url.startsWith(BASE)) return route.abort();
      return route.continue();
    });
  };
  try {
    {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'nl-NL', extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.137' } });
      await context.addInitScript(() => {
        localStorage.setItem('stihl_cookie_consent', 'denied');
        window.__dialogs = [];
        window.alert = (m) => window.__dialogs.push(String(m));
        window.confirm = () => { window.__dialogs.push('confirm'); return true; };
        window.prompt = () => { window.__dialogs.push('prompt'); return null; };
      });
      await blockExternal(context);
      const page = await context.newPage();
      const pageErrors = [];
      const telemetryRequests = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('request', (req) => { if (req.url().includes('/api/telemetry/event')) telemetryRequests.push(req.url()); });
      await page.goto(`${BASE}/kettingzagen/ms-261/onderdelen/`, { waitUntil: 'domcontentloaded' });
      const saveBtn = page.locator('[data-psl-save]').first();
      await saveBtn.waitFor({ state: 'visible', timeout: 15000 });
      const partNumber = await saveBtn.getAttribute('data-part-number');
      await saveBtn.click();
      const saveText = await saveBtn.innerText();
      const watchBtn = page.locator('[data-psl-watch]').first();
      await watchBtn.click();
      const watchText = await watchBtn.innerText();
      await page.screenshot({ path: path.join(OUT_DIR, 'live-nl-desktop-model-parts-save-watch.png'), fullPage: true });
      await page.goto(`${BASE}/stihl-paspoort/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-psl-hub][data-psl-hub-ready="true"]', { timeout: 15000 });
      await page.waitForTimeout(800);
      const savedText = await page.locator('#machinegarage-saved-parts').innerText();
      const hubText = await page.locator('#machinegarage-parts-watch').innerText();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: path.join(OUT_DIR, 'live-nl-desktop-hub-parts-watch.png'), fullPage: true });
      const dialogs = await page.evaluate(() => window.__dialogs || []);
      add('Live NL desktop: save, watch, local hub list, zero overflow, no popups, no pre-consent telemetry',
        saveText.includes('Bewaard') && watchText.toLowerCase().includes('gevolgd') && savedText.includes('Bewaarde onderdelen (1)') && hubText.includes('Mijn onderdelenlijst & Parts Watch') && hubText.includes('Geen voorraad-, leverings- of prijsclaims') && hubText.includes('Bewaard betekent nooit automatisch compatibel') && overflow <= 2 && pageErrors.length === 0 && dialogs.length === 0 && telemetryRequests.length === 0,
        `part=${partNumber}, save="${saveText}", watch="${watchText}", overflow=${overflow}, pageErrors=${pageErrors.length}, dialogs=${dialogs.length}, telemetry=${telemetryRequests.length}`);
      live.nlDesktop = { partNumber, saveText, watchText, overflow, pageErrors, telemetryRequests: telemetryRequests.length, dialogs };
      await context.close();
    }
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE', extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.138' } });
      await context.addInitScript(() => localStorage.setItem('stihl_cookie_consent', 'denied'));
      await blockExternal(context);
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      await page.goto(`${BASE}/de/kettingzagen/ms-261/ersatzteile/`, { waitUntil: 'domcontentloaded' });
      const saveBtn = page.locator('[data-psl-save]').first();
      await saveBtn.waitFor({ state: 'visible', timeout: 15000 });
      await saveBtn.click();
      const saveText = await saveBtn.innerText();
      await page.goto(`${BASE}/de/meine-maschinen/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-psl-hub][data-psl-hub-ready="true"]', { timeout: 15000 });
      await page.waitForTimeout(800);
      const savedText = await page.locator('#machinegarage-saved-parts').innerText();
      const hubText = await page.locator('#machinegarage-parts-watch').innerText();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: path.join(OUT_DIR, 'live-de-mobile-390-hub-parts-watch.png'), fullPage: true });
      add('Live DE mobile 390: German model parts save, German hub list, zero overflow',
        saveText.includes('Gemerkt') && savedText.includes('Gespeicherte Teile (1)') && hubText.includes('Meine Teileliste & Teile-Watch') && overflow <= 2 && pageErrors.length === 0,
        `save="${saveText}", overflow=${overflow}, pageErrors=${pageErrors.length}`);
      live.deMobile390 = { saveText, overflow, pageErrors };
      await context.close();
    }
    {
      const context = await browser.newContext({ viewport: { width: 360, height: 780 }, locale: 'nl-NL', extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.139' } });
      await context.addInitScript(() => localStorage.setItem('stihl_cookie_consent', 'denied'));
      await blockExternal(context);
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      await page.goto(`${BASE}/stihl-paspoort/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-psl-hub][data-psl-hub-ready="true"]', { timeout: 15000 });
      await page.waitForTimeout(800);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.locator('#machinegarage-parts-watch').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(OUT_DIR, 'live-nl-mobile-360-hub-parts-watch.png'), fullPage: true });
      add('Live NL mobile 360: hub renders with zero overflow', overflow <= 2 && pageErrors.length === 0, `overflow=${overflow}, pageErrors=${pageErrors.length}`);
      live.nlMobile360 = { overflow, pageErrors };
      await context.close();
    }
  } finally {
    await browser.close();
  }

  const failures = checks.filter((c) => !c.pass);
  const out = {
    schema: 'phase137-production-verification-v1',
    generated_at: new Date().toISOString(),
    base_url: BASE,
    production_commit: versionJson.commit || null,
    overall_passed: failures.length === 0,
    checks_total: checks.length,
    checks_passed: checks.length - failures.length,
    failures,
    checks,
    measured: {
      buyable_active_offers: activeCount,
      buyable_unique_parts: uniqueCount,
      machinegarage_usage: mgUsage,
      user_demand: demandIntel ? {
        status: demandIntel.status,
        totals: demandIntel.totals,
        top_signals: Array.isArray(demandIntel.signals) ? demandIntel.signals.slice(0, 5) : []
      } : null,
      parts_watch_parts: watchJson?.parts ? Object.keys(watchJson.parts).length : null
    },
    live
  };
  fs.writeFileSync(path.join(OUT_DIR, 'production_verification.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`OVERALL ${out.overall_passed ? 'PASS' : 'FAIL'} (${out.checks_passed}/${out.checks_total})`);
  if (!out.overall_passed) process.exitCode = 1;
}

await run();
