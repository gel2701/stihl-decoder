#!/usr/bin/env node
/**
 * scripts/phase117_evidence_recovery.mjs
 *
 * Phase 117 — measure what the existing archive can still prove, then prepare
 * bounded owner releases for the candidates that become READY.
 *
 * It uses `src/affiliate/AmazonEvidenceRecovery.js` for the recovery and
 * `evaluateAmazonCandidate()` for every status. Nothing is fetched, nothing is
 * invented and nothing is activated here.
 *
 * Usage:
 *   node scripts/phase117_evidence_recovery.mjs
 *   node scripts/phase117_evidence_recovery.mjs --write
 */

import fs from 'node:fs';
import path from 'node:path';

import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { buildObservationIndex, enrichCandidate } from '../src/affiliate/AmazonEvidenceRecovery.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const write = process.argv.includes('--write');
const outDir = path.join(projectRoot, 'output', 'phase117');
fs.mkdirSync(outDir, { recursive: true });

const APPROVAL_PREFIX = 'PHASE117-OWNER-RELEASE-2026-12-15';
const RELEASE_PREFIX = '117a';
const MAX_PER_RELEASE = 15;
const TIER_RANK = { A: 0, B: 1, C: 2, D: 3, E: 4 };
const COMMERCIAL_TIER = {
  FIRST_BUY_OPTION: 'A',
  FIRST_AMAZON_LINK: 'B',
  NEW_MARKETPLACE_LINK: 'D',
  EXTRA_AMAZON_OPTION: 'E'
};

const env = {
  AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

const nowMs = Date.now();
const registry = new VerifiedOfferRegistry({
  productionActivationAllowed: false,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
registry.loadFromFile();

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function tierRankOf(tier) {
  return Object.prototype.hasOwnProperty.call(TIER_RANK, tier) ? TIER_RANK[tier] : 4;
}

const index = buildObservationIndex({ root: projectRoot, now: nowMs });

// Current production snapshot: what a part already has decides its priority.
const coverageBefore = readJson(path.join(outDir, 'coverage_before.json'));
const buyableBefore = readJson(path.join(outDir, 'buyable_parts_before.json'));
const buyableParts = new Set(
  (Array.isArray(buyableBefore?.buyable_part_numbers) ? buyableBefore.buyable_part_numbers : [])
    .map(value => String(value).replace(/[^0-9]/g, ''))
    .filter(Boolean)
);
const amazonPartsWithLink = new Set();
const amazonDeParts = new Set();
for (const [key, markets] of Object.entries(buyableBefore?.marketplace_by_part || {})) {
  const list = Array.isArray(markets) ? markets : Object.keys(markets || {});
  if (list.some(market => /^amazon\./i.test(String(market)))) amazonPartsWithLink.add(key);
  if (list.includes('amazon.de')) amazonDeParts.add(key);
}
const phase115bPlan = readJson(path.join(projectRoot, 'output', 'phase115b', 'phase115b_plan.json'));
const commercialPriorityByKey = new Map();
for (const row of (Array.isArray(phase115bPlan?.rows) ? phase115bPlan.rows : [])) {
  const tier = COMMERCIAL_TIER[String(row.priority_label || '')];
  if (tier) commercialPriorityByKey.set(`${row.part_number}|${row.marketplace}|${row.asin}`, tier);
}

const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
const seen = new Set();
const rows = [];
const enrichedByKey = new Map();
const statusCounts = {};
const reasons = {};
const recovered = { brand: 0, delivery: 0, title: 0, gtin: 0 };
const candidateRows = [];
let conflicts = 0;

for (const candidate of source.candidates) {
  const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const enrichment = enrichCandidate(candidate, index, { now: nowMs });
  const enriched = enrichment.candidate;
  if (enrichment.recovery.part_conflict) conflicts += 1;
  if (enrichment.recovery.recovered.brand) recovered.brand += 1;
  if (enrichment.recovery.recovered.ships_to_nl === true || enrichment.recovery.recovered.ships_to_de === true) recovered.delivery += 1;
  if (enrichment.recovery.recovered.product_title) recovered.title += 1;
  if (enrichment.recovery.recovered.ean_gtin) recovered.gtin += 1;
  enrichedByKey.set(key, enriched);

  const evaluation = evaluateAmazonCandidate({ candidate: { ...enriched }, registry, env, now: nowMs });
  statusCounts[evaluation.status] = (statusCounts[evaluation.status] || 0) + 1;
  candidateRows.push({
    part_number: enriched.part_number,
    asin: enriched.asin,
    marketplace: enriched.marketplace,
    status: evaluation.status,
    evidence_route: evaluation.evidence.evidence_route || null,
    reasons: (evaluation.reasons || []).slice(0, 4),
    recovered_fields: enrichment.recovery.provenance.map(entry => entry.field),
    observation_date: enrichment.recovery.observation?.checked_at || null
  });
  for (const reason of evaluation.reasons || []) {
    const code = String(reason).split(':')[0];
    reasons[code] = (reasons[code] || 0) + 1;
  }
  if (evaluation.status !== 'READY_FOR_ACTIVATION') continue;

  const noBuyOption = !buyableParts.has(enriched.part_number);
  const noAmazonLink = !amazonPartsWithLink.has(enriched.part_number);
  const newDeCoverage = enriched.marketplace === 'amazon.de' && !amazonDeParts.has(enriched.part_number);
  const measuredTier = noBuyOption ? 'A' : (noAmazonLink ? 'B' : (newDeCoverage ? 'D' : 'E'));
  const plannedTier = commercialPriorityByKey.get(key) || null;
  const tier = plannedTier && tierRankOf(plannedTier) < tierRankOf(measuredTier) ? plannedTier : measuredTier;
  rows.push({
    key,
    part_number: enriched.part_number,
    asin: enriched.asin,
    marketplace: enriched.marketplace,
    route: evaluation.evidence.evidence_route || null,
    route_label: evaluation.evidence.gateway || null,
    listing_observed_at: evaluation.evidence.listing_observed_at || null,
    tier,
    commercial_priority: plannedTier,
    no_buy_option_before: noBuyOption,
    no_amazon_link_before: noAmazonLink,
    new_de_coverage: newDeCoverage,
    recovered_fields: enrichment.recovery.provenance.map(entry => entry.field),
    recovered_from: enrichment.recovery.observation
  });
}

rows.sort((a, b) => {
  const diff = tierRankOf(a.tier) - tierRankOf(b.tier);
  if (diff !== 0) return diff;
  return String(a.part_number).localeCompare(String(b.part_number)) || a.marketplace.localeCompare(b.marketplace);
});

const partsByAsin = new Map();
for (const candidate of source.candidates) {
  const list = partsByAsin.get(candidate.asin) || new Set();
  list.add(candidate.part_number);
  partsByAsin.set(candidate.asin, list);
}
const multiPartAsins = [...partsByAsin.entries()].filter(([, parts]) => parts.size > 1);

const releases = [];
for (let index2 = 0; index2 < rows.length; index2 += MAX_PER_RELEASE) {
  const batch = rows.slice(index2, index2 + MAX_PER_RELEASE);
  if (batch.length === 0) continue;
  const number = releases.length + 1;
  releases.push({ release: `${RELEASE_PREFIX}${number}`, approval_id: `${APPROVAL_PREFIX}-A${number}`, rows: batch });
}

const measurement = {
  phase: 'PHASE117',
  generated_at: new Date(nowMs).toISOString(),
  archive_phases: index.phases.length,
  observations_read: index.observations_read,
  candidates_measured: seen.size,
  statuses: statusCounts,
  routes: {
    ready: rows.length,
    route_a: rows.filter(row => row.route === 'INDEPENDENT_ASIN_VERIFIED').length,
    route_b: rows.filter(row => row.route === 'AMAZON_LISTING_COMPATIBLE').length
  },
  recovered: { ...recovered, part_conflicts: conflicts },
  tiers: ['A', 'B', 'C', 'D', 'E'].reduce((acc, tier) => {
    acc[tier] = rows.filter(row => row.tier === tier).length;
    return acc;
  }, {}),
  top_reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 15),
  asins_with_two_parts: multiPartAsins.length,
  ready_rows: rows.map(({ key, ...rest }) => rest),
  candidates: candidateRows.sort((a, b) => a.part_number.localeCompare(b.part_number) || a.marketplace.localeCompare(b.marketplace) || String(a.asin).localeCompare(String(b.asin)))
};

fs.writeFileSync(path.join(outDir, 'phase117_evidence_recovery.json'), JSON.stringify(measurement, null, 2) + '\n', 'utf8');

const lines = [
  '# Phase 117 — evidence recovery (measured, read only)',
  '',
  `Measured: ${measurement.generated_at}`,
  `Archive phases read: ${measurement.archive_phases} · observations: ${measurement.observations_read}`,
  `Candidates measured: ${measurement.candidates_measured}`,
  '',
  '| Measurement | Value |',
  '| --- | ---: |',
  `| READY after recovery | ${rows.length} |`,
  `| Route A | ${measurement.routes.route_a} |`,
  `| Route B | ${measurement.routes.route_b} |`,
  `| Brand recovered | ${recovered.brand} |`,
  `| Delivery recovered | ${recovered.delivery} |`,
  `| Title recovered | ${recovered.title} |`,
  `| GTIN recovered | ${recovered.gtin} |`,
  `| Candidates with conflicting part evidence | ${conflicts} |`,
  `| Tier A (first buy option) | ${measurement.tiers.A} |`,
  `| Tier B (first Amazon link) | ${measurement.tiers.B} |`,
  `| Tier C (GSC priority) | ${measurement.tiers.C} |`,
  `| Tier D (new amazon.de coverage) | ${measurement.tiers.D} |`,
  `| Tier E (extra offer) | ${measurement.tiers.E} |`,
  `| NEEDS_EVIDENCE | ${statusCounts.NEEDS_EVIDENCE || 0} |`,
  `| REJECTED | ${statusCounts.REJECTED || 0} |`,
  '',
  '## Top reasons after recovery',
  '',
  ...measurement.top_reasons.map(([reason, count]) => `- \`${reason}\`: ${count}`),
  '',
  '## Ready candidates by tier',
  '',
  ...rows.map(row => `- **${row.tier}** ${row.part_number} · ${row.asin} · ${row.marketplace} · route ${row.route_label} · recovered: ${row.recovered_fields.join(', ') || 'none'}`),
  ''
];
fs.writeFileSync(path.join(outDir, 'phase117_evidence_recovery.md'), lines.join('\n') + '\n', 'utf8');

if (write) {
  for (const release of releases) {
    const doc = {
      phase: 'PHASE117',
      release: release.release,
      approval_id: release.approval_id,
      released_by: 'project_owner',
      released_at: new Date(nowMs).toISOString(),
      max_candidates: MAX_PER_RELEASE,
      instruction: 'Activate every recovered candidate in this bounded batch through the existing activate-released route. The server re-runs the same evidence evaluation, Two-Gate, duplicate and registry rules for every candidate.',
      candidates: release.rows.map(row => {
        const enriched = enrichedByKey.get(row.key) || {};
        return {
          part_number: enriched.part_number,
          asin: enriched.asin,
          marketplace: enriched.marketplace,
          product_title: enriched.product_title || '',
          description: enriched.description || '',
          bullets: Array.isArray(enriched.bullets) ? enriched.bullets : [],
          brand: enriched.brand || '',
          brand_source: enriched.brand_source || null,
          brand_evidence_status: enriched.brand_evidence_status || null,
          brand_evidence_confidence: enriched.brand_evidence_confidence || null,
          manufacturer_part_number: enriched.manufacturer_part_number || null,
          manufacturer_part_number_source: enriched.manufacturer_part_number_source || null,
          ean_gtin: enriched.ean_gtin || null,
          gtin_source: enriched.gtin_source || null,
          model_compatibility: Array.isArray(enriched.model_compatibility) ? enriched.model_compatibility : null,
          checked_at: enriched.checked_at || null,
          listing_observed_at: enriched.listing_observed_at || null,
          delivery_status: enriched.delivery_status || null,
          delivery_evidence: enriched.delivery_evidence || null,
          delivery_reason: enriched.delivery_reason || null,
          delivery_destination_context: enriched.delivery_destination_context || null,
          delivery_evidence_date: enriched.delivery_evidence_date || null,
          ships_to_nl: enriched.ships_to_nl ?? null,
          ships_to_de: enriched.ships_to_de ?? null,
          last_shipping_verified_de: enriched.last_shipping_verified_de || null,
          shipping_evidence_de: enriched.shipping_evidence_de || null,
          shipping_evidence_url: enriched.shipping_evidence_url || null,
          shipping_evidence_description: enriched.shipping_evidence_description || null,
          shipping_checked_at: enriched.shipping_checked_at || null,
          independent_evidence_url: enriched.independent_evidence_url || null,
          independent_evidence_scope: enriched.independent_evidence_scope || null,
          independent_evidence_checked_at: enriched.independent_evidence_checked_at || null,
          source: 'EVIDENCE_RECOVERY_ARCHIVE',
          archive_phase: enriched.archive_phase || null,
          archive_path: enriched.archive_path || null,
          evidence_recovery: enriched.evidence_recovery || null,
          priority: 10,
          evidence_route: row.route,
          tier: row.tier
        };
      })
    };
    fs.writeFileSync(
      path.join(projectRoot, 'data', 'affiliate', `amazon_owner_release_${release.release}.json`),
      JSON.stringify(doc, null, 2) + '\n',
      'utf8'
    );
  }
  fs.writeFileSync(
    path.join(outDir, 'phase117_release_plan.json'),
    JSON.stringify({
      generated_at: measurement.generated_at,
      releases: releases.map(release => ({
        release: release.release,
        approval_id: release.approval_id,
        rows: release.rows.map(({ key, ...rest }) => rest)
      }))
    }, null, 2) + '\n',
    'utf8'
  );
}

console.log(JSON.stringify({
  archive_phases: index.phases.length,
  observations_read: index.observations_read,
  candidates_measured: seen.size,
  statuses: statusCounts,
  ready: rows.length,
  routes: measurement.routes,
  tiers: measurement.tiers,
  recovered: measurement.recovered,
  releases: releases.length,
  asins_with_two_parts: multiPartAsins.length
}, null, 2));
