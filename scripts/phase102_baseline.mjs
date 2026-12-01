#!/usr/bin/env node
/**
 * scripts/phase102_baseline.mjs
 *
 * Phase 102 — zero measurement, taken before any live eBay call.
 *
 * Deliberately read-only: it records what production and the affiliate stores
 * look like at the start of this phase, keeps phase 101's own zero measurement
 * next to it (never overwriting it), and sizes the three groups this phase works
 * on:
 *
 *   1. the queue_59 remainder (1 part with 5 open queries + 9 never started),
 *   2. targeted re-attempts: parts whose phase-101 candidates were title-only
 *      but where the cached eBay item evidence now carries the part number as
 *      the listing's manufacturer code (MPN),
 *   3. a new GSC selection: parts never researched in 96–101 that still have no
 *      buy link on eBay or Amazon.
 *
 * GSC scope is recorded explicitly: the newest data in this checkout is the
 * Search Console addendum measured 2026-10-13..2026-11-09 per exact landing
 * page (11 pages) plus the 25 priority models of phase 81, of which only 9
 * carry measured impressions. There is no part-number-level GSC export, so part
 * demand is the measured demand of the parts page of the models a part fits.
 *
 * Output: output/phase102/PHASE102_BASELINE.json
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'phase102');
fs.mkdirSync(OUT, { recursive: true });

const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const normalize = value => PartNormalizer.normalizePartNumber(value);
const asSet = values => new Set([...values].map(normalize).filter(Boolean));
const sha256 = rel => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');

// --- phase 101 zero measurement (preserved, never recomputed) --------------
const phase101 = readJson('output/phase101/PHASE101_EBAY_ACTIVATION.json');

// --- live affiliate coverage ---------------------------------------------
const store = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
const activeOffers = store.offers.filter(offer => offer.status === 'ACTIVE');
const ebayParts = asSet(activeOffers.map(offer => offer.part_number));
const byMarketplace = {};
for (const offer of activeOffers) {
  byMarketplace[offer.marketplace] = (byMarketplace[offer.marketplace] || 0) + 1;
}
const amazonDoc = readJson('data/affiliate/verified_amazon_registry.json');
const amazonParts = asSet((amazonDoc.offers || []).filter(offer => offer.status === 'ACTIVE').map(offer => offer.part_number));
const combinedParts = new Set([...ebayParts, ...amazonParts]);

// --- queue_59 remainder ---------------------------------------------------
const queue59Progress = readJson('output/phase101/batches/queue_59_progress.json');
const queue59Batch = readJson('output/phase101/batches/queue_59.json');
const queue59Processed = new Set(queue59Progress.processed_parts.map(normalize));
const queue59Pending = queue59Batch.parts
  .map(entry => normalize(entry.part_number))
  .filter(part => !queue59Processed.has(part));
const queue59OpenQueries = (queue59Progress.unfinished_parts || []).reduce(
  (sum, entry) => sum + (entry.open_queries || 0),
  0
);

// --- the 75 parts phase 101 left without any buy link ---------------------
const phase101Queue = readJson('output/phase101/PHASE101_QUEUE.json');
const reportedTailParts = phase101Queue.queue
  .filter(entry => entry.from_reported_tail)
  .map(entry => normalize(entry.part_number));
const reportedTailStillWithoutLink = reportedTailParts.filter(part => !combinedParts.has(part));

// --- GSC scope ------------------------------------------------------------
const priorityDoc = readJson('output/phase81/PHASE81_PRIORITY_MODELS.json');
const priorityModels = priorityDoc.models || [];
const measuredModels = priorityModels.filter(model => Number(model.gsc_impressions) > 0).map(model => model.fitment_id || model.canonical_model_id);
const unmeasuredModels = priorityModels.filter(model => !(Number(model.gsc_impressions) > 0)).map(model => model.fitment_id || model.canonical_model_id);
const gsc = {
  newest_available_source: 'output/phase81/PHASE81_PRIORITY_MODELS.json + output/phase77d/PHASE77D_LIVE_GSC_ADDENDUM.md',
  snapshot_generated_at: priorityDoc.generated_at,
  measurement_period: '2026-10-13..2026-11-09 (definitieve Search Console-data, 28 dagen)',
  granularity_available: 'exacte landingspagina per model (/…/onderdelen/), geen query- of onderdeelnummerniveau',
  priority_models: priorityModels.length,
  measured_models: measuredModels,
  measured_model_count: measuredModels.length,
  unmeasured_models: unmeasuredModels,
  unmeasured_model_count: unmeasuredModels.length,
  part_number_level_gsc_queries_available: false,
  limitation:
    'Geen GSC-export op onderdeelnummer- of queryniveau in deze checkout; de rangschikking gebruikt de gemeten vraag van de onderdelenpagina van de modellen waarop een onderdeel past, en de prioriteitsscore voor de 16 modellen zonder meting.'
};

// --- catalog + fitments ---------------------------------------------------
const catalogDoc = readJson('data/parts_catalog.json');
const catalogList = Array.isArray(catalogDoc) ? catalogDoc : catalogDoc.parts || [];
const catalogName = new Map();
for (const entry of catalogList) {
  const part = normalize(entry.part_number);
  if (part) catalogName.set(part, entry.part_name || entry.part_name_normalized || '');
}
const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
const fitments = db.prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments').all();
db.close();
const modelsByPart = new Map();
for (const row of fitments) {
  const part = normalize(row.part_number);
  if (!part) continue;
  if (!modelsByPart.has(part)) modelsByPart.set(part, new Set());
  modelsByPart.get(part).add(row.canonical_model_id);
}
const gscModelMap = new Map();
for (const model of priorityModels) {
  const key = String(model.fitment_id || model.canonical_model_id || '').toLowerCase().replace(/^stihl_/, '');
  if (key) {
    gscModelMap.set(key, {
      impressions: Number(model.gsc_impressions || 0),
      clicks: Number(model.gsc_clicks || 0),
      priority_score: Number(model.priority_score || 0)
    });
  }
}

// --- parts already researched in phases 96..101 ---------------------------
function researchedFrom(phases) {
  const parts = new Set();
  for (const phase of phases) {
    const number = phase.replace('phase', '');
    let doc;
    try {
      doc = readJson(`output/${phase}/PHASE${number}_EBAY_ACTIVATION.json`);
    } catch {
      continue;
    }
    for (const entry of doc.per_part || []) {
      if (entry.unfinished || entry.error || entry.skipped) continue;
      const part = normalize(entry.part_number);
      if (part) parts.add(part);
    }
  }
  return parts;
}
const researched = researchedFrom(['phase96', 'phase97', 'phase98', 'phase99', 'phase100', 'phase101']);
// Researching a part replaces an earlier verdict, so a part researched again in
// phase 101 is still "researched"; the set is only used to keep the new
// selection to parts no phase has looked at.
for (const part of queue59Processed) researched.add(part);

// --- targeted re-attempts: cached listing evidence now carries the MPN -----
const evidence = readJson('data/affiliate/ebay_evidence_registry.json');
const items = evidence.items || {};
const mpnMatchByPart = new Map();
for (const item of Object.values(items)) {
  const marketplaces = new Set();
  const mpns = new Set();
  for (const raw of [item.mpn, ...(item.mpns || [])]) {
    for (const token of String(raw || '').split(/[\s,;/]+/)) {
      const normalized = normalize(token);
      if (normalized) mpns.add(normalized);
    }
  }
  for (const part of mpns) {
    if (!catalogName.has(part)) continue;
    if (ebayParts.has(part)) continue;
    const entry = mpnMatchByPart.get(part) || { part_number: part, items: [], marketplaces: [] };
    if (!entry.items.some(existing => existing.item_id === item.item_id)) {
      entry.items.push({
        item_id: item.item_id,
        marketplace: item.marketplace,
        title: String(item.title || '').slice(0, 160),
        mpn: item.mpn || null,
        brand: item.brand || null
      });
      if (item.marketplace && !entry.marketplaces.includes(item.marketplace)) entry.marketplaces.push(item.marketplace);
    }
    mpnMatchByPart.set(part, entry);
  }
}

// Parts whose phase-101 candidates were title-only and where such MPN evidence
// now exists: exactly the "manufacturer code / new usable evidence" reopens.
const phase101NeedsEvidenceParts = new Set(
  (phase101.needs_evidence_offers || []).map(offer => normalize(offer.part_number)).filter(Boolean)
);
const targetedPool = [...mpnMatchByPart.values()]
  // A reopen needs a reason that did not exist when the part was researched:
  // the cached item evidence now carries the part number as the listing's own
  // manufacturer code. Title-only matches stay insufficient on their own.
  .filter(entry => researched.has(entry.part_number))
  .filter(entry => !combinedParts.has(entry.part_number))
  .filter(entry => [...(modelsByPart.get(entry.part_number) || [])].some(model => gscModelMap.has(model)))
  .map(entry => {
    const models = [...(modelsByPart.get(entry.part_number) || [])];
    const gscModels = models.filter(model => gscModelMap.has(model));
    return {
      ...entry,
      part_name: catalogName.get(entry.part_number) || '',
      gsc_priority_models: gscModels,
      gsc_impressions: gscModels.reduce((max, model) => Math.max(max, gscModelMap.get(model)?.impressions || 0), 0),
      gsc_priority_score: gscModels.reduce((max, model) => Math.max(max, gscModelMap.get(model)?.priority_score || 0), 0),
      gsc_clicks: gscModels.reduce((sum, model) => sum + (gscModelMap.get(model)?.clicks || 0), 0),
      reopen_reason: phase101NeedsEvidenceParts.has(entry.part_number)
        ? 'LISTING_MPN_EVIDENCE_NOW_AVAILABLE'
        : 'MANUFACTURER_CODE_EVIDENCE_AVAILABLE'
    };
  })
  .sort((a, b) => b.gsc_impressions - a.gsc_impressions || b.gsc_priority_score - a.gsc_priority_score || b.gsc_clicks - a.gsc_clicks || a.part_number.localeCompare(b.part_number));

// --- new selection: never researched, no buy link on either platform ------
const newPool = [];
for (const [part, name] of catalogName) {
  if (ebayParts.has(part) || amazonParts.has(part)) continue;
  if (researched.has(part)) continue;
  const models = [...(modelsByPart.get(part) || [])];
  const gscModels = models.filter(model => gscModelMap.has(model));
  if (gscModels.length === 0) continue;
  newPool.push({
    part_number: part,
    part_name: name,
    models,
    model_count: models.length,
    gsc_priority_models: gscModels,
    gsc_model_count: gscModels.length,
    gsc_impressions: gscModels.reduce((max, model) => Math.max(max, gscModelMap.get(model)?.impressions || 0), 0),
    gsc_priority_score: gscModels.reduce((max, model) => Math.max(max, gscModelMap.get(model)?.priority_score || 0), 0),
    gsc_clicks: gscModels.reduce((sum, model) => sum + (gscModelMap.get(model)?.clicks || 0), 0),
    has_amazon_direct_link: false,
    has_ebay_direct_link: false
  });
}
newPool.sort((a, b) =>
  b.gsc_impressions - a.gsc_impressions
  || b.gsc_priority_score - a.gsc_priority_score
  || b.gsc_clicks - a.gsc_clicks
  || b.gsc_model_count - a.gsc_model_count
  || b.model_count - a.model_count
  || a.part_number.localeCompare(b.part_number)
);

const baseline = {
  phase: '102',
  generated_at: new Date().toISOString(),
  read_only: true,
  phase101_nulmeting: {
    source: 'output/phase101/PHASE101_EBAY_ACTIVATION.json',
    generated_at: phase101.generated_at,
    coverage_before: phase101.coverage.before,
    coverage_after: phase101.coverage.after,
    reported_155: phase101.result.reported_155,
    recheck_130: {
      parts: phase101.result.recheck_130.parts_researched,
      listings: phase101.result.recheck_130.listings_seen,
      client_rejected: phase101.result.recheck_130.client_rejected,
      extra_links: phase101.result.recheck_130.extra_links
    },
    notes: 'Onveranderd bewaard; fase 102 schrijft hier niets in.'
  },
  phase102_before: {
    measured_at: new Date().toISOString(),
    ebay_active_offers: activeOffers.length,
    ebay_parts: ebayParts.size,
    ebay_active_offers_by_marketplace: byMarketplace,
    amazon_parts: amazonParts.size,
    combined_parts: combinedParts.size,
    store_sha256: sha256('data/affiliate/ebay_offers.json'),
    amazon_registry_sha256: sha256('data/affiliate/verified_amazon_registry.json')
  },
  queue_59_remainder: {
    batch_size: queue59Batch.parts.length,
    processed: queue59Processed.size,
    pending: queue59Pending.length,
    pending_parts: queue59Pending,
    open_queries: queue59OpenQueries,
    unfinished_parts: queue59Progress.unfinished_parts || [],
    rate_limited_at: queue59Progress.rate_limited_at || null
  },
  reported_75: {
    phase101_reported_tail_without_any_link: phase101.result.reported_155.parts_still_without_any_link,
    rebuilt_tail_parts: reportedTailParts.length,
    still_without_any_link_now: reportedTailStillWithoutLink.length,
    parts: reportedTailStillWithoutLink
  },
  gsc,
  targeted_reattempts: {
    pool: targetedPool.length,
    rule: 'phase-101 kandidaat was titel-only (LISTING_MPN ontbrak) en de gecachte eBay-itemevidence bevat nu het onderdeelnummer als fabrikantcode (MPN); geen titel-only match',
    parts: targetedPool
  },
  new_selection: {
    pool: newPool.length,
    rule: 'nooit onderzocht in fase 96–101, geen eBay- en geen Amazon-kooplink, past op minstens één GSC-prioriteitsmodel',
    distinct_gsc_models: new Set(newPool.flatMap(entry => entry.gsc_priority_models)).size,
    parts: newPool.slice(0, 200)
  }
};

fs.writeFileSync(path.join(OUT, 'PHASE102_BASELINE.json'), JSON.stringify(baseline, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({
  before: baseline.phase102_before,
  queue_59: {
    processed: baseline.queue_59_remainder.processed,
    pending: baseline.queue_59_remainder.pending,
    open_queries: baseline.queue_59_remainder.open_queries
  },
  reported_75: {
    rebuilt: baseline.reported_75.rebuilt_tail_parts,
    still_without_any_link_now: baseline.reported_75.still_without_any_link_now
  },
  gsc: {
    measurement_period: gsc.measurement_period,
    measured_models: gsc.measured_model_count,
    unmeasured_models: gsc.unmeasured_model_count
  },
  targeted_pool: baseline.targeted_reattempts.pool,
  new_pool: baseline.new_selection.pool,
  new_pool_gsc_models: baseline.new_selection.distinct_gsc_models
}, null, 2));
