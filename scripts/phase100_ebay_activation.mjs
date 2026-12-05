#!/usr/bin/env node
/**
 * scripts/phase100_ebay_activation.mjs
 *
 * Phase 100 — live eBay activation over the existing engine, with a resumable
 * per-part / per-marketplace / per-query ledger (EbayPlannedSearch).
 *
 * Unchanged building blocks: EbayBrowseApiClient,
 * EbayHighVolumeEngine.evaluateOffer(), EbayEvidenceRegistry and the
 * EbayOfferStore write route. Nothing but ACCEPT becomes ACTIVE and existing
 * ACTIVE offers are never removed.
 *
 * New in Phase 100:
 *  - every planned query per marketplace is recorded as DONE or OPEN, so a
 *    429 / timeout leaves exactly the unanswered queries open;
 *  - a part is only `researched` when both marketplaces answered their whole
 *    plan; NO_LISTING_FOUND is impossible otherwise;
 *  - a resume of the same batch runs only the OPEN queries (the ledger is kept
 *    in the checkpoint), and candidates found before the failure are published;
 *  - a 429 stops the run after persisting, so quota is never spent on a dead API.
 *
 * Usage:
 *   EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \
 *     --input output/phase100/batches/queue_40.json --batch-id queue_40 --live
 *   ...same command again to continue the batch...
 *   EBAY_ENABLED=true node scripts/phase100_ebay_activation.mjs \
 *     --input output/phase100/batches/retry_00.json --batch-id retry_00 --hints --live
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { saveEbayOfferStore, loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath, getEbayEvidenceRegistryPath } from '../src/affiliate/AffiliateStoragePaths.js';
import { AffiliateOfferResolver } from '../src/affiliate/AffiliateOfferResolver.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { ContainerMemoryGuard, MEMORY_GUARD_STATUS } from '../src/affiliate/ContainerMemoryGuard.js';
import { acquireAffiliateStoreLock, releaseAffiliateStoreLock } from '../src/affiliate/AffiliateStoreLock.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const readArg = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const INPUT = readArg('--input');
if (!INPUT) {
  console.error('ABORT: --input <batch file> is required');
  process.exit(1);
}
const OUT_DIR = path.resolve(ROOT, readArg('--out-dir', 'output/phase100'));
fs.mkdirSync(path.join(OUT_DIR, 'batches'), { recursive: true });
const BATCH_ID = readArg('--batch-id', path.basename(INPUT, '.json'));
const MAX_PARTS = Number(readArg('--max-parts', 40));
const TIME_BUDGET_MS = Number(readArg('--time-budget-ms', 280000));
const REQUIRE_LIVE = args.includes('--live');
const DRY_RUN = args.includes('--dry-run');
const USE_HINTS = args.includes('--hints');
const RESET = args.includes('--reset');
// Phase 101: bound the planned ladder (re-check runs) and ask the client to
// explain its pre-filter rejections. Both default off, so a normal run is
// unchanged.
const PLAN_QUERIES = Number(readArg('--plan-queries', 0));
const DIAGNOSTICS = args.includes('--diagnostics');
// Phase 107C: memory-safe production run on a 512 MiB Render Starter instance.
// The result file used to be rebuilt (full store reload + resolver) after every
// single part, which pushed RSS from ~348 MiB to ~461 MiB and got the process
// OOM-killed after 12 of 40 parts. The result is now written every N processed
// parts and always once on every stop, and a hard RSS budget stops the batch
// gracefully before the container limit is exceeded.
const MEMORY_BUDGET_MB = Math.max(128, Number(readArg('--memory-budget-mb', 400)));
const RESULT_EVERY_PARTS = Math.max(1, Number(readArg('--result-every-parts', 5)));
// Phase 108D: guard the *container* budget (web server + batch) instead of
// only the batch RSS. The 512 MiB Render Starter already uses ~348 MiB for the
// production web server, so a 400 MiB batch RSS was guaranteed to OOM.
const MEMORY_RESERVE_MB = Math.max(16, Number(readArg('--memory-reserve-mb', 64)));
const MIN_AVAILABLE_MEMORY_MB = Math.max(16, Number(readArg('--min-available-mb', 96)));
const CONTAINER_LIMIT_MB = Number(readArg('--container-limit-mb', 0)) > 0
  ? Number(readArg('--container-limit-mb'))
  : null;

process.env.EBAY_ENABLED = 'true';

const CAMPAIGN = process.env.EBAY_EPN_CAMPAIGN_ID || '';
const STORE = getEbayOfferStorePath();
const EVIDENCE = getEbayEvidenceRegistryPath();
const PROGRESS_FILE = path.join(OUT_DIR, 'batches', `${BATCH_ID}_progress.json`);
const RESULT_FILE = path.join(OUT_DIR, 'batches', `${BATCH_ID}_result.json`);
const LOCK_FILE = path.join(OUT_DIR, 'batches', `${BATCH_ID}.lock`);

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);
const memoryGuard = new ContainerMemoryGuard({
  reserveMb: MEMORY_RESERVE_MB,
  minAvailableMb: MIN_AVAILABLE_MEMORY_MB,
  processBudgetMb: MEMORY_BUDGET_MB,
  containerLimitMb: CONTAINER_LIMIT_MB
});
const writeJsonAtomic = (file, value) => {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
};
const countStore = doc => {
  const offers = Array.isArray(doc?.offers) ? doc.offers : [];
  const active = offers.filter(offer => offer.status === 'ACTIVE');
  return {
    offers_total: offers.length,
    active_total: active.length,
    active_nl: active.filter(offer => offer.marketplace === 'EBAY_NL').length,
    active_de: active.filter(offer => offer.marketplace === 'EBAY_DE').length
  };
};

// One batch at a time on the shared persistent disk: a second concurrent run
// over the same checkpoint would interleave writes and spend quota twice.
function acquireBatchLock() {
  if (RESET) {
    try { fs.unlinkSync(LOCK_FILE); } catch { /* no stale lock */ }
  } else if (fs.existsSync(LOCK_FILE)) {
    try {
      const holder = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
      const pid = Number(holder.pid);
      if (Number.isInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 0);
          console.error(JSON.stringify({
            activation_blocker: 'EBAY_BATCH_ALREADY_RUNNING',
            batch_id: BATCH_ID,
            lock: LOCK_FILE,
            holder_pid: pid
          }, null, 2));
          process.exit(5);
        } catch {
          // Stale lock of a stopped process: take it over.
        }
      }
    } catch {
      // Unreadable lock is treated as stale.
    }
  }
  fs.writeFileSync(LOCK_FILE, JSON.stringify({
    pid: process.pid,
    batch_id: BATCH_ID,
    started_at: new Date().toISOString()
  }), 'utf8');
}

function releaseBatchLock() {
  try {
    const holder = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
    if (Number(holder.pid) !== process.pid) return;
    fs.unlinkSync(LOCK_FILE);
  } catch { /* already gone */ }
}

acquireBatchLock();
process.on('exit', releaseBatchLock);

// Phase 108D: one global atomic lock per persistent store, so a different
// batch id can never rewrite the same ebay_offers.json concurrently.
let storeLock = null;
try {
  storeLock = acquireAffiliateStoreLock({
    storePath: STORE,
    kind: 'PHASE100_EBAY_ACTIVATION',
    batchId: BATCH_ID,
    reset: RESET
  });
} catch (error) {
  console.error(JSON.stringify({
    activation_blocker: error?.code || 'AFFILIATE_STORE_LOCK_FAILED',
    batch_id: BATCH_ID,
    holder: error?.holder || null,
    lock_path: error?.lock_path || null
  }, null, 2));
  process.exit(Number(error?.exitCode) || 5);
}
process.on('exit', () => {
  try { releaseAffiliateStoreLock({ lockPath: storeLock.lock_path }); } catch { /* already gone */ }
});

const apiClient = new EbayBrowseApiClient({});
const preflight = apiClient.preflight();
if (REQUIRE_LIVE && !preflight.ready) {
  console.error(JSON.stringify({ activation_blocker: 'EBAY_BROWSE_API_NOT_READY', preflight }, null, 2));
  process.exit(2);
}

const evidenceRegistry = new EbayEvidenceRegistry({ path: EVIDENCE });
const search = new EbayResumablePartSearch({
  apiClient,
  evidenceRegistry,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  enrich: true,
  maxEnrichments: 8,
  diagnostics: DIAGNOSTICS
});

const batch = JSON.parse(fs.readFileSync(path.resolve(ROOT, INPUT), 'utf8'));
const batchParts = Array.isArray(batch) ? batch : batch.parts || [];
const parts = batchParts.slice(0, MAX_PARTS);
// Completeness always refers to the whole batch file, never to the slice a
// bounded invocation processed: a `--max-parts` run cannot complete a batch.
const BATCH_TOTAL = batchParts.length;

const progress = (() => {
  if (!RESET && fs.existsSync(PROGRESS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8'));
      if (parsed && String(parsed.batch_id) === BATCH_ID) {
        parsed.ledgers = parsed.ledgers || {};
        parsed.per_part = parsed.per_part || [];
        parsed.unfinished_parts = parsed.unfinished_parts || [];
        return parsed;
      }
    } catch {
      // A corrupt checkpoint restarts the batch; the store keeps every offer
      // already written and those parts are skipped as ALREADY_ACTIVE.
    }
  }
  return {
    batch_id: BATCH_ID,
    started_at: new Date().toISOString(),
    processed_parts: [],
    ledgers: {},
    unfinished_parts: [],
    accepted_offers: [],
    needs_evidence_offers: [],
    rejected_offers: [],
    per_part: [],
    complete: false
  };
})();

const processed = new Set(progress.processed_parts);
const acceptedKeys = new Set(progress.accepted_offers.map(offer => `${offer.part_number}:${offer.marketplace}:${offer.item_id}`));
const reviewKeys = new Set(progress.needs_evidence_offers.map(offer => `${offer.part_number}:${offer.marketplace}:${offer.item_id}`));
const rejectedKeys = new Set(progress.rejected_offers.map(offer => `${offer.part_number}:${offer.marketplace}:${offer.item_id}`));

const storeBefore = loadEbayOfferStore(STORE);
const activeBefore = new Set(
  storeBefore.offers.filter(offer => offer.status === 'ACTIVE').map(offer => offer.part_number)
);
// Phase 108D: the report counts offers from this snapshot and from every save
// it already performed; it never reloads the whole store again.
let storeCountsAfter = countStore(storeBefore);
const offerKey = offer => `${offer.part_number}:${offer.marketplace}:${offer.item_id}`;
const storedKeys = new Set(storeBefore.offers.map(offerKey));
const persistedAcceptedKeys = new Set(progress.accepted_offers.map(offerKey).filter(key => storedKeys.has(key)));

const startedAt = Date.now();
let stoppedByBudget = false;
let stoppedByMemory = false;
let memoryStop = null;
let activationError = null;
let processedThisRun = 0;
let peakRssMb = rssMb();

const persistProgress = () => {
  progress.updated_at = new Date().toISOString();
  // Phase 108D: atomic checkpoint (tmp + rename), never a half-written file.
  writeJsonAtomic(PROGRESS_FILE, progress);
};

const writeInterimResult = () => {
  if (processedThisRun > 0 && processedThisRun % RESULT_EVERY_PARTS === 0) writeResult(false);
};

const saveAccepted = offers => {
  if (DRY_RUN || offers.length === 0) return;
  const saved = saveEbayOfferStore(STORE, offers, { campaignId: CAMPAIGN });
  if (saved.rejected > 0) activationError = `store_rejected_${saved.rejected}`;
  if (saved.doc) storeCountsAfter = countStore(saved.doc);
  for (const offer of offers) persistedAcceptedKeys.add(offerKey(offer));
};

const writeResult = (complete, options = {}) => {
  // Phase 108D: no second full store reload; offers were persisted above.
  const accepted = progress.accepted_offers.filter(offer => persistedAcceptedKeys.has(offerKey(offer)));
  const acceptedParts = [...new Set(accepted.map(offer => offer.part_number))];
  const perPart = progress.per_part;

  const resolverMisses = [];
  let resolverResolved = 0;
  const resolverSkipped = options.lightweight === true
    ? 'SKIPPED_MEMORY_BUDGET'
    : (acceptedParts.length === 0 ? 'SKIPPED_NO_ACCEPTED' : null);
  if (acceptedParts.length > 0 && options.lightweight !== true) {
    const resolver = new AffiliateOfferResolver({ ebayStorePath: STORE });
    for (const part of acceptedParts) {
      const offers = resolver.resolveOffers({ partNumber: part, partName: '' });
      const ebay = offers.filter(offer => offer.provider === 'ebay' && offer.link_type === 'DIRECT_EBAY_ITEM');
      if (ebay.length > 0) resolverResolved += 1;
      else resolverMisses.push(part);
    }
  }

  const finishedEntries = perPart.filter(entry => !entry.skipped && !entry.error && !entry.unfinished);
  const finishedParts = new Set(finishedEntries.map(entry => entry.part_number));
  const report = {
    phase: '100',
    batch_id: BATCH_ID,
    generated_at: new Date().toISOString(),
    complete,
    live_api: preflight.ready,
    dry_run: DRY_RUN,
    used_query_hints: USE_HINTS,
    query_mode: USE_HINTS ? 'alternatives' : 'exact',
    campaign_id_configured: /^\d+$/.test(CAMPAIGN),
    activation_blocker: preflight.ready ? activationError : 'EBAY_BROWSE_API_NOT_READY',
    preflight,
    store: {
      path: path.relative(ROOT, STORE).replace(/\\/g, '/'),
      offers_before: storeBefore.offers.length,
      offers_after: storeCountsAfter.offers_total,
      active_after: storeCountsAfter.active_total,
      after_source: 'INCREMENTAL_STORE_FORECAST'
    },
    metrics: {
      parts_in_batch: BATCH_TOTAL,
      parts_in_this_invocation: parts.length,
      parts_resolved: processed.size,
      parts_processed: finishedParts.size,
      parts_unfinished: new Set(progress.unfinished_parts.map(entry => entry.part_number)).size,
      parts_already_active: perPart.filter(entry => entry.skipped === 'ALREADY_ACTIVE').length,
      parts_errors: perPart.filter(entry => entry.error).length,
      new_active_offers: accepted.length,
      new_active_parts: acceptedParts.length,
      needs_evidence_candidates: progress.needs_evidence_offers.length,
      rejected_candidates: progress.rejected_offers.length,
      parts_with_no_listing: finishedEntries.filter(entry => entry.decision === 'NO_LISTING_FOUND').length,
      parts_listings_filtered_out: finishedEntries.filter(entry => entry.decision === 'LISTINGS_FILTERED_OUT').length,
      client_rejection_reasons: perPart.reduce((acc, entry) => {
        for (const [code, count] of Object.entries(entry.client_rejection_reasons || {})) {
          acc[code] = (acc[code] || 0) + count;
        }
        return acc;
      }, {}),
      planned_queries: perPart.reduce((sum, entry) => sum + (entry.planned_queries || 0), 0),
      open_queries: new Set(progress.unfinished_parts.map(entry => entry.part_number)).size === 0
        ? 0
        : Object.values(progress.ledgers).reduce((sum, ledger) => {
          if (ledger.complete) return sum;
          let open = 0;
          for (const state of Object.values(ledger.marketplaces || {})) {
            for (const query of state.planned_queries || []) if (query.status !== 'DONE') open += 1;
          }
          return sum + open;
        }, 0),
      resolver_resolved_new_parts: resolverResolved,
      resolver_misses: resolverMisses,
      remaining_parts: BATCH_TOTAL - processed.size,
      duration_ms: Date.now() - startedAt,
      resolver_check: resolverSkipped
    },
    quota: progress.quota || null,
    memory: {
      status: stoppedByMemory ? MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET : memoryGuard.summary().status,
      budget_mb: MEMORY_BUDGET_MB,
      peak_rss_mb: Math.max(peakRssMb, memoryGuard.summary().peak_process_rss_mb || 0),
      container_limit_mb: memoryStop?.container_limit_mb ?? memoryGuard.summary().container_limit_mb ?? null,
      container_usage_mb: memoryStop?.container_usage_mb ?? memoryGuard.summary().container_usage_mb ?? null,
      reserve_mb: MEMORY_RESERVE_MB,
      min_available_mb: MIN_AVAILABLE_MEMORY_MB,
      stopped_by_memory: stoppedByMemory,
      guard: memoryGuard.summary(),
      stop: memoryStop
    },
    accepted_offers: accepted.map(offer => ({
      part_number: offer.part_number,
      item_id: offer.item_id,
      marketplace: offer.marketplace,
      match_type: offer.match_type,
      title: offer.title,
      seller_name: offer.seller_name,
      item_price: offer.item_price,
      shipping_cost_nl: offer.shipping_cost_nl,
      currency: offer.currency,
      ships_to_nl: offer.ships_to_nl,
      shipping_status: offer.shipping_status,
      affiliate_url: offer.affiliate_url
    })),
    needs_evidence_offers: progress.needs_evidence_offers.map(offer => ({
      part_number: offer.part_number,
      item_id: offer.item_id,
      marketplace: offer.marketplace,
      title: offer.title,
      decision: offer.decision,
      reason_codes: offer.reason_codes,
      first_blocking_step: offer.first_blocking_step,
      evidence_gaps: offer.evidence_gaps
    })),
    rejected_offers: progress.rejected_offers.map(offer => ({
      part_number: offer.part_number,
      item_id: offer.item_id,
      marketplace: offer.marketplace,
      title: offer.title,
      primary_reason: offer.primary_reason,
      reason_codes: offer.reason_codes
    })),
    unfinished_parts: progress.unfinished_parts,
    per_part: perPart,
    evidence_registry: evidenceRegistry.summary()
  };

  writeJsonAtomic(RESULT_FILE, report);
  return report;
};

for (const entry of parts) {
  if (processed.size >= MAX_PARTS) break;
  const part = PartNormalizer.normalizePartNumber(entry.part_number);
  if (!part) continue;
  if (processed.has(part)) continue;
  const partMemory = memoryGuard.check('BEFORE_API_REQUEST');
  if (Number.isFinite(partMemory.process_rss_mb)) {
    peakRssMb = Math.max(peakRssMb, partMemory.process_rss_mb);
  }
  if (!partMemory.ok) {
    // Stop before the *container* limit is reached; the checkpoint keeps every
    // finished part and the batch resumes without spending more API calls.
    stoppedByMemory = true;
    memoryStop = partMemory;
    break;
  }
  if (Date.now() - startedAt > TIME_BUDGET_MS) {
    stoppedByBudget = true;
    break;
  }
  if (activeBefore.has(part)) {
    processed.add(part);
    progress.processed_parts = [...processed];
    progress.per_part.push({ part_number: part, skipped: 'ALREADY_ACTIVE' });
    persistProgress();
    continue;
  }

  let outcome;
  try {
    outcome = await search.searchPart({
      partNumber: part,
      knownPart: entry,
      extraQueries: USE_HINTS ? (entry.alternative_search_hints || []) : [],
      ledger: progress.ledgers[part] || null,
      mode: USE_HINTS ? 'alternatives' : 'exact',
      ...(PLAN_QUERIES > 0 ? { maxQueries: PLAN_QUERIES } : {})
    });
  } catch (error) {
    activationError = error.message;
    processed.add(part);
    progress.processed_parts = [...processed];
    progress.per_part.push({ part_number: part, error: error.message });
    persistProgress();
    writeResult(false);
    continue;
  }

  // The ledger is written before anything else: a crash after this line still
  // resumes with the exact set of answered and open queries.
  progress.ledgers[part] = outcome.ledger;
  const newActive = [];
  for (const offer of outcome.new_candidates.active) {
    const key = `${offer.part_number}:${offer.marketplace}:${offer.item_id}`;
    if (acceptedKeys.has(key)) continue;
    acceptedKeys.add(key);
    progress.accepted_offers.push(offer);
    newActive.push(offer);
  }
  for (const offer of outcome.new_candidates.review) {
    const key = `${offer.part_number}:${offer.marketplace}:${offer.item_id}`;
    if (reviewKeys.has(key)) continue;
    reviewKeys.add(key);
    progress.needs_evidence_offers.push(offer);
  }
  for (const offer of outcome.new_candidates.rejected) {
    const key = `${offer.part_number}:${offer.marketplace}:${offer.item_id}`;
    if (rejectedKeys.has(key)) continue;
    rejectedKeys.add(key);
    progress.rejected_offers.push(offer);
  }
  // Offers proven before an API failure are published immediately.
  saveAccepted(newActive);

  const blocking = {};
  for (const offer of outcome.candidates.review) {
    const step = offer.first_blocking_step || (offer.reason_codes || [])[0] || 'UNKNOWN';
    blocking[step] = (blocking[step] || 0) + 1;
  }
  for (const offer of outcome.candidates.rejected) {
    const step = offer.primary_reason || 'UNKNOWN';
    blocking[step] = (blocking[step] || 0) + 1;
  }

  const baseEntry = {
    part_number: part,
    part_name: entry.part_name || '',
    models: entry.models || [],
    gsc_priority_model: Boolean(entry.gsc_priority_model),
    gsc_priority_models: entry.gsc_priority_models || [],
    gsc_model_score: entry.gsc_model_score ?? null,
    has_amazon_direct_link: entry.has_amazon_direct_link ?? null,
    has_no_direct_link_anywhere: entry.has_no_direct_link_anywhere ?? (entry.has_amazon_direct_link === false),
    alternative_search_hints: USE_HINTS ? (entry.alternative_search_hints || []) : [],
    batch: BATCH_ID,
    query_mode: USE_HINTS ? 'alternatives' : 'exact',
    searched_marketplaces: Object.keys(outcome.ledger.marketplaces),
    planned_queries: outcome.summary.planned_queries,
    done_queries: outcome.summary.done_queries,
    open_queries: outcome.summary.open_queries,
    open_query_list: outcome.open_query_list,
    raw_results: outcome.summary.raw_results,
    client_passed: outcome.summary.client_passed,
    client_rejected: outcome.summary.client_rejected,
    api_calls: outcome.summary.api_calls,
    active: outcome.candidates.active.length,
    needs_evidence: outcome.candidates.review.length,
    rejected: outcome.candidates.rejected.length,
    evidence_enriched: outcome.summary.evidence_enriched,
    evidence_reused: outcome.summary.evidence_reused,
    client_rejection_reasons: outcome.client_rejection_reasons,
    rejected_items: (outcome.rejected_items || []).slice(0, 12),
    api_errors: outcome.errors.slice(0, 3),
    blocking_steps: blocking,
    first_blocking_step: Object.keys(blocking)[0] || null
  };

  if (outcome.unfinished) {
    // Not researched: the plan is not answered. No decision is recorded for this
    // attempt, and the part is never added to processed_parts.
    progress.unfinished_parts = progress.unfinished_parts.filter(item => item.part_number !== part);
    progress.unfinished_parts.push({
      part_number: part,
      batch: BATCH_ID,
      open_queries: outcome.summary.open_queries,
      open_query_list: outcome.open_query_list,
      api_errors: outcome.errors.slice(0, 3)
    });
    progress.per_part.push({
      ...baseEntry,
      unfinished: true,
      decision: 'UNFINISHED',
      reason_codes: []
    });
    persistProgress();
    const rateLimited = outcome.errors.some(error => /429|Too many requests/i.test(String(error)))
      || Object.keys(outcome.quota || {}).length > 0;
    if (rateLimited) {
      progress.rate_limited = true;
      progress.rate_limited_at = new Date().toISOString();
      progress.rate_limited_part = part;
      progress.rate_limited_reason = 'EBAY_RATE_LIMITED';
      progress.quota = outcome.quota;
      progress.last_api_errors = outcome.errors.slice(0, 3);
      persistProgress();
      writeResult(false);
      console.log(JSON.stringify({
        batch_id: BATCH_ID,
        stopped: 'EBAY_RATE_LIMITED',
        part,
        open_queries: outcome.summary.open_queries,
        quota: outcome.quota,
        api_errors: outcome.errors.slice(0, 3)
      }, null, 2));
      process.exit(3);
    }
    writeInterimResult();
    process.stdout.write(`  ${part}: UNFINISHED (open=${outcome.summary.open_queries}/${outcome.summary.planned_queries}, active=${outcome.candidates.active.length})\n`);
    continue;
  }

  progress.unfinished_parts = progress.unfinished_parts.filter(item => item.part_number !== part);
  progress.per_part.push({
    ...baseEntry,
    unfinished: false,
    decision: outcome.decision,
    reason_codes: [...new Set([
      ...outcome.candidates.review.flatMap(offer => offer.reason_codes || []),
      ...outcome.candidates.rejected.flatMap(offer => offer.reason_codes || [])
    ])]
  });
  processed.add(part);
  progress.processed_parts = [...processed];
  processedThisRun += 1;
  peakRssMb = Math.max(peakRssMb, rssMb());
  persistProgress();
  writeInterimResult();
  process.stdout.write(`  ${part}: ${outcome.decision} (active=${outcome.candidates.active.length}, review=${outcome.candidates.review.length}, reject=${outcome.candidates.rejected.length}, raw=${outcome.summary.raw_results})\n`);
}

const unsavedAccepted = progress.accepted_offers.filter(offer => !persistedAcceptedKeys.has(offerKey(offer)));
if (!DRY_RUN && unsavedAccepted.length > 0) {
  // Idempotent: the store merges by part + marketplace + item id.
  saveAccepted(unsavedAccepted);
}
evidenceRegistry.save(EVIDENCE);

  progress.complete = processed.size >= BATCH_TOTAL && !stoppedByBudget && !stoppedByMemory;
persistProgress();
const publishMemory = memoryGuard.check('BEFORE_RESULT_PUBLISH');
const report = writeResult(progress.complete, { lightweight: !publishMemory.ok });
  console.log(JSON.stringify({
    batch_id: BATCH_ID,
    complete: report.complete,
    processed_this_run: processedThisRun,
    stopped: stoppedByMemory
      ? MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET
      : (stoppedByBudget ? 'TIME_BUDGET' : null),
    memory_status: report.memory.status,
    memory_budget_mb: MEMORY_BUDGET_MB,
    container_limit_mb: report.memory.container_limit_mb,
    container_usage_mb: report.memory.container_usage_mb,
    peak_rss_mb: report.memory.peak_rss_mb,
    metrics: report.metrics,
    activation_blocker: report.activation_blocker
  }, null, 2));
  if (stoppedByMemory) process.exitCode = 4;
