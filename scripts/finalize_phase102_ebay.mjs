#!/usr/bin/env node
/**
 * scripts/finalize_phase102_ebay.mjs
 *
 * Phase 102 — aggregates the live runs of this phase into one activation
 * document, from the per-batch progress/checkpoint files and the store as it is
 * now. Rerunnable: every number is recomputed, nothing is carried over from an
 * earlier attempt.
 *
 * Groups are reported separately, because they answer different questions:
 *   queue_59_resumed   — the 10 parts phase 101 left open
 *   targeted_reattempts — reopened on manufacturer-code (MPN) evidence
 *   listing_mpn_probe  — title-only candidates retried under the same rules
 *   new_selection      — never-researched parts with demand and no link (empty)
 *
 * Output:
 *   output/phase102/PHASE102_EBAY_ACTIVATION.json
 *   output/phase102/PHASE102_CHECKPOINTS.json
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'phase102');
const BATCH_DIR = path.join(OUT, 'batches');
const PHASE101_BATCH_DIR = path.join(ROOT, 'output', 'phase101', 'batches');

const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const readJsonAbs = abs => JSON.parse(fs.readFileSync(abs, 'utf8'));
const normalize = value => PartNormalizer.normalizePartNumber(value);
const asSet = values => new Set([...values].map(normalize).filter(Boolean));
const sha256 = rel => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');

const CAMPAIGN = process.env.EBAY_EPN_CAMPAIGN_ID || '';

const baseline = readJson('output/phase102/PHASE102_BASELINE.json');
const queueDoc = readJson('output/phase102/PHASE102_QUEUE.json');

// --- read the progress of every live batch of this phase --------------------
function readProgress(file) {
  try {
    return readJsonAbs(file);
  } catch {
    return null;
  }
}

const store = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
const activeOffers = store.offers.filter(offer => offer.status === 'ACTIVE');
const ebayPartsNow = asSet(activeOffers.map(offer => offer.part_number));
const amazonPartsNow = asSet((readJson('data/affiliate/verified_amazon_registry.json').offers || [])
  .filter(offer => offer.status === 'ACTIVE')
  .map(offer => offer.part_number));
const combinedNow = new Set([...ebayPartsNow, ...amazonPartsNow]);

const groups = [
  {
    id: 'queue_59_resumed',
    label: 'queue_59 hervat',
    progressFile: path.join(PHASE101_BATCH_DIR, 'queue_59_progress.json'),
    partFilter: new Set(baseline.queue_59_remainder.pending_parts.map(normalize))
  },
  {
    id: 'targeted_reattempts',
    label: 'gerichte herkansing (MPN-evidence)',
    progressFile: path.join(BATCH_DIR, 'targeted_00_progress.json'),
    partFilter: null
  },
  {
    id: 'listing_mpn_probe',
    label: 'LISTING_MPN-herkansing',
    progressFile: path.join(BATCH_DIR, 'listing_mpn_00_progress.json'),
    partFilter: null
  }
];

const perGroup = [];
const allNewOffers = [];
const perPartRun = [];
for (const group of groups) {
  const progress = readProgress(group.progressFile);
  if (!progress) {
    perGroup.push({ ...group, progressFile: path.relative(ROOT, group.progressFile), ran: false });
    continue;
  }
  const rawParts = group.partFilter
    ? progress.per_part.filter(entry => group.partFilter.has(normalize(entry.part_number)))
    : progress.per_part;
  // A resumed part writes one entry per attempt; only the last attempt decides.
  const lastByPart = new Map();
  for (const entry of rawParts) {
    const part = normalize(entry.part_number);
    if (part) lastByPart.set(part, entry);
  }
  const partsOfGroup = [...lastByPart.values()];
  const accepted = progress.accepted_offers.filter(offer =>
    !group.partFilter || group.partFilter.has(normalize(offer.part_number))
  );
  const unfinished = (progress.unfinished_parts || []).filter(entry =>
    !group.partFilter || group.partFilter.has(normalize(entry.part_number))
  );
  const decisions = {};
  for (const entry of partsOfGroup) {
    const key = entry.decision || (entry.skipped ? 'SKIPPED' : entry.error ? 'ERROR' : 'UNKNOWN');
    decisions[key] = (decisions[key] || 0) + 1;
  }
  const groupParts = new Set(
    partsOfGroup
      .filter(entry => !entry.unfinished && !entry.error && !entry.skipped)
      .map(entry => normalize(entry.part_number))
      .filter(Boolean)
  );
  for (const offer of accepted) allNewOffers.push(offer);
  perGroup.push({
    id: group.id,
    label: group.label,
    progressFile: path.relative(ROOT, group.progressFile),
    ran: true,
    parts_in_scope: group.partFilter ? group.partFilter.size : progress.per_part.length,
    parts_decided: groupParts.size,
    parts_unfinished: unfinished.length,
    open_queries: unfinished.reduce((sum, entry) => sum + (entry.open_queries || 0), 0),
    new_active_offers: accepted.length,
    new_parts_with_ebay_link: new Set(accepted.map(offer => normalize(offer.part_number))).size,
    decisions,
    rate_limited: progress.rate_limited === true,
    rate_limited_at: progress.rate_limited_at || null,
    unfinished_parts: unfinished.map(entry => ({
      part_number: entry.part_number,
      open_queries: entry.open_queries,
      open_query_list: entry.open_query_list,
      api_errors: entry.api_errors
    })),
    parts: partsOfGroup.map(entry => ({
      part_number: normalize(entry.part_number),
      decision: entry.decision || null,
      skipped: entry.skipped || null,
      error: entry.error || null,
      unfinished: entry.unfinished === true,
      raw_results: entry.raw_results ?? null,
      client_passed: entry.client_passed ?? null,
      active: entry.active ?? null,
      needs_evidence: entry.needs_evidence ?? null,
      evidence_enriched: entry.evidence_enriched ?? null,
      evidence_reused: entry.evidence_reused ?? null,
      first_blocking_step: entry.first_blocking_step || null
    }))
  });
  for (const entry of partsOfGroup) perPartRun.push({ group: group.id, ...entry });
}

// --- what the phase bought --------------------------------------------------
// The baseline stores counts, not the part list; reconstruct "before" as
// current coverage minus everything this phase activated (nothing is removed).
const newOfferKeys = new Set(allNewOffers.map(offer => `${normalize(offer.part_number)}:${offer.marketplace}:${offer.item_id}`));
const newParts = new Set(allNewOffers.map(offer => normalize(offer.part_number)).filter(Boolean));
const ebayPartsBefore = new Set([...ebayPartsNow].filter(part => !newParts.has(part)));
const combinedBefore = new Set([...combinedNow].filter(part => !newParts.has(part)));

const firstBuyLinkParts = [...newParts].filter(part => !combinedBefore.has(part));
const firstEbayLinkWithAmazon = [...newParts].filter(part => amazonPartsNow.has(part) && !ebayPartsBefore.has(part));
const firstEbayLinkParts = [...newParts].filter(part => !ebayPartsBefore.has(part));

// --- reported 75 / queue_59 -------------------------------------------------
const reported75Before = new Set(baseline.reported_75.parts.map(normalize));
const reported75StillOpen = [...reported75Before].filter(part => !combinedNow.has(part));
const reported75Covered = [...reported75Before].filter(part => combinedNow.has(part));
const reported75CoveredThisPhase = reported75Covered.filter(part => newParts.has(part));
const queue59Pending = new Set(baseline.queue_59_remainder.pending_parts.map(normalize));
const queue59NowCovered = [...queue59Pending].filter(part => combinedNow.has(part));
const queue59FirstBuyLink = [...queue59Pending].filter(part => newParts.has(part) && !combinedBefore.has(part));

// --- campaign / shipping validation of everything new -----------------------
const campaignIssues = [];
for (const offer of allNewOffers) {
  if (offer.campaign_id !== CAMPAIGN) campaignIssues.push({ item_id: offer.item_id, issue: 'CAMPAIGN_ID_MISMATCH', value: offer.campaign_id || null });
  if (!String(offer.affiliate_url || '').includes(`campid=${CAMPAIGN}`)) campaignIssues.push({ item_id: offer.item_id, issue: 'CAMPAIGN_MISSING_IN_URL' });
  if (offer.status !== 'ACTIVE') campaignIssues.push({ item_id: offer.item_id, issue: 'NOT_ACTIVE', value: offer.status });
  if (offer.shipping_status !== 'SHIPS_TO_NL_CONFIRMED') campaignIssues.push({ item_id: offer.item_id, issue: 'SHIPPING_NOT_CONFIRMED', value: offer.shipping_status || null });
}
const missingFromStore = [...newOfferKeys].filter(key => {
  const [part, marketplace, itemId] = key.split(':');
  return !activeOffers.some(offer =>
    normalize(offer.part_number) === part
    && offer.marketplace === marketplace
    && offer.item_id === itemId
    && offer.status === 'ACTIVE'
  );
});

// --- coverage per GSC model, before and after ------------------------------
const priorityDoc = readJson('output/phase81/PHASE81_PRIORITY_MODELS.json');
const gscModels = new Map();
for (const model of (priorityDoc.models || [])) {
  const key = String(model.fitment_id || model.canonical_model_id || '').toLowerCase().replace(/^stihl_/, '');
  if (!key) continue;
  gscModels.set(key, {
    model: key,
    model_name: model.model_name || key,
    gsc_impressions: Number(model.gsc_impressions || 0),
    measure: Number(model.gsc_impressions || 0) > 0 ? 'MEASURED' : 'PRIORITY_SCORE_ONLY'
  });
}
const { default: Database } = await import('better-sqlite3');
const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
const fitments = db.prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments').all();
db.close();
const partsByModel = new Map();
for (const row of fitments) {
  const part = normalize(row.part_number);
  if (!part) continue;
  if (!partsByModel.has(row.canonical_model_id)) partsByModel.set(row.canonical_model_id, new Set());
  partsByModel.get(row.canonical_model_id).add(part);
}
const catalogDoc = readJson('data/parts_catalog.json');
const catalogParts = asSet((Array.isArray(catalogDoc) ? catalogDoc : catalogDoc.parts || []).map(entry => entry.part_number));

const gscCoverage = [...gscModels.values()].map(model => {
  const parts = [...(partsByModel.get(model.model) || [])].filter(part => catalogParts.has(part));
  const coveredBefore = parts.filter(part => combinedBefore.has(part)).length;
  const coveredAfter = parts.filter(part => combinedNow.has(part)).length;
  const newLinks = parts.filter(part => newParts.has(part));
  return {
    ...model,
    parts: parts.length,
    covered_before: coveredBefore,
    covered_after: coveredAfter,
    new_parts: newLinks.length,
    remaining_without_any_direct_link: parts.length - coveredAfter
  };
}).sort((a, b) => b.gsc_impressions - a.gsc_impressions || a.model.localeCompare(b.model));

const gscTouched = gscCoverage.filter(model => model.new_parts > 0).length;

// --- summary ----------------------------------------------------------------
const result = {
  groups: perGroup,
  parts_researched_this_phase: perPartRun.filter(entry => !entry.unfinished && !entry.error && !entry.skipped).length,
  new_active_offers: allNewOffers.length,
  new_parts_with_ebay_link: newParts.size,
  new_parts_with_first_ebay_link: firstEbayLinkParts.length,
  new_parts_with_first_buy_link_anywhere: firstBuyLinkParts.length,
  new_parts_that_already_had_amazon: firstEbayLinkWithAmazon.length,
  first_buy_link_parts: firstBuyLinkParts.sort(),
  first_buy_link_parts_detail: firstBuyLinkParts.sort().map(part => ({
    part_number: part,
    offers: allNewOffers.filter(offer => normalize(offer.part_number) === part).map(offer => ({
      marketplace: offer.marketplace,
      item_id: offer.item_id,
      price: offer.item_price ?? null,
      shipping: offer.shipping_cost_nl ?? null,
      title: String(offer.title || '').slice(0, 140)
    }))
  })),
  queue_59: {
    parts_resumed: queue59Pending.size,
    with_any_link_before: [...queue59Pending].filter(part => combinedBefore.has(part)).length,
    with_any_link_after: queue59NowCovered.length,
    gained_a_link_this_phase: queue59NowCovered.filter(part => !combinedBefore.has(part)).length,
    covered_parts: queue59NowCovered,
    first_buy_links: queue59FirstBuyLink
  },
  reported_75: {
    before: reported75Before.size,
    covered_this_phase: reported75CoveredThisPhase.length,
    covered_parts: reported75CoveredThisPhase,
    still_without_any_link: reported75StillOpen.length,
    still_open_parts: reported75StillOpen
  },
  first_ebay_link_after_amazon_parts: firstEbayLinkWithAmazon.sort(),
  campaign: {
    expected: CAMPAIGN || null,
    issues: campaignIssues,
    offers_missing_from_store: missingFromStore
  },
  gsc_model_coverage: gscCoverage,
  gsc_models_with_new_links: gscTouched
};

const checkpoints = {
  phase: '102',
  generated_at: new Date().toISOString(),
  batches: perGroup.map(group => ({
    batch_id: group.id,
    progress_file: group.progressFile,
    ran: group.ran,
    parts_decided: group.parts_decided ?? 0,
    parts_unfinished: group.parts_unfinished ?? 0,
    open_queries: group.open_queries ?? 0,
    new_active_offers: group.new_active_offers ?? 0,
    rate_limited: group.rate_limited ?? false,
    decisions: group.decisions ?? {},
    completed: group.ran ? (group.parts_unfinished ?? 0) === 0 : false
  })),
  parts: perPartRun
};

// A resume probe (scripts/phase102_resume_probe.mjs) proves whether the quota
// window is open and where exactly the next run continues; keep it in the
// checkpoints so a later rerun carries the same evidence.
let resumeProbe = null;
try {
  resumeProbe = JSON.parse(fs.readFileSync(path.join(OUT, 'PHASE102_RESUME_PROBE.json'), 'utf8'));
} catch {
  resumeProbe = null;
}
if (resumeProbe) {
  checkpoints.resume_probe = {
    probed_at: resumeProbe.probed_at,
    blocked: resumeProbe.blocked,
    http_status: resumeProbe.live_probe?.http_status ?? null,
    part_number: resumeProbe.live_probe?.part_number ?? null,
    quota_remaining: resumeProbe.quota?.remaining ?? null,
    resume_after: resumeProbe.resume_after ?? null,
    evidence: 'output/phase102/PHASE102_RESUME_PROBE.json'
  };
}

const doc = {
  phase: '102',
  generated_at: new Date().toISOString(),
  queue: {
    groups: queueDoc.groups,
    coverage_at_build: queueDoc.coverage_at_build
  },
  coverage: {
    before: {
      ebay_parts: baseline.phase102_before.ebay_parts,
      ebay_active_offers: baseline.phase102_before.ebay_active_offers,
      amazon_parts: baseline.phase102_before.amazon_parts,
      combined_parts: baseline.phase102_before.combined_parts,
      measured_at: baseline.phase102_before.measured_at
    },
    after: {
      ebay_parts: ebayPartsNow.size,
      ebay_active_offers: activeOffers.length,
      amazon_parts: amazonPartsNow.size,
      combined_parts: combinedNow.size,
      measured_at: new Date().toISOString()
    },
    amazon_registry_unchanged_during_phase:
      baseline.phase102_before.amazon_registry_sha256 === sha256('data/affiliate/verified_amazon_registry.json')
  },
  phase101_nulmeting: baseline.phase101_nulmeting,
  gsc: baseline.gsc,
  result,
  checkpoints: checkpoints.batches,
  accepted_offers: allNewOffers,
  per_part: perPartRun,
  parts_with_needs_evidence: new Set(perPartRun
    .filter(entry => (entry.needs_evidence ?? 0) > 0)
    .map(entry => normalize(entry.part_number))).size
};

fs.writeFileSync(path.join(OUT, 'PHASE102_EBAY_ACTIVATION.json'), JSON.stringify(doc, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(OUT, 'PHASE102_CHECKPOINTS.json'), JSON.stringify(checkpoints, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({
  groups: perGroup.map(group => ({
    id: group.id,
    ran: group.ran,
    decided: group.parts_decided,
    unfinished: group.parts_unfinished,
    open_queries: group.open_queries,
    new_active_offers: group.new_active_offers,
    decisions: group.decisions
  })),
  new_active_offers: result.new_active_offers,
  new_parts_with_ebay_link: result.new_parts_with_ebay_link,
  first_buy_links: result.new_parts_with_first_buy_link_anywhere,
  first_ebay_link_after_amazon: result.new_parts_that_already_had_amazon,
  queue_59_links_before_after: `${result.queue_59.with_any_link_before} -> ${result.queue_59.with_any_link_after}`,
  queue_59_first_buy_links: result.queue_59.first_buy_links.length,
  reported75_covered_this_phase: result.reported_75.covered_this_phase,
  reported75_still_without_any_link: result.reported_75.still_without_any_link,
  campaign_issues: result.campaign.issues.length,
  offers_missing_from_store: result.campaign.offers_missing_from_store.length,
  gsc_models_with_new_links: result.gsc_models_with_new_links,
  coverage: doc.coverage
}, null, 2));
