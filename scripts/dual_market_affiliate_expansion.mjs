#!/usr/bin/env node
/**
 * scripts/dual_market_affiliate_expansion.mjs
 *
 * STIHLDecoder — Dual Market Affiliate Expansion (NL + DE)
 *
 * Expands existing proven ACTIVE eBay and Amazon offers across both the Dutch
 * (NL, postcode 1017AB) and German (DE, postcode 10115) markets without
 * duplicating verified product identity or wasting API quota:
 *
 *  1. Reuses stored shipping regions, seller cross-market presence, and existing
 *     fresh evidence first (`planDualMarketEbayExpansion`).
 *  2. Sweeps international dual-market sellers (136+ sellers active on both
 *     EBAY_NL and EBAY_DE) at 200 items/call with `deliveryCountry:DE` and
 *     postcode 10115 to verify DE shipping, shipping cost, and eBay.de EPN links
 *     for already-proven NL items in bulk.
 *  3. Verifies remaining EBAY_DE offers still missing `ships_to_de` (1 call per
 *     part number, GSC priority first), plus EBAY_DE-only items for NL (`1017AB`).
 *  4. Audits Amazon NL & DE coverage strictly within marketplace & Two-Gate rules
 *     (no unverified cross-marketplace ASIN copying).
 *
 * Usage:
 *   node scripts/dual_market_affiliate_expansion.mjs [--dry-run] [--live] [--budget=1500] [--max-sellers=60] [--max-parts=400]
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import {
  EbayBrowseApiClient,
  NL_REFERENCE_ZIP,
  DE_REFERENCE_ZIP
} from '../src/affiliate/EbayBrowseApiClient.js';
import {
  EbayCallBudgetGuard,
  getCallBudgetLedgerPath
} from '../src/affiliate/EbayCallBudgetGuard.js';
import { createGitHubCentralQuotaClient, isCentralQuotaTestIsolation } from '../src/affiliate/CentralQuotaLedger.js';
import {
  ebayOfferKey,
  loadEbayOfferStore,
  saveEbayOfferStore
} from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath, getNeedsEvidenceLedgerPath } from '../src/affiliate/AffiliateStoragePaths.js';
import { buildQueueRankMap, sortByFirstBuyRank } from '../src/affiliate/GrowthPriority.js';
import {
  COMMERCIAL_QUEUE_NAMES,
  COMMERCIAL_QUEUE_WEIGHTS,
  NO_BUY_LINK_MINIMUM_SHARE,
  NO_BUY_LINK_ESTIMATED_CALLS_PER_PART,
  NO_BUY_LINK_MAX_QUERIES_PER_MARKET,
  NO_BUY_LINK_MARKET_ORDER,
  DEFAULT_COVERAGE_COOLDOWN_DAYS,
  buildNoBuyLinkQueryPlan,
  buildNoBuyLinkDe1Plan,
  historyHasDe1Attempt,
  isCoverageFresh,
  isMaintenanceOrWearName,
  accumulateRoutePerformance,
  buildCommercialSearchQueues,
  computeMeasuredRouteWeights,
  nextPhaseAllowance,
  normalizeQueueSummaryForReport,
  settlePhaseBudget,
  modelKey,
  interleaveSerial4PriorityQueue,
  SERIAL4_PRIORITY_RESERVE_SHARE,
  computeSerial4RotationStep
} from '../src/affiliate/CommercialSearchQueues.js';
import { buildMaintenancePriorityIndex } from '../src/affiliate/MaintenanceCommercialPriority.js';
import {
  buildDeBrowseDeliveryEvidence,
  evaluateDeActivation,
  isDeEvidenceFresh,
  DE_SHIPPING_STATUS
} from '../src/affiliate/DeMarketActivation.js';
import {
  buildBrowseDeliveryEvidence,
  SHIPPING_STATUS
} from '../src/affiliate/EbayShippingEvidence.js';
import {
  applyDualMarketShipping,
  buildCountryShippingUpdate,
  buildCrossMarketEbayOffer,
  collectGscPriorityPartNumbers,
  extractShippingCostForCountry,
  planDualMarketEbayExpansion
} from '../src/affiliate/DualMarketShipping.js';
import {
  auditOffersByMarket,
  evaluateMarketShipping,
  getEbayCampaignId,
  validateMarketAffiliateUrl
} from '../src/affiliate/MarketContext.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { normalizeDemandScoreMap } from '../src/affiliate/UserDemandSignal.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { isOfferConfirmedInMarket } from '../src/affiliate/VerifiedOfferRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { extractPartNumbers } from '../src/affiliate/OfferEvidenceMatcher.js';
import { buildProductIdentityIndex, lookupIdentity, verifiedReplacementRows } from '../src/affiliate/ProductIdentityIndex.js';
import { resolveKnowledgeBank } from '../src/knowledge/KnowledgeBankPath.js';
import { buildKnowledgeEvidenceIndex, loadDerivedEvidence } from '../src/knowledge/SharedKnowledgeBank.js';
import { allocateDailyWorkflowBudget, DEFAULT_SAFETY_QUOTA_RESERVE } from '../src/affiliate/WorkflowCoordinator.js';
import {
  CLAIM_TYPE,
  assessProductionSnapshot,
  buildProductionSnapshot,
  classifyProductionClaim,
  summarizeProductionSnapshot
} from '../src/affiliate/ProductionAdmission.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const STORE_PATH = process.env.EBAY_OFFER_STORE_PATH || getEbayOfferStorePath();
const AMAZON_PATH = path.join(ROOT_DIR, 'data/affiliate/verified_amazon_registry.json');
const CATALOG_PATH = path.join(ROOT_DIR, 'data/parts_catalog.json');
const SUPERSESSIONS_PATH = path.join(ROOT_DIR, 'data/parts_supersessions.json');
const FITMENTS_PATH = path.join(ROOT_DIR, 'data/model_part_fitments.json');
const MAINTENANCE_COMMERCE_PATH = path.join(ROOT_DIR, 'data/maintenance_commerce.json');
const REPORT_DIR = process.env.DUAL_MARKET_OUTPUT_DIR || path.join(ROOT_DIR, 'output/dual-market');
const REPORT_PATH = path.join(REPORT_DIR, 'DUAL_MARKET_REPORT.json');
const DRY_RUN_REPORT_PATH = path.join(REPORT_DIR, 'DUAL_MARKET_DRY_RUN_REPORT.json');
const DRY_RUN_QUEUES_PATH = path.join(REPORT_DIR, 'COMMERCIAL_SEARCH_QUEUES_DRY_RUN.json');
const COVERAGE_PATH = path.join(REPORT_DIR, 'coverage.json');
const QUEUES_PATH = path.join(REPORT_DIR, 'COMMERCIAL_SEARCH_QUEUES.json');
const NEEDS_EVIDENCE_PATH = process.env.NEEDS_EVIDENCE_LEDGER_PATH || getNeedsEvidenceLedgerPath();
const GSC_BASELINE_PATH = path.join(ROOT_DIR, 'data/gsc/phase104_keyword_baseline.json');
const WORKSTOCK_ANALYSIS_PATH = path.join(ROOT_DIR, 'output/phase139/gsc_workstock_analysis.json');
const KNOWLEDGE_SUPPLEMENTAL_PATH = path.join(ROOT_DIR, 'data/knowledge_bank_supplemental.json');
const PRODUCTION_BUYABLE_URL = process.env.PRODUCTION_BUYABLE_URL || 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const MAX_BATCH_BUDGET_CALLS = 1400;
let crashCheckpoint = null;

async function fetchProductionSnapshot() {
  try {
    const response = await fetch(PRODUCTION_BUYABLE_URL, {
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15000) : undefined
    });
    if (!response.ok) return buildProductionSnapshot(null);
    return buildProductionSnapshot(await response.json());
  } catch {
    return buildProductionSnapshot(null);
  }
}

function hasFlag(flag) {
  return process.argv.slice(2).includes(flag);
}

function readNumArg(prefix, fallback) {
  const hit = process.argv.slice(2).find(a => a.startsWith(`${prefix}=`));
  if (!hit) return fallback;
  const val = Number(hit.slice(prefix.length + 1));
  return Number.isFinite(val) && val >= 0 ? val : fallback;
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

// Wave 10G: fitments are stored as gzip JSONL shards, not inline `fitments`.
// Reading only the legacy inline array left GSC priority, models and sections
// empty and made every queue miss. This loader supports both formats.
function loadFitmentRows() {
  const doc = readJsonSafe(FITMENTS_PATH, { fitments: [] });
  const rows = [];
  if (Array.isArray(doc?.fitments)) rows.push(...doc.fitments);
  const shards = Array.isArray(doc?.shards) ? doc.shards : [];
  for (const shard of shards) {
    const filePath = path.join(ROOT_DIR, 'data', shard?.file_path || '');
    if (!shard?.file_path || !fs.existsSync(filePath)) continue;
    try {
      const text = zlib.gunzipSync(fs.readFileSync(filePath)).toString('utf8');
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (row && typeof row === 'object') rows.push(row);
        } catch {
          // Ignore a malformed shard line; valid rows still load.
        }
      }
    } catch {
      // Ignore an unreadable shard; other shards still load.
    }
  }
  return rows;
}

function loadGscModelTiers() {
  const baseline = readJsonSafe(GSC_BASELINE_PATH, {});
  const tiers = new Map();
  const lists = baseline?.priority_models || {};
  for (const [tierName, models] of Object.entries(lists)) {
    const tierNumber = Number(String(tierName).replace(/[^0-9]/g, '')) || 9;
    for (const model of (Array.isArray(models) ? models : [])) {
      const key = modelKey(model);
      if (key && !tiers.has(key)) tiers.set(key, tierNumber);
    }
  }
  return tiers;
}

function isMaintenanceSectionName(name) {
  return /maintenance|service|filter|chain|lubric|oil/i.test(String(name || ''));
}

function isRepairSectionName(name) {
  return /repair|engine|piston|carburetor|ignition|clutch|starter|handle|housing/i.test(String(name || ''));
}

/**
 * Wave 10M: load the measured GSC part demand that already exists in the
 * Phase 139 workstock analysis. It supplies real part-level impressions/clicks,
 * the prior checkpoint plan (already tried) and its untried query spellings so
 * the next run does not repeat the same exact-number query.
 */
function loadGscWorkstockMeta() {
  const workstock = readJsonSafe(WORKSTOCK_ANALYSIS_PATH, { parts: [] });
  const baseline = readJsonSafe(GSC_BASELINE_PATH, {});
  const map = new Map();
  for (const row of (Array.isArray(workstock?.parts) ? workstock.parts : [])) {
    const pn = String(row?.part_number || '').replace(/[^0-9]/g, '');
    if (!/^\d{11}$/.test(pn)) continue;
    const checkpoint = row?.checkpoint && typeof row.checkpoint === 'object' ? row.checkpoint : null;
    map.set(pn, {
      rank: Math.max(0, Number(row?.rank) || 0),
      impressions: Math.max(0, Number(row?.impressions) || 0),
      clicks: Math.max(0, Number(row?.clicks) || 0),
      checkpoint: checkpoint ? {
        decision: checkpoint.decision || null,
        complete: checkpoint.complete === true,
        plans: Array.isArray(checkpoint.plans) ? checkpoint.plans : [],
        untried_queries: Array.isArray(checkpoint.untried_queries) ? checkpoint.untried_queries : []
      } : null,
      open_ledger_items: Math.max(0, Number(row?.ledger?.open) || 0),
      supersession: Array.isArray(row?.supersession) ? row.supersession : [],
      knowledge_bank_records: Math.max(0, Number(row?.knowledge_bank_records) || 0)
    });
  }
  for (const raw of Object.keys(baseline?.part_numbers || {})) {
    const pn = String(raw || '').replace(/[^0-9]/g, '');
    if (!/^\d{11}$/.test(pn)) continue;
    if (!map.has(pn)) map.set(pn, { rank: 0, impressions: 0, clicks: 0, checkpoint: null, open_ledger_items: 0, supersession: [], knowledge_bank_records: 0 });
    map.get(pn).exact_part = true;
  }
  return map;
}

function loadSupplementalKnowledgeFitments() {
  const doc = readJsonSafe(KNOWLEDGE_SUPPLEMENTAL_PATH, {});
  const map = new Map();
  for (const row of (Array.isArray(doc?.supplemental_documentary_fitments) ? doc.supplemental_documentary_fitments : [])) {
    const pn = String(row?.part_number || '').replace(/[^0-9]/g, '');
    if (!/^\d{11}$/.test(pn)) continue;
    if (!map.has(pn)) map.set(pn, { count: 0, models: new Set() });
    const entry = map.get(pn);
    entry.count += 1;
    const model = String(row?.model_name || row?.model_id || '').trim();
    if (model) entry.models.add(model);
  }
  return map;
}

function buildTrustedSellerIndex(offers) {
  const partsBySeller = new Map();
  for (const offer of (Array.isArray(offers) ? offers : [])) {
    if (!offer || offer.status !== 'ACTIVE') continue;
    const seller = String(offer.seller_name || '').trim();
    const pn = String(offer.part_number || '').replace(/[^0-9A-Za-z]/g, '');
    if (!seller || !pn) continue;
    if (!partsBySeller.has(seller)) partsBySeller.set(seller, new Set());
    partsBySeller.get(seller).add(pn);
  }
  const sellers = [...partsBySeller.entries()]
    .filter(([, parts]) => parts.size >= 10)
    .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
    .map(([seller, parts]) => ({ seller, distinct_parts: parts.size }));
  return { set: new Set(sellers.map(entry => entry.seller)), list: sellers };
}

async function fetchProductionUserDemand() {
  try {
    // First-party demand is only read from the production host (or an explicit
    // analytics URL). Local/mock snapshot endpoints in tests never see an extra
    // request, so the simulated-API contract stays local-only.
    const buyableUrl = new URL(PRODUCTION_BUYABLE_URL);
    let url;
    if (process.env.PRODUCTION_ANALYTICS_URL) {
      url = process.env.PRODUCTION_ANALYTICS_URL;
    } else if (/(^|\.)stihldecoder\.nl$/i.test(buyableUrl.hostname)) {
      url = new URL('/api/database-monitor/analytics-summary.json', buyableUrl).toString();
    } else {
      return { map: new Map(), status: 'NOT_CONFIGURED', demand_parts: 0, error: null };
    }
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'stihldecoder-wave10m-demand/1.0' },
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(5000) : undefined
    });
    if (!response.ok) return { map: new Map(), status: 'NOT_OBSERVABLE', demand_parts: 0, error: `HTTP ${response.status}` };
    const doc = await response.json();
    const intel = doc?.user_demand_intelligence || doc?.user_demand || null;
    const map = normalizeDemandScoreMap(intel?.by_part || intel?.signals || []);
    return {
      map,
      status: intel?.status || (map.size > 0 ? 'MEASURED_CONSENTED_ACTIONS' : 'NO_PRODUCTION_DEMAND_YET'),
      demand_parts: map.size,
      error: null
    };
  } catch (error) {
    return { map: new Map(), status: 'NOT_OBSERVABLE', demand_parts: 0, error: String(error?.message || error) };
  }
}

function buildQueueSnapshot(commercialQueues, runId, rotationStep = 0) {
  return {
    schema_version: 'commercial-search-queues-v1',
    generated_at: new Date().toISOString(),
    run_id: runId || null,
    cooldown_days: commercialQueues.cooldown_days,
    queue_totals: commercialQueues.queue_totals,
    skipped_recently_covered: commercialQueues.skipped_recently_covered,
    coverage_counts: commercialQueues.coverage_counts,
    serial4_rotation: {
      window_size: 250,
      share: SERIAL4_PRIORITY_RESERVE_SHARE,
      rotation_step: rotationStep,
      note: 'SERIAL-4 reserve rotates deterministically per UTC day; reserved slots are spread over the reachable front of the 250-slot priority window.'
    },
    queues: Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [
      name,
      interleaveSerial4PriorityQueue(commercialQueues.queues[name] || [], 250, SERIAL4_PRIORITY_RESERVE_SHARE, { rotationStep })
    ]))
  };
}

function auditAmazonDualCoverage(amazonPath = AMAZON_PATH) {
  const reg = readJsonSafe(amazonPath, { offers: [] });
  const offers = Array.isArray(reg?.offers) ? reg.offers : [];
  const active = offers.filter(o => o && o.status === 'ACTIVE');
  const nlParts = new Set();
  const deParts = new Set();
  const nlAsins = new Map();
  const deAsins = new Map();
  let nlConfirmedCount = 0;
  let deConfirmedCount = 0;
  let amazonDeMissingDeCheck = 0;

  for (const offer of active) {
    const pn = PartNormalizer.normalizePartNumber(offer.part_number);
    const mkt = String(offer.marketplace || '').toLowerCase();
    const asin = String(offer.asin || '').trim().toUpperCase();
    const nlOk = evaluateMarketShipping(offer, 'NL').confirmed || offer.ships_to_nl === true;
    const deOk = mkt === 'amazon.de' && isOfferConfirmedInMarket(offer, 'DE');
    if (nlOk) {
      nlConfirmedCount += 1;
      if (pn) nlParts.add(pn);
      if (asin) nlAsins.set(asin, offer);
    }
    if (deOk) {
      deConfirmedCount += 1;
      if (pn) deParts.add(pn);
      if (asin) deAsins.set(asin, offer);
    } else if (mkt === 'amazon.de') {
      amazonDeMissingDeCheck += 1;
    }
  }

  let sharedAsinConfirmedBoth = 0;
  for (const asin of nlAsins.keys()) {
    if (deAsins.has(asin)) sharedAsinConfirmedBoth += 1;
  }
  const bothParts = [...nlParts].filter(pn => deParts.has(pn)).length;

  return {
    active_offers: active.length,
    nl_confirmed_offers: nlConfirmedCount,
    de_confirmed_offers: deConfirmedCount,
    nl_unique_parts: nlParts.size,
    de_unique_parts: deParts.size,
    both_unique_parts: bothParts,
    shared_asin_confirmed_both: sharedAsinConfirmedBoth,
    amazon_de_missing_de_delivery_check: amazonDeMissingDeCheck,
    policy_note: 'Amazon ASINs are never auto-copied across marketplaces without independent product identity + 10115/1017AB delivery proof.'
  };
}

async function main() {
  const dryRun = hasFlag('--dry-run');
  const live = hasFlag('--live');
  const requestedBudgetCap = readNumArg('--budget', MAX_BATCH_BUDGET_CALLS);
  const budgetCap = Math.min(requestedBudgetCap, MAX_BATCH_BUDGET_CALLS);
  const maxSellers = readNumArg('--max-sellers', 80);
  const maxSellerPages = readNumArg('--max-seller-pages', 8);
  const maxParts = readNumArg('--max-parts', 350);
  const maxDeGapParts = readNumArg('--max-de-gap-parts', 350);
  const maxEnrichments = readNumArg('--max-enrichments', 120);
  const quotaReserve = readNumArg('--quota-reserve', DEFAULT_SAFETY_QUOTA_RESERVE);
  const now = Date.now();
  const campaignId = getEbayCampaignId();

  const fitmentRows = loadFitmentRows();
  const priorityParts = collectGscPriorityPartNumbers(fitmentRows);
  const gscTiers = loadGscModelTiers();
  const catalogDoc = readJsonSafe(CATALOG_PATH, { parts: [] });
  const maintenanceCommerceDoc = readJsonSafe(MAINTENANCE_COMMERCE_PATH, { models: {} });
  const serial4RotationStep = computeSerial4RotationStep(now);
  const catalogParts = new Map();
  for (const part of (catalogDoc?.parts || [])) {
    const pn = PartNormalizer.normalizePartNumber(part?.part_number);
    if (pn) catalogParts.set(pn, part);
  }
  const modelsByPart = new Map();
  const gscWorkstockMeta = loadGscWorkstockMeta();
  const kbSupplemental = loadSupplementalKnowledgeFitments();
  const productionUserDemand = await fetchProductionUserDemand();
  const emptyPartMeta = () => ({
    models: new Set(), sections: new Set(), gsc_models: new Set(), gsc_tier: 0,
    maintenance: false, repair: false, part_name: '', part_name_normalized: '', part_name_de: '',
    part_names: '', maintenance_wear: false, gsc_impressions: 0, gsc_clicks: 0,
    gsc_workstock_rank: 0, gsc_checkpoint: null, gsc_exact_part: false,
    untried_queries: [], user_demand_score: 0, open_candidate_count: 0,
    open_candidate_gtins: [], supersession_targets: [], kb_records: 0
  });
  const partMeta = new Map();
  const ensurePartMeta = (pn) => {
    if (!partMeta.has(pn)) partMeta.set(pn, emptyPartMeta());
    return partMeta.get(pn);
  };
  for (const [pn, part] of catalogParts.entries()) {
    const entry = ensurePartMeta(pn);
    entry.part_name = String(part.part_name || '');
    entry.part_name_normalized = String(part.part_name_normalized || '');
    entry.part_name_de = String(part.part_name_de || '');
    entry.part_names = [entry.part_name, entry.part_name_normalized, entry.part_name_de].filter(Boolean).join(' | ');
    entry.maintenance_wear = isMaintenanceOrWearName(part);
  }
  for (const row of fitmentRows) {
    const pn = PartNormalizer.normalizePartNumber(row?.part_number);
    if (!pn) continue;
    if (!modelsByPart.has(pn)) modelsByPart.set(pn, new Set());
    const modelName = row.model_name || row.canonical_model_id;
    if (modelName) modelsByPart.get(pn).add(String(modelName).replace(/_/g, ' ').trim().toUpperCase().replace(/\s+/g, ' '));
    const entry = ensurePartMeta(pn);
    if (modelName) entry.models.add(String(modelName).replace(/_/g, ' ').trim().toUpperCase().replace(/\s+/g, ' '));
    const sectionName = row.section_name || row.section_key || '';
    if (sectionName) {
      entry.sections.add(String(sectionName));
      if (isMaintenanceSectionName(sectionName)) entry.maintenance = true;
      if (isRepairSectionName(sectionName)) entry.repair = true;
    }
    const tier = gscTiers.get(modelKey(row.canonical_model_id || row.model_name));
    if (tier) {
      entry.gsc_models.add(String(modelName || row.canonical_model_id || '').replace(/_/g, ' ').trim());
      if (entry.gsc_tier === 0 || tier < entry.gsc_tier) entry.gsc_tier = tier;
    }
  }
  for (const [pn, row] of gscWorkstockMeta.entries()) {
    const entry = ensurePartMeta(pn);
    entry.gsc_workstock_rank = row.rank || 0;
    entry.gsc_impressions = row.impressions || 0;
    entry.gsc_clicks = row.clicks || 0;
    entry.gsc_checkpoint = row.checkpoint || null;
    entry.untried_queries = Array.isArray(row.checkpoint?.untried_queries) ? row.checkpoint.untried_queries : [];
    if (row.exact_part === true) entry.gsc_exact_part = true;
    if (row.knowledge_bank_records > 0) entry.kb_records = Math.max(entry.kb_records, row.knowledge_bank_records);
  }
  for (const [pn, kb] of kbSupplemental.entries()) {
    const entry = ensurePartMeta(pn);
    entry.kb_records = Math.max(entry.kb_records, kb.count);
  }
  for (const [rawPn, score] of productionUserDemand.map.entries()) {
    const pn = PartNormalizer.normalizePartNumber(rawPn) || String(rawPn || '');
    if (!pn) continue;
    const entry = ensurePartMeta(pn);
    entry.user_demand_score = Math.max(0, Number(score) || 0);
  }
  // Wave 10P: proven maintenance parts from official STIHL manuals rank before
  // generic maintenance-name matches. Ranking only; no offer or budget change.
  for (const [pn, maint] of buildMaintenancePriorityIndex(maintenanceCommerceDoc).entries()) {
    const entry = ensurePartMeta(pn);
    entry.maintenance_proven_priority = true;
    entry.maintenance_item_keys = maint.item_keys;
  }
  const needsEvidenceDoc = readJsonSafe(NEEDS_EVIDENCE_PATH, { items: {} });
  const openCandidateRecords = Object.values(needsEvidenceDoc?.items || {})
    .filter(record => record && record.recovery?.status === 'OPEN');
  const openCandidatesByPart = new Map();
  for (const record of openCandidateRecords) {
    const pn = String(record.part_number || '').replace(/[^0-9A-Za-z]/g, '');
    if (!pn) continue;
    if (!openCandidatesByPart.has(pn)) openCandidatesByPart.set(pn, []);
    openCandidatesByPart.get(pn).push(record);
  }
  for (const [pn, records] of openCandidatesByPart.entries()) {
    const entry = ensurePartMeta(pn);
    entry.open_candidate_count = records.length;
    const gtins = new Set(entry.open_candidate_gtins || []);
    for (const record of records) {
      const raw = record?.raw_item || {};
      const values = [record?.gtin, record?.gtins, raw.gtin, raw.gtins];
      for (const value of values) {
        const list = Array.isArray(value) ? value : [value];
        for (const candidate of list) {
          const digits = String(candidate || '').replace(/\D/g, '');
          if (!digits) continue;
          try {
            if (validateGtin(digits).valid === true) gtins.add(digits);
          } catch { /* invalid GTIN is simply not a query hint */ }
        }
      }
    }
    entry.open_candidate_gtins = [...gtins].slice(0, 4);
  }

  const coverage = readJsonSafe(COVERAGE_PATH, {
    schema_version: 'dual-market-coverage-v1',
    covered_de_parts: {},
    covered_nl_parts: {},
    covered_seller_pages: {}
  });
  if (!coverage.covered_de_parts) coverage.covered_de_parts = {};
  if (!coverage.covered_nl_parts) coverage.covered_nl_parts = {};
  if (!coverage.covered_seller_pages) coverage.covered_seller_pages = {};
  if (!coverage.covered_extra_parts) coverage.covered_extra_parts = {};
  if (!coverage.covered_candidate_parts) coverage.covered_candidate_parts = {};

  const store = loadEbayOfferStore(STORE_PATH);
  const offers = store.offers;
  const amazonOffers = readJsonSafe(AMAZON_PATH, { offers: [] })?.offers || [];
  const supersessions = readJsonSafe(SUPERSESSIONS_PATH, { relations: [] })?.relations || [];
  for (const relation of supersessions) {
    if (!relation || relation.provenance_status !== 'PROVENANCE_RECONFIRMED' || relation.public_active !== true) continue;
    const from = String(relation.from_part || '').replace(/[^0-9]/g, '');
    const to = String(relation.to_part || '').replace(/[^0-9]/g, '');
    if (!/^\d{11}$/.test(from) || !/^\d{11}$/.test(to) || from === to) continue;
    const fromMeta = ensurePartMeta(from);
    if (!fromMeta.supersession_targets.includes(to)) fromMeta.supersession_targets.push(to);
    const toMeta = ensurePartMeta(to);
    if (!toMeta.supersession_targets.includes(from)) toMeta.supersession_targets.push(from);
  }
  const serial4AssocPath = path.join(ROOT_DIR, 'data', 'serial2_model_part_associations.json');
  if (fs.existsSync(serial4AssocPath)) {
    try {
      const s4Doc = JSON.parse(fs.readFileSync(serial4AssocPath, 'utf8'));
      for (const [mId, list] of Object.entries(s4Doc?.models || {})) {
        for (const item of (Array.isArray(list) ? list : [])) {
          if (item?.compatibility_status === 'VERIFIED' && item?.part_number) {
            const meta = ensurePartMeta(item.part_number);
            meta.serial4_verified_priority = true;
            meta.models.add(mId);
          }
        }
      }
    } catch (_) {}
  }
  for (const entry of partMeta.values()) {
    entry.models = [...entry.models];
    entry.sections = [...entry.sections];
    entry.gsc_models = [...entry.gsc_models];
    entry.open_candidate_gtins = [...entry.open_candidate_gtins];
    entry.supersession_targets = [...entry.supersession_targets];
  }
  const trustedSellerIndex = buildTrustedSellerIndex(offers);
  const bankAccess = resolveKnowledgeBank();
  let knowledgeBankEvidence = null;
  if (bankAccess.status === 'READY') {
    const derived = loadDerivedEvidence(bankAccess.path);
    if (derived.ok) knowledgeBankEvidence = buildKnowledgeEvidenceIndex(derived.records);
  }
  const identityIndex = buildProductIdentityIndex({
    catalogParts: catalogDoc?.parts || [],
    storeOffers: offers,
    amazonOffers,
    supersessions,
    modelsByPart: new Map([...modelsByPart.entries()].map(([k, v]) => [k, [...v]])),
    knowledgeBankEvidence
  });
  const offerByKey = new Map();
  const nlByItemId = new Map();
  const deByItemId = new Map();

  for (const offer of offers) {
    if (!offer || typeof offer !== 'object') continue;
    offerByKey.set(ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number), offer);
    if (offer.status === 'ACTIVE' && offer.decision === 'ACCEPT') {
      const mkt = String(offer.marketplace || '').toUpperCase();
      if (mkt === 'EBAY_NL') {
        if (!nlByItemId.has(offer.item_id)) nlByItemId.set(offer.item_id, []);
        nlByItemId.get(offer.item_id).push(offer);
      } else if (mkt === 'EBAY_DE') {
        if (!deByItemId.has(offer.item_id)) deByItemId.set(offer.item_id, []);
        deByItemId.get(offer.item_id).push(offer);
      }
    }
  }

  const ebayAuditBefore = auditOffersByMarket(offers.filter(o => o.status === 'ACTIVE'));
  const amazonAudit = auditAmazonDualCoverage();
  const plan = planDualMarketEbayExpansion(offers, { now, priorityParts });

  // Wave 10H: load and validate the live production snapshot BEFORE queues are
  // built. The snapshot includes runtime offers from Amazon (overlay) and the
  // persistent eBay store on Render, so it is the starting point for coverage.
  const productionSnapshot = await fetchProductionSnapshot();
  const productionAssessment = assessProductionSnapshot(productionSnapshot, { now });
  const productionAvailable = productionSnapshot.available === true && productionAssessment.reliable === true;
  const productionSummary = productionAvailable ? summarizeProductionSnapshot(productionSnapshot) : null;
  // Prefer the delivery-market map (NL/DE, including cross-border shipping
  // proof) from production; older snapshots fall back to provider markets.
  const queueProductionMarkets = productionAvailable
    ? (productionSnapshot.delivery_parts instanceof Map ? productionSnapshot.delivery_parts : productionSnapshot.parts)
    : null;
  const productionNlParts = new Set();
  const productionDeParts = new Set();
  if (queueProductionMarkets) {
    for (const [rawPn, markets] of queueProductionMarkets.entries()) {
      const pn = PartNormalizer.normalizePartNumber(rawPn) || String(rawPn || '');
      if (!pn) continue;
      for (const rawMarket of (markets instanceof Set ? markets : [])) {
        const market = String(rawMarket || '').toLowerCase();
        if (market.endsWith('.nl') || market === 'nl') productionNlParts.add(pn);
        if (market.endsWith('.de') || market === 'de') productionDeParts.add(pn);
      }
    }
  }

  const report = {
    schema_version: 'dual-market-expansion-v1',
    generated_at: new Date(now).toISOString(),
    mode: live ? (dryRun ? 'LIVE_DRY_RUN' : 'LIVE') : 'PLAN_AND_AUDIT_ONLY',
    postcodes: { NL: NL_REFERENCE_ZIP, DE: DE_REFERENCE_ZIP },
    ebay_before: ebayAuditBefore,
    amazon_audit: amazonAudit,
    plan_totals: plan.totals,
    execution: {
      run_id: process.env.GITHUB_RUN_ID || null,
      api_calls: 0,
      seller_sweeps: 0,
      part_queries: 0,
      nl_part_queries: 0,
      quota_before: null,
      quota_after: null,
      requested_budget_cap: requestedBudgetCap,
      enforced_batch_budget_cap: MAX_BATCH_BUDGET_CALLS,
      serial4_rotation_step: serial4RotationStep,
      rate_limited: false,
      ebay_nl_confirmed_to_de_new: 0,
      ebay_de_direct_confirmed_to_de_new: 0,
      ebay_de_projected_offers_added: 0,
      ebay_de_confirmed_to_nl_new: 0,
      shipping_proof_improvements: 0,
      de_gap_seller_first_links_added: 0,
      de_gap_direct_first_links_added: 0,
      de_gap_enrichments: 0,
      first_de_buyable_parts_added: 0,
      first_nl_buyable_parts_added: 0,
      first_any_buyable_parts_added: 0,
      commercial_queue_phase_calls: 0,
      commercial_queue_activated_offers: 0,
      candidate_evidence_attempts: 0,
      candidate_evidence_activated: 0,
      candidate_evidence_enrichments: 0,
      commercial_query_strategies: {},
      commercial_query_strategy_outcomes: {},
      production_user_demand: {
        status: productionUserDemand.status,
        demand_parts: productionUserDemand.demand_parts,
        error: productionUserDemand.error
      },
      trusted_sellers: {
        count: trustedSellerIndex.list.length,
        top: trustedSellerIndex.list.slice(0, 10)
      },
      search_phase_budgets: {},
      commercial_search_queues: null,
      calls_per_first_de_link: null,
      calls_per_new_buyable_part: null,
      saved_offers_total: 0
    }
  };

  report.execution.production_admission = {
    available: productionSnapshot.available === true,
    reliable: productionAvailable,
    source: productionSnapshot.source,
    generated_at: productionSnapshot.generated_at || null,
    age_hours: productionAssessment.age_hours,
    reasons: productionAssessment.reasons,
    counts: productionSnapshot.counts || null,
    error: productionSnapshot.error || null,
    production_coverage: productionSummary
  };
  // Wave 11A: use the committed fitment-first priority plan (296 GSC zero-buy
  // first, then 4,598 fresh fitment-first, then older non-de1 candidates).
  // Test simulations keep their isolated fixtures.
  const wave11aPriorityPlan = process.env.NODE_ENV === 'test'
    ? null
    : readJsonSafe(path.join(ROOT_DIR, 'output/wave11a/ebay/acquisition_plan.json'), null);
  const wave11aPriorityOrder = Array.isArray(wave11aPriorityPlan?.ranked_pool?.ordered_parts)
    ? wave11aPriorityPlan.ranked_pool.ordered_parts
    : [];
  const wave11aGscZeroBuy = Array.isArray(wave11aPriorityPlan?.ranked_pool?.gsc_zero_buy_parts)
    ? wave11aPriorityPlan.ranked_pool.gsc_zero_buy_parts
    : [];
  const commercialQueues = buildCommercialSearchQueues({
    catalogPartNumbers: catalogParts.keys(),
    ebayOffers: offers
      .filter(o => o && o.status === 'ACTIVE')
      .map(o => ({
        status: o.status,
        part_number: o.part_number,
        marketplace: o.marketplace,
        ships_to_nl: evaluateMarketShipping(o, 'NL').confirmed,
        ships_to_de: evaluateMarketShipping(o, 'DE').confirmed
      })),
    amazonOffers: amazonOffers
      .filter(o => o && o.status === 'ACTIVE')
      .map(o => ({
        status: o.status,
        part_number: o.part_number,
        marketplace: o.marketplace,
        ships_to_nl: evaluateMarketShipping(o, 'NL').confirmed || o.ships_to_nl === true,
        ships_to_de: String(o.marketplace || '').toLowerCase() === 'amazon.de' && isOfferConfirmedInMarket(o, 'DE')
      })),
    candidateRecords: openCandidateRecords,
    partMeta,
    coverage,
    productionMarketsByPart: queueProductionMarkets,
    productionCoverageReliable: productionAvailable,
    serial4RotationStep,
    now,
    priorityOrder: wave11aPriorityOrder,
    forceIncludeParts: wave11aGscZeroBuy,
    forceDe1Parts: wave11aGscZeroBuy
  });
  report.execution.commercial_search_queues = normalizeQueueSummaryForReport(commercialQueues);
  const queueCursors = Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [name, 0]));
  const queueMetrics = Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [name, {
    calls: 0,
    parts_attempted: 0,
    activated_offers: 0,
    first_nl_links: 0,
    first_de_links: 0,
    first_any_links: 0,
    enrichments: 0,
    queue_exhausted: false
  }]));

  if (!live) {
    // Wave 10O: a non-live audit/dry-run must never overwrite the live queue
    // snapshot, coverage/search history or ledger used by the next daily run.
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(DRY_RUN_QUEUES_PATH, `${JSON.stringify(buildQueueSnapshot(commercialQueues, report.execution.run_id, serial4RotationStep), null, 2)}\n`);
    report.execution.first_buy_queue_file = 'output/dual-market/COMMERCIAL_SEARCH_QUEUES_DRY_RUN.json';
    if (dryRun) report.execution.dry_run = true;
    fs.writeFileSync(DRY_RUN_REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const clientDe = new EbayBrowseApiClient({
    marketplaceId: 'EBAY_DE',
    deliveryCountry: 'DE',
    contextualZipDe: DE_REFERENCE_ZIP
  });
  const clientNl = new EbayBrowseApiClient({
    marketplaceId: 'EBAY_NL',
    deliveryCountry: 'NL',
    contextualZip: NL_REFERENCE_ZIP
  });

  const preflight = clientDe.preflight();
  if (!preflight.ready) {
    report.execution.error = `EBAY_NOT_READY:${(preflight.missing || []).join(',')}`;
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(dryRun ? DRY_RUN_REPORT_PATH : REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
    console.error(JSON.stringify(report, null, 2));
    process.exit(2);
  }

  if (!productionAvailable) {
    report.execution.first_de_buyable_parts_added = null;
    report.execution.first_nl_buyable_parts_added = null;
    report.execution.first_any_buyable_parts_added = null;
  }
  const claimedFirstAnyParts = new Set();
  const claimedFirstDeParts = new Set();
  const claimedFirstNlParts = new Set();
  const claimFirstFlags = (pn, marketplace) => {
    if (!productionAvailable) return { wasFirstDe: false, wasFirstNl: false, wasFirstAny: false };
    const claim = classifyProductionClaim({ partNumber: pn, marketplace, production: productionSnapshot });
    if (!claim.admissible) return { wasFirstDe: false, wasFirstNl: false, wasFirstAny: false };
    const firstAny = claim.firsts.includes(CLAIM_TYPE.FIRST_DIRECT_LINK) && !claimedFirstAnyParts.has(pn);
    const firstDe = claim.firsts.includes(CLAIM_TYPE.FIRST_DE_OPPORTUNITY) && !claimedFirstDeParts.has(pn);
    const firstNl = claim.firsts.includes(CLAIM_TYPE.FIRST_NL_OPPORTUNITY) && !claimedFirstNlParts.has(pn);
    if (firstAny) {
      claimedFirstAnyParts.add(pn);
      if (report.execution.first_any_buyable_parts_added != null) report.execution.first_any_buyable_parts_added += 1;
    }
    if (firstDe) {
      claimedFirstDeParts.add(pn);
      if (report.execution.first_de_buyable_parts_added != null) report.execution.first_de_buyable_parts_added += 1;
    }
    if (firstNl) {
      claimedFirstNlParts.add(pn);
      if (report.execution.first_nl_buyable_parts_added != null) report.execution.first_nl_buyable_parts_added += 1;
    }
    return { wasFirstDe: firstDe, wasFirstNl: firstNl, wasFirstAny: firstAny };
  };

  const engineDe = new EbayHighVolumeEngine({ apiClient: clientDe });
  const engineNl = new EbayHighVolumeEngine({ apiClient: clientNl });
  const amazonNlConfirmedParts = new Set(
    amazonOffers
      .filter(o => o && o.status === 'ACTIVE' && (evaluateMarketShipping(o, 'NL').confirmed || o.ships_to_nl === true))
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );
  const amazonDeConfirmedParts = new Set(
    amazonOffers
      .filter(o => o && o.status === 'ACTIVE' && String(o.marketplace || '').toLowerCase() === 'amazon.de' && isOfferConfirmedInMarket(o, 'DE'))
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );

  const telemetryTotals = () => {
    const telDe = typeof clientDe.getTelemetrySnapshot === 'function' ? clientDe.getTelemetrySnapshot() : {};
    const telNl = typeof clientNl.getTelemetrySnapshot === 'function' ? clientNl.getTelemetrySnapshot() : {};
    const search = (telDe.search_calls || 0) + (telNl.search_calls || 0);
    const getItem = (telDe.get_item_calls || 0) + (telNl.get_item_calls || 0);
    const getItems = (telDe.get_items_calls || 0) + (telNl.get_items_calls || 0);
    return {
      telDe,
      telNl,
      search_calls: search,
      get_item_calls: getItem,
      get_items_calls: getItems,
      oauth_calls: (telDe.oauth_calls || 0) + (telNl.oauth_calls || 0),
      rate_limit_calls: (telDe.rate_limit_calls || 0) + (telNl.rate_limit_calls || 0),
      cache_hits: (telDe.total_cache_hits || 0) + (telNl.total_cache_hits || 0),
      total_http_requests: (telDe.total_http_requests || 0) + (telNl.total_http_requests || 0),
      browse_quota_calls: search + getItem + getItems
    };
  };
  const quotaCallsUsed = () => telemetryTotals().browse_quota_calls;
  // Wave 10H: actual Browse usage (search + getItem + getItems) is the budget
  // guard. Local counters remain useful for progress but can never authorize a
  // call past the batch or phase allowance when telemetry already spent it.
  const currentSpend = () => Math.max(calls, quotaCallsUsed());
  const canSpend = (phaseEnd) => !rateLimited && currentSpend() < Math.min(effectiveBudget, phaseEnd);

  const autoBudget = hasFlag('--auto-budget');
  const quotaBefore = await clientDe.getRateLimitQuota();
  report.execution.quota_before = quotaBefore.search_quota || null;
  const remainingRaw = quotaBefore?.search_quota?.remaining;
  const remainingKnown = remainingRaw !== null && remainingRaw !== undefined && remainingRaw !== ''
    && typeof remainingRaw !== 'boolean' && Number.isFinite(Number(remainingRaw));
  const budgetPlan = allocateDailyWorkflowBudget({
    remainingQuota: remainingKnown ? remainingRaw : null,
    limit: quotaBefore?.search_quota?.limit ?? 5000,
    safetyReserve: quotaReserve,
    requestedCap: budgetCap
  });
  report.execution.budget_plan = {
    ...budgetPlan,
    remaining_quota_known: remainingKnown,
    requested_cap: budgetCap,
    max_batch_cap: MAX_BATCH_BUDGET_CALLS,
    quota_unknown_fallback_used: false
  };
  // Wave 10Z: the central durable call guard is the final authority before
  // every Browse call (including retries). A restart or a second workflow
  // cannot reset the batch budget or spend into the 400-call reserve.
  // Wave 11A: simulated regression runs use their isolated output directory
  // as ledger location and can never pollute the real quota ledger.
  const budgetLedgerPath = process.env.NODE_ENV === 'test' && !process.env.EBAY_CALL_BUDGET_LEDGER_PATH
    ? path.join(REPORT_DIR, 'ebay_call_budget_ledger.json')
    : getCallBudgetLedgerPath();
  const dailyWindowReset = quotaBefore?.search_quota?.reset || null;
  // Wave 11B: every live runtime must use the same central quota store and
  // exclusive lease. Test runs with local mock endpoints stay isolated.
  const centralTestIsolation = isCentralQuotaTestIsolation(process.env);
  const centralRequired = !centralTestIsolation;
  const centralClient = centralRequired ? createGitHubCentralQuotaClient({ env: process.env }) : null;
  const budgetGuard = new EbayCallBudgetGuard({
    ledgerPath: budgetLedgerPath,
    // Wave 11A/11B: a manual/local daily run uses a stable per-window batch id;
    // restarts in the same window cannot reset the cumulative 1,400 cap.
    batchId: process.env.EBAY_CALL_BATCH_ID || (dailyWindowReset ? `daily-${dailyWindowReset}` : 'daily-local-shared'),
    clientId: clientDe.clientId,
    workflow: process.env.GITHUB_WORKFLOW || 'dual-market-expansion',
    agent: process.env.EBAY_CALL_AGENT || 'Agent-1-daily-run',
    isDailyRun: true,
    safetyReserve: quotaReserve,
    maxBatchBudget: MAX_BATCH_BUDGET_CALLS,
    centralClient,
    centralRequired,
    batchMetadata: { window_start_utc: quotaBefore?.search_quota?.reset ? new Date(Date.parse(quotaBefore.search_quota.reset) - 24 * 3600 * 1000).toISOString() : null }
  });
  const guardStart = await budgetGuard.reconcileQuota(quotaBefore, { trigger: 'daily_preflight' });
  clientDe.budgetGuard = budgetGuard;
  clientNl.budgetGuard = budgetGuard;
  let effectiveBudget = remainingKnown ? budgetPlan.total_budget : 0;
  if (guardStart.allowed !== true) {
    report.execution.budget_blocked_reason = guardStart.reason || 'QUOTA_GUARD_BLOCKED';
    if (/RECONCILIATION|QUOTA_UNKNOWN|WINDOW_RESET/.test(guardStart.reason || '')) {
      report.execution.quota_reconciliation_mismatch = true;
    }
    effectiveBudget = 0;
  } else {
    const guardBatchRemaining = Number.isFinite(Number(guardStart.batch_remaining)) ? Number(guardStart.batch_remaining) : effectiveBudget;
    const guardWindowRemaining = Number.isFinite(Number(guardStart.window_usable_for_resource)) ? Number(guardStart.window_usable_for_resource) : effectiveBudget;
    effectiveBudget = Math.min(effectiveBudget, guardBatchRemaining, guardWindowRemaining);
    if (effectiveBudget <= 0 && !report.execution.budget_blocked_reason) {
      report.execution.budget_blocked_reason = guardStart.reason || budgetPlan.status;
    }
  }
  report.execution.effective_budget_calls = effectiveBudget;
  report.execution.budget_guard = {
    ledger_path: budgetLedgerPath,
    batch_id: budgetGuard.batchId,
    start: guardStart,
    central: {
      required: centralRequired,
      configured: Boolean(centralClient && centralClient.isConfigured()),
      start: guardStart.central || null
    }
  };
  if (!remainingKnown && !report.execution.budget_blocked_reason) {
    report.execution.budget_blocked_reason = 'QUOTA_UNKNOWN';
  } else if (effectiveBudget <= 0 && !report.execution.budget_blocked_reason) {
    report.execution.budget_blocked_reason = budgetPlan.status;
  }

  const dePartsBefore = new Set(
    offers
      .filter(o => o.status === 'ACTIVE' && evaluateMarketShipping(o, 'DE').confirmed && validateMarketAffiliateUrl(o.affiliate_url_de || o.affiliate_url || o.itemAffiliateWebUrl, 'DE').valid)
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );
  const nlPartsBefore = new Set(
    offers
      .filter(o => o.status === 'ACTIVE' && evaluateMarketShipping(o, 'NL').confirmed)
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );

  const amazonAnyParts = new Set([...amazonNlConfirmedParts, ...amazonDeConfirmedParts]);
  const anyPartsBefore = new Set([...nlPartsBefore, ...dePartsBefore, ...amazonAnyParts]);
  // Wave 10Z: a separate measured yield for GSC top-500 priority parts. This
  // never changes queue order or gating; it attributes live calls and new buy
  // links to the GSC priority cohort for the daily report.
  const gscPriorityDoc = readJsonSafe(path.join(ROOT_DIR, 'output/phase119/gsc_priority.json'), {});
  const gscTop500Set = new Set(
    (Array.isArray(gscPriorityDoc?.candidates) ? gscPriorityDoc.candidates : [])
      .map(entry => PartNormalizer.normalizePartNumber(entry?.part_number) || String(entry?.part_number || '').trim())
      .filter(Boolean)
  );
  const gscPartBuyable = pn => (
    nlPartsBefore.has(pn) || dePartsBefore.has(pn)
    || amazonNlConfirmedParts.has(pn) || amazonDeConfirmedParts.has(pn)
    || productionNlParts.has(pn) || productionDeParts.has(pn)
  );
  const gscWithoutBuyLinkBefore = new Set([...gscTop500Set].filter(pn => !gscPartBuyable(pn)));
  const gscTrackedParts = new Set();
  const gscYield = {
    ranking_source: 'output/phase119/gsc_priority.json',
    top500_parts: gscTop500Set.size,
    without_buy_link_before: gscWithoutBuyLinkBefore.size,
    without_buy_link_after: null,
    attempted_parts: 0,
    calls_attributed: 0,
    new_buyable_parts: [],
    new_buyable_parts_count: 0,
    calls_per_new_buyable_part: null,
    new_buyable_parts_per_call: null,
    attribution_note: 'Calls are attributed to GSC top-500 parts by queue-phase spend delta; seller sweeps are not part-attributed.'
  };
  const gscTrackPart = (pn, spendBefore) => {
    if (!gscTop500Set.has(pn)) return;
    const delta = Math.max(0, currentSpend() - spendBefore);
    if (delta <= 0) return;
    gscYield.calls_attributed += delta;
    if (!gscTrackedParts.has(pn)) {
      gscTrackedParts.add(pn);
      gscYield.attempted_parts += 1;
    }
  };
  // Wave 10H: baseline weights are only the prior. Measured route performance
  // from earlier runs shifts the budget toward routes that actually create new
  // NL/DE buy links, with a floor so every route stays explorable.
  // Wave 10L: when enough NO_BUY_LINK candidates remain, at least 40% of the
  // batch budget goes to that route even if the German gap route performs
  // better; a measured DE win must not crowd out parts without any buy link.
  const noBuyLinkCandidatesRemaining = () => Math.max(
    0,
    (commercialQueues.queues.NO_BUY_LINK?.length || 0) - (queueCursors.NO_BUY_LINK || 0)
  );
  const noBuyLinkFloorRequiredCandidates = Math.max(
    1,
    Math.ceil((Math.max(0, effectiveBudget) * NO_BUY_LINK_MINIMUM_SHARE) / NO_BUY_LINK_ESTIMATED_CALLS_PER_PART)
  );
  const routeWeightFloorOptions = () => ({
    minimumRouteShares: { NO_BUY_LINK: NO_BUY_LINK_MINIMUM_SHARE },
    availableCandidates: { NO_BUY_LINK: noBuyLinkCandidatesRemaining() },
    minimumShareCandidateRequirements: { NO_BUY_LINK: noBuyLinkFloorRequiredCandidates }
  });
  const routeWeightPlan = computeMeasuredRouteWeights({
    baselineWeights: COMMERCIAL_QUEUE_WEIGHTS,
    routePerformance: coverage.route_performance || {},
    ...routeWeightFloorOptions()
  });
  const phaseWeights = routeWeightPlan.weights;
  report.execution.route_weights = routeWeightPlan;
  let carryBudget = 0;
  let phaseCallStart = 0;

  // Wave 10H: keep durable per-route, per-part search history. Failed queries
  // are recorded too, so the same part is not retried every run; after the
  // cooldown the part returns and lower-ranked parts get their turn.
  const searchHistoryFresh = (queueName, pn) => {
    const history = coverage.search_history?.[queueName]?.[pn];
    if (!history) return false;
    const nextEligible = Date.parse(history.next_eligible_at || '');
    if (Number.isFinite(nextEligible) && nextEligible > Date.now()) return true;
    return isCoverageFresh(history.last_attempt_at, { now: Date.now() });
  };
  const recordSearchHistory = (queueName, pn, { market = 'ANY', success = false, activated = false, query = null, strategy = null } = {}) => {
    if (!queueName || !pn) return;
    coverage.search_history = coverage.search_history || {};
    coverage.search_history[queueName] = coverage.search_history[queueName] || {};
    const at = new Date();
    const previous = coverage.search_history[queueName][pn] || {};
    const nextEligible = new Date(at.getTime() + DEFAULT_COVERAGE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const attemptsByMarket = { ...(previous.attempts_by_market || {}) };
    attemptsByMarket[market] = (Number(attemptsByMarket[market]) || 0) + 1;
    const previousQueryAttempts = Array.isArray(previous.query_attempts) ? previous.query_attempts : [];
    const queryAttempts = query
      ? [...previousQueryAttempts, {
          query: String(query),
          strategy: strategy || 'formatted',
          market,
          at: at.toISOString(),
          success,
          activated
        }].slice(-60)
      : previousQueryAttempts;
    coverage.search_history[queueName][pn] = {
      attempts: (Number(previous.attempts) || 0) + 1,
      calls_spent: (Number(previous.calls_spent) || 0) + 1,
      attempts_by_market: attemptsByMarket,
      consecutive_failures: success ? 0 : (Number(previous.consecutive_failures) || 0) + 1,
      activations: (Number(previous.activations) || 0) + (activated ? 1 : 0),
      first_attempt_at: previous.first_attempt_at || at.toISOString(),
      last_attempt_at: at.toISOString(),
      last_success_at: success ? at.toISOString() : (previous.last_success_at || null),
      next_eligible_at: nextEligible,
      last_market: market,
      last_outcome: success ? (activated ? 'ACTIVATED' : 'NO_ACTIVATION') : 'SEARCH_FAILED',
      query_attempts: queryAttempts
    };
  };

  const modified = new Map();
  let calls = 0;
  let rateLimited = false;

  const flushChanges = () => {
    if (dryRun || modified.size === 0) return 0;
    const res = saveEbayOfferStore(STORE_PATH, [...modified.values()], { campaignId });
    report.execution.saved_offers_total += res.written;
    for (const row of modified.values()) {
      offerByKey.set(ebayOfferKey(row.item_id, row.marketplace, row.part_number), row);
    }
    modified.clear();
    return res.written;
  };

  // Wave 10J: crash-safe checkpoint. Found offers/evidence and search history
  // are written atomically so a failure in a later phase never loses work that
  // was already found. A partial report is not written: API usage stays unknown
  // (null) until the run completes and can account for it.
  const persistCoverageAndQueues = () => {
    if (dryRun) return;
    try {
      fs.mkdirSync(REPORT_DIR, { recursive: true });
      const writeAtomic = (filePath, text) => {
        const tmp = `${filePath}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, text, 'utf8');
        fs.renameSync(tmp, filePath);
      };
      writeAtomic(QUEUES_PATH, `${JSON.stringify(buildQueueSnapshot(commercialQueues, report.execution.run_id, serial4RotationStep), null, 2)}\n`);
      coverage.updated_at = new Date().toISOString();
      writeAtomic(COVERAGE_PATH, `${JSON.stringify(coverage, null, 2)}\n`);
    } catch (error) {
      report.execution.checkpoint_error = String(error?.message || error);
    }
  };
  const checkpointState = () => {
    if (dryRun) return;
    try {
      flushChanges();
    } catch (error) {
      report.execution.checkpoint_error = String(error?.message || error);
    }
    persistCoverageAndQueues();
  };
  let lastCheckpointAt = Date.now();
  const maybeCheckpoint = (force = false) => {
    if (dryRun) return;
    const dueBySize = modified.size >= 25;
    const dueByTime = modified.size > 0 && (Date.now() - lastCheckpointAt) >= 30000;
    if (!force && !dueBySize && !dueByTime) return;
    checkpointState();
    lastCheckpointAt = Date.now();
  };
  crashCheckpoint = checkpointState;
  const handleTerminationSignal = () => {
    try { checkpointState(); } catch { /* best effort on termination */ }
    process.exit(143);
  };
  process.once('SIGTERM', handleTerminationSignal);
  process.once('SIGINT', handleTerminationSignal);

  const evaluateAndActivateDeCandidate = (item, pn, baseEvidence, verifiedAt, sourceTag) => {
    if (!item?.item_id || !item?.affiliate_url || !pn || !catalogParts.has(pn)) return { activated: false, decision: 'SKIP' };
    if (!validateMarketAffiliateUrl(item.affiliate_url, 'DE').valid) return { activated: false, decision: 'INVALID_URL' };
    const logistics = extractShippingCostForCountry(item.shipping_options, 'DE');
    if (logistics.explicitlyExcluded) return { activated: false, decision: 'EXCLUDED' };
    const deKey = ebayOfferKey(item.item_id, 'EBAY_DE', pn);
    const existing = offerByKey.get(deKey);
    if (existing && existing.status === 'ACTIVE' && evaluateMarketShipping(existing, 'DE').confirmed) {
      return { activated: false, decision: 'ALREADY_ACTIVE' };
    }

    const meta = catalogParts.get(pn);
    const facts = lookupIdentity(identityIndex, pn);
    const classification = engineDe.classifyPart(pn, [{
      part_number: pn,
      description: meta.part_name_normalized || meta.part_name || '',
      category: meta.category || '',
      models: facts.models.length > 0 ? facts.models : [...(modelsByPart.get(pn) || [])],
      gtins: facts.gtins
    }]);
    const itemEvidence = { ...baseEvidence, item_id: item.item_id, delivery_postcode: DE_REFERENCE_ZIP };
    const prepared = {
      ...item,
      itemId: item.item_id,
      marketplace: 'EBAY_DE',
      marketplaceId: 'EBAY_DE',
      price: typeof item.price === 'number' ? { value: item.price, currency: item.currency || 'EUR' } : item.price,
      itemAffiliateWebUrl: item.itemAffiliateWebUrl || item.affiliate_url,
      shipping_cost_de: item.shipping_cost ?? logistics.cost ?? null,
      verified_replacements: verifiedReplacementRows(facts.replacements, pn)
    };
    const verdict = engineDe.evaluateOffer(prepared, pn, classification, {
      market: 'DE',
      browseDeliveryEvidenceDe: itemEvidence
    });
    if (verdict.decision !== 'ACCEPT' || !verdict.offer) {
      return { activated: false, decision: verdict.decision, verdict, prepared, classification };
    }

    const record = {
      ...verdict.offer,
      part_number: pn,
      marketplace: 'EBAY_DE',
      marketplaceId: 'EBAY_DE',
      source: sourceTag,
      checked_at: verifiedAt
    };
    modified.set(deKey, record);
    offerByKey.set(deKey, record);
    dePartsBefore.add(pn);
    anyPartsBefore.add(pn);
    const { wasFirstDe, wasFirstAny } = claimFirstFlags(pn, 'EBAY_DE');
    return { activated: true, wasFirstDe, wasFirstAny, decision: 'ACCEPT' };
  };

  const evaluateAndActivateNlCandidate = (item, pn, baseEvidence, verifiedAt, sourceTag) => {
    if (!item?.item_id || !item?.affiliate_url || !pn || !catalogParts.has(pn)) return { activated: false, decision: 'SKIP' };
    if (!validateMarketAffiliateUrl(item.affiliate_url, 'NL').valid) return { activated: false, decision: 'INVALID_URL' };
    const logistics = extractShippingCostForCountry(item.shipping_options, 'NL');
    if (logistics.explicitlyExcluded) return { activated: false, decision: 'EXCLUDED' };
    const nlKey = ebayOfferKey(item.item_id, 'EBAY_NL', pn);
    const existing = offerByKey.get(nlKey);
    if (existing && existing.status === 'ACTIVE' && evaluateMarketShipping(existing, 'NL').confirmed) {
      return { activated: false, decision: 'ALREADY_ACTIVE' };
    }

    const meta = catalogParts.get(pn);
    const facts = lookupIdentity(identityIndex, pn);
    const classification = engineNl.classifyPart(pn, [{
      part_number: pn,
      description: meta.part_name_normalized || meta.part_name || '',
      category: meta.category || '',
      models: facts.models.length > 0 ? facts.models : [...(modelsByPart.get(pn) || [])],
      gtins: facts.gtins
    }]);
    const prepared = {
      ...item,
      itemId: item.item_id,
      marketplace: 'EBAY_NL',
      marketplaceId: 'EBAY_NL',
      price: typeof item.price === 'number' ? { value: item.price, currency: item.currency || 'EUR' } : item.price,
      itemAffiliateWebUrl: item.itemAffiliateWebUrl || item.affiliate_url,
      shipping_cost_nl: item.shipping_cost ?? logistics.cost ?? null,
      shipping_evidence: baseEvidence ? { browse_delivery: baseEvidence } : item.shipping_evidence,
      verified_replacements: verifiedReplacementRows(facts.replacements, pn)
    };
    const verdict = engineNl.evaluateOffer(prepared, pn, classification, { market: 'NL' });
    if (verdict.decision !== 'ACCEPT' || !verdict.offer) {
      return { activated: false, decision: verdict.decision, verdict, prepared, classification };
    }

    const record = {
      ...verdict.offer,
      part_number: pn,
      marketplace: 'EBAY_NL',
      marketplaceId: 'EBAY_NL',
      source: sourceTag,
      checked_at: verifiedAt
    };
    modified.set(nlKey, record);
    offerByKey.set(nlKey, record);
    nlPartsBefore.add(pn);
    anyPartsBefore.add(pn);
    const { wasFirstNl, wasFirstAny } = claimFirstFlags(pn, 'EBAY_NL');
    return { activated: true, wasFirstNl, wasFirstAny, decision: 'ACCEPT' };
  };

  const linkCountSnapshot = () => ({
    nl: report.execution.first_nl_buyable_parts_added,
    de: report.execution.first_de_buyable_parts_added,
    any: report.execution.first_any_buyable_parts_added
  });
  const linkDelta = (after, before) => (after == null || before == null ? 0 : Math.max(0, Number(after) - Number(before)));

  // Phase 2A: Bulk seller sweeps on EBAY_DE (deliveryCountry:DE, zip 10115) for sellers
  // already having proven NL offers in store. Zero identity re-check required.
  const sellerLinkBefore = linkCountSnapshot();
  phaseCallStart = currentSpend();
  const sellerBudget = nextPhaseAllowance({
    totalBudget: effectiveBudget,
    weight: phaseWeights.seller_sweeps,
    spent: currentSpend(),
    carryBudget
  });
  report.execution.search_phase_budgets.seller_sweeps = { ...sellerBudget, weight: phaseWeights.seller_sweeps };
  const sellerPhaseEnd = sellerBudget.phase_end_call_index;
  const targetSellers = plan.prioritized_nl_sellers_for_de.slice(0, maxSellers);
  for (const sellerGroup of targetSellers) {
    if (!canSpend(sellerPhaseEnd)) break;
    const seller = sellerGroup.seller;
    for (let page = 0; page < maxSellerPages; page += 1) {
      if (!canSpend(sellerPhaseEnd)) break;
      const offset = page * 200;
      const res = await clientDe.searchPartSummariesForDelivery({
        query: 'STIHL',
        country: 'DE',
        marketplace: 'EBAY_DE',
        seller,
        limit: 200,
        offset
      });
      calls += 1;
      report.execution.api_calls += 1;
      report.execution.seller_sweeps += 1;
      if (!res.success) {
        if (res.rate_limited) rateLimited = true; if (res.quota_guard_blocked) { rateLimited = true; report.execution.budget_blocked_reason = report.execution.budget_blocked_reason || res.quota_guard_reason || 'QUOTA_GUARD_BLOCKED'; }
        break;
      }

      const verifiedAt = new Date().toISOString();
      const baseEvidence = buildDeBrowseDeliveryEvidence({
        marketplace: 'EBAY_DE',
        filter: res.filter,
        httpStatus: res.http_status,
        applied: true,
        itemCount: res.total,
        query: res.query,
        endUserContext: res.end_user_context
      });

      for (const item of res.items) {
        if (!item?.affiliate_url || !validateMarketAffiliateUrl(item.affiliate_url, 'DE').valid) continue;
        const nlMatches = nlByItemId.get(item.item_id);
        if (!nlMatches) {
          // Prioritize NL-only / DE-missing first links discovered inside the same 200-item seller sweep
          const numbers = new Set([
            ...extractPartNumbers(item.mpn || ''),
            ...extractPartNumbers(item.title || '')
          ].filter(n => /^\d{11}$/.test(n)));
          if (numbers.size !== 1) continue;
          const pn = [...numbers][0];
          if (dePartsBefore.has(pn) || amazonDeConfirmedParts.has(pn) || productionDeParts.has(pn)) continue;
          const act = evaluateAndActivateDeCandidate(item, pn, baseEvidence, verifiedAt, 'DUAL_MARKET_SELLER_DE_GAP');
          if (act.activated && act.wasFirstDe) report.execution.de_gap_seller_first_links_added += 1;
          continue;
        }

        const logistics = extractShippingCostForCountry(item.shipping_options, 'DE');
        if (logistics.explicitlyExcluded) continue;

        const dePatch = buildCountryShippingUpdate({
          country: 'DE',
          marketplace: 'EBAY_DE',
          confirmed: true,
          status: DE_SHIPPING_STATUS.CONFIRMED,
          shippingCost: item.shipping_cost ?? logistics.cost,
          destinations: logistics.destinations.length ? logistics.destinations : ['DE'],
          evidence: { ...baseEvidence, item_id: item.item_id, delivery_postcode: DE_REFERENCE_ZIP },
          verifiedAt,
          affiliateUrl: item.affiliate_url
        });

        for (const sourceOffer of nlMatches) {
          const updatedSource = applyDualMarketShipping(sourceOffer, { dePatch });
          const srcKey = ebayOfferKey(sourceOffer.item_id, sourceOffer.marketplace, sourceOffer.part_number);
          modified.set(srcKey, updatedSource);
          if (!evaluateMarketShipping(sourceOffer, 'DE').confirmed) {
            report.execution.ebay_nl_confirmed_to_de_new += 1;
          }

          const deKey = ebayOfferKey(sourceOffer.item_id, 'EBAY_DE', sourceOffer.part_number);
          if (!offerByKey.has(deKey) || !evaluateMarketShipping(offerByKey.get(deKey), 'DE').confirmed) {
            const projected = buildCrossMarketEbayOffer(updatedSource, {
              targetMarketplace: 'EBAY_DE',
              affiliateUrl: item.affiliate_url,
              targetShippingPatch: dePatch,
              campaignId
            });
            if (projected) {
              if (!offerByKey.has(deKey)) report.execution.ebay_de_projected_offers_added += 1;
              modified.set(deKey, projected);
              offerByKey.set(deKey, projected);
              const pn = PartNormalizer.normalizePartNumber(projected.part_number);
              if (pn && !dePartsBefore.has(pn)) {
                dePartsBefore.add(pn);
                anyPartsBefore.add(pn);
                claimFirstFlags(pn, 'EBAY_DE');
              }
            }
          }
        }
      }

      if ((res.raw_count ?? res.items.length) < 200) break;
    }
    maybeCheckpoint();
  }
  checkpointState();
  const sellerPhaseMetrics = {
    calls: currentSpend() - phaseCallStart,
    parts_attempted: report.execution.seller_sweeps,
    activated_offers: report.execution.ebay_nl_confirmed_to_de_new + report.execution.de_gap_seller_first_links_added,
    first_nl_links: linkDelta(report.execution.first_nl_buyable_parts_added, sellerLinkBefore.nl),
    first_de_links: linkDelta(report.execution.first_de_buyable_parts_added, sellerLinkBefore.de),
    first_any_links: linkDelta(report.execution.first_any_buyable_parts_added, sellerLinkBefore.any)
  };
  carryBudget = settlePhaseBudget({ plannedCalls: sellerBudget.planned_calls, carryBudget: sellerBudget.carry_in, usedCalls: currentSpend() - phaseCallStart });

  // Phase 2B: Verify remaining EBAY_DE offers that still lack DE confirmation (1 call / part)
  const deDirectByPart = new Map();
  for (const item of plan.direct_ebay_de_queue) {
    if (!deDirectByPart.has(item.part_number)) deDirectByPart.set(item.part_number, []);
    deDirectByPart.get(item.part_number).push(item.offer);
  }
  const directLinkBefore = linkCountSnapshot();
  const directQueriesBefore = report.execution.part_queries;
  phaseCallStart = currentSpend();
  const directBudget = nextPhaseAllowance({
    totalBudget: effectiveBudget,
    weight: phaseWeights.direct_de_verification,
    spent: currentSpend(),
    carryBudget
  });
  report.execution.search_phase_budgets.direct_de_verification = { ...directBudget, weight: phaseWeights.direct_de_verification };
  const directPhaseEnd = directBudget.phase_end_call_index;
  const directPartsList = [...deDirectByPart.entries()].slice(0, maxParts);
  for (const [partNumber, partOffers] of directPartsList) {
    if (!canSpend(directPhaseEnd)) break;
    if (productionDeParts.has(partNumber)) continue;
    const pendingOffers = partOffers.filter(o => {
      const k = ebayOfferKey(o.item_id, o.marketplace, o.part_number);
      const latest = offerByKey.get(k) || o;
      return !isDeEvidenceFresh(latest.shipping_evidence_de, now) || latest.ships_to_de !== true;
    });
    if (pendingOffers.length === 0) continue;

    const res = await clientDe.searchPartSummariesForDelivery({
      partNumber,
      country: 'DE',
      marketplace: 'EBAY_DE',
      seller: 'ALL',
      limit: 100
    });
    calls += 1;
    report.execution.api_calls += 1;
    report.execution.part_queries += 1;
    if (!res.success) {
      if (res.rate_limited) rateLimited = true; if (res.quota_guard_blocked) { rateLimited = true; report.execution.budget_blocked_reason = report.execution.budget_blocked_reason || res.quota_guard_reason || 'QUOTA_GUARD_BLOCKED'; }
      continue;
    }
    const itemsById = new Map(res.items.map(i => [i.item_id, i]));
    const returnedIds = new Set(itemsById.keys());
    const evidence = buildDeBrowseDeliveryEvidence({
      marketplace: 'EBAY_DE',
      filter: res.filter,
      httpStatus: res.http_status,
      applied: true,
      itemCount: res.total,
      query: res.query,
      endUserContext: res.end_user_context
    });
    const verifiedAt = new Date().toISOString();

    for (const offer of pendingOffers) {
      const evalRes = evaluateDeActivation(offer, { returnedItemIds: returnedIds, evidence });
      const k = ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number);
      if (evalRes.activatable) {
        const hit = itemsById.get(offer.item_id);
        const logistics = extractShippingCostForCountry(hit?.shipping_options, 'DE');
        const patch = buildCountryShippingUpdate({
          country: 'DE',
          marketplace: 'EBAY_DE',
          confirmed: true,
          status: DE_SHIPPING_STATUS.CONFIRMED,
          shippingCost: hit?.shipping_cost ?? logistics.cost,
          destinations: logistics.destinations.length ? logistics.destinations : ['DE'],
          evidence: { ...evidence, item_id: offer.item_id, delivery_postcode: DE_REFERENCE_ZIP },
          verifiedAt,
          affiliateUrl: hit?.affiliate_url || offer.affiliate_url
        });
        const updated = applyDualMarketShipping(offer, { dePatch: patch });
        modified.set(k, updated);
        report.execution.ebay_de_direct_confirmed_to_de_new += 1;
        if (!dePartsBefore.has(partNumber)) {
          dePartsBefore.add(partNumber);
          anyPartsBefore.add(partNumber);
          claimFirstFlags(partNumber, 'EBAY_DE');
        }
      } else {
        const stamped = {
          ...offer,
          de_activation: {
            ...(offer.de_activation || {}),
            status: evalRes.status,
            reason: evalRes.reason,
            activatable: false,
            last_attempt_at: verifiedAt,
            attempts: Math.max(0, Number(offer.de_activation?.attempts) || 0) + 1,
            batch: 'dual-market-expansion'
          }
        };
        modified.set(k, stamped);
      }
    }
    maybeCheckpoint();
  }
  checkpointState();
  const directPhaseMetrics = {
    calls: currentSpend() - phaseCallStart,
    parts_attempted: Math.max(0, report.execution.part_queries - directQueriesBefore),
    activated_offers: report.execution.ebay_de_direct_confirmed_to_de_new,
    first_nl_links: linkDelta(report.execution.first_nl_buyable_parts_added, directLinkBefore.nl),
    first_de_links: linkDelta(report.execution.first_de_buyable_parts_added, directLinkBefore.de),
    first_any_links: linkDelta(report.execution.first_any_buyable_parts_added, directLinkBefore.any)
  };
  carryBudget = settlePhaseBudget({ plannedCalls: directBudget.planned_calls, carryBudget: directBudget.carry_in, usedCalls: currentSpend() - phaseCallStart });

  const runDeQueuePhase = async (queueName, {
    allowanceCalls,
    sourceTag,
    cooldownKey,
    limitPerPart = 25,
    skipIfDeConfirmed = true
  } = {}) => {
    const metrics = queueMetrics[queueName];
    const queue = commercialQueues.queues[queueName] || [];
    if (allowanceCalls <= 0 || rateLimited || effectiveBudget <= 0) return;
    const phaseEnd = Math.min(effectiveBudget, currentSpend() + allowanceCalls);
    let enrichmentsUsed = 0;
    let cursor = queueCursors[queueName] || 0;
    while (cursor < queue.length && canSpend(phaseEnd)) {
      const entry = queue[cursor];
      const pn = entry.part_number;
      cursor += 1;
      queueCursors[queueName] = cursor;
      const gscSpendStart = currentSpend();
      if (skipIfDeConfirmed && (dePartsBefore.has(pn) || amazonDeConfirmedParts.has(pn) || productionDeParts.has(pn))) continue;
      if (isCoverageFresh(coverage[cooldownKey]?.[pn], { now }) || searchHistoryFresh(queueName, pn)) continue;
      const res = await clientDe.searchPartSummariesForDelivery({
        partNumber: pn,
        country: 'DE',
        marketplace: 'EBAY_DE',
        seller: 'ALL',
        limit: limitPerPart
      });
      calls += 1;
      report.execution.api_calls += 1;
      report.execution.part_queries += 1;
      report.execution.commercial_queue_phase_calls += 1;
      metrics.calls += 1;
      metrics.parts_attempted += 1;
      if (!res.success) {
        recordSearchHistory(queueName, pn, { market: 'DE', success: false });
        if (res.rate_limited || res.quota_guard_blocked) rateLimited = true;
        if (res.quota_guard_blocked) report.execution.budget_blocked_reason = report.execution.budget_blocked_reason || res.quota_guard_reason || 'QUOTA_GUARD_BLOCKED';
        gscTrackPart(pn, gscSpendStart);
        continue;
      }
      const verifiedAt = new Date().toISOString();
      coverage[cooldownKey] = coverage[cooldownKey] || {};
      coverage[cooldownKey][pn] = verifiedAt;
      const baseEvidence = buildDeBrowseDeliveryEvidence({
        marketplace: 'EBAY_DE',
        filter: res.filter,
        httpStatus: res.http_status,
        applied: true,
        itemCount: res.total,
        query: res.query,
        endUserContext: res.end_user_context
      });
      let activatedForPart = false;
      for (const item of res.items) {
        const act = evaluateAndActivateDeCandidate(item, pn, baseEvidence, verifiedAt, sourceTag);
        if (act.activated) {
          activatedForPart = true;
          metrics.activated_offers += 1;
          report.execution.commercial_queue_activated_offers += 1;
          if (act.wasFirstDe) {
            metrics.first_de_links += 1;
            report.execution.de_gap_direct_first_links_added += 1;
          }
          if (act.wasFirstAny) metrics.first_any_links += 1;
          break;
        }
        if (!activatedForPart
          && enrichmentsUsed < maxEnrichments
          && canSpend(phaseEnd)
          && act.decision === 'REVIEW'
          && (act.verdict?.evidence_gaps || []).includes('LISTING_MPN')) {
          enrichmentsUsed += 1;
          calls += 1;
          report.execution.api_calls += 1;
          report.execution.de_gap_enrichments += 1;
          metrics.enrichments += 1;
          const detail = await clientDe.getItem(item.item_id, {
            marketplace: 'EBAY_DE',
            deliveryCountry: 'DE',
            fieldgroupsProduct: true
          });
          if (detail.success && detail.item) {
            const actEnriched = evaluateAndActivateDeCandidate(
              { ...item, item_detail: detail.item },
              pn,
              baseEvidence,
              verifiedAt,
              `${sourceTag}_ENRICHED`
            );
            if (actEnriched.activated) {
              activatedForPart = true;
              metrics.activated_offers += 1;
              report.execution.commercial_queue_activated_offers += 1;
              if (actEnriched.wasFirstDe) {
                metrics.first_de_links += 1;
                report.execution.de_gap_direct_first_links_added += 1;
              }
              if (actEnriched.wasFirstAny) metrics.first_any_links += 1;
              break;
            }
          }
        }
      }
      recordSearchHistory(queueName, pn, { market: 'DE', success: true, activated: activatedForPart });
      gscTrackPart(pn, gscSpendStart);
      maybeCheckpoint();
    }
    queueCursors[queueName] = cursor;
    if (cursor >= queue.length) metrics.queue_exhausted = true;
    maybeCheckpoint(true);
  };

  const runNlQueuePhase = async (queueName, {
    allowanceCalls,
    sourceTag,
    cooldownKey,
    limitPerPart = 25,
    searchBothMarkets = false
  } = {}) => {
    const metrics = queueMetrics[queueName];
    const queue = commercialQueues.queues[queueName] || [];
    if (allowanceCalls <= 0 || rateLimited || effectiveBudget <= 0) return;
    const phaseEnd = Math.min(effectiveBudget, currentSpend() + allowanceCalls);
    let enrichmentsUsed = 0;
    let cursor = queueCursors[queueName] || 0;
    while (cursor < queue.length && canSpend(phaseEnd)) {
      const entry = queue[cursor];
      const pn = entry.part_number;
      cursor += 1;
      queueCursors[queueName] = cursor;
      const gscSpendStart = currentSpend();
      let needNl = !(nlPartsBefore.has(pn) || amazonNlConfirmedParts.has(pn) || productionNlParts.has(pn));
      let needDe = searchBothMarkets && !(dePartsBefore.has(pn) || amazonDeConfirmedParts.has(pn) || productionDeParts.has(pn));
      if (needNl && (isCoverageFresh(coverage[cooldownKey]?.[pn], { now }) || searchHistoryFresh(queueName, pn))) needNl = false;
      if (needDe && (isCoverageFresh(coverage.covered_de_parts?.[pn], { now }) || searchHistoryFresh(queueName, pn))) needDe = false;
      if (!needNl && !needDe) continue;
      let attemptedPart = false;
      let nlSearched = false;
      let nlSuccess = false;
      let nlVerifiedAt = null;
      let nlActivatedForPart = false;
      let deSearched = false;
      let deSuccess = false;
      let deActivatedForPart = false;
      if (needNl && canSpend(phaseEnd)) {
      nlSearched = true;
      const res = await clientNl.searchPartSummariesForDelivery({
        partNumber: pn,
        country: 'NL',
        marketplace: 'EBAY_NL',
        seller: 'ALL',
        limit: limitPerPart
      });
      calls += 1;
      report.execution.api_calls += 1;
      report.execution.nl_part_queries += 1;
      report.execution.commercial_queue_phase_calls += 1;
      metrics.calls += 1;
      if (!attemptedPart) {
        metrics.parts_attempted += 1;
        attemptedPart = true;
      }
      if (!res.success) {
        if (res.rate_limited) rateLimited = true; if (res.quota_guard_blocked) { rateLimited = true; report.execution.budget_blocked_reason = report.execution.budget_blocked_reason || res.quota_guard_reason || 'QUOTA_GUARD_BLOCKED'; }
      } else {
      nlSuccess = true;
      const verifiedAt = new Date().toISOString();
      nlVerifiedAt = verifiedAt;
      const nlEvidence = buildBrowseDeliveryEvidence({
        marketplaceId: 'EBAY_NL',
        filter: res.filter,
        httpStatus: 200,
        applied: true,
        itemCount: res.total,
        queries: [res.query],
        endUserContext: res.end_user_context
      });
      for (const item of res.items) {
        // An existing DE offer of the same listing that lacks NL proof is
        // updated in place (shipping-proof improvement) before considering a
        // new NL offer record.
        const existingDeOffer = (deByItemId.get(item.item_id) || []).find(offer =>
          offer
          && offer.status === 'ACTIVE'
          && String(offer.part_number || '').replace(/[^0-9A-Za-z]/g, '') === pn
          && !evaluateMarketShipping(offer, 'NL').confirmed
        );
        if (existingDeOffer) {
          const logistics = extractShippingCostForCountry(item.shipping_options, 'NL');
          if (!logistics.explicitlyExcluded) {
            const nlPatch = buildCountryShippingUpdate({
              country: 'NL',
              marketplace: existingDeOffer.marketplace,
              confirmed: true,
              status: SHIPPING_STATUS.CONFIRMED,
              shippingCost: item.shipping_cost ?? logistics.cost,
              destinations: logistics.destinations.length ? logistics.destinations : ['NL'],
              evidence: { ...nlEvidence, item_id: item.item_id, delivery_postcode: NL_REFERENCE_ZIP },
              verifiedAt,
              affiliateUrl: item.affiliate_url || null
            });
            const updated = applyDualMarketShipping(existingDeOffer, { nlPatch });
            modified.set(ebayOfferKey(existingDeOffer.item_id, existingDeOffer.marketplace, existingDeOffer.part_number), updated);
            offerByKey.set(ebayOfferKey(existingDeOffer.item_id, existingDeOffer.marketplace, existingDeOffer.part_number), updated);
            report.execution.ebay_de_confirmed_to_nl_new += 1;
            metrics.activated_offers += 1;
            report.execution.commercial_queue_activated_offers += 1;
            const { wasFirstNl, wasFirstAny } = claimFirstFlags(pn, 'EBAY_NL');
            if (wasFirstNl) metrics.first_nl_links += 1;
            if (wasFirstAny) metrics.first_any_links += 1;
            nlPartsBefore.add(pn);
            anyPartsBefore.add(pn);
            nlActivatedForPart = true;
            break;
          }
        }
        const act = evaluateAndActivateNlCandidate(item, pn, nlEvidence, verifiedAt, sourceTag);
        if (act.activated) {
          nlActivatedForPart = true;
          metrics.activated_offers += 1;
          report.execution.commercial_queue_activated_offers += 1;
          if (act.wasFirstNl) metrics.first_nl_links += 1;
          if (act.wasFirstAny) metrics.first_any_links += 1;
          break;
        }
        if (!nlActivatedForPart
          && enrichmentsUsed < maxEnrichments
          && canSpend(phaseEnd)
          && act.decision === 'REVIEW'
          && (act.verdict?.evidence_gaps || []).includes('LISTING_MPN')) {
          enrichmentsUsed += 1;
          calls += 1;
          report.execution.api_calls += 1;
          metrics.enrichments += 1;
          const detail = await clientNl.getItem(item.item_id, {
            marketplace: 'EBAY_NL',
            deliveryCountry: 'NL',
            fieldgroupsProduct: true
          });
          if (detail.success && detail.item) {
            const actEnriched = evaluateAndActivateNlCandidate(
              { ...item, item_detail: detail.item },
              pn,
              nlEvidence,
              verifiedAt,
              `${sourceTag}_ENRICHED`
            );
            if (actEnriched.activated) {
              nlActivatedForPart = true;
              metrics.activated_offers += 1;
              report.execution.commercial_queue_activated_offers += 1;
              if (actEnriched.wasFirstNl) metrics.first_nl_links += 1;
              if (actEnriched.wasFirstAny) metrics.first_any_links += 1;
              break;
            }
          }
        }
      }
      }
      }
      if (nlSearched) recordSearchHistory(queueName, pn, { market: 'NL', success: nlSuccess, activated: nlActivatedForPart });
      if (needDe && canSpend(phaseEnd)) {
        deSearched = true;
        const resDe = await clientDe.searchPartSummariesForDelivery({
          partNumber: pn,
          country: 'DE',
          marketplace: 'EBAY_DE',
          seller: 'ALL',
          limit: limitPerPart
        });
        calls += 1;
        report.execution.api_calls += 1;
        report.execution.part_queries += 1;
        report.execution.commercial_queue_phase_calls += 1;
        metrics.calls += 1;
        if (!attemptedPart) {
          metrics.parts_attempted += 1;
          attemptedPart = true;
        }
        if (!resDe.success) {
          if (resDe.rate_limited) rateLimited = true; if (resDe.quota_guard_blocked) { rateLimited = true; report.execution.budget_blocked_reason = report.execution.budget_blocked_reason || resDe.quota_guard_reason || 'QUOTA_GUARD_BLOCKED'; }
        } else {
          deSuccess = true;
          const verifiedAtDe = new Date().toISOString();
          coverage.covered_de_parts = coverage.covered_de_parts || {};
          coverage.covered_de_parts[pn] = verifiedAtDe;
          const baseEvidenceDe = buildDeBrowseDeliveryEvidence({
            marketplace: 'EBAY_DE',
            filter: resDe.filter,
            httpStatus: resDe.http_status,
            applied: true,
            itemCount: resDe.total,
            query: resDe.query,
            endUserContext: resDe.end_user_context
          });
          for (const item of resDe.items) {
            const act = evaluateAndActivateDeCandidate(item, pn, baseEvidenceDe, verifiedAtDe, sourceTag);
            if (act.activated) {
              deActivatedForPart = true;
              metrics.activated_offers += 1;
              report.execution.commercial_queue_activated_offers += 1;
              if (act.wasFirstDe) {
                metrics.first_de_links += 1;
                report.execution.de_gap_direct_first_links_added += 1;
              }
              if (act.wasFirstAny) metrics.first_any_links += 1;
              break;
            }
            if (!deActivatedForPart
              && enrichmentsUsed < maxEnrichments
              && canSpend(phaseEnd)
              && act.decision === 'REVIEW'
              && (act.verdict?.evidence_gaps || []).includes('LISTING_MPN')) {
              enrichmentsUsed += 1;
              calls += 1;
              report.execution.api_calls += 1;
              metrics.enrichments += 1;
              const detail = await clientDe.getItem(item.item_id, {
                marketplace: 'EBAY_DE',
                deliveryCountry: 'DE',
                fieldgroupsProduct: true
              });
              if (detail.success && detail.item) {
                const actEnriched = evaluateAndActivateDeCandidate(
                  { ...item, item_detail: detail.item },
                  pn,
                  baseEvidenceDe,
                  verifiedAtDe,
                  `${sourceTag}_ENRICHED`
                );
                if (actEnriched.activated) {
                  deActivatedForPart = true;
                  metrics.activated_offers += 1;
                  report.execution.commercial_queue_activated_offers += 1;
                  if (actEnriched.wasFirstDe) {
                    metrics.first_de_links += 1;
                    report.execution.de_gap_direct_first_links_added += 1;
                  }
                  if (actEnriched.wasFirstAny) metrics.first_any_links += 1;
                  break;
                }
              }
            }
          }
        }
      }
      if (deSearched) recordSearchHistory(queueName, pn, { market: 'DE', success: deSuccess, activated: deActivatedForPart });
      if (nlSearched && nlSuccess && (!searchBothMarkets || !needDe || deSuccess)) {
        coverage[cooldownKey] = coverage[cooldownKey] || {};
        coverage[cooldownKey][pn] = nlVerifiedAt || new Date().toISOString();
      }
      gscTrackPart(pn, gscSpendStart);
      maybeCheckpoint();
    }
    queueCursors[queueName] = cursor;
    if (cursor >= queue.length) metrics.queue_exhausted = true;
    maybeCheckpoint(true);
  };

  // Wave 10M — NO_BUY_LINK phase with a query plan per marketplace. DE runs
  // before NL; NL is skipped when DE activates in the same visit. Every
  // attempted query is stored in search_history.query_attempts so a fruitless
  // spelling is not repeated. Historical coverage cooldown is not a blocker
  // while unused strategy variants remain.
  const orderItemsForActivation = (items, pn) => {
    const rankItem = (item) => {
      const seller = String(item?.seller_name || item?.seller?.username || item?.seller_username || '').trim();
      const trusted = trustedSellerIndex.set.has(seller) ? 0 : 1;
      const text = `${item?.title || ''} ${item?.mpn || ''}`.replace(/[^0-9A-Za-z]/g, '');
      const relevant = text.includes(pn) ? 0 : 1;
      return trusted * 2 + relevant;
    };
    return [...(Array.isArray(items) ? items : [])]
      .map((item, index) => ({ item, index, rank: rankItem(item) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(row => row.item);
  };

  const runNoBuyLinkPhase = async (queueName, { allowanceCalls, sourceTag, cooldownKey } = {}) => {
    const metrics = queueMetrics[queueName];
    const queue = commercialQueues.queues[queueName] || [];
    if (allowanceCalls <= 0 || rateLimited || effectiveBudget <= 0) return;
    const phaseEnd = Math.min(effectiveBudget, currentSpend() + allowanceCalls);
    let enrichmentsUsed = 0;
    let cursor = queueCursors[queueName] || 0;
    const limitPerPart = 25;
    const recordStrategy = (market, strategy) => {
      report.execution.commercial_query_strategies = report.execution.commercial_query_strategies || {};
      report.execution.commercial_query_strategy_outcomes = report.execution.commercial_query_strategy_outcomes || {};
      const key = `${market}:${strategy || 'formatted'}`;
      report.execution.commercial_query_strategies[key] = (Number(report.execution.commercial_query_strategies[key]) || 0) + 1;
      if (!report.execution.commercial_query_strategy_outcomes[key]) {
        report.execution.commercial_query_strategy_outcomes[key] = { calls: 0, activated_offers: 0, first_nl_links: 0, first_de_links: 0, first_any_links: 0 };
      }
      report.execution.commercial_query_strategy_outcomes[key].calls += 1;
    };
    const recordStrategyOutcome = (market, strategy, act) => {
      report.execution.commercial_query_strategy_outcomes = report.execution.commercial_query_strategy_outcomes || {};
      const key = `${market}:${strategy || 'formatted'}`;
      const outcome = report.execution.commercial_query_strategy_outcomes[key] || { calls: 0, activated_offers: 0, first_nl_links: 0, first_de_links: 0, first_any_links: 0 };
      outcome.activated_offers += 1;
      if (market === 'DE' && act?.wasFirstDe) outcome.first_de_links += 1;
      if (market === 'NL' && act?.wasFirstNl) outcome.first_nl_links += 1;
      if (act?.wasFirstAny) outcome.first_any_links += 1;
      report.execution.commercial_query_strategy_outcomes[key] = outcome;
    };
    const activatedFor = (market, pn, act, strategy = null) => {
      recordStrategyOutcome(market, strategy, act);
      metrics.activated_offers += 1;
      report.execution.commercial_queue_activated_offers += 1;
      if (market === 'DE') {
        dePartsBefore.add(pn);
        anyPartsBefore.add(pn);
        if (act.wasFirstDe) {
          metrics.first_de_links += 1;
          report.execution.de_gap_direct_first_links_added += 1;
        }
        if (act.wasFirstAny) metrics.first_any_links += 1;
      } else {
        nlPartsBefore.add(pn);
        anyPartsBefore.add(pn);
        if (act.wasFirstNl) metrics.first_nl_links += 1;
        if (act.wasFirstAny) metrics.first_any_links += 1;
      }
    };

    while (cursor < queue.length && canSpend(phaseEnd)) {
      const entry = queue[cursor];
      const pn = entry.part_number;
      cursor += 1;
      queueCursors[queueName] = cursor;
      const gscSpendStart = currentSpend();
      let attemptedPart = false;
      let deActivated = false;
      // Wave 10Y: the proven Wave 10X `de1` strategy is the primary route for a
      // zero-buy part on its first visit: one exact formatted query on EBAY_DE
      // (deliveryCountry DE). Later visits continue with the remaining planned
      // spelling variants (DE first, then NL).
      const firstVisitHistory = coverage.search_history?.[queueName]?.[pn] || null;
      // Wave 11A: the 296 GSC priority parts always get the proven DE reformatted
      // `de1` query first, even when older non-DE query history or cooldown
      // exists. A part that already had exact DE de1 is never queried again
      // with the same paid query.
      const de1AlreadyAttempted = historyHasDe1Attempt(firstVisitHistory, pn);
      const forceDe1Primary = entry.force_de1_primary === true && !de1AlreadyAttempted;
      const de1Plan = buildNoBuyLinkDe1Plan({ partNumber: pn, history: forceDe1Primary ? null : firstVisitHistory });
      const de1Primary = de1Plan.length > 0;
      if (de1Primary) {
        report.execution.no_buy_link_de1_primary_parts = (Number(report.execution.no_buy_link_de1_primary_parts) || 0) + 1;
      }
      const marketOrder = de1Primary ? ['DE'] : NO_BUY_LINK_MARKET_ORDER;
      for (const market of marketOrder) {
        if (!canSpend(phaseEnd) || rateLimited) break;
        if (market === 'NL' && deActivated) break;
        const alreadyLinked = market === 'DE'
          ? (dePartsBefore.has(pn) || amazonDeConfirmedParts.has(pn) || productionDeParts.has(pn))
          : (nlPartsBefore.has(pn) || amazonNlConfirmedParts.has(pn) || productionNlParts.has(pn));
        if (alreadyLinked) continue;
        const history = coverage.search_history?.[queueName]?.[pn] || null;
        const plan = de1Primary && market === 'DE'
          ? de1Plan
          : buildNoBuyLinkQueryPlan({ partNumber: pn, meta: entry, market, history });
        if (!plan.length) continue;
        const client = market === 'DE' ? clientDe : clientNl;
        const marketplace = market === 'DE' ? 'EBAY_DE' : 'EBAY_NL';
        for (const queryPlan of plan) {
          if (!canSpend(phaseEnd) || rateLimited) break;
          if (market === 'DE' && deActivated) break;
          calls += 1;
          report.execution.api_calls += 1;
          if (market === 'DE') report.execution.part_queries += 1;
          else report.execution.nl_part_queries += 1;
          report.execution.commercial_queue_phase_calls += 1;
          metrics.calls += 1;
          if (!attemptedPart) {
            metrics.parts_attempted += 1;
            attemptedPart = true;
          }
          recordStrategy(market, queryPlan.strategy);
          const res = await client.searchPartSummariesForDelivery({
            partNumber: pn,
            query: queryPlan.query,
            country: market,
            marketplace,
            seller: 'ALL',
            limit: limitPerPart
          });
          if (!res.success) {
            recordSearchHistory(queueName, pn, {
              market, success: false, query: queryPlan.query, strategy: queryPlan.strategy
            });
            if (res.rate_limited) rateLimited = true; if (res.quota_guard_blocked) { rateLimited = true; report.execution.budget_blocked_reason = report.execution.budget_blocked_reason || res.quota_guard_reason || 'QUOTA_GUARD_BLOCKED'; }
            continue;
          }
          const verifiedAt = new Date().toISOString();
          let evidence;
          if (market === 'DE') {
            coverage.covered_de_parts = coverage.covered_de_parts || {};
            coverage.covered_de_parts[pn] = verifiedAt;
            evidence = buildDeBrowseDeliveryEvidence({
              marketplace: 'EBAY_DE',
              filter: res.filter,
              httpStatus: res.http_status,
              applied: true,
              itemCount: res.total,
              query: res.query,
              endUserContext: res.end_user_context
            });
          } else {
            coverage[cooldownKey] = coverage[cooldownKey] || {};
            coverage[cooldownKey][pn] = verifiedAt;
            evidence = buildBrowseDeliveryEvidence({
              marketplaceId: 'EBAY_NL',
              filter: res.filter,
              httpStatus: 200,
              applied: true,
              itemCount: res.total,
              queries: [res.query],
              endUserContext: res.end_user_context
            });
          }
          let marketActivated = false;
          for (const item of orderItemsForActivation(res.items, pn)) {
            const act = market === 'DE'
              ? evaluateAndActivateDeCandidate(item, pn, evidence, verifiedAt, sourceTag)
              : evaluateAndActivateNlCandidate(item, pn, evidence, verifiedAt, sourceTag);
            if (act.activated) {
              marketActivated = true;
              if (market === 'DE') deActivated = true;
              activatedFor(market, pn, act, queryPlan.strategy);
              break;
            }
            if (!marketActivated
              && enrichmentsUsed < maxEnrichments
              && canSpend(phaseEnd)
              && act.decision === 'REVIEW'
              && (act.verdict?.evidence_gaps || []).includes('LISTING_MPN')) {
              enrichmentsUsed += 1;
              calls += 1;
              report.execution.api_calls += 1;
              metrics.enrichments += 1;
              const detail = await client.getItem(item.item_id, {
                marketplace,
                deliveryCountry: market,
                fieldgroupsProduct: true
              });
              if (detail.success && detail.item) {
                const enrichedItem = { ...item, item_detail: detail.item };
                const actEnriched = market === 'DE'
                  ? evaluateAndActivateDeCandidate(enrichedItem, pn, evidence, verifiedAt, `${sourceTag}_ENRICHED`)
                  : evaluateAndActivateNlCandidate(enrichedItem, pn, evidence, verifiedAt, `${sourceTag}_ENRICHED`);
                if (actEnriched.activated) {
                  marketActivated = true;
                  if (market === 'DE') deActivated = true;
                  activatedFor(market, pn, actEnriched, queryPlan.strategy);
                  break;
                }
              }
            }
          }
          recordSearchHistory(queueName, pn, {
            market, success: true, activated: marketActivated,
            query: queryPlan.query, strategy: queryPlan.strategy
          });
          if (marketActivated) break;
          maybeCheckpoint();
        }
      }
      gscTrackPart(pn, gscSpendStart);
      maybeCheckpoint();
    }
    queueCursors[queueName] = cursor;
    if (cursor >= queue.length) metrics.queue_exhausted = true;
    maybeCheckpoint(true);
  };

  const runCandidateEvidencePhase = async (queueName, { allowanceCalls } = {}) => {
    const metrics = queueMetrics[queueName];
    const queue = commercialQueues.queues[queueName] || [];
    if (allowanceCalls <= 0 || rateLimited || effectiveBudget <= 0) return;
    const phaseEnd = Math.min(effectiveBudget, currentSpend() + allowanceCalls);
    let cursor = queueCursors[queueName] || 0;
    while (cursor < queue.length && canSpend(phaseEnd)) {
      const entry = queue[cursor];
      const pn = entry.part_number;
      cursor += 1;
      queueCursors[queueName] = cursor;
      const gscSpendStart = currentSpend();
      if (isCoverageFresh(coverage.covered_candidate_parts?.[pn], { now }) || searchHistoryFresh(queueName, pn)) continue;
      const candidates = openCandidatesByPart.get(pn) || [];
      let attemptedForPart = false;
      let candidateActivated = false;
      let lastVerifiedAt = null;
      for (const record of candidates) {
        if (!canSpend(phaseEnd)) break;
        const mkt = String(record.marketplace || '').toUpperCase();
        if (mkt !== 'EBAY_DE' && mkt !== 'EBAY_NL') continue;
        const country = mkt === 'EBAY_DE' ? 'DE' : 'NL';
        if (mkt === 'EBAY_DE' && (dePartsBefore.has(pn) || amazonDeConfirmedParts.has(pn) || productionDeParts.has(pn))) continue;
        if (mkt === 'EBAY_NL' && (nlPartsBefore.has(pn) || amazonNlConfirmedParts.has(pn) || productionNlParts.has(pn))) continue;
        const itemId = record.raw_item?.item_id || record.listing_id;
        if (!itemId) continue;
        calls += 1;
        report.execution.api_calls += 1;
        report.execution.candidate_evidence_attempts += 1;
        report.execution.commercial_queue_phase_calls += 1;
        metrics.calls += 1;
        const client = mkt === 'EBAY_DE' ? clientDe : clientNl;
        const detail = await client.getItem(itemId, {
          marketplace: mkt,
          deliveryCountry: country,
          fieldgroupsProduct: true
        });
        if (!detail.success || !detail.item) continue;
        const verifiedAt = new Date().toISOString();
        lastVerifiedAt = verifiedAt;
        attemptedForPart = true;
        metrics.parts_attempted += 1;
        const raw = record.raw_item || {};
        const d = detail.item || {};
        const merged = {
          ...raw,
          ...d,
          item_id: raw.item_id || d.item_id || itemId,
          itemId: raw.item_id || d.item_id || itemId,
          title: d.title || raw.title,
          price: d.price?.value != null ? d.price : raw.price,
          mpn: d.mpn || raw.mpn,
          brand: d.brand || raw.brand,
          manufacturer: d.manufacturer || raw.manufacturer,
          gtin: d.gtin || raw.gtin,
          gtins: [...new Set([...(Array.isArray(raw.gtins) ? raw.gtins : []), ...(Array.isArray(d.gtins) ? d.gtins : [])])],
          aspects: [...(Array.isArray(raw.aspects) ? raw.aspects : []), ...(Array.isArray(d.aspects) ? d.aspects : [])],
          shipping_options: d.shipping_options?.length ? d.shipping_options : raw.shipping_options,
          shipping_evidence: raw.shipping_evidence || d.shipping_evidence || null,
          affiliate_url: raw.affiliate_url || d.affiliate_url || null,
          itemAffiliateWebUrl: raw.affiliate_url || d.affiliate_url || null,
          item_detail: d,
          marketplace: mkt,
          marketplaceId: mkt
        };
        let act;
        if (mkt === 'EBAY_DE') {
          const priorDe = merged.shipping_evidence?.browse_delivery?.delivery_country === 'DE'
            ? merged.shipping_evidence.browse_delivery
            : (merged.shipping_evidence_de?.browse_delivery?.delivery_country === 'DE' ? merged.shipping_evidence_de.browse_delivery : null);
          act = evaluateAndActivateDeCandidate(merged, pn, priorDe, verifiedAt, 'DUAL_MARKET_CANDIDATE_EVIDENCE');
        } else {
          const priorNl = merged.shipping_evidence?.browse_delivery?.delivery_country === 'NL'
            ? merged.shipping_evidence.browse_delivery
            : (merged.shipping_evidence_nl?.browse_delivery?.delivery_country === 'NL' ? merged.shipping_evidence_nl.browse_delivery : null);
          act = evaluateAndActivateNlCandidate(merged, pn, priorNl, verifiedAt, 'DUAL_MARKET_CANDIDATE_EVIDENCE');
        }
        if (act?.activated) {
          candidateActivated = true;
          metrics.activated_offers += 1;
          report.execution.commercial_queue_activated_offers += 1;
          report.execution.candidate_evidence_activated += 1;
          if (act.wasFirstDe) {
            metrics.first_de_links += 1;
            report.execution.de_gap_direct_first_links_added += 1;
          }
          if (act.wasFirstNl) metrics.first_nl_links += 1;
          if (act.wasFirstAny) metrics.first_any_links += 1;
          break;
        }
      }
      if (attemptedForPart && lastVerifiedAt) {
        coverage.covered_candidate_parts = coverage.covered_candidate_parts || {};
        coverage.covered_candidate_parts[pn] = lastVerifiedAt;
      }
      recordSearchHistory(queueName, pn, { market: 'ANY', success: attemptedForPart, activated: candidateActivated });
      gscTrackPart(pn, gscSpendStart);
      maybeCheckpoint();
    }
    queueCursors[queueName] = cursor;
    if (cursor >= queue.length) metrics.queue_exhausted = true;
    maybeCheckpoint(true);
  };

  // Legacy NL/DE gap loops are superseded by the dynamic commercial queues.
  // Phase 2C: Reverse check — any DE-only part missing NL confirmation (`deliveryCountry:NL`, zip 1017AB)
  for (const gap of []) {
    if (currentSpend() >= effectiveBudget || rateLimited) break;
    const res = await clientNl.searchPartSummariesForDelivery({
      partNumber: gap.part_number,
      country: 'NL',
      marketplace: 'EBAY_NL',
      seller: 'ALL',
      limit: 100
    });
    calls += 1;
    report.execution.api_calls += 1;
    report.execution.nl_part_queries += 1;
    if (!res.success) {
      if (res.rate_limited) rateLimited = true; if (res.quota_guard_blocked) { rateLimited = true; report.execution.budget_blocked_reason = report.execution.budget_blocked_reason || res.quota_guard_reason || 'QUOTA_GUARD_BLOCKED'; }
      continue;
    }
    const itemsById = new Map(res.items.map(i => [i.item_id, i]));
    const nlEvidence = buildBrowseDeliveryEvidence({
      marketplaceId: 'EBAY_NL',
      filter: res.filter,
      httpStatus: 200,
      applied: true,
      itemCount: res.total,
      queries: [res.query],
      endUserContext: res.end_user_context
    });
    const verifiedAt = new Date().toISOString();

    for (const offer of gap.offers) {
      const hit = itemsById.get(offer.item_id);
      if (!hit) continue;
      const logistics = extractShippingCostForCountry(hit.shipping_options, 'NL');
      if (logistics.explicitlyExcluded) continue;
      const nlPatch = buildCountryShippingUpdate({
        country: 'NL',
        marketplace: offer.marketplace,
        confirmed: true,
        status: SHIPPING_STATUS.CONFIRMED,
        shippingCost: hit.shipping_cost ?? logistics.cost,
        destinations: logistics.destinations.length ? logistics.destinations : ['NL'],
        evidence: nlEvidence,
        verifiedAt,
        affiliateUrl: hit.affiliate_url || null
      });
      const updated = applyDualMarketShipping(offer, { nlPatch });
      modified.set(ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number), updated);
      report.execution.ebay_de_confirmed_to_nl_new += 1;
      if (!nlPartsBefore.has(gap.part_number)) {
        nlPartsBefore.add(gap.part_number);
        report.execution.first_nl_buyable_parts_added += 1;
      }
    }
  }
  checkpointState();

  // Phase 2D: Target remaining NL-only gap parts (missing DE link) on EBAY_DE (deliveryCountry:DE, zip 10115)
  const deGapSet = new Set();
  for (const pn of nlPartsBefore) {
    if (!dePartsBefore.has(pn) && !amazonDeConfirmedParts.has(pn) && !coverage.covered_de_parts[pn]) {
      deGapSet.add(pn);
    }
  }
  for (const pn of amazonNlConfirmedParts) {
    if (!dePartsBefore.has(pn) && !amazonDeConfirmedParts.has(pn) && !coverage.covered_de_parts[pn]) {
      deGapSet.add(pn);
    }
  }
  // Wave 10E §3: ask the measured first-buy queue first. The queue only
  // reorders this list; it never adds a part and never relaxes a gate.
  let firstBuyRank = new Map();
  let firstBuyQueueMatched = 0;
  try {
    const queueCandidates = [
      path.resolve('output/wave10f/wave10f_first_buy_part_queue.json'),
      path.resolve('output/wave10e/wave10e_first_buy_part_queue.json')
    ];
    const firstBuyQueuePath = queueCandidates.find(candidate => fs.existsSync(candidate));
    if (firstBuyQueuePath) {
      const firstBuyQueueDoc = JSON.parse(fs.readFileSync(firstBuyQueuePath, 'utf8'));
      firstBuyRank = buildQueueRankMap(firstBuyQueueDoc.queue || []);
      firstBuyQueueMatched = [...deGapSet].filter(pn => firstBuyRank.has(pn)).length;
      report.execution.first_buy_queue_file = path.relative(path.resolve('.'), firstBuyQueuePath);
    }
  } catch {
    firstBuyRank = new Map();
  }
  const deGapQueue = sortByFirstBuyRank(deGapSet, {
    rankMap: firstBuyRank,
    priorityParts,
    modelCounts: modelsByPart
  });
  report.execution.first_buy_queue_parts_matched = 0;
  report.execution.first_buy_queue_ranked_parts = 0;

  let enrichmentsUsed = 0;
  for (const pn of []) {
    if (currentSpend() >= effectiveBudget || rateLimited) break;
    if (dePartsBefore.has(pn) || amazonDeConfirmedParts.has(pn) || productionDeParts.has(pn)) continue;
    const res = await clientDe.searchPartSummariesForDelivery({
      partNumber: pn,
      country: 'DE',
      marketplace: 'EBAY_DE',
      seller: 'ALL',
      limit: 25
    });
    calls += 1;
    report.execution.api_calls += 1;
    report.execution.part_queries += 1;
    if (!res.success) {
      if (res.rate_limited) rateLimited = true; if (res.quota_guard_blocked) { rateLimited = true; report.execution.budget_blocked_reason = report.execution.budget_blocked_reason || res.quota_guard_reason || 'QUOTA_GUARD_BLOCKED'; }
      continue;
    }
    const verifiedAt = new Date().toISOString();
    coverage.covered_de_parts[pn] = verifiedAt;
    const baseEvidence = buildDeBrowseDeliveryEvidence({
      marketplace: 'EBAY_DE',
      filter: res.filter,
      httpStatus: res.http_status,
      applied: true,
      itemCount: res.total,
      query: res.query,
      endUserContext: res.end_user_context
    });
    let foundDirectForPart = false;
    for (const item of res.items) {
      const act = evaluateAndActivateDeCandidate(item, pn, baseEvidence, verifiedAt, 'DUAL_MARKET_DE_GAP_QUERY');
      if (act.activated) {
        if (act.wasFirstDe) report.execution.de_gap_direct_first_links_added += 1;
        foundDirectForPart = true;
        break;
      }
      if (!foundDirectForPart
        && act.decision === 'REVIEW'
        && (act.verdict?.evidence_gaps || []).includes('LISTING_MPN')
        && enrichmentsUsed < maxEnrichments
        && currentSpend() < effectiveBudget) {
        enrichmentsUsed += 1;
        calls += 1;
        report.execution.api_calls += 1;
        report.execution.de_gap_enrichments += 1;
        const detail = await clientDe.getItem(item.item_id, {
          marketplace: 'EBAY_DE',
          deliveryCountry: 'DE',
          fieldgroupsProduct: true
        });
        if (detail.success && detail.item) {
          const actEnriched = evaluateAndActivateDeCandidate(
            { ...item, item_detail: detail.item },
            pn,
            baseEvidence,
            verifiedAt,
            'DUAL_MARKET_DE_GAP_ENRICHED'
          );
          if (actEnriched.activated) {
            if (actEnriched.wasFirstDe) report.execution.de_gap_direct_first_links_added += 1;
            foundDirectForPart = true;
            break;
          }
        }
      }
    }
    maybeCheckpoint();
  }
  checkpointState();

  // Wave 10H — priority order: first direct buy link, first NL/DE link, then
  // candidate evidence and extra offers. Within each phase the measured route
  // weight and priority rank decide the order; unused budget goes to the
  // highest measured-yield non-empty route first.
  const queuePhaseOrder = ['NO_BUY_LINK', 'NO_DE_LINK', 'NO_NL_LINK', 'CANDIDATE_MISSING_EVIDENCE', 'EXTRA_OFFER'];
  const runQueuePhase = async (queueName, allowanceCalls, sourceSuffix = '') => {
    const tag = `DUAL_MARKET_${queueName}_QUERY${sourceSuffix}`;
    if (queueName === 'NO_DE_LINK') {
      await runDeQueuePhase(queueName, { allowanceCalls, sourceTag: tag, cooldownKey: 'covered_de_parts' });
    } else if (queueName === 'NO_BUY_LINK') {
      await runNoBuyLinkPhase(queueName, { allowanceCalls, sourceTag: tag, cooldownKey: 'covered_nl_parts' });
    } else if (queueName === 'CANDIDATE_MISSING_EVIDENCE') {
      await runCandidateEvidencePhase(queueName, { allowanceCalls });
    } else if (queueName === 'NO_NL_LINK') {
      await runNlQueuePhase(queueName, { allowanceCalls, sourceTag: tag, cooldownKey: 'covered_nl_parts' });
    } else if (queueName === 'EXTRA_OFFER') {
      await runDeQueuePhase(queueName, { allowanceCalls, sourceTag: tag, cooldownKey: 'covered_extra_parts', skipIfDeConfirmed: false });
    }
  };

  for (const queueName of queuePhaseOrder) {
    const allowance = nextPhaseAllowance({
      totalBudget: effectiveBudget,
      weight: phaseWeights[queueName],
      spent: currentSpend(),
      carryBudget
    });
    report.execution.search_phase_budgets[queueName] = { ...allowance, weight: phaseWeights[queueName] };
    const beforeCalls = currentSpend();
    await runQueuePhase(queueName, allowance.allowance_calls);
    carryBudget = settlePhaseBudget({
      plannedCalls: allowance.planned_calls,
      carryBudget: allowance.carry_in,
      usedCalls: currentSpend() - beforeCalls
    });
  }

  // Wave 10M: redistribute remaining budget in the owner's fixed commercial
  // priority order, not by measured yield. Priority 1 (parts with zero buy
  // links) always comes before extra offers, even when a later route yielded
  // more in the previous run.
  const topupOrder = [...queuePhaseOrder];
  report.execution.topup_order = topupOrder;
  for (const queueName of topupOrder) {
    if (currentSpend() >= effectiveBudget || rateLimited) break;
    const remaining = effectiveBudget - currentSpend();
    const queue = commercialQueues.queues[queueName] || [];
    if (remaining <= 0 || (queueCursors[queueName] || 0) >= queue.length) continue;
    report.execution.search_phase_budgets[`${queueName}_topup`] = {
      total_budget: effectiveBudget,
      planned_calls: remaining,
      carry_in: remaining,
      allowance_calls: remaining,
      phase_end_call_index: effectiveBudget
    };
    await runQueuePhase(queueName, remaining, '_TOPUP');
  }
  checkpointState();

  // Wave 10H: persist measured route performance and search history. The next
  // run uses these measured yields instead of fixed percentages only.
  const routesPerformanceInput = {
    seller_sweeps: sellerPhaseMetrics,
    direct_de_verification: directPhaseMetrics,
    ...queueMetrics
  };
  coverage.route_performance = accumulateRoutePerformance({
    previous: coverage.route_performance || {},
    runMetrics: routesPerformanceInput,
    now: Date.now()
  });
  report.execution.route_performance = coverage.route_performance;
  report.execution.route_weights_next = computeMeasuredRouteWeights({
    baselineWeights: COMMERCIAL_QUEUE_WEIGHTS,
    routePerformance: coverage.route_performance,
    ...routeWeightFloorOptions()
  });
  report.execution.search_history = {
    queues: Object.keys(coverage.search_history || {}).length,
    parts: Object.values(coverage.search_history || {}).reduce((sum, entries) => sum + Object.keys(entries || {}).length, 0),
    failed_attempts_recorded: Object.values(coverage.search_history || {}).reduce(
      (sum, entries) => sum + Object.values(entries || {}).filter(entry => Number(entry?.consecutive_failures) > 0).length,
      0
    )
  };
  const gscNewBuyableParts = [...gscWithoutBuyLinkBefore].filter(pn => gscPartBuyable(pn));
  gscYield.new_buyable_parts = gscNewBuyableParts;
  gscYield.new_buyable_parts_count = gscNewBuyableParts.length;
  gscYield.without_buy_link_after = [...gscTop500Set].filter(pn => !gscPartBuyable(pn)).length;
  gscYield.calls_per_new_buyable_part = gscNewBuyableParts.length > 0
    ? Number((gscYield.calls_attributed / gscNewBuyableParts.length).toFixed(2))
    : null;
  gscYield.new_buyable_parts_per_call = gscYield.calls_attributed > 0
    ? Number((gscNewBuyableParts.length / gscYield.calls_attributed).toFixed(4))
    : null;
  report.execution.gsc_priority_yield = gscYield;
  report.execution.rate_limited = rateLimited;
  report.execution.commercial_search_queue_metrics = queueMetrics;
  report.execution.first_buy_queue_file = 'output/dual-market/COMMERCIAL_SEARCH_QUEUES.json';
  report.execution.first_buy_queue_ranked_parts = COMMERCIAL_QUEUE_NAMES.reduce(
    (sum, name) => sum + (commercialQueues.queues[name]?.length || 0),
    0
  );
  report.execution.first_buy_queue_parts_matched = COMMERCIAL_QUEUE_NAMES.reduce(
    (sum, name) => sum + (queueMetrics[name]?.parts_attempted || 0),
    0
  );
  report.execution.allocated_budget_calls = effectiveBudget;
  report.execution.shipping_proof_improvements = (report.execution.ebay_nl_confirmed_to_de_new || 0)
    + (report.execution.ebay_de_direct_confirmed_to_de_new || 0)
    + (report.execution.ebay_de_confirmed_to_nl_new || 0);
  const quotaAfter = await clientDe.getRateLimitQuota();
  report.execution.quota_after = quotaAfter.search_quota || null;
  const guardEnd = await budgetGuard.reconcileQuota(quotaAfter, { trigger: 'daily_postflight' });
  const centralRelease = await budgetGuard.finishCentralLease();
  const guardSnapshot = await budgetGuard.getSnapshot();
  report.execution.budget_guard = {
    ...(report.execution.budget_guard || {}),
    ledger_path: getCallBudgetLedgerPath(),
    batch_id: budgetGuard.batchId,
    end: guardEnd,
    snapshot: guardSnapshot,
    central: {
      ...(report.execution.budget_guard?.central || {}),
      required: centralRequired,
      configured: Boolean(centralClient && centralClient.isConfigured()),
      end: guardEnd.central || null,
      release: centralRelease
    }
  };
  if (guardEnd.allowed === false && /RECONCILIATION|QUOTA_UNKNOWN|WINDOW_RESET/.test(guardEnd.reason || '')) {
    report.execution.quota_reconciliation_mismatch = true;
    report.execution.budget_blocked_reason = report.execution.budget_blocked_reason || guardEnd.reason;
  }

  const afterStore = loadEbayOfferStore(STORE_PATH);
  report.ebay_after = auditOffersByMarket(afterStore.offers.filter(o => o.status === 'ACTIVE'));

  const telemetry = telemetryTotals();
  const searchCalls = telemetry.search_calls;
  const getItemCalls = telemetry.get_item_calls;
  const getItemsCalls = telemetry.get_items_calls;
  const oauthCalls = telemetry.oauth_calls;
  const rateLimitCalls = telemetry.rate_limit_calls;
  const cacheHits = telemetry.cache_hits;
  const totalHttpRequests = telemetry.total_http_requests;
  const browseQuotaCalls = telemetry.browse_quota_calls;
  const firstDeCalls = report.execution.first_de_buyable_parts_added;
  const firstNlCalls = report.execution.first_nl_buyable_parts_added;
  const firstAnyCalls = report.execution.first_any_buyable_parts_added;
  const totalNewFirstLinks = (firstDeCalls == null || firstNlCalls == null) ? null : firstDeCalls + firstNlCalls;
  const newUniqueBuyableParts = firstAnyCalls == null ? null : firstAnyCalls;
  report.execution.api_calls = browseQuotaCalls;
  report.execution.api_calls_source = 'api_telemetry.browse_quota_calls';
  report.execution.unused_budget_calls = Math.max(0, effectiveBudget - browseQuotaCalls);
  report.execution.quota_accounting = {
    daily_limit: quotaBefore?.search_quota?.limit ?? 5000,
    safety_reserve: quotaReserve,
    batch_budget_cap: MAX_BATCH_BUDGET_CALLS,
    quota_before_remaining: remainingKnown ? Number(remainingRaw) : null,
    quota_after_remaining: quotaAfter?.search_quota?.remaining ?? null,
    effective_budget_calls: effectiveBudget,
    browse_quota_calls_used: browseQuotaCalls,
    search_calls_used: searchCalls,
    get_item_calls_used: getItemCalls,
    get_items_calls_used: getItemsCalls,
    budget_guard_source: 'api_telemetry',
    budget_exceeded: effectiveBudget > 0 ? browseQuotaCalls > effectiveBudget : false,
    budget_blocked_reason: report.execution.budget_blocked_reason || null
  };
  report.execution.quota_accounting.budget_guard_batch_calls = guardSnapshot?.batch?.calls_total ?? null;
  report.execution.quota_accounting.budget_guard_blocked = guardSnapshot?.blocked ?? null;
  report.execution.quota_accounting.budget_guard_block_reason = guardSnapshot?.block_reason ?? null;
  report.execution.calls_per_first_de_link = Number.isFinite(firstDeCalls) && firstDeCalls > 0
    ? Number((browseQuotaCalls / firstDeCalls).toFixed(2))
    : null;
  report.execution.calls_per_new_buyable_part = Number.isFinite(newUniqueBuyableParts) && newUniqueBuyableParts > 0
    ? Number((browseQuotaCalls / newUniqueBuyableParts).toFixed(2))
    : null;
  report.execution.api_telemetry = {
    search_calls: searchCalls,
    get_item_calls: getItemCalls,
    get_items_calls: getItemsCalls,
    oauth_calls: oauthCalls,
    rate_limit_calls: rateLimitCalls,
    cache_hits: cacheHits,
    total_http_requests: totalHttpRequests,
    browse_quota_calls: browseQuotaCalls,
    new_buyable_parts_total: totalNewFirstLinks,
    new_unique_buyable_parts: newUniqueBuyableParts,
    new_buyable_parts_per_call: Number.isFinite(newUniqueBuyableParts) && browseQuotaCalls > 0
      ? Number((newUniqueBuyableParts / browseQuotaCalls).toFixed(4))
      : null
  };

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  if (!dryRun) {
    fs.writeFileSync(QUEUES_PATH, `${JSON.stringify(buildQueueSnapshot(commercialQueues, report.execution.run_id, serial4RotationStep), null, 2)}\n`);
    coverage.updated_at = new Date().toISOString();
    fs.writeFileSync(COVERAGE_PATH, `${JSON.stringify(coverage, null, 2)}\n`);
  }
  fs.writeFileSync(dryRun ? DRY_RUN_REPORT_PATH : REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  crashCheckpoint = null;
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  try {
    crashCheckpoint?.();
  } catch (checkpointError) {
    console.error('Crash checkpoint failed:', checkpointError?.message || checkpointError);
  }
  process.exit(1);
});
