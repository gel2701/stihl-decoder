/**
 * scripts/de13_evidence_batch.cjs
 *
 * Phase DE-13 — bounded renewal of the Amazon.de delivery proof.
 *
 * Runs inside the cloud browser (`preview_playwright`), the same authorized
 * method DE-10 used. It opens the product page of the oldest German proofs,
 * reads the live buy box with a Berlin delivery address and records the fact in
 * its own ledger. Nothing is activated here and the registry is not touched:
 * `scripts/amazon_de_refresh.mjs` applies the ledger afterwards, and only when
 * every check passes.
 *
 * Restartable and idempotent: an ASIN that this ledger already measured with a
 * German proof is skipped, so a second call continues where the first stopped.
 *
 * Usage from `preview_playwright`:
 *   const { run } = require('<root>/scripts/de13_evidence_batch.cjs');
 *   return run(page, context, { limit: 20, budgetMs: 90000 });
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PLAN = path.join(ROOT, 'data/affiliate/de13_evidence_renewal_plan.json');
const OUTPUT = path.join(ROOT, 'data/affiliate/de13_evidence_raw.json');
const { classify } = require(path.join(ROOT, 'scripts/amazon_de1_evidence_runner.cjs'));

const DELIVERY_POSTCODE = '10115';
const DELIVERY_LOCATION = 'Berlin 10115';

const clean = value => String(value || '').replace(/\s+/g, ' ').trim();

function loadDoc(outputPath = OUTPUT, phase = 'DE-13') {
  try {
    const doc = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
    if (doc && Array.isArray(doc.results)) return doc;
  } catch { /* new ledger */ }
  return {
    phase,
    method: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK',
    delivery_postcode: DELIVERY_POSTCODE,
    results: []
  };
}

function saveDoc(doc, outputPath = OUTPUT) {
  doc.updated_at = new Date().toISOString();
  doc.checked = doc.results.length;
  doc.deliverable = doc.results.filter(result => result.deliverable === true).length;
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
}

async function readPage(page) {
  return page.evaluate(() => {
    const tidy = s => String(s || '').replace(/\s+/g, ' ').trim();
    const buybox = document.querySelector('#buybox, #desktop_buybox');
    const availability = document.querySelector('#availability, #outOfStock');
    const addToCart = document.querySelector('#add-to-cart-button');
    return {
      location: tidy((document.querySelector('#glow-ingress-line2') || {}).innerText),
      title: tidy((document.querySelector('#productTitle') || {}).innerText),
      buybox: tidy(buybox && buybox.innerText),
      availability: tidy(availability && availability.innerText),
      price: tidy((document.querySelector('.priceToPay, #corePrice_feature_div .a-offscreen') || {}).innerText),
      buyControl: Boolean(addToCart && addToCart.offsetParent !== null),
      captcha: Boolean(document.querySelector('form[action*="validateCaptcha"], #captchacharacters'))
    };
  });
}

async function prepareRoutes(context) {
  if (context.__de13Routes) return;
  context.__de13Routes = true;
  await context.route('**/*', route => {
    const type = route.request().resourceType();
    if (type === 'image' || type === 'media' || type === 'font') return route.abort();
    return route.continue();
  });
}

/**
 * @param {import('playwright').Page} page
 * @param {import('playwright').BrowserContext} context
 * @param {{limit?: number, budgetMs?: number, asins?: string[], entries?: Array<{asin: string, part_number?: string, priority?: string}>, output?: string, phase?: string}} [options]
 */
async function run(page, context, options = {}) {
  page.setDefaultTimeout(8000);
  await prepareRoutes(context);

  // DE-14 reuses this runner with its own queue and its own ledger: the engine
  // stays the same, the plan and the output file change.
  const outputPath = options.output ? path.resolve(ROOT, options.output) : OUTPUT;
  const phase = options.phase || 'DE-13';

  const location = await page.evaluate(() => {
    const el = document.querySelector('#glow-ingress-line2');
    return el ? el.innerText.replace(/\s+/g, ' ').trim() : null;
  });
  if (!/10115/.test(String(location || ''))) {
    return { ok: false, reason: 'DELIVERY_LOCATION_NOT_GERMAN', location };
  }

  const plan = fs.existsSync(PLAN) ? JSON.parse(fs.readFileSync(PLAN, 'utf8')) : { batch: { asins: [] } };
  const planned = Array.isArray(options.entries) && options.entries.length > 0
    ? options.entries
    : (options.asins && options.asins.length > 0
      ? options.asins.map(asin => ({ asin }))
      : (plan.batch && plan.batch.asins ? plan.batch.asins : []));

  const doc = loadDoc(outputPath, phase);
  doc.phase = phase;
  // Restartable: measured proofs are never overwritten by an older plan entry.
  const done = new Set(doc.results.filter(result => result.deliverable === true).map(result => result.asin));
  const pending = planned.filter(entry => !done.has(entry.asin));

  const limit = Number(options.limit) || 20;
  const budgetMs = Number(options.budgetMs) || 90000;
  const started = Date.now();
  const log = [];
  let checked = 0;

  for (const entry of pending) {
    if (checked >= limit || Date.now() - started > budgetMs) break;
    const url = `https://www.amazon.de/dp/${entry.asin}`;
    let httpStatus = null;
    let observed = null;
    let error = null;
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      httpStatus = response ? response.status() : null;
      await page.waitForTimeout(300);
      observed = await readPage(page);
    } catch (err) {
      error = String(err.message || err).slice(0, 160);
    }

    if (observed && observed.captcha) {
      saveDoc(doc, outputPath);
      return { ok: false, reason: 'ROBOT_CHECK', checked, log };
    }

    const verdict = classify(`${observed ? observed.buybox : ''} ${observed ? observed.availability : ''}`);
    const deliverable = verdict.deliverable === true
      || (verdict.germanPromise === true
        && verdict.blocked !== true
        && verdict.notAvailable !== true
        && verdict.foreignPostcode !== true
        && Boolean(observed && observed.buyControl));

    const record = {
      asin: entry.asin,
      part_number: entry.part_number || null,
      priority: entry.priority || 'DE13_RENEWAL',
      url,
      http_status: httpStatus,
      checked_at: new Date().toISOString(),
      delivery_location: observed && observed.location ? observed.location : DELIVERY_LOCATION,
      delivery_postcode: DELIVERY_POSTCODE,
      page_title: observed ? observed.title : null,
      price_text: observed ? observed.price : null,
      delivery_text: observed ? clean(observed.buybox).slice(0, 400) : null,
      availability_text: observed ? observed.availability : null,
      buy_control: Boolean(observed && observed.buyControl),
      deliverable,
      signals: verdict,
      error
    };

    const index = doc.results.findIndex(result => result.asin === entry.asin);
    if (index >= 0) doc.results[index] = record;
    else doc.results.push(record);
    checked += 1;
    log.push(`${entry.asin}:${record.deliverable ? 'DE' : 'NO'}`);
    if (checked % 5 === 0) saveDoc(doc, outputPath);
  }

  saveDoc(doc, outputPath);
  return {
    ok: true,
    planned: planned.length,
    pendingBefore: pending.length,
    checked,
    remaining: pending.length - checked,
    deliverableTotal: doc.results.filter(result => result.deliverable === true).length,
    log
  };
}

module.exports = { run, OUTPUT, PLAN };
