#!/usr/bin/env node
/**
 * Wave 10S — Amazon Commercial Scaling (analysis + bounded owner releases).
 *
 * Re-evaluates the full evidence archive through the existing central
 * `evaluateAmazonCandidate()` (no second engine, no relaxed conditions),
 * separates already ACTIVE offers and prior owner-release keys, ranks the
 * fresh READY stock by commercial need and writes max-15 owner release
 * documents for the priority stock.
 *
 * Read-only by default. Pass `--write-releases` to write the release
 * documents into `data/affiliate/amazon_owner_release_wave10sN.json`.
 *
 * Usage:
 *   node scripts/wave10s_commercial_scaling.mjs
 *   node scripts/wave10s_commercial_scaling.mjs --write-releases
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { buildObservationIndex, enrichCandidate } from '../src/affiliate/AmazonEvidenceRecovery.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';

export const MAX_PER_RELEASE = 15;
export const RELEASE_PREFIX = 'wave10s';
export const APPROVAL_PREFIX = 'WAVE10S-OWNER-RELEASE-2026-12-27';

export const COMMERCIAL_CATEGORIES = {
  NO_ANY_LINK: { priority: 1, label: 'FIRST_BUY_OPTION' },
  NO_AMAZON: { priority: 2, label: 'FIRST_AMAZON_LINK' },
  NO_DE: { priority: 3, label: 'FIRST_DE_DELIVERY_OPTION' },
  NO_AMAZON_DE: { priority: 4, label: 'NEW_AMAZON_DE_OPTION' },
  HAS_AMAZON_DE: { priority: 5, label: 'EXTRA_AMAZON_DE_OPTION' }
};

// Proven product conflicts stay blocked. 49505100301 (B0HN7SMWL3) names the
// Nilfisk RE series instead of a STIHL machine; it is not a valid STIHL offer.
export const CONFLICT_PARTS = new Map([
  ['49505100301', 'Listing names Nilfisk RE-series machines instead of STIHL; proven conflict (Wave 10R)']
]);

// Row-level conflicts found during the Wave 10S visual review. Each listing
// contradicts the catalog product type or a technical specification, so it is
// not released (NEEDS_EVIDENCE for that part; no proven STIHL error).
export const CONFLICT_ASINS = new Map([
  ['41440300400|B075GHJH5J', 'Listing is a Bohrcraft DIN 371 M4 tap drill bit with coincident number; catalog part 41440300400 is a crankshaft'],
  ['00006421206|B0GJTSM5CF', 'Listing states .404 8T rim sprocket; catalog part 00006421206 is .404 7T'],
  ['11216402001|B0BLGVNQPQ', 'Listing states 7T clutch drum; catalog part 11216402001 is .325 8T'],
  ['12066421301|B0HRJ8B959', 'Listing states 3/8 6T sprocket; catalog part 12066421301 is 3/8 Picco 7T']
]);

/**
 * Categorise the commercial need of a part from the live baseline.
 *
 * @param {string[]} marketplaces marketplaces that already have an offer
 * @param {string[]} deliveryMarkets delivery markets ('nl', 'de') already covered
 * @returns {'NO_ANY_LINK'|'NO_AMAZON'|'NO_DE'|'NO_AMAZON_DE'|'HAS_AMAZON_DE'}
 */
export function categorizeCommercialNeed(marketplaces = [], deliveryMarkets = []) {
  const markets = Array.isArray(marketplaces) ? marketplaces.map(String) : [];
  const delivery = Array.isArray(deliveryMarkets) ? deliveryMarkets.map(m => String(m).toLowerCase()) : [];
  if (markets.length === 0) return 'NO_ANY_LINK';
  const hasAmazon = markets.some(m => m.startsWith('amazon.'));
  if (!hasAmazon) return 'NO_AMAZON';
  if (!delivery.includes('de')) return 'NO_DE';
  if (!markets.includes('amazon.de')) return 'NO_AMAZON_DE';
  return 'HAS_AMAZON_DE';
}

/** @param {string} category */
export function categoryPriority(category) {
  return COMMERCIAL_CATEGORIES[category]?.priority ?? 99;
}

/** @param {string} category */
export function categoryLabel(category) {
  return COMMERCIAL_CATEGORIES[category]?.label ?? 'EXTRA_AMAZON_DE_OPTION';
}

export function candidateKey(candidate = {}) {
  const part = String(candidate.part_number || '').replace(/[^0-9]/g, '');
  const marketplace = String(candidate.marketplace || '').trim().toLowerCase();
  const asin = String(candidate.asin || '').trim().toUpperCase();
  return `${part}|${marketplace}|${asin}`;
}

/**
 * A candidate is blocked when its part has a proven conflict or when the exact
 * key is already in an earlier owner release (no ALREADY_ACTIVE waste).
 *
 * @param {Object} candidate
 * @param {Set<string>} priorReleaseKeys
 * @returns {{ blocked: boolean, reason: string|null }}
 */
export function exclusionForCandidate(candidate = {}, priorReleaseKeys = new Set()) {
  const part = String(candidate.part_number || '').replace(/[^0-9]/g, '');
  if (CONFLICT_PARTS.has(part)) {
    return { blocked: true, reason: `PROVEN_CONFLICT:${CONFLICT_PARTS.get(part)}` };
  }
  const asin = String(candidate.asin || '').trim().toUpperCase();
  if (CONFLICT_ASINS.has(`${part}|${asin}`)) {
    return { blocked: true, reason: `PROVEN_CONFLICT:${CONFLICT_ASINS.get(`${part}|${asin}`)}` };
  }
  if (priorReleaseKeys.has(candidateKey(candidate))) {
    return { blocked: true, reason: 'ALREADY_IN_PRIOR_OWNER_RELEASE' };
  }
  return { blocked: false, reason: null };
}

const SOURCE_RANK = { TITLE: 0, DESCRIPTION: 1, BULLETS: 1, TECHNICAL_SPECS: 1, OEM_REFERENCE: 1 };

function rowSourceRank(row) {
  const source = row?.listing_part_number_source || row?.offer?.listing_part_number_source || 'UNKNOWN';
  return SOURCE_RANK[source] ?? 2;
}

function rowObservedMs(row) {
  const raw = row?.listing_observed_at || row?.checked_at || row?.delivery_evidence_date || row?.observed_at || '';
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Rank rows by commercial need first, then prefer a title match and a fresher
 * observation. Ties break on ASIN for deterministic output.
 */
export function rankRows(rows = []) {
  return [...rows].sort((a, b) => {
    const byPriority = categoryPriority(a.category) - categoryPriority(b.category);
    if (byPriority !== 0) return byPriority;
    const bySource = rowSourceRank(a) - rowSourceRank(b);
    if (bySource !== 0) return bySource;
    const byDate = rowObservedMs(b) - rowObservedMs(a);
    if (byDate !== 0) return byDate;
    return String(a.asin || '').localeCompare(String(b.asin || ''));
  });
}

/**
 * Keep exactly one row per canonical part number, using rankRows order.
 */
export function selectOnePerPart(rows = []) {
  const sorted = rankRows(rows);
  const seen = new Set();
  const selected = [];
  for (const row of sorted) {
    const part = String(row.part_number || '').replace(/[^0-9]/g, '');
    if (!part || seen.has(part)) continue;
    seen.add(part);
    selected.push(row);
  }
  return selected;
}

/**
 * Split the selection into bounded owner releases of max 15 candidates.
 */
export function buildReleases(selected = [], options = {}) {
  const maxPerRelease = Math.min(Number(options.maxPerRelease) || MAX_PER_RELEASE, MAX_PER_RELEASE);
  const prefix = options.releasePrefix || RELEASE_PREFIX;
  const approvalPrefix = options.approvalPrefix || APPROVAL_PREFIX;
  const releasedAt = options.releasedAt || new Date().toISOString();
  const releases = [];
  for (let offset = 0; offset < selected.length; offset += maxPerRelease) {
    const index = releases.length + 1;
    const batch = selected.slice(offset, offset + maxPerRelease);
    const candidates = batch.map(row => buildReleaseCandidate(row, options));
    releases.push({
      schema_version: '1.0.0',
      phase: 'WAVE10S',
      approval_id: `${approvalPrefix}-R${index}`,
      release_name: `${prefix}${index}`,
      released_by: 'Wave 10S — Amazon Commercial Scaling',
      released_at: releasedAt,
      instruction: 'Bounded owner release of max 15 Route B candidates from the full evidence archive. Full archive source fields (title, description, bullets, OEM references, delivery evidence) are preserved. Every candidate is re-evaluated by the central evaluateAmazonCandidate() at apply time.',
      policy: 'AMAZON_PRACTICAL_MATCHING_ACCEPTED_ROUTES_INDEPENDENT_ASIN_VERIFIED_AND_AMAZON_LISTING_COMPATIBLE',
      evidence_rules_version: 'PHASE116-2026-12-14',
      matching_policy_version: 'WAVE10R-PRACTICAL-MATCHING-V2',
      max_candidates: maxPerRelease,
      selection_summary: {
        candidates: candidates.length,
        categories: candidates.reduce((acc, candidate) => {
          const key = candidate.wave10s_category || 'UNKNOWN';
          acc[key] = (acc[key] || 0) + 1;
          return acc;
        }, {})
      },
      candidates
    });
  }
  return releases;
}

export function buildReleaseCandidate(row = {}, options = {}) {
  const candidate = { ...(row.candidate || row) };
  delete candidate.wave10s_category;
  candidate.part_number = String(candidate.part_number || '').replace(/[^0-9]/g, '');
  candidate.asin = String(candidate.asin || '').trim().toUpperCase();
  candidate.marketplace = String(candidate.marketplace || '').trim().toLowerCase();
  candidate.canonical_part_number = candidate.canonical_part_number || candidate.part_number;
  candidate.searched_part_number = candidate.searched_part_number || candidate.part_number;
  candidate.listing_observed_at = candidate.listing_observed_at
    || candidate.checked_at
    || candidate.delivery_evidence_date
    || null;
  candidate.evidence_route_expected = candidate.evidence_route_expected || 'AMAZON_LISTING_COMPATIBLE';
  candidate.priority = categoryPriority(row.category);
  candidate.priority_label = categoryLabel(row.category);
  candidate.wave10s_category = row.category || null;
  candidate.release_note = `${row.category}${row.part_name ? ` — ${row.part_name}` : ''}${row.listing_part_number_source ? ` (part number in ${row.listing_part_number_source.toLowerCase()})` : ''}`;
  return candidate;
}

function readJson(relPath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectRoot, relPath), 'utf8'));
  } catch {
    return fallback;
  }
}

function readPriorReleaseKeys() {
  const keys = new Set();
  let files = 0;
  const dir = path.join(projectRoot, 'data', 'affiliate');
  for (const name of fs.readdirSync(dir)) {
    if (!/^amazon_owner_release_.*\.json$/.test(name)) continue;
    try {
      const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      for (const item of (Array.isArray(doc.candidates) ? doc.candidates : [])) {
        keys.add(candidateKey(item));
      }
      files += 1;
    } catch { /* ignore unreadable release document */ }
  }
  return { keys, files };
}

function partNameFor(part) {
  try {
    const entry = PartCatalogResolver.resolvePartNumber(part);
    return String(entry?.part_name_normalized || entry?.part_name || entry?.name || '') || null;
  } catch {
    return null;
  }
}

export function runAnalysis(options = {}) {
  const nowMs = Number(options.now) || Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const env = {
    AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
    AMAZON_DIRECT_ASIN_ENABLED: 'true'
  };

  const baselineBuyable = readJson('output/wave10s_baseline_buyable.json', {}) || {};
  const baselineCoverage = readJson('output/wave10s_baseline_coverage.json', {}) || {};
  const marketplaceByPart = baselineBuyable.marketplace_by_part || {};
  const deliveryMarketsByPart = baselineBuyable.delivery_markets_by_part || {};
  const buyableParts = new Set(
    Array.isArray(baselineBuyable.buyable_part_numbers)
      ? baselineBuyable.buyable_part_numbers
      : Object.keys(marketplaceByPart)
  );

  const registry = new VerifiedOfferRegistry({
    productionActivationAllowed: true,
    registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
  });
  registry.loadFromFile();

  const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
  const seen = new Set();
  const archiveRows = [];
  for (const candidate of source.candidates) {
    const key = candidateKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    archiveRows.push(candidate);
  }

  const observationIndex = buildObservationIndex({ root: projectRoot });
  const prior = readPriorReleaseKeys();

  const statuses = {};
  const reasons = {};
  const freshReadyRows = [];
  const freshReadyParts = new Set();
  let excludedActive = 0;
  let excludedPriorRelease = 0;
  let excludedConflict = 0;

  for (const raw of archiveRows) {
    const enriched = enrichCandidate(raw, observationIndex, { now: nowMs }).candidate;
    const evaluation = evaluateAmazonCandidate({ candidate: { ...enriched }, registry, env, now: nowMs });
    statuses[evaluation.status] = (statuses[evaluation.status] || 0) + 1;
    for (const reason of evaluation.reasons || []) {
      const code = String(reason).split(':')[0];
      reasons[code] = (reasons[code] || 0) + 1;
    }
    if (evaluation.status === 'ALREADY_ACTIVE') { excludedActive += 1; continue; }
    if (evaluation.status !== 'READY_FOR_ACTIVATION') continue;

    const exclusion = exclusionForCandidate(enriched, prior.keys);
    if (exclusion.blocked) {
      if (String(exclusion.reason).startsWith('PROVEN_CONFLICT')) excludedConflict += 1;
      else excludedPriorRelease += 1;
      continue;
    }

    const part = enriched.part_number;
    const category = categorizeCommercialNeed(
      marketplaceByPart[part] || [],
      deliveryMarketsByPart[part] || []
    );
    const offer = evaluation.offer || {};
    const listingSource = offer.listing_part_number_source || 'UNKNOWN';
    freshReadyRows.push({
      part_number: part,
      asin: enriched.asin,
      marketplace: enriched.marketplace,
      category,
      part_name: partNameFor(part),
      listing_part_number_source: listingSource,
      observed_at: enriched.listing_observed_at || enriched.checked_at || enriched.delivery_evidence_date || null,
      product_title: enriched.product_title || null,
      offer_route: offer.evidence_route || 'AMAZON_LISTING_COMPATIBLE',
      previous_buyable: buyableParts.has(part),
      previous_marketplaces: marketplaceByPart[part] || [],
      previous_delivery_markets: deliveryMarketsByPart[part] || [],
      candidate: enriched
    });
    freshReadyParts.add(part);
  }

  // Phase 116 READY (86) and Phase 121A READY (104) as measured in Wave 10R:
  // dedupe against the archive READY set and separate already ACTIVE offers.
  const readySets = {};
  const archiveReadyKeys = new Set(freshReadyRows.map(row => candidateKey(row)));
  for (const [name, rel, field] of [
    ['phase116_ready', 'output/phase116/phase116_routing.json', 'ready_rows'],
    ['phase121a_ready', 'output/phase121a/phase121a_reassessment.json', 'ready_candidates']
  ]) {
    const doc = readJson(rel, {}) || {};
    const rows = Array.isArray(doc[field]) ? doc[field] : [];
    let ready = 0;
    let alreadyActive = 0;
    let needsEvidence = 0;
    let rejected = 0;
    let priorRelease = 0;
    let inArchiveReady = 0;
    let fresh = 0;
    for (const item of rows) {
      const key = candidateKey(item);
      const raw = archiveRows.find(row => candidateKey(row) === key);
      if (!raw) { needsEvidence += 1; continue; }
      const enriched = enrichCandidate(raw, observationIndex, { now: nowMs }).candidate;
      const evaluation = evaluateAmazonCandidate({ candidate: { ...enriched }, registry, env, now: nowMs });
      if (evaluation.status === 'ALREADY_ACTIVE') { alreadyActive += 1; continue; }
      if (evaluation.status === 'REJECTED') { rejected += 1; continue; }
      if (evaluation.status !== 'READY_FOR_ACTIVATION') { needsEvidence += 1; continue; }
      ready += 1;
      if (archiveReadyKeys.has(key)) inArchiveReady += 1;
      else if (prior.keys.has(key)) priorRelease += 1;
      else fresh += 1;
    }
    readySets[name] = {
      source_rows: rows.length,
      ready,
      already_active: alreadyActive,
      needs_evidence: needsEvidence,
      rejected,
      already_in_archive_ready_set: inArchiveReady,
      in_prior_release: priorRelease,
      additional_fresh: fresh
    };
  }

  const categoryTotals = {};
  for (const row of freshReadyRows) {
    categoryTotals[row.category] = (categoryTotals[row.category] || 0) + 1;
  }
  const partsByCategory = {};
  for (const part of freshReadyParts) {
    const category = categorizeCommercialNeed(
      marketplaceByPart[part] || [],
      deliveryMarketsByPart[part] || []
    );
    partsByCategory[category] = (partsByCategory[category] || 0) + 1;
  }

  // Priority stock: all priority categories (NO_ANY_LINK .. NO_AMAZON_DE),
  // one row per part. NO_ANY_LINK conflict parts have already been excluded.
  const PRIORITY_CATEGORIES = new Set(['NO_ANY_LINK', 'NO_AMAZON', 'NO_DE', 'NO_AMAZON_DE']);
  const priorityRows = freshReadyRows.filter(row => PRIORITY_CATEGORIES.has(row.category));
  const selectedPriority = selectOnePerPart(priorityRows);
  const allSelected = selectOnePerPart(freshReadyRows);
  const releases = buildReleases(selectedPriority, { releasedAt: nowIso });

  const summary = {
    phase: 'WAVE10S_COMMERCIAL_SCALING_ANALYSIS',
    generated_at: new Date().toISOString(),
    evaluation_time: nowIso,
    baseline: {
      buyable_parts: buyableParts.size,
      active_offers: baselineBuyable.active_offer_count ?? baselineCoverage?.totals?.active_offers ?? null,
      generated_at: baselineBuyable.generatedAt || null
    },
    archive: {
      rows: archiveRows.length,
      prior_owner_release_files: prior.files,
      prior_owner_release_keys: prior.keys.size,
      statuses,
      excluded_already_active: excludedActive,
      excluded_prior_release: excludedPriorRelease,
      excluded_proven_conflict: excludedConflict,
      fresh_ready_rows: freshReadyRows.length,
      fresh_ready_parts: freshReadyParts.size,
      fresh_ready_rows_by_category: categoryTotals,
      fresh_ready_parts_by_category: partsByCategory
    },
    ready_sets: readySets,
    selection: {
      priority_categories: [...PRIORITY_CATEGORIES],
      priority_rows: priorityRows.length,
      priority_parts: selectedPriority.length,
      all_fresh_parts: allSelected.length,
      releases: releases.length,
      max_per_release: MAX_PER_RELEASE,
      selected: selectedPriority.map(row => ({
        part_number: row.part_number,
        asin: row.asin,
        marketplace: row.marketplace,
        category: row.category,
        category_priority: categoryPriority(row.category),
        priority_label: categoryLabel(row.category),
        part_name: row.part_name,
        listing_part_number_source: row.listing_part_number_source,
        observed_at: row.observed_at,
        previous_marketplaces: row.previous_marketplaces,
        previous_delivery_markets: row.previous_delivery_markets,
        product_title: row.product_title
      }))
    },
    releases: releases.map(release => ({
      release_name: release.release_name,
      approval_id: release.approval_id,
      candidates: release.candidates.length,
      selection_summary: release.selection_summary,
      parts: release.candidates.map(candidate => ({
        part_number: candidate.part_number,
        asin: candidate.asin,
        marketplace: candidate.marketplace,
        category: candidate.wave10s_category,
        part_name: candidate.release_note
      }))
    })),
    top_ready_need_reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 12)
  };

  return { summary, releases, selectedPriority };
}

function writeOutputs(result) {
  const outDir = path.join(projectRoot, 'output', 'wave10s');
  fs.mkdirSync(outDir, { recursive: true });
  const { summary, releases } = result;
  fs.writeFileSync(
    path.join(outDir, 'commercial_scaling_analysis.json'),
    JSON.stringify(summary, null, 2) + '\n',
    'utf8'
  );
  const lines = [
    '# Wave 10S — Amazon Commercial Scaling Analysis',
    '',
    `Generated: ${summary.generated_at}`,
    `Evaluation time: ${summary.evaluation_time}`,
    '',
    '## Archive re-evaluation (central engine, enriched evidence)',
    '',
    `Archive rows: ${summary.archive.rows} (deduped on part|marketplace|asin)`,
    `Statuses: ${JSON.stringify(summary.archive.statuses)}`,
    `Excluded: ALREADY_ACTIVE ${summary.archive.excluded_already_active}, prior owner releases ${summary.archive.excluded_prior_release}, proven conflicts ${summary.archive.excluded_proven_conflict}`,
    `Fresh READY: ${summary.archive.fresh_ready_rows} rows / ${summary.archive.fresh_ready_parts} parts`,
    '',
    '### Fresh READY by commercial category',
    '',
    '| Category | Rows | Parts |',
    '| --- | ---: | ---: |',
    ...['NO_ANY_LINK', 'NO_AMAZON', 'NO_DE', 'NO_AMAZON_DE', 'HAS_AMAZON_DE'].map(category =>
      `| ${category} | ${summary.archive.fresh_ready_rows_by_category[category] || 0} | ${summary.archive.fresh_ready_parts_by_category[category] || 0} |`),
    '',
    '## READY sets 86 / 104 (Wave 10R reference measurement)',
    '',
    '| Set | Rows | READY | ALREADY_ACTIVE | NEEDS_EVIDENCE | REJECTED | In archive READY | Prior release | Additional fresh |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...Object.entries(summary.ready_sets).map(([name, s]) =>
      `| ${name} | ${s.source_rows} | ${s.ready} | ${s.already_active} | ${s.needs_evidence} | ${s.rejected} | ${s.already_in_archive_ready_set} | ${s.in_prior_release} | ${s.additional_fresh} |`),
    '',
    '## Selected priority stock and bounded releases',
    '',
    `Priority categories: ${summary.selection.priority_categories.join(', ')}`,
    `Priority rows: ${summary.selection.priority_rows}; priority parts: ${summary.selection.priority_parts}; releases: ${summary.selection.releases} (max ${summary.selection.max_per_release} per release)`,
    '',
    '| Release | Approval ID | Candidates | Categories |',
    '| --- | --- | ---: | --- |',
    ...summary.releases.map(release =>
      `| ${release.release_name} | ${release.approval_id} | ${release.candidates} | ${JSON.stringify(release.selection_summary.categories)} |`),
    '',
    '## Selected candidates',
    '',
    '| Part | ASIN | Category | Priority | Source | Observed | Part name |',
    '| --- | --- | --- | ---: | --- | --- | --- |',
    ...summary.selection.selected.map(row =>
      `| ${row.part_number} | ${row.asin} | ${row.category} | ${row.category_priority} | ${row.listing_part_number_source} | ${row.observed_at || ''} | ${row.part_name || ''} |`),
    '',
    '## Top READY need reasons (blocked rows)',
    '',
    ...summary.top_ready_need_reasons.map(([reason, count]) => `- \`${reason}\`: ${count}`)
  ];
  fs.writeFileSync(path.join(outDir, 'commercial_scaling_analysis.md'), lines.join('\n') + '\n', 'utf8');
  return outDir;
}

function writeReleases(releases) {
  const dir = path.join(projectRoot, 'data', 'affiliate');
  const manifest = [];
  for (const release of releases) {
    const file = path.join(dir, `amazon_owner_release_${release.release_name}.json`);
    const { release_name: releaseName, ...doc } = release;
    fs.writeFileSync(file, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    manifest.push({
      release_name: releaseName,
      approval_id: doc.approval_id,
      file: `data/affiliate/amazon_owner_release_${releaseName}.json`,
      candidates: doc.candidates.length
    });
  }
  const outDir = path.join(projectRoot, 'output', 'wave10s');
  fs.writeFileSync(
    path.join(outDir, 'release_manifest.json'),
    JSON.stringify({ generated_at: new Date().toISOString(), releases: manifest }, null, 2) + '\n',
    'utf8'
  );
  return manifest;
}

function main() {
  const write = process.argv.includes('--write-releases');
  const result = runAnalysis();
  writeOutputs(result);
  const manifest = write ? writeReleases(result.releases) : null;
  console.log(JSON.stringify({
    archive_statuses: result.summary.archive.statuses,
    fresh_ready_rows: result.summary.archive.fresh_ready_rows,
    fresh_ready_parts: result.summary.archive.fresh_ready_parts,
    categories: result.summary.archive.fresh_ready_parts_by_category,
    ready_sets: result.summary.ready_sets,
    selected_priority_parts: result.summary.selection.priority_parts,
    releases: result.releases.map(release => ({
      release_name: release.release_name,
      approval_id: release.approval_id,
      candidates: release.candidates.length
    })),
    releases_written: manifest
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
