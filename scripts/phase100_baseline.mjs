#!/usr/bin/env node
/**
 * scripts/phase100_baseline.mjs
 *
 * Phase 100 — coverage baseline with exactly the keys the end measurement uses,
 * plus a reconstruction of what every Phase 99 checkpoint entry means.
 *
 * The store and the Amazon registry are read with `git show HEAD:` (the
 * committed production state, never the working tree), so offers written by this
 * batch while it runs can never be counted as "before".
 *
 * Writes:
 *  - output/phase100/PHASE100_BASELINE.json
 *  - output/phase100/PHASE100_PHASE99_RECONCILIATION.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'phase100');
fs.mkdirSync(OUT, { recursive: true });

const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const readHead = rel => JSON.parse(execFileSync('git', ['show', `HEAD:${rel}`], {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 128 * 1024 * 1024
}));
const normalize = part => PartNormalizer.normalizePartNumber(part);
const stat = rel => {
  try {
    const info = fs.statSync(path.join(ROOT, rel));
    return { path: rel, bytes: info.size, modified_at: info.mtime.toISOString() };
  } catch {
    return { path: rel, missing: true };
  }
};

const store = readHead('data/affiliate/ebay_offers.json');
const activeOffers = (store.offers || []).filter(offer => offer.status === 'ACTIVE');
const ebayParts = new Set(activeOffers.map(offer => normalize(offer.part_number)).filter(Boolean));
const ebayMarketplaces = {};
for (const offer of activeOffers) ebayMarketplaces[offer.marketplace] = (ebayMarketplaces[offer.marketplace] || 0) + 1;

const amazon = readHead('data/affiliate/verified_amazon_registry.json');
const amazonActive = (amazon.offers || []).filter(offer => offer.status === 'ACTIVE');
const amazonParts = new Set(amazonActive.map(offer => normalize(offer.part_number)).filter(Boolean));
const combined = new Set([...ebayParts, ...amazonParts]);

// --- parts already researched (only fully researched ones block the queue) ----
const sources = [
  ['phase96', '_result.json'],
  ['phase97', '_progress.json'],
  ['phase98', '_progress.json'],
  ['phase99', '_progress.json']
];
const researched = new Map();
const researchedBySource = {};
for (const [phase, suffix] of sources) {
  const dir = path.join(ROOT, 'output', phase, 'batches');
  if (!fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith(suffix)).sort()) {
    const doc = readJson(`output/${phase}/batches/${file}`);
    let count = 0;
    for (const entry of doc.per_part || []) {
      const part = normalize(entry.part_number);
      if (!part) continue;
      // An unfinished or errored part was not fully researched and may be
      // selected again; a skipped one was already active before the search.
      if (entry.unfinished || entry.error) continue;
      if (!researched.has(part)) researched.set(part, new Set());
      researched.get(part).add(phase);
      count += 1;
    }
    researchedBySource[`${phase}/${file.replace(suffix, '')}`] = count;
  }
}
const researchedByPhase = {};
for (const phases of researched.values()) {
  const key = [...phases].sort().join('+');
  researchedByPhase[key] = (researchedByPhase[key] || 0) + 1;
}

// --- Phase 99 reconciliation -------------------------------------------------
const p99dir = path.join(ROOT, 'output', 'phase99', 'batches');
const p99files = fs.existsSync(p99dir)
  ? fs.readdirSync(p99dir).filter(file => file.endsWith('_progress.json')).sort()
  : [];
const p99Progress = p99files.map(file => readJson(`output/phase99/batches/${file}`));
const p99Queue = readJson('output/phase99/queue.json').queue;
const p99QueueParts = p99Queue.map(entry => normalize(entry.part_number));

const exactByPart = new Map();
const altByPart = new Map();
for (const progress of p99Progress) {
  const isRetry = String(progress.batch_id || '').startsWith('retry');
  for (const entry of progress.per_part || []) {
    const part = normalize(entry.part_number);
    if (!part) continue;
    (isRetry ? altByPart : exactByPart).set(part, entry);
  }
}

const STATUS = {
  FIRST_EBAY_LINK: 'FIRST_EBAY_LINK',
  RESEARCHED_NO_EXACT_LISTING: 'RESEARCHED_NO_EXACT_LISTING',
  RESEARCHED_LISTINGS_NO_ACCEPT: 'RESEARCHED_LISTINGS_NO_ACCEPT',
  RESEARCHED_REVIEW_ONLY: 'RESEARCHED_REVIEW_ONLY',
  RESEARCHED_REJECT_ONLY: 'RESEARCHED_REJECT_ONLY',
  UNFINISHED: 'UNFINISHED',
  NOT_IN_EXACT_CHECKPOINT: 'NOT_IN_EXACT_CHECKPOINT'
};

const rows = [];
for (const part of p99QueueParts) {
  const exact = exactByPart.get(part) || null;
  const alt = altByPart.get(part) || null;
  let status;
  if (!exact) status = STATUS.NOT_IN_EXACT_CHECKPOINT;
  else if (exact.unfinished) status = STATUS.UNFINISHED;
  else if (ebayParts.has(part)) status = STATUS.FIRST_EBAY_LINK;
  else if (exact.decision === 'REVIEW') status = STATUS.RESEARCHED_REVIEW_ONLY;
  else if (exact.decision === 'REJECT') status = STATUS.RESEARCHED_REJECT_ONLY;
  else if ((exact.raw_results || 0) === 0) status = STATUS.RESEARCHED_NO_EXACT_LISTING;
  else status = STATUS.RESEARCHED_LISTINGS_NO_ACCEPT;
  rows.push({
    part_number: part,
    status,
    exact_decision: exact?.decision || null,
    exact_raw_results: exact?.raw_results ?? null,
    exact_api_errors: exact?.api_errors || [],
    exact_batch: exact?.batch || null,
    alternative_pass_executed: Boolean(alt),
    alternative_decision: alt?.decision || null,
    alternative_accepted: alt ? (alt.active || 0) > 0 : false,
    has_active_ebay_offer_now: ebayParts.has(part)
  });
}

const statusCounts = {};
for (const row of rows) statusCounts[row.status] = (statusCounts[row.status] || 0) + 1;
const withoutLink = rows.filter(row => !row.has_active_ebay_offer_now);
const withoutLinkByStatus = {};
for (const row of withoutLink) withoutLinkByStatus[row.status] = (withoutLinkByStatus[row.status] || 0) + 1;
const withoutLinkNoListing = withoutLink.filter(row => row.status === STATUS.RESEARCHED_NO_EXACT_LISTING).length;
const withoutLinkWithListings = withoutLink.filter(row => row.status !== STATUS.RESEARCHED_NO_EXACT_LISTING).length;
const altExecuted = rows.filter(row => row.alternative_pass_executed);

const reconciliation = {
  phase: '100',
  generated_at: new Date().toISOString(),
  purpose: 'Reconstruct what every Phase 99 checkpoint entry means so Phase 100 never re-searches a part and every status is counted once.',
  definitions: {
    FIRST_EBAY_LINK: 'exact pass finished and the part has an ACTIVE eBay offer now',
    RESEARCHED_NO_EXACT_LISTING: 'all planned queries on both marketplaces answered with zero listings',
    RESEARCHED_LISTINGS_NO_ACCEPT: 'listings were returned but none produced an ACCEPT',
    RESEARCHED_REVIEW_ONLY: 'only NEEDS_EVIDENCE candidates (title-only or unproven MPN)',
    RESEARCHED_REJECT_ONLY: 'only REJECTED candidates (conflicting part number)',
    UNFINISHED: 'a marketplace errored, so the planned searches did not complete (must be 0)',
    NOT_IN_EXACT_CHECKPOINT: 'in the queue but absent from the exact checkpoint (must be 0)',
    alternative_pass_executed: 'the part was re-searched with model + part-type terms in retry_00..03'
  },
  checkpoints: p99Progress.map(item => ({
    batch_id: item.batch_id,
    entries: (item.per_part || []).length,
    processed_parts: (item.processed_parts || []).length,
    complete: item.complete === true,
    rate_limited: item.rate_limited === true,
    unfinished: (item.per_part || []).filter(entry => entry.unfinished).length
  })),
  counts: {
    queue_parts: p99QueueParts.length,
    exact_checkpoint_parts: exactByPart.size,
    alternative_checkpoint_parts: altByPart.size,
    per_status: statusCounts,
    parts_with_active_ebay_offer: rows.filter(row => row.has_active_ebay_offer_now).length,
    parts_without_ebay_link: withoutLink.length,
    without_link_per_status: withoutLinkByStatus,
    without_link_no_exact_listing: withoutLinkNoListing,
    without_link_with_listings: withoutLinkWithListings,
    alternative_pass_executed: altExecuted.length,
    alternative_pass_matches: altExecuted.filter(row => row.alternative_accepted).length
  },
  arithmetic: {
    queue_equals_status_sum: p99QueueParts.length === rows.length
      && Object.values(statusCounts).reduce((sum, value) => sum + value, 0) === rows.length,
    with_link_plus_without_link: rows.filter(row => row.has_active_ebay_offer_now).length + withoutLink.length === rows.length,
    without_link_equals_no_listing_plus_with_listings:
      withoutLinkNoListing + withoutLinkWithListings === withoutLink.length,
    no_unfinished: (statusCounts[STATUS.UNFINISHED] || 0) === 0,
    no_missing_checkpoint: (statusCounts[STATUS.NOT_IN_EXACT_CHECKPOINT] || 0) === 0
  },
  rows
};
fs.writeFileSync(
  path.join(OUT, 'PHASE100_PHASE99_RECONCILIATION.json'),
  JSON.stringify(reconciliation, null, 2) + '\n',
  'utf8'
);

// --- GSC priority models -----------------------------------------------------
const priorityDoc = readJson('output/phase81/PHASE81_PRIORITY_MODELS.json');
const gscModels = new Map();
for (const item of (priorityDoc.models || priorityDoc.priority_models || [])) {
  const key = String(item.canonical_model_id || item.id || '').toLowerCase().replace(/^stihl_/, '');
  if (!key) continue;
  gscModels.set(key, {
    clicks: Number(item.clicks || 0),
    impressions: Number(item.impressions || 0),
    score: Number(item.clicks || item.impressions || item.priority_score || 0)
  });
}

const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
const fitments = db
  .prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments')
  .all();
db.close();

const partsByModel = new Map();
for (const row of fitments) {
  const part = normalize(row.part_number);
  if (!part || !row.canonical_model_id) continue;
  if (!partsByModel.has(row.canonical_model_id)) partsByModel.set(row.canonical_model_id, new Set());
  partsByModel.get(row.canonical_model_id).add(part);
}

const gscModelCoverage = [...gscModels.entries()]
  .map(([model, metrics]) => {
    const parts = partsByModel.get(model) || new Set();
    return {
      model,
      clicks: metrics.clicks,
      impressions: metrics.impressions,
      parts: parts.size,
      parts_with_ebay: [...parts].filter(part => ebayParts.has(part)).length,
      parts_with_amazon: [...parts].filter(part => amazonParts.has(part)).length,
      parts_with_any_direct_link: [...parts].filter(part => combined.has(part)).length,
      parts_without_any_direct_link: parts.size - [...parts].filter(part => combined.has(part)).length
    };
  })
  .sort((a, b) => b.clicks - a.clicks || a.model.localeCompare(b.model));

const baseline = {
  phase: '100',
  generated_at: new Date().toISOString(),
  production: {
    branch: 'main',
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
    note: 'Phase 100 works from the current main.'
  },
  inputs: [
    stat('data/affiliate/ebay_offers.json'),
    stat('data/affiliate/verified_amazon_registry.json'),
    stat('data/parts_catalog.json'),
    stat('output/phase81/PHASE81_PRIORITY_MODELS.json')
  ],
  coverage: {
    ebay_active_offers: activeOffers.length,
    ebay_parts: ebayParts.size,
    ebay_marketplaces: ebayMarketplaces,
    ebay_active_items: new Set(activeOffers.map(offer => offer.item_id)).size,
    amazon_active_offers: amazonActive.length,
    amazon_parts: amazonParts.size,
    combined_parts: combined.size,
    overlap_ebay_amazon: [...ebayParts].filter(part => amazonParts.has(part)).length,
    parts_ebay: [...ebayParts].sort(),
    parts_amazon: [...amazonParts].sort(),
    parts_combined: [...combined].sort()
  },
  researched_before_phase100: {
    unique_parts: researched.size,
    per_phase_combination: researchedByPhase,
    per_batch: researchedBySource,
    sources: sources.map(([phase, suffix]) => `output/${phase}/batches/*${suffix}`),
    excluded: 'output/phase99/invalid_quota (rejected 429 run, counted nowhere)'
  },
  phase99_reconciliation: { counts: reconciliation.counts, arithmetic: reconciliation.arithmetic },
  gsc_priority_models: {
    models: gscModels.size,
    parts_with_any_direct_link: gscModelCoverage.reduce((sum, item) => sum + item.parts_with_any_direct_link, 0),
    parts_without_any_direct_link: gscModelCoverage.reduce((sum, item) => sum + item.parts_without_any_direct_link, 0)
  },
  campaign: {
    store_campaign_ids: [...new Set(activeOffers.map(offer => offer.campaign_id).filter(Boolean))],
    environment_campaign_id_matches_store:
      [...new Set(activeOffers.map(offer => offer.campaign_id).filter(Boolean))]
        .every(id => id === process.env.EBAY_EPN_CAMPAIGN_ID),
    environment_campaign_id_configured: /^\d+$/.test(process.env.EBAY_EPN_CAMPAIGN_ID || '')
  },
  gsc_model_coverage: gscModelCoverage
};

fs.writeFileSync(path.join(OUT, 'PHASE100_BASELINE.json'), JSON.stringify(baseline, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({
  coverage: {
    ebay_active_offers: baseline.coverage.ebay_active_offers,
    ebay_parts: baseline.coverage.ebay_parts,
    ebay_marketplaces: baseline.coverage.ebay_marketplaces,
    amazon_parts: baseline.coverage.amazon_parts,
    combined_parts: baseline.coverage.combined_parts
  },
  researched: baseline.researched_before_phase100,
  reconciliation: { counts: reconciliation.counts, arithmetic: reconciliation.arithmetic },
  gsc: baseline.gsc_priority_models,
  campaign: baseline.campaign
}, null, 2));
