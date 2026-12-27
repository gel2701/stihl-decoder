#!/usr/bin/env node
/**
 * HANDLEIDINGEN-5 — targeted live eBay acquisition for proven maintenance
 * parts that production cannot yet buy in every market.
 *
 * Reuses the existing pipeline only:
 *  - production buyable snapshot to pick the missing NL/DE routes;
 *  - EbayBrowseApiClient (explicit marketplace + deliveryCountry per query);
 *  - EbayResumablePartSearch with fresh resumable checkpoints;
 *  - EbayHighVolumeEngine + EbayEvidenceRegistry for identity/shipping proof;
 *  - saveEbayOfferStoreStreaming for the add-only run store.
 *
 * No candidate is published here. Import is a separate, production-first step.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { createPartLedger, EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import {
  loadProductionDeliveryMarkets,
  loadProductionMarketplaces
} from '../src/affiliate/MeasuredOfferImporter.js';

const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const outDir = path.resolve(projectRoot, argValue('out-dir', 'output/handleidingen-5/ebay'));
const reserveCalls = Math.max(0, Number(argValue('reserve', '400')) || 400);
const maxCalls = Math.max(1, Number(argValue('max-calls', '220')) || 220);
const maxEnrichments = Math.max(0, Math.min(3, Number(argValue('max-enrich', '2')) || 0));
const onlyParts = String(argValue('only', '')).split(',').map(v => v.replace(/[^0-9]/g, '')).filter(Boolean);

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const liveCheckpointDir = path.join(outDir, 'live_checkpoints');
const runStorePath = path.join(outDir, 'run_store_search.json');
const evidencePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json');
fs.mkdirSync(liveCheckpointDir, { recursive: true });

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const formatted = (part) => `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`;
const offerCoversMissingMarket = (offer, missingMarkets) => {
  const covers = (market) => {
    if (market === 'de') {
      return offer.ships_to_de === true && offer.shipping_evidence_de?.confirmed === true;
    }
    if (market === 'nl') {
      return offer.ships_to_nl === true && offer.shipping_evidence?.confirmed === true;
    }
    return false;
  };
  return missingMarkets.some(covers);
};

const maintenance = readJson(path.join(projectRoot, 'data', 'maintenance_commerce.json'));
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'));
const catalogByPart = new Map((catalog.parts || []).map((p) => [norm(p.part_number), p]));

// Build the complete set of proven maintenance parts and their proven model
// compatibility straight from the published maintenance dataset.
const provenParts = new Map();
for (const [slug, model] of Object.entries(maintenance.models || {})) {
  for (const item of model.items || []) {
    for (const part of item.parts || []) {
      const key = norm(part.part_number);
      if (!key) continue;
      if (!provenParts.has(key)) {
        provenParts.set(key, {
          part_number: key,
          models: new Set(),
          model_names: new Set(),
          nl_names: new Set(),
          de_names: new Set(),
          labels: new Set(),
          official_models: new Map()
        });
      }
      const entry = provenParts.get(key);
      entry.models.add(slug);
      if (model.model_name) entry.model_names.add(model.model_name);
      if (part.part_name) entry.nl_names.add(part.part_name);
      if (part.part_name_de) entry.de_names.add(part.part_name_de);
      for (const label of [part.part_name, part.part_name_de, part.section_name]) if (label) entry.labels.add(label);
      // Official STIHL manual evidence for this exact part-model relation. Only
      // records tied to a document and page in the maintenance dataset qualify.
      if (model.model_name && item.manual?.document_id && item.manual?.page_url && item.manual?.page != null) {
        if (!entry.official_models.has(model.model_name)) {
          entry.official_models.set(model.model_name, {
            model: model.model_name,
            document_id: item.manual.document_id,
            revision: item.manual.revision || null,
            date: item.manual.date || null,
            page: item.manual.page,
            url: item.manual.page_url,
            basis: part.match_basis || null
          });
        }
      }
    }
  }
}

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, {
  signal: AbortSignal.timeout(30000)
});
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before_acquisition.json'), snapshot);
const deliveryMarkets = loadProductionDeliveryMarkets(snapshot);
const marketplacesByPart = loadProductionMarketplaces(snapshot);

// HANDLEIDINGEN-5 search hints. The first query of each part is always the
// exact formatted STIHL part number; these hints target the official pack size
// or the proven model + part type without inventing alternative identities.
const EXTRA_QUERY = {
  '00004007026': 'Stihl ZK C 10 40er Pack',
  '00004007027': 'Stihl ZK H 10 10er Pack',
  '00004007028': 'Stihl ZK H 10 40er Pack',
  '00004007029': 'Stihl ZK C 14 10er Pack',
  '00004007030': 'Stihl ZK C 14 40er Pack',
  '48127106062': 'Stihl HSE 71 Messer Set 700 mm',
  '36100020039': 'Stihl 61 PMM3 HT 135',
  '11421404401': 'Stihl MS 462 Luftfilter',
  '42381404401': 'Stihl TS 420 Luftfilter',
  '30030006817': 'Stihl Rollomatic E 18 Zoll 3003 000 6817'
};

const targets = [];
for (const [part, info] of provenParts.entries()) {
  const markets = deliveryMarkets.get(part) || new Set();
  const hasNl = markets.has('nl');
  const hasDe = markets.has('de');
  if (hasNl && hasDe) continue;
  const priority = (!hasNl && !hasDe) ? 1 : (hasNl !== hasDe ? 2 : 3);
  const missing = [!hasNl ? 'nl' : null, !hasDe ? 'de' : null].filter(Boolean);
  // Zero-buy parts get all four marketplace/delivery combinations; a one-market
  // part only searches the missing delivery country on both eBay marketplaces.
  const searchTargets = missing.length === 2
    ? [
      { marketplace: 'EBAY_NL', deliveryCountry: 'NL', ledgerKey: 'EBAY_NL:NL' },
      { marketplace: 'EBAY_NL', deliveryCountry: 'DE', ledgerKey: 'EBAY_NL:DE' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'NL', ledgerKey: 'EBAY_DE:NL' }
    ]
    : [
      ...(missing.includes('de') ? [
        { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' },
        { marketplace: 'EBAY_NL', deliveryCountry: 'DE', ledgerKey: 'EBAY_NL:DE' }
      ] : []),
      ...(missing.includes('nl') ? [
        { marketplace: 'EBAY_NL', deliveryCountry: 'NL', ledgerKey: 'EBAY_NL:NL' },
        { marketplace: 'EBAY_DE', deliveryCountry: 'NL', ledgerKey: 'EBAY_DE:NL' }
      ] : [])
    ];
  targets.push({
    part_number: part,
    priority,
    production_delivery_markets: [...markets].sort(),
    production_marketplaces: [...(marketplacesByPart.get(part) || new Set())].sort(),
    missing_markets: missing,
    model_count: info.models.size,
    models: [...info.models].sort(),
    model_names: [...info.model_names].sort(),
    catalog_name: catalogByPart.get(part)?.part_name || catalogByPart.get(part)?.part_name_normalized || [...info.nl_names][0] || '',
    catalog_name_de: catalogByPart.get(part)?.part_name_de || [...info.de_names][0] || '',
    official_manual_models: [...info.official_models.values()],
    search_targets: searchTargets,
    plan: [formatted(part), EXTRA_QUERY[part]].filter(Boolean)
  });
}
targets.sort((a, b) => a.priority - b.priority || b.model_count - a.model_count || a.part_number.localeCompare(b.part_number));
const selectedTargets = onlyParts.length > 0
  ? targets.filter(t => onlyParts.includes(t.part_number))
  : targets;
writeJson(path.join(outDir, 'targets.json'), {
  schema_version: 'handleidingen-5-maintenance-targets-v1',
  generated_at: new Date().toISOString(),
  production_commit: snapshot.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  proven_parts_total: provenParts.size,
  missing_route_parts: targets.length,
  selected_count: selectedTargets.length,
  targets: selectedTargets
});

if (selectedTargets.length === 0) {
  console.log('No missing maintenance routes found.');
  process.exit(0);
}

const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
const evidenceRegistry = new EbayEvidenceRegistry({ path: evidencePath });
const engine = new EbayHighVolumeEngine({
  apiClient,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: true,
  maxEnrichments,
  evidenceRegistry
});

const quotaBefore = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_before_acquisition.json'), quotaBefore);
const quotaRemaining = quotaBefore.search_quota?.remaining ?? null;
const quotaBudget = quotaRemaining == null || quotaBefore.blocked === true ? 0 : Math.max(0, quotaRemaining - reserveCalls);
const callBudget = Math.min(maxCalls, quotaBudget);
const startHttp = { ...apiClient.httpRequests };
const startTime = new Date().toISOString();
const callsUsed = () => ((apiClient.httpRequests.search || 0) - (startHttp.search || 0))
  + ((apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0))
  + ((apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0));

const partResults = [];
let processed = 0;
let resumedCount = 0;
let stopReason = null;
for (const target of selectedTargets) {
  const part = target.part_number;
  const existingPath = path.join(liveCheckpointDir, `${part}.json`);
  const existingCheckpoint = readJson(existingPath);
  if (existingCheckpoint && existingCheckpoint.complete === true) {
    const activeCandidates = (existingCheckpoint.candidates?.active || [])
      .filter((offer) => offerCoversMissingMarket(offer, target.missing_markets || []))
      .map((offer) => ({
        ...offer,
        part_number: part,
        marketplace: offer.marketplace || offer.marketplaceId || null,
        marketplaceId: offer.marketplace || offer.marketplaceId || null,
        decision: 'ACCEPT',
        status: 'ACTIVE',
        source: 'HANDLEIDINGEN5_LIVE_CHECKPOINT'
      }));
    if (activeCandidates.length > 0) {
      saveEbayOfferStoreStreaming(runStorePath, activeCandidates, { campaignId: CAMPAIGN });
    }
    resumedCount += 1;
    partResults.push({
      part_number: part,
      priority: target.priority,
      missing_markets: target.missing_markets,
      status: existingCheckpoint.decision || null,
      complete: true,
      resumed: true,
      api_calls: 0,
      active_candidates: activeCandidates,
      review_candidates: (existingCheckpoint.candidates?.review || []).map((offer) => ({
        item_id: offer.item_id,
        marketplace: offer.marketplace || offer.marketplaceId || null,
        title: offer.title || '',
        match_type: offer.match_type || null,
        reason_codes: offer.reason_codes || [],
        evidence_gaps: offer.evidence_gaps || []
      })),
      rejected_count: (existingCheckpoint.candidates?.rejected || []).length,
      errors: []
    });
    console.log(`[handleidingen-5] part=${part} priority=${target.priority} decision=${existingCheckpoint.decision} active=${activeCandidates.length} resumed=1`);
    continue;
  }
  const estimatedSearchCalls = target.search_targets.length * target.plan.length;
  if (callsUsed() + estimatedSearchCalls > callBudget) {
    stopReason = callBudget <= 0 ? 'QUOTA_RESERVE_REACHED' : 'CALL_CAP_REACHED';
    partResults.push({ part_number: part, priority: target.priority, status: 'DEFERRED_BUDGET', api_calls: 0 });
    break;
  }
  const knownPart = {
    part_number: part,
    description: target.catalog_name,
    category: '',
    models: target.model_names.length ? target.model_names : target.models,
    official_manual_models: (target.official_manual_models || []).map(entry => entry.model),
    official_manual_evidence: target.official_manual_models || []
  };
  // Resume an incomplete checkpoint with its existing query/candidate ledger so
  // already answered queries and collected candidates are not discarded.
  const canResumeLedger = existingCheckpoint && existingCheckpoint.complete !== true
    && (existingCheckpoint.part_number === part || existingCheckpoint.part === part)
    && existingCheckpoint.marketplaces;
  const ledger = canResumeLedger
    ? existingCheckpoint
    : createPartLedger(part, { targets: target.search_targets, plan: target.plan });
  const search = new EbayResumablePartSearch({
    apiClient,
    evidenceRegistry,
    marketplaces: ['EBAY_NL', 'EBAY_DE'],
    searchTargets: target.search_targets,
    evaluateBothMarkets: true,
    enrich: true,
    maxEnrichments,
    engine
  });
  const httpBeforePart = { ...apiClient.httpRequests };
  let result;
  try {
    result = await search.searchPart({
      partNumber: part,
      knownPart,
      ledger,
      mode: 'exact',
      maxQueries: target.plan.length
    });
  } catch (error) {
    partResults.push({ part_number: part, priority: target.priority, status: 'ERROR', error: error.message, api_calls: 0 });
    console.error(`[handleidingen-5] ${part} ERROR ${error.message}`);
    continue;
  }
  const searchCalls = (apiClient.httpRequests.search || 0) - (httpBeforePart.search || 0);
  const getItemCalls = ((apiClient.httpRequests.get_item || 0) - (httpBeforePart.get_item || 0))
    + ((apiClient.httpRequests.get_items || 0) - (httpBeforePart.get_items || 0));
  const totalCalls = searchCalls + getItemCalls;
  const now = new Date().toISOString();
  const updatedCheckpoint = {
    ...ledger,
    ...result.ledger,
    priority: target.priority,
    catalog_name: target.catalog_name,
    missing_markets: target.missing_markets,
    models: target.models,
    model_names: target.model_names,
    status: result.ledger.complete ? 'COMPLETED_LIVE' : 'PARTIAL_LIVE',
    complete: result.ledger.complete === true,
    decision: result.decision || null,
    handleidingen5_live_updated_at: now,
    handleidingen5_live: {
      timestamp: now,
      api_calls_this_attempt: Number(result.summary?.api_calls || 0),
      search_calls: searchCalls,
      get_item_calls: getItemCalls,
      total_calls: totalCalls,
      raw_results: result.summary?.raw_results ?? 0,
      client_passed: result.summary?.client_passed ?? 0,
      client_rejected: result.summary?.client_rejected ?? 0,
      evidence_enriched: result.summary?.evidence_enriched ?? 0,
      evidence_reused: result.summary?.evidence_reused ?? 0,
      errors: result.errors || []
    }
  };
  writeJson(path.join(liveCheckpointDir, `${part}.json`), updatedCheckpoint);
  evidenceRegistry.save();

  const activeCandidates = (updatedCheckpoint.candidates?.active || [])
    .filter((offer) => offerCoversMissingMarket(offer, target.missing_markets || []))
    .map((offer) => ({
      ...offer,
      part_number: part,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      marketplaceId: offer.marketplace || offer.marketplaceId || null,
      decision: 'ACCEPT',
      status: 'ACTIVE',
      source: 'HANDLEIDINGEN5_LIVE_CHECKPOINT'
    }));
  if (activeCandidates.length > 0) {
    saveEbayOfferStoreStreaming(runStorePath, activeCandidates, { campaignId: CAMPAIGN });
  }
  const review = (result.candidates?.review || []).map((offer) => ({
    item_id: offer.item_id,
    marketplace: offer.marketplace || offer.marketplaceId || null,
    title: offer.title || '',
    match_type: offer.match_type || null,
    first_blocking_step: offer.first_blocking_step || null,
    reason_codes: offer.reason_codes || [],
    evidence_gaps: offer.evidence_gaps || [],
    shipping_nl_decision: offer.shipping_nl_decision || null,
    shipping_de_decision: offer.shipping_de_decision || null,
    enrichment: offer.enrichment || null
  }));
  partResults.push({
    part_number: part,
    priority: target.priority,
    missing_markets: target.missing_markets,
    status: result.decision || null,
    complete: updatedCheckpoint.complete,
    api_calls: totalCalls,
    search_calls: searchCalls,
    get_item_calls: getItemCalls,
    raw_results: result.summary?.raw_results ?? 0,
    evidence_enriched: result.summary?.evidence_enriched ?? 0,
    evidence_reused: result.summary?.evidence_reused ?? 0,
    active_candidates: activeCandidates,
    review_candidates: review,
    rejected_count: (result.candidates?.rejected || []).length,
    errors: result.errors || []
  });
  processed += 1;
  console.log(`[handleidingen-5] part=${part} priority=${target.priority} missing=${target.missing_markets.join('+')} decision=${result.decision} active=${activeCandidates.length} review=${review.length} rejected=${(result.candidates?.rejected || []).length} calls=${totalCalls} used=${callsUsed()}`);
}

const quotaAfter = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_after_acquisition.json'), quotaAfter);
const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
const output = {
  schema_version: 'handleidingen-5-live-acquisition-v1',
  generated_at: new Date().toISOString(),
  started_at: startTime,
  campaign_id: CAMPAIGN,
  production_snapshot_generated_at: snapshot.generatedAt || null,
  calls_this_invocation: {
    search: (apiClient.httpRequests.search || 0) - (startHttp.search || 0),
    get_item: (apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0),
    get_items: (apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0),
    total: callsUsed()
  },
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  reserve_calls: reserveCalls,
  max_calls: maxCalls,
  selected_count: selectedTargets.length,
  parts_processed: processed,
  parts_resumed: resumedCount,
  stopped_reason: stopReason,
  run_store: {
    path: path.relative(projectRoot, runStorePath),
    active_offers: runStoreSummary.active,
    active_parts: runStoreSummary.activeParts.size
  },
  parts: partResults
};
writeJson(path.join(outDir, 'ebay_acquisition.json'), output);
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'ebay_acquisition.json')),
  calls_this_invocation: output.calls_this_invocation,
  quota_remaining_before: quotaRemaining,
  quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
  parts_processed: processed,
  run_store: output.run_store,
  decisions: partResults.reduce((acc, row) => {
    const key = row.status || 'UNKNOWN';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}),
  active_parts: partResults.filter(r => (r.active_candidates || []).length > 0).map(r => ({
    part_number: r.part_number,
    active: r.active_candidates.map(o => ({ marketplace: o.marketplace, item_id: o.item_id, title: o.title, match_type: o.match_type, ships_to_nl: o.ships_to_nl, ships_to_de: o.ships_to_de }))
  }))
}, null, 2));
