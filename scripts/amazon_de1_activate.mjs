#!/usr/bin/env node
/**
 * Phase AMAZON-DE-1 — German delivery evidence activation (Amazon.de).
 *
 * Applies the delivery evidence recorded by
 * `scripts/amazon_de1_evidence_runner.cjs` to the existing ACTIVE Amazon.de
 * offers. It never creates, removes, reactivates or deactivates an offer and it
 * never touches a Dutch shipping fact: the only change is the German delivery
 * fact that the German rendering layer requires.
 *
 * The German marketplace page already carries a proven product identity
 * (Two-Gate) and an ACTIVE lifecycle status; what was missing is the separate
 * German delivery proof. Without a `deliverable: true` observation for the exact
 * ASIN the offer keeps its status and simply stays NEEDS_EVIDENCE for Germany.
 *
 * Usage:
 *   node scripts/amazon_de1_activate.mjs [--dry-run]
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { evaluateMarketShipping, readMarketShippingFact } from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const DRY_RUN = process.argv.includes('--dry-run');

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
}

// Later batches (DE-10) reuse this activator with their own evidence ledger and
// report, so both files stay separate and the AMAZON-DE-1 numbers stay auditable.
const PHASE = argValue('--phase') || 'AMAZON-DE-1';
const REGISTRY_PATH = path.join(root, 'data', 'affiliate', 'verified_amazon_registry.json');
const EVIDENCE_PATH = argValue('--evidence')
  ? path.resolve(root, argValue('--evidence'))
  : path.join(root, 'data', 'affiliate', 'amazon_de1_evidence_raw.json');
const EBAY_STORE_PATH = path.join(root, 'data', 'affiliate', 'ebay_offers.json');
const REPORT_PATH = argValue('--report')
  ? path.resolve(root, argValue('--report'))
  : path.join(root, 'data', 'affiliate', 'amazon_de1_activation.json');

const DE_TAG = (process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21').trim();
const MAX_EVIDENCE_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

const registry = readJson(REGISTRY_PATH);
const evidenceDoc = readJson(EVIDENCE_PATH);
const ebayStore = readJson(EBAY_STORE_PATH);

const offers = Array.isArray(registry.offers) ? registry.offers : [];
const ebayOffers = Array.isArray(ebayStore.offers) ? ebayStore.offers : [];

/* ----------------------------------------------------- Existing DE coverage --- */

const ebayDeParts = new Set(ebayOffers
  .filter(offer => offer
    && offer.status === 'ACTIVE'
    && String(offer.marketplace || '').toUpperCase() === 'EBAY_DE'
    && offer.ships_to_de === true
    && String(offer.shipping_status_de || '') === 'SHIPS_TO_DE_CONFIRMED')
  .map(offer => PartNormalizer.normalizePartNumber(offer.part_number))
  .filter(Boolean));

const amazonDePartsWithGermanProof = new Set(offers
  .filter(offer => offer
    && String(offer.marketplace || '').toLowerCase() === 'amazon.de'
    && evaluateMarketShipping(offer, 'DE').confirmed)
  .map(offer => PartNormalizer.normalizePartNumber(offer.part_number))
  .filter(Boolean));

/* --------------------------------------------------------------- Evidence --- */

const now = Date.now();
const evidenceByAsin = new Map();
const rejectedEvidence = [];

for (const result of (evidenceDoc.results || [])) {
  const asin = String(result.asin || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(asin)) {
    rejectedEvidence.push({ asin: result.asin, reason: 'INVALID_ASIN' });
    continue;
  }
  if (result.deliverable !== true) {
    rejectedEvidence.push({ asin, reason: 'NO_GERMAN_DELIVERY_PROOF' });
    continue;
  }
  if (result.http_status !== 200) {
    rejectedEvidence.push({ asin, reason: `HTTP_${result.http_status}` });
    continue;
  }
  if (!/10115/.test(String(result.delivery_location || ''))) {
    rejectedEvidence.push({ asin, reason: 'DELIVERY_LOCATION_NOT_GERMAN' });
    continue;
  }
  const checkedAt = Date.parse(result.checked_at || '');
  if (!Number.isFinite(checkedAt) || (now - checkedAt) > MAX_EVIDENCE_AGE_MS) {
    rejectedEvidence.push({ asin, reason: 'EVIDENCE_STALE' });
    continue;
  }
  evidenceByAsin.set(asin, result);
}

/* -------------------------------------------------------------- Activate --- */

const beforeSnapshot = offers.map(offer => JSON.stringify(offer));
const beforeStatuses = offers.map(offer => offer.status);

let activated = 0;
let alreadyHadProof = 0;
const activatedParts = new Set();
const firstGermanAmazonLinkParts = new Set();
const firstGermanLinkAnyChannelParts = new Set();
const skipped = [];

for (const offer of offers) {
  if (String(offer.marketplace || '').toLowerCase() !== 'amazon.de') continue;
  if (offer.status !== 'ACTIVE') continue;

  const asin = String(offer.asin || '').trim().toUpperCase();
  const evidence = evidenceByAsin.get(asin);
  if (!evidence) continue;

  if (readMarketShippingFact(offer, 'DE').flag === true) {
    alreadyHadProof += 1;
    continue;
  }

  const directUrl = String(offer.direct_affiliate_url || '');
  if (!directUrl.includes(`tag=${DE_TAG}`)) {
    skipped.push({ asin, part_number: offer.part_number, reason: 'DE_AFFILIATE_TAG_MISMATCH' });
    continue;
  }

  const part = PartNormalizer.normalizePartNumber(offer.part_number);
  const hadAnyGermanLink = part && (ebayDeParts.has(part) || amazonDePartsWithGermanProof.has(part));

  offer.ships_to_de = true;
  offer.shipping_status_de = 'SHIPS_TO_DE_CONFIRMED';
  offer.last_shipping_verified_de = evidence.checked_at;
  offer.shipping_destinations_de = ['DE'];
  offer.shipping_evidence_de = {
    source: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK',
    method: 'HEADLESS_BROWSER_GET_WITH_GERMAN_DELIVERY_LOCATION',
    marketplace: 'amazon.de',
    asin,
    url: evidence.url,
    http_status: evidence.http_status,
    delivery_location: evidence.delivery_location,
    delivery_postcode: evidence.delivery_postcode,
    delivery_text: evidence.delivery_text,
    availability_text: evidence.availability_text,
    checked_at: evidence.checked_at,
    checked_by: 'scripts/amazon_de1_evidence_runner.cjs'
  };
  offer.german_delivery_activation = {
    phase: PHASE,
    activated_at: new Date(now).toISOString(),
    evidence_source: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK',
    dutch_shipping_fact_untouched: true
  };

  activated += 1;
  if (part) {
    activatedParts.add(part);
    if (!amazonDePartsWithGermanProof.has(part)) firstGermanAmazonLinkParts.add(part);
    if (!hadAnyGermanLink) firstGermanLinkAnyChannelParts.add(part);
  }
  amazonDePartsWithGermanProof.add(part);
}

/* ----------------------------------------------------------------- Report --- */

const deOffers = offers.filter(o => String(o.marketplace || '').toLowerCase() === 'amazon.de');
const deActive = deOffers.filter(o => o.status === 'ACTIVE');
const deConfirmed = deOffers.filter(o => evaluateMarketShipping(o, 'DE').confirmed);
const deActiveUnproven = deActive.filter(o => !evaluateMarketShipping(o, 'DE').confirmed);

const report = {
  phase: PHASE,
  generated_at: new Date(now).toISOString(),
  dry_run: DRY_RUN,
  evidence: {
    checked_asins: (evidenceDoc.results || []).length,
    usable_german_evidence: evidenceByAsin.size,
    rejected: rejectedEvidence.length,
    rejected_reasons: rejectedEvidence.slice(0, 50)
  },
  activation: {
    offers_activated_for_germany: activated,
    offers_already_had_german_proof: alreadyHadProof,
    skipped: skipped.length,
    skip_reasons: skipped.slice(0, 20),
    parts_with_new_german_amazon_link: activatedParts.size,
    parts_with_first_amazon_de_direct_link: firstGermanAmazonLinkParts.size,
    parts_with_first_german_buy_link_any_channel: firstGermanLinkAnyChannelParts.size
  },
  preservation: {
    offers_total_before: beforeSnapshot.length,
    offers_total_after: offers.length,
    dutch_records_changed: offers.reduce((count, offer, index) => {
      const isDutch = String(offer.marketplace || 'amazon.nl').toLowerCase() === 'amazon.nl';
      return isDutch && JSON.stringify(offer) !== beforeSnapshot[index] ? count + 1 : count;
    }, 0),
    statuses_changed: offers.reduce((count, offer, index) => (offer.status !== beforeStatuses[index] ? count + 1 : count), 0),
    evidence_fields_only: true
  },
  registry_after: {
    amazon_de_offers: deOffers.length,
    amazon_de_active: deActive.length,
    amazon_de_with_german_delivery_proof: deConfirmed.length,
    amazon_de_active_without_german_proof: deActiveUnproven.length,
    amazon_nl_active: offers.filter(o => o.status === 'ACTIVE' && String(o.marketplace || 'amazon.nl').toLowerCase() === 'amazon.nl').length
  }
};

if (!DRY_RUN) {
  // Keep the exported metrics in sync with the records (Phase 74B invariant).
  const all = offers;
  const isActive = o => o.status === 'ACTIVE' || o.pilot_active === true;
  registry.metrics = {
    ...(registry.metrics || {}),
    total_registered: all.length,
    staged: all.filter(o => o.status === 'STAGED').length,
    verified: all.filter(o => o.status === 'VERIFIED').length,
    active: all.filter(isActive).length,
    active_nl: all.filter(o => isActive(o) && (!o.marketplace || o.marketplace === 'amazon.nl')).length,
    active_de: all.filter(o => isActive(o) && o.marketplace === 'amazon.de').length,
    active_unique_parts: new Set(all.filter(isActive).map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(Boolean)).size,
    parts_with_amazon_offer: new Set(all.map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(Boolean)).size,
    suspended: all.filter(o => o.status === 'SUSPENDED').length,
    research_required: all.filter(o => o.status === 'RESEARCH_REQUIRED').length
  };
  registry.generated_at = new Date(now).toISOString();
  const batchKey = PHASE === 'DE-10' ? 'de10_activation' : (PHASE === 'DE-11' ? 'de11_activation' : 'amazon_de1');
  registry[batchKey] = {
    activated_at: report.generated_at,
    offers_activated_for_germany: activated,
    evidence_source: 'LIVE_PRODUCT_PAGE_DELIVERY_CHECK'
  };
  fs.writeFileSync(REGISTRY_PATH, JSON.stringify(registry, null, 2) + '\n', 'utf8');
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
}

console.log(JSON.stringify(report, null, 2));
