#!/usr/bin/env node
/**
 * scripts/phase116_practical_matching_measurement.mjs
 *
 * Phase 116 — measured effect of the restored practical matching policy.
 *
 * It re-runs the existing evidence archive and the two committed owner releases
 * through the current verifier (Route A / Route B / Route C) and writes:
 *   - output/phase116/phase116_routing.json
 *   - output/phase116/phase116_routing.md
 *
 * Read only: it never writes the registry, the queue, the overlay or a source.
 * Nothing is activated here.
 *
 * Usage:
 *   node scripts/phase116_practical_matching_measurement.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import {
  EVIDENCE_ROUTES,
  EVIDENCE_RULES_VERSION,
  MATCHING_POLICY_VERSION
} from '../src/affiliate/AmazonMatchingPolicy.js';
import {
  evaluateAmazonCandidate,
  loadOwnerRelease
} from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const outDir = path.join(projectRoot, 'output', 'phase116');
fs.mkdirSync(outDir, { recursive: true });

const env = {
  AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

const registry = new VerifiedOfferRegistry({
  productionActivationAllowed: false,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
registry.loadFromFile();

const now = Date.now();
const source = readEvidenceArchiveSource({ maxCandidates: 20000 });

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const coverageBefore = readJson(path.join(outDir, 'coverage_before.json'));
const buyableBefore = readJson(path.join(outDir, 'buyable_parts_before.json'));
const buyableParts = new Set(
  (Array.isArray(buyableBefore?.buyable_part_numbers) ? buyableBefore.buyable_part_numbers : [])
    .map(value => String(value).replace(/[^0-9]/g, ''))
    .filter(Boolean)
);
const restStock = readJson(path.join(projectRoot, 'output', 'phase115b', 'phase115b_plan.json'));
const priorityByKey = new Map();
for (const row of (Array.isArray(restStock?.rows) ? restStock.rows : [])) {
  priorityByKey.set(`${row.part_number}|${row.marketplace}|${row.asin}`, {
    priority: row.priority || null,
    priority_label: row.priority_label || null
  });
}
const amazonPartsWithLink = new Set();
const amazonDeParts = new Set();
for (const [key, markets] of Object.entries(buyableBefore?.marketplace_by_part || {})) {
  const list = Array.isArray(markets) ? markets : Object.keys(markets || {});
  if (list.some(market => /^amazon\./i.test(String(market)))) amazonPartsWithLink.add(key);
  if (list.includes('amazon.de')) amazonDeParts.add(key);
}

const statusCounts = {};
const routeCounts = {};
const reasons = {};
const readyRows = [];
const seen = new Set();

for (const candidate of source.candidates) {
  const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });
  statusCounts[evaluation.status] = (statusCounts[evaluation.status] || 0) + 1;
  const route = evaluation.evidence.evidence_route || EVIDENCE_ROUTES.NEEDS_EVIDENCE;
  routeCounts[evaluation.status === 'READY_FOR_ACTIVATION' ? route : route] =
    (routeCounts[evaluation.status === 'READY_FOR_ACTIVATION' ? route : route] || 0) + 1;
  for (const reason of evaluation.reasons || []) {
    const code = String(reason).split(':')[0];
    reasons[code] = (reasons[code] || 0) + 1;
  }
  if (evaluation.status === 'READY_FOR_ACTIVATION') {
    const priority = priorityByKey.get(key) || null;
    readyRows.push({
      part_number: candidate.part_number,
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      route: route,
      route_label: evaluation.evidence.gateway || null,
      listing_observed_at: evaluation.evidence.listing_observed_at || null,
      independent_evidence_scope: candidate.independent_evidence_scope || null,
      priority: priority?.priority || null,
      priority_label: priority?.priority_label || null,
      amazon_link_existed_before: amazonPartsWithLink.has(candidate.part_number),
      amazon_de_coverage_before: amazonDeParts.has(candidate.part_number),
      had_buy_option_before: buyableParts.has(candidate.part_number),
      archive_phase: candidate.archive_phase || null
    });
  }
}

readyRows.sort((a, b) => {
  const rank = row => (row.had_buy_option_before ? 2 : (row.amazon_link_existed_before ? 1 : 0));
  const diff = rank(a) - rank(b);
  if (diff !== 0) return diff;
  return String(a.part_number).localeCompare(String(b.part_number));
});

// The 184 candidates that Wave 10C measured as "waiting only on the ASIN
// relation" are, by definition, the candidates whose independent source is
// PART_ONLY and that now pass every other check through Route B.
const reopenedFromPartOnly = readyRows.filter(row => row.independent_evidence_scope === 'PART_ONLY').length;
const routeAReady = readyRows.filter(row => row.route === EVIDENCE_ROUTES.INDEPENDENT_ASIN_VERIFIED).length;
const routeBReady = readyRows.filter(row => row.route === EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE).length;

// The 29 runtime-overlay offers: re-reviewed under the restored policy, with the
// archived capture of the same ASIN supplying the recorded observation date and
// the recorded Dutch destination. No page is fetched and no field is invented.
const archiveByAsin = new Map();
for (const candidate of source.candidates) {
  const known = archiveByAsin.get(candidate.asin);
  const rank = row => (row.delivery_destination_context === 'NL_CONFIRMED' ? 2 : (row.ships_to_nl === true ? 1 : 0));
  if (!known || rank(candidate) > rank(known)) archiveByAsin.set(candidate.asin, candidate);
}

const overlay = [];
for (const releaseName of ['113d', '115a']) {
  const release = loadOwnerRelease(path.join(projectRoot, 'data', 'affiliate', `amazon_owner_release_${releaseName}.json`));
  if (!release) {
    overlay.push({ release: releaseName, offers: 0, results: [], release_error: 'RELEASE_DOCUMENT_UNREADABLE' });
    continue;
  }
  const results = release.candidates.map(raw => {
    const archived = archiveByAsin.get(String(raw.asin || '').toUpperCase()) || null;
    const candidate = {
      ...raw,
      product_title: raw.product_title || archived?.product_title || '',
      listing_observed_at: raw.listing_observed_at || archived?.checked_at || null,
      delivery_status: archived?.delivery_status === 'SHIPS' ? 'SHIPS' : (raw.delivery_status || archived?.delivery_status || null),
      delivery_evidence: archived?.delivery_destination_context === 'NL_CONFIRMED'
        ? (archived?.delivery_evidence || raw.delivery_evidence || null)
        : (raw.delivery_evidence || archived?.delivery_evidence || null),
      delivery_destination_context: archived?.delivery_destination_context || raw.delivery_destination_context || null,
      delivery_evidence_date: archived?.delivery_evidence_date || raw.delivery_evidence_date || null,
      independent_evidence_url: raw.independent_evidence_url || archived?.independent_evidence_url || null,
      independent_evidence_scope: raw.independent_evidence_scope || archived?.independent_evidence_scope || null,
      independent_evidence_checked_at: raw.independent_evidence_checked_at || archived?.independent_evidence_checked_at || null,
      ships_to_de: archived?.ships_to_de ?? raw.ships_to_de ?? null,
      last_shipping_verified_de: archived?.last_shipping_verified_de || raw.last_shipping_verified_de || null,
      shipping_evidence_de: archived?.shipping_evidence_de || raw.shipping_evidence_de || null,
      brand: raw.brand || archived?.brand || null,
      brand_source: raw.brand_source || archived?.brand_source || null
    };
    const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });
    const existing = registry.getOffer?.(candidate.part_number, candidate.marketplace, candidate.asin);
    const alreadyActive = existing?.status === 'ACTIVE' || evaluation.status === 'ALREADY_ACTIVE';
    return {
      part_number: candidate.part_number,
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      status: evaluation.status,
      evidence_route: evaluation.evidence.evidence_route || null,
      reasons: (evaluation.reasons || []).slice(0, 6),
      listing_observed_at: candidate.listing_observed_at || null,
      delivery_destination_context: candidate.delivery_destination_context || null,
      independent_evidence_scope: candidate.independent_evidence_scope || null,
      already_active: Boolean(alreadyActive),
      decision: alreadyActive
        ? 'KEEP_ACTIVE'
        : (evaluation.status === 'READY_FOR_ACTIVATION'
            ? 'RELEASE_FOR_ACTIVATION'
            : (evaluation.status === 'REJECTED' ? 'REJECTED_PROVEN_MISMATCH' : 'KEEP_CANDIDATE_SUSPEND_BUY_LINK'))
    };
  });
  overlay.push({
    release: releaseName,
    approval_id: release.approval_id,
    offers: results.length,
    keep_active: results.filter(row => row.decision === 'KEEP_ACTIVE').length,
    release_ready: results.filter(row => row.decision === 'RELEASE_FOR_ACTIVATION').length,
    needs_evidence: results.filter(row => row.status === 'NEEDS_EVIDENCE').length,
    rejected: results.filter(row => row.status === 'REJECTED').length,
    route_a: results.filter(row => row.evidence_route === EVIDENCE_ROUTES.INDEPENDENT_ASIN_VERIFIED).length,
    route_b: results.filter(row => row.evidence_route === EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE).length,
    results
  });
}

const firstBuy = readyRows.filter(row => !row.had_buy_option_before);
const newAmazonPart = readyRows.filter(row => !row.amazon_link_existed_before);
const uniquePartsReady = new Set(readyRows.map(row => row.part_number)).size;

const summary = {
  phase: 'PHASE116',
  rules_version: EVIDENCE_RULES_VERSION,
  matching_policy_version: MATCHING_POLICY_VERSION,
  generated_at: new Date(now).toISOString(),
  source_status: source.status,
  archive_candidates_measured: seen.size,
  statuses: statusCounts,
  routes: routeCounts,
  top_reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 15),
  ready_total: readyRows.length,
  ready_route_a: routeAReady,
  ready_route_b: routeBReady,
  reopened_from_part_only: reopenedFromPartOnly,
  ready_unique_parts: uniquePartsReady,
  ready_without_previous_buy_option: firstBuy.length,
  ready_without_previous_amazon_link: newAmazonPart.length,
  ready_new_amazon_de_coverage: readyRows.filter(row => row.marketplace === 'amazon.de' && !row.amazon_de_coverage_before).length,
  ready_by_marketplace: {
    'amazon.nl': readyRows.filter(row => row.marketplace === 'amazon.nl').length,
    'amazon.de': readyRows.filter(row => row.marketplace === 'amazon.de').length
  },
  ready_by_priority: ['A', 'B', 'C1', 'C2'].reduce((acc, key) => {
    acc[key] = readyRows.filter(row => row.priority === key).length;
    return acc;
  }, {}),
  coverage_before: coverageBefore
    ? {
        generated_at: coverageBefore.generated_at,
        amazon_active_offers: coverageBefore.amazon?.active_offers ?? null,
        amazon_unique_parts: coverageBefore.amazon?.unique_parts ?? null,
        amazon_marketplaces: coverageBefore.amazon?.marketplaces ?? null,
        combined_unique_parts: coverageBefore.combined?.store_unique_parts_with_buy_option ?? null
      }
    : null,
  owner_release_overlay: overlay,
  ready_rows: readyRows
};

fs.writeFileSync(path.join(outDir, 'phase116_routing.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

const lines = [
  '# Phase 116 — routing measurement (measured, read only)',
  '',
  `Measured: ${summary.generated_at}`,
  `Evidence rules: ${summary.rules_version}`,
  `Matching policy: ${summary.matching_policy_version}`,
  '',
  '| Measurement | Value |',
  '| --- | ---: |',
  `| Archive candidates measured | ${summary.archive_candidates_measured} |`,
  `| READY (Route A + Route B) | ${summary.ready_total} |`,
  `| READY Route A (independent ASIN relation) | ${summary.ready_route_a} |`,
  `| READY Route B (controlled Amazon listing) | ${summary.ready_route_b} |`,
  `| Reopened PART_ONLY candidates (Wave 10C: 184) | ${summary.reopened_from_part_only} |`,
  `| READY unique parts | ${summary.ready_unique_parts} |`,
  `| READY with no buy option before | ${summary.ready_without_previous_buy_option} |`,
  `| READY with no Amazon link before | ${summary.ready_without_previous_amazon_link} |`,
  `| READY adding amazon.de coverage | ${summary.ready_new_amazon_de_coverage} |`,
  `| READY amazon.nl | ${summary.ready_by_marketplace['amazon.nl']} |`,
  `| READY amazon.de | ${summary.ready_by_marketplace['amazon.de']} |`,
  `| REJECTED | ${summary.statuses.REJECTED || 0} |`,
  `| NEEDS_EVIDENCE | ${summary.statuses.NEEDS_EVIDENCE || 0} |`,
  '',
  '## Top reasons',
  '',
  ...summary.top_reasons.map(([reason, count]) => `- \`${reason}\`: ${count}`),
  '',
  '## Owner release overlay',
  '',
  ...overlay.flatMap(entry => [
    `### Release ${entry.release} (${entry.approval_id || 'unknown'})`,
    '',
    `Offers: ${entry.offers} · keep ACTIVE: ${entry.keep_active} · release-ready: ${entry.release_ready} · evidence needed: ${entry.needs_evidence} · rejected: ${entry.rejected}`,
    '',
    ...(entry.results || []).map(row => `- ${row.part_number} · ${row.asin} · ${row.marketplace} → **${row.status}** (${row.decision}, route ${row.evidence_route || 'C'}) ${row.reasons.join(', ')}`),
    ''
  ])
];

fs.writeFileSync(path.join(outDir, 'phase116_routing.md'), lines.join('\n') + '\n', 'utf8');

console.log(JSON.stringify({
  rules_version: summary.rules_version,
  statuses: statusCounts,
  ready_total: summary.ready_total,
  ready_route_a: summary.ready_route_a,
  ready_route_b: summary.ready_route_b,
  reopened_from_part_only: summary.reopened_from_part_only,
  ready_unique_parts: summary.ready_unique_parts,
  first_buy: summary.ready_without_previous_buy_option,
  new_amazon_part: summary.ready_without_previous_amazon_link,
  new_amazon_de_coverage: summary.ready_new_amazon_de_coverage,
  by_marketplace: summary.ready_by_marketplace,
  by_priority: summary.ready_by_priority,
  overlay: overlay.map(entry => ({
    release: entry.release,
    offers: entry.offers,
    keep_active: entry.keep_active,
    release_ready: entry.release_ready,
    needs_evidence: entry.needs_evidence,
    rejected: entry.rejected
  }))
}, null, 2));
