#!/usr/bin/env node
/**
 * scripts/phase115b_release_plan.mjs
 *
 * Phase 115B — turn the measured Phase 115 stock into a bounded series of owner
 * releases, ordered by commercial value.
 *
 * Inputs (all read-only):
 *   - the Phase 115 measurement (108 ready combinations),
 *   - every committed owner release (a handled combination is never re-sent),
 *   - the evidence archive, per phase, so the best already-recorded check for a
 *     part-ASIN-marketplace key is used (Phase 115B section 7: complete proof
 *     from existing archives, never invent it),
 *   - a production snapshot of `/api/database-monitor/buyable-parts.json`
 *     (priority from live coverage, not from a guess).
 *
 * It never calls Amazon, never writes the queue, registry or overlay. Writes:
 * the release documents `data/affiliate/amazon_owner_release_115b*.json` and
 * one plan artifact in `output/phase115b/`.
 *
 * Priority (section 3):
 *   A  — the part has no buy option at all (Amazon or eBay),
 *   B  — the part has an eBay link but no Amazon link,
 *   C1 — the part has an Amazon link on the other marketplace only,
 *   C2 — the part already has an Amazon link on this marketplace too.
 * Within a priority: OEM first, then NL, then the newest archive check.
 *
 * Packaging: a title that names a quantity or a set is never released. Those
 * candidates stay NEEDS_EVIDENCE until the sold quantity is proven.
 *
 * Usage:
 *   node scripts/phase115b_release_plan.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ARCHIVE_PHASES, readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { collectAmazonActiveOfferSet, activeOfferKey } from '../src/affiliate/AmazonActiveOfferSet.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argValue = name => {
  const hit = args.find(arg => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : '';
};

const OUT_DIR = path.resolve(ROOT, argValue('out') || path.join('output', 'phase115b'));
const PRODUCTION_FILE = path.resolve(ROOT, argValue('production') || path.join(OUT_DIR, 'production_buyable_parts.json'));
const MEASUREMENT_FILE = path.resolve(ROOT, argValue('measurement') || path.join('output', 'phase115', 'phase115_acquisition.json'));
const RELEASE_DIR = path.join(ROOT, 'data', 'affiliate');
const BATCH_MAX = 15;
const APPROVAL_PREFIX = 'PHASE115B-OWNER-RELEASE-2026-12-14';
const OWN_RELEASE_RE = /^amazon_owner_release_115b\d*\.json$/;

const clean = value => (typeof value === 'string' ? value.trim() : '');
const offerKey = candidate => `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;

/**
 * A quantity or set marker in the title means the buyer may receive several
 * pieces. The packaging gate does not catch every such title, so the release
 * keeps them out instead of publishing a 4-pack as one part.
 */
const QUANTITY_OR_SET_RE = /(?:^|\s)\d{1,3}\s*(?:stk|stks|stuks|stück|stueck|st\.|pieces|pcs|teil|teile|tlg)\b|\b\d{1,2}\s*x\s*\d|(?:set|satz|kit)\b|kompleet|compleet|complete\b|vollständig/i;

const isOem = candidate => /^stihl$/i.test(clean(candidate.brand));

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function priorReleaseKeys() {
  const keys = new Set();
  const docs = fs.readdirSync(RELEASE_DIR)
    .filter(name => /^amazon_owner_release_[a-z0-9_-]+\.json$/.test(name))
    .filter(name => !OWN_RELEASE_RE.test(name))
    .sort();
  for (const name of docs) {
    const doc = readJson(path.join(RELEASE_DIR, name), null);
    for (const candidate of Array.isArray(doc?.candidates) ? doc.candidates : []) {
      const part = PartNormalizer.normalizePartNumber(candidate.part_number);
      const asin = clean(candidate.asin).toUpperCase();
      const marketplace = clean(candidate.marketplace).toLowerCase();
      if (part && asin && marketplace) keys.add(`${part}|${marketplace}|${asin}`);
    }
  }
  return keys;
}

const measurement = readJson(MEASUREMENT_FILE, null);
if (!measurement || !Array.isArray(measurement.ready_candidates)) {
  console.error(`measurement missing or invalid: ${path.relative(ROOT, MEASUREMENT_FILE)}`);
  process.exit(1);
}

const production = readJson(PRODUCTION_FILE, null);
if (!production || typeof production.marketplace_by_part !== 'object' || production.marketplace_by_part === null) {
  console.error(`production buyable snapshot missing or invalid: ${path.relative(ROOT, PRODUCTION_FILE)}`);
  process.exit(1);
}
const marketplacesByPart = production.marketplace_by_part;

// Per phase, so the best already-recorded check wins. The single-pass reader
// keeps the oldest check for a key; a later phase may hold the brand or the
// delivery fact that the oldest one lacks.
const archiveByKey = new Map();
const perPhaseCounts = {};
let order = 0;
for (const phase of ARCHIVE_PHASES) {
  const result = readEvidenceArchiveSource({ phases: [phase], maxCandidates: 100000 });
  perPhaseCounts[phase] = result.candidates.length;
  for (const candidate of result.candidates) {
    const key = offerKey(candidate);
    const entry = { order: order++, phase, candidate, score: 0 };
    entry.score = (candidate.ships_to_nl === true ? 4 : 0)
      + (candidate.ships_to_de === true ? 2 : 0)
      + (clean(candidate.brand) ? 1 : 0);
    const existing = archiveByKey.get(key);
    if (!existing || entry.score > existing.score || (entry.score === existing.score && entry.order > existing.order)) {
      archiveByKey.set(key, entry);
    }
  }
}

const registry = new VerifiedOfferRegistry({ productionActivationAllowed: false });
if (typeof registry.loadFromFile === 'function') {
  try { registry.loadFromFile(); } catch { /* baseline absent: every candidate fails closed */ }
}
const activeSet = collectAmazonActiveOfferSet();
const activeKeys = new Set(
  activeSet.merged_offers
    .filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE')
    .map(activeOfferKey)
    .filter(Boolean)
);
const knownKeys = new Set(
  activeSet.merged_offers
    .map(activeOfferKey)
    .filter(Boolean)
);

const handled = priorReleaseKeys();
const now = Date.now();

// Candidate universe: the measured ready list plus every key whose recorded
// proof becomes complete when the newest archive check is used.
const measuredKeys = new Set(measurement.ready_candidates.map(record => {
  const part = PartNormalizer.normalizePartNumber(record.part_number);
  return `${part}|${clean(record.marketplace).toLowerCase()}|${clean(record.asin).toUpperCase()}`;
}));

const rows = [];
for (const [key, entry] of archiveByKey) {
  const payload = entry.candidate;
  if (handled.has(key)) continue;
  const alreadyActive = activeKeys.has(key);
  const evaluation = alreadyActive ? { status: 'ALREADY_ACTIVE', reasons: [] } : evaluateAmazonCandidate({ candidate: payload, registry, env: process.env, now });
  const inRegistry = knownKeys.has(key);
  const row = {
    key,
    part_number: payload.part_number,
    asin: payload.asin,
    marketplace: payload.marketplace,
    archive_phase: entry.phase,
    product_title: clean(payload.product_title),
    brand: clean(payload.brand),
    from_measurement: measuredKeys.has(key),
    prior_release: false,
    already_active_baseline: alreadyActive,
    in_registry_not_active: inRegistry && !alreadyActive,
    packaging_review: QUANTITY_OR_SET_RE.test(clean(payload.product_title)),
    oem: isOem(payload),
    status: evaluation.status,
    reasons: (evaluation.reasons || []).slice(0, 5),
    payload
  };
  const markets = Array.isArray(marketplacesByPart[row.part_number]) ? marketplacesByPart[row.part_number].map(String) : [];
  row.production_markets = markets;
  if (markets.length === 0) { row.priority = 'A'; row.priority_label = 'FIRST_BUY_OPTION'; }
  else if (!markets.some(market => market.startsWith('amazon.'))) { row.priority = 'B'; row.priority_label = 'FIRST_AMAZON_LINK'; }
  else if (!markets.includes(row.marketplace)) { row.priority = 'C1'; row.priority_label = 'NEW_MARKETPLACE_LINK'; }
  else { row.priority = 'C2'; row.priority_label = 'EXTRA_AMAZON_OPTION'; }
  rows.push(row);
}

const releasable = rows.filter(row => row.status === 'READY_FOR_ACTIVATION' && !row.packaging_review);

const PRIORITY_RANK = { A: 0, B: 1, C1: 2, C2: 3 };
const ordered = [...releasable].sort((a, b) => {
  const rank = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (rank !== 0) return rank;
  if (a.oem !== b.oem) return a.oem ? -1 : 1;
  const aNl = a.marketplace === 'amazon.nl' ? 0 : 1;
  const bNl = b.marketplace === 'amazon.nl' ? 0 : 1;
  if (aNl !== bNl) return aNl - bNl;
  return String(b.archive_phase || '').localeCompare(String(a.archive_phase || '')) || a.part_number.localeCompare(b.part_number);
});

// One candidate per part per release keeps a single part from filling a batch,
// but a second offer on the same part still gets its own later batch.
const releases = [];
{
  const pending = [...ordered];
  while (pending.length > 0) {
    const batch = [];
    const usedParts = new Set();
    for (let index = 0; index < pending.length && batch.length < BATCH_MAX;) {
      const row = pending[index];
      if (usedParts.has(row.part_number)) { index += 1; continue; }
      batch.push(row);
      usedParts.add(row.part_number);
      pending.splice(index, 1);
    }
    if (batch.length > 0) releases.push(batch);
  }
}

const releaseSummaries = [];
// The planner owns the `115b*` documents: a document that no longer holds a
// READY candidate is withdrawn instead of left behind as a dead release.
const plannedNames = new Set(releases.map((batch, index) => `amazon_owner_release_115b${index + 1}.json`));
for (const name of fs.readdirSync(RELEASE_DIR)) {
  if (OWN_RELEASE_RE.test(name) && !plannedNames.has(name)) {
    fs.rmSync(path.join(RELEASE_DIR, name));
  }
}
releases.forEach((batch, index) => {
  const name = `115b${index + 1}`;
  const approval = `${APPROVAL_PREFIX}-B${index + 1}`;
  const candidates = batch.map(row => ({
    ...row.payload,
    phase115b_priority: row.priority,
    phase115b_role: row.priority_label,
    phase115b_production_markets: row.production_markets,
    phase115b_evidence_phase: row.archive_phase
  }));
  const doc = {
    schema_version: '1.0.0',
    phase: '115b',
    release_name: name,
    approval_id: approval,
    released_by: 'owner instruction FASE 115B — Amazon Activation Expansion & First Buy-Link Growth',
    released_at: new Date(now).toISOString(),
    instruction: 'Activate each candidate only when it still passes every existing gate. This document reuses recorded archive evidence; it is not a discovery source.',
    max_candidates: BATCH_MAX,
    selection_rule: 'priority A first buy option, then B first Amazon link, then C1 new marketplace link, then C2 extra option; OEM first, NL first, one candidate per part per batch; no title that names a quantity or a set',
    candidates
  };
  fs.writeFileSync(path.join(RELEASE_DIR, `amazon_owner_release_${name}.json`), JSON.stringify(doc, null, 2) + '\n', 'utf8');
  const count = priority => batch.filter(row => row.priority === priority).length;
  releaseSummaries.push({
    release: name,
    approval_id: approval,
    candidates: candidates.length,
    priority_a: count('A'),
    priority_b: count('B'),
    priority_c1: count('C1'),
    priority_c2: count('C2'),
    amazon_nl: batch.filter(row => row.marketplace === 'amazon.nl').length,
    amazon_de: batch.filter(row => row.marketplace === 'amazon.de').length,
    recovered_from_later_archive_check: batch.filter(row => !row.from_measurement).length,
    parts: batch.map(row => row.part_number)
  });
});

const packagingHeld = rows.filter(row => row.status === 'READY_FOR_ACTIVATION' && row.packaging_review);
const blocked = rows.filter(row => row.status === 'NEEDS_EVIDENCE');
const rejected = rows.filter(row => row.status === 'REJECTED');

const plan = {
  schema_version: '1.0.0',
  phase: '115b',
  generated_at: new Date(now).toISOString(),
  policies: {
    reads_only: true,
    network_calls: 0,
    invented_evidence: false,
    production_snapshot: path.relative(ROOT, PRODUCTION_FILE),
    production_snapshot_generated_at: production.generatedAt || null,
    evidence_selection: 'per part-ASIN-marketplace key the recorded check with the most complete delivery and brand proof wins (newest on a tie)'
  },
  reconciliation: {
    measured_ready_phase115: measurement.ready_candidates.length,
    measured_keys_evaluated: rows.filter(row => row.from_measurement).length,
    recovered_from_later_archive_check: rows.filter(row => !row.from_measurement && row.status === 'READY_FOR_ACTIVATION').length,
    prior_release_excluded: handled.size,
    already_active_baseline: rows.filter(row => row.already_active_baseline).length,
    in_registry_not_active: rows.filter(row => row.in_registry_not_active).length,
    ready_now: rows.filter(row => row.status === 'READY_FOR_ACTIVATION').length,
    packaging_held: packagingHeld.length,
    needs_evidence: blocked.length,
    rejected: rejected.length,
    released: releases.reduce((sum, batch) => sum + batch.length, 0)
  },
  stats: {
    archive_keys: archiveByKey.size,
    per_phase_counts: perPhaseCounts,
    production_buyable_parts: Array.isArray(production.buyable_part_numbers) ? production.buyable_part_numbers.length : null
  },
  priority_counts: ordered.reduce((acc, row) => {
    acc[row.priority] = (acc[row.priority] || 0) + 1;
    return acc;
  }, {}),
  releases: releaseSummaries,
  packaging_held: packagingHeld.map(row => ({ part_number: row.part_number, asin: row.asin, marketplace: row.marketplace, title: row.product_title, status: row.status })),
  blockers: {
    needs_evidence: blocked.reduce((acc, row) => {
      const reason = (row.reasons || ['UNKNOWN'])[0];
      acc[reason] = (acc[reason] || 0) + 1;
      return acc;
    }, {}),
    rejected: rejected.reduce((acc, row) => {
      const reason = (row.reasons || ['UNKNOWN'])[0];
      acc[reason] = (acc[reason] || 0) + 1;
      return acc;
    }, {}),
    needs_evidence_total: blocked.length,
    rejected_total: rejected.length,
    needs_evidence_uncovered_parts: blocked.filter(row => row.priority === 'A' || row.priority === 'B').length
  },
  evidence_policy: {
    archive_keys_with_independent_evidence: rows.filter(row => row.payload.independent_evidence_url).length,
    archive_keys_with_asin_scope: rows.filter(row => String(row.payload.independent_evidence_scope || '').toUpperCase() === 'ASIN_PART_RELATION').length,
    measured_stock_asin_scope: rows.filter(row => row.from_measurement && String(row.payload.independent_evidence_scope || '').toUpperCase() === 'ASIN_PART_RELATION').length,
    note: 'The engine activates only on ASIN_PART_RELATION scope. The source ledger names no ASIN, so archive reuse cannot reach that scope.'
  },
  rows: rows.filter(row => row.from_measurement || row.status === 'READY_FOR_ACTIVATION' || row.packaging_review).map(row => ({
    part_number: row.part_number,
    asin: row.asin,
    marketplace: row.marketplace,
    title: row.product_title,
    brand: row.brand,
    status: row.status,
    reasons: row.reasons,
    from_measurement: row.from_measurement,
    packaging_review: row.packaging_review,
    priority: row.priority,
    priority_label: row.priority_label,
    production_markets: row.production_markets,
    oem: row.oem,
    archive_phase: row.archive_phase
  }))
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'phase115b_plan.json'), JSON.stringify(plan, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({
  reconciliation: plan.reconciliation,
  priority_counts: plan.priority_counts,
  releases: releaseSummaries.map(({ parts, ...rest }) => rest),
  out_file: path.relative(ROOT, path.join(OUT_DIR, 'phase115b_plan.json'))
}, null, 2));
