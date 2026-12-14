/**
 * Phase 104B — Public Database Monitor (real coverage numbers only)
 *
 * Alle cijfers komen uit de bestaande databestanden en de canonieke database.
 * Ontbrekende bestanden worden als "niet gemeten" gemarkeerd, nooit als 0.
 * Er worden geen individuele serienummers, klantgegevens of vertrouwelijke
 * gegevens gepubliceerd; alleen aantallen en de datum van de laatste update.
 *
 * VERIFIED en ACTIVE zijn bewust gescheiden: een geverifieerd Amazon-record is
 * een record dat de bewijscontroles heeft doorlopen, een actieve aanbieding is
 * een aanbieding die op dit moment volgens de bestaande runtime-regels getoond
 * mag worden.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

import { DATABASE_MONITOR_PATH, PRIMARY_ORIGIN } from './config.js';
import { generateSitemapXml } from './components/SitemapGenerator.js';
import { getAllIndexablePartsList } from './seo/PartIndexationRegistry.js';
import { getPublishedCategories } from './publicationRules.js';
import { loadKeywordBaseline, normalizePartNumber, parseModelName } from './seo/KeywordIntelligence.js';
import { VerifiedOfferRegistry } from './affiliate/VerifiedOfferRegistry.js';
import { collectAmazonActiveOfferSet } from './affiliate/AmazonActiveOfferSet.js';
import { getEbayOfferStorePath } from './affiliate/AffiliateStoragePaths.js';
import { loadEbayOfferStore } from './affiliate/EbayOfferStore.js';
import { selectPublishableEbayOffer } from './affiliate/EbayAffiliateProvider.js';
import { EbayBrowseApiClient } from './affiliate/EbayBrowseApiClient.js';
import { COMMITTED_EBAY_CAMPAIGN_ID, evaluateMarketShipping, validateMarketAffiliateUrl } from './affiliate/MarketContext.js';

export { DATABASE_MONITOR_PATH };

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TRACKED_SOURCES = Object.freeze([
  {
    id: 'parts_catalog',
    label: 'Canonieke onderdelen',
    file: 'data/parts_catalog.json',
    description: 'Unieke STIHL-onderdeelnummers in de canonieke onderdelen catalogus.'
  },
  {
    id: 'model_part_fitments',
    label: 'Model-onderdeelkoppelingen',
    file: 'data/model_part_fitments.json',
    description: 'Gekoppelde combinaties van model, sectie en onderdeelnummer (gesharded opgeslagen).'
  },
  {
    id: 'verified_amazon_registry',
    label: 'Geverifieerde Amazon-records',
    file: 'data/affiliate/verified_amazon_registry.json',
    description: 'ASIN-records die de bestaande Two-Gate- en bewijscontroles hebben doorlopen.'
  },
  {
    id: 'ebay_offers',
    label: 'eBay-aanbiedingen',
    file: 'data/affiliate/ebay_offers.json',
    description: 'Aanbiedingen met een bewezen matchtype en bevestigde verzending naar Nederland.'
  }
]);

const MONITOR_CACHE_TTL_MS = 5 * 60 * 1000;
let monitorCache = null;
let databaseHandle = null;

function readMtimeMs(absPath) {
  try {
    return fs.statSync(absPath).mtimeMs;
  } catch {
    return null;
  }
}

function readJsonFile(relativePath) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8'));
  } catch {
    return null;
  }
}

function readUpdatedAt(relativePath) {
  try {
    return fs.statSync(path.join(ROOT_DIR, relativePath)).mtime;
  } catch {
    return null;
  }
}

function countSitemapUrls(database) {
  try {
    const xml = generateSitemapXml(PRIMARY_ORIGIN, database);
    const matches = xml.match(/<loc>/g);
    return matches ? matches.length : null;
  } catch {
    return null;
  }
}

function normalizePartKey(value) {
  return normalizePartNumber(value) || String(value || '').replace(/[^0-9]/g, '');
}

/**
 * Bepaalt welke Amazon-aanbiedingen de site daadwerkelijk toont. Gebruikt
 * dezelfde registry-poort als de productiepagina's (kill-switch, Two-Gate,
 * marketplacecaps, NL-verzending voor DE en een eventuele whitelist); zonder
 * die poort zou de monitor aanbiedingen meetellen die nooit worden getoond.
 */
export function resolveRuntimeActiveAmazonOffers(offers, marketCode = 'NL') {
  const market = String(marketCode || 'NL').toUpperCase();
  const registry = new VerifiedOfferRegistry({
    productionActivationAllowed: process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false'
  });
  registry.importRegistry({ offers });

  const parts = new Set();
  for (const offer of offers) {
    const key = normalizePartKey(offer.part_number);
    if (key) parts.add(key);
  }

  const active = [];
  for (const part of parts) {
    const eligible = market === 'DE'
      ? registry.getActiveOffersForMarket(part, 'DE')
      : registry.getActiveOffers(part);
    if (eligible.length > 0) active.push(...eligible);
  }
  return active;
}


export function selectPublishableMarketEbayRows(ebayActiveRows, marketCode, options = {}) {
  if (!ebayActiveRows) return null;
  const rows = [];
  const seen = new Set();
  const apiClient = options.apiClient || new EbayBrowseApiClient({
    epnCampaignId: options.campaignId || process.env.EBAY_EPN_CAMPAIGN_ID || COMMITTED_EBAY_CAMPAIGN_ID
  });
  for (const row of ebayActiveRows) {
    const part = normalizePartKey(row.part_number);
    if (!part) continue;
    const offer = selectPublishableEbayOffer(row, part, { market: marketCode, apiClient });
    if (!offer) continue;
    if (marketCode && !evaluateMarketShipping(row, marketCode).confirmed) continue;
    if (marketCode === 'DE' && !validateMarketAffiliateUrl(offer.url, 'DE').valid) continue;
    if (marketCode === 'NL' && !validateMarketAffiliateUrl(offer.url, 'NL').valid && !validateMarketAffiliateUrl(offer.url, 'DE').valid) continue;
    const key = `${part}:${offer.marketplace_id}:${offer.item_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(offer);
  }
  return rows;
}

function buildDualMarketMetrics({
  nlAmazonOffers = null,
  deAmazonOffers = null,
  ebayActiveRows = null
} = {}) {
  const nlAmzParts = nlAmazonOffers ? new Set(nlAmazonOffers.map(o => normalizePartKey(o.part_number)).filter(Boolean)) : null;
  const deAmzParts = deAmazonOffers ? new Set(deAmazonOffers.map(o => normalizePartKey(o.part_number)).filter(Boolean)) : null;

  // Uses the exact same publication gate as IntelligentPartsSearchEngine / GermanLayout / NL pages
  const nlEbayRows = selectPublishableMarketEbayRows(ebayActiveRows, 'NL');
  const deEbayRows = selectPublishableMarketEbayRows(ebayActiveRows, 'DE');

  const nlEbayParts = nlEbayRows ? new Set(nlEbayRows.map(o => normalizePartKey(o.part_number)).filter(Boolean)) : null;
  const deEbayParts = deEbayRows ? new Set(deEbayRows.map(o => normalizePartKey(o.part_number)).filter(Boolean)) : null;

  const nlBuyable = (nlAmzParts || nlEbayParts)
    ? new Set([...(nlAmzParts || []), ...(nlEbayParts || [])])
    : null;
  const deBuyable = (deAmzParts || deEbayParts)
    ? new Set([...(deAmzParts || []), ...(deEbayParts || [])])
    : null;

  const countryUnionParts = (nlBuyable && deBuyable) ? new Set([...nlBuyable, ...deBuyable]) : null;
  let bothCountriesParts = null;
  let nlOnlyParts = null;
  let deOnlyParts = null;
  if (nlBuyable && deBuyable) {
    bothCountriesParts = new Set([...nlBuyable].filter(pn => deBuyable.has(pn)));
    nlOnlyParts = new Set([...nlBuyable].filter(pn => !deBuyable.has(pn)));
    deOnlyParts = new Set([...deBuyable].filter(pn => !nlBuyable.has(pn)));
  }

  let ebayNlConfirmedToDe = null;
  let ebayDeConfirmedToNl = null;
  let ebayDualMarketOffers = null;
  let ebayCrossMarketProjected = null;
  if (ebayActiveRows) {
    ebayNlConfirmedToDe = 0;
    ebayDeConfirmedToNl = 0;
    ebayDualMarketOffers = 0;
    ebayCrossMarketProjected = 0;
    for (const row of ebayActiveRows) {
      const mkt = String(row.marketplace || row.marketplace_id || '').toUpperCase();
      const nlOk = evaluateMarketShipping(row, 'NL').confirmed;
      const deOk = evaluateMarketShipping(row, 'DE').confirmed;
      if (nlOk && deOk) ebayDualMarketOffers += 1;
      if (mkt === 'EBAY_NL' && deOk) ebayNlConfirmedToDe += 1;
      if (mkt === 'EBAY_DE' && nlOk) ebayDeConfirmedToNl += 1;
      if (row.cross_market_source_marketplace) ebayCrossMarketProjected += 1;
    }
  }

  const amazonDeConfirmedToNl = nlAmazonOffers
    ? nlAmazonOffers.filter(o => String(o.marketplace || '').toLowerCase() === 'amazon.de').length
    : null;
  let amazonDualMarketOffers = null;
  if (nlAmazonOffers && deAmazonOffers) {
    const deAsinSet = new Set(deAmazonOffers.map(o => String(o.asin || '').toUpperCase()).filter(Boolean));
    amazonDualMarketOffers = nlAmazonOffers.filter(o => deAsinSet.has(String(o.asin || '').toUpperCase())).length;
  }

  return {
    nl: {
      unique_parts: nlBuyable ? nlBuyable.size : null,
      amazon_unique_parts: nlAmzParts ? nlAmzParts.size : null,
      amazon_offers: nlAmazonOffers ? nlAmazonOffers.length : null,
      ebay_unique_parts: nlEbayParts ? nlEbayParts.size : null,
      ebay_offers: nlEbayRows ? nlEbayRows.length : null
    },
    de: {
      unique_parts: deBuyable ? deBuyable.size : null,
      amazon_unique_parts: deAmzParts ? deAmzParts.size : null,
      amazon_offers: deAmazonOffers ? deAmazonOffers.length : null,
      ebay_unique_parts: deEbayParts ? deEbayParts.size : null,
      ebay_offers: deEbayRows ? deEbayRows.length : null
    },
    overlap: {
      country_union_unique_parts: countryUnionParts ? countryUnionParts.size : null,
      both_countries_unique_parts: bothCountriesParts ? bothCountriesParts.size : null,
      nl_only_unique_parts: nlOnlyParts ? nlOnlyParts.size : null,
      de_only_unique_parts: deOnlyParts ? deOnlyParts.size : null
    },
    cross_border: {
      ebay_nl_confirmed_to_de: ebayNlConfirmedToDe,
      ebay_de_confirmed_to_nl: ebayDeConfirmedToNl,
      ebay_dual_market_offers: ebayDualMarketOffers,
      ebay_cross_market_projected_offers: ebayCrossMarketProjected,
      amazon_de_confirmed_to_nl: amazonDeConfirmedToNl,
      amazon_dual_market_offers: amazonDualMarketOffers
    }
  };
}

function countByMarketplace(offers, normalize) {
  const counts = {};
  for (const offer of offers) {
    const key = normalize(offer);
    if (!key) continue;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function getDatabaseHandle() {
  if (databaseHandle !== null) return databaseHandle;
  try {
    const Database = require('better-sqlite3');
    databaseHandle = new Database(path.join(ROOT_DIR, 'data', 'stihl_database.db'), { readonly: true });
  } catch {
    databaseHandle = false;
  }
  return databaseHandle;
}

function readFitmentEvidenceBreakdown() {
  const db = getDatabaseHandle();
  if (!db) return null;
  try {
    const rows = db.prepare('SELECT source_evidence_status, COUNT(*) AS count FROM model_part_fitments GROUP BY source_evidence_status').all();
    return rows.map((row) => ({ status: row.source_evidence_status, count: row.count }));
  } catch {
    return null;
  }
}

function readModelPartNumbers(canonicalModelIds) {
  const db = getDatabaseHandle();
  if (!db || canonicalModelIds.length === 0) return null;
  try {
    const placeholders = canonicalModelIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT DISTINCT part_number FROM model_part_fitments WHERE canonical_model_id IN (${placeholders})`).all(...canonicalModelIds);
    return new Set(rows.map((row) => normalizePartKey(row.part_number)));
  } catch {
    return null;
  }
}

function familyCanonicalIds(familyEntry) {
  const ids = new Set();
  const parsedFamily = parseModelName(familyEntry.family);
  if (parsedFamily && parsedFamily.prefix) {
    ids.add(`${parsedFamily.prefix.toLowerCase()}_${parsedFamily.number}`);
  } else if (parsedFamily) {
    ids.add(parsedFamily.number);
  }
  for (const page of familyEntry.pages || []) {
    if (page.slug) ids.add(page.slug.replace(/-/g, '_'));
  }
  return [...ids];
}

function buildGscPriorityCoverage(buyableParts) {
  let baseline = null;
  try {
    baseline = loadKeywordBaseline();
  } catch {
    baseline = null;
  }
  if (!baseline || !Array.isArray(baseline.model_families) || baseline.model_families.length === 0) {
    return null;
  }

  const families = new Map(baseline.model_families.map((family) => [family.family, family]));
  const tiers = baseline.priority_models || {};
  const models = [];

  for (const tier of ['P1', 'P2', 'P3']) {
    for (const model of tiers[tier] || []) {
      const family = families.get(model) || null;
      if (!family) {
        models.push({ model, tier, page: false, parts: null, buyable_parts: null });
        continue;
      }
      const partNumbers = readModelPartNumbers(familyCanonicalIds(family));
      let buyable = null;
      if (partNumbers && buyableParts) {
        buyable = [...partNumbers].filter((part) => buyableParts.has(part)).length;
      } else if (partNumbers) {
        buyable = null;
      }
      models.push({
        model,
        tier,
        page: true,
        parts: partNumbers ? partNumbers.size : null,
        buyable_parts: buyable
      });
    }
  }

  return {
    total: models.length,
    with_page: models.filter((entry) => entry.page).length,
    with_parts: models.filter((entry) => (entry.parts || 0) > 0).length,
    with_buy_option: models.filter((entry) => (entry.buyable_parts || 0) > 0).length,
    models
  };
}

/**
 * Verzamelt de dekking van de database. Alleen aantallen en datums.
 *
 * @param {object} database Canonieke database (`database.models`).
 * @param {object} options `cache: false` om de cache te omzeilen, `now` voor tests.
 */
export function collectDatabaseMonitorStats(database = {}, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const useCache = options.cache !== false;
  const ebayStorePath = getEbayOfferStorePath();
  const currentEbayMtimeMs = readMtimeMs(ebayStorePath);

  if (useCache
    && monitorCache
    && monitorCache.ebayStorePath === ebayStorePath
    && monitorCache.ebayStoreMtimeMs === currentEbayMtimeMs
    && now.getTime() - monitorCache.computedAt < MONITOR_CACHE_TTL_MS) {
    return monitorCache.stats;
  }

  const unavailable = [];
  const sources = [];

  const catalog = readJsonFile('data/parts_catalog.json');
  let canonicalPartCount = null;
  if (catalog && Array.isArray(catalog.parts)) {
    canonicalPartCount = Number.isFinite(catalog.parts_count)
      ? catalog.parts_count
      : catalog.parts.length;
  } else if (catalog && typeof catalog === 'object') {
    canonicalPartCount = Object.keys(catalog).length;
  }
  if (canonicalPartCount === null) unavailable.push('Canonieke onderdelen');

  const fitments = readJsonFile('data/model_part_fitments.json');
  const modelPartFitmentCount = fitments && Number.isFinite(fitments.fitments_count)
    ? fitments.fitments_count
    : null;
  if (modelPartFitmentCount === null) unavailable.push('Model-onderdeelkoppelingen');

  // Amazon: geverifieerde records en de werkelijk actieve aanbiedingen zijn
  // verschillende grootheden en worden apart geteld. "Actief" betekent hier
  // hetzelfde als op de site: status ACTIVE én de runtime-poort (kill-switch,
  // Two-Gate, marketplacecaps, NL-verzending voor DE, eventuele whitelist).
  // Een opgeslagen `pilot_active`-vlag is invoer, geen bewijs van weergave.
  // Phase 114: the ACTIVE set is the committed registry plus the persistent
  // runtime overlay, deduplicated on (part, marketplace, ASIN). Without this the
  // monitor reported fewer offers than the site really serves.
  const amazonActiveSet = collectAmazonActiveOfferSet();
  const amazonBaselineOffers = amazonActiveSet.available ? amazonActiveSet.baseline_offers : null;
  const amazonOffers = amazonActiveSet.available ? amazonActiveSet.merged_offers : null;
  const verifiedAmazonOfferCount = amazonBaselineOffers ? amazonBaselineOffers.length : null;
  if (verifiedAmazonOfferCount === null) unavailable.push('Geverifieerde Amazon-records');

  const activeAmazonOffers = amazonOffers ? resolveRuntimeActiveAmazonOffers(amazonOffers, 'NL') : null;
  const activeAmazonOffersDe = amazonOffers ? resolveRuntimeActiveAmazonOffers(amazonOffers, 'DE') : null;
  const activeAmazonOfferCount = activeAmazonOffers ? activeAmazonOffers.length : null;
  const amazonMarketplaceCounts = activeAmazonOffers
    ? countByMarketplace(activeAmazonOffers, (offer) => offer.marketplace || null)
    : null;
  const suspendedAmazonCount = amazonBaselineOffers
    ? amazonBaselineOffers.filter((offer) => offer.status === 'SUSPENDED').length
    : null;
  const researchRequiredAmazonCount = amazonBaselineOffers
    ? amazonBaselineOffers.filter((offer) => offer.status === 'RESEARCH_REQUIRED').length
    : null;
  const amazonActiveUniqueParts = activeAmazonOffers
    ? new Set(activeAmazonOffers.map((offer) => normalizePartKey(offer.part_number)))
    : null;

  // eBay: lees de persistente store (/var/data op Render, data/ lokaal);
  // alleen aanbiedingen met status ACTIVE tellen als actief.
  const ebayOffers = fs.existsSync(ebayStorePath)
    ? loadEbayOfferStore(ebayStorePath)
    : readJsonFile('data/affiliate/ebay_offers.json');
  const ebayOfferRows = ebayOffers && Array.isArray(ebayOffers.offers) ? ebayOffers.offers : null;
  const ebayTotalOffers = ebayOffers && ebayOffers.metrics && Number.isFinite(ebayOffers.metrics.total)
    ? ebayOffers.metrics.total
    : (ebayOfferRows ? ebayOfferRows.length : null);
  const ebayActiveRows = ebayOfferRows
    ? ebayOfferRows.filter((offer) => offer.status === 'ACTIVE')
    : null;
  const ebayActiveOffers = ebayActiveRows
    ? ebayActiveRows.length
    : (ebayOffers && ebayOffers.metrics && Number.isFinite(ebayOffers.metrics.active) ? ebayOffers.metrics.active : null);
  const ebayMarketplaceCounts = ebayActiveRows
    ? countByMarketplace(ebayActiveRows, (offer) => offer.marketplace || null)
    : null;
  const ebayActiveUniqueParts = ebayActiveRows
    ? new Set(ebayActiveRows.map((offer) => normalizePartKey(offer.part_number)))
    : null;
  if (ebayTotalOffers === null) unavailable.push('eBay-aanbiedingen');

  // Wave 8: an ACTIVE row in the store is not yet a link on a page. The
  // publication gate below is the exact function the eBay provider uses, so this
  // number equals what a visitor can really click.
  const ebayPublishedRows = [];
  if (ebayActiveRows) {
    const seenPublished = new Set();
    const pubApiClient = new EbayBrowseApiClient({
      epnCampaignId: process.env.EBAY_EPN_CAMPAIGN_ID || COMMITTED_EBAY_CAMPAIGN_ID
    });
    for (const row of ebayActiveRows) {
      const part = normalizePartKey(row.part_number);
      if (!part) continue;
      const offer = selectPublishableEbayOffer(row, part, { apiClient: pubApiClient });
      if (!offer) continue;
      const key = `${offer.marketplace_id}:${offer.item_id}`;
      if (seenPublished.has(key)) continue;
      seenPublished.add(key);
      ebayPublishedRows.push(offer);
    }
  }
  const ebayPublishedOffers = ebayActiveRows ? ebayPublishedRows.length : null;
  const ebayPublishedMarketplaceCounts = ebayActiveRows
    ? countByMarketplace(ebayPublishedRows, (offer) => offer.marketplace_id || null)
    : null;
  const ebayPublishedUniqueParts = ebayActiveRows
    ? new Set(ebayPublishedRows.map((offer) => normalizePartKey(offer.part_number)))
    : null;
  const publishedBuyableParts = amazonActiveUniqueParts && ebayPublishedUniqueParts
    ? new Set([...amazonActiveUniqueParts, ...ebayPublishedUniqueParts])
    : (amazonActiveUniqueParts || ebayPublishedUniqueParts || null);

  let uniquePartsWithBuyOption = null;
  if (amazonActiveUniqueParts && ebayActiveUniqueParts) {
    uniquePartsWithBuyOption = new Set([...amazonActiveUniqueParts, ...ebayActiveUniqueParts]).size;
  } else if (amazonActiveUniqueParts) {
    uniquePartsWithBuyOption = amazonActiveUniqueParts.size;
  } else if (ebayActiveUniqueParts) {
    uniquePartsWithBuyOption = ebayActiveUniqueParts.size;
  }

  const marketplaceCoverage = [];
  const addMarketplaceCoverage = (label, rows) => {
    if (!Array.isArray(rows)) return;
    const parts = new Set(rows.map((offer) => normalizePartKey(offer.part_number)));
    marketplaceCoverage.push({
      marketplace: label,
      active_offers: rows.length,
      unique_parts: parts.size,
      coverage_of_catalog: canonicalPartCount ? parts.size / canonicalPartCount : null
    });
  };
  if (activeAmazonOffers) {
    addMarketplaceCoverage('Amazon.nl', activeAmazonOffers.filter((offer) => offer.marketplace === 'amazon.nl'));
    addMarketplaceCoverage('Amazon.de', activeAmazonOffers.filter((offer) => offer.marketplace === 'amazon.de'));
  }
  if (ebayActiveRows) {
    addMarketplaceCoverage('eBay.nl', ebayActiveRows.filter((offer) => offer.marketplace === 'EBAY_NL'));
    addMarketplaceCoverage('eBay.de', ebayActiveRows.filter((offer) => offer.marketplace === 'EBAY_DE'));
  }

  const buyableParts = (amazonActiveUniqueParts && ebayActiveUniqueParts)
    ? new Set([...amazonActiveUniqueParts, ...ebayActiveUniqueParts])
    : (amazonActiveUniqueParts || ebayActiveUniqueParts || null);

  const fitmentEvidenceBreakdown = readFitmentEvidenceBreakdown();
  const officiallySourcedFitments = fitmentEvidenceBreakdown
    ? fitmentEvidenceBreakdown
      .filter((row) => ['GHS_STIHL_PRIMARY', 'OFFICIAL_STIHL', 'OFFICIAL_PRIMARY'].includes(row.status))
      .reduce((total, row) => total + row.count, 0)
    : null;

  let indexableSeoPartCount = null;
  try {
    const list = getAllIndexablePartsList();
    indexableSeoPartCount = Array.isArray(list) ? list.length : null;
  } catch {
    indexableSeoPartCount = null;
  }
  if (indexableSeoPartCount === null) unavailable.push('Geïndexeerde SEO-onderdelen');

  const sitemapUrlCount = countSitemapUrls(database);
  if (sitemapUrlCount === null) unavailable.push('Sitemap-URL\'s');

  const modelCount = Array.isArray(database?.models) ? database.models.length : null;
  if (modelCount === null) unavailable.push('Modellen');

  let categoryCount = null;
  try {
    const categories = getPublishedCategories();
    categoryCount = Array.isArray(categories) ? categories.length : null;
  } catch {
    categoryCount = null;
  }
  if (categoryCount === null) unavailable.push('Categorieën');

  const gscPriorityCoverage = buildGscPriorityCoverage(buyableParts);
  if (!gscPriorityCoverage) unavailable.push('GSC-prioriteitsdekking');

  const sourceRows = TRACKED_SOURCES.map((source) => {
    const updatedAt = source.id === 'ebay_offers' && currentEbayMtimeMs !== null
      ? new Date(currentEbayMtimeMs)
      : readUpdatedAt(source.file);
    return {
      ...source,
      updatedAt: updatedAt ? updatedAt.toISOString() : null
    };
  });

  const updateTimestamps = sourceRows
    .map((row) => (row.updatedAt ? new Date(row.updatedAt).getTime() : null))
    .filter((value) => Number.isFinite(value));
  const lastUpdateMs = updateTimestamps.length > 0 ? Math.max(...updateTimestamps) : null;
  const lastDataUpdate = lastUpdateMs ? new Date(lastUpdateMs).toISOString().slice(0, 10) : null;

  const dualMarket = buildDualMarketMetrics({
    nlAmazonOffers: activeAmazonOffers,
    deAmazonOffers: activeAmazonOffersDe,
    ebayActiveRows
  });

  const stats = {
    generatedAt: now.toISOString(),
    lastDataUpdate,
    lastDataUpdateIso: lastUpdateMs ? new Date(lastUpdateMs).toISOString() : null,
    modelCount,
    categoryCount,
    canonicalPartCount,
    modelPartFitmentCount,
    officiallySourcedFitmentCount: officiallySourcedFitments,
    fitmentEvidenceBreakdown,
    indexableSeoPartCount,
    sitemapUrlCount,
    verifiedAmazonOfferCount,
    activeAmazonOfferCount,
    amazonMarketplaceCounts,
    amazonActiveUniquePartCount: amazonActiveUniqueParts ? amazonActiveUniqueParts.size : null,
    suspendedAmazonCount,
    researchRequiredAmazonCount,
    amazonOverlayOfferCount: amazonActiveSet.available ? amazonActiveSet.overlay_accepted : null,
    amazonOverlayRecords: amazonActiveSet.available ? amazonActiveSet.overlay_records : null,
    amazonOverlayRejected: amazonActiveSet.available ? amazonActiveSet.overlay_rejected : null,
    amazonOverlayDuplicates: amazonActiveSet.available ? amazonActiveSet.duplicate_keys : null,
    ebayTotalOffers,
    ebayActiveOffers: ebayActiveOffers ?? null,
    ebayMarketplaceCounts,
    ebayActiveUniquePartCount: ebayActiveUniqueParts ? ebayActiveUniqueParts.size : null,
    ebayPublishedOffers,
    ebayPublishedMarketplaceCounts,
    ebayPublishedUniquePartCount: ebayPublishedUniqueParts ? ebayPublishedUniqueParts.size : null,
    publishedUniquePartsWithBuyOption: publishedBuyableParts ? publishedBuyableParts.size : null,
    uniquePartsWithBuyOption,
    dualMarket,
    marketplaceCoverage,
    gscPriorityCoverage,
    sources: sourceRows,
    unavailable
  };

  monitorCache = { computedAt: now.getTime(), ebayStorePath, ebayStoreMtimeMs: currentEbayMtimeMs, stats };
  return stats;
}

/**
 * Returns a zero-PII snapshot of all parts that currently have at least one
 * runtime-active offer across Amazon (verified_amazon_registry + runtime rules)
 * or eBay (persistent store on Render or local data/affiliate/ebay_offers.json).
 */
export function collectBuyablePartsSnapshot() {
  const ebayStorePath = getEbayOfferStorePath();
  const amazonActiveSet = collectAmazonActiveOfferSet();
  const amazonOffers = amazonActiveSet.available ? amazonActiveSet.merged_offers : [];
  const activeAmazonOffers = resolveRuntimeActiveAmazonOffers(amazonOffers, 'NL');
  const activeAmazonOffersDe = resolveRuntimeActiveAmazonOffers(amazonOffers, 'DE');

  const ebayOffers = fs.existsSync(ebayStorePath)
    ? loadEbayOfferStore(ebayStorePath)
    : readJsonFile('data/affiliate/ebay_offers.json');
  const ebayOfferRows = ebayOffers && Array.isArray(ebayOffers.offers) ? ebayOffers.offers : [];
  const ebayActiveRows = ebayOfferRows.filter((offer) => offer.status === 'ACTIVE');

  const marketplaceByPart = new Map();
  const addPartMarket = (rawPn, mp) => {
    const pn = normalizePartKey(rawPn);
    if (!pn) return;
    let set = marketplaceByPart.get(pn);
    if (!set) {
      set = new Set();
      marketplaceByPart.set(pn, set);
    }
    if (mp) set.add(mp);
  };

  const amazonParts = new Set();
  for (const o of activeAmazonOffers) {
    const pn = normalizePartKey(o.part_number);
    if (!pn) continue;
    amazonParts.add(pn);
    addPartMarket(pn, o.marketplace || 'amazon.nl');
  }

  const ebayParts = new Set();
  for (const o of ebayActiveRows) {
    const pn = normalizePartKey(o.part_number);
    if (!pn) continue;
    ebayParts.add(pn);
    addPartMarket(pn, o.marketplace === 'EBAY_DE' ? 'ebay.de' : 'ebay.nl');
  }

  const buyableParts = [...marketplaceByPart.keys()].sort();
  const serializedMarketplaces = {};
  for (const pn of buyableParts) {
    serializedMarketplaces[pn] = [...marketplaceByPart.get(pn)].sort();
  }

  const dualMarket = buildDualMarketMetrics({
    nlAmazonOffers: activeAmazonOffers,
    deAmazonOffers: activeAmazonOffersDe,
    ebayActiveRows
  });

  return {
    schema_version: 'wave7-buyable-parts-v1',
    generatedAt: new Date().toISOString(),
    unique_parts_count: buyableParts.length,
    nl_unique_parts_count: dualMarket.nl.unique_parts,
    de_unique_parts_count: dualMarket.de.unique_parts,
    both_markets_parts_count: dualMarket.overlap.both_countries_unique_parts,
    nl_only_parts_count: dualMarket.overlap.nl_only_unique_parts,
    de_only_parts_count: dualMarket.overlap.de_only_unique_parts,
    market_breakdown: dualMarket,
    amazon_active_parts_count: amazonParts.size,
    amazon_registry_offers_count: amazonActiveSet.available ? amazonActiveSet.baseline_offers.length : null,
    amazon_overlay_offers_count: amazonActiveSet.available ? amazonActiveSet.overlay_accepted : null,
    amazon_overlay_rejected_count: amazonActiveSet.available ? amazonActiveSet.overlay_rejected : null,
    ebay_active_parts_count: ebayParts.size,
    active_offers_total: activeAmazonOffers.length + ebayActiveRows.length,
    amazon_active_offers_count: activeAmazonOffers.length,
    ebay_active_offers_count: ebayActiveRows.length,
    ebay_store_path_type: fs.existsSync(ebayStorePath) && ebayStorePath !== path.join(ROOT_DIR, 'data', 'affiliate', 'ebay_offers.json')
      ? 'PERSISTENT_STORE'
      : 'REPO_STORE',
    buyable_part_numbers: buyableParts,
    marketplace_by_part: serializedMarketplaces
  };
}

export function resetDatabaseMonitorCache() {
  monitorCache = null;
  if (databaseHandle && databaseHandle !== false) {
    try {
      databaseHandle.close();
    } catch {
      // Sluiten is best effort.
    }
  }
  databaseHandle = null;
}
