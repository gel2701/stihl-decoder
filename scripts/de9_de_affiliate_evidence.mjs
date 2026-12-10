#!/usr/bin/env node
/**
 * scripts/de9_de_affiliate_evidence.mjs
 *
 * Phase DE-9 — targeted German delivery evidence for eBay.de candidates that
 * already have a proven product match but no direct German buy link.
 *
 * Why this is not a general affiliate batch:
 *  - Only offers that are already `ACTIVE` and `ACCEPT` in the canonical eBay
 *    store are examined. No new candidate is discovered, matched or approved
 *    here, so no new product decision is taken.
 *  - The only fact this batch can add is German delivery, proven with the
 *    official Browse `deliveryCountry:DE` filter on EBAY_DE (HTTP 200).
 *  - Dutch facts are never touched: an offer keeps `ships_to_nl` as it was.
 *  - A part that already has a German buy link never outranks a part that has
 *    none, and the parts of the newest German model batch come first.
 *
 * Usage:
 *   EBAY_ENABLED=true node scripts/de9_de_affiliate_evidence.mjs [options]
 *
 * Options:
 *   --dry-run            prove and report, never write the store
 *   --parts=N            process at most N part numbers
 *   --budget=N           hard cap on Browse calls (default: live quota - 200)
 *   --concurrency=N      parallel Browse workers (default 3)
 *   --max-queries=N      query-ladder length per part (default 3)
 *   --save-every=N       persist every N processed parts (default 50)
 *   --only-new-models    restrict the batch to parts of the DE-9 model batch
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { loadEbayOfferStore, saveEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  buildDeBrowseDeliveryEvidence,
  evaluateDeActivation,
  applyDeActivation,
  buildDeQueryLadder,
  DE_SHIPPING_STATUS,
  DE_ACTIVATION_REASONS
} from '../src/affiliate/DeMarketActivation.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getDePublishedModels } from '../src/i18n/dePublication.js';
import { auditOffersByMarket } from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const STORE_PATH = process.env.EBAY_OFFER_STORE_PATH || getEbayOfferStorePath();
const REPORT_PATH = path.join(rootDir, 'data', 'affiliate', 'de9_affiliate_report.json');
const AMAZON_REGISTRY_PATH = path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json');
const DATABASE_PATH = path.join(rootDir, 'data', 'stihl_database.json');

/** The DE-9 model batch, in the order the commercial shortlist listed it. */
export const DE9_MODEL_SLUGS = Object.freeze(['fs-300', 'ht-70', 'ht-101', 'fs-250', 'ht-75', 'km-100', '064']);

/** Match types that may become a direct buy link (same set as DeMarketActivation). */
const ACTIVATABLE_MATCH_TYPES = new Set([
  'EXACT_MPN',
  'EXACT_PART_NUMBER_WITH_CORROBORATION',
  'VERIFIED_REPLACEMENT'
]);

function readArgs(argv) {
  const args = {
    dryRun: false,
    parts: null,
    budget: null,
    concurrency: 3,
    maxQueries: 3,
    saveEvery: 50,
    onlyNewModels: false
  };
  for (const raw of argv) {
    if (raw === '--dry-run') { args.dryRun = true; continue; }
    if (raw === '--only-new-models') { args.onlyNewModels = true; continue; }
    const match = /^--([a-z-]+)=(\d+)$/.exec(raw);
    if (!match) continue;
    const value = Number(match[2]);
    if (!Number.isFinite(value) || value <= 0) continue;
    if (match[1] === 'parts') args.parts = value;
    if (match[1] === 'budget') args.budget = value;
    if (match[1] === 'concurrency') args.concurrency = Math.max(1, Math.min(6, value));
    if (match[1] === 'max-queries') args.maxQueries = Math.max(1, Math.min(4, value));
    if (match[1] === 'save-every') args.saveEvery = value;
  }
  return args;
}

function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function normalizePart(value) {
  return String(value || '').replace(/[^0-9]/g, '');
}

function offerKey(offer) {
  return `${offer.item_id}|${offer.marketplace}|${offer.part_number}`;
}

function hasValidGtin(value) {
  try {
    return validateGtin(String(value || '')).valid === true;
  } catch {
    return false;
  }
}

/** Every documented part number of one model. */
function partNumbersOfModel(model, database) {
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
  const parts = new Set();
  for (const section of sections) {
    for (const part of (section.parts || [])) {
      const partNumber = normalizePart(part?.part_number);
      if (partNumber) parts.add(partNumber);
    }
  }
  return parts;
}

/**
 * Builds the ordered work list. Priority follows the DE-9 brief exactly:
 *   0. parts of the DE-9 model batch with no German buy link yet,
 *   1. other parts with no German buy link yet,
 *   2. parts that already have one (an extra listing for a buyable part).
 * Within a tier the part with the most pending offers goes first, because one
 * German proof activates every candidate of that part.
 */
export function buildWorkList(offers, { newModelParts = new Set(), onlyNewModels = false } = {}) {
  const deActiveParts = new Set(
    offers
      .filter(offer => String(offer.marketplace || '').toUpperCase() === 'EBAY_DE' && offer.ships_to_de === true)
      .map(offer => normalizePart(offer.part_number))
      .filter(Boolean)
  );

  const pendingByPart = new Map();
  for (const offer of offers) {
    if (String(offer.marketplace || '').toUpperCase() !== 'EBAY_DE') continue;
    if (offer.ships_to_de === true) continue;
    if (String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
    if (offer.decision !== 'ACCEPT') continue;
    if (!ACTIVATABLE_MATCH_TYPES.has(offer.match_type)) continue;
    const part = normalizePart(offer.part_number);
    if (!part) continue;
    if (onlyNewModels && !newModelParts.has(part)) continue;
    if (!pendingByPart.has(part)) pendingByPart.set(part, []);
    pendingByPart.get(part).push(offer);
  }

  const work = [...pendingByPart.entries()].map(([part, partOffers]) => {
    const tried = new Set();
    for (const offer of partOffers) {
      const recorded = Array.isArray(offer.de_activation?.strategies) ? offer.de_activation.strategies : [];
      for (const strategy of recorded) tried.add(strategy);
      // DE-2 always sent the plain part-number query first.
      if (offer.de_activation && recorded.length === 0) tried.add('part');
    }
    const tier = deActiveParts.has(part) ? 2 : (newModelParts.has(part) ? 0 : 1);
    return {
      part,
      offers: partOffers,
      tried: [...tried],
      tier,
      has_de_link: deActiveParts.has(part),
      in_new_model_batch: newModelParts.has(part),
      weight: partOffers.length
    };
  });

  return work.sort((a, b) => (
    a.tier - b.tier
    || b.weight - a.weight
    || a.part.localeCompare(b.part)
  ));
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  const batchId = `de9-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;

  if (process.env.EBAY_ENABLED !== 'true') {
    console.error('EBAY_ENABLED=true is required: the German proof uses the official eBay Browse API.');
    process.exit(2);
  }

  const database = readJson(DATABASE_PATH, { models: [] });
  const newModels = getDePublishedModels(database).filter(model => DE9_MODEL_SLUGS.includes(model.slug));
  const newModelParts = new Set();
  for (const model of newModels) {
    for (const part of partNumbersOfModel(model, database)) newModelParts.add(part);
  }

  const doc = loadEbayOfferStore(STORE_PATH);
  const offers = doc.offers || [];
  const indexByKey = new Map();
  offers.forEach((offer, index) => indexByKey.set(offerKey(offer), index));

  const work = buildWorkList(offers, { newModelParts, onlyNewModels: args.onlyNewModels });
  const selected = args.parts ? work.slice(0, args.parts) : work;

  const clients = Array.from({ length: args.concurrency }, () => new EbayBrowseApiClient({
    deliveryCountry: 'DE',
    marketplaceId: 'EBAY_DE'
  }));
  const preflight = clients[0].preflight();
  if (!preflight.ready) {
    console.error('eBay Browse API is not ready:', JSON.stringify(preflight));
    process.exit(2);
  }

  const quotaBefore = await clients[0].getRateLimitQuota();
  const remaining = quotaBefore.search_quota?.remaining ?? null;
  const autoBudget = remaining == null ? 300 : Math.max(0, remaining - 200);
  const budget = Math.min(args.budget ?? autoBudget, selected.length * args.maxQueries);

  const kpi = {
    parts_selected: selected.length,
    parts_in_new_model_batch: selected.filter(job => job.in_new_model_batch).length,
    parts_without_de_link: selected.filter(job => !job.has_de_link).length,
    parts_processed: 0,
    candidates_processed: 0,
    new_active: 0,
    parts_with_de_link_gained: 0,
    new_evidence: 0,
    needs_evidence: 0,
    rejected: 0,
    api_calls: 0,
    rate_limited: false,
    stopped_by_budget: false,
    strategy_hits: {},
    errors: []
  };

  const dePartsBefore = new Set(
    offers
      .filter(offer => String(offer.marketplace || '').toUpperCase() === 'EBAY_DE' && offer.ships_to_de === true)
      .map(offer => normalizePart(offer.part_number))
      .filter(Boolean)
  );

  let changed = new Map();
  let cursor = 0;
  let stop = false;

  const persist = () => {
    if (args.dryRun || changed.size === 0) return null;
    const result = saveEbayOfferStore(STORE_PATH, [...changed.values()], {
      campaignId: process.env.EBAY_EPN_CAMPAIGN_ID
    });
    changed = new Map();
    return {
      written: result.written,
      updated: result.updated,
      rejected: result.rejected,
      conflicts: result.conflicts
    };
  };

  async function worker(client) {
    while (!stop) {
      const index = cursor++;
      if (index >= selected.length) break;
      if (kpi.api_calls >= budget) { kpi.stopped_by_budget = true; break; }
      const job = selected[index];
      const representative = job.offers[0];
      const ladder = buildDeQueryLadder({
        partNumber: job.part,
        title: representative.title,
        gtin: job.offers.map(offer => offer.gtin).find(Boolean) || '',
        gtinValid: job.offers.some(offer => hasValidGtin(offer.gtin)),
        triedStrategies: job.tried,
        maxQueries: args.maxQueries
      });
      kpi.parts_processed += 1;
      if (!ladder.length) {
        kpi.needs_evidence += job.offers.length;
        continue;
      }

      for (const rung of ladder) {
        if (kpi.api_calls >= budget) { kpi.stopped_by_budget = true; stop = true; break; }
        const response = await client.searchPartSummariesForDelivery({
          partNumber: job.part,
          country: 'DE',
          marketplace: 'EBAY_DE',
          seller: 'ALL',
          limit: 100,
          query: rung.query
        });
        kpi.api_calls += 1;
        if (!response.success) {
          if (response.rate_limited) { kpi.rate_limited = true; stop = true; }
          kpi.errors.push({ part: job.part, strategy: rung.strategy, error: response.errors?.[0] || 'unknown' });
          break;
        }
        const returned = new Set(response.items.map(item => item.item_id));
        const evidence = buildDeBrowseDeliveryEvidence({
          marketplace: response.marketplace,
          filter: response.filter,
          httpStatus: response.http_status,
          applied: true,
          itemCount: response.total,
          query: response.query,
          endUserContext: response.end_user_context
        });
        const hits = job.offers.filter(offer => returned.has(offer.item_id));
        if (hits.length === 0) continue;

        kpi.strategy_hits[rung.strategy] = (kpi.strategy_hits[rung.strategy] || 0) + 1;
        for (const offer of hits) {
          kpi.candidates_processed += 1;
          const evaluation = evaluateDeActivation(offer, { returnedItemIds: returned, evidence });
          const next = applyDeActivation(offer, evaluation, { evidence, batch: batchId });
          if (evaluation.activatable) {
            kpi.new_active += 1;
            kpi.new_evidence += 1;
            const partNumber = normalizePart(offer.part_number);
            if (!dePartsBefore.has(partNumber)) {
              dePartsBefore.add(partNumber);
              kpi.parts_with_de_link_gained += 1;
            }
          } else if (evaluation.status === DE_SHIPPING_STATUS.DOES_NOT_SHIP) {
            kpi.rejected += 1;
          } else {
            kpi.needs_evidence += 1;
          }
          const key = offerKey(offer);
          const targetIndex = indexByKey.get(key);
          if (targetIndex != null) offers[targetIndex] = next;
          changed.set(key, next);
        }
        // The first rung that proved German delivery ends the ladder for this part.
        if (hits.length > 0) break;
      }

      // Rungs that answered without returning the candidate still count as tried.
      for (const offer of job.offers) {
        const key = offerKey(offer);
        const current = changed.get(key) || offers[indexByKey.get(key)];
        if (!current || current.ships_to_de === true) continue;
        const strategies = new Set(Array.isArray(current.de_activation?.strategies) ? current.de_activation.strategies : job.tried);
        for (const rung of ladder) strategies.add(rung.strategy);
        const next = {
          ...current,
          de_activation: {
            ...(current.de_activation || {}),
            status: current.de_activation?.status || DE_SHIPPING_STATUS.UNKNOWN,
            reason: current.de_activation?.reason || DE_ACTIVATION_REASONS.NOT_RETURNED,
            activatable: false,
            last_attempt_at: new Date().toISOString(),
            strategies: [...strategies]
          }
        };
        if (indexByKey.get(key) != null) offers[indexByKey.get(key)] = next;
        changed.set(key, next);
      }

      if (kpi.parts_processed % args.saveEvery === 0) persist();
    }
  }

  const startedAt = Date.now();
  await Promise.all(clients.map(client => worker(client)));
  const saved = persist();
  const durationSeconds = Math.round((Date.now() - startedAt) / 1000);
  const quotaAfter = await clients[0].getRateLimitQuota();

  const storedDoc = loadEbayOfferStore(STORE_PATH);
  const storedEbay = storedDoc.offers || [];
  const amazonRegistry = readJson(AMAZON_REGISTRY_PATH, { offers: [] });
  const amazonActive = (amazonRegistry.offers || []).filter(offer => offer.status === 'ACTIVE');
  const ebayActive = storedEbay.filter(offer => offer.status === 'ACTIVE');
  const audit = auditOffersByMarket([
    ...amazonActive,
    ...ebayActive.map(offer => ({ ...offer, marketplace: String(offer.marketplace || '').toUpperCase() }))
  ]);
  const deParts = new Set(
    storedEbay
      .filter(offer => String(offer.marketplace || '').toUpperCase() === 'EBAY_DE' && offer.ships_to_de === true)
      .map(offer => normalizePart(offer.part_number))
      .filter(Boolean)
  );
  const newModelPartsNow = [...newModelParts].filter(part => deParts.has(part)).length;

  const report = {
    schema_version: 1,
    phase: 'DE-9',
    generated_at: new Date().toISOString(),
    batch: batchId,
    duration_seconds: durationSeconds,
    dry_run: args.dryRun,
    policy: {
      delivery_destination_is_decisive: true,
      de_evidence_source: 'eBay Browse API filter=deliveryCountry:DE (HTTP 200)',
      product_matches_unchanged: true,
      new_candidates_discovered: 0,
      existing_active_offers_removed: 0,
      dutch_facts_touched: false,
      de_index_approved: process.env.DE_INDEX_APPROVED === 'true'
    },
    work_list: {
      parts_selected: kpi.parts_selected,
      parts_in_new_model_batch: kpi.parts_in_new_model_batch,
      parts_without_de_link: kpi.parts_without_de_link,
      only_new_models: args.onlyNewModels
    },
    ebay_de: kpi,
    saved,
    totals: {
      active_nl: audit.NL.confirmed,
      active_de: audit.DE.confirmed,
      parts_with_de_link: deParts.size,
      new_model_batch_parts: newModelParts.size,
      new_model_batch_parts_with_de_link: newModelPartsNow
    },
    german_pilot: {
      models: getDePublishedModels(database).length,
      new_batch_models: newModels.map(model => model.slug)
    },
    quota: {
      before: quotaBefore.search_quota,
      after: quotaAfter.search_quota,
      browse_calls_this_batch: kpi.api_calls,
      budget
    },
    affiliate: {
      ebay_campaign_id: process.env.EBAY_EPN_CAMPAIGN_ID || null,
      amazon_de_tag: process.env.AMAZON_ASSOCIATE_TAG_DE || null
    }
  };

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);

  console.log(JSON.stringify({
    batch: batchId,
    dry_run: args.dryRun,
    duration_seconds: durationSeconds,
    work_list: report.work_list,
    ebay_de: { ...kpi, errors: kpi.errors.slice(0, 5) },
    totals: report.totals,
    quota: { before: quotaBefore.search_quota, after: quotaAfter.search_quota, budget }
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error) => {
    console.error('DE-9 affiliate evidence batch failed:', error && error.stack ? error.stack : error);
    process.exit(1);
  });
}
