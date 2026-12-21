#!/usr/bin/env node
/**
 * scripts/phase124_preflight.mjs
 *
 * Phase 124 — Dual-Market Expansion After Quota Reset.
 *
 * Read-only preflight for the existing Phase 123 workstock and checkpoints:
 *  - measures the live production coverage and the live eBay Browse quota;
 *  - resumes the unprocessed Phase 123 workstock without building a new one;
 *  - reuses already stored NEEDS_EVIDENCE candidates offline (no API calls);
 *  - groups the existing Phase 123 REVIEW pool by blocker (no re-evaluation);
 *  - writes per-part/per-destination resume checkpoints for the rest.
 *
 * No live Browse search or getItem calls are made here. When the remaining
 * search quota is at or below the safety reserve, the usable budget is zero.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { buildQueryPlan } from '../src/affiliate/EbayPlannedSearch.js';

const CAMPAIGN = '5339245312';
const RESERVE_CALLS = 120; // Phase 123 safety reserve, kept unchanged
const BASE = 'https://www.stihldecoder.nl';
const outDir = path.join(projectRoot, 'output', 'phase124');
const checkpointDir = path.join(outDir, 'checkpoints');
fs.mkdirSync(checkpointDir, { recursive: true });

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
const norm = value => String(value || '').replace(/[^0-9]/g, '');
const REGISTERED_MATCH_TYPES = new Set(['EXACT_MPN', 'EXACT_PART_NUMBER_WITH_CORROBORATION', 'VERIFIED_REPLACEMENT']);

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312.');
  process.exit(2);
}

const fetchJson = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.json();
};

// 1. Live production baseline.
const version = await fetchJson(`${BASE}/api/version`);
const snapshot = await fetchJson(`${BASE}/api/database-monitor/buyable-parts.json`);
const coverage = await fetchJson(`${BASE}/api/database-monitor/coverage.json`);
writeJson(path.join(outDir, 'production_before_version.json'), version);
writeJson(path.join(outDir, 'buyable_before.json'), snapshot);
const deliveryMarkets = snapshot.delivery_markets_by_part || {};
const buyable = new Set((snapshot.buyable_part_numbers || []).map(norm).filter(Boolean));
const nlBuyable = new Set();
const deBuyable = new Set();
for (const [part, markets] of Object.entries(deliveryMarkets)) {
  const key = norm(part);
  const set = new Set((Array.isArray(markets) ? markets : []).map(value => String(value).toLowerCase()));
  if (set.has('nl')) nlBuyable.add(key);
  if (set.has('de')) deBuyable.add(key);
}
const coverageBaseline = {
  schema_version: 'phase124-coverage-baseline-v1',
  phase: '124',
  measured_at: new Date().toISOString(),
  snapshot_generated_at: snapshot.generatedAt || null,
  source: `${BASE}/api/database-monitor/buyable-parts.json`,
  production_commit: version.commit || null,
  snapshot_metrics: {
    unique_parts_count: snapshot.unique_parts_count ?? null,
    nl_unique_parts_count: snapshot.nl_unique_parts_count ?? null,
    de_unique_parts_count: snapshot.de_unique_parts_count ?? null,
    both_markets_parts_count: snapshot.both_markets_parts_count ?? null,
    nl_only_parts_count: snapshot.nl_only_parts_count ?? null,
    de_only_parts_count: snapshot.de_only_parts_count ?? null,
    ebay_active_offers_count: snapshot.ebay_active_offers_count ?? null,
    ebay_active_parts_count: snapshot.ebay_active_parts_count ?? null,
    amazon_active_offers_count: snapshot.amazon_active_offers_count ?? null,
    amazon_active_parts_count: snapshot.amazon_active_parts_count ?? null,
    active_offers_total: snapshot.active_offers_total ?? null
  },
  strict_measured: {
    nl_total: nlBuyable.size,
    de_total: deBuyable.size,
    combined_total: new Set([...nlBuyable, ...deBuyable]).size,
    both_count: [...nlBuyable].filter(part => deBuyable.has(part)).length,
    nl_only_count: [...nlBuyable].filter(part => !deBuyable.has(part)).length,
    de_only_count: [...deBuyable].filter(part => !nlBuyable.has(part)).length,
    neither_count: 0
  },
  monitor_markets: coverage.markets || null
};
const canonicalCatalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json')).parts || [];
const catalogPartSet = new Set(canonicalCatalog.map(part => norm(part.part_number)).filter(Boolean));
coverageBaseline.canonical_parts = catalogPartSet.size;
coverageBaseline.strict_measured.neither_count = [...catalogPartSet]
  .filter(part => !nlBuyable.has(part) && !deBuyable.has(part)).length;
writeJson(path.join(outDir, 'coverage_baseline.json'), coverageBaseline);

// 2. Live quota (read-only analytics endpoint; spends 0 Browse calls).
const apiClient = new EbayBrowseApiClient();
const quotaBefore = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_before.json'), quotaBefore);
const quotaRemaining = quotaBefore.search_quota?.remaining ?? null;
const bulkRemaining = quotaBefore.item_bulk_quota?.remaining ?? null;
const usableSearchBudget = quotaRemaining == null
  ? 0
  : Math.max(0, quotaRemaining - RESERVE_CALLS);
const quotaGate = {
  schema_version: 'phase124-quota-gate-v1',
  phase: '124',
  measured_at: quotaBefore.measured_at || new Date().toISOString(),
  browse_search: {
    limit: quotaBefore.search_quota?.limit ?? null,
    count: quotaBefore.search_quota?.count ?? null,
    remaining: quotaRemaining,
    reset: quotaBefore.search_quota?.reset ?? null
  },
  browse_item_bulk: {
    limit: quotaBefore.item_bulk_quota?.limit ?? null,
    count: quotaBefore.item_bulk_quota?.count ?? null,
    remaining: bulkRemaining,
    reset: quotaBefore.item_bulk_quota?.reset ?? null,
    used: false,
    reason: 'BULK_RETURNS_SHIPPING_GTIN_AFFILIATE_ONLY_AND_FIXED_NL_CONTEXT_NO_PRODUCT_IDENTITY_GAIN'
  },
  safety_reserve_calls: RESERVE_CALLS,
  usable_search_budget: usableSearchBudget,
  live_search_allowed: usableSearchBudget > 0,
  decision: usableSearchBudget > 0 ? 'LIVE_SEARCH_ALLOWED' : 'NO_LIVE_SEARCH_QUOTA_BELOW_RESERVE',
  http_429_observed: quotaBefore.http_status === 429 || quotaBefore.blocked === true,
  blocked: quotaBefore.blocked ?? null,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  campaign_id: CAMPAIGN
};
writeJson(path.join(outDir, 'quota_gate.json'), quotaGate);

// 3. Resume the existing Phase 123 workstock (no new workstock).
const workstock = readJson(path.join(projectRoot, 'output', 'phase123', 'commercial_workstock.json'));
const phase123Results = readJson(path.join(projectRoot, 'output', 'phase123', 'phase123_results.json'));
if (!workstock || !Array.isArray(workstock.candidates)) throw new Error('Phase 123 workstock missing.');
const researchedParts = new Set((phase123Results.parts || []).map(row => norm(row.part_number)).filter(Boolean));
const phase123BatchStatus = new Map();
const phase123BatchDir = path.join(projectRoot, 'output', 'phase123', 'batches');
for (const file of fs.readdirSync(phase123BatchDir).filter(name => name.endsWith('.json'))) {
  const doc = readJson(path.join(phase123BatchDir, file), {});
  for (const row of (doc.part_results || [])) {
    const part = norm(row.part_number);
    if (!part) continue;
    phase123BatchStatus.set(part, row.status || 'UNKNOWN');
  }
}
const phase123CheckpointDir = path.join(projectRoot, 'output', 'phase123', 'checkpoints');
const phase123CheckpointParts = new Set(
  fs.existsSync(phase123CheckpointDir)
    ? fs.readdirSync(phase123CheckpointDir).filter(name => name.endsWith('.json')).map(name => norm(name.replace(/\.json$/, '')))
    : []
);

const remainingRows = workstock.candidates
  .filter(row => !researchedParts.has(norm(row.part_number)))
  .map(row => ({ ...row, part_number: norm(row.part_number) }));

// 4. Stored NEEDS_EVIDENCE candidates for remaining workstock parts: offline reuse only.
const needsDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {} });
const storedByPart = new Map();
for (const stored of Object.values(needsDoc.items || {})) {
  const part = norm(stored.part_number);
  if (!part) continue;
  if (!storedByPart.has(part)) storedByPart.set(part, []);
  storedByPart.get(part).push(stored);
}
const evidenceRegistry = new EbayEvidenceRegistry({
  path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json')
});
const engine = new EbayHighVolumeEngine({
  apiClient: {},
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: false,
  maxEnrichments: 0,
  evidenceRegistry
});

const storedCandidates = [];
for (const row of remainingRows) {
  const part = row.part_number;
  for (const stored of storedByPart.get(part) || []) {
    const raw = stored.raw_item || {};
    const itemId = raw.item_id || stored.listing_id;
    const detail = itemId ? evidenceRegistry.get(itemId) : null;
    const item = detail ? { ...raw, item_detail: detail } : raw;
    const knownPart = {
      part_number: part,
      description: `${row.part_description || ''} ${row.part_name || ''}`.trim(),
      category: row.part_category || '',
      models: Array.isArray(row.compatible_models) ? row.compatible_models : []
    };
    const classification = engine.classifyPart(part, [knownPart]);
    const verdict = engine.evaluateOffer(item, part, classification, { evaluateBothMarkets: true });
    const offer = verdict.decision === 'ACCEPT' ? verdict.offer : null;
    storedCandidates.push({
      part_number: part,
      marketplace: String(stored.marketplace || raw.marketplace || '').toUpperCase(),
      item_id: itemId,
      title: raw.title || stored.title || '',
      mpn: raw.mpn || stored.evidence?.mpn || '',
      brand: raw.brand || stored.evidence?.brand || '',
      seller_name: raw.seller_name || '',
      price: raw.price?.value ?? stored.evidence?.price ?? null,
      currency: raw.price?.currency || stored.evidence?.currency || 'EUR',
      decision: verdict.decision,
      active_status: verdict.decision === 'ACCEPT'
        ? 'READY_FOR_IMPORT'
        : (verdict.decision === 'REJECT' ? 'REJECTED' : 'NEEDS_EVIDENCE'),
      first_blocking_step: verdict.first_blocking_step || null,
      reason_codes: verdict.reason_codes || [],
      evidence_gaps: verdict.evidence_gaps || [],
      match_type: verdict.match_type || null,
      product_identity_proof: {
        match_type: verdict.match_type || null,
        mpn: raw.mpn || '',
        brand: raw.brand || '',
        status: REGISTERED_MATCH_TYPES.has(verdict.match_type) && verdict.decision === 'ACCEPT'
          ? 'PROVEN'
          : 'NEEDS_EVIDENCE',
        product_evidence: offer?.evidence?.product || null
      },
      shipping_nl_decision: offer?.shipping_nl_decision
        || verdict.shipping?.shipping_nl_decision
        || stored.evidence?.shipping_status
        || (raw.shipping_evidence?.confirmed === true ? 'SHIPS_TO_NL_CONFIRMED' : 'SHIPPING_UNKNOWN'),
      shipping_de_decision: offer?.shipping_de_decision
        || verdict.shipping?.shipping_de_decision
        || ((raw.shipping_evidence_de?.delivery_country === 'DE' && raw.shipping_evidence_de?.confirmed === true)
          ? 'SHIPS_TO_DE_CONFIRMED'
          : 'SHIPPING_UNKNOWN'),
      shipping_nl_evidence: offer?.shipping_nl_evidence || raw.shipping_evidence || null,
      shipping_de_evidence: offer?.shipping_de_evidence || raw.shipping_evidence_de || null,
      ships_to_nl: offer?.ships_to_nl === true || raw.shipping_evidence?.confirmed === true,
      ships_to_de: offer?.ships_to_de === true,
      affiliate_url: offer?.affiliate_url || raw.affiliate_url || null,
      detail_source: detail ? 'EBAY_EVIDENCE_REGISTRY_REUSE' : 'STORED_CANDIDATE_RAW_ITEM',
      stored_original_evidence_at: stored.original_evidence_at || null,
      source: 'PHASE124_OFFLINE_STORED_CANDIDATE',
      commercial_priority: { group: row.phase123_priority, rank: row.rank },
      offer
    });
  }
}

// 5. Group the stored Phase 123 REVIEW pool by blocker without re-evaluating it.
function blockerGroups(candidate) {
  const matchType = candidate.match_type
    || candidate.product_identity_proof?.match_type
    || '';
  const gaps = Array.isArray(candidate.evidence_gaps) ? candidate.evidence_gaps : [];
  const reasons = Array.isArray(candidate.reason_codes) ? candidate.reason_codes : [];
  const shippingNl = candidate.shipping_nl_decision || '';
  const shippingDe = candidate.shipping_de_decision || '';
  const decision = candidate.decision
    || (candidate.active_status === 'REJECTED' ? 'REJECT'
      : (candidate.active_status === 'NEEDS_EVIDENCE' ? 'REVIEW' : 'REVIEW'));
  const groups = [];
  const contradictory = decision === 'REJECT'
    || reasons.some(code => /CONFLICT|CONTRADICT|PART_NUMBER_MISMATCH|PRODUCT_TYPE_CONFLICT/.test(code));
  if (contradictory) groups.push('contradictory_evidence');
  if (matchType === 'TITLE_ONLY_NEEDS_EVIDENCE'
    || /NEEDS_EVIDENCE/.test(matchType)
    || candidate.first_blocking_step === 'PRODUCT_IDENTITY_EVIDENCE_MISSING'
    || candidate.product_identity_proof?.status === 'NEEDS_EVIDENCE') {
    groups.push('product_identity_missing');
  }
  if (gaps.includes('LISTING_MPN') || matchType === 'TITLE_ONLY_NEEDS_EVIDENCE') groups.push('mpn_missing');
  if (gaps.some(gap => /PRODUCT_TYPE/.test(gap)) || reasons.some(code => /PRODUCT_TYPE/.test(code))) {
    groups.push('product_type_unclear');
  }
  if (gaps.some(gap => /BUNDLE|PACKAGE|KIT/.test(gap)) || reasons.some(code => /BUNDLE_OR_KIT|PACKAGE_QUANTITY/.test(code))) {
    groups.push('packaging_unclear');
  }
  if (shippingNl !== 'SHIPS_TO_NL_CONFIRMED') groups.push('nl_shipping_proof_missing');
  if (shippingDe !== 'SHIPS_TO_DE_CONFIRMED') groups.push('de_shipping_proof_missing');
  return groups;
}
function countGroups(list, candidates) {
  const counts = {
    candidates: candidates.length,
    product_identity_missing: 0,
    mpn_missing: 0,
    product_type_unclear: 0,
    packaging_unclear: 0,
    nl_shipping_proof_missing: 0,
    de_shipping_proof_missing: 0,
    contradictory_evidence: 0
  };
  for (const candidate of candidates) {
    for (const group of blockerGroups(candidate)) counts[group] += 1;
  }
  return { [list]: counts };
}
const reviewRecovery = readJson(path.join(projectRoot, 'output', 'phase123', 'review_recovery.json'), {});
const carryoverRecovery = (reviewRecovery.per_candidate || []).map(candidate => ({
  ...candidate,
  decision: candidate.decision
}));
const carryoverBatchReview = [];
for (const part of (phase123Results.parts || [])) {
  for (const candidate of (part.review_candidates || [])) {
    carryoverBatchReview.push({
      ...candidate,
      decision: candidate.active_status === 'NEEDS_EVIDENCE' || !candidate.decision ? 'REVIEW' : candidate.decision
    });
  }
}
const remainingStoredReview = storedCandidates.map(candidate => ({
  ...candidate,
  product_identity_proof: candidate.product_identity_proof
}));
const grouping = {
  note: 'Existing Phase 123 REVIEW candidates were not re-evaluated or fetched again; blockers are grouped from stored records. Only stored candidates on unprocessed workstock parts were evaluated offline (0 API calls).',
  phase123_review_recovery: countGroups('review_recovery', carryoverRecovery).review_recovery,
  phase123_batch_review: countGroups('batch_review', carryoverBatchReview).batch_review,
  remaining_workstock_stored_candidates: countGroups('stored_candidates', remainingStoredReview).stored_candidates,
  phase123_review_recovery_decisions: reviewRecovery.decision_counts || null
};

const acceptedCandidates = storedCandidates.filter(row => row.decision === 'ACCEPT');
const reviewReevaluation = {
  schema_version: 'phase124-review-reevaluation-v1',
  phase: '124',
  generated_at: new Date().toISOString(),
  network_calls: 0,
  registery_reuse_count: storedCandidates.filter(row => row.detail_source === 'EBAY_EVIDENCE_REGISTRY_REUSE').length,
  workstock_stored_candidates: {
    parts_with_candidates: new Set(storedCandidates.map(row => row.part_number)).size,
    candidates_evaluated: storedCandidates.length,
    decisions: storedCandidates.reduce((acc, row) => {
      acc[row.decision] = (acc[row.decision] || 0) + 1;
      return acc;
    }, {}),
    accepted_candidates: acceptedCandidates.map(row => ({
      part_number: row.part_number,
      marketplace: row.marketplace,
      item_id: row.item_id,
      match_type: row.match_type,
      shipping_nl_decision: row.shipping_nl_decision,
      shipping_de_decision: row.shipping_de_decision
    })),
    per_candidate: storedCandidates
  },
  phase123_carryover_grouping: grouping
};
writeJson(path.join(outDir, 'review_reevaluation.json'), reviewReevaluation);

// 6. Workstock resume state and per-part / per-destination checkpoints.
function coverageGroup(part) {
  const nl = nlBuyable.has(part);
  const de = deBuyable.has(part);
  if (!nl && !de) return 'P0';
  if (nl && !de) return 'P1';
  if (!nl && de) return 'P2';
  return 'BOTH';
}
function targetsForGroup(group) {
  if (group === 'P1') {
    return [
      { marketplace: 'EBAY_NL', deliveryCountry: 'DE' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'DE' }
    ];
  }
  if (group === 'P2') {
    return [
      { marketplace: 'EBAY_NL', deliveryCountry: 'NL' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'NL' }
    ];
  }
  return [
    { marketplace: 'EBAY_NL', deliveryCountry: 'NL' },
    { marketplace: 'EBAY_NL', deliveryCountry: 'DE' },
    { marketplace: 'EBAY_DE', deliveryCountry: 'DE' },
    { marketplace: 'EBAY_DE', deliveryCountry: 'NL' }
  ];
}
const acceptedPartSet = new Set(acceptedCandidates.map(row => row.part_number));
const decisionsByPart = new Map();
for (const candidate of storedCandidates) {
  const list = decisionsByPart.get(candidate.part_number) || [];
  list.push({ decision: candidate.decision, item_id: candidate.item_id, marketplace: candidate.marketplace });
  decisionsByPart.set(candidate.part_number, list);
}

const resumeRows = [];
const pendingCheckpoints = [];
for (const row of remainingRows) {
  const part = row.part_number;
  const liveGroup = coverageGroup(part);
  const nl = nlBuyable.has(part);
  const de = deBuyable.has(part);
  const storedDecisions = decisionsByPart.get(part) || [];
  const accepted = acceptedPartSet.has(part);
  const resume = {
    part_number: part,
    rank: row.rank,
    phase123_priority: row.phase123_priority,
    phase123_priority_label: row.phase123_priority_label,
    phase123_status: phase123BatchStatus.get(part) || 'NOT_STARTED',
    previously_researched: researchedParts.has(part),
    phase123_checkpoint_present: phase123CheckpointParts.has(part),
    phase123_checkpoint_complete: phase123CheckpointParts.has(part),
    current_buy_coverage: { nl, de, group: liveGroup },
    phase124_priority: liveGroup,
    missing_delivery_countries: liveGroup === 'P0' ? ['NL', 'DE']
      : (liveGroup === 'P1' ? ['DE'] : (liveGroup === 'P2' ? ['NL'] : [])),
    stored_candidate_count: storedDecisions.length,
    stored_candidate_decisions: storedDecisions,
    offline_recovery: accepted ? 'ACCEPT_RECOVERED' : (storedDecisions.length > 0 ? 'NEEDS_EVIDENCE' : null),
    action: accepted
      ? 'OFFLINE_RECOVERY_ACCEPT'
      : (liveGroup === 'BOTH' ? 'SKIP_ALREADY_BUYABLE_BOTH' : 'NEEDS_LIVE_ACQUISITION'),
    requires_new_evidence: !accepted && liveGroup !== 'BOTH'
  };
  resumeRows.push(resume);

  if (accepted || liveGroup === 'BOTH') continue;
  const plan = buildQueryPlan(part, { maxQueries: 1 });
  const targetList = targetsForGroup(liveGroup);
  const marketplaces = {};
  for (const target of targetList) {
    const ledgerKey = `${target.marketplace}:${target.deliveryCountry}`;
    marketplaces[ledgerKey] = {
      planned_queries: plan.map(query => ({ query, status: 'OPEN', attempts: 0 })),
      answered_queries: [],
      open_queries: plan.length,
      api_calls: 0,
      raw_results: 0,
      client_passed: 0,
      client_rejected: 0,
      client_rejection_reasons: {},
      rejected_items: [],
      items_seen: 0,
      errors: [],
      last_error: null,
      last_attempt_at: null
    };
  }
  const now = new Date().toISOString();
  const checkpoint = {
    part_number: part,
    phase123_group: row.phase123_priority,
    phase124_group: liveGroup,
    phase123_rank: row.rank,
    phase123_status: resume.phase123_status,
    planned_at: now,
    plan,
    marketplaces,
    candidates: { active: [], review: [], rejected: [] },
    complete: false,
    decision: null,
    mode: 'exact',
    status: 'PENDING_QUOTA',
    quota_remaining_at_plan: quotaRemaining,
    quota_reset: quotaBefore.search_quota?.reset || null,
    note: 'Resume checkpoint before any live call; quota is below the safety reserve. Existing Phase 123 complete checkpoints were not touched.',
    updated_at: now
  };
  const checkpointPath = path.join(checkpointDir, `${part}.json`);
  writeJson(checkpointPath, checkpoint);
  pendingCheckpoints.push(part);
}

const resumeSummary = {
  schema_version: 'phase124-workstock-resume-v1',
  phase: '124',
  generated_at: new Date().toISOString(),
  source_workstock: 'output/phase123/commercial_workstock.json',
  phase123_workstock_selected: workstock.summary?.workstock_count ?? workstock.candidates.length,
  phase123_researched_parts: researchedParts.size,
  remaining_at_start: remainingRows.length,
  remaining_reclassified_live: resumeRows.reduce((acc, row) => {
    acc[row.phase124_priority] = (acc[row.phase124_priority] || 0) + 1;
    return acc;
  }, {}),
  previously_deferred_quota: resumeRows.filter(row => row.phase123_status === 'DEFERRED_QUOTA').length,
  stored_candidate_parts: new Set(storedCandidates.map(row => row.part_number)).size,
  offline_recovered_parts: acceptedCandidates.map(row => row.part_number),
  pending_live_acquisition_parts: pendingCheckpoints.length,
  pending_live_acquisition_by_group: resumeRows
    .filter(row => row.action === 'NEEDS_LIVE_ACQUISITION')
    .reduce((acc, row) => {
      acc[row.phase124_priority] = (acc[row.phase124_priority] || 0) + 1;
      return acc;
    }, {}),
  previously_researched_skipped: resumeRows.filter(row => row.previously_researched).length,
  intentionally_not_requeued_in_batch_03: resumeRows.filter(row => row.phase123_status === 'DEFERRED_QUOTA').length,
  checkpoint_dir: 'output/phase124/checkpoints',
  checkpoint_parts: pendingCheckpoints.length,
  original_phase123_checkpoints_untouched: true,
  rows: resumeRows
};
writeJson(path.join(outDir, 'workstock_resume.json'), resumeSummary);
writeJson(path.join(outDir, 'checkpoint_index.json'), {
  schema_version: 'phase124-checkpoint-index-v1',
  phase: '124',
  generated_at: new Date().toISOString(),
  phase123_complete_checkpoints: phase123CheckpointParts.size,
  phase124_pending_checkpoints: pendingCheckpoints.length,
  phase124_pending_parts: pendingCheckpoints,
  offline_recovered_parts: acceptedCandidates.map(row => row.part_number)
});

console.log(JSON.stringify({
  production_commit: version.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  coverage: coverageBaseline.strict_measured,
  quota: quotaGate,
  workstock: {
    remaining_at_start: remainingRows.length,
    remaining_reclassified_live: resumeSummary.remaining_reclassified_live,
    stored_candidate_parts: resumeSummary.stored_candidate_parts,
    stored_candidates_evaluated: storedCandidates.length,
    decisions: reviewReevaluation.workstock_stored_candidates.decisions,
    accepted: reviewReevaluation.workstock_stored_candidates.accepted_candidates,
    pending_live_acquisition_parts: pendingCheckpoints.length
  },
  carryover_grouping: grouping
}, null, 2));
