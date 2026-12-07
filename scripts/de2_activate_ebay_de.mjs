#!/usr/bin/env node
/**
 * scripts/de2_activate_ebay_de.mjs
 *
 * Phase DE-2 — German activation batch for the existing eBay.de candidates.
 *
 * The candidates were already adjudicated by the Dutch pipeline (ACCEPT, exact
 * MPN or corroborated part number, valid EPN campaign URL). The only missing
 * fact is German delivery eligibility. This batch proves it with the official
 * Browse `deliveryCountry:DE` filter on EBAY_DE and writes `ships_to_de` plus
 * its evidence onto the offer, leaving every Dutch fact untouched.
 *
 * Guarantees:
 *  - One API call per part number (not per offer), reused when DE evidence is
 *    still fresh, so a candidate is never re-checked without new information.
 *  - Quota-aware: a live quota probe sets the budget and a 429 stops the batch
 *    immediately; nothing is retried blindly.
 *  - Resumable: every processed part is saved, and the report records exactly
 *    what was reused, proven, left as NEEDS_EVIDENCE or rejected.
 *
 * Usage:
 *   EBAY_ENABLED=true node scripts/de2_activate_ebay_de.mjs [options]
 *
 * Options:
 *   --dry-run             prove and report, never write the store
 *   --force               re-check DE evidence even when it is still fresh
 *   --parts=N             process at most N part numbers
 *   --budget=N            hard cap on Browse calls (default: live quota - 150)
 *   --concurrency=N       parallel Browse workers (default 3)
 *   --save-every=N        persist every N processed parts (default 150)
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
  isDeEvidenceFresh,
  DE_SHIPPING_STATUS,
  DE_ACTIVATION_REASONS
} from '../src/affiliate/DeMarketActivation.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getDePublishedModels } from '../src/i18n/dePublication.js';
import {
  auditOffersByMarket,
  evaluateMarketShipping,
  MARKET_SHIPPING_STATUS,
  getMarketCampaignConfig
} from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const STORE_PATH = process.env.EBAY_OFFER_STORE_PATH || getEbayOfferStorePath();
const REPORT_PATH = path.join(rootDir, 'data/affiliate/de2_activation_report.json');
const DE1_REPORT_PATH = path.join(rootDir, 'data/affiliate/de1_market_report.json');
const AMAZON_REGISTRY_PATH = path.join(rootDir, 'data/affiliate/verified_amazon_registry.json');
const DATABASE_PATH = path.join(rootDir, 'data/stihl_database.json');

const REATTEMPT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

function readArgs(argv) {
  const args = {
    dryRun: false,
    force: false,
    parts: null,
    budget: null,
    concurrency: 3,
    saveEvery: 150
  };
  for (const raw of argv) {
    if (raw === '--dry-run') args.dryRun = true;
    else if (raw === '--force') args.force = true;
    else {
      const match = /^--([a-z-]+)=(\d+)$/.exec(raw);
      if (!match) continue;
      const value = Number(match[2]);
      if (!Number.isFinite(value) || value <= 0) continue;
      if (match[1] === 'parts') args.parts = value;
      if (match[1] === 'budget') args.budget = value;
      if (match[1] === 'concurrency') args.concurrency = Math.max(1, Math.min(6, value));
      if (match[1] === 'save-every') args.saveEvery = value;
    }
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

function needsFreshCheck(offer, now, force) {
  if (force) return true;
  const proven = offer.ships_to_de === true && isDeEvidenceFresh(offer.shipping_evidence_de, now);
  if (proven) return false;
  const lastAttempt = Date.parse(offer.de_activation?.last_attempt_at || '');
  if (Number.isFinite(lastAttempt) && (now - lastAttempt) < REATTEMPT_COOLDOWN_MS) return false;
  return true;
}

async function main() {
  const args = readArgs(process.argv.slice(2));
  const now = Date.now();
  const batchId = `de2-${new Date(now).toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;

  if (process.env.EBAY_ENABLED !== 'true') {
    console.error('EBAY_ENABLED=true is required: the German proof uses the official eBay Browse API.');
    process.exit(2);
  }

  const doc = loadEbayOfferStore(STORE_PATH);
  const offers = doc.offers;
  const indexByKey = new Map();
  offers.forEach((offer, index) => indexByKey.set(offerKey(offer), index));

  const deOffersByPart = new Map();
  for (const offer of offers) {
    if (String(offer.marketplace || '').toUpperCase() !== 'EBAY_DE') continue;
    if (!offer.part_number) continue;
    if (!deOffersByPart.has(offer.part_number)) deOffersByPart.set(offer.part_number, []);
    deOffersByPart.get(offer.part_number).push(offer);
  }

  const dePartNumbersBefore = new Set(
    offers
      .filter(offer => offer.ships_to_de === true && offer.shipping_evidence_de?.confirmed === true)
      .map(offer => offer.part_number)
  );

  // Candidates whose only missing fact is German delivery.
  const reusable = [];
  const workParts = [];
  for (const [part, partOffers] of deOffersByPart) {
    const pending = partOffers.filter(offer => needsFreshCheck(offer, now, args.force));
    reusable.push(...partOffers.filter(offer => !pending.includes(offer)));
    if (!pending.length) continue;
    workParts.push({ part, offers: pending, weight: pending.length });
  }
  // Highest-yield parts first: one proof activates every candidate of that part.
  workParts.sort((a, b) => b.weight - a.weight || a.part.localeCompare(b.part));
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
  const autoBudget = remaining == null ? 300 : Math.max(0, remaining - 150);
  const budget = Math.min(args.budget ?? autoBudget, selected.length);

  const kpi = {
    parts_selected: selected.length,
    parts_processed: 0,
    candidates_processed: 0,
    new_active: 0,
    parts_with_first_de_link: 0,
    reused_evidence: reusable.length,
    new_evidence: 0,
    needs_evidence: 0,
    rejected: 0,
    api_calls: 0,
    rate_limited: false,
    stopped_by_budget: false,
    errors: []
  };

  let changed = new Map();
  let cursor = 0;
  let stop = false;

  const persist = () => {
    if (args.dryRun || changed.size === 0) return { written: 0 };
    const result = saveEbayOfferStore(STORE_PATH, [...changed.values()], {
      campaignId: process.env.EBAY_EPN_CAMPAIGN_ID
    });
    changed = new Map();
    return result;
  };

  async function worker(client) {
    while (!stop) {
      const index = cursor++;
      if (index >= budget) {
        kpi.stopped_by_budget = true;
        break;
      }
      const job = selected[index];
      if (!job) break;
      const res = await client.searchPartSummariesForDelivery({
        partNumber: job.part,
        country: 'DE',
        marketplace: 'EBAY_DE',
        seller: 'ALL',
        limit: 100
      });
      kpi.api_calls += 1;
      kpi.parts_processed += 1;
      if (!res.success) {
        if (res.rate_limited) {
          kpi.rate_limited = true;
          stop = true;
        }
        kpi.errors.push({ part: job.part, error: res.errors?.[0] || 'unknown' });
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
      for (const offer of job.offers) {
        kpi.candidates_processed += 1;
        const evaluation = evaluateDeActivation(offer, { returnedItemIds: returnedIds, evidence });
        const next = applyDeActivation(offer, evaluation, { evidence, batch: batchId });
        if (evaluation.activatable) {
          kpi.new_active += 1;
          kpi.new_evidence += 1;
          if (!dePartNumbersBefore.has(offer.part_number)) {
            dePartNumbersBefore.add(offer.part_number);
            kpi.parts_with_first_de_link += 1;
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
      if (kpi.parts_processed % args.saveEvery === 0) persist();
    }
  }

  const startedAt = Date.now();
  await Promise.all(clients.map(client => worker(client)));
  const saved = persist();
  const durationMs = Date.now() - startedAt;

  const quotaAfter = await clients[0].getRateLimitQuota();

  // ---- Reporting (always from what is on disk after this run) ----
  const storedDoc = loadEbayOfferStore(STORE_PATH);
  const amazonRegistry = readJson(AMAZON_REGISTRY_PATH, { offers: [] });
  const database = readJson(DATABASE_PATH, {});
  const amazonActive = (amazonRegistry.offers || []).filter(offer => offer.status === 'ACTIVE');
  const storedEbayActive = storedDoc.offers.filter(offer => offer.status === 'ACTIVE');
  const activeOffers = [
    ...amazonActive,
    ...storedEbayActive.map(offer => ({
      ...offer,
      marketplace: String(offer.marketplace || '').toUpperCase()
    }))
  ];
  const audit = auditOffersByMarket(activeOffers);

  const deConfirmed = activeOffers.filter(offer => evaluateMarketShipping(offer, 'DE').confirmed);
  const deNeedsEvidence = activeOffers.filter(
    offer => evaluateMarketShipping(offer, 'DE').status === MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE
  );
  const dePartsWithLink = new Set(deConfirmed.map(offer => offer.part_number));
  const bothMarkets = audit.both;

  const deEbayActive = storedEbayActive.filter(offer => String(offer.marketplace).toUpperCase() === 'EBAY_DE');
  const amazonDeActive = amazonActive.filter(offer => String(offer.marketplace).toUpperCase() === 'AMAZON.DE');

  const pilotModels = getDePublishedModels(database);
  const pilotParts = new Set();
  for (const model of pilotModels) {
    const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
    for (const section of sections) {
      for (const part of (section.parts || [])) {
        if (part?.part_number) pilotParts.add(part.part_number);
      }
    }
  }
  const pilotPartsWithDeLink = [...pilotParts].filter(part => dePartsWithLink.has(part)).length;

  const baseline = readJson(DE1_REPORT_PATH, null);
  const campaignConfig = getMarketCampaignConfig();

  const report = {
    schema_version: 1,
    phase: 'DE-2',
    generated_at: new Date().toISOString(),
    batch: batchId,
    duration_seconds: Math.round(durationMs / 1000),
    dry_run: args.dryRun,
    policy: {
      delivery_destination_is_decisive: true,
      de_evidence_source: 'eBay Browse API filter=deliveryCountry:DE (HTTP 200)',
      nl_evidence_reused_for_de: false,
      invented_confirmations: false,
      de_index_approved: process.env.DE_INDEX_APPROVED === 'true'
    },
    amazon_de: {
      candidates_processed: 0,
      new_active: 0,
      parts_with_first_de_link: 0,
      existing_evidence_reused: 0,
      new_shipping_evidence: 0,
      needs_evidence: amazonDeActive.length,
      rejected: 0,
      blocked_reason: 'Geen geautoriseerde Amazon-product-/verzend-API (Creators API) in deze omgeving; bestaande Amazon.de-records bevatten uitsluitend NL-bezorgbewijs. Geen bewijs verzonnen.'
    },
    ebay_de: {
      candidates_processed: kpi.candidates_processed,
      new_active: kpi.new_active,
      parts_with_first_de_link: kpi.parts_with_first_de_link,
      existing_evidence_reused: kpi.reused_evidence,
      new_shipping_evidence: kpi.new_evidence,
      needs_evidence: kpi.needs_evidence,
      rejected: kpi.rejected,
      parts_selected: kpi.parts_selected,
      parts_processed: kpi.parts_processed,
      api_calls: kpi.api_calls,
      rate_limited: kpi.rate_limited,
      stopped_by_budget: kpi.stopped_by_budget,
      errors: kpi.errors.slice(0, 20),
      saved: args.dryRun ? null : saved
    },
    totals: {
      active_nl: audit.NL.confirmed,
      active_de: audit.DE.confirmed,
      active_in_both_markets: bothMarkets,
      active_offers_total: activeOffers.length,
      parts_with_de_link: dePartsWithLink.size,
      net_new_buyable_parts_de: dePartsWithLink.size - (baseline?.offers?.parts_with_first_direct_de_link ?? 0),
      de_needs_evidence_offers: deNeedsEvidence.length,
      de_needs_evidence_parts: new Set(deNeedsEvidence.map(offer => offer.part_number)).size
    },
    german_pilot: {
      models: pilotModels.length,
      documented_parts: pilotParts.size,
      parts_with_de_link: pilotPartsWithDeLink
    },
    quota: {
      before: quotaBefore.search_quota,
      after: quotaAfter.search_quota,
      browse_calls_this_batch: kpi.api_calls,
      budget,
      remaining_before: remaining
    },
    affiliate: {
      ebay_campaign_id: campaignConfig.ebay?.campaignId || process.env.EBAY_EPN_CAMPAIGN_ID || null,
      ebay_de_rotation: campaignConfig.ebay?.rotationId || null,
      amazon_de_tag: campaignConfig.amazon?.de?.tag || null
    },
    baseline: baseline
      ? {
          generated_at: baseline.generated_at,
          active_de: baseline.offers?.de_confirmed ?? null,
          parts_with_de_link: baseline.offers?.parts_with_first_direct_de_link ?? null,
          de_needs_evidence_offers: baseline.de_candidates_needing_evidence?.offers ?? null
        }
      : null,
    reasons_for_remaining_blockers: [
      'Amazon.de: geen geautoriseerde API-toegang tot leveringsinformatie in deze omgeving.',
      'eBay.de: alleen kandidaten die de deliveryCountry:DE-filter niet teruggeeft blijven NEEDS_EVIDENCE (listing niet beschikbaar voor DE of uitverkocht).'
    ]
  };

  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify({
    batch: batchId,
    dry_run: args.dryRun,
    duration_seconds: report.duration_seconds,
    ebay_de: report.ebay_de,
    totals: report.totals,
    pilot: report.german_pilot,
    quota: { before: report.quota.before, after: report.quota.after, budget }
  }, null, 2));
}

main().catch(error => {
  console.error('DE-2 activation failed:', error && error.stack ? error.stack : error);
  process.exit(1);
});
