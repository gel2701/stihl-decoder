#!/usr/bin/env node
/**
 * scripts/phase101_build_queue.mjs
 *
 * Phase 101 — the remaining GSC priority parts without a direct buy link.
 *
 * Two lists are produced:
 *
 *  1. The queue (batch ids queue_50 …): first the parts that Phase 100 reported
 *     as "no direct buy link anywhere" (its ranked tail after the 400 it
 *     processed), re-checked against the live eBay store, the live Amazon
 *     registry and the valid checkpoints. Only the ones that are still open are
 *     queued first; the rest of the 400 is filled with uncovered parts on GSC
 *     priority models, parts with an Amazon link only last.
 *
 *  2. The re-check list (batch ids recheck_00 …): the Phase 100 parts whose exact
 *     pass returned listings but where the Browse client rejected every single
 *     one before evaluateOffer(). Those are searched again with the same engine
 *     and a shortened exact plan so the filter reasons can be recorded and any
 *     listing that is valid now can still be activated.
 *
 * Reconstruction is deliberately done with the Phase 100 inputs (baseline
 * coverage + the 96–99 checkpoints) so the reported 155 can be verified part by
 * part instead of trusted as a number.
 *
 * Output:
 *  - output/phase101/PHASE101_QUEUE.json
 *  - output/phase101/batches/queue_50.json … queue_59.json
 *  - output/phase101/batches/recheck_00.json … recheck_03.json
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
fs.mkdirSync(path.join(OUT, 'batches'), { recursive: true });

const args = process.argv.slice(2);
const readArg = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const BATCH_SIZE = Number(readArg('--batch-size', 40));
const QUEUE_LIMIT = Number(readArg('--limit', 400));
const START_NUMBER = Number(readArg('--start-number', 50));

const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const normalize = part => PartNormalizer.normalizePartNumber(part);
const asSet = values => new Set([...values].map(normalize).filter(Boolean));

// --- GSC priority models ----------------------------------------------------
const priorityDoc = readJson('output/phase81/PHASE81_PRIORITY_MODELS.json');
const gscModels = new Map();
for (const item of (priorityDoc.models || priorityDoc.priority_models || [])) {
  const key = String(item.canonical_model_id || item.id || item.fitment_id || '')
    .toLowerCase()
    .replace(/^stihl_/, '');
  if (!key) continue;
  gscModels.set(key, {
    model_name: item.model_name || key,
    impressions: Number(item.gsc_impressions || 0),
    clicks: Number(item.gsc_clicks || 0),
    priority_score: Number(item.priority_score || 0)
  });
}

// --- catalog + fitments -----------------------------------------------------
const catalogDoc = readJson('data/parts_catalog.json');
const catalogList = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const catalogName = new Map();
const catalogCategory = new Map();
for (const entry of catalogList) {
  const part = normalize(entry.part_number);
  if (!part) continue;
  catalogName.set(part, entry.part_name || entry.name || entry.description || '');
  catalogCategory.set(part, entry.category || '');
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

// --- coverage: now ----------------------------------------------------------
const store = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
const activeOffers = store.offers.filter(offer => offer.status === 'ACTIVE');
const ebayActiveNow = asSet(activeOffers.map(offer => offer.part_number));
const amazonDoc = readJson('data/affiliate/verified_amazon_registry.json');
const amazonActiveNow = asSet((amazonDoc.offers || []).filter(offer => offer.status === 'ACTIVE').map(offer => offer.part_number));
const combinedNow = new Set([...ebayActiveNow, ...amazonActiveNow]);

// --- coverage: at the moment Phase 100 built its queue ----------------------
const baseline = readJson('output/phase100/PHASE100_BASELINE.json');
const ebayAtPhase100 = asSet(baseline.coverage.parts_ebay);
const amazonAtPhase100 = asSet(baseline.coverage.parts_amazon);
const combinedAtPhase100 = asSet(baseline.coverage.parts_combined);

// --- parts already researched (phases 96–99, as Phase 100 saw them) ---------
// The per-batch checkpoints of phases 97–99 are only partly present in this
// checkout, so the aggregated activation documents are used: they carry the
// complete per_part list of each phase and reproduce Phase 100's 1600 exactly.
function researchedFrom(phases) {
  const parts = new Set();
  const perPhase = {};
  for (const phase of phases) {
    const number = phase.replace('phase', '');
    let doc;
    try {
      doc = readJson(`output/${phase}/PHASE${number}_EBAY_ACTIVATION.json`);
    } catch {
      perPhase[phase] = 0;
      continue;
    }
    const before = parts.size;
    for (const entry of doc.per_part || []) {
      const part = normalize(entry.part_number);
      if (!part) continue;
      if (entry.unfinished || entry.error) continue;
      parts.add(part);
    }
    perPhase[phase] = parts.size - before;
  }
  return { parts, perPhase };
}
const researchedBefore = researchedFrom(['phase96', 'phase97', 'phase98', 'phase99']);
const researchedBeforePhase100 = researchedBefore.parts;
const researchedThroughPhase100 = researchedFrom(['phase96', 'phase97', 'phase98', 'phase99', 'phase100']).parts;

// --- candidate ranking (identical to Phase 100's builder) -------------------
const buildHints = (part, name, models) => {
  const hints = [];
  if (name) {
    hints.push(`STIHL ${part} ${name}`.trim().slice(0, 120));
    hints.push(`${part} ${name}`.trim().slice(0, 120));
  }
  if (models[0] && name) hints.push(`STIHL ${models[0].replace(/_/g, ' ')} ${name}`.trim().slice(0, 120));
  return [...new Set(hints)].slice(0, 3);
};

function candidateUniverse({ ebayActive, amazonActive, researched }) {
  const list = [];
  for (const [part, name] of catalogName) {
    if (ebayActive.has(part)) continue;
    if (researched.has(part)) continue;
    const models = [...(modelsByPart.get(part) || [])];
    const gscPriorityModels = models.filter(model => gscModels.has(model));
    if (gscPriorityModels.length === 0) continue;
    // Phase 100 ranked on clicks-first; kept for the reconstruction so its
    // ranking is reproducible, and for the new order the measured impressions
    // are the demand signal (clicks break ties).
    const gscScoreAtPhase100 = gscPriorityModels.reduce((max, model) => {
      const entry = gscModels.get(model);
      return Math.max(max, entry ? (entry.clicks || entry.impressions || 0) : 0);
    }, 0);
    const impressions = gscPriorityModels.reduce((max, model) => Math.max(max, gscModels.get(model)?.impressions || 0), 0);
    const clicks = gscPriorityModels.reduce((sum, model) => sum + (gscModels.get(model)?.clicks || 0), 0);
    const priorityScore = gscPriorityModels.reduce((max, model) => Math.max(max, gscModels.get(model)?.priority_score || 0), 0);
    const hasAmazonDirectLink = amazonActive.has(part);
    list.push({
      part_number: part,
      part_name: name,
      category: catalogCategory.get(part) || '',
      models,
      model_count: models.length,
      gsc_model_score: gscScoreAtPhase100,
      gsc_impressions: impressions,
      gsc_clicks: clicks,
      gsc_priority_score: priorityScore,
      gsc_model_count: gscPriorityModels.length,
      gsc_priority_model: true,
      gsc_priority_models: gscPriorityModels,
      has_ebay_direct_link: false,
      has_amazon_direct_link: hasAmazonDirectLink,
      has_no_direct_link_anywhere: !hasAmazonDirectLink,
      alternative_search_hints: buildHints(part, name, models)
    });
  }
  return list;
}

const phase100Ordered = candidateUniverse({
  ebayActive: ebayAtPhase100,
  amazonActive: amazonAtPhase100,
  researched: researchedBeforePhase100
}).sort((a, b) =>
  Number(b.has_no_direct_link_anywhere) - Number(a.has_no_direct_link_anywhere)
  || b.gsc_model_score - a.gsc_model_score
  || b.gsc_model_count - a.gsc_model_count
  || b.model_count - a.model_count
  || a.part_number.localeCompare(b.part_number)
);

const phase100QueueDoc = readJson('output/phase100/queue.json');
const phase100QueueNumbers = phase100QueueDoc.queue.map(entry => normalize(entry.part_number));
const phase100QueueSet = new Set(phase100QueueNumbers);

// The reported 155 does not depend on the tie-break order at Phase 100's
// 400-part boundary: it is every candidate that had no direct buy link at that
// moment, minus the 400 Phase 100 processed and minus everything already
// researched in phases 96–99. Ranking only decided which 400 were picked.
const noLinkAtPhase100 = candidateUniverse({
  ebayActive: ebayAtPhase100,
  amazonActive: amazonAtPhase100,
  researched: new Set()
}).filter(entry => entry.has_no_direct_link_anywhere);
const phase100ReportedTailWithoutLink = noLinkAtPhase100.filter(entry =>
  !phase100QueueSet.has(entry.part_number) && !researchedBeforePhase100.has(entry.part_number)
);

// Ranking sanity check: how many of my own top 400 overlap Phase 100's.
const reconstructedTop = phase100Ordered.slice(0, QUEUE_LIMIT).map(entry => entry.part_number);
const overlapWithPhase100 = reconstructedTop.filter(part => phase100QueueSet.has(part)).length;

// --- live re-check of the reported 155 --------------------------------------
const rechecked = phase100ReportedTailWithoutLink.map(entry => {
  const ebayNow = ebayActiveNow.has(entry.part_number);
  const amazonNow = amazonActiveNow.has(entry.part_number);
  return {
    ...entry,
    ebay_active_now: ebayNow,
    amazon_active_now: amazonNow,
    covered_now: ebayNow || amazonNow,
    still_open: !ebayNow && !amazonNow
  };
});
const stillOpen = rechecked.filter(entry => entry.still_open);
const gainedEbaySince = rechecked.filter(entry => entry.ebay_active_now);
const gainedAmazonSince = rechecked.filter(entry => !entry.ebay_active_now && entry.amazon_active_now);

const demandSort = (a, b) =>
  b.gsc_impressions - a.gsc_impressions
  || b.gsc_priority_score - a.gsc_priority_score
  || b.gsc_clicks - a.gsc_clicks
  || b.gsc_model_count - a.gsc_model_count
  || b.model_count - a.model_count
  || a.part_number.localeCompare(b.part_number);

const openSorted = [...stillOpen].sort(demandSort);

// --- fill: uncovered parts on GSC models, Amazon-only parts last ------------
const currentUniverse = candidateUniverse({
  ebayActive: ebayActiveNow,
  amazonActive: amazonActiveNow,
  researched: researchedThroughPhase100
});
const queued = new Set(openSorted.map(entry => entry.part_number));
const fillerNoLink = currentUniverse
  .filter(entry => !queued.has(entry.part_number) && entry.has_no_direct_link_anywhere)
  .sort(demandSort);
const fillerAmazonOnly = currentUniverse
  .filter(entry => !queued.has(entry.part_number) && !entry.has_no_direct_link_anywhere)
  .sort(demandSort);
const filler = [...fillerNoLink, ...fillerAmazonOnly]
  .slice(0, Math.max(0, QUEUE_LIMIT - openSorted.length));

const queue = [...openSorted, ...filler];

// --- batches ----------------------------------------------------------------
const batches = [];
for (let i = 0; i < queue.length; i += BATCH_SIZE) batches.push(queue.slice(i, i + BATCH_SIZE));
batches.forEach((entries, index) => {
  const id = `queue_${String(START_NUMBER + index).padStart(2, '0')}`;
  fs.writeFileSync(
    path.join(OUT, 'batches', `${id}.json`),
    JSON.stringify({ batch_id: id, phase: '101', parts: entries }, null, 2) + '\n',
    'utf8'
  );
});

// --- re-check list: Phase 100 listings that the client filtered out ---------
const activation = readJson('output/phase100/PHASE100_EBAY_ACTIVATION.json');
const filteredOut = new Map();
for (const entry of activation.per_part || []) {
  if (entry.skipped || entry.error || entry.unfinished) continue;
  if (String(entry.batch || '').startsWith('retry')) continue;
  if (entry.decision !== 'LISTINGS_FILTERED_OUT') continue;
  const part = normalize(entry.part_number);
  if (!part || ebayActiveNow.has(part)) continue;
  const previous = filteredOut.get(part);
  if (!previous || (entry.raw_results || 0) > (previous.raw_results || 0)) {
    filteredOut.set(part, { ...entry, part_number: part });
  }
}
const queueByPart = new Map(phase100QueueDoc.queue.map(entry => [normalize(entry.part_number), entry]));
const recheck = [...filteredOut.values()]
  .map(entry => {
    const queueEntry = queueByPart.get(entry.part_number) || {};
    return {
      ...queueEntry,
      part_number: entry.part_number,
      phase100_decision: entry.decision,
      phase100_raw_results: entry.raw_results || 0,
      phase100_client_rejected: entry.client_rejected || 0,
      alternative_search_hints: (queueEntry.alternative_search_hints || [])
    };
  })
  .sort(demandSort);

const recheckBatches = [];
for (let i = 0; i < recheck.length; i += BATCH_SIZE) recheckBatches.push(recheck.slice(i, i + BATCH_SIZE));
recheckBatches.forEach((entries, index) => {
  const id = `recheck_${String(index).padStart(2, '0')}`;
  fs.writeFileSync(
    path.join(OUT, 'batches', `${id}.json`),
    JSON.stringify({ batch_id: id, phase: '101', purpose: 'phase100_filtered_out_recheck', parts: entries }, null, 2) + '\n',
    'utf8'
  );
});

// --- summary ----------------------------------------------------------------
const summary = {
  phase: '101',
  generated_at: new Date().toISOString(),
  reconstruction: {
    phase100_queue_size: phase100QueueNumbers.length,
    reconstructed_top400_overlap: overlapWithPhase100,
    phase100_candidates: phase100Ordered.length,
    phase100_tail: phase100Ordered.length - phase100QueueNumbers.length,
    phase100_reported_tail_without_any_link: phase100ReportedTailWithoutLink.length,
    phase100_reported_remaining_without_link: phase100QueueDoc.summary?.remaining_after_queue?.without_any_direct_buy_link ?? null,
    researched_before_phase100: researchedBeforePhase100.size,
    researched_before_phase100_per_phase: researchedBefore.perPhase,
    researched_through_phase100: researchedThroughPhase100.size
  },
  recheck_of_reported_tail: {
    reported_candidates_without_any_link: phase100ReportedTailWithoutLink.length,
    still_open_now: stillOpen.length,
    covered_now: rechecked.length - stillOpen.length,
    covered_by_ebay_now: gainedEbaySince.length,
    covered_by_amazon_now: gainedAmazonSince.length,
    covered_parts: rechecked.filter(entry => entry.covered_now).map(entry => ({
      part_number: entry.part_number,
      ebay: entry.ebay_active_now,
      amazon: entry.amazon_active_now
    }))
  },
  coverage_now: {
    ebay_active_offers: activeOffers.length,
    ebay_active_parts: ebayActiveNow.size,
    amazon_active_parts: amazonActiveNow.size,
    combined_parts: combinedNow.size
  },
  coverage_at_phase100: {
    ebay_active_parts: ebayAtPhase100.size,
    amazon_active_parts: amazonAtPhase100.size,
    combined_parts: combinedAtPhase100.size
  },
  queue: {
    size: queue.length,
    from_reported_tail_still_open: openSorted.length,
    filler_no_link_anywhere: filler.filter(entry => entry.has_no_direct_link_anywhere).length,
    filler_amazon_link_only: filler.filter(entry => !entry.has_no_direct_link_anywhere).length,
    distinct_gsc_models: new Set(queue.flatMap(entry => entry.gsc_priority_models)).size,
    parts_serving_multiple_gsc_models: queue.filter(entry => entry.gsc_priority_models.length > 1).length,
    all_on_gsc_priority_models: queue.every(entry => entry.gsc_priority_models.length > 0),
    batch_ids: batches.map((_, index) => `queue_${String(START_NUMBER + index).padStart(2, '0')}`)
  },
  recheck: {
    parts: recheck.length,
    origin: 'phase100 exact pass LISTINGS_FILTERED_OUT',
    batch_ids: recheckBatches.map((_, index) => `recheck_${String(index).padStart(2, '0')}`)
  },
  ranking: {
    queue_head: 'GSC impressions desc, clicks desc, GSC model count desc, model count desc, part number',
    first_block: 'reported tail parts that are still without any direct buy link',
    then: 'uncovered parts on GSC priority models, Amazon-link-only parts last',
    reconstructed_phase100_ranking: 'no-link-first, clicks-first GSC score, GSC model count, model count, part number'
  }
};

fs.writeFileSync(path.join(OUT, 'PHASE101_QUEUE.json'), JSON.stringify({
  ...summary,
  // `queue` below is the entry list; the composition numbers stay available
  // under `queue_summary` so a report never has to guess them.
  queue_summary: summary.queue,
  queue: queue.map(entry => ({
    part_number: entry.part_number,
    part_name: entry.part_name,
    gsc_priority_models: entry.gsc_priority_models,
    gsc_impressions: entry.gsc_impressions,
    gsc_clicks: entry.gsc_clicks,
    gsc_priority_score: entry.gsc_priority_score,
    has_amazon_direct_link: entry.has_amazon_direct_link,
    from_reported_tail: stillOpen.some(open => open.part_number === entry.part_number)
  })),
  recheck_parts: recheck.map(entry => ({
    part_number: entry.part_number,
    phase100_raw_results: entry.phase100_raw_results,
    phase100_client_rejected: entry.phase100_client_rejected,
    gsc_priority_models: entry.gsc_priority_models
  }))
}, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({
  reconstruction: summary.reconstruction,
  recheck_of_reported_tail: {
    reported: summary.recheck_of_reported_tail.reported_candidates_without_any_link,
    still_open_now: summary.recheck_of_reported_tail.still_open_now,
    covered_by_ebay_now: summary.recheck_of_reported_tail.covered_by_ebay_now,
    covered_by_amazon_now: summary.recheck_of_reported_tail.covered_by_amazon_now
  },
  coverage_now: summary.coverage_now,
  queue: summary.queue,
  recheck: summary.recheck
}, null, 2));
console.log('queue head:', queue.slice(0, 8).map(entry => `${entry.part_number}(${entry.gsc_impressions}i/${entry.gsc_model_count}m)`).join(' '));
