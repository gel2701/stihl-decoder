/**
 * Phase AMAZON-DE-1 — Amazon.de delivery-evidence runner (browser side).
 *
 * The Amazon Creators API is not authorized in this environment, so the
 * remaining allowed source of a German delivery fact is the public Amazon.de
 * product page itself. This module opens the exact ASIN page with the delivery
 * location set to a German address (Berlin 10115) and records what Amazon's own
 * buy box states for that address.
 *
 * It is deliberately conservative:
 *  - one sequential page visit per ASIN, no concurrency, no retries hammering,
 *  - a robot/captcha page aborts the run instead of being interpreted as
 *    "does not ship",
 *  - nothing is written to the offer registry here; only raw observations are
 *    appended to `data/affiliate/amazon_de1_evidence_raw.json`,
 *  - an ASIN is only recorded as deliverable when the buy box shows a German
 *    delivery promise for the configured postcode and a buy control.
 *
 * Executed through the Cloud browser (`preview_playwright`), not by node.
 * Requires `page`, `context` and a candidate file produced by
 * `scripts/amazon_de1_inventory.mjs`.
 */

const fs = require('fs');
const path = require('path');

const ROOT = '/workspace/chats/970505035018ff6fe86a9a0b';
const CANDIDATES = path.join(ROOT, 'data/affiliate/amazon_de1_candidates.json');
const RAW_EVIDENCE = path.join(ROOT, 'data/affiliate/amazon_de1_evidence_raw.json');
const DELIVERY_POSTCODE = '10115';
const DELIVERY_LOCATION = 'Berlin 10115';

const CLEAN = s => String(s || '').replace(/\s+/g, ' ').trim();

function classify(text) {
  const t = CLEAN(text);
  const blocked = /kann nicht an|nicht an den ausgewählten lieferort|cannot be dispatched|nicht an ihre ausgewählte lieferadresse|leider nicht an/i.test(t);
  const notAvailable = /derzeit nicht verfügbar|nicht auf lager|currently unavailable|out of stock/i.test(t);
  const germanPromise = /lieferung nach 10115|gratis lieferung|kostenlose lieferung|kostenfreie lieferung|kostenloser versand|lieferung .{0,40}berlin/i.test(t);
  const buyControl = /in den einkaufswagen|jetzt kaufen|add to basket|add to cart/i.test(t);
  // A delivery promise that names another postcode belongs to another country.
  const namedPostcode = t.match(/lieferung nach\s*(\d{5})/i);
  const foreignPostcode = Boolean(namedPostcode && namedPostcode[1] !== '10115');
  return {
    blocked,
    notAvailable,
    germanPromise,
    buyControl,
    foreignPostcode,
    deliverable: !blocked && !notAvailable && !foreignPostcode && germanPromise && buyControl
  };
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

function loadRaw() {
  try {
    const doc = JSON.parse(fs.readFileSync(RAW_EVIDENCE, 'utf8'));
    if (doc && Array.isArray(doc.results)) return doc;
  } catch { /* new file */ }
  return { phase: 'AMAZON-DE-1', method: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK', delivery_postcode: DELIVERY_POSTCODE, results: [] };
}

function saveRaw(doc) {
  doc.updated_at = new Date().toISOString();
  doc.checked = doc.results.length;
  doc.deliverable = doc.results.filter(r => r.deliverable === true).length;
  fs.writeFileSync(RAW_EVIDENCE, JSON.stringify(doc, null, 2) + '\n', 'utf8');
}

/**
 * @param {import('playwright').Page} page
 * @param {import('playwright').BrowserContext} context
 * @param {{start?: number, end?: number, budgetMs?: number, priority?: string}} opts
 */
async function ensureFastRoutes(context) {
  if (context.__de1FastRoutes) return;
  context.__de1FastRoutes = true;
  await context.route('**/*', route => {
    const type = route.request().resourceType();
    if (type === 'image' || type === 'media' || type === 'font') return route.abort();
    return route.continue();
  });
}

async function run(page, context, opts = {}) {
  page.setDefaultTimeout(6000);
  await ensureFastRoutes(context);
  const candidates = JSON.parse(fs.readFileSync(CANDIDATES, 'utf8')).candidates || [];
  const queue = opts.priority ? candidates.filter(c => c.priority === opts.priority) : candidates;
  const raw = loadRaw();
  const already = new Set(raw.results.filter(r => r.deliverable === true).map(r => r.asin));

  const start = Number(opts.start) || 0;
  const end = opts.end === undefined ? queue.length : Number(opts.end);
  const budgetMs = Number(opts.budgetMs) || 90000;
  const started = Date.now();
  const log = [];

  // The German delivery address is a session cookie; confirm it once per run.
  const location = await page.evaluate(() => {
    const el = document.querySelector('#glow-ingress-line2');
    return el ? el.innerText.replace(/\s+/g, ' ').trim() : null;
  });
  if (!/10115/.test(String(location || ''))) {
    return { ok: false, reason: 'DELIVERY_LOCATION_NOT_GERMAN', location };
  }

  let index = start;
  for (; index < end; index += 1) {
    if (Date.now() - started > budgetMs) break;
    const candidate = queue[index];
    if (!candidate || !candidate.asin) continue;
    if (already.has(candidate.asin)) { log.push(`${candidate.asin}:already`); continue; }

    const url = `https://www.amazon.de/dp/${candidate.asin}`;
    let httpStatus = null;
    let observed = null;
    let error = null;
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      httpStatus = response ? response.status() : null;
      await page.waitForTimeout(250);
      observed = await readPage(page);
    } catch (err) {
      error = String(err.message || err).slice(0, 160);
    }

    if (observed && observed.captcha) {
      log.push('CAPTCHA_STOP');
      saveRaw(raw);
      return { ok: false, reason: 'ROBOT_CHECK', index, log, checked: raw.results.length };
    }

    const buyboxText = observed ? `${observed.buybox} ${observed.availability}` : '';
    const verdict = classify(buyboxText);
    const entry = {
      asin: candidate.asin,
      part_number: candidate.part_number,
      priority: candidate.priority,
      url,
      http_status: httpStatus,
      checked_at: new Date().toISOString(),
      delivery_location: DELIVERY_LOCATION,
      delivery_postcode: DELIVERY_POSTCODE,
      page_title: observed ? observed.title : null,
      price_text: observed ? observed.price : null,
      delivery_text: observed ? CLEAN(observed.buybox).slice(0, 400) : null,
      availability_text: observed ? observed.availability : null,
      deliverable: verdict.deliverable === true,
      signals: verdict,
      error
    };
    const existingIndex = raw.results.findIndex(r => r.asin === candidate.asin);
    if (existingIndex >= 0) raw.results[existingIndex] = entry;
    else raw.results.push(entry);
    if (entry.deliverable) already.add(candidate.asin);
    log.push(`${candidate.asin}:${entry.deliverable ? 'DELIVERABLE' : 'NO'}`);
    if (log.length % 10 === 0) saveRaw(raw);
  }

  saveRaw(raw);
  return {
    ok: true,
    queueTotal: queue.length,
    nextIndex: index,
    done: index >= end,
    checkedThisRun: log.filter(entry => !entry.endsWith(':already')).length,
    checkedTotal: raw.results.length,
    deliverableTotal: raw.results.filter(r => r.deliverable === true).length,
    log
  };
}

module.exports = { run, classify };
