#!/usr/bin/env node
/**
 * scripts/phase121a_asin_relation_reassessment.mjs
 *
 * Phase 121A — reassess the archive candidates that Wave 10D measured as
 * ASIN-relation-only (338 rows, 295 parts) under the current practical matching
 * policy (Phase 116, Route B), verify the six former expired-delivery cases in
 * production, and build a bounded owner release when new candidates remain.
 *
 * Evidence recovery uses the existing Phase 117 module
 * (`enrichCandidate`): only dated observations of the same ASIN may fill a
 * missing field. Nothing is activated here. Every activation would still go
 * through the existing `activate-released` route and its Phase 116 / Two-Gate
 * re-evaluation.
 *
 * Usage:
 *   node scripts/phase121a_asin_relation_reassessment.mjs
 *   node scripts/phase121a_asin_relation_reassessment.mjs --no-fetch
 *   node scripts/phase121a_asin_relation_reassessment.mjs --now=2026-12-17T00:00:00Z
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { buildObservationIndex, enrichCandidate } from '../src/affiliate/AmazonEvidenceRecovery.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { independentRelationEvidence } from '../src/affiliate/AmazonMatchingPolicy.js';
import {
  classifyAcquisitionPriority,
  isAsinRelationOnlyCandidate,
  REASSESSMENT_MAX_BATCH,
  releaseCandidateKey,
  selectBoundedRelease
} from '../src/affiliate/AsinRelationReassessment.js';

const args = process.argv.slice(2);
const value = (flag, fallback = null) => {
  const hit = args.find(entry => entry.startsWith(`${flag}=`));
  return hit ? hit.slice(flag.length + 1) : fallback;
};
const noFetch = args.includes('--no-fetch');
const maxCandidates = Math.max(1, Math.min(REASSESSMENT_MAX_BATCH, Number(value('--max', REASSESSMENT_MAX_BATCH)) || REASSESSMENT_MAX_BATCH));
const now = Date.parse(value('--now', '')) || Date.now();
const outDir = path.join(projectRoot, 'output', 'phase121a');
fs.mkdirSync(outDir, { recursive: true });

const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const compact = value => String(value ?? '').replace(/[^0-9]/g, '');
const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};

async function loadProductionSnapshot() {
  if (noFetch) {
    const file = path.join(outDir, 'buyable_at_measurement.json');
    const saved = readJson(file) || readJson(path.join(outDir, 'buyable_before.json'));
    return { available: Boolean(saved), source: 'SAVED_SNAPSHOT', payload: saved };
  }
  try {
    const response = await fetch(BUYABLE_URL, { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    fs.writeFileSync(path.join(outDir, 'buyable_at_measurement.json'), JSON.stringify(payload, null, 2) + '\n', 'utf8');
    return { available: true, source: BUYABLE_URL, payload };
  } catch (error) {
    const saved = readJson(path.join(outDir, 'buyable_at_measurement.json')) || readJson(path.join(outDir, 'buyable_before.json'));
    return { available: Boolean(saved), source: `SAVED_SNAPSHOT_AFTER_${String(error.message || error)}`, payload: saved };
  }
}

/** Keys that are already ACTIVE in the committed registry or in an earlier owner release. */
function collectExcludedKeys(registry) {
  const keys = new Set();
  for (const offer of registry.listOffers({ status: 'ACTIVE' })) {
    keys.add(releaseCandidateKey(offer));
  }
  const releaseFiles = fs.readdirSync(path.join(projectRoot, 'data', 'affiliate'))
    .filter(name => /^amazon_owner_release_.*\.json$/.test(name));
  for (const name of releaseFiles) {
    const doc = readJson(path.join(projectRoot, 'data', 'affiliate', name), {});
    for (const item of doc.candidates || []) keys.add(releaseCandidateKey(item));
  }
  return { keys, release_files: releaseFiles.length };
}

const PHASE116_EXPIRED_DELIVERY_CASES = [
  { part_number: '00009302247', asin: 'B00BD38190', marketplace: 'amazon.de' },
  { part_number: '00006421240', asin: 'B07MSGTCFY', marketplace: 'amazon.de' },
  { part_number: '00009302340', asin: 'B0784GH8Z8', marketplace: 'amazon.de' },
  { part_number: '40067102126', asin: 'B072JGRWM4', marketplace: 'amazon.de' },
  { part_number: '42031410301', asin: 'B007TK0FOA', marketplace: 'amazon.de' },
  { part_number: '07813198410', asin: 'B007TJKHVM', marketplace: 'amazon.de' }
];

async function main() {
  const registryPath = path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json');
  const registry = new VerifiedOfferRegistry({ productionActivationAllowed: false, registryPath });
  registry.loadFromFile();
  const env = {
    AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
    AMAZON_DIRECT_ASIN_ENABLED: 'true'
  };

  const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
  const observationIndex = buildObservationIndex({ root: projectRoot });
  const statusCounts = {};
  const rawStatusCounts = {};
  const reasonCounts = {};
  const ready = [];
  const recoveryCounts = { candidates_enriched: 0, recovered_rows: 0 };
  for (const raw of source.candidates) {
    // Raw (no recovery) status for the reconciliation with the 275 raw READY.
    const rawEvaluation = evaluateAmazonCandidate({ candidate: { ...raw }, registry, env, now });
    rawStatusCounts[rawEvaluation.status] = (rawStatusCounts[rawEvaluation.status] || 0) + 1;

    const { candidate, recovery } = enrichCandidate(raw, observationIndex, { now });
    if (recovery.provenance.length > 0) {
      recoveryCounts.candidates_enriched += 1;
      for (const item of recovery.provenance) {
        recoveryCounts.recovered_rows += 1;
        const field = String(item.field || '').split(',')[0];
        recoveryCounts[field] = (recoveryCounts[field] || 0) + 1;
      }
    }
    const evaluation = evaluateAmazonCandidate({ candidate: { ...candidate }, registry, env, now });
    statusCounts[evaluation.status] = (statusCounts[evaluation.status] || 0) + 1;
    for (const reason of evaluation.reasons || []) {
      const code = String(reason).split(':')[0];
      reasonCounts[code] = (reasonCounts[code] || 0) + 1;
    }
    if (isAsinRelationOnlyCandidate({ candidate, evaluation })) {
      ready.push({ candidate, evaluation });
    }
  }

  const production = await loadProductionSnapshot();
  const payload = production.payload || {};
  const buyableParts = new Set((payload.buyable_part_numbers || []).map(compact));
  const marketplaceByPart = payload.marketplace_by_part || {};

  const excluded = collectExcludedKeys(registry);
  const selection = selectBoundedRelease({
    ready: ready.map(entry => entry.candidate),
    excludedKeys: excluded.keys,
    buyableParts,
    marketplaceByPart,
    maxCandidates
  });

  const readyDetails = ready.map(({ candidate, evaluation }) => {
    const priority = classifyAcquisitionPriority({
      partNumber: candidate.part_number,
      buyableParts,
      marketplaceByPart
    });
    const independent = independentRelationEvidence(candidate);
    const markets = marketplaceByPart[candidate.part_number] || [];
    return {
      part_number: candidate.part_number,
      asin: candidate.asin,
      marketplace: candidate.marketplace,
      product_title: candidate.product_title,
      checked_at: candidate.checked_at || null,
      listing_observed_at: candidate.listing_observed_at || candidate.checked_at || null,
      delivery_status: candidate.delivery_status || null,
      delivery_destination_context: candidate.delivery_destination_context || null,
      delivery_evidence_date: candidate.delivery_evidence_date || null,
      brand: candidate.brand || null,
      brand_source: candidate.brand_source || null,
      archive_phase: candidate.archive_phase || null,
      archive_path: candidate.archive_path || null,
      recovered_fields: (candidate.evidence_recovery?.fields || []).map(item => item.field),
      evidence_route: evaluation.evidence?.evidence_route || null,
      independent_relation_evidence: independent.ok ? 'ROUTE_A' : (independent.url ? 'URL_WITHOUT_ASIN_RELATION' : 'NO_INDEPENDENT_URL'),
      product_buyable_before: buyableParts.has(compact(candidate.part_number)),
      product_markets_before: markets,
      production_covered_marketplace_before: markets.some(market => String(market).toLowerCase() === candidate.marketplace),
      acquisition_priority: priority,
      already_released_or_active: excluded.keys.has(releaseCandidateKey(candidate))
    };
  });

  const priorityCounts = {};
  for (const row of readyDetails) {
    priorityCounts[row.acquisition_priority] = (priorityCounts[row.acquisition_priority] || 0) + 1;
  }
  const selectablePriorityCounts = {};
  for (const row of readyDetails.filter(item => !item.already_released_or_active)) {
    selectablePriorityCounts[row.acquisition_priority] = (selectablePriorityCounts[row.acquisition_priority] || 0) + 1;
  }
  const independentSplit = readyDetails.reduce((acc, row) => {
    acc[row.independent_relation_evidence] = (acc[row.independent_relation_evidence] || 0) + 1;
    return acc;
  }, {});
  const readyCovered = readyDetails.filter(row => row.production_covered_marketplace_before).length;
  const readyWithoutAmazon = readyDetails.filter(row => !(row.product_markets_before || []).some(market => /^amazon\./i.test(String(market)))).length;

  const selected = selection.selected;
  const evaluatedAt = new Date(now).toISOString();
  const releaseNeeded = selected.length > 0;
  const releasePath = path.join(projectRoot, 'data', 'affiliate', 'amazon_owner_release_121a1.json');
  if (releaseNeeded) {
    const releaseDoc = {
      phase: 'PHASE121A',
      release: '121a1',
      approval_id: 'PHASE121A-OWNER-RELEASE-2026-12-17-A1',
      released_by: 'project_owner',
      released_at: evaluatedAt,
      max_candidates: maxCandidates,
      instruction: 'Activate every READY candidate in this bounded batch only through the existing activate-released route with valid approval id, dry-run first and then apply. The server re-runs the existing evidence evaluation, Route A/B, Two-Gate, duplicate, HistoricalMismatch, GTIN, marketplace/delivery and registry rules. Existing ACTIVE offers stay untouched.',
      source_summary: {
        source: 'EVIDENCE_ARCHIVE_ROUTE_B_REASSESSMENT',
        archive_rows: source.candidates.length,
        route_b_relation_only_ready: ready.length,
        evaluated_at: evaluatedAt,
        selected_candidates: selected.length,
        selected_unique_parts: new Set(selected.map(item => compact(item.part_number))).size,
        priority_counts: selectablePriorityCounts,
        note: 'Alleen bestaande, gedateerde archiefwaarnemingen die de bestaande Route B-listingregels halen. Geen nieuwe scraping en geen verzonnen ASINs.'
      },
      candidates: selected.map((item, index) => {
        const copy = { ...item };
        delete copy.phase121a_priority;
        delete copy.phase121a_key;
        return {
          ...copy,
          phase121a_meta: {
            selected_rank: index + 1,
            acquisition_priority: item.phase121a_priority,
            candidate_key: item.phase121a_key,
            archive_phase: item.archive_phase || null,
            archive_path: item.archive_path || null,
            registry_duplicate: false
          }
        };
      })
    };
    fs.writeFileSync(releasePath, JSON.stringify(releaseDoc, null, 2) + '\n', 'utf8');
  } else if (fs.existsSync(releasePath)) {
    // Fail closed: never leave a stale or empty release document behind.
    fs.rmSync(releasePath);
  }

  const deliveryCases = PHASE116_EXPIRED_DELIVERY_CASES.map(entry => {
    const markets = marketplaceByPart[entry.part_number] || [];
    const buyable = buyableParts.has(entry.part_number);
    const hasMarketplace = markets.some(market => String(market).toLowerCase() === entry.marketplace);
    return {
      ...entry,
      production_buyable: buyable,
      production_markets: markets,
      production_delivery_markets: (payload.delivery_markets_by_part || {})[entry.part_number] || [],
      status: buyable && hasMarketplace ? 'RESOLVED_ACTIVE_IN_PRODUCTION' : 'STILL_WITHOUT_ACTIVE_OFFER'
    };
  });

  const results = {
    schema_version: 'phase121a-asin-relation-reassessment-v2',
    phase: 'PHASE121A',
    generated_at: new Date().toISOString(),
    evaluated_at: evaluatedAt,
    release_needed: releaseNeeded,
    release_reason: releaseNeeded ? 'NEW_READY_CANDIDATES' : 'NO_NEW_READY_CANDIDATES_AFTER_REASSESSMENT',
    production_snapshot: {
      available: production.available,
      source: production.source,
      generated_at: payload.generatedAt || null,
      buyable_parts: payload.unique_parts_count ?? buyableParts.size,
      nl_unique_parts: payload.nl_unique_parts_count ?? null,
      de_unique_parts: payload.de_unique_parts_count ?? null,
      amazon_active_offers: payload.amazon_active_offers_count ?? null,
      amazon_active_parts: payload.amazon_active_parts_count ?? null,
      amazon_registry_offers: payload.amazon_registry_offers_count ?? null,
      amazon_overlay_offers: payload.amazon_overlay_offers_count ?? null,
      ebay_active_offers: payload.ebay_active_offers_count ?? null,
      ebay_active_parts: payload.ebay_active_parts_count ?? null
    },
    archive: {
      source_status: source.status,
      candidates: source.candidates.length,
      observations_indexed: observationIndex.observations_read,
      archive_phases_indexed: observationIndex.phases.length,
      statuses_without_recovery: rawStatusCounts,
      statuses_with_same_asin_recovery: statusCounts,
      recovery: recoveryCounts,
      top_reasons: Object.entries(reasonCounts).sort((a, b) => b[1] - a[1]).slice(0, 12)
    },
    wave10d_reference: {
      measured_at: '2026-12-14T22:22:17.047Z',
      asin_relation_only_rows: 338,
      unique_parts: 295,
      reason_split: {
        INDEPENDENT_ASIN_RELATION_UNSUPPORTED: 226,
        INDEPENDENT_ASIN_CORROBORATION_MISSING: 112
      }
    },
    route_b_reassessment: {
      ready_rows: ready.length,
      unique_parts: new Set(ready.map(entry => compact(entry.candidate.part_number))).size,
      marketplaces: ready.reduce((acc, entry) => {
        const market = entry.candidate.marketplace;
        acc[market] = (acc[market] || 0) + 1;
        return acc;
      }, {}),
      independent_relation_evidence_split: independentSplit,
      acquisition_priority_counts_all: priorityCounts,
      acquisition_priority_counts_selectable: selectablePriorityCounts,
      production_covered_matching_marketplace: readyCovered,
      production_without_amazon_marketplace: readyWithoutAmazon,
      excluded_already_released_or_active: selection.summary.excluded_already_released_or_active
    },
    exclusions: {
      owner_release_files: excluded.release_files,
      excluded_keys: excluded.keys.size
    },
    selection: selection.summary,
    selected_candidates: selected.map((item, index) => ({
      rank: index + 1,
      part_number: item.part_number,
      asin: item.asin,
      marketplace: item.marketplace,
      acquisition_priority: item.phase121a_priority,
      product_title: item.product_title,
      checked_at: item.checked_at || null,
      delivery_destination_context: item.delivery_destination_context || null,
      delivery_evidence_date: item.delivery_evidence_date || null,
      archive_phase: item.archive_phase || null
    })),
    delivery_cases_phase116: {
      reference: 'PHASE116_AMAZON_PRACTICAL_MATCHING_RESTORATION_REPORT.md §6',
      cases: deliveryCases,
      resolved_active_in_production: deliveryCases.filter(entry => entry.status === 'RESOLVED_ACTIVE_IN_PRODUCTION').length,
      still_without_active_offer: deliveryCases.filter(entry => entry.status !== 'RESOLVED_ACTIVE_IN_PRODUCTION').length
    },
    ready_candidates: readyDetails
  };
  fs.writeFileSync(path.join(outDir, 'phase121a_reassessment.json'), JSON.stringify(results, null, 2) + '\n', 'utf8');

  const lines = [
    '# Fase 121A — herbeoordeling ASIN-relatiekandidaten met Route B (gemeten)',
    '',
    `Gemeten: ${results.generated_at} (evaluatietijd ${evaluatedAt})`,
    '',
    '| Meetpunt | Waarde |',
    '| --- | ---: |',
    `| Archiefkandidaten opnieuw geëvalueerd | ${source.candidates.length} |`,
    `| Zonder herstel: READY / NEEDS_EVIDENCE / REJECTED | ${rawStatusCounts.READY_FOR_ACTIVATION || 0} / ${rawStatusCounts.NEEDS_EVIDENCE || 0} / ${rawStatusCounts.REJECTED || 0} |`,
    `| Met zelfde-ASIN bewijsherstel: READY / NEEDS_EVIDENCE / REJECTED | ${statusCounts.READY_FOR_ACTIVATION || 0} / ${statusCounts.NEEDS_EVIDENCE || 0} / ${statusCounts.REJECTED || 0} |`,
    `| Route B zonder onafhankelijke ASIN-relatie (READY) | ${ready.length} rijen over ${results.route_b_reassessment.unique_parts} onderdelen |`,
    `| Daarvan al in productie gedekt op dezelfde marktplaats | ${readyCovered} van ${ready.length} |`,
    `| Waarvan al in eerdere owner-release of ACTIVE | ${selection.summary.excluded_already_released_or_active} |`,
    `| Kiesbaar voor nieuwe release | ${selection.summary.selectable_candidates} |`,
    `| Nieuwe owner-release 121a1 geschreven | ${releaseNeeded ? 'ja' : 'nee'} (${results.release_reason}) |`,
    '',
    '## Vroegere leveringsgevallen (Fase 116 §6)',
    '',
    '| Onderdeel | ASIN | Productie koopbaar | Markten | Uitkomst |',
    '| --- | --- | --- | --- | --- |',
    ...deliveryCases.map(entry => `| ${entry.part_number} | ${entry.asin} | ${entry.production_buyable ? 'ja' : 'nee'} | ${(entry.production_markets || []).join(', ') || '—'} | ${entry.status} |`),
    ''
  ];
  fs.writeFileSync(path.join(outDir, 'PHASE121A_READY_CANDIDATES.md'), lines.join('\n'), 'utf8');

  console.log(JSON.stringify({
    evaluated_at: evaluatedAt,
    archive_statuses_without_recovery: rawStatusCounts,
    archive_statuses_with_recovery: statusCounts,
    recovery: recoveryCounts,
    route_b_ready_rows: ready.length,
    route_b_unique_parts: results.route_b_reassessment.unique_parts,
    independent_relation_evidence_split: independentSplit,
    production_covered_matching_marketplace: readyCovered,
    selectable_priority_counts: selectablePriorityCounts,
    selection: selection.summary,
    release_needed: releaseNeeded,
    release_reason: results.release_reason,
    delivery_cases_resolved: results.delivery_cases_phase116.resolved_active_in_production
  }, null, 2));
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exit(1);
});
