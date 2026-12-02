/**
 * scripts/phase104b_affiliate_coverage.mjs
 *
 * Meet de werkelijke commerciële dekking van de GSC-prioriteitsmodellen en de
 * concrete onderdeelnummers uit de GSC-export, op basis van de bestaande
 * Amazon-registry en eBay-aanbiedingen.
 *
 * Dit script activeert niets. Het laat zien:
 * - welke onderdelen al een ACTIVE-aanbieding hebben (blijven behouden);
 * - welke onderdelen een VERIFIED-record hebben dat niet actief getoond wordt;
 * - welke onderdelen geen enkele koopmogelijkheid hebben (werkvoorraad);
 * - waarom er in deze omgeving geen nieuwe ASIN-gegevens zijn aangevuld.
 *
 * Gebruik: node scripts/phase104b_affiliate_coverage.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { loadKeywordBaseline, normalizePartNumber, parseModelName } from '../src/seo/KeywordIntelligence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const reportPath = path.join(rootDir, 'reports', 'phase104b_affiliate_activation.json');

const BATCH_ORDER = ['BG 86', 'BR 600', 'MS 201', 'MS 170', 'MS 261', 'BR 800', 'FS 90'];
const PRIORITY_ORDER = [
  'BG 86', 'MS 201', 'MS 200', 'BR 600', 'MS 210', 'MS 440', 'MS 261',
  'BR 500', 'MS 880', 'MS 362', 'MS 170', 'MS 461', 'FS 80', 'BR 800',
  'FS 100', 'MS 390', 'MS 250', 'FS 90', 'MS 181', 'MS 361'
];

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

function normalizeKey(value) {
  return normalizePartNumber(value) || String(value || '').replace(/[^0-9]/g, '');
}

function familyIds(familyName) {
  const parsed = parseModelName(familyName);
  if (!parsed) return [];
  return parsed.prefix ? [`${parsed.prefix.toLowerCase()}_${parsed.number}`] : [parsed.number];
}

function main() {
  const baseline = loadKeywordBaseline();
  const registry = readJson('data/affiliate/verified_amazon_registry.json');
  const ebay = readJson('data/affiliate/ebay_offers.json');
  const db = new Database(path.join(rootDir, 'data', 'stihl_database.db'), { readonly: true });

  const amazonOffers = Array.isArray(registry.offers) ? registry.offers : [];
  const amazonActive = amazonOffers.filter((offer) => offer.pilot_active === true || offer.status === 'ACTIVE');
  const amazonByPart = new Map();
  for (const offer of amazonOffers) {
    const key = normalizeKey(offer.part_number);
    if (!amazonByPart.has(key)) amazonByPart.set(key, []);
    amazonByPart.get(key).push(offer);
  }

  const ebayOffers = Array.isArray(ebay.offers) ? ebay.offers : [];
  const ebayActive = ebayOffers.filter((offer) => offer.status === 'ACTIVE');
  const ebayByPart = new Map();
  for (const offer of ebayActive) {
    const key = normalizeKey(offer.part_number);
    if (!ebayByPart.has(key)) ebayByPart.set(key, []);
    ebayByPart.get(key).push(offer);
  }

  const activeAmazonParts = new Set(amazonActive.map((offer) => normalizeKey(offer.part_number)));
  const activeEbayParts = new Set(ebayActive.map((offer) => normalizeKey(offer.part_number)));

  function partsForFamily(familyName) {
    const ids = familyIds(familyName);
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    return db.prepare(`SELECT DISTINCT part_number FROM model_part_fitments WHERE canonical_model_id IN (${placeholders})`)
      .all(...ids)
      .map((row) => normalizeKey(row.part_number));
  }

  function describeModel(familyName) {
    const parts = partsForFamily(familyName);
    const withAmazon = parts.filter((part) => activeAmazonParts.has(part));
    const withEbay = parts.filter((part) => activeEbayParts.has(part));
    const without = parts.filter((part) => !activeAmazonParts.has(part) && !activeEbayParts.has(part));
    const verifiedNotActive = parts.filter((part) => {
      const records = amazonByPart.get(part) || [];
      return records.some((record) => record.status === 'VERIFIED') && !activeAmazonParts.has(part);
    });
    return {
      model: familyName,
      parts_total: parts.length,
      parts_with_amazon_active: withAmazon.length,
      parts_with_ebay_active: withEbay.length,
      parts_with_any_buy_option: parts.length - without.length,
      parts_without_buy_option: without.length,
      verified_records_not_active: verifiedNotActive.length,
      coverage_of_model_parts: parts.length > 0 ? (parts.length - without.length) / parts.length : null,
      work_queue_sample: without.slice(0, 25)
    };
  }

  const batch = BATCH_ORDER.map(describeModel);
  const priority = PRIORITY_ORDER.map(describeModel);

  const gscPartNumbers = [...new Set((baseline.queries || [])
    .map((query) => query.part_number)
    .filter(Boolean)
    .map((value) => normalizeKey(value)))];

  const gscPartCoverage = gscPartNumbers.map((part) => ({
    part_number: part,
    amazon_active: activeAmazonParts.has(part),
    ebay_active: activeEbayParts.has(part),
    any_buy_option: activeAmazonParts.has(part) || activeEbayParts.has(part),
    amazon_statuses: (amazonByPart.get(part) || []).map((record) => record.status)
  }));

  const verifiedNotActiveGlobal = amazonOffers
    .filter((offer) => offer.status === 'VERIFIED')
    .map((offer) => ({
      part_number: normalizeKey(offer.part_number),
      marketplace: offer.marketplace,
      asin: offer.asin,
      note: 'Geverifieerd record dat niet als actieve aanbieding wordt getoond.'
    }));

  const report = {
    schema_version: '1.0.0',
    phase: '104b',
    generated_at: new Date().toISOString(),
    policy: {
      activation_rules: 'Two-Gate (technisch + product/compatibiliteit), marketplacevoorwaarden, verzending naar Nederland voor DE-aanbiedingen, kill-switches en bestaande activatiecaps blijven ongewijzigd.',
      changed_active_set: false
    },
    active_set: {
      amazon_records_total: amazonOffers.length,
      amazon_active: amazonActive.length,
      amazon_active_nl: amazonActive.filter((offer) => offer.marketplace === 'amazon.nl').length,
      amazon_active_de: amazonActive.filter((offer) => offer.marketplace === 'amazon.de').length,
      amazon_suspended: amazonOffers.filter((offer) => offer.status === 'SUSPENDED').length,
      amazon_research_required: amazonOffers.filter((offer) => offer.status === 'RESEARCH_REQUIRED').length,
      amazon_verified_not_active: verifiedNotActiveGlobal.length,
      ebay_offers_total: ebayOffers.length,
      ebay_active: ebayActive.length,
      unique_parts_with_any_buy_option: new Set([...activeAmazonParts, ...activeEbayParts]).size
    },
    new_activations: {
      amazon_nl: 0,
      amazon_de: 0,
      ebay_nl: 0,
      ebay_de: 0,
      unique_parts_added: 0,
      reason: 'Geen nieuwe ASIN- of aanbiedingsgegevens aangevuld: in deze omgeving is geen marketplace-API of credentialed toegang beschikbaar (eBay-antwoord 403 op directe verzoeken, Amazon-verzoeken time-out). Zonder aantoonbare ASIN-identiteit en Two-Gate-bewijs wordt niets geactiveerd.'
    },
    evidence_gaps: {
      marketplace_api_credentials: 'NOT_AVAILABLE_IN_ENVIRONMENT',
      direct_marketplace_requests: 'BLOCKED (eBay 403, Amazon geen antwoord binnen 20s)',
      verified_not_active_candidates: verifiedNotActiveGlobal,
      note: 'Deze kandidaten hebben al een VERIFIED-record maar zijn niet actief; activering vereist een expliciete operatorbeslissing en blijft buiten deze batch.'
    },
    batch,
    priority,
    gsc_part_numbers: gscPartCoverage,
    work_queue: {
      total_parts_without_buy_option_in_batch: batch.reduce((total, entry) => total + entry.parts_without_buy_option, 0),
      total_parts_without_buy_option_in_priority: priority.reduce((total, entry) => total + entry.parts_without_buy_option, 0)
    }
  };

  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  db.close();

  console.log('Phase 104B — affiliate dekking');
  console.log('==============================');
  console.log(`Amazon actief     : ${report.active_set.amazon_active} (NL ${report.active_set.amazon_active_nl}, DE ${report.active_set.amazon_active_de})`);
  console.log(`eBay actief       : ${report.active_set.ebay_active}`);
  console.log(`Unieke onderdelen : ${report.active_set.unique_parts_with_any_buy_option}`);
  console.log(`Nieuwe activaties : 0 (geen nieuw bewijs beschikbaar)`);
  for (const entry of batch) {
    console.log(`  ${entry.model.padEnd(8)} onderdelen ${String(entry.parts_total).padStart(4)} · koopbaar ${String(entry.parts_with_any_buy_option).padStart(4)} · zonder ${String(entry.parts_without_buy_option).padStart(4)}`);
  }
  console.log(`Rapport           : ${path.relative(rootDir, reportPath)}`);
}

main();
