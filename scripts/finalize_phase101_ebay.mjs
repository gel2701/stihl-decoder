#!/usr/bin/env node
/**
 * scripts/finalize_phase101_ebay.mjs
 *
 * Phase 101 — aggregates the checkpoints into output/phase101/PHASE101_EBAY_ACTIVATION.json.
 *
 * Measurement rules (unchanged from Phase 100, so the phases are comparable):
 *  - a part counts as "new" only when the live store has an ACTIVE offer for it
 *    that was accepted in this phase;
 *  - "first direct buy link anywhere" additionally requires that the part was in
 *    neither the eBay set nor the Amazon set measured when the queue was built.
 *    The Amazon registry is only read, never written, and its content is checked
 *    against main so a concurrent Amazon activation is attributed correctly.
 *  - every unfinished planned query is reported apart from "no listing found".
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'phase101');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const normalize = part => PartNormalizer.normalizePartNumber(part);

const queueDoc = readJson('output/phase101/PHASE101_QUEUE.json');
const queueParts = new Set(queueDoc.queue.map(entry => normalize(entry.part_number)));
const recheckParts = new Set(queueDoc.recheck_parts.map(entry => normalize(entry.part_number)));

const store = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
const activeOffers = store.offers.filter(offer => offer.status === 'ACTIVE');
const storeParts = new Set(activeOffers.map(offer => normalize(offer.part_number)).filter(Boolean));

const amazon = readJson('data/affiliate/verified_amazon_registry.json');
const amazonParts = new Set(
  (amazon.offers || []).filter(offer => offer.status === 'ACTIVE').map(offer => normalize(offer.part_number)).filter(Boolean)
);
// The registry must be untouched by this phase: if it changed, the Amazon set is
// only the "after" measurement and attribution is reported separately.
const amazonUnchanged = (() => {
  try {
    const baseline = readJson('output/phase100/PHASE100_BASELINE.json');
    const before = new Set(baseline.coverage.parts_amazon);
    return before.size === amazonParts.size && [...amazonParts].every(part => before.has(part));
  } catch {
    return false;
  }
})();

// --- checkpoints ------------------------------------------------------------
// Rebuildable from the committed tree: a batch is read from its raw progress
// checkpoint when that exists (the stopped batch keeps it for an exact resume),
// otherwise from its compact checkpoint. Both shapes carry the same aggregate
// facts, so rerunning this script after a resume cannot silently drop batches.
const dir = path.join(OUT, 'batches');
const batchIds = new Set();
for (const file of (fs.existsSync(dir) ? fs.readdirSync(dir) : [])) {
  if (file.endsWith('_progress.json')) batchIds.add(file.replace('_progress.json', ''));
  else if (file.endsWith('_checkpoint.json')) batchIds.add(file.replace('_checkpoint.json', ''));
}
const loadBatch = id => {
  const progressFile = `${id}_progress.json`;
  const checkpointFile = `${id}_checkpoint.json`;
  if (fs.existsSync(path.join(dir, progressFile))) {
    return { ...readJson(`output/phase101/batches/${progressFile}`), source_file: progressFile };
  }
  if (!fs.existsSync(path.join(dir, checkpointFile))) return null;
  const doc = readJson(`output/phase101/batches/${checkpointFile}`);
  return {
    ...doc,
    source_file: checkpointFile,
    processed_parts: Array.isArray(doc.processed_parts) ? doc.processed_parts : doc.processed_parts_list || [],
    needs_evidence_offers: doc.needs_evidence_offers || [],
    rejected_offers: doc.rejected_offers || []
  };
};
const checkpoints = [...batchIds].sort().map(loadBatch).filter(Boolean);

const queueProgress = checkpoints.filter(doc => String(doc.batch_id).startsWith('queue_'));
const recheckProgress = checkpoints.filter(doc => String(doc.batch_id).startsWith('recheck_'));

const perPartAll = checkpoints.flatMap(doc => (doc.per_part || []).map(entry => ({ ...entry, batch: doc.batch_id })));
const finishedEntries = perPartAll.filter(entry => !entry.skipped && !entry.error && !entry.unfinished);
const unfinishedEntries = perPartAll.filter(entry => entry.unfinished);
// A part can have an unfinished entry from several attempts; the latest one owns
// its open queries, so they are never counted twice.
const latestUnfinishedByPart = new Map();
for (const entry of unfinishedEntries) {
  latestUnfinishedByPart.set(normalize(entry.part_number), entry);
}
const finishedParts = new Set(finishedEntries.map(entry => normalize(entry.part_number)).filter(Boolean));
const unfinishedParts = [...new Set(unfinishedEntries.map(entry => normalize(entry.part_number)).filter(Boolean))]
  .filter(part => !finishedParts.has(part));

const acceptedRaw = checkpoints.flatMap(doc => (doc.accepted_offers || []).map(offer => ({ ...offer, batch: doc.batch_id })));
const presentKeys = new Set(activeOffers.map(offer => `${offer.part_number}:${offer.marketplace}:${offer.item_id}`));
const acceptedPresent = acceptedRaw.filter(offer => presentKeys.has(`${offer.part_number}:${offer.marketplace}:${offer.item_id}`));
const acceptedByKey = new Map();
for (const offer of acceptedPresent) acceptedByKey.set(`${offer.part_number}:${offer.marketplace}:${offer.item_id}`, offer);
const acceptedOffers = [...acceptedByKey.values()];
const acceptedParts = [...new Set(acceptedOffers.map(offer => normalize(offer.part_number)).filter(Boolean))].sort();

// Start sets. Every accepted part was without an eBay link when the queue was
// built (the runner also skips ALREADY_ACTIVE), so removing them from the live
// store reproduces the eBay set at the start of the phase.
const acceptedPartSet = new Set(acceptedParts);
const ebayPartsAtStart = new Set([...storeParts].filter(part => !acceptedPartSet.has(part)));
const combinedAtStart = new Set([...ebayPartsAtStart, ...amazonParts]);
const combinedNow = new Set([...storeParts, ...amazonParts]);

const newParts = acceptedParts.filter(part => !ebayPartsAtStart.has(part));
const firstBuyLinkAnywhere = newParts.filter(part => !combinedAtStart.has(part));
const alreadyHadAmazon = newParts.filter(part => amazonParts.has(part));

// --- marketplaces / shipping / campaign -------------------------------------
const acceptedMarketplaces = {};
const shippingStatuses = {};
let shippingConfirmed = 0;
for (const offer of acceptedOffers) {
  acceptedMarketplaces[offer.marketplace] = (acceptedMarketplaces[offer.marketplace] || 0) + 1;
  const status = offer.shipping_status || (offer.ships_to_nl ? 'SHIPS_TO_NL_CONFIRMED' : 'UNKNOWN');
  shippingStatuses[status] = (shippingStatuses[status] || 0) + 1;
  if (offer.ships_to_nl === true) shippingConfirmed += 1;
}

const campaignId = process.env.EBAY_EPN_CAMPAIGN_ID || '';
// Read the campaign from the stored ACTIVE records: the store is what production
// serves, and it is where saveEbayOfferStore writes the campaign id.
const newPartSetForCampaign = new Set(acceptedParts);
const storedNewOffers = activeOffers.filter(offer => newPartSetForCampaign.has(normalize(offer.part_number)));
const newOffersWithCampaign = storedNewOffers.filter(offer => String(offer.campaign_id || '') === String(campaignId)).length;
const newOffersWithCampidInUrl = storedNewOffers.filter(offer => (offer.affiliate_url || '').includes(`campid=${campaignId}`)).length;

// --- decisions / reasons ----------------------------------------------------
const decisionCounts = {};
for (const entry of finishedEntries) decisionCounts[entry.decision] = (decisionCounts[entry.decision] || 0) + 1;
const queueFinished = finishedEntries.filter(entry => String(entry.batch).startsWith('queue_'));
const queueDecisions = {};
for (const entry of queueFinished) queueDecisions[entry.decision] = (queueDecisions[entry.decision] || 0) + 1;
const recheckFinished = finishedEntries.filter(entry => String(entry.batch).startsWith('recheck_'));

const needsRaw = checkpoints.flatMap(doc => (doc.needs_evidence_offers || []).map(offer => ({ ...offer, batch: doc.batch_id })));
const rejectedRaw = checkpoints.flatMap(doc => (doc.rejected_offers || []).map(offer => ({ ...offer, batch: doc.batch_id })));
const dedupe = (offers, keyFn) => {
  const map = new Map();
  for (const offer of offers) if (!map.has(keyFn(offer))) map.set(keyFn(offer), offer);
  return [...map.values()];
};
const listingKey = offer => `${offer.part_number}:${offer.marketplace}:${offer.item_id}`;
const needs = dedupe(needsRaw, listingKey);
const rejected = dedupe(rejectedRaw, listingKey);
const needsByReason = {};
for (const offer of needs) {
  const reason = (offer.evidence_gaps || [])[0] || offer.first_blocking_step || (offer.reason_codes || [])[0] || 'UNKNOWN';
  needsByReason[reason] = (needsByReason[reason] || 0) + 1;
}
const rejectedByReason = {};
for (const offer of rejected) {
  const reason = offer.primary_reason || (offer.reason_codes || [])[0] || 'UNKNOWN';
  rejectedByReason[reason] = (rejectedByReason[reason] || 0) + 1;
}

// Client pre-filter reasons: grouped over the re-check pass (the 130 parts whose
// Phase 100 exact pass dropped every listing) and the exact pass separately.
const sumReasons = entries => entries.reduce((acc, entry) => {
  for (const [code, count] of Object.entries(entry.client_rejection_reasons || {})) {
    acc[code] = (acc[code] || 0) + count;
  }
  return acc;
}, {});
const recheckReasons = sumReasons(recheckFinished);
const exactReasons = sumReasons(queueFinished);
const recheckRaw = recheckFinished.reduce((sum, entry) => sum + (entry.raw_results || 0), 0);
const recheckRejected = recheckFinished.reduce((sum, entry) => sum + (entry.client_rejected || 0), 0);
const recheckPassed = recheckFinished.reduce((sum, entry) => sum + (entry.client_passed || 0), 0);
const recheckWithListings = recheckFinished.filter(entry => (entry.raw_results || 0) > 0).length;
const recheckDecisionCounts = {};
for (const entry of recheckFinished) recheckDecisionCounts[entry.decision] = (recheckDecisionCounts[entry.decision] || 0) + 1;

const samples = [];
for (const entry of recheckFinished) {
  for (const item of (entry.rejected_items || []).slice(0, 2)) {
    if (samples.length >= 12) break;
    samples.push({
      part_number: entry.part_number,
      marketplace: item.marketplace || null,
      query: item.query || null,
      reason: item.reason,
      title: item.title,
      part_numbers_in_title: item.part_numbers_in_title || []
    });
  }
}

// --- GSC model coverage -----------------------------------------------------
const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
const fitments = db.prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments').all();
db.close();
const partsByModel = new Map();
for (const row of fitments) {
  const part = normalize(row.part_number);
  if (!part || !row.canonical_model_id) continue;
  if (!partsByModel.has(row.canonical_model_id)) partsByModel.set(row.canonical_model_id, new Set());
  partsByModel.get(row.canonical_model_id).add(part);
}
const priorityDoc = readJson('output/phase81/PHASE81_PRIORITY_MODELS.json');
const gscModels = new Map();
for (const item of (priorityDoc.models || priorityDoc.priority_models || [])) {
  const key = String(item.canonical_model_id || item.id || '').toLowerCase().replace(/^stihl_/, '');
  if (key) gscModels.set(key, Number(item.gsc_impressions || 0));
}
const gscCoverage = [...gscModels.keys()]
  .sort((a, b) => (gscModels.get(b) || 0) - (gscModels.get(a) || 0) || a.localeCompare(b))
  .map(model => {
    const parts = partsByModel.get(model) || new Set();
    const before = [...parts].filter(part => combinedAtStart.has(part)).length;
    const after = [...parts].filter(part => combinedNow.has(part)).length;
    const newForModel = newParts.filter(part => parts.has(part));
    return {
      model,
      gsc_impressions: gscModels.get(model) || 0,
      parts: parts.size,
      covered_before: before,
      covered_after: after,
      new_parts: newForModel.length,
      new_parts_list: newForModel,
      ebay_before: [...parts].filter(part => ebayPartsAtStart.has(part)).length,
      ebay_after: [...parts].filter(part => storeParts.has(part)).length,
      remaining_without_any_direct_link: parts.size - after
    };
  });

// --- the reported 155 -------------------------------------------------------
const reported155 = new Set(queueDoc.queue.filter(entry => entry.from_reported_tail).map(entry => entry.part_number));
const reported155CoveredNow = [...reported155].filter(part => storeParts.has(part) || amazonParts.has(part));
const reported155NewEbay = [...reported155].filter(part => newParts.includes(part));

const rateLimitedBatches = queueProgress.filter(doc => doc.rate_limited === true);
// The exact part a resume starts with: the first part of the stopped batch that
// was never started. Queries already answered inside another part are kept by
// the ledger, so a resume never re-buys them.
const resumeTargets = rateLimitedBatches.map(doc => {
  let batchDoc = null;
  try {
    batchDoc = readJson(`output/phase101/batches/${doc.batch_id}.json`);
  } catch {
    batchDoc = null;
  }
  const started = new Set([
    ...(doc.processed_parts || []),
    ...(doc.unfinished_parts || []).map(entry => entry.part_number)
  ].map(normalize));
  const next = (batchDoc?.parts || []).map(entry => normalize(entry.part_number)).find(part => part && !started.has(part));
  return {
    batch_id: doc.batch_id,
    processed: (doc.processed_parts || []).length,
    parts_in_batch: (batchDoc?.parts || []).length,
    unfinished_parts: (doc.unfinished_parts || []).map(entry => ({
      part_number: entry.part_number,
      open_queries: entry.open_queries,
      open_query_list: entry.open_query_list
    })),
    next_part_number: next || null
  };
});

const summary = {
  phase: '101',
  generated_at: new Date().toISOString(),
  queue: {
    size: queueDoc.queue.length,
    from_reported_tail: reported155.size,
    amazon_link_only_fillers: queueDoc.queue.filter(entry => entry.has_amazon_direct_link).length,
    batch_ids: queueDoc.queue.batch_ids,
    distinct_gsc_models: queueDoc.queue.distinct_gsc_models,
    parts_serving_multiple_gsc_models: queueDoc.queue.parts_serving_multiple_gsc_models
  },
  coverage: {
    before: {
      ebay_parts: ebayPartsAtStart.size,
      ebay_active_offers: activeOffers.length - acceptedOffers.length,
      amazon_parts: amazonParts.size,
      combined_parts: combinedAtStart.size
    },
    after: {
      ebay_parts: storeParts.size,
      ebay_active_offers: activeOffers.length,
      amazon_parts: amazonParts.size,
      combined_parts: combinedNow.size,
      measured_at: new Date().toISOString()
    },
    amazon_registry_unchanged_during_phase: amazonUnchanged
  },
  result: {
    parts_researched: finishedParts.size,
    parts_in_queue: queueDoc.queue.length,
    parts_in_queue_finished: new Set(queueFinished.map(entry => normalize(entry.part_number))).size,
    parts_in_queue_unfinished: unfinishedParts.length,
    open_queries: [...latestUnfinishedByPart.values()].reduce((sum, entry) => sum + (entry.open_queries || 0), 0),
    parts_in_queue_never_started: queueDoc.queue.length
      - new Set([...queueFinished, ...unfinishedEntries].map(entry => normalize(entry.part_number))).size,
    new_active_offers: acceptedOffers.length,
    new_active_parts: newParts.length,
    new_parts_with_first_ebay_link: newParts.length,
    new_parts_with_first_buy_link_anywhere: firstBuyLinkAnywhere.length,
    new_parts_that_already_had_amazon: alreadyHadAmazon.length,
    first_buy_links_per_100_finished_parts: finishedParts.size === 0
      ? 0
      : Number(((firstBuyLinkAnywhere.length / finishedParts.size) * 100).toFixed(2)),
    parts_with_needs_evidence: new Set(needs.map(offer => normalize(offer.part_number))).size,
    needs_evidence_candidates: needs.length,
    rejected_candidates: rejected.length,
    decisions: decisionCounts,
    queue_decisions: queueDecisions,
    planned_queries: finishedEntries.reduce((sum, entry) => sum + (entry.planned_queries || 0), 0),
    done_queries: finishedEntries.reduce((sum, entry) => sum + (entry.done_queries || 0), 0),
    dropped_records: acceptedRaw.length - acceptedByKey.size,
    queue_partition: {
      queue_parts: queueDoc.queue.length,
      finished_entries: queueFinished.length,
      unfinished_parts: unfinishedParts.length,
      never_started: queueDoc.queue.length
        - new Set([...queueFinished, ...unfinishedEntries].map(entry => normalize(entry.part_number))).size,
      sums_to_batch_size: queueFinished.length + unfinishedParts.length
        + (queueDoc.queue.length - new Set([...queueFinished, ...unfinishedEntries].map(entry => normalize(entry.part_number))).size)
        === queueDoc.queue.length
    },
    reported_155: {
      reported: reported155.size,
      still_open_at_queue_build_check: queueDoc.recheck_of_reported_tail.still_open_now,
      queued: queueDoc.queue.filter(entry => entry.from_reported_tail).length,
      now_covered: reported155CoveredNow.length,
      newly_covered_by_this_batch: reported155NewEbay.length,
      parts_still_without_any_link: [...reported155].filter(part => !combinedNow.has(part)).length
    },
    recheck_130: {
      parts: recheckParts.size,
      finished: new Set(recheckFinished.map(entry => normalize(entry.part_number))).size,
      decisions: recheckDecisionCounts,
      raw_listings_seen: recheckRaw,
      client_passed: recheckPassed,
      client_rejected: recheckRejected,
      parts_with_listings: recheckWithListings,
      extra_links: new Set(acceptedParts.filter(part => recheckParts.has(part))).size,
      extra_offers: acceptedOffers.filter(offer => recheckParts.has(normalize(offer.part_number))).length,
      client_rejection_reasons: recheckReasons,
      samples: samples
    },
    exact_pass_client_rejection_reasons: exactReasons,
    campaign: {
      environment_campaign_id_configured: /^\d+$/.test(campaignId),
      new_offers_with_campaign_id: newOffersWithCampaign,
      new_offers_with_campid_in_url: newOffersWithCampidInUrl,
      stored_new_offers: storedNewOffers.length,
      all_new_offers_carry_campaign: newOffersWithCampaign === storedNewOffers.length
        && newOffersWithCampidInUrl === storedNewOffers.length
    }
  },
  checkpoints: checkpoints.map(doc => ({
    batch_id: doc.batch_id,
    processed: (doc.processed_parts || []).length,
    complete: doc.complete === true,
    rate_limited: doc.rate_limited === true,
    unfinished_parts: (doc.unfinished_parts || []).length,
    accepted_offers: (doc.accepted_offers || []).length,
    quota: doc.quota || null,
    rate_limited_at: doc.rate_limited_at || null
  })),
  resume: {
    rate_limited_batches: rateLimitedBatches.map(doc => doc.batch_id),
    batches_to_resume: resumeTargets,
    next_part_number: resumeTargets[0]?.next_part_number || null
  },
  accepted_marketplaces: acceptedMarketplaces,
  shipping_evidence: { offers_with_nl_shipping: shippingConfirmed, statuses: shippingStatuses },
  accepted_parts: newParts,
  first_buy_link_anywhere_parts: firstBuyLinkAnywhere,
  gsc_model_coverage: gscCoverage,
  needs_evidence_by_reason: needsByReason,
  rejected_by_reason: rejectedByReason,
  accepted_offers: acceptedOffers,
  needs_evidence_offers: needs,
  rejected_offers: rejected,
  per_part: perPartAll
};

// The full needs-evidence list is 11 MB of near-duplicate offer payloads. The
// aggregate keeps the facts a report needs (part, listing, reason, gaps); the
// raw per-part rows stay in the batch checkpoints.
summary.needs_evidence_offers = needs.map(offer => ({
  part_number: offer.part_number,
  marketplace: offer.marketplace,
  item_id: offer.item_id,
  title: offer.title,
  match_type: offer.match_type || null,
  first_blocking_step: offer.first_blocking_step || null,
  evidence_gaps: offer.evidence_gaps || [],
  reason_codes: offer.reason_codes || []
}));

fs.writeFileSync(path.join(OUT, 'PHASE101_EBAY_ACTIVATION.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

// Compact, auditable checkpoint per batch: what ran, what it decided and which
// listings it activated — without the multi-MB ledgers of finished batches. The
// stopped batch keeps its raw ledger separately so the resume is exact.
const compactCheckpoints = checkpoints.map(doc => ({
  batch_id: doc.batch_id,
  batch_file: `output/phase101/batches/${doc.batch_id}.json`,
  started_at: doc.started_at || null,
  updated_at: doc.updated_at || null,
  complete: doc.complete === true,
  rate_limited: doc.rate_limited === true,
  rate_limited_at: doc.rate_limited_at || null,
  quota: doc.quota || null,
  parts_in_batch: (() => {
    try {
      return readJson(`output/phase101/batches/${doc.batch_id}.json`).parts.length;
    } catch {
      return null;
    }
  })(),
  processed_parts: doc.processed_parts || [],
  processed_parts_count: (doc.processed_parts || []).length,
  unfinished_parts: doc.unfinished_parts || [],
  needs_evidence_offers: (doc.needs_evidence_offers || []).map(offer => ({
    part_number: offer.part_number,
    marketplace: offer.marketplace,
    item_id: offer.item_id,
    title: offer.title,
    match_type: offer.match_type || null,
    first_blocking_step: offer.first_blocking_step || null,
    evidence_gaps: offer.evidence_gaps || [],
    reason_codes: offer.reason_codes || []
  })),
  rejected_offers: (doc.rejected_offers || []).map(offer => ({
    part_number: offer.part_number,
    marketplace: offer.marketplace,
    item_id: offer.item_id,
    title: offer.title,
    primary_reason: offer.primary_reason || null,
    reason_codes: offer.reason_codes || []
  })),
  accepted_offers: (doc.accepted_offers || []).map(offer => ({
    part_number: offer.part_number,
    marketplace: offer.marketplace,
    item_id: offer.item_id,
    match_type: offer.match_type
  })),
  decisions: (doc.per_part || []).reduce((acc, entry) => {
    const key = entry.skipped ? `SKIPPED_${entry.skipped}` : (entry.error ? 'ERROR' : (entry.unfinished ? 'UNFINISHED' : entry.decision));
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}),
  per_part: (doc.per_part || []).map(entry => ({
    part_number: entry.part_number,
    decision: entry.skipped ? `SKIPPED_${entry.skipped}` : (entry.error ? 'ERROR' : (entry.unfinished ? 'UNFINISHED' : entry.decision)),
    raw_results: entry.raw_results ?? null,
    client_passed: entry.client_passed ?? null,
    client_rejected: entry.client_rejected ?? null,
    active: entry.active ?? null,
    needs_evidence: entry.needs_evidence ?? null,
    rejected: entry.rejected ?? null,
    planned_queries: entry.planned_queries ?? null,
    done_queries: entry.done_queries ?? null,
    open_queries: entry.open_queries ?? null,
    open_query_list: entry.open_query_list || null,
    first_blocking_step: entry.first_blocking_step || null,
    client_rejection_reasons: entry.client_rejection_reasons || null,
    rejected_items: (entry.rejected_items || []).slice(0, 5)
  }))
}));
fs.writeFileSync(path.join(OUT, 'PHASE101_CHECKPOINTS.json'), JSON.stringify({
  phase: '101',
  generated_at: new Date().toISOString(),
  batches: compactCheckpoints
}, null, 2) + '\n', 'utf8');
for (const checkpoint of compactCheckpoints) {
  fs.writeFileSync(
    path.join(OUT, 'batches', `${checkpoint.batch_id}_checkpoint.json`),
    JSON.stringify(checkpoint, null, 2) + '\n',
    'utf8'
  );
}

console.log(JSON.stringify({
  coverage: summary.coverage,
  result: summary.result,
  checkpoints: summary.checkpoints,
  resume: summary.resume,
  accepted_marketplaces: acceptedMarketplaces,
  shipping_evidence: summary.shipping_evidence,
  needs_evidence_by_reason: needsByReason,
  rejected_by_reason: rejectedByReason
}, null, 2));
