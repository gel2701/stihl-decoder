#!/usr/bin/env node
/**
 * scripts/de2b_enrich_ebay_de.mjs
 *
 * Phase DE-2B — evidence enrichment for the German candidates the part-number
 * lookup did not return as deliverable to Germany.
 *
 * Every rung of the ladder is a *different* query (GTIN, "STIHL <part>", cleaned
 * title), never a repeat of one already tried for that part. A part is only
 * re-examined when a rung it has not used before can still be sent, and parts
 * with no German buy link at all are processed first.
 *
 * Same guarantees as DE-2: deliveryCountry:DE evidence only, Dutch facts never
 * touched, quota-aware stop, resumable save, no invented proof.
 *
 * Usage:
 *   EBAY_ENABLED=true node scripts/de2b_enrich_ebay_de.mjs [options]
 *
 * Options:
 *   --dry-run           prove and report, never write the store
 *   --parts=N           process at most N part numbers
 *   --budget=N          hard cap on Browse calls (default: live quota - 200)
 *   --concurrency=N     parallel Browse workers (default 3)
 *   --max-queries=N     ladder length per part (default 3)
 *   --save-every=N      persist every N processed parts (default 100)
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { loadEbayOfferStore, saveEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  buildDeBrowseDeliveryEvidence,
  evaluateDeActivation,
  applyDeActivation,
  buildDeQueryLadder,
  DE_SHIPPING_STATUS
} from '../src/affiliate/DeMarketActivation.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getDePublishedModels } from '../src/i18n/dePublication.js';
import { auditOffersByMarket, evaluateMarketShipping, MARKET_SHIPPING_STATUS } from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const STORE_PATH = process.env.EBAY_OFFER_STORE_PATH || getEbayOfferStorePath();
const REPORT_PATH = path.join(rootDir, 'data/affiliate/de2b_activation_report.json');
const AMAZON_REGISTRY_PATH = path.join(rootDir, 'data/affiliate/verified_amazon_registry.json');
const DATABASE_PATH = path.join(rootDir, 'data/stihl_database.json');

function readArgs(argv) {
  const args = { dryRun: false, parts: null, budget: null, concurrency: 3, maxQueries: 3, saveEvery: 100 };
  for (const raw of argv) {
    if (raw === '--dry-run') { args.dryRun = true; continue; }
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

function offerKey(offer) {
  return `${offer.item_id}|${offer.marketplace}|${offer.part_number}`;
}

function validGtin(value) {
  try {
    return validateGtin(String(value || '')).valid === true;
  } catch {
    return false;
  }
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  const batchId = `de2b-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;
  if (process.env.EBAY_ENABLED !== 'true') {
    console.error('EBAY_ENABLED=true is required.');
    process.exit(2);
  }
  const doc = loadEbayOfferStore(STORE_PATH);
  const offers = doc.offers;
  const indexByKey = new Map();
  offers.forEach((offer, index) => indexByKey.set(offerKey(offer), index));

  const deActiveParts = new Set(
    offers.filter(offer => String(offer.marketplace).toUpperCase() === 'EBAY_DE' && offer.ships_to_de === true)
      .map(offer => offer.part_number)
  );

  const pendingByPart = new Map();
  for (const offer of offers) {
    if (String(offer.marketplace).toUpperCase() !== 'EBAY_DE') continue;
    if (offer.ships_to_de === true) continue;
    if (!pendingByPart.has(offer.part_number)) pendingByPart.set(offer.part_number, []);
    pendingByPart.get(offer.part_number).push(offer);
  }

  const workParts = [...pendingByPart.entries()].map(([part, partOffers]) => {
    const tried = new Set();
    for (const offer of partOffers) {
      const recorded = Array.isArray(offer.de_activation?.strategies) ? offer.de_activation.strategies : [];
      for (const strategy of recorded) tried.add(strategy);
      // DE-2 always tried the plain part-number lookup first.
      if (offer.de_activation && !recorded.length) tried.add('part');
    }
    return {
      part,
      offers: partOffers,
      tried: [...tried],
      hasDeLink: deActiveParts.has(part),
      weight: partOffers.length
    };
  });
  // Parts with no German buy link at all come first, then highest yield.
  workParts.sort((a, b) => Number(a.hasDeLink) - Number(b.hasDeLink) || b.weight - a.weight || a.part.localeCompare(b.part));
  const selected = args.parts ? workParts.slice(0, args.parts) : workParts;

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
    parts_without_de_link: selected.filter(job => !job.hasDeLink).length,
    parts_processed: 0,
    candidates_processed: 0,
    new_active: 0,
    parts_with_first_de_link: 0,
    new_evidence: 0,
    needs_evidence: 0,
    rejected: 0,
    api_calls: 0,
    rate_limited: false,
    stopped_by_budget: false,
    strategy_hits: {},
    errors: []
  };

  let changed = new Map();
  let cursor = 0;
  let stop = false;

  const persist = () => {
    if (args.dryRun || changed.size === 0) return null;
    const result = saveEbayOfferStore(STORE_PATH, [...changed.values()], {
      campaignId: process.env.EBAY_EPN_CAMPAIGN_ID
    });
    changed = new Map();
    return { written: result.written, updated: result.updated, rejected: result.rejected, conflicts: result.conflicts };
  };

  async function worker(client) {
    while (!stop) {
      const index = cursor++;
      if (index >= selected.length) break;
      const job = selected[index];
      if (kpi.api_calls >= budget) { kpi.stopped_by_budget = true; break; }

      const representative = job.offers[0];
      const ladder = buildDeQueryLadder({
        partNumber: job.part,
        title: representative.title,
        gtin: job.offers.map(offer => offer.gtin).find(Boolean) || '',
        gtinValid: job.offers.some(offer => validGtin(offer.gtin)),
        triedStrategies: job.tried,
        maxQueries: args.maxQueries
      });
      kpi.parts_processed += 1;
      if (!ladder.length) {
        continue;
      }

      let activatedInPart = 0;
      for (const rung of ladder) {
        if (stop) break;
        if (kpi.api_calls >= budget) { kpi.stopped_by_budget = true; break; }
        const res = await client.searchPartSummariesForDelivery({
          partNumber: job.part,
          country: 'DE',
          marketplace: 'EBAY_DE',
          seller: 'ALL',
          query: rung.query,
          limit: 100
        });
        kpi.api_calls += 1;
        if (!res.success) {
          if (res.rate_limited) { kpi.rate_limited = true; stop = true; }
          kpi.errors.push({ part: job.part, strategy: rung.strategy, error: res.errors?.[0] || 'unknown' });
          continue;
        }
        const returnedIds = new Set(res.items.map(item => item.item_id));
        const evidence = buildDeBrowseDeliveryEvidence({
          marketplace: res.marketplace,
          filter: res.filter,
          httpStatus: res.http_status,
          applied: true,
          itemCount: res.total,
          query: res.query,
          endUserContext: res.end_user_context
        });
        for (let offerIndex = 0; offerIndex < job.offers.length; offerIndex += 1) {
          const offer = job.offers[offerIndex];
          if (offer.ships_to_de === true) continue;
          const evaluation = evaluateDeActivation(offer, { returnedItemIds: returnedIds, evidence });
          const strategies = [...new Set([...(offer.de_activation?.strategies || job.tried), rung.strategy])];
          const now = Date.now();
          let next = applyDeActivation(offer, evaluation, { evidence, batch: batchId, now });
          next.de_activation = { ...next.de_activation, strategies };
          if (evaluation.activatable) {
            kpi.new_active += 1;
            kpi.new_evidence += 1;
            kpi.strategy_hits[rung.strategy] = (kpi.strategy_hits[rung.strategy] || 0) + 1;
            if (!job.hasDeLink) { job.hasDeLink = true; kpi.parts_with_first_de_link += 1; }
            activatedInPart += 1;
          } else if (evaluation.status === DE_SHIPPING_STATUS.DOES_NOT_SHIP) {
            kpi.rejected += 1;
          }
          const key = offerKey(offer);
          const targetIndex = indexByKey.get(key);
          if (targetIndex != null) offers[targetIndex] = next;
          changed.set(key, next);
          job.offers[offerIndex] = next;
        }
        // Every candidate of this part is proven; no further rung needed.
        if (job.offers.every(offer => offer.ships_to_de === true)) break;
      }
      if (kpi.parts_processed % args.saveEvery === 0) persist();
      void activatedInPart;
    }
  }

  const startedAt = Date.now();
  await Promise.all(clients.map(client => worker(client)));
  const saved = persist();
  const durationMs = Date.now() - startedAt;
  const quotaAfter = await clients[0].getRateLimitQuota();

  const storedDoc = loadEbayOfferStore(STORE_PATH);
  const amazonRegistry = readJson(AMAZON_REGISTRY_PATH, { offers: [] });
  const database = readJson(DATABASE_PATH, {});
  const amazonActive = (amazonRegistry.offers || []).filter(offer => offer.status === 'ACTIVE');
  const storedEbayActive = storedDoc.offers.filter(offer => offer.status === 'ACTIVE');
  const activeOffers = [...amazonActive, ...storedEbayActive.map(offer => ({ ...offer, marketplace: String(offer.marketplace || '').toUpperCase() }))];
  const audit = auditOffersByMarket(activeOffers);
  const deConfirmed = activeOffers.filter(offer => evaluateMarketShipping(offer, 'DE').confirmed);
  const deNeedsEvidence = activeOffers.filter(offer => evaluateMarketShipping(offer, 'DE').status === MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE);
  const deParts = new Set(deConfirmed.map(offer => offer.part_number));

  const pilotModels = getDePublishedModels(database);
  const pilotParts = new Set();
  for (const model of pilotModels) {
    for (const section of PartCatalogResolver.getSectionsForModel(model, null, null, database)) {
      for (const part of (section.parts || [])) if (part?.part_number) pilotParts.add(part.part_number);
    }
  }

  const report = {
    schema_version: 1,
    phase: 'DE-2B',
    generated_at: new Date().toISOString(),
    batch: batchId,
    duration_seconds: Math.round(durationMs / 1000),
    dry_run: args.dryRun,
    policy: {
      delivery_destination_is_decisive: true,
      de_evidence_source: 'eBay Browse API filter=deliveryCountry:DE (HTTP 200)',
      query_strategies: ['part', 'gtin', 'stihl-part', 'title'],
      nl_evidence_reused_for_de: false,
      de_index_approved: process.env.DE_INDEX_APPROVED === 'true'
    },
    ebay_de: {
      candidates_pending_before: pendingByPart.size ? [...pendingByPart.values()].reduce((n, list) => n + list.length, 0) : 0,
      parts_selected: kpi.parts_selected,
      parts_without_de_link: kpi.parts_without_de_link,
      parts_processed: kpi.parts_processed,
      new_active: kpi.new_active,
      parts_with_first_de_link: kpi.parts_with_first_de_link,
      new_shipping_evidence: kpi.new_evidence,
      strategy_hits: kpi.strategy_hits,
      api_calls: kpi.api_calls,
      rate_limited: kpi.rate_limited,
      stopped_by_budget: kpi.stopped_by_budget,
      errors: kpi.errors.slice(0, 20),
      saved
    },
    totals: {
      active_nl: audit.NL.confirmed,
      active_de: audit.DE.confirmed,
      active_in_both_markets: audit.both,
      active_offers_total: activeOffers.length,
      parts_with_de_link: deParts.size,
      de_needs_evidence_offers: deNeedsEvidence.length,
      de_needs_evidence_parts: new Set(deNeedsEvidence.map(offer => offer.part_number)).size
    },
    german_pilot: {
      models: pilotModels.length,
      documented_parts: pilotParts.size,
      parts_with_de_link: [...pilotParts].filter(part => deParts.has(part)).length
    },
    quota: {
      before: quotaBefore.search_quota,
      after: quotaAfter.search_quota,
      remaining_before: remaining,
      browse_calls_this_batch: kpi.api_calls,
      budget
    },
    amazon_de: {
      authorization: {
        present: Boolean(process.env.AMAZON_CREATORS_API_KEY && process.env.AMAZON_CREATORS_API_SECRET),
        missing: ['AMAZON_CREATORS_API_KEY', 'AMAZON_CREATORS_API_SECRET'].filter(name => !process.env[name])
      },
      candidates: amazonActive.filter(offer => String(offer.marketplace).toUpperCase() === 'AMAZON.DE').length,
      new_active: 0
    }
  };

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    batch: batchId,
    dry_run: args.dryRun,
    ebay_de: report.ebay_de,
    totals: report.totals,
    pilot: report.german_pilot,
    quota: { before: report.quota.before, after: report.quota.after, budget }
  }, null, 2));
}

main().catch(error => {
  console.error('DE-2B enrichment failed:', error && error.stack ? error.stack : error);
  process.exit(1);
});
