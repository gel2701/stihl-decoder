/**
 * Phase DE-10 — Amazon.de delivery-evidence collection (browser side).
 *
 * Reuses the AMAZON-DE-1 observation rules (`classify` + buy-box readout) but
 * works on the DE-10 candidate queue and its own evidence ledger. Nothing is
 * activated here: this file only records what Amazon.de showed with the German
 * delivery address (Berlin 10115).
 *
 * Run through `preview_playwright` (Cloud browser, German delivery address):
 *   const { run } = require('<root>/scripts/de10_evidence_runner.cjs');
 *   return run(page, context, { limit: 25, budgetMs: 100000 });
 *   // only the 81 unproven observations were re-checked once:
 *   return run(page, context, { retryNoProof: true, limit: 25 });
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CANDIDATES = path.join(ROOT, 'data/affiliate/de10_candidates.json');
const OUTPUT = path.join(ROOT, 'data/affiliate/de10_evidence_raw.json');
const { classify } = require(path.join(ROOT, 'scripts/amazon_de1_evidence_runner.cjs'));

const DELIVERY_POSTCODE = '10115';
const DELIVERY_LOCATION = 'Berlin 10115';
const PRIORITIES = new Set(['FIRST_DE_LINK', 'SECOND_CHANNEL']);

const clean = value => String(value || '').replace(/\s+/g, ' ').trim();

function loadDoc() {
  try {
    const doc = JSON.parse(fs.readFileSync(OUTPUT, 'utf8'));
    if (doc && Array.isArray(doc.results)) return doc;
  } catch { /* new ledger */ }
  return {
    phase: 'DE-10',
    method: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK',
    delivery_postcode: DELIVERY_POSTCODE,
    results: []
  };
}

function saveDoc(doc) {
  doc.updated_at = new Date().toISOString();
  doc.checked = doc.results.length;
  doc.deliverable = doc.results.filter(result => result.deliverable === true).length;
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, JSON.stringify(doc, null, 2) + '\n', 'utf8');
}

async function readPage(page) {
  return page.evaluate(() => {
    const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
    const buybox = document.querySelector('#buybox, #desktop_buybox');
    const availability = document.querySelector('#availability, #outOfStock');
    const addToCart = document.querySelector('#add-to-cart-button');
    return {
      location: clean((document.querySelector('#glow-ingress-line2') || {}).innerText),
      title: clean((document.querySelector('#productTitle') || {}).innerText),
      buybox: clean(buybox && buybox.innerText),
      availability: clean(availability && availability.innerText),
      price: clean((document.querySelector('.priceToPay, #corePrice_feature_div .a-offscreen') || {}).innerText),
      buyControl: Boolean(addToCart && addToCart.offsetParent !== null),
      captcha: Boolean(document.querySelector('form[action*="validateCaptcha"], #captchacharacters'))
    };
  });
}

async function prepareRoutes(context) {
  if (context.__de10Routes) return;
  context.__de10Routes = true;
  await context.route('**/*', route => {
    const type = route.request().resourceType();
    if (type === 'image' || type === 'media' || type === 'font') return route.abort();
    return route.continue();
  });
}

/**
 * @param {import('playwright').Page} page
 * @param {import('playwright').BrowserContext} context
 * @param {{limit?: number, budgetMs?: number, priorities?: string[]}} [options]
 */
async function run(page, context, options = {}) {
  page.setDefaultTimeout(6000);
  await prepareRoutes(context);

  const location = await page.evaluate(() => {
    const el = document.querySelector('#glow-ingress-line2');
    return el ? el.innerText.replace(/\s+/g, ' ').trim() : null;
  });
  if (!/10115/.test(String(location || ''))) {
    return { ok: false, reason: 'DELIVERY_LOCATION_NOT_GERMAN', location };
  }

  const priorities = new Set(options.priorities || [...PRIORITIES]);
  const all = (JSON.parse(fs.readFileSync(CANDIDATES, 'utf8')).candidates || [])
    .filter(candidate => priorities.has(candidate.priority));
  const doc = loadDoc();
  // Later batches (DE-11) continue the same ledger; the phase label only says
  // which batch wrote the newest observation.
  if (options.phase) doc.phase = String(options.phase);
  const checked = new Set(doc.results.map(result => result.asin));
  const pending = options.retryNoProof
    ? all.filter((candidate) => {
      const previous = doc.results.find(result => result.asin === candidate.asin);
      return previous && previous.deliverable !== true && previous.retried !== true;
    })
    : all.filter(candidate => !checked.has(candidate.asin));

  const limit = Number(options.limit) || 25;
  const budgetMs = Number(options.budgetMs) || 100000;
  const started = Date.now();
  const log = [];
  let done = 0;

  for (const candidate of pending) {
    if (done >= limit || Date.now() - started > budgetMs) break;
    const url = `https://www.amazon.de/dp/${candidate.asin}`;
    let httpStatus = null;
    let observed = null;
    let error = null;
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      httpStatus = response ? response.status() : null;
      await page.waitForTimeout(options.retryNoProof ? 1200 : 200);
      observed = await readPage(page);
    } catch (err) {
      error = String(err.message || err).slice(0, 160);
    }

    if (observed && observed.captcha) {
      saveDoc(doc);
      return { ok: false, reason: 'ROBOT_CHECK', checkedTotal: doc.results.length, log };
    }

    const verdict = classify(`${observed ? observed.buybox : ''} ${observed ? observed.availability : ''}`);
    // The buy control is read from the live DOM (add-to-cart visible). A German
    // delivery promise still needs it before the page counts as buyable.
    const deliverable = verdict.deliverable === true
      || (verdict.germanPromise === true
        && verdict.blocked !== true
        && verdict.notAvailable !== true
        && verdict.foreignPostcode !== true
        && Boolean(observed && observed.buyControl));
    const entry = {
      asin: candidate.asin,
      part_number: candidate.part_number,
      priority: candidate.priority,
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
      retried: true,
      signals: verdict,
      error
    };

    const existingIndex = doc.results.findIndex(result => result.asin === candidate.asin);
    if (existingIndex >= 0) doc.results[existingIndex] = entry;
    else doc.results.push(entry);
    checked.add(candidate.asin);
    done += 1;
    log.push(`${candidate.asin}:${entry.deliverable ? 'DE' : 'NO'}`);
    if (done % 10 === 0) saveDoc(doc);
  }

  saveDoc(doc);
  return {
    ok: true,
    pendingBefore: pending.length,
    remaining: pending.length - done,
    checkedTotal: doc.results.length,
    deliverableTotal: doc.results.filter(result => result.deliverable === true).length,
    log
  };
}

module.exports = { run, OUTPUT, CANDIDATES };
