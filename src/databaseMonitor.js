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
import { collectAmazonActiveOfferSet, resolveAmazonRegistryPath } from './affiliate/AmazonActiveOfferSet.js';
import {
  buildAmazonGlobalEarningsStatus,
  loadAmazonGlobalEarningsAudit
} from './affiliate/AmazonGlobalEarnings.js';
import {
  getAmazonActiveOverlayPath,
  getAmazonContinuousStatusPath,
  getBolOfferStorePath,
  getEbayDailyDispatcherStatePath,
  getEbayOfferStorePath
} from './affiliate/AffiliateStoragePaths.js';
import {
  loadDispatcherState,
  readPublicDispatcherStatus
} from './affiliate/EbayDailyDispatcher.js';
import { loadEbayRuntimeRows } from './affiliate/EbayOfferStore.js';
import { loadBolOfferStore } from './affiliate/BolOfferStore.js';
import { selectPublishableEbayOffer } from './affiliate/EbayAffiliateProvider.js';
import { EbayBrowseApiClient } from './affiliate/EbayBrowseApiClient.js';
import { COMMITTED_EBAY_CAMPAIGN_ID, evaluateMarketShipping, validateMarketAffiliateUrl } from './affiliate/MarketContext.js';
import {
  COMPLETED_COMMERCIAL_OUTCOMES,
  EBAY_DAILY_RUN_OUTCOMES,
  PENDING_PUBLICATION_OUTCOMES,
  findDailyRunOutcome,
  getDailyRunLedgerPath,
  loadDailyRunLedger,
  resolveQuotaWindowStart
} from './affiliate/DailyRunLedger.js';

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
  },
  {
    id: 'official_serial_anchors',
    label: 'Individueel officiële serienummers',
    file: 'data/official_serial_anchors.json',
    description: 'Aantallen individueel waargenomen officiële STIHL-productlookups (inclusief nieuwe API-ankers).'
  },
  {
    id: 'official_serial_ranges',
    label: 'Onderbouwde serienummerreeksen',
    file: 'data/official_serial_ranges.json',
    description: 'Afzonderlijke niveau-B reeksen met officiële controlepunten; geen individuele verificatie.'
  }
]);

const MONITOR_CACHE_TTL_MS = 5 * 60 * 1000;
let monitorCache = null;
let buyableSnapshotCache = null;
let runtimeAmazonCache = null;
let runtimeEbayRowsCache = null;
let databaseHandle = null;
let officialSerialCoverageCache = null;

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

function readAbsJsonSafe(absPath) {
  try {
    if (!absPath || !fs.existsSync(absPath)) return null;
    return JSON.parse(fs.readFileSync(absPath, 'utf8'));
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
 * dezelfde registry-poort én runtime-overlay (`amazon_active_overlay.json`)
 * als de productiepagina's (kill-switch, Two-Gate, marketplacecaps,
 * landspecifieke verzending en een eventuele whitelist).
 */
function resolveRuntimeActiveAmazonOfferSets(offers, options = {}) {
  const registry = new VerifiedOfferRegistry({
    productionActivationAllowed: process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false'
  });
  registry.importRegistry({ offers });
  if (options.includeOverlay !== false) {
    const overlayPath = options.overlayPath || getAmazonActiveOverlayPath();
    if (overlayPath && fs.existsSync(overlayPath)) {
      registry.importActiveOverlay(overlayPath);
    }
  }

  const parts = new Set();
  for (const offer of registry.listOffers({})) {
    const key = normalizePartKey(offer.part_number);
    if (key) parts.add(key);
  }

  // Phase 133: resolve NL and DE from one validated registry import instead
  // of importing and validating the full registry twice per cache build.
  const nl = [];
  const de = [];
  for (const part of parts) {
    const nlOffers = registry.getActiveOffers(part);
    if (nlOffers.length > 0) nl.push(...nlOffers);
    const deOffers = registry.getActiveOffersForMarket(part, 'DE');
    if (deOffers.length > 0) de.push(...deOffers);
  }
  return { NL: nl, DE: de };
}

export function resolveRuntimeActiveAmazonOffers(offers, marketCode = 'NL', options = {}) {
  const market = String(marketCode || 'NL').toUpperCase();
  const sets = resolveRuntimeActiveAmazonOfferSets(offers, options);
  return market === 'DE' ? sets.DE : sets.NL;
}

function unionMarketAmazonOffers(nlOffers = [], deOffers = []) {
  const map = new Map();
  for (const offer of [...(nlOffers || []), ...(deOffers || [])]) {
    if (!offer) continue;
    const part = normalizePartKey(offer.part_number);
    const mkt = String(offer.marketplace || 'amazon.nl').toLowerCase();
    const asin = String(offer.asin || '').toUpperCase();
    if (!part || !asin) continue;
    const key = `${part}:${mkt}:${asin}`;
    if (!map.has(key)) map.set(key, offer);
  }
  return [...map.values()];
}

/**
 * Shared, mtime-keyed runtime caches for the monitor and buyable endpoints.
 * Both endpoints validate the exact same registry/overlay/eBay files with the
 * same kill-switches; reusing the validated result avoids doing the Two-Gate
 * and store scan twice for two consecutive public monitor calls.
 */
function getRuntimeEbayRows(filePath) {
  let stat;
  try { stat = fs.statSync(filePath); } catch { return loadEbayRuntimeRows(filePath); }
  const key = `${filePath}:${stat.size}:${stat.mtimeMs}`;
  if (runtimeEbayRowsCache && runtimeEbayRowsCache.key === key) return runtimeEbayRowsCache.value;
  const value = loadEbayRuntimeRows(filePath);
  runtimeEbayRowsCache = { key, value };
  return value;
}

function getRuntimeAmazonActiveData() {
  const overlayPath = getAmazonActiveOverlayPath();
  const registryPath = resolveAmazonRegistryPath();
  const key = JSON.stringify({
    registryPath,
    registryMtimeMs: readMtimeMs(registryPath),
    overlayPath,
    overlayMtimeMs: readMtimeMs(overlayPath),
    directAsinEnabled: process.env.AMAZON_DIRECT_ASIN_ENABLED || '',
    overlayEnforcement: process.env.AMAZON_OVERLAY_EVIDENCE_ENFORCEMENT || ''
  });
  if (runtimeAmazonCache
    && runtimeAmazonCache.key === key
    && Date.now() - runtimeAmazonCache.computedAt < MONITOR_CACHE_TTL_MS) {
    return runtimeAmazonCache.value;
  }
  const amazonActiveSet = collectAmazonActiveOfferSet({ registryPath, overlayPath });
  let activeAmazonOffers = null;
  let activeAmazonOffersDe = null;
  let allActiveAmazonOffers = null;
  if (amazonActiveSet.available) {
    const keepOverlayOut = { includeOverlay: false };
    const resolved = resolveRuntimeActiveAmazonOfferSets(amazonActiveSet.merged_offers, keepOverlayOut);
    activeAmazonOffers = resolved.NL;
    activeAmazonOffersDe = resolved.DE;
    allActiveAmazonOffers = unionMarketAmazonOffers(activeAmazonOffers, activeAmazonOffersDe);
  }
  const value = { amazonActiveSet, activeAmazonOffers, activeAmazonOffersDe, allActiveAmazonOffers };
  runtimeAmazonCache = { key, computedAt: Date.now(), value };
  return value;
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
  ebayActiveRows = null,
  nlBolOffers = null
} = {}) {
  const nlAmzParts = nlAmazonOffers ? new Set(nlAmazonOffers.map(o => normalizePartKey(o.part_number)).filter(Boolean)) : null;
  const deAmzParts = deAmazonOffers ? new Set(deAmazonOffers.map(o => normalizePartKey(o.part_number)).filter(Boolean)) : null;
  const nlBolParts = nlBolOffers ? new Set(nlBolOffers.map(o => normalizePartKey(o.part_number)).filter(Boolean)) : null;

  // Uses the exact same publication gate as IntelligentPartsSearchEngine / GermanLayout / NL pages
  const nlEbayRows = selectPublishableMarketEbayRows(ebayActiveRows, 'NL');
  const deEbayRows = selectPublishableMarketEbayRows(ebayActiveRows, 'DE');

  const nlEbayParts = nlEbayRows ? new Set(nlEbayRows.map(o => normalizePartKey(o.part_number)).filter(Boolean)) : null;
  const deEbayParts = deEbayRows ? new Set(deEbayRows.map(o => normalizePartKey(o.part_number)).filter(Boolean)) : null;

  const nlBuyable = (nlAmzParts || nlEbayParts || nlBolParts)
    ? new Set([...(nlAmzParts || []), ...(nlEbayParts || []), ...(nlBolParts || [])])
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

function collectOfficialSerialCoverage(database = {}) {
  const anchorsPath = path.join(ROOT_DIR, 'data', 'official_serial_anchors.json');
  const rangesPath = path.join(ROOT_DIR, 'data', 'official_serial_ranges.json');
  const anchorsMtime = readMtimeMs(anchorsPath);
  const rangesMtime = readMtimeMs(rangesPath);
  const dbAnchorsCount = Array.isArray(database?.official_serial_anchors) ? database.official_serial_anchors.length : 0;
  const dbRangesCount = Array.isArray(database?.official_serial_ranges) ? database.official_serial_ranges.length : 0;
  const cacheKey = `${anchorsMtime}|${rangesMtime}|${dbAnchorsCount}|${dbRangesCount}`;
  if (officialSerialCoverageCache && officialSerialCoverageCache.key === cacheKey) {
    return officialSerialCoverageCache.value;
  }

  const anchorsDoc = readJsonFile('data/official_serial_anchors.json');
  const rangesDoc = readJsonFile('data/official_serial_ranges.json');
  const anchors = (Array.isArray(database?.official_serial_anchors) && database.official_serial_anchors.length > 0)
    ? database.official_serial_anchors
    : (Array.isArray(anchorsDoc?.anchors) ? anchorsDoc.anchors : []);
  const ranges = (Array.isArray(database?.official_serial_ranges) && database.official_serial_ranges.length > 0)
    ? database.official_serial_ranges
    : (Array.isArray(rangesDoc?.ranges) ? rangesDoc.ranges : []);

  if (anchors.length === 0 && ranges.length === 0) return null;

  const sortedRanges = ranges
    .filter((r) => r && /^\d{9}$/.test(String(r.serial_start || '')) && /^\d{9}$/.test(String(r.serial_end || '')))
    .map((r) => ({
      start: Number(r.serial_start_num ?? r.serial_start),
      end: Number(r.serial_end_num ?? r.serial_end),
      count: Number(r.serial_count ?? (Number(r.serial_end) - Number(r.serial_start) + 1))
    }))
    .sort((a, b) => a.start - b.start);
  const starts = sortedRanges.map((r) => r.start);
  const insideRange = (serial) => {
    const num = Number(serial);
    if (!Number.isFinite(num)) return false;
    let lo = 0;
    let hi = starts.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] <= num) { idx = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return idx >= 0 && num >= sortedRanges[idx].start && num <= sortedRanges[idx].end;
  };

  const uniqueRangeSerials = sortedRanges.reduce((sum, r) => sum + (Number.isFinite(r.count) ? r.count : 0), 0);
  let anchorsInsideRanges = 0;
  let newIndividualAnchors = 0;
  for (const anchor of anchors) {
    if (insideRange(anchor.serial_number)) anchorsInsideRanges++;
    if (anchor.source === 'STIHL_PRODUCT_API' || anchor.evidence_type === 'OFFICIAL_API_LOOKUP') newIndividualAnchors++;
  }
  const anchorsOutsideRanges = anchors.length - anchorsInsideRanges;
  const docStats = rangesDoc?.statistics || {};
  const uniqueModels = new Set(ranges.map((r) => r.official_model_name).filter(Boolean));
  const linkedModelIds = new Set(ranges.filter((r) => r.canonical_model_linked).map((r) => r.canonical_model_id).filter(Boolean));
  const variantModels = new Set(ranges.map((r) => r.official_model_name).filter((name) => {
    const raw = String(name || '').toUpperCase();
    return /\s(?:[A-Z]{1,4}(?:-[A-Z0-9]+)?|\d+\.?\d*\s?[A-Z]?)$/.test(raw) && !/^(?:HOS|USG)$/.test(raw);
  }));
  const conflicts = Array.isArray(rangesDoc?.conflicts) ? rangesDoc.conflicts : [];
  const resolvedConflicts = conflicts.filter((c) => c.status === 'RESOLVED').length;

  let sqliteCounts = null;
  let jsonSqliteParity = null;
  const db = getDatabaseHandle();
  if (db) {
    try {
      const sqliteAnchors = db.prepare('SELECT COUNT(*) AS c FROM official_serial_anchors').get()?.c ?? null;
      const sqliteRanges = db.prepare('SELECT COUNT(*) AS c FROM official_serial_ranges').get()?.c ?? null;
      const sqliteRangeSerials = db.prepare('SELECT COALESCE(SUM(serial_count), 0) AS c FROM official_serial_ranges').get()?.c ?? null;
      sqliteCounts = {
        anchors: sqliteAnchors,
        ranges: sqliteRanges,
        range_serials: sqliteRangeSerials
      };
      jsonSqliteParity = {
        json_anchors: anchors.length,
        sqlite_anchors: sqliteAnchors,
        json_ranges: ranges.length,
        sqlite_ranges: sqliteRanges,
        json_range_serials: uniqueRangeSerials,
        sqlite_range_serials: sqliteRangeSerials,
        anchors_match: Number(sqliteAnchors) === anchors.length,
        ranges_match: Number(sqliteRanges) === ranges.length,
        range_serials_match: Number(sqliteRangeSerials) === uniqueRangeSerials,
        parity: Number(sqliteAnchors) === anchors.length && Number(sqliteRanges) === ranges.length && Number(sqliteRangeSerials) === uniqueRangeSerials
      };
    } catch {
      sqliteCounts = null;
      jsonSqliteParity = null;
    }
  }

  const value = {
    individually_verified_serials: anchors.length,
    existing_individual_official_anchors: anchors.length - newIndividualAnchors,
    new_individual_official_anchors: newIndividualAnchors,
    supported_serial_ranges: ranges.length,
    unique_serials_in_supported_ranges: uniqueRangeSerials,
    covered_models: uniqueModels.size || Number(docStats.source_model_count || 0),
    covered_source_models: uniqueModels.size || Number(docStats.source_model_count || 0),
    covered_canonical_models: linkedModelIds.size || Number(docStats.linked_canonical_model_count || 0),
    covered_variants: Number.isFinite(Number(docStats.source_variant_count)) ? Number(docStats.source_variant_count) : variantModels.size,
    range_only_models: Number(docStats.range_only_model_count ?? Math.max(0, uniqueModels.size - linkedModelIds.size)),
    conflicts_total: conflicts.length || Number(docStats.conflicts_total || 0),
    resolved_conflicts: resolvedConflicts || Number(docStats.conflicts_resolved || 0),
    remaining_conflicts: conflicts.length
      ? conflicts.filter((c) => c.status !== 'RESOLVED').length
      : Number(docStats.conflicts_remaining || 0),
    conflicts: conflicts.map((c) => ({
      conflict_id: c.conflict_id || null,
      conflict_type: c.conflict_type || null,
      request_label: c.request_label || null,
      models: Array.isArray(c.models) ? c.models : [],
      conflicting_serials_count: Number(c.conflicting_serials_count || 0),
      retained_model: c.retained_model || null,
      resolution: c.resolution || null,
      status: c.status || null,
      residual_conflicts: Number(c.residual_conflicts || 0)
    })),
    new_recognition_capability_vs_production_baseline: Number(docStats.net_new_model_specific_serials_vs_production_baseline || 0),
    new_serials_beyond_production_baseline_anchors: Number(docStats.supported_range_serials_new_beyond_baseline_anchors || 0),
    anchors_inside_supported_ranges: anchorsInsideRanges,
    anchors_outside_supported_ranges: anchorsOutsideRanges,
    anchors_and_ranges_overlap_not_double_counted: anchorsInsideRanges,
    unique_serials_identifiable_via_anchors_or_ranges: uniqueRangeSerials + anchorsOutsideRanges,
    individual_official_verification_is_separate_from_ranges: true,
    evidence_date: rangesDoc?.evidence_date || null,
    batch_id: rangesDoc?.batch_id || null,
    sqlite_counts: sqliteCounts,
    json_sqlite_parity: jsonSqliteParity
  };
  officialSerialCoverageCache = { key: cacheKey, value };
  return value;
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
  const overlayPath = getAmazonActiveOverlayPath();
  const amazonStatusPath = getAmazonContinuousStatusPath();
  const dispatcherStatePath = getEbayDailyDispatcherStatePath();
  const currentEbayMtimeMs = readMtimeMs(ebayStorePath);
  const currentOverlayMtimeMs = readMtimeMs(overlayPath);
  const currentAmazonStatusMtimeMs = readMtimeMs(amazonStatusPath);
  const currentDispatcherStateMtimeMs = readMtimeMs(dispatcherStatePath);

  if (useCache
    && monitorCache
    && monitorCache.ebayStorePath === ebayStorePath
    && monitorCache.ebayStoreMtimeMs === currentEbayMtimeMs
    && monitorCache.overlayPath === overlayPath
    && monitorCache.overlayMtimeMs === currentOverlayMtimeMs
    && monitorCache.amazonStatusMtimeMs === currentAmazonStatusMtimeMs
    && monitorCache.dispatcherStatePath === dispatcherStatePath
    && monitorCache.dispatcherStateMtimeMs === currentDispatcherStateMtimeMs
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
  // Two-Gate, marketplacecaps, NL/DE-verzending, eventuele whitelist).
  // Een opgeslagen `pilot_active`-vlag is invoer, geen bewijs van weergave.
  // Phase 114: the ACTIVE set is the committed registry plus the persistent
  // runtime overlay, deduplicated on (part, marketplace, ASIN) and re-checked by
  // Two-Gate. Without this the monitor reported fewer offers than the site serves.
  const amazonRuntime = getRuntimeAmazonActiveData();
  const amazonActiveSet = amazonRuntime.amazonActiveSet;
  const amazonBaselineOffers = amazonActiveSet.available ? amazonActiveSet.baseline_offers : null;
  const verifiedAmazonOfferCount = amazonBaselineOffers ? amazonBaselineOffers.length : null;
  if (verifiedAmazonOfferCount === null) unavailable.push('Geverifieerde Amazon-records');

  // The overlay is already merged and validated in getRuntimeAmazonActiveData,
  // so the runtime gate must not import it a second time.
  const activeAmazonOffers = amazonRuntime.activeAmazonOffers;
  const activeAmazonOffersDe = amazonRuntime.activeAmazonOffersDe;
  const allActiveAmazonOffers = amazonRuntime.allActiveAmazonOffers;
  const activeAmazonOfferCount = allActiveAmazonOffers ? allActiveAmazonOffers.length : null;
  const amazonMarketplaceCounts = allActiveAmazonOffers
    ? countByMarketplace(allActiveAmazonOffers, (offer) => offer.marketplace || null)
    : null;
  const suspendedAmazonCount = amazonBaselineOffers
    ? amazonBaselineOffers.filter((offer) => offer.status === 'SUSPENDED').length
    : null;
  const researchRequiredAmazonCount = amazonBaselineOffers
    ? amazonBaselineOffers.filter((offer) => offer.status === 'RESEARCH_REQUIRED').length
    : null;
  const amazonActiveUniqueParts = allActiveAmazonOffers
    ? new Set(allActiveAmazonOffers.map((offer) => normalizePartKey(offer.part_number)))
    : null;

  // Wave 10T — measure the delivery basis per market. An offer on the local
  // marketplace (amazon.nl in NL, amazon.de in DE) is deliverable by
  // LOCAL_MARKETPLACE_DEFAULT unless recorded proof exists; cross-border
  // offers need separate recorded proof.
  const emptyBasisBucket = () => ({ total: 0, local_marketplace_default: 0, actual_delivery_evidence: 0, explicit_delivery_refusal: 0, cross_border_unproven: 0 });
  const amazonDeliveryBasis = { nl: emptyBasisBucket(), de: emptyBasisBucket() };
  const addBasis = (bucket, evaluation) => {
    if (!bucket || !evaluation) return;
    bucket.total += 1;
    if (evaluation.basis === 'LOCAL_MARKETPLACE_DEFAULT') bucket.local_marketplace_default += 1;
    else if (evaluation.basis === 'ACTUAL_DELIVERY_EVIDENCE') bucket.actual_delivery_evidence += 1;
    else if (evaluation.basis === 'EXPLICIT_DELIVERY_REFUSAL') bucket.explicit_delivery_refusal += 1;
    else if (evaluation.basis === 'CROSS_BORDER_UNPROVEN') bucket.cross_border_unproven += 1;
  };
  for (const offer of (activeAmazonOffers || [])) addBasis(amazonDeliveryBasis.nl, evaluateMarketShipping(offer, 'NL'));
  for (const offer of (activeAmazonOffersDe || [])) addBasis(amazonDeliveryBasis.de, evaluateMarketShipping(offer, 'DE'));
  const amazonLocalMarketplaceDefaultOfferCount = amazonDeliveryBasis.nl.local_marketplace_default + amazonDeliveryBasis.de.local_marketplace_default;

  // eBay: lees de persistente store (/var/data op Render, data/ lokaal);
  // alleen aanbiedingen met status ACTIVE tellen als actief. Phase 131A leest
  // de store streamend en projecteert alleen de velden die de publicatie- en
  // verzendpoorten nodig hebben.
  const ebaySourcePath = fs.existsSync(ebayStorePath)
    ? ebayStorePath
    : path.join(ROOT_DIR, 'data', 'affiliate', 'ebay_offers.json');
  const ebayRuntime = getRuntimeEbayRows(ebaySourcePath);
  const ebayTotalOffers = ebayRuntime.available ? ebayRuntime.total : null;
  const ebayActiveRows = ebayRuntime.available ? ebayRuntime.rows : null;
  const ebayActiveOffers = ebayRuntime.available ? ebayRuntime.active : null;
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
  let ebayPublishedCountryUnionParts = null;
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
    // Wave 10L: publication is market-specific. An offer that is only proven
    // and published for Germany (DE) is a real direct buy link, not a
    // discrepancy against the dual-market union. Count the union of the NL and
    // DE publication gates here so the published count is measured on the same
    // country basis as country_union_unique_parts.
    ebayPublishedCountryUnionParts = new Set();
    for (const marketCode of ['NL', 'DE']) {
      for (const offer of selectPublishableMarketEbayRows(ebayActiveRows, marketCode, { apiClient: pubApiClient })) {
        const pn = normalizePartKey(offer.part_number);
        if (pn) ebayPublishedCountryUnionParts.add(pn);
      }
    }
  }
  const ebayPublishedOffers = ebayActiveRows ? ebayPublishedRows.length : null;
  const ebayPublishedMarketplaceCounts = ebayActiveRows
    ? countByMarketplace(ebayPublishedRows, (offer) => offer.marketplace_id || null)
    : null;
  const ebayPublishedUniqueParts = ebayActiveRows
    ? new Set(ebayPublishedRows.map((offer) => normalizePartKey(offer.part_number)))
    : null;
  const publishedBuyableParts = amazonActiveUniqueParts && ebayPublishedCountryUnionParts
    ? new Set([...amazonActiveUniqueParts, ...ebayPublishedCountryUnionParts])
    : (amazonActiveUniqueParts || ebayPublishedCountryUnionParts || null);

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
  if (allActiveAmazonOffers) {
    addMarketplaceCoverage('Amazon.nl', allActiveAmazonOffers.filter((offer) => offer.marketplace === 'amazon.nl'));
    addMarketplaceCoverage('Amazon.de', allActiveAmazonOffers.filter((offer) => offer.marketplace === 'amazon.de'));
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

  const officialSerialCoverage = collectOfficialSerialCoverage(database);
  if (officialSerialCoverage === null) unavailable.push('Officiële serienummerdekking');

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

  const bolStore = loadBolOfferStore(getBolOfferStorePath());
  const bolActiveRows = (bolStore.offers || []).filter(
    o => o && o.status === 'ACTIVE' && o.ships_to_nl === true && String(o.market || 'NL').toUpperCase() === 'NL'
  );
  const dualMarket = buildDualMarketMetrics({
    nlAmazonOffers: activeAmazonOffers,
    deAmazonOffers: activeAmazonOffersDe,
    ebayActiveRows,
    nlBolOffers: bolActiveRows
  });

  const commercialEngines = collectCommercialHealthSnapshot({
    now,
    overlayPath,
    amazonStatusPath,
    dispatcherStatePath,
    ebayStoreMtimeMs: currentEbayMtimeMs,
    ebayActiveRows,
    allActiveAmazonOffers,
    overlayOffers: amazonActiveSet.available ? amazonActiveSet.overlay_offers : null,
    dualMarket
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
    officialSerialCoverage,
    fitmentEvidenceBreakdown,
    indexableSeoPartCount,
    sitemapUrlCount,
    verifiedAmazonOfferCount,
    activeAmazonOfferCount,
    amazonMarketplaceCounts,
    amazonDeliveryBasis,
    amazonLocalMarketplaceDefaultOfferCount,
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
    commercialEngines,
    amazonGlobalEarnings: buildAmazonGlobalEarningsStatus({ audit: loadAmazonGlobalEarningsAudit(), now }),
    sources: sourceRows,
    unavailable
  };

  monitorCache = {
    computedAt: now.getTime(),
    ebayStorePath,
    ebayStoreMtimeMs: currentEbayMtimeMs,
    overlayPath,
    overlayMtimeMs: currentOverlayMtimeMs,
    amazonStatusMtimeMs: currentAmazonStatusMtimeMs,
    dispatcherStatePath,
    dispatcherStateMtimeMs: currentDispatcherStateMtimeMs,
    stats
  };
  return stats;
}

function countTimestampsInWindows(rows, getTimestamp, nowMs) {
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const weekAgoMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  let todayCount = 0;
  let weekCount = 0;
  let measured = false;
  for (const row of (Array.isArray(rows) ? rows : [])) {
    const raw = getTimestamp(row);
    if (!raw) continue;
    const ms = Date.parse(String(raw));
    if (!Number.isFinite(ms)) continue;
    measured = true;
    if (String(raw).slice(0, 10) === todayStr) todayCount += 1;
    if (ms >= weekAgoMs && ms <= nowMs + 60000) weekCount += 1;
  }
  return measured ? { today: todayCount, last_7d: weekCount } : { today: null, last_7d: null };
}

export function collectCommercialHealthSnapshot({
  now = new Date(),
  overlayPath = getAmazonActiveOverlayPath(),
  amazonStatusPath = getAmazonContinuousStatusPath(),
  dispatcherStatePath = getEbayDailyDispatcherStatePath(),
  ledgerPath = getDailyRunLedgerPath(),
  ebayStoreMtimeMs = null,
  ebayActiveRows = null,
  repoActiveCount = null,
  allActiveAmazonOffers = null,
  overlayOffers = null,
  dualMarket = null
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  const dailyRunLedger = loadDailyRunLedger(ledgerPath);
  const dispatcher = readPublicDispatcherStatus({
    env: process.env,
    state: loadDispatcherState(dispatcherStatePath),
    ledger: dailyRunLedger,
    now: new Date(nowMs)
  });
  const quotaWindowStartUtc = resolveQuotaWindowStart(new Date(nowMs)).toISOString();
  const windowRecord = findDailyRunOutcome(dailyRunLedger, quotaWindowStartUtc);
  // The ledger counts come from the repository offer file of the workflow run,
  // not from the persistent production store. Compare against the same source.
  let committedActiveCount = Number.isFinite(Number(repoActiveCount)) ? Number(repoActiveCount) : null;
  if (committedActiveCount === null) {
    try {
      const committed = readJsonFile('data/affiliate/ebay_offers.json');
      const rows = Array.isArray(committed?.offers) ? committed.offers : [];
      committedActiveCount = rows.filter(offer => offer && offer.status === 'ACTIVE').length;
    } catch {
      committedActiveCount = null;
    }
  }
  const activeEbayCount = committedActiveCount;
  const publicationLanded = Boolean(
    windowRecord
    && PENDING_PUBLICATION_OUTCOMES.includes(windowRecord.outcome)
    && Number.isFinite(Number(windowRecord.active_offers_after))
    && Number.isFinite(Number(activeEbayCount))
    && Number(activeEbayCount) >= Number(windowRecord.active_offers_after)
  );
  const windowOutcome = publicationLanded
    ? EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED
    : (windowRecord?.outcome || null);
  const windowRecords = dailyRunLedger.records.filter(record => record && record.window_start_utc === quotaWindowStartUtc);
  const countOutcome = outcome => windowRecords.filter(record => record.outcome === outcome).length;
  // Wave 10J: failed daily runs must stay visible in the Database Monitor even
  // when their outcome was imported later from a recovery artifact.
  const failedRunRecords = dailyRunLedger.records
    .filter(record => record && record.outcome === EBAY_DAILY_RUN_OUTCOMES.FAILED)
    .sort((a, b) => Date.parse(b.recorded_at || '') - Date.parse(a.recorded_at || ''));
  const recentFailedRuns = failedRunRecords.slice(0, 12).map(record => ({
    run_id: record.run_id ?? null,
    window_start_utc: record.window_start_utc || null,
    recorded_at: record.recorded_at || null,
    reason: record.reason || null,
    live_api_calls: record.live_api_calls ?? null,
    discovery_status: record.discovery_status || null,
    publication_status: record.publication_status || null,
    event_name: record.event_name || null
  }));
  const dualReport = readJsonFile('output/dual-market/DUAL_MARKET_REPORT.json');
  const amazonStatus = readAbsJsonSafe(amazonStatusPath);
  const resolvedOverlayOffers = Array.isArray(overlayOffers)
    ? overlayOffers
    : (readAbsJsonSafe(overlayPath)?.offers || []);

  const ebayTimestampStats = countTimestampsInWindows(
    ebayActiveRows,
    row => row?.activated_at || row?.last_shipping_verified_de || row?.last_shipping_verified_nl || row?.verified_at || row?.created_at || null,
    nowMs
  );
  const amazonOverlayStats = countTimestampsInWindows(
    resolvedOverlayOffers,
    row => row?.updated_at || row?.verification_date || row?.shipping_checked_at || null,
    nowMs
  );

  const ebayReportAt = dualReport?.generated_at || (ebayStoreMtimeMs ? new Date(ebayStoreMtimeMs).toISOString() : null);
  const ebayAgeHours = ebayReportAt && Number.isFinite(Date.parse(ebayReportAt))
    ? Number(((nowMs - Date.parse(ebayReportAt)) / 3600000).toFixed(1))
    : null;

  const amazonLastCycleAt = amazonStatus?.last_cycle_at || null;
  const amazonAgeMinutes = amazonLastCycleAt && Number.isFinite(Date.parse(amazonLastCycleAt))
    ? Number(((nowMs - Date.parse(amazonLastCycleAt)) / 60000).toFixed(1))
    : null;
  const schedulerEnabled = process.env.AMAZON_CONTINUOUS_ENABLED === 'true';
  const activationEnabled = process.env.AMAZON_CONTINUOUS_ACTIVATION_ENABLED === 'true' && process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false';

  const alerts = [];
  if (ebayAgeHours !== null && ebayAgeHours > 28) {
    alerts.push({
      engine: 'ebay_daily',
      severity: 'warning',
      code: 'EBAY_DAILY_RUN_OVERDUE',
      message: `Laatste gemeten eBay-uitvoeringsrapport is ${ebayAgeHours} uur oud (>28u).`
    });
  } else if (ebayReportAt === null) {
    alerts.push({
      engine: 'ebay_daily',
      severity: 'info',
      code: 'EBAY_REPORT_NOT_MEASURED',
      message: 'Geen lokaal eBay dual-market rapportbestand aanwezig in runtime-omgeving.'
    });
  }
  if (!schedulerEnabled) {
    alerts.push({
      engine: 'amazon_continuous',
      severity: 'info',
      code: 'AMAZON_SCHEDULER_DISABLED',
      message: 'AMAZON_CONTINUOUS_ENABLED is niet true in deze omgeving.'
    });
  } else if (amazonAgeMinutes !== null && amazonAgeMinutes > 60) {
    alerts.push({
      engine: 'amazon_continuous',
      severity: 'warning',
      code: 'AMAZON_WORKER_STALLED',
      message: `Amazon Continuous Worker heeft al ${amazonAgeMinutes} minuten geen cyclus gerapporteerd.`
    });
  }
  if (windowRecord && !publicationLanded && PENDING_PUBLICATION_OUTCOMES.includes(windowRecord.outcome)) {
    alerts.push({
      engine: 'ebay_daily',
      severity: 'warning',
      code: 'EBAY_PUBLICATION_PENDING',
      message: `De commerciële eBay-batch van ${windowRecord.recorded_at || quotaWindowStartUtc} wacht nog op publicatie; de volgende run herstelt dit zonder nieuwe API-calls.`
    });
  }
  if (windowRecord && windowRecord.outcome === EBAY_DAILY_RUN_OUTCOMES.FAILED) {
    alerts.push({
      engine: 'ebay_daily',
      severity: 'warning',
      code: 'EBAY_DAILY_RUN_FAILED',
      message: `De commerciële eBay-dagrun van ${String(windowRecord.window_start_utc || quotaWindowStartUtc).slice(0, 10)} is mislukt (${windowRecord.reason || 'onbekende reden'}); API-verbruik: ${windowRecord.live_api_calls == null ? 'onbekend (null)' : windowRecord.live_api_calls}.`
    });
  } else if (failedRunRecords.length > 0) {
    alerts.push({
      engine: 'ebay_daily',
      severity: 'info',
      code: 'EBAY_DAILY_FAILED_RUNS_IN_LEDGER',
      message: `${failedRunRecords.length} mislukte dagrun(s) in het ledger; laatste: ${String(failedRunRecords[0].window_start_utc || '').slice(0, 10)} (run ${failedRunRecords[0].run_id || 'onbekend'}).`
    });
  }
  if (!dispatcher.enabled) {
    alerts.push({
      engine: 'ebay_dispatcher',
      severity: 'info',
      code: 'EBAY_DISPATCHER_DISABLED',
      message: `Render-dispatcher voor de eBay-dagrun staat uit (${dispatcher.disabled_reason || 'onbekende reden'}).`
    });
  } else if (dispatcher.last_check_status === 'ERROR') {
    alerts.push({
      engine: 'ebay_dispatcher',
      severity: 'warning',
      code: 'EBAY_DISPATCHER_CHECK_FAILED',
      message: `Laatste dispatchcontrole mislukt (${dispatcher.last_error_category || 'onbekende fout'}); er is niets gedispatcht.`
    });
  }
  if (dispatcher.enabled && ['RECOVERY_LIMIT_REACHED', 'PUBLICATION_RECOVERY_BLOCKED_NO_RUN_ID'].includes(dispatcher.recovery_status)) {
    alerts.push({
      engine: 'ebay_dispatcher',
      severity: 'warning',
      code: 'EBAY_PUBLICATION_RECOVERY_BLOCKED',
      message: `Automatisch herstel van de publicatie staat stil (${dispatcher.recovery_status}); nieuwe API-calls zijn niet toegestaan.`
    });
  }
  if (schedulerEnabled && !activationEnabled && (amazonStatus?.ready_for_activation || 0) > 0) {
    alerts.push({
      engine: 'amazon_continuous',
      severity: 'warning',
      code: 'AMAZON_ACTIVATION_DISABLED_WITH_READY_STOCK',
      message: `${amazonStatus.ready_for_activation} READY_FOR_ACTIVATION kandidaten wachten op AMAZON_CONTINUOUS_ACTIVATION_ENABLED=true.`
    });
  }

  const overlayRows = Array.isArray(resolvedOverlayOffers) ? resolvedOverlayOffers : [];
  const overlayWithoutNlDestination = overlayRows.filter(offer => {
    if (!offer || offer.marketplace !== 'amazon.nl') return false;
    const context = offer?.evidence_provenance?.delivery_destination_context || offer.delivery_destination_context || null;
    return context !== 'NL_CONFIRMED';
  }).length;
  const overlayWithoutObservedMpn = overlayRows.filter(offer => {
    const provenance = offer?.evidence_provenance || {};
    const mpn = provenance.observed_manufacturer_part_number ?? offer.manufacturer_part_number;
    return !mpn;
  }).length;

  return {
    generated_at: new Date(nowMs).toISOString(),
    dispatcher,
    ebay: {
      last_run_at: ebayReportAt,
      age_hours: ebayAgeHours,
      quota_window_start_utc: quotaWindowStartUtc,
      window_outcome: windowOutcome,
      window_recorded_at: windowRecord?.recorded_at || null,
      commercial_run_completed: COMPLETED_COMMERCIAL_OUTCOMES.includes(windowOutcome),
      publication_pending: Boolean(windowRecord) && !publicationLanded && PENDING_PUBLICATION_OUTCOMES.includes(windowRecord.outcome),
      publication_landed: publicationLanded,
      window_outcomes: {
        commercial_completed: countOutcome(EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED),
        commercial_completed_no_new_offers: countOutcome(EBAY_DAILY_RUN_OUTCOMES.COMMERCIAL_RUN_COMPLETED_NO_NEW_OFFERS),
        audit_only: countOutcome(EBAY_DAILY_RUN_OUTCOMES.AUDIT_ONLY),
        recovery_only: countOutcome(EBAY_DAILY_RUN_OUTCOMES.RECOVERY_ONLY),
        skipped: countOutcome(EBAY_DAILY_RUN_OUTCOMES.SKIPPED),
        failed: countOutcome(EBAY_DAILY_RUN_OUTCOMES.FAILED),
        release_pending: countOutcome(EBAY_DAILY_RUN_OUTCOMES.RELEASE_PENDING),
        publication_failed: countOutcome(EBAY_DAILY_RUN_OUTCOMES.PUBLICATION_FAILED)
      },
      failed_runs_total: failedRunRecords.length,
      last_failed_run: recentFailedRuns[0] || null,
      recent_failed_runs: recentFailedRuns,
      new_active_offers_last_run: windowRecord?.new_active_offers ?? null,
      budget_status: dualReport?.execution?.budget_plan?.status || null,
      quota_remaining: dualReport?.execution?.quota_after?.remaining ?? null,
      quota_limit: dualReport?.execution?.quota_after?.limit ?? null,
      first_de_buyable_parts_added_last_run: dualReport?.execution?.first_de_buyable_parts_added ?? null,
      first_nl_buyable_parts_added_last_run: dualReport?.execution?.first_nl_buyable_parts_added ?? null,
      active_offers_total: Array.isArray(ebayActiveRows) ? ebayActiveRows.length : null,
      new_active_today: ebayTimestampStats.today,
      new_active_7d: ebayTimestampStats.last_7d
    },
    amazon: {
      scheduler_enabled: schedulerEnabled,
      activation_enabled: activationEnabled,
      last_cycle_at: amazonLastCycleAt,
      age_minutes: amazonAgeMinutes,
      last_successful_cycle: amazonStatus?.last_successful_cycle || null,
      cycles_total: amazonStatus?.totals?.cycles ?? null,
      processed_today: amazonStatus?.processed_today ?? null,
      daily_limit: amazonStatus?.daily_limit ?? null,
      last_batch_size: amazonStatus?.last_batch_size ?? null,
      queue_total: amazonStatus?.queue_total ?? null,
      ready_for_activation: amazonStatus?.ready_for_activation ?? null,
      needs_additional_evidence: amazonStatus?.needs_additional_evidence ?? null,
      awaiting_new_evidence: amazonStatus?.awaiting_new_evidence ?? null,
      top_blocked_reasons: Array.isArray(amazonStatus?.top_blocked_reasons) ? amazonStatus.top_blocked_reasons : [],
      runtime_overlay_offers: resolvedOverlayOffers.length,
      new_active_today: amazonStatus?.new_active_today ?? amazonOverlayStats.today,
      new_active_today_nl: amazonStatus?.new_active_today_nl ?? null,
      new_active_today_de: amazonStatus?.new_active_today_de ?? null,
      new_active_7d: amazonStatus?.new_active_7d ?? amazonOverlayStats.last_7d,
      statuses: amazonStatus?.statuses || null,
      rejected: amazonStatus?.statuses?.REJECTED ?? null,
      source_unavailable_candidates: amazonStatus?.statuses?.SOURCE_UNAVAILABLE ?? null,
      active_sources: Array.isArray(amazonStatus?.active_sources) ? amazonStatus.active_sources : [],
      source_errors: Array.isArray(amazonStatus?.source_errors) ? amazonStatus.source_errors : [],
      overlay_offers_without_nl_destination_evidence: overlayWithoutNlDestination,
      overlay_offers_without_observed_mpn: overlayWithoutObservedMpn
    },
    commercial_outcomes: {
      new_active_offers_today: amazonStatus?.new_active_today ?? amazonOverlayStats.today,
      new_unique_buyable_parts_today: amazonStatus?.new_unique_parts_with_buy_link ?? null,
      activated_candidates_today: amazonStatus?.new_active_today ?? null,
      processed_candidates_today: amazonStatus?.processed_today ?? null,
      ready_for_activation: amazonStatus?.ready_for_activation ?? null,
      needs_evidence: amazonStatus?.needs_additional_evidence ?? null,
      rejected: amazonStatus?.statuses?.REJECTED ?? null,
      source_unavailable: amazonStatus?.statuses?.SOURCE_UNAVAILABLE ?? null,
      monitor_corrections: 0,
      attribution_note: 'Only offers that were newly activated count as commercial growth. A corrected monitor total is not a new activation.'
    },
    targets: {
      nl_buyable_parts: { current: dualMarket?.nl?.unique_parts ?? null, target_1: 8000, target_2: 10000 },
      de_buyable_parts: { current: dualMarket?.de?.unique_parts ?? null, target_1: 4000, target_2: 5000 },
      ebay_active_offers: { current: Array.isArray(ebayActiveRows) ? ebayActiveRows.length : null, target_1: 15000 },
      amazon_active_offers: { current: Array.isArray(allActiveAmazonOffers) ? allActiveAmazonOffers.length : null, target_1: 3500, target_2: 4000 }
    },
    alerts
  };
}

/**
 * Returns a zero-PII snapshot of all parts that currently have at least one
 * runtime-active offer across Amazon (verified_amazon_registry + runtime overlay)
 * or eBay (persistent store on Render or local data/affiliate/ebay_offers.json).
 */
export function collectBuyablePartsSnapshot(options = {}) {
  const useCache = options.cache !== false;
  const ebayStorePath = getEbayOfferStorePath();
  const overlayPath = getAmazonActiveOverlayPath();
  const registryPath = resolveAmazonRegistryPath();
  const ebaySourcePath = fs.existsSync(ebayStorePath)
    ? ebayStorePath
    : path.join(ROOT_DIR, 'data', 'affiliate', 'ebay_offers.json');
  const cacheKey = {
    ebaySourcePath,
    ebayMtimeMs: readMtimeMs(ebaySourcePath),
    overlayPath,
    overlayMtimeMs: readMtimeMs(overlayPath),
    registryPath,
    registryMtimeMs: readMtimeMs(registryPath),
    campaignId: process.env.EBAY_EPN_CAMPAIGN_ID || '',
    amazonEnabled: process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false'
  };
  if (useCache
    && buyableSnapshotCache
    && buyableSnapshotCache.ebaySourcePath === cacheKey.ebaySourcePath
    && buyableSnapshotCache.ebayMtimeMs === cacheKey.ebayMtimeMs
    && buyableSnapshotCache.overlayPath === cacheKey.overlayPath
    && buyableSnapshotCache.overlayMtimeMs === cacheKey.overlayMtimeMs
    && buyableSnapshotCache.registryPath === cacheKey.registryPath
    && buyableSnapshotCache.registryMtimeMs === cacheKey.registryMtimeMs
    && buyableSnapshotCache.campaignId === cacheKey.campaignId
    && buyableSnapshotCache.amazonEnabled === cacheKey.amazonEnabled
    && Date.now() - buyableSnapshotCache.computedAt < MONITOR_CACHE_TTL_MS) {
    return { ...buyableSnapshotCache.snapshot, generatedAt: new Date().toISOString() };
  }

  const amazonRuntime = getRuntimeAmazonActiveData();
  const amazonActiveSet = amazonRuntime.amazonActiveSet;
  const activeAmazonOffers = amazonRuntime.activeAmazonOffers || [];
  const activeAmazonOffersDe = amazonRuntime.activeAmazonOffersDe || [];
  const allActiveAmazonOffers = amazonRuntime.allActiveAmazonOffers || [];

  const ebayRuntime = getRuntimeEbayRows(ebaySourcePath);
  const ebayActiveRows = ebayRuntime.available ? ebayRuntime.rows : [];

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
  for (const o of allActiveAmazonOffers) {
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

  const bolStorePath = getBolOfferStorePath();
  const bolStore = loadBolOfferStore(bolStorePath);
  const bolActiveRows = (bolStore.offers || []).filter(
    o => o && o.status === 'ACTIVE' && o.ships_to_nl === true && String(o.market || 'NL').toUpperCase() === 'NL'
  );
  const bolParts = new Set();
  for (const o of bolActiveRows) {
    const pn = normalizePartKey(o.part_number);
    if (!pn) continue;
    bolParts.add(pn);
    addPartMarket(pn, 'bol.com');
  }

  const buyableParts = [...marketplaceByPart.keys()].sort();
  const serializedMarketplaces = {};
  for (const pn of buyableParts) {
    serializedMarketplaces[pn] = [...marketplaceByPart.get(pn)].sort();
  }

  // Wave 10H: actual delivery-market coverage per part (NL/DE separately),
  // including cross-border eBay shipping proof and runtime Amazon offers.
  // `marketplace_by_part` keeps the provider-market labels used by Agent 1.
  const nlEbayRows = selectPublishableMarketEbayRows(ebayActiveRows, 'NL');
  const deEbayRows = selectPublishableMarketEbayRows(ebayActiveRows, 'DE');
  const deliveryNlParts = new Set([
    ...activeAmazonOffers.map(o => normalizePartKey(o.part_number)).filter(Boolean),
    ...((nlEbayRows || []).map(o => normalizePartKey(o.part_number)).filter(Boolean)),
    ...bolActiveRows.map(o => normalizePartKey(o.part_number)).filter(Boolean)
  ]);
  const deliveryDeParts = new Set([
    ...activeAmazonOffersDe.map(o => normalizePartKey(o.part_number)).filter(Boolean),
    ...((deEbayRows || []).map(o => normalizePartKey(o.part_number)).filter(Boolean))
  ]);
  const deliveryMarketsByPart = {};
  for (const pn of [...new Set([...deliveryNlParts, ...deliveryDeParts])].sort()) {
    const markets = [];
    if (deliveryNlParts.has(pn)) markets.push('nl');
    if (deliveryDeParts.has(pn)) markets.push('de');
    deliveryMarketsByPart[pn] = markets;
  }

  const dualMarket = buildDualMarketMetrics({
    nlAmazonOffers: activeAmazonOffers,
    deAmazonOffers: activeAmazonOffersDe,
    ebayActiveRows,
    nlBolOffers: bolActiveRows
  });

  const snapshot = {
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
    bol_active_parts_count: bolParts.size,
    bol_active_offers_count: bolActiveRows.length,
    active_offers_total: allActiveAmazonOffers.length + ebayActiveRows.length + bolActiveRows.length,
    amazon_active_offers_count: allActiveAmazonOffers.length,
    amazon_delivery_policy: 'LOCAL_MARKETPLACE_DEFAULT',
    amazon_delivery_basis_counts: {
      nl: {
        total: activeAmazonOffers.length,
        local_marketplace_default: activeAmazonOffers.filter(o => o.local_marketplace_default === true || o.delivery_basis === 'LOCAL_MARKETPLACE_DEFAULT').length
      },
      de: {
        total: activeAmazonOffersDe.length,
        local_marketplace_default: activeAmazonOffersDe.filter(o => o.local_marketplace_default === true || o.delivery_basis === 'LOCAL_MARKETPLACE_DEFAULT').length,
        actual_delivery_evidence: activeAmazonOffersDe.filter(o => o.delivery_basis === 'ACTUAL_DELIVERY_EVIDENCE').length
      }
    },
    amazon_local_marketplace_default_offers_count: [...activeAmazonOffers, ...activeAmazonOffersDe]
      .filter(o => o.local_marketplace_default === true || o.delivery_basis === 'LOCAL_MARKETPLACE_DEFAULT').length,
    ebay_active_offers_count: ebayActiveRows.length,
    ebay_store_path_type: fs.existsSync(ebayStorePath) && ebayStorePath !== path.join(ROOT_DIR, 'data', 'affiliate', 'ebay_offers.json')
      ? 'PERSISTENT_STORE'
      : 'REPO_STORE',
    buyable_part_numbers: buyableParts,
    marketplace_by_part: serializedMarketplaces,
    delivery_markets_by_part: deliveryMarketsByPart
  };
  if (useCache) {
    buyableSnapshotCache = { ...cacheKey, computedAt: Date.now(), snapshot };
  }
  return snapshot;
}

/* ------------------------------------------------------------------ */
/* Phase 137 — Parts Watch snapshot (read-only, public availability)    */
/* ------------------------------------------------------------------ */

let partsWatchCache = null;
let needsEvidenceSetCache = null;

function normalizeWatchPartNumber(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return /^\d{11}$/.test(digits) ? digits : null;
}

function getNeedsEvidencePartSet() {
  const filePath = path.join(ROOT_DIR, 'data', 'affiliate', 'needs_evidence_candidates.json');
  const mtimeMs = readMtimeMs(filePath);
  if (needsEvidenceSetCache && needsEvidenceSetCache.mtimeMs === mtimeMs) return needsEvidenceSetCache.set;
  const set = new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const items = parsed && parsed.items && typeof parsed.items === 'object' ? parsed.items : {};
    const list = Array.isArray(items) ? items : Object.values(items);
    for (const item of list) {
      const recoveryStatus = String(item?.recovery?.status || item?.review?.outcome || item?.review_outcome || '').toUpperCase();
      // Only open candidates are presented as NEEDS_EVIDENCE. Recovered or
      // rejected candidates never turn back into open evidence requests.
      if (recoveryStatus !== 'OPEN') continue;
      const pn = normalizeWatchPartNumber(item?.part_number);
      if (pn) set.add(pn);
    }
  } catch {
    // Missing ledger means no NEEDS_EVIDENCE hints; never invent candidates.
  }
  needsEvidenceSetCache = { mtimeMs, set };
  return set;
}

function runtimePartsWatchBase() {
  const ebayStorePath = getEbayOfferStorePath();
  const overlayPath = getAmazonActiveOverlayPath();
  const registryPath = resolveAmazonRegistryPath();
  const ebaySourcePath = fs.existsSync(ebayStorePath)
    ? ebayStorePath
    : path.join(ROOT_DIR, 'data', 'affiliate', 'ebay_offers.json');
  const cacheKey = {
    ebaySourcePath,
    ebayMtimeMs: readMtimeMs(ebaySourcePath),
    overlayPath,
    overlayMtimeMs: readMtimeMs(overlayPath),
    registryPath,
    registryMtimeMs: readMtimeMs(registryPath),
    campaignId: process.env.EBAY_EPN_CAMPAIGN_ID || '',
    amazonEnabled: process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false'
  };
  if (partsWatchCache && partsWatchCache.cacheKey && JSON.stringify(partsWatchCache.cacheKey) === JSON.stringify(cacheKey) && Date.now() - partsWatchCache.computedAt < MONITOR_CACHE_TTL_MS) {
    return partsWatchCache.base;
  }
  const amazonRuntime = getRuntimeAmazonActiveData();
  const activeAmazonOffers = amazonRuntime.activeAmazonOffers || [];
  const activeAmazonOffersDe = amazonRuntime.activeAmazonOffersDe || [];
  const ebayRuntime = getRuntimeEbayRows(ebaySourcePath);
  const ebayActiveRows = ebayRuntime.available ? ebayRuntime.rows : [];
  const nlEbayRows = selectPublishableMarketEbayRows(ebayActiveRows, 'NL') || [];
  const deEbayRows = selectPublishableMarketEbayRows(ebayActiveRows, 'DE') || [];

  const buildMarketMap = (amazonOffers, ebayRows, amazonMarketplace, ebayMarketplace) => {
    const map = new Map();
    const add = (rawPn, provider, marketplace) => {
      const pn = normalizeWatchPartNumber(rawPn);
      if (!pn) return;
      let entry = map.get(pn);
      if (!entry) {
        entry = { offers: [], keys: new Set() };
        map.set(pn, entry);
      }
      const key = `${provider}|${marketplace}`;
      if (entry.keys.has(key)) return;
      entry.keys.add(key);
      entry.offers.push({ provider, marketplace });
    };
    for (const offer of (amazonOffers || [])) {
      add(offer?.part_number, 'amazon', offer?.marketplace || amazonMarketplace);
    }
    for (const row of (ebayRows || [])) {
      add(row?.part_number, 'ebay', row?.marketplace === 'EBAY_DE' ? 'ebay.de' : ebayMarketplace);
    }
    return map;
  };

  const base = {
    NL: buildMarketMap(activeAmazonOffers, nlEbayRows, 'amazon.nl', 'ebay.nl'),
    DE: buildMarketMap(activeAmazonOffersDe, deEbayRows, 'amazon.de', 'ebay.de')
  };
  partsWatchCache = { cacheKey, computedAt: Date.now(), base };
  return base;
}

/**
 * Public, zero-PII Parts Watch availability for requested canonical part
 * numbers in one market. Reuses the existing ACTIVE runtime sets; no prices,
 * stock, delivery promises or affiliate URLs are returned.
 */
export function collectPartsWatchSnapshot({ partNumbers = [], market = 'NL' } = {}) {
  const activeMarket = String(market || '').trim().toUpperCase() === 'DE' ? 'DE' : 'NL';
  const seen = new Set();
  const requested = [];
  for (const raw of (Array.isArray(partNumbers) ? partNumbers : [])) {
    const pn = normalizeWatchPartNumber(raw);
    if (!pn || seen.has(pn)) continue;
    seen.add(pn);
    requested.push(pn);
    if (requested.length >= 60) break;
  }
  const generatedAt = new Date().toISOString();
  if (requested.length === 0) {
    return {
      schema_version: 'phase137-parts-watch-v1',
      generated_at: generatedAt,
      market: activeMarket,
      source: 'existing_runtime_active_offers',
      parts: {},
      limits: { max_parts: 60, requested: 0 }
    };
  }
  const base = runtimePartsWatchBase();
  const marketMap = base[activeMarket] || new Map();
  const needsEvidence = getNeedsEvidencePartSet();
  const parts = {};
  for (const pn of requested) {
    const entry = marketMap.get(pn);
    const offers = entry ? entry.offers.map((o) => ({ ...o })) : [];
    const available = offers.length > 0;
    const candidate = needsEvidence.has(pn);
    parts[pn] = {
      part_number: pn,
      market: activeMarket,
      available,
      offer_count: available ? offers.length : 0,
      offers,
      needs_evidence: !available && candidate,
      status: available ? 'AVAILABLE' : (candidate ? 'NEEDS_EVIDENCE' : 'NO_VERIFIED_OFFER')
    };
  }
  return {
    schema_version: 'phase137-parts-watch-v1',
    generated_at: generatedAt,
    market: activeMarket,
    source: 'existing_runtime_active_offers',
    parts,
    limits: { max_parts: 60, requested: requested.length }
  };
}

/**
 * Lightweight { NL: Set, DE: Set } view of the current delivery markets for
 * the User Demand signal `has_existing_offer` field.
 */
export function buildBuyableMarketSets(snapshot = null) {
  const nl = new Set();
  const de = new Set();
  const source = snapshot || collectBuyablePartsSnapshot();
  const delivery = source && source.delivery_markets_by_part && typeof source.delivery_markets_by_part === 'object'
    ? source.delivery_markets_by_part
    : {};
  for (const [rawPn, markets] of Object.entries(delivery)) {
    const pn = normalizeWatchPartNumber(rawPn);
    if (!pn || !Array.isArray(markets)) continue;
    if (markets.includes('nl')) nl.add(pn);
    if (markets.includes('de')) de.add(pn);
  }
  return { NL: nl, DE: de, available: true };
}

export function resetDatabaseMonitorCache() {
  monitorCache = null;
  buyableSnapshotCache = null;
  runtimeAmazonCache = null;
  runtimeEbayRowsCache = null;
  partsWatchCache = null;
  needsEvidenceSetCache = null;
  if (databaseHandle && databaseHandle !== false) {
    try {
      databaseHandle.close();
    } catch {
      // Sluiten is best effort.
    }
  }
  databaseHandle = null;
  officialSerialCoverageCache = null;
}
