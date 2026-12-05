/**
 * scripts/de1_market_report.mjs
 *
 * Phase DE-1 — Country-specific market report.
 *
 * Read-only audit over the committed offer stores. It reports the Dutch and
 * German ACTIVE sets separately, the intersection, the candidates that only miss
 * a German shipping proof, and the coverage of the German model pilot.
 *
 * Writes data/affiliate/de1_market_report.json and prints a summary. It never
 * mutates an offer, a registry or a store.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getDePublishedModels } from '../src/i18n/dePublication.js';
import {
  auditOffersByMarket,
  evaluateMarketShipping,
  normalizeShippingRecord,
  getMarketCampaignConfig,
  MARKET_SHIPPING_STATUS
} from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

const database = readJson('data/stihl_database.json');
const amazonRegistry = readJson('data/affiliate/verified_amazon_registry.json');
const ebayStore = readJson('data/affiliate/ebay_offers.json');

const amazonActive = (amazonRegistry.offers || []).filter(offer => offer.status === 'ACTIVE');
const ebayActive = (ebayStore.offers || []).filter(offer => offer.status === 'ACTIVE');
const activeOffers = [...amazonActive, ...ebayActive];

const audit = auditOffersByMarket(activeOffers);
const campaignConfig = getMarketCampaignConfig();

function isGermanMarketplace(offer) {
  const marketplace = String(offer.marketplace || offer.marketplace_id || '').toUpperCase();
  return marketplace === 'EBAY_DE' || marketplace === 'AMAZON.DE';
}

function isDutchMarketplace(offer) {
  const marketplace = String(offer.marketplace || offer.marketplace_id || '').toUpperCase();
  return marketplace === 'EBAY_NL' || marketplace === 'AMAZON.NL';
}

const deMarketplaceCandidates = activeOffers.filter(isGermanMarketplace);
const nlMarketplaceCandidates = activeOffers.filter(isDutchMarketplace);

const needsEvidenceOffers = deMarketplaceCandidates.filter(
  offer => evaluateMarketShipping(offer, 'DE').status === MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE
);
const confirmedDeOffers = activeOffers.filter(offer => evaluateMarketShipping(offer, 'DE').confirmed);
const confirmedNlOffers = activeOffers.filter(offer => evaluateMarketShipping(offer, 'NL').confirmed);

const pilotModels = getDePublishedModels(database);
const pilotPartNumbers = new Set();
const modelCoverage = [];
for (const model of pilotModels) {
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  let parts = 0;
  for (const section of sections) {
    for (const part of (section.parts || [])) {
      if (part?.part_number) {
        pilotPartNumbers.add(part.part_number);
        parts += 1;
      }
    }
  }
  modelCoverage.push({
    model: model.model_name,
    slug: model.slug || model.id,
    category: model.category_slug,
    sections: sections.length,
    parts
  });
}

const pilotPartOfferCoverage = [...pilotPartNumbers].filter(partNumber => (
  activeOffers.some(offer => offer.part_number === partNumber)
)).length;

// Shipping-field migration check: every previously valid Dutch proof must still
// resolve to a positive Dutch fact through the compatibility map.
let nlRecordsNormallyMapped = 0;
let nlProofsLost = 0;
let deFactsPresent = 0;
for (const offer of activeOffers) {
  const normalized = normalizeShippingRecord(offer);
  const previouslyDutch = offer.ships_to_nl === true
    || offer.shipping_status === 'SHIPS_TO_NL_CONFIRMED'
    || offer.shipping_to_nl_status === 'SHIPS_TO_NL_CONFIRMED';
  if (previouslyDutch) {
    if (normalized.ships_to_nl === true) nlRecordsNormallyMapped += 1;
    else nlProofsLost += 1;
  }
  if (normalized.ships_to_de !== null) deFactsPresent += 1;
}

const report = {
  schema_version: 1,
  phase: 'DE-1',
  generated_at: new Date().toISOString(),
  policy: {
    shared_parts_database: true,
    separate_affiliate_markets: true,
    delivery_destination_is_decisive: true,
    nl_offer_never_inherits_de_status: true,
    de_index_approved: process.env.DE_INDEX_APPROVED === 'true'
  },
  offers: {
    active_total: activeOffers.length,
    active_nl_marketplace: nlMarketplaceCandidates.length,
    active_de_marketplace: deMarketplaceCandidates.length,
    nl_confirmed: audit.NL.confirmed,
    nl_needs_evidence: audit.NL.needs_evidence,
    nl_does_not_ship: audit.NL.does_not_ship,
    de_confirmed: audit.DE.confirmed,
    de_needs_evidence: audit.DE.needs_evidence,
    de_does_not_ship: audit.DE.does_not_ship,
    active_in_both_markets: audit.both,
    // Phase DE-1 activates no new German offer: every German-marketplace
    // candidate still misses an explicit German shipping proof.
    new_de_amazon_asins: 0,
    new_de_ebay_offers: 0,
    parts_with_first_direct_de_link: new Set(confirmedDeOffers.map(offer => offer.part_number)).size,
    parts_with_confirmed_nl_link: new Set(confirmedNlOffers.map(offer => offer.part_number)).size
  },
  de_candidates_needing_evidence: {
    offers: needsEvidenceOffers.length,
    parts: new Set(needsEvidenceOffers.map(offer => offer.part_number)).size,
    by_marketplace: needsEvidenceOffers.reduce((acc, offer) => {
      const key = String(offer.marketplace || offer.marketplace_id || 'UNKNOWN').toUpperCase();
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {})
  },
  shipping_field_migration: {
    nl_proofs_preserved: nlRecordsNormallyMapped,
    nl_proofs_lost: nlProofsLost,
    offers_with_explicit_de_fact: deFactsPresent,
    note: 'Legacy Dutch fields map to ships_to_nl / shipping_evidence_nl / last_shipping_verified_nl. No German fact is derived from a Dutch one.'
  },
  german_pilot: {
    models: pilotModels.length,
    parts: pilotPartNumbers.size,
    parts_with_active_offer: pilotPartOfferCoverage,
    coverage: modelCoverage
  },
  affiliate_configuration: campaignConfig
};

const outputPath = path.join(rootDir, 'data', 'affiliate', 'de1_market_report.json');
fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('================ STIHLDecoder DE-1 market report ================');
console.log(`ACTIVE offers total:                 ${report.offers.active_total}`);
console.log(`ACTIVE Netherlands (confirmed):      ${report.offers.nl_confirmed}`);
console.log(`ACTIVE Germany (confirmed):          ${report.offers.de_confirmed}`);
console.log(`ACTIVE in both countries:            ${report.offers.active_in_both_markets}`);
console.log(`NL proofs preserved in migration:    ${report.shipping_field_migration.nl_proofs_preserved}`);
console.log(`NL proofs lost in migration:         ${report.shipping_field_migration.nl_proofs_lost}`);
console.log(`DE candidates NEEDS_EVIDENCE:        ${report.de_candidates_needing_evidence.offers} offers / ${report.de_candidates_needing_evidence.parts} parts`);
console.log(`German pilot models:                 ${report.german_pilot.models}`);
console.log(`German pilot parts:                  ${report.german_pilot.parts}`);
console.log(`German pilot parts with active offer:${report.german_pilot.parts_with_active_offer}`);
console.log(`Report written to:                   ${path.relative(rootDir, outputPath)}`);
console.log('=================================================================');
