#!/usr/bin/env node
/**
 * Phase AMAZON-DE-1 — Existing Evidence Inventory (read-only)
 *
 * Inventories every Amazon offer already present in the production registry,
 * splits it by marketplace and by German delivery evidence, and intersects it
 * with the parts that are actually published on the German pilot pages.
 *
 * It also writes the prioritised evidence queue
 * (`data/affiliate/amazon_de1_candidates.json`) that the delivery-evidence
 * runner consumes. Nothing is activated here: the script only reads and
 * reports.
 *
 * Usage: node scripts/amazon_de1_inventory.mjs [--out <path>]
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { DE_PILOT_MODELS } from '../src/i18n/dePublication.js';
import { evaluateMarketShipping } from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const outArgIndex = args.indexOf('--out');
const outPath = outArgIndex >= 0 && args[outArgIndex + 1]
  ? path.resolve(root, args[outArgIndex + 1])
  : path.join(root, 'data', 'affiliate', 'amazon_de1_inventory.json');
const candidatesPath = path.join(root, 'data', 'affiliate', 'amazon_de1_candidates.json');

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(root, relPath), 'utf8'));
}

const database = readJson('data/stihl_database.json');
const registry = readJson('data/affiliate/verified_amazon_registry.json');
const ebayStore = readJson('data/affiliate/ebay_offers.json');

const offers = Array.isArray(registry.offers) ? registry.offers : [];

function isActive(offer) {
  return offer && offer.status === 'ACTIVE';
}

function marketplaceOf(offer) {
  return String(offer.marketplace || 'amazon.nl').trim().toLowerCase();
}

function isDirectForDe(offer) {
  return evaluateMarketShipping(offer, 'DE').confirmed === true;
}

/* ---------------------------------------------------------------- Amazon --- */

const activeOffers = offers.filter(isActive);
const nlActive = activeOffers.filter(o => marketplaceOf(o) === 'amazon.nl');
const deOffers = offers.filter(o => marketplaceOf(o) === 'amazon.de');
const deActive = deOffers.filter(isActive);

const unique = list => [...new Set(list)];
const nlAsins = unique(nlActive.map(o => String(o.asin || '').trim().toUpperCase()).filter(Boolean));
const deAsins = unique(deOffers.map(o => String(o.asin || '').trim().toUpperCase()).filter(Boolean));
const deActiveAsins = unique(deActive.map(o => String(o.asin || '').trim().toUpperCase()).filter(Boolean));
const nlParts = unique(nlActive.map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(Boolean));
const deParts = unique(deOffers.map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(Boolean));
const deActiveParts = unique(deActive.map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(Boolean));

// Same ASIN already proven on Amazon.nl and already registered on Amazon.de:
// this is the identity that is reused instead of re-verifying a product match.
const asinsReusedFromNl = deAsins.filter(asin => nlAsins.includes(asin));
const partsReusedFromNl = deActiveParts.filter(part => nlParts.includes(part));

// German shipping evidence already present in the registry (none before AMAZON-DE-1).
const deWithGermanEvidence = deOffers.filter(isDirectForDe);
const deWithoutGermanEvidence = deOffers.filter(o => !isDirectForDe(o));
const deActiveWithGermanEvidence = deActive.filter(isDirectForDe);
const deActiveWithoutGermanEvidence = deActive.filter(o => !isDirectForDe(o));

/* ------------------------------------------------------------------- eBay --- */

const ebayOffers = Array.isArray(ebayStore.offers) ? ebayStore.offers : [];
const ebayDeConfirmed = ebayOffers.filter(offer => offer
  && offer.status === 'ACTIVE'
  && String(offer.marketplace || '').toUpperCase() === 'EBAY_DE'
  && offer.ships_to_de === true
  && String(offer.shipping_status_de || '') === 'SHIPS_TO_DE_CONFIRMED');
const ebayDeParts = unique(ebayDeConfirmed.map(o => PartNormalizer.normalizePartNumber(o.part_number)).filter(Boolean));

/* -------------------------------------------------- German pilot pages --- */

const pilotModelNames = new Set(DE_PILOT_MODELS.map(entry => String(entry.model || '').toLowerCase()));
const documentedPartsByModel = [];
const pilotPartsSet = new Set();

const modelEntries = Array.isArray(database.models) ? database.models : [];
for (const model of modelEntries) {
  const name = String(model.model_name || model.name || '').trim();
  if (!name || !pilotModelNames.size) continue;
  const pilotEntry = DE_PILOT_MODELS.find(entry => String(entry.model || '').toLowerCase() === name.toLowerCase());
  if (!pilotEntry) continue;
  let sections = [];
  try {
    sections = PartCatalogResolver.getSectionsForModel(name, null, null, database) || [];
  } catch {
    sections = [];
  }
  const parts = unique(sections.flatMap(section => (section.parts || [])
    .map(part => PartNormalizer.normalizePartNumber(part.part_number))
    .filter(Boolean)));
  parts.forEach(part => pilotPartsSet.add(part));
  documentedPartsByModel.push({ model: name, slug: pilotEntry.slug, documented_parts: parts.length });
}

const pilotParts = [...pilotPartsSet];

/* ------------------------------------------------------------ Cross-tabs --- */

const deOfferByPart = new Map();
for (const offer of deActive) {
  const part = PartNormalizer.normalizePartNumber(offer.part_number);
  if (!part) continue;
  if (!deOfferByPart.has(part)) deOfferByPart.set(part, []);
  deOfferByPart.get(part).push(offer);
}

const ebayDePartSet = new Set(ebayDeParts);

const pilotPartsWithoutAnyDeLink = pilotParts.filter(part => !ebayDePartSet.has(part) && !deActiveWithGermanEvidence.some(o => PartNormalizer.normalizePartNumber(o.part_number) === part));
const pilotPartsWithEbayOnly = pilotParts.filter(part => ebayDePartSet.has(part) && !deActiveWithGermanEvidence.some(o => PartNormalizer.normalizePartNumber(o.part_number) === part));
const pilotPartsWithDeAmazon = pilotParts.filter(part => deActiveWithGermanEvidence.some(o => PartNormalizer.normalizePartNumber(o.part_number) === part));

const partsLackingAnyDeLink = deActiveParts.filter(part => !ebayDePartSet.has(part));

/* ------------------------------------------------------- Evidence queue --- */

// Priority A: parts published on a German pilot page that have no German direct
// link yet (a first German buy link). Priority B: pilot parts that only have an
// eBay.de link (an extra Amazon channel). Both need a German delivery proof for
// the exact Amazon.de ASIN.
const queue = [];
const queued = new Set();

function pushCandidate(part, offer, priority) {
  const asin = String(offer.asin || '').trim().toUpperCase();
  const key = `${part}:${asin}`;
  if (queued.has(key)) return;
  queued.add(key);
  queue.push({
    part_number: part,
    asin,
    marketplace: 'amazon.de',
    priority,
    product_title: offer.product_title || null,
    brand: offer.brand || null,
    current_status: offer.status,
    german_evidence: null,
    affiliate_url: offer.direct_affiliate_url || `https://www.amazon.de/dp/${asin}?tag=srihldecode00-21`
  });
}

const pilotNoLinkParts = new Set(pilotPartsWithoutAnyDeLink);
const pilotEbayOnlyParts = new Set(pilotPartsWithEbayOnly);

for (const part of pilotPartsWithoutAnyDeLink) {
  for (const offer of (deOfferByPart.get(part) || [])) pushCandidate(part, offer, 'FIRST_DE_LINK');
}
for (const part of pilotPartsWithEbayOnly) {
  for (const offer of (deOfferByPart.get(part) || [])) pushCandidate(part, offer, 'SECOND_CHANNEL');
}
// Everything else stays in the queue behind the pilot-page work so a later run
// can keep expanding without a new investigation round.
for (const part of deActiveParts) {
  if (pilotNoLinkParts.has(part) || pilotEbayOnlyParts.has(part)) continue;
  for (const offer of (deOfferByPart.get(part) || [])) pushCandidate(part, offer, 'REMAINING_DE');
}

const priorityCounts = queue.reduce((acc, item) => {
  acc[item.priority] = (acc[item.priority] || 0) + 1;
  return acc;
}, {});

/* ------------------------------------------------------------------ Write --- */

const report = {
  phase: 'AMAZON-DE-1',
  generated_at: new Date().toISOString(),
  source: 'data/affiliate/verified_amazon_registry.json + data/affiliate/ebay_offers.json + data/stihl_database.json',
  amazon_creators_authorization: {
    credentials_present: Boolean(process.env.AMAZON_CREATORS_CLIENT_ID && process.env.AMAZON_CREATORS_CLIENT_SECRET),
    missing_env_vars: [
      'AMAZON_CREATORS_CLIENT_ID',
      'AMAZON_CREATORS_CLIENT_SECRET',
      'AMAZON_CREATORS_CREDENTIAL_VERSION',
      'AMAZON_CREATORS_PARTNER_TAG_DE'
    ].filter(name => !process.env[name]),
    partner_tag_de: process.env.AMAZON_ASSOCIATE_TAG_DE ? 'env:AMAZON_ASSOCIATE_TAG_DE' : 'repository-default'
  },
  inventory: {
    registry_total: offers.length,
    amazon_nl_active_offers: nlActive.length,
    amazon_nl_active_asins: nlAsins.length,
    amazon_nl_active_parts: nlParts.length,
    amazon_de_offers: deOffers.length,
    amazon_de_active_offers: deActive.length,
    amazon_de_unique_asins: deAsins.length,
    amazon_de_active_unique_asins: deActiveAsins.length,
    amazon_de_parts: deParts.length,
    amazon_de_active_parts: deActiveParts.length,
    asins_reused_from_nl: asinsReusedFromNl.length,
    parts_with_nl_and_de_offer: partsReusedFromNl.length
  },
  german_evidence: {
    de_offers_with_german_shipping_proof: deWithGermanEvidence.length,
    de_active_offers_with_german_shipping_proof: deActiveWithGermanEvidence.length,
    de_offers_without_german_shipping_proof: deWithoutGermanEvidence.length,
    de_active_offers_without_german_shipping_proof: deActiveWithoutGermanEvidence.length,
    ebay_de_confirmed_offers: ebayDeConfirmed.length,
    ebay_de_parts_with_direct_link: ebayDeParts.length
  },
  german_pages: {
    pilot_models: documentedPartsByModel.length,
    pilot_documented_parts: pilotParts.length,
    pilot_parts_with_german_amazon_link: pilotPartsWithDeAmazon.length,
    pilot_parts_with_ebay_only: pilotPartsWithEbayOnly.length,
    pilot_parts_without_any_german_direct_link: pilotPartsWithoutAnyDeLink.length,
    per_model: documentedPartsByModel
  },
  potential: {
    parts_with_amazon_de_offer_but_no_german_link: partsLackingAnyDeLink.length,
    evidence_queue_total: queue.length,
    evidence_queue_by_priority: priorityCounts,
    queue_first_de_link_on_pilot_pages: pilotPartsWithoutAnyDeLink.filter(part => deOfferByPart.has(part)).length
  }
};

fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
fs.writeFileSync(candidatesPath, JSON.stringify({
  phase: 'AMAZON-DE-1',
  generated_at: report.generated_at,
  purpose: 'Amazon.de ASINs that need an independent German delivery proof before activation',
  total: queue.length,
  candidates: queue
}, null, 2) + '\n', 'utf8');

console.log(JSON.stringify(report, null, 2));
console.error(`\nWrote ${path.relative(root, outPath)} and ${path.relative(root, candidatesPath)}`);
