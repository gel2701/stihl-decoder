#!/usr/bin/env node
/**
 * Wave 10R §4 — historical matching measurement (read only).
 *
 * Re-evaluates the recorded Phase 116 READY set (275 rows) and Phase 121A
 * Route B set (318 rows) against the same historical evidence archive with the
 * matching reference date, separates already-active offers and evidence aging
 * from current-software differences, and measures per restored rule how many
 * candidates the old restrictions had blocked.
 *
 * Nothing is activated or written outside output/wave10r/.
 *
 * Usage:
 *   node scripts/wave10r_historical_measurement.mjs
 *   node scripts/wave10r_historical_measurement.mjs --now=2026-12-27T09:00:00Z
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { buildObservationIndex, enrichCandidate } from '../src/affiliate/AmazonEvidenceRecovery.js';
import { independentRelationEvidence } from '../src/affiliate/AmazonMatchingPolicy.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';

const args = process.argv.slice(2);
const value = (flag, fallback = null) => {
  const hit = args.find(entry => entry.startsWith(`${flag}=`));
  return hit ? hit.slice(flag.length + 1) : fallback;
};
const NOW_MS = Date.parse(value('--now', '')) || Date.parse('2026-12-27T09:00:00Z');
const NOW_ISO = new Date(NOW_MS).toISOString();
const P116_REF = '2026-12-14T22:22:17.047Z';
const P121A_REF = '2026-12-17T00:00:00.000Z';

const REFUSAL_RE = /(?:kann\s+nicht\s+an|nicht\s+an\s+den\s+ausgew[äa]hlten\s+lieferort|cannot\s+be\s+dispatched|nicht\s+an\s+ihre\s+ausgew[äa]hlte\s+lieferadresse|leider\s+nicht\s+an|kan\s+niet\s+worden\s+verzonden|cannot\s+be\s+shipped|can['’]t\s+be\s+shipped|does\s+not\s+ship\s+to|nicht\s+lieferbar|niet\s+leverbare?\s+aan)/i;
const KIT_NAME_RE = /\b(?:service\s*kit|onderhoudsset|wartungsset|wartungskit|kit|set|satz|pakket|multipack|dichtsatz)\b/i;
const PART_RE = /(?<!\d)(\d{4})[\s.-]?(\d{3})[\s.-]?(\d{4})(?!\d)/g;

const env = {
  AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
  AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
  AMAZON_DIRECT_ASIN_ENABLED: 'true'
};

const outDir = path.join(projectRoot, 'output', 'wave10r');
fs.mkdirSync(outDir, { recursive: true });
const readJson = (rel, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(path.join(projectRoot, rel), 'utf8')); } catch { return fallback; }
};

const registry = new VerifiedOfferRegistry({
  productionActivationAllowed: true,
  registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
});
registry.loadFromFile();

const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
const seen = new Set();
const archiveRows = [];
for (const candidate of source.candidates) {
  const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
  if (seen.has(key)) continue;
  seen.add(key);
  archiveRows.push(candidate);
}
const archiveByKey = new Map(archiveRows.map(c => [`${c.part_number}|${c.marketplace}|${c.asin}`, c]));
const observationIndex = buildObservationIndex({ root: projectRoot });

function deliveryText(candidate) {
  return [
    candidate.delivery_evidence,
    candidate.shipping_evidence_description,
    candidate.shipping_evidence_nl?.delivery_text,
    candidate.shipping_evidence_de?.delivery_text,
    candidate.shipping_evidence_de?.availability_text
  ].filter(Boolean).map(String).join(' ');
}

function partNumbersIn(text) {
  const found = new Set();
  for (const match of String(text || '').matchAll(PART_RE)) found.add(`${match[1]}${match[2]}${match[3]}`);
  return [...found];
}

function evaluateSet(rows, { nowMs, enrich = false }) {
  const statuses = {};
  const reasons = {};
  let missing = 0;
  let refusalNeedsEvidence = 0;
  for (const row of rows) {
    const raw = archiveByKey.get(`${row.part_number}|${row.marketplace}|${row.asin}`);
    if (!raw) { missing += 1; continue; }
    const candidate = enrich ? enrichCandidate(raw, observationIndex, { now: nowMs }).candidate : raw;
    const evaluation = evaluateAmazonCandidate({ candidate: { ...candidate }, registry, env, now: nowMs });
    statuses[evaluation.status] = (statuses[evaluation.status] || 0) + 1;
    for (const reason of evaluation.reasons || []) {
      const code = String(reason).split(':')[0];
      reasons[code] = (reasons[code] || 0) + 1;
    }
    if (evaluation.status === 'NEEDS_EVIDENCE' && REFUSAL_RE.test(deliveryText(raw))) refusalNeedsEvidence += 1;
  }
  return { rows: rows.length, missing, statuses, reasons, refusal_needs_evidence: refusalNeedsEvidence };
}

// 1. Historical sets reproduced on the same archive evidence at their reference date.
const phase116 = readJson('output/phase116/phase116_routing.json');
const phase121a = readJson('output/phase121a/phase121a_reassessment.json');
const p116Rows = phase116?.ready_rows || [];
const p121aRows = phase121a?.ready_candidates || [];
const historical = {
  phase116: {
    recorded: { ready_rows: p116Rows.length, unique_parts: new Set(p116Rows.map(r => r.part_number)).size, activations: 99 },
    reference_date: P116_REF,
    at_reference_date: evaluateSet(p116Rows, { nowMs: Date.parse(P116_REF) }),
    at_current_date: evaluateSet(p116Rows, { nowMs: NOW_MS })
  },
  phase121a: {
    recorded: { route_b_ready_rows: p121aRows.length, unique_parts: new Set(p121aRows.map(r => r.part_number)).size, marketplaces: phase121a?.route_b_reassessment?.marketplaces || null },
    reference_date: P121A_REF,
    at_reference_date_with_recovery: evaluateSet(p121aRows, { nowMs: Date.parse(P121A_REF), enrich: true }),
    at_current_date_with_recovery: evaluateSet(p121aRows, { nowMs: NOW_MS, enrich: true }),
    at_reference_date_without_recovery: evaluateSet(p121aRows, { nowMs: Date.parse(P121A_REF) })
  }
};

// 2. Current archive evaluation + per-restored-rule attribution.
const statuses = {};
const reasons = {};
const attribution = {
  ready_body_only: 0,
  ready_part_number_source: {},
  ready_route_b_without_independent_asin_relation: 0,
  ready_without_observed_manufacturer_mpn: 0,
  ready_with_observed_stihl_reference_only: 0,
  ready_unverified_aftermarket: 0,
  ready_multiple_title_parts_allowed: 0,
  ready_multiple_listing_parts_allowed: 0,
  ready_official_kit_or_multipack_allowed: 0,
  ready_official_kit_or_multipack_parts: [],
  refusal_rows_total: 0,
  refusal_statuses: {},
  refusal_newly_blocked_would_have_passed_before_fix: 0,
  already_active_excluded: 0
};
const readyParts = new Set();
const readyByMarketplace = { 'amazon.nl': 0, 'amazon.de': 0 };
for (const raw of archiveRows) {
  const evaluation = evaluateAmazonCandidate({ candidate: { ...raw }, registry, env, now: NOW_MS });
  statuses[evaluation.status] = (statuses[evaluation.status] || 0) + 1;
  for (const reason of evaluation.reasons || []) {
    const code = String(reason).split(':')[0];
    reasons[code] = (reasons[code] || 0) + 1;
  }
  const text = deliveryText(raw);
  const hasRefusal = REFUSAL_RE.test(text);
  if (hasRefusal) {
    attribution.refusal_rows_total += 1;
    attribution.refusal_statuses[evaluation.status] = (attribution.refusal_statuses[evaluation.status] || 0) + 1;
    if (evaluation.status === 'NEEDS_EVIDENCE' && (evaluation.reasons || []).some(r => /DELIVERY_PROOF|DELIVERY_FACT|DESTINATION_NOT_EVIDENCED/.test(String(r)))) {
      const positiveNlWithoutRefusalCheck = raw.ships_to_nl === true
        || /SHIPS_TO_NL_CONFIRMED/.test(String(raw.shipping_to_nl_status || ''))
        || /bezorgen\s+in\s+nederland|bezorgen\s+aan\s+nl|lieferung\s+nach\s+(?:den\s+)?niederlande/i.test(text);
      if (positiveNlWithoutRefusalCheck) attribution.refusal_newly_blocked_would_have_passed_before_fix += 1;
    }
  }
  if (evaluation.status === 'ALREADY_ACTIVE') attribution.already_active_excluded += 1;
  if (evaluation.status !== 'READY_FOR_ACTIVATION') continue;
  const offer = evaluation.offer || {};
  const provenance = offer.evidence_provenance || {};
  readyParts.add(raw.part_number);
  if (readyByMarketplace[raw.marketplace] !== undefined) readyByMarketplace[raw.marketplace] += 1;
  const source = offer.listing_part_number_source || 'UNKNOWN';
  attribution.ready_part_number_source[source] = (attribution.ready_part_number_source[source] || 0) + 1;
  if (source !== 'TITLE') attribution.ready_body_only += 1;
  if (!independentRelationEvidence(raw).ok) attribution.ready_route_b_without_independent_asin_relation += 1;
  if (!provenance.observed_manufacturer_part_number) attribution.ready_without_observed_manufacturer_mpn += 1;
  if (provenance.observed_stihl_reference && !provenance.observed_manufacturer_part_number) attribution.ready_with_observed_stihl_reference_only += 1;
  if (offer.oem_brand_classification === 'UNVERIFIED_AFTERMARKET') attribution.ready_unverified_aftermarket += 1;
  const titleText = String(raw.product_title || '');
  if (partNumbersIn(titleText).length > 1) attribution.ready_multiple_title_parts_allowed += 1;
  const listingText = [titleText, raw.description, ...(Array.isArray(raw.bullets) ? raw.bullets : (raw.bullets ? [raw.bullets] : [])), raw.technical_specs || ''].filter(Boolean).join(' ');
  if (partNumbersIn(listingText).length > 1) attribution.ready_multiple_listing_parts_allowed += 1;
  const partEntry = PartCatalogResolver.resolvePartNumber(raw.part_number);
  const partName = String(partEntry?.part_name_normalized || partEntry?.part_name || partEntry?.name || '');
  if (KIT_NAME_RE.test(partName)) {
    attribution.ready_official_kit_or_multipack_allowed += 1;
    const key = `${raw.part_number}|${partName}`;
    if (!attribution.ready_official_kit_or_multipack_parts.includes(key)) attribution.ready_official_kit_or_multipack_parts.push(key);
  }
}

// 3. Fresh DE ledger merge evidence already measured in Wave 10R (read only).
const readyAnalysis = readJson('output/wave10r/ready_candidates_analysis.json');
const freshDeRows = (readyAnalysis?.rows || []).filter(row => row.freshDe === true);
const freshDeSummary = readyAnalysis ? {
  fresh_de_asins_in_ledgers: typeof readyAnalysis.fresh_de_asins === 'number'
    ? readyAnalysis.fresh_de_asins
    : (Array.isArray(readyAnalysis.fresh_de_asins) ? readyAnalysis.fresh_de_asins.length : null),
  non_active_ready_rows_with_fresh_de: freshDeRows.length,
  parts: [...new Set(freshDeRows.map(row => row.part_number))],
  rows: freshDeRows.map(row => ({ part_number: row.part_number, asin: row.asin, marketplace: row.marketplace, checked_at: row.deCheckedAt }))
} : null;

const summary = {
  phase: 'WAVE10R_HISTORICAL_MEASUREMENT',
  generated_at: new Date().toISOString(),
  current_evaluation_time: NOW_ISO,
  archive_candidates: archiveRows.length,
  registry_mode: 'productionActivationAllowed=true (baseline ACTIVE offers excluded as ALREADY_ACTIVE)',
  current_statuses: statuses,
  current_ready_unique_parts: readyParts.size,
  current_ready_by_marketplace: readyByMarketplace,
  attribution,
  evidence_aging: {
    phase116_ready_at_reference: historical.phase116.at_reference_date.statuses.READY_FOR_ACTIVATION || 0,
    phase116_ready_at_current: historical.phase116.at_current_date.statuses.READY_FOR_ACTIVATION || 0,
    phase121a_ready_at_reference: historical.phase121a.at_reference_date_with_recovery.statuses.READY_FOR_ACTIVATION || 0,
    phase121a_ready_at_current: historical.phase121a.at_current_date_with_recovery.statuses.READY_FOR_ACTIVATION || 0,
    evidence_aging_shift_rows: ((historical.phase116.at_reference_date.statuses.READY_FOR_ACTIVATION || 0) - (historical.phase116.at_current_date.statuses.READY_FOR_ACTIVATION || 0))
      + ((historical.phase121a.at_reference_date_with_recovery.statuses.READY_FOR_ACTIVATION || 0) - (historical.phase121a.at_current_date_with_recovery.statuses.READY_FOR_ACTIVATION || 0)),
    note: 'The historical READY sets rest on NL_CONFIRMED delivery observations (no 30-day expiry) and carry no DE ledger rows, so date-window aging moves 0 rows; the fresh 10115 DE ledger merge is reported separately below.'
  },
  fresh_de_ledger: freshDeSummary,
  top_need_reasons: Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 15),
  historical
};

fs.writeFileSync(path.join(outDir, 'historical_measurement.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

const p116Ref = historical.phase116.at_reference_date;
const p116Now = historical.phase116.at_current_date;
const p121Ref = historical.phase121a.at_reference_date_with_recovery;
const p121Now = historical.phase121a.at_current_date_with_recovery;
const lines = [
  '# Wave 10R §4 — historical matching measurement (read only)',
  '',
  `Generated: ${summary.generated_at}`,
  `Current evaluation time: ${NOW_ISO}`,
  `Archive rows: ${summary.archive_candidates} (deduped on part|marketplace|asin)`,
  '',
  '## Current software on the same archive',
  '',
  '| Status | Rows |',
  '| --- | ---: |',
  ...Object.entries(statuses).sort().map(([k, v]) => `| ${k} | ${v} |`),
  `| READY unique parts | ${summary.current_ready_unique_parts} |`,
  `| READY amazon.de / amazon.nl | ${readyByMarketplace['amazon.de']} / ${readyByMarketplace['amazon.nl']} |`,
  '',
  '## Per restored rule — current READY rows the old restriction blocked',
  '',
  '| Restored rule | READY rows |',
  '| --- | ---: |',
  `| Part number only in description/bullets/specs/OEM ref (old TITLE_MISSING_PART_NUMBER_BODY_MENTIONS_PART) | ${attribution.ready_body_only} |`,
  `| Route B without independent ASIN relation (old universal ASIN relation) | ${attribution.ready_route_b_without_independent_asin_relation} |`,
  `| Aftermarket/no observed manufacturer MPN (old universal MPN) | ${attribution.ready_without_observed_manufacturer_mpn} |`,
  `| Observed STIHL reference only, no observed manufacturer MPN | ${attribution.ready_with_observed_stihl_reference_only} |`,
  `| Honest UNVERIFIED_AFTERMARKET classification | ${attribution.ready_unverified_aftermarket} |`,
  `| Multiple title part numbers allowed via supersession/compat ref | ${attribution.ready_multiple_title_parts_allowed} |`,
  `| Multiple listing part numbers allowed via supersession/compat ref | ${attribution.ready_multiple_listing_parts_allowed} |`,
  `| Official kit/multipack canonical part no longer blocked for packaging | ${attribution.ready_official_kit_or_multipack_allowed} |`,
  '',
  `Explicit delivery refusal: ${attribution.refusal_rows_total} archive rows carry refusal text; ${attribution.refusal_newly_blocked_would_have_passed_before_fix} rows that previously passed the positive flag are now correctly blocked (NEEDS_EVIDENCE).`,
  `Already ACTIVE offers excluded from READY: ${attribution.already_active_excluded}.`,
  '',
  '## Historical reproduction (same archive evidence)',
  '',
  '| Set | Recorded baseline | At reference date | At current date | Separation |',
  '| --- | --- | --- | --- | --- |',
  `| Phase 116 READY (275 rows / 249 parts / 99 activations recorded) | ${P116_REF} | READY ${p116Ref.statuses.READY_FOR_ACTIVATION || 0}, ALREADY_ACTIVE ${p116Ref.statuses.ALREADY_ACTIVE || 0}, NEEDS_EVIDENCE ${p116Ref.statuses.NEEDS_EVIDENCE || 0}, REJECTED ${p116Ref.statuses.REJECTED || 0} | READY ${p116Now.statuses.READY_FOR_ACTIVATION || 0}, ALREADY_ACTIVE ${p116Now.statuses.ALREADY_ACTIVE || 0}, NEEDS_EVIDENCE ${p116Now.statuses.NEEDS_EVIDENCE || 0} | ${p116Ref.statuses.ALREADY_ACTIVE || 0} already active; ${p116Ref.refusal_needs_evidence} refusal-blocked; ${p116Ref.statuses.REJECTED || 0} rejected |`,
  `| Phase 121A Route B (318 rows / 288 parts, all amazon.de) | ${P121A_REF} | READY ${p121Ref.statuses.READY_FOR_ACTIVATION || 0}, ALREADY_ACTIVE ${p121Ref.statuses.ALREADY_ACTIVE || 0}, NEEDS_EVIDENCE ${p121Ref.statuses.NEEDS_EVIDENCE || 0}, REJECTED ${p121Ref.statuses.REJECTED || 0} | READY ${p121Now.statuses.READY_FOR_ACTIVATION || 0}, ALREADY_ACTIVE ${p121Now.statuses.ALREADY_ACTIVE || 0}, NEEDS_EVIDENCE ${p121Now.statuses.NEEDS_EVIDENCE || 0} | ${p121Ref.statuses.ALREADY_ACTIVE || 0} already active; ${p121Ref.refusal_needs_evidence} refusal-blocked; ${p121Ref.statuses.REJECTED || 0} rejected |`,
  '',
  `Evidence aging shift between reference date and current date: ${summary.evidence_aging.evidence_aging_shift_rows} rows.`,
  `Current-regression rejections of historical READY rows: ${(p116Ref.statuses.REJECTED || 0) + (p121Ref.statuses.REJECTED || 0)}.`,
  '',
  '## German 10115 ledger merge',
  '',
  freshDeSummary
    ? `Fresh deliverable ASINs in archived DE ledgers: ${freshDeSummary.fresh_de_asins_in_ledgers}; non-active READY rows after ACTIVE exclusion: ${freshDeSummary.non_active_ready_rows_with_fresh_de} across ${freshDeSummary.parts.length} parts (${freshDeSummary.parts.join(', ')}).`
    : 'No ready_candidates_analysis.json available.',
  '',
  '## Top NEEDS_EVIDENCE reasons (current archive)',
  '',
  ...summary.top_need_reasons.map(([reason, count]) => `- \`${reason}\`: ${count}`)
];
fs.writeFileSync(path.join(outDir, 'historical_measurement.md'), lines.join('\n') + '\n', 'utf8');

console.log(JSON.stringify({
  current_statuses: statuses,
  current_ready_unique_parts: summary.current_ready_unique_parts,
  current_ready_by_marketplace: readyByMarketplace,
  attribution,
  evidence_aging: summary.evidence_aging,
  fresh_de_ledger: freshDeSummary,
  phase116: {
    recorded: historical.phase116.recorded,
    at_reference: p116Ref.statuses,
    at_current: p116Now.statuses,
    refusal_needs_evidence: p116Ref.refusal_needs_evidence
  },
  phase121a: {
    recorded: historical.phase121a.recorded,
    at_reference: p121Ref.statuses,
    at_current: p121Now.statuses,
    refusal_needs_evidence: p121Ref.refusal_needs_evidence
  }
}, null, 2));
