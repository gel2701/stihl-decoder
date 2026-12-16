#!/usr/bin/env node
/**
 * scripts/wave10h_candidate_evidence_expansion.mjs
 *
 * Wave 10H — new Amazon candidate delivery and evidence enrichment.
 *
 * Reads only existing, recorded sources:
 *   - the Amazon product-check archive (same-ASIN observations);
 *   - the committed knowledge-bank supplemental facts (official documents);
 *   - verified official parts documentation;
 *   - fitment shards and part fitment observations;
 *   - the authenticated parts supersession ledger.
 *
 * It delivers candidates that were NOT in the Wave 10G delivery (267 rows),
 * checks both Amazon.nl and Amazon.de independently, and preserves alternative
 * ASINs. Nothing is fetched from Amazon, no matching rule is changed and no
 * offer is activated. Agent 1 keeps ownership of Amazon Matching Policy,
 * TwoGateVerifier and owner releases.
 */

import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { buildObservationIndex, enrichCandidate } from '../src/affiliate/AmazonEvidenceRecovery.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { evidenceFields } from '../src/affiliate/AmazonEvidenceExpansion.js';
import { resolveKnowledgeBank } from '../src/knowledge/KnowledgeBankPath.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave10h');
const BUYABLE_URL = process.env.PRODUCTION_BUYABLE_URL || 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const MAX_DELIVERY_ROWS = 500;
const compact = value => String(value ?? '').replace(/[^0-9]/g, '');
const normPart = value => String(value ?? '').replace(/[^0-9A-Za-z]/g, '');

function readJson(relativePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchProduction() {
  try {
    const res = await fetch(BUYABLE_URL, {
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15000) : undefined,
      headers: { accept: 'application/json' }
    });
    if (!res.ok) return { available: false, byPart: new Map(), error: `HTTP ${res.status}` };
    const payload = await res.json();
    const byPart = new Map();
    for (const [rawPart, rawMarkets] of Object.entries(payload?.marketplace_by_part || {})) {
      const part = compact(rawPart);
      if (!/^\d{11}$/.test(part)) continue;
      byPart.set(part, new Set((Array.isArray(rawMarkets) ? rawMarkets : []).map(m => String(m || '').toLowerCase()).filter(Boolean)));
    }
    return {
      available: byPart.size > 0,
      generated_at: payload?.generatedAt || payload?.generated_at || null,
      byPart,
      counts: {
        unique_parts: payload?.unique_parts_count ?? byPart.size,
        amazon_active_offers: payload?.amazon_active_offers_count ?? null,
        ebay_active_offers: payload?.ebay_active_offers_count ?? null
      },
      error: byPart.size > 0 ? null : 'EMPTY_SNAPSHOT'
    };
  } catch (error) {
    return { available: false, byPart: new Map(), error: String(error?.message || error) };
  }
}

function readGzipShardLines(relativePath, handler) {
  const filePath = path.join(ROOT, 'data', relativePath.replace(/^data\//, ''));
  if (!fs.existsSync(filePath)) return 0;
  let count = 0;
  try {
    const text = zlib.gunzipSync(fs.readFileSync(filePath)).toString('utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line);
        count += 1;
        handler(row);
      } catch {
        // Ignore a malformed line; other rows still load.
      }
    }
  } catch {
    return count;
  }
  return count;
}

function readSources(partSet) {
  const supplemental = readJson('data/knowledge_bank_supplemental.json', {});
  const documentaryByPart = new Map();
  for (const row of (Array.isArray(supplemental?.supplemental_documentary_fitments) ? supplemental.supplemental_documentary_fitments : [])) {
    const pn = compact(row?.part_number);
    if (!pn) continue;
    if (!documentaryByPart.has(pn)) documentaryByPart.set(pn, []);
    documentaryByPart.get(pn).push({
      model_id: row.model_id || null,
      model_name: row.model_name || null,
      document_title: row.document_title || null,
      document_page: row.document_page ?? null,
      source_file: row.source_file || null,
      original_evidence_date: row.original_evidence_date || null,
      proof_status: row.proof_status || null
    });
  }
  const catalogDoc = readJson('data/parts_catalog.json', { parts: [] });
  const catalogByPart = new Map();
  for (const part of (Array.isArray(catalogDoc?.parts) ? catalogDoc.parts : [])) {
    const pn = compact(part?.part_number);
    if (pn) catalogByPart.set(pn, part);
  }

  const officialDoc = readJson('data/verified_official_parts_evidence.json', []);
  const officialByPart = new Map();
  for (const row of (Array.isArray(officialDoc) ? officialDoc : [])) {
    const pn = compact(row?.part_number);
    if (!pn) continue;
    officialByPart.set(pn, {
      part_name: row.part_name || null,
      models: Array.isArray(row.models) ? row.models : [],
      section_name: row.section_name || null,
      source_url: row.source_url || null,
      doc_ref: row.doc_ref || null,
      page_number: row.page_number ?? null,
      retrieved_at: row.retrieved_at || null,
      verification_status: row.verification_status || null,
      claim_evidence_type: row.claim_evidence_type || null
    });
  }

  const supersessionDoc = readJson('data/parts_supersessions.json', {});
  const supersessionsByPart = new Map();
  for (const row of (Array.isArray(supersessionDoc?.relations) ? supersessionDoc.relations : [])) {
    const from = compact(row?.from_part);
    const to = compact(row?.to_part);
    for (const pn of new Set([from, to].filter(Boolean))) {
      if (!supersessionsByPart.has(pn)) supersessionsByPart.set(pn, []);
      supersessionsByPart.get(pn).push({
        relation: row.relation || null,
        from_part: from || null,
        to_part: to || null,
        counterpart_part: pn === from ? (to || null) : (from || null),
        component: row.component || null,
        evidence_status: row.evidence_status || null,
        source_document: row.source_document || null,
        applicability: row.applicability || null,
        model_ids: Array.isArray(row.scope?.model_ids) ? row.scope.model_ids : [],
        public_active: row.public_active === true
      });
    }
  }

  const fitmentIndex = readJson('data/model_part_fitments.json', {});
  const fitmentsByPart = new Map();
  let fitmentRows = 0;
  for (const shard of (Array.isArray(fitmentIndex?.shards) ? fitmentIndex.shards : [])) {
    const file = shard?.file_path;
    if (!file) continue;
    fitmentRows += readGzipShardLines(file, row => {
      const pn = compact(row?.part_number);
      if (!pn || !partSet.has(pn)) return;
      if (!fitmentsByPart.has(pn)) fitmentsByPart.set(pn, { models: new Set(), sections: new Set() });
      const entry = fitmentsByPart.get(pn);
      const model = row.model_name || row.canonical_model_id;
      if (model) entry.models.add(String(model).replace(/_/g, ' ').trim());
      if (row.section_name) entry.sections.add(String(row.section_name));
    });
  }

  const evidenceIndex = readJson('data/part_fitment_evidence.json', {});
  const fitmentEvidenceByPart = new Map();
  let fitmentObsRows = 0;
  for (const shard of (Array.isArray(evidenceIndex?.shard_files) ? evidenceIndex.shard_files : [])) {
    fitmentObsRows += readGzipShardLines(shard, row => {
      const pn = compact(row?.part_number);
      if (!pn || !partSet.has(pn)) return;
      if (!fitmentEvidenceByPart.has(pn)) {
        fitmentEvidenceByPart.set(pn, { observations: 0, sources: new Set(), models: new Set(), sections: new Set() });
      }
      const entry = fitmentEvidenceByPart.get(pn);
      entry.observations += 1;
      if (row.source_id) entry.sources.add(String(row.source_id));
      if (row.canonical_model_id) entry.models.add(String(row.canonical_model_id));
      if (row.section_name) entry.sections.add(String(row.section_name));
    });
  }

  return {
    supplemental,
    documentaryByPart,
    catalogByPart,
    officialByPart,
    supersessionsByPart,
    fitmentsByPart,
    fitmentEvidenceByPart,
    counts: {
      fitment_shard_rows: fitmentRows,
      fitment_observation_rows: fitmentObsRows,
      documentary_fitment_rows: documentaryByPart.size,
      official_document_parts: officialByPart.size,
      supersession_parts: supersessionsByPart.size
    }
  };
}

function deliveryKey(row) {
  return `${normPart(row?.part_number)}|${String(row?.marketplace || '').toLowerCase()}|${String(row?.asin || '').toUpperCase()}`;
}

async function main() {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const registry = new VerifiedOfferRegistry({
    productionActivationAllowed: false,
    registryPath: path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json')
  });
  registry.loadFromFile();
  const env = {
    AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
    AMAZON_DIRECT_ASIN_ENABLED: 'true'
  };

  const previousDelivery = readJson('output/wave10g/wave10g_candidate_delivery.json', { candidates: [] });
  const previousRows = Array.isArray(previousDelivery?.candidates) ? previousDelivery.candidates : [];
  const previousKeys = new Set(previousRows.map(deliveryKey));

  const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
  const archiveCandidates = source.candidates.filter(candidate => /^[A-Z0-9]{10}$/.test(String(candidate.asin || '').toUpperCase()));
  const partSet = new Set(archiveCandidates.map(candidate => compact(candidate.part_number)).filter(Boolean));
  const sources = readSources(partSet);
  const index = buildObservationIndex({ root: ROOT, now: nowMs });
  const production = await fetchProduction();

  const byPartMarket = new Map();
  for (const candidate of archiveCandidates) {
    const pn = compact(candidate.part_number);
    const market = String(candidate.marketplace || '').toLowerCase();
    const asin = String(candidate.asin || '').toUpperCase();
    if (!/^\d{11}$/.test(pn) || !['amazon.nl', 'amazon.de'].includes(market) || !asin) continue;
    const key = `${pn}|${market}`;
    if (!byPartMarket.has(key)) byPartMarket.set(key, new Set());
    byPartMarket.get(key).add(asin);
  }

  const seen = new Set();
  const rows = [];
  const statusesAll = {};
  let previousMatchedRows = 0;
  let archiveRows = 0;

  for (const candidate of archiveCandidates) {
    const key = deliveryKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    archiveRows += 1;
    const enrichment = enrichCandidate({ ...candidate }, index, { now: nowMs });
    const enriched = enrichment.candidate;
    const evaluation = evaluateAmazonCandidate({ candidate: { ...enriched }, registry, env, now: nowMs });
    statusesAll[evaluation.status] = (statusesAll[evaluation.status] || 0) + 1;
    const isPrevious = previousKeys.has(key);
    if (isPrevious) previousMatchedRows += 1;
    rows.push({
      key,
      isPrevious,
      enriched,
      evaluation,
      recovery: enrichment.recovery,
      part_number: compact(enriched.part_number),
      marketplace: String(enriched.marketplace || '').toLowerCase(),
      asin: String(enriched.asin || '').toUpperCase()
    });
  }

  const newRows = rows.filter(row => !row.isPrevious);
  const newNonRejected = newRows.filter(row => row.evaluation.status !== 'REJECTED');
  const statusesNew = {};
  const reasonsNew = {};
  const enrichmentCounts = {
    documentary_fitment_parts: 0,
    documentary_fitment_rows: 0,
    official_document_parts: 0,
    supersession_parts: 0,
    supersession_links: 0,
    fitment_model_parts: 0,
    fitment_evidence_parts: 0,
    fitment_evidence_observations: 0,
    same_asin_recovered_rows: 0,
    rows_with_any_enrichment: 0,
    rows_with_part_identity_evidence: 0
  };
  const marketCountsNew = {};
  const partMarketsObserved = new Map();
  for (const row of newNonRejected) {
    statusesNew[row.evaluation.status] = (statusesNew[row.evaluation.status] || 0) + 1;
    marketCountsNew[row.marketplace] = (marketCountsNew[row.marketplace] || 0) + 1;
    for (const reason of (row.evaluation.reasons || [])) {
      const code = String(reason).split(':')[0];
      reasonsNew[code] = (reasonsNew[code] || 0) + 1;
    }
    if (!partMarketsObserved.has(row.part_number)) partMarketsObserved.set(row.part_number, new Set());
    partMarketsObserved.get(row.part_number).add(row.marketplace);
  }

  const deliveryCandidates = [];
  for (const row of newNonRejected) {
    const pn = row.part_number;
    const enriched = row.enriched;
    const documentary = sources.documentaryByPart.get(pn) || [];
    const official = sources.officialByPart.get(pn) || null;
    const supersessions = sources.supersessionsByPart.get(pn) || [];
    const fitments = sources.fitmentsByPart.get(pn) || { models: new Set(), sections: new Set() };
    const fitmentEvidence = sources.fitmentEvidenceByPart.get(pn) || { observations: 0, sources: new Set(), models: new Set(), sections: new Set() };
    const catalog = sources.catalogByPart.get(pn) || null;
    const recoveredFields = (row.recovery?.provenance || []).map(entry => entry.field).filter(Boolean);
    const alternatives = [...(byPartMarket.get(`${pn}|${row.marketplace}`) || new Set())]
      .filter(asin => asin !== row.asin)
      .sort();
    const observedMarkets = [...(partMarketsObserved.get(pn) || new Set())].sort();
    const missingObservedMarket = observedMarkets.includes('amazon.nl') && !observedMarkets.includes('amazon.de')
      ? 'amazon.de'
      : (observedMarkets.includes('amazon.de') && !observedMarkets.includes('amazon.nl') ? 'amazon.nl' : null);
    const provenanceSources = [];
    if (documentary.length > 0) provenanceSources.push('KNOWLEDGE_BANK_DOCUMENTARY_FITMENT');
    if (official) provenanceSources.push('VERIFIED_OFFICIAL_PARTS_DOCUMENTATION');
    if (supersessions.length > 0) provenanceSources.push('PARTS_SUPERSESSIONS');
    if (fitments.models.size > 0 || fitments.sections.size > 0) provenanceSources.push('MODEL_PART_FITMENTS');
    if (fitmentEvidence.observations > 0) provenanceSources.push('PART_FITMENT_EVIDENCE_OBSERVATIONS');
    if (recoveredFields.length > 0) provenanceSources.push('SAME_ASIN_ARCHIVE_OBSERVATIONS');
    if (alternatives.length > 0) provenanceSources.push('ALTERNATIVE_ASINS_PRESERVED');

    if (documentary.length > 0) {
      enrichmentCounts.documentary_fitment_parts += 1;
      enrichmentCounts.documentary_fitment_rows += documentary.length;
    }
    if (official) enrichmentCounts.official_document_parts += 1;
    if (supersessions.length > 0) {
      enrichmentCounts.supersession_parts += 1;
      enrichmentCounts.supersession_links += supersessions.length;
    }
    if (fitments.models.size > 0 || fitments.sections.size > 0) enrichmentCounts.fitment_model_parts += 1;
    if (fitmentEvidence.observations > 0) {
      enrichmentCounts.fitment_evidence_parts += 1;
      enrichmentCounts.fitment_evidence_observations += fitmentEvidence.observations;
    }
    if (recoveredFields.length > 0) enrichmentCounts.same_asin_recovered_rows += 1;
    if (provenanceSources.length > 0) enrichmentCounts.rows_with_any_enrichment += 1;
    if (documentary.length > 0 || official || fitments.models.size > 0 || fitmentEvidence.observations > 0) {
      enrichmentCounts.rows_with_part_identity_evidence += 1;
    }

    const markets = production.available ? (production.byPart.get(pn) || new Set()) : null;
    const noAnyBuyLink = production.available ? markets.size === 0 : false;
    const targetMarketCovered = production.available ? markets.has(row.marketplace) : false;
    let productionPriority = 0;
    if (production.available) {
      if (noAnyBuyLink) productionPriority = 5;
      else if (!targetMarketCovered) productionPriority = 4;
      else if (!markets.has('amazon.nl') && !markets.has('amazon.de')) productionPriority = 3;
      else productionPriority = 1;
    }
    const fields = evidenceFields(enriched);
    const base = {
      part_number: pn,
      asin: row.asin,
      marketplace: row.marketplace,
      status: row.evaluation.status,
      reasons: (row.evaluation.reasons || []).slice(0, 8),
      evidence_route: row.evaluation.evidence?.evidence_route || null,
      product_title: enriched.product_title || null,
      brand: enriched.brand || null,
      brand_source: enriched.brand_source || null,
      ean_gtin: enriched.ean_gtin || null,
      gtin_source: enriched.gtin_source || null,
      manufacturer_part_number: enriched.manufacturer_part_number || null,
      manufacturer_part_number_source: enriched.manufacturer_part_number_source || null,
      independent_evidence_url: enriched.independent_evidence_url || null,
      independent_evidence_scope: enriched.independent_evidence_scope || null,
      independent_evidence_checked_at: enriched.independent_evidence_checked_at || null,
      delivery_status: enriched.delivery_status || null,
      delivery_destination_context: enriched.delivery_destination_context || null,
      ships_to_nl: enriched.ships_to_nl === true ? true : (enriched.ships_to_nl === false ? false : null),
      ships_to_de: enriched.ships_to_de === true ? true : (enriched.ships_to_de === false ? false : null),
      delivery_evidence_date: enriched.delivery_evidence_date || null,
      checked_at: enriched.checked_at || null,
      archive_phase: enriched.archive_phase || null,
      archive_path: enriched.archive_path || null,
      evidence_filled: fields.filled,
      evidence_missing: fields.missing,
      alternative_asins: alternatives,
      production_covered_markets: markets ? [...markets].sort() : null,
      production_priority: productionPriority || null,
      amazon_marketplaces_observed: observedMarkets,
      missing_amazon_marketplace_observation: missingObservedMarket,
      evidence_enrichment: {
        sources: provenanceSources,
        catalog_part_name: catalog ? (catalog.part_name_normalized || catalog.part_name || null) : null,
        documentary_fitments_count: documentary.length,
        documentary_fitments: documentary.slice(0, 4),
        official_parts_documentation: official,
        fitment_models: [...fitments.models].sort().slice(0, 40),
        fitment_sections: [...fitments.sections].sort().slice(0, 20),
        fitment_evidence_observations: fitmentEvidence.observations,
        fitment_evidence_sources: [...fitmentEvidence.sources].sort().slice(0, 10),
        supersessions_count: supersessions.length,
        supersessions: supersessions.slice(0, 4),
        same_asin_recovered_fields: recoveredFields,
        same_asin_observation: row.recovery?.observation || null,
        agent1_review_required: true,
        measured_not_activated: true
      }
    };
    deliveryCandidates.push(base);
  }

  deliveryCandidates.sort((a, b) => {
    const score = item => (item.production_priority || 0) * 100
      + (item.evidence_enrichment.sources.length || 0) * 5
      + (item.status === 'READY_FOR_ACTIVATION' ? 400 : 0)
      + (item.evidence_enrichment.supersessions_count > 0 ? 500 : 0)
      + (item.evidence_enrichment.documentary_fitments_count > 0 ? 30 : 0)
      + (item.evidence_enrichment.official_parts_documentation ? 30 : 0)
      + (item.alternative_asins.length > 0 ? 3 : 0);
    return score(b) - score(a)
      || String(a.part_number).localeCompare(String(b.part_number))
      || a.marketplace.localeCompare(b.marketplace)
      || a.asin.localeCompare(b.asin);
  });
  const deliveredRows = deliveryCandidates.slice(0, MAX_DELIVERY_ROWS);
  const deliveredStatuses = {};
  const deliveredByMarket = {};
  for (const row of deliveredRows) {
    deliveredStatuses[row.status] = (deliveredStatuses[row.status] || 0) + 1;
    deliveredByMarket[row.marketplace] = (deliveredByMarket[row.marketplace] || 0) + 1;
  }
  const crossMarketObservedParts = [...partMarketsObserved.values()].filter(set => set.size > 1).length;
  const previouslyDeliveredStillPresent = previousRows.filter(row => previousKeys.has(deliveryKey(row))).length;
  const knowledgeAccess = resolveKnowledgeBank();
  const priorKnowledgeVerification = readJson('output/wave8i/wave10d_knowledge_verification.json', {});

  const summary = {
    schema_version: 'wave10h-candidate-evidence-expansion-v1',
    phase: 'WAVE10H',
    generated_at: nowIso,
    measured_not_activated: true,
    note: 'New Amazon candidate rows and evidence enrichments for Agent 1. No Amazon API call, no Creators API, no matching-rule change and no activation.',
    policy: {
      amazon_creators_api_used: false,
      matching_policy_changed: false,
      two_gate_unchanged: true,
      missing_independent_asin_is_not_rejection: true,
      route_a_b_c_unchanged: true,
      amazon_nl_and_de_checked_separately: true,
      alternative_asins_preserved: true
    },
    archive: {
      source_status: source.status,
      rows_read: archiveRows,
      observations_indexed: index.observations_read,
      phases_indexed: index.phases.length,
      unique_parts: partSet.size,
      statuses: statusesAll
    },
    previous_delivery: {
      source: 'output/wave10g/wave10g_candidate_delivery.json',
      rows: previousRows.length,
      keys: previousKeys.size,
      keys_present_in_archive: previousMatchedRows,
      replayed_alone: false,
      new_rows_excluding_previous: newRows.length
    },
    new_candidates: {
      non_rejected_available: newNonRejected.length,
      rejected_excluded: newRows.length - newNonRejected.length,
      statuses: statusesNew,
      top_reasons: Object.entries(reasonsNew).sort((a, b) => b[1] - a[1]).slice(0, 15),
      marketplaces: marketCountsNew,
      parts_observed_in_both_amazon_markets: crossMarketObservedParts
    },
    production_coverage: {
      available: production.available,
      generated_at: production.generated_at || null,
      error: production.error || null,
      counts: production.counts || null
    },
    evidence_sources: {
      knowledge_bank_access: {
        status: knowledgeAccess.status,
        reason: knowledgeAccess.reason || null,
        required_location: knowledgeAccess.required_location || null,
        cloud_repository: knowledgeAccess.cloud_repository || null,
        prior_verified_run: {
          run_id: priorKnowledgeVerification?.run?.id || null,
          status: priorKnowledgeVerification?.knowledge_bank?.status || null,
          evidence_records: priorKnowledgeVerification?.knowledge_bank?.evidence_records ?? null,
          oem_numbers: priorKnowledgeVerification?.knowledge_bank?.oem_numbers ?? null,
          models: priorKnowledgeVerification?.knowledge_bank?.models ?? null,
          gtins: priorKnowledgeVerification?.knowledge_bank?.gtins ?? null
        },
        supplemental_file: 'data/knowledge_bank_supplemental.json',
        supplemental_import_version: sources.supplemental?.import_version || null,
        supplemental_documentary_fitments: Number(sources.supplemental?.supplemental_documentary_fitments_count ?? 0)
      },
      newly_measured_on_new_candidates: enrichmentCounts,
      source_counts: sources.counts,
      official_document_parts_available: sources.officialByPart.size,
      fitment_evidence_rows_read: sources.counts.fitment_observation_rows,
      fitment_shard_rows_read: sources.counts.fitment_shard_rows
    },
    delivery: {
      file: 'output/wave10h/wave10h_candidate_delivery.json',
      rows_available: deliveryCandidates.length,
      rows_delivered: deliveredRows.length,
      rows_capped: deliveryCandidates.length > deliveredRows.length,
      same_267_only: false,
      statuses: deliveredStatuses,
      marketplaces: deliveredByMarket
    }
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUT_DIR, 'wave10h_candidate_delivery.json'),
    `${JSON.stringify({
      schema_version: 'amazon-candidate-evidence-package-v2',
      phase: 'WAVE10H',
      generated_at: nowIso,
      measured_not_activated: true,
      note: 'New candidates and evidence enrichments for Agent 1. Rows from the Wave 10G 267-row delivery are excluded from this delivery. No matching rule or activation is changed.',
      previous_delivery_rows_excluded: previousKeys.size,
      new_candidates_not_in_previous_delivery: newNonRejected.length,
      rows_available: deliveryCandidates.length,
      rows_capped: deliveryCandidates.length > deliveredRows.length,
      alternative_asins_preserved: true,
      missing_independent_asin_is_not_rejection: true,
      matching_policy_changed: false,
      amazon_marketplaces_checked: ['amazon.nl', 'amazon.de'],
      candidates: deliveredRows
    }, null, 2)}\n`,
    'utf8'
  );
  fs.writeFileSync(path.join(OUT_DIR, 'wave10h_candidate_evidence_expansion.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

  const md = [
    '# Wave 10H — nieuwe Amazon-kandidaten en bewijsverrijking',
    '',
    `Gemeten: ${nowIso}`,
    '',
    '| Meetpunt | Waarde |',
    '|---|---:|',
    `| Archiefrijen gelezen | ${summary.archive.rows_read} |`,
    `| Unieke archiefonderdelen | ${summary.archive.unique_parts} |`,
    `| Rijen in eerdere Wave 10G-levering | ${previousRows.length} |`,
    `| Nieuwe kandidaatrijen buiten de eerdere 267 | ${newNonRejected.length} |`,
    `| Waarvan afgewezen (bewezen fout, niet geleverd) | ${newRows.length - newNonRejected.length} |`,
    `| Geleverde nieuwe rijen (max ${MAX_DELIVERY_ROWS}) | ${deliveredRows.length} |`,
    `| Rijen met bewijsverrijking | ${enrichmentCounts.rows_with_any_enrichment} |`,
    `| Rijen met documentaire/officiële/fitment-identiteit | ${enrichmentCounts.rows_with_part_identity_evidence} |`,
    `| Kennismodel-fitments gekoppeld | ${enrichmentCounts.documentary_fitment_rows} rijen op ${enrichmentCounts.documentary_fitment_parts} onderdelen |`,
    `| Officiële onderdelendocumentatie gekoppeld | ${enrichmentCounts.official_document_parts} onderdelen |`,
    `| Supersessierelaties gekoppeld | ${enrichmentCounts.supersession_links} relaties op ${enrichmentCounts.supersession_parts} onderdelen |`,
    `| Fitmentgegevens gekoppeld | ${enrichmentCounts.fitment_model_parts} onderdelen |`,
    `| Bestaande productwaarnemingen gekoppeld | ${enrichmentCounts.fitment_evidence_observations} waarnemingen op ${enrichmentCounts.fitment_evidence_parts} onderdelen |`,
    `| Zelfde-ASIN bewijsvelden hersteld | ${enrichmentCounts.same_asin_recovered_rows} rijen |`,
    `| Onderdelen met waarnemingen in NL én DE | ${crossMarketObservedParts} |`,
    '',
    '## Beleid',
    '',
    '- Geen Amazon Creators API gebruikt.',
    '- Amazon.nl en Amazon.de afzonderlijk gecontroleerd; geen ASIN overgezet tussen marktplaatsen.',
    '- Alternatieve ASINs per onderdeel en marktplaats behouden.',
    '- Ontbrekende onafhankelijke ASIN-vermelding is geen afkeuringsreden.',
    '- Amazon Compatibility First, Activation First, Route A/B/C en Two-Gate zijn ongewijzigd.',
    '- Geen activatie; iedere rij houdt `agent1_review_required: true`.',
    '',
    '## Bronstand',
    '',
    `- Kennisbank in deze runtime: ${knowledgeAccess.status}${knowledgeAccess.reason ? ` (${knowledgeAccess.reason})` : ''}.`,
    `- Eerdere geverifieerde kennisbankrun: ${priorKnowledgeVerification?.knowledge_bank?.status || 'onbekend'} (${priorKnowledgeVerification?.knowledge_bank?.evidence_records ?? 'n.v.t.'} records, ${priorKnowledgeVerification?.knowledge_bank?.oem_numbers ?? 'n.v.t.'} OEM-nummers, ${priorKnowledgeVerification?.knowledge_bank?.gtins ?? 'n.v.t.'} GTIN's).`,
    `- Gecommitte kennisbankaanvulling gebruikt: ${Number(sources.supplemental?.supplemental_documentary_fitments_count ?? 0)} documentaire fitmentrijen.`,
    `- Productiesnapshot: ${production.available ? `beschikbaar (${production.generated_at || 'datum onbekend'})` : `niet beschikbaar (${production.error || 'onbekend'})`}.`,
    ''
  ];
  fs.writeFileSync(path.join(OUT_DIR, 'wave10h_candidate_evidence_expansion.md'), `${md.join('\n')}\n`, 'utf8');

  console.log(JSON.stringify({
    archive_rows: archiveRows,
    previous_delivery_rows: previousRows.length,
    new_non_rejected: newNonRejected.length,
    delivered: deliveredRows.length,
    statuses_new: statusesNew,
    delivered_statuses: deliveredStatuses,
    delivered_markets: deliveredByMarket,
    enrichment: enrichmentCounts,
    knowledge_access: knowledgeAccess.status,
    production_available: production.available
  }, null, 2));
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exit(1);
});
