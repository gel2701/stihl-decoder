/**
 * Phase DE-11 — alternative ASIN probe (browser side).
 *
 * Some Amazon.de offers never prove a German delivery promise, for example
 * because that listing is gone or is sold out for Germany. The part may still
 * be buyable through another ASIN on the same marketplace. This probe searches
 * Amazon.de for the part number and checks the listings that name the part
 * number in their own title.
 *
 * It records findings only. A new ASIN is never activated here: a new offer
 * needs the full Two-Gate product verification first (AGENTS.md rule 3 and 4),
 * so every finding is stored as `NEEDS_TWO_GATE` with the proof it has.
 *
 * Run through `preview_playwright` (Cloud browser, German delivery address):
 *   const { run } = require('<root>/scripts/de11_alternative_asin_probe.cjs');
 *   return run(page, context, { limit: 12, budgetMs: 100000 });
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CANDIDATES = path.join(ROOT, 'data/affiliate/de10_candidates.json');
const LEDGER = path.join(ROOT, 'data/affiliate/de10_evidence_raw.json');
const OUTPUT = path.join(ROOT, 'data/affiliate/de11_alternative_asins.json');
const { classify } = require(path.join(ROOT, 'scripts/amazon_de1_evidence_runner.cjs'));

const DELIVERY_POSTCODE = '10115';
const PRIORITIES = ['FIRST_DE_LINK', 'SECOND_CHANNEL'];

const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
const digits = value => String(value || '').replace(/[^0-9]/g, '');

function loadDoc() {
  try {
    const doc = JSON.parse(fs.readFileSync(OUTPUT, 'utf8'));
    if (doc && Array.isArray(doc.results)) return doc;
  } catch { /* new ledger */ }
  return {
    phase: 'DE-11',
    method: 'LIVE_SEARCH_AND_PRODUCT_PAGE',
    delivery_postcode: DELIVERY_POSTCODE,
    results: []
  };
}

function saveDoc(doc) {
  doc.updated_at = new Date().toISOString();
  doc.parts_checked = doc.results.length;
  doc.alternatives_found = doc.results.reduce((count, entry) => count + entry.candidates.length, 0);
  doc.deliverable_alternatives = doc.results.reduce(
    (count, entry) => count + entry.candidates.filter(candidate => candidate.deliverable === true).length,
    0
  );
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, JSON.stringify(doc, null, 2) + '\n', 'utf8');
}

async function readResults(page) {
  return page.evaluate(() => {
    const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
    return [...document.querySelectorAll('[data-component-type="s-search-result"]')].map((el) => ({
      asin: (el.getAttribute('data-asin') || '').toUpperCase(),
      title: clean((el.querySelector('h2') || {}).innerText).slice(0, 300),
      price: clean((el.querySelector('.a-price .a-offscreen') || {}).innerText),
      sponsored: /Gesponsert|Sponsored/i.test(el.innerText || ''),
      whole: clean(el.innerText).slice(0, 400)
    })).filter(entry => /^[A-Z0-9]{10}$/.test(entry.asin));
  });
}

async function readProduct(page) {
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

/**
 * @param {import('playwright').Page} page
 * @param {import('playwright').BrowserContext} context
 * @param {{ limit?: number, budgetMs?: number, parts?: string[] }} [options]
 */
async function run(page, context, options = {}) {
  page.setDefaultTimeout(8000);

  const location = await page.evaluate(() => {
    const el = document.querySelector('#glow-ingress-line2');
    return el ? el.innerText.replace(/\s+/g, ' ').trim() : null;
  });
  if (!/10115/.test(String(location || ''))) {
    return { ok: false, reason: 'DELIVERY_LOCATION_NOT_GERMAN', location };
  }

  const queue = (JSON.parse(fs.readFileSync(CANDIDATES, 'utf8')).candidates || [])
    .filter(candidate => PRIORITIES.includes(candidate.priority));
  const ledger = JSON.parse(fs.readFileSync(LEDGER, 'utf8'));
  const noProof = new Set(ledger.results.filter(result => result.deliverable !== true).map(result => result.asin));

  const doc = loadDoc();
  const done = new Set(doc.results.map(result => result.part_number));
  const wanted = Array.isArray(options.parts) && options.parts.length > 0
    ? new Set(options.parts.map(digits))
    : null;
  const pending = queue
    .filter(candidate => noProof.has(candidate.asin))
    .filter(candidate => !done.has(candidate.part_number))
    .filter(candidate => !wanted || wanted.has(candidate.part_number));

  const limit = Number(options.limit) || 10;
  const budgetMs = Number(options.budgetMs) || 100000;
  const started = Date.now();
  const log = [];
  let processed = 0;

  for (const candidate of pending) {
    if (processed >= limit || Date.now() - started > budgetMs) break;
    const part = digits(candidate.part_number);
    const query = part.length === 11 ? `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}` : part;
    const searchUrl = `https://www.amazon.de/s?k=${encodeURIComponent(query)}`;
    let searchStatus = null;
    let hits = [];
    let captcha = false;
    try {
      const response = await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
      searchStatus = response ? response.status() : null;
      await page.waitForTimeout(600);
      captcha = await page.evaluate(() => Boolean(document.querySelector('form[action*="validateCaptcha"], #captchacharacters')));
      hits = captcha ? [] : await readResults(page);
    } catch { /* keep going with no hits */ }

    if (captcha) {
      saveDoc(doc);
      return { ok: false, reason: 'ROBOT_CHECK', partsChecked: doc.results.length, log };
    }

    // Only a listing that names this exact part number in its own title is a
    // candidate for this part. Anything else is a different product.
    const naming = hits.filter(hit => digits(hit.title).includes(part) && hit.asin !== candidate.asin);
    const candidates = [];
    for (const hit of naming.slice(0, 3)) {
      let product = null;
      let httpStatus = null;
      try {
        const response = await page.goto(`https://www.amazon.de/dp/${hit.asin}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
        httpStatus = response ? response.status() : null;
        await page.waitForTimeout(250);
        product = await readProduct(page);
      } catch { /* no product readout */ }
      if (product && product.captcha) {
        saveDoc(doc);
        return { ok: false, reason: 'ROBOT_CHECK', partsChecked: doc.results.length, log };
      }
      const verdict = classify(`${product ? product.buybox : ''} ${product ? product.availability : ''}`);
      const deliverable = verdict.deliverable === true
        || (verdict.germanPromise === true && verdict.blocked !== true && verdict.notAvailable !== true
          && verdict.foreignPostcode !== true && Boolean(product && product.buyControl));
      candidates.push({
        asin: hit.asin,
        title: hit.title,
        search_price: hit.price,
        sponsored: hit.sponsored,
        http_status: httpStatus,
        product_title: product ? product.title : null,
        delivery_text: product ? clean(product.buybox).slice(0, 300) : null,
        delivery_location: product ? product.location : null,
        buy_control: Boolean(product && product.buyControl),
        deliverable,
        identity: digits(product ? product.title : '').includes(part) ? 'PART_NUMBER_IN_TITLE' : 'SEARCH_TITLE_ONLY'
      });
    }

    doc.results.push({
      part_number: part,
      failed_asin: candidate.asin,
      priority: candidate.priority,
      search_url: searchUrl,
      search_http_status: searchStatus,
      results_seen: hits.length,
      checked_at: new Date().toISOString(),
      candidates,
      status: candidates.some(item => item.deliverable && item.identity === 'PART_NUMBER_IN_TITLE')
        ? 'ALTERNATIVE_FOUND_NEEDS_TWO_GATE'
        : 'NO_ALTERNATIVE_WITH_GERMAN_DELIVERY'
    });
    processed += 1;
    log.push(`${part}:${doc.results[doc.results.length - 1].status}`);
    if (processed % 5 === 0) saveDoc(doc);
  }

  saveDoc(doc);
  return {
    ok: true,
    pendingBefore: pending.length,
    remaining: pending.length - processed,
    partsChecked: doc.results.length,
    alternativesFound: doc.alternatives_found,
    deliverableAlternatives: doc.deliverable_alternatives,
    log
  };
}

module.exports = { run, OUTPUT };
