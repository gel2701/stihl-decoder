#!/usr/bin/env node
/**
 * scripts/wave10j_amazon_evidence_enrichment.mjs
 *
 * Wave 10J — Amazon evidence enrichment for the NEEDS_EVIDENCE rows that have
 * no Amazon coverage in the current production snapshot.
 *
 * Input: output/wave10i/wave10i_amazon_handoff_500.json (Wave 10I handoff of
 * the Wave 10H/500 candidate delivery).
 * Primary focus: 147 NEEDS_EVIDENCE rows / 56 parts without Amazon coverage,
 * and within them the 28 rows / 14 parts without ANY buy option.
 *
 * Reuses ONLY existing recorded sources:
 *  - same-ASIN product-check archive observations (dated);
 *  - model/part fitment shards and recorded fitment observations;
 *  - verified official parts evidence and knowledge-bank supplemental facts;
 *  - parts catalog, supersession ledger and verified Amazon registry;
 *  - alternative ASINs already preserved in the handoff plus active registry
 *    ASINs and sibling handoff rows for the same part.
 *
 * No Amazon Creators API, no Amazon API call, no matching-rule change, no
 * activation. Compatibility First, Activation First, Route A/B/C and Two-Gate
 * remain owned by Agent 1.
 */

import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildObservationIndex, enrichCandidate } from '../src/affiliate/AmazonEvidenceRecovery.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave10j');
const HANDOFF_PATH = path.join(ROOT, 'output', 'wave10i', 'wave10i_amazon_handoff_500.json');
const OUT_PATH = path.join(OUT_DIR, 'wave10j_amazon_evidence_enrichment.json');

const compact = value => String(value ?? '').replace(/[^0-9]/g, '');
const normPart = value => String(value ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
const clean = value => String(value ?? '').trim();

function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function readGzipShardLines(filePath, handler) {
  if (!filePath || !fs.existsSync(filePath)) return 0;
  let count = 0;
  try {
    const text = zlib.gunzipSync(fs.readFileSync(filePath)).toString('utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        handler(JSON.parse(line));
        count += 1;
      } catch { /* skip malformed line */ }
    }
  } catch { /* ignore unreadable shard */ }
  return count;
}

function buildSourceIndex(partSet) {
  const catalogDoc = readJson(path.join(ROOT, 'data/parts_catalog.json'), { parts: [] });
  const catalogByPart = new Map();
  for (const part of (Array.isArray(catalogDoc.parts) ? catalogDoc.parts : [])) {
    const pn = compact(part?.part_number);
    if (pn) catalogByPart.set(pn, part);
  }

  const officialDoc = readJson(path.join(ROOT, 'data/verified_official_parts_evidence.json'), []);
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

  const supplemental = readJson(path.join(ROOT, 'data/knowledge_bank_supplemental.json'), {});
  const documentaryByPart = new Map();
  for (const row of (Array.isArray(supplemental?.supplemental_documentary_fitments) ? supplemental.supplemental_documentary_fitments : [])) {
    const pn = compact(row?.part_number);
    if (!pn || !partSet.has(pn)) continue;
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

  const supersessionDoc = readJson(path.join(ROOT, 'data/parts_supersessions.json'), {});
  const supersessionsByPart = new Map();
  for (const row of (Array.isArray(supersessionDoc?.relations) ? supersessionDoc.relations : [])) {
    const from = compact(row?.from_part);
    const to = compact(row?.to_part);
    for (const pn of new Set([from, to].filter(Boolean))) {
      if (!partSet.has(pn)) continue;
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

  const fitmentIndex = readJson(path.join(ROOT, 'data/model_part_fitments.json'), {});
  const fitmentsByPart = new Map();
  let fitmentRows = 0;
  for (const shard of (Array.isArray(fitmentIndex?.shards) ? fitmentIndex.shards : [])) {
    const file = path.join(ROOT, 'data', shard?.file_path || '');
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

  const evidenceIndex = readJson(path.join(ROOT, 'data/part_fitment_evidence.json'), {});
  const fitmentEvidenceByPart = new Map();
  let fitmentObservationRows = 0;
  for (const shard of (Array.isArray(evidenceIndex?.shard_files) ? evidenceIndex.shard_files : [])) {
    fitmentObservationRows += readGzipShardLines(shard, row => {
      const pn = compact(row?.part_number);
      if (!pn || !partSet.has(pn)) return;
      if (!fitmentEvidenceByPart.has(pn)) {
        fitmentEvidenceByPart.set(pn, { observations: 0, sources: new Set(), models: new Set(), sections: new Set(), gtins: new Set() });
      }
      const entry = fitmentEvidenceByPart.get(pn);
      entry.observations += 1;
      if (row.source_id) entry.sources.add(String(row.source_id));
      if (row.canonical_model_id) entry.models.add(String(row.canonical_model_id));
      if (row.section_name) entry.sections.add(String(row.section_name));
      const gtin = compact(row.gtin || row.ean || row.ean_gtin);
      if (/^\d{8,14}$/.test(gtin)) entry.gtins.add(gtin);
    });
  }

  const registry = readJson(path.join(ROOT, 'data/affiliate/verified_amazon_registry.json'), { offers: [] });
  const registryByPart = new Map();
  const registryByAsin = new Map();
  for (const offer of (Array.isArray(registry?.offers) ? registry.offers : [])) {
    if (!offer || String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
    const pn = compact(offer.part_number);
    const asin = clean(offer.asin).toUpperCase();
    if (pn) {
      if (!registryByPart.has(pn)) registryByPart.set(pn, []);
      registryByPart.get(pn).push(offer);
    }
    if (asin) {
      if (!registryByAsin.has(asin)) registryByAsin.set(asin, []);
      registryByAsin.get(asin).push(offer);
    }
  }

  return {
    catalogByPart,
    officialByPart,
    documentaryByPart,
    supersessionsByPart,
    fitmentsByPart,
    fitmentEvidenceByPart,
    registryByPart,
    registryByAsin,
    counts: {
      fitment_shard_rows: fitmentRows,
      fitment_observation_rows: fitmentObservationRows,
      official_document_parts: officialByPart.size,
      registry_active_offers: Array.isArray(registry?.offers) ? registry.offers.filter(o => String(o.status || '').toUpperCase() === 'ACTIVE').length : 0
    }
  };
}

function deliveryEvidenceForRow(row, enriched, recovery) {
  const shipsNl = row.ships_to_nl === true || enriched.ships_to_nl === true || recovery?.recovered?.ships_to_nl === true;
  const shipsDe = row.ships_to_de === true || enriched.ships_to_de === true || recovery?.recovered?.ships_to_de === true;
  const confirmed = [];
  if (shipsNl) confirmed.push('NL');
  if (shipsDe) confirmed.push('DE');
  return {
    source: recovery?.recovered?.ships_to_nl || recovery?.recovered?.ships_to_de ? 'ARCHIVE_SAME_ASIN_OBSERVATION' : 'WAVE10I_HANDOFF',
    delivery_status: enriched.delivery_status || row.delivery_status || null,
    delivery_destination_context: enriched.delivery_destination_context || row.delivery_destination_context || null,
    ships_to_nl: shipsNl ? true : (row.ships_to_nl === false ? false : null),
    ships_to_de: shipsDe ? true : (row.ships_to_de === false ? false : null),
    confirmed_destinations: confirmed,
    missing_destinations: ['NL', 'DE'].filter(m => !confirmed.includes(m)),
    evidence_date: enriched.delivery_evidence_date || recovery?.recovered?.delivery_evidence_date || row.delivery_evidence_date || null,
    delivery_evidence_text: enriched.delivery_evidence || recovery?.recovered?.delivery_evidence || null,
    same_asin_observation: recovery?.observation || row.evidence?.same_asin_observation || null,
    note: 'Alleen waargenomen leveringsfeiten; een ontbrekende bestemming wordt niet uit de andere markt of de marketplace-default afgeleid.'
  };
}

function brandEvidenceForRow(row, enriched, recovery) {
  const title = clean(row.product_title);
  const titleMention = /^(?:original\s+)?stihl\b/i.test(title);
  if (clean(enriched.brand)) {
    return {
      value: clean(enriched.brand),
      status: recovery?.recovered?.brand ? 'RECOVERED_FROM_DATED_ARCHIVE' : 'PRESENT_IN_WAVE10I_HANDOFF',
      source: recovery?.recovered?.brand_source || 'WAVE10I_HANDOFF',
      confidence: recovery?.recovered?.brand_evidence_confidence ?? null,
      snippet: recovery?.recovered?.brand_evidence_snippet || null
    };
  }
  if (titleMention) {
    return {
      value: 'STIHL',
      status: 'TITLE_MENTION_ONLY_UNVERIFIED',
      source: 'PRODUCT_TITLE',
      confidence: null,
      snippet: title.slice(0, 180),
      note: 'Merkvermelding in de titel is een aanknopingspunt, geen geverifieerd merkenbewijs.'
    };
  }
  return { value: null, status: 'MISSING', source: null, note: 'Geen merkenbewijs in de beschikbare bronnen.' };
}

function main() {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const handoff = readJson(HANDOFF_PATH);
  if (!handoff || !Array.isArray(handoff.rows)) throw new Error('Wave 10I Amazon handoff ontbreekt of is ongeldig.');

  const uncovered = handoff.rows.filter(row => row?.handoff_status === 'NEEDS_EVIDENCE'
    && row?.current_production?.production_covered_current_any_amazon === false);
  const noBuy = uncovered.filter(row => (row?.current_production?.production_markets_current_2026_12_24 || []).length === 0);
  const partSet = new Set(uncovered.map(row => compact(row.part_number)).filter(Boolean));

  // Alternative ASINs from all 500 handoff rows for the same part, plus the
  // row's own preserved alternatives and active registry ASINs.
  const handoffAsinsByPart = new Map();
  for (const row of handoff.rows) {
    const pn = compact(row.part_number);
    const asin = clean(row.asin).toUpperCase();
    if (!pn || !asin) continue;
    if (!handoffAsinsByPart.has(pn)) handoffAsinsByPart.set(pn, new Set());
    handoffAsinsByPart.get(pn).add(asin);
  }

  const sources = buildSourceIndex(partSet);
  const observationIndex = buildObservationIndex({ root: ROOT, now: nowMs });

  const candidateInput = row => ({
    part_number: compact(row.part_number),
    asin: clean(row.asin).toUpperCase(),
    marketplace: clean(row.marketplace).toLowerCase(),
    brand: clean(row.brand),
    product_title: clean(row.product_title),
    ean_gtin: clean(row.ean_gtin) || null,
    manufacturer_part_number: clean(row.manufacturer_part_number) || null,
    ships_to_nl: row.ships_to_nl,
    ships_to_de: row.ships_to_de,
    delivery_status: row.delivery_status || null,
    delivery_destination_context: row.delivery_destination_context || null,
    delivery_evidence_date: row.delivery_evidence_date || null,
    delivery_evidence: row.delivery_evidence || null
  });

  const enrichedRows = uncovered.map(row => {
    const pn = compact(row.part_number);
    const asin = clean(row.asin).toUpperCase();
    const { candidate: enriched, recovery } = enrichCandidate(candidateInput(row), observationIndex, { now: nowMs, part_number: pn, marketplace: clean(row.marketplace).toLowerCase() });
    const registryOffers = [...(sources.registryByAsin.get(asin) || []), ...(sources.registryByPart.get(pn) || [])]
      .filter((offer, index, list) => list.findIndex(o => o.asin === offer.asin && o.marketplace === offer.marketplace && o.part_number === offer.part_number) === index);
    const registryExact = registryOffers.filter(o => clean(o.asin).toUpperCase() === asin && compact(o.part_number) === pn);
    const registryBrand = registryExact.find(o => clean(o.brand))?.brand || registryOffers.find(o => clean(o.brand))?.brand || null;
    const registryMpn = registryExact.find(o => clean(o.manufacturer_part_number))?.manufacturer_part_number
      || registryOffers.find(o => clean(o.manufacturer_part_number))?.manufacturer_part_number || null;
    const registryGtin = registryExact.find(o => clean(o.ean_gtin))?.ean_gtin
      || registryOffers.find(o => clean(o.ean_gtin))?.ean_gtin || null;
    const registryEvidenceUrl = registryExact.find(o => clean(o.independent_evidence_url))?.independent_evidence_url
      || registryOffers.find(o => clean(o.independent_evidence_url))?.independent_evidence_url || null;

    const brandEvidence = brandEvidenceForRow(row, enriched, recovery);
    if (!brandEvidence.value && registryBrand) {
      brandEvidence.value = registryBrand;
      brandEvidence.status = 'VERIFIED_AMAZON_REGISTRY';
      brandEvidence.source = 'data/affiliate/verified_amazon_registry.json';
    }
    const deliveryEvidence = deliveryEvidenceForRow(row, enriched, recovery);
    const catalog = sources.catalogByPart.get(pn) || null;
    const official = sources.officialByPart.get(pn) || null;
    const documentary = sources.documentaryByPart.get(pn) || [];
    const fitments = sources.fitmentsByPart.get(pn) || { models: new Set(), sections: new Set() };
    const fitmentEvidence = sources.fitmentEvidenceByPart.get(pn) || { observations: 0, sources: new Set(), models: new Set(), sections: new Set(), gtins: new Set() };
    const supersessions = sources.supersessionsByPart.get(pn) || [];

    const alternatives = new Set([
      ...(Array.isArray(row.alternative_asins) ? row.alternative_asins : []),
      ...(handoffAsinsByPart.get(pn) || []),
      ...registryOffers.map(o => clean(o.asin).toUpperCase())
    ]);
    alternatives.delete(asin);
    const alternativeAsins = [...alternatives].filter(a => /^[A-Z0-9]{10}$/.test(a)).sort();
    const alternativesAdded = alternativeAsins.filter(a => !(Array.isArray(row.alternative_asins) ? row.alternative_asins : []).includes(a));

    const gtinCandidates = [clean(row.ean_gtin), clean(enriched.ean_gtin), clean(registryGtin), ...fitmentEvidence.gtins].filter(g => /^\d{8,14}$/.test(g));
    const gtin = gtinCandidates[0] || null;
    const mpn = clean(row.manufacturer_part_number) || clean(enriched.manufacturer_part_number) || clean(registryMpn) || null;
    const independentUrl = clean(row.independent_evidence_url) || clean(registryEvidenceUrl) || null;

    const has = {
      BRAND: Boolean(brandEvidence.value && brandEvidence.status !== 'TITLE_MENTION_ONLY_UNVERIFIED'),
      MANUFACTURER_PART_NUMBER: Boolean(mpn),
      GTIN: Boolean(gtin),
      INDEPENDENT_EVIDENCE_URL: Boolean(independentUrl),
      DELIVERY_NL: deliveryEvidence.ships_to_nl === true,
      DELIVERY_DE: deliveryEvidence.ships_to_de === true
    };
    const missingBefore = Array.isArray(row.evidence_missing) ? [...row.evidence_missing] : [];
    const missingAfter = missingBefore.filter(field => !has[field]);
    const enrichedFields = missingBefore.filter(field => has[field]);
    const identityEvidence = {
      catalog_part_number: pn,
      catalog_part_name: catalog ? (catalog.part_name_normalized || catalog.part_name || null) : null,
      catalog_part_name_de: catalog?.part_name_de || null,
      catalog_source: catalog ? 'data/parts_catalog.json' : null,
      official_parts_documentation: official,
      documentary_fitments_count: documentary.length,
      documentary_fitments: documentary.slice(0, 4),
      fitment_models_count: fitments.models.size,
      fitment_models: [...fitments.models].sort().slice(0, 30),
      fitment_sections: [...fitments.sections].sort().slice(0, 15),
      fitment_evidence_observations: fitmentEvidence.observations,
      fitment_evidence_sources: [...fitmentEvidence.sources].sort().slice(0, 10),
      supersessions_count: supersessions.length,
      supersessions: supersessions.slice(0, 4),
      registry_observations: registryOffers.map(o => ({
        part_number: o.part_number || null,
        asin: o.asin || null,
        marketplace: o.marketplace || null,
        brand: o.brand || null,
        manufacturer_part_number: o.manufacturer_part_number || null,
        ean_gtin: o.ean_gtin || null,
        product_title: o.product_title || null,
        status: o.status || null,
        source: 'data/affiliate/verified_amazon_registry.json'
      })),
      part_identity_present: Boolean(catalog || official || documentary.length > 0 || fitments.models.size > 0 || fitmentEvidence.observations > 0 || supersessions.length > 0),
      note: 'Onderdeelidentiteit is afkomstig uit catalogus, officiële documentatie, fitments en supersessies. Een catalogusnummer wordt niet automatisch een op de Amazon-vermelding waargenomen MPN; LISTING_MPN blijft apart.'
    };
    const identityFields = ['official_documentation', 'fitment_models', 'fitment_evidence_observations', 'documentary_fitments', 'supersessions', 'registry_observations']
      .filter(key => {
        if (key === 'official_documentation') return Boolean(official);
        if (key === 'fitment_models') return fitments.models.size > 0;
        if (key === 'fitment_evidence_observations') return fitmentEvidence.observations > 0;
        if (key === 'documentary_fitments') return documentary.length > 0;
        if (key === 'supersessions') return supersessions.length > 0;
        return registryOffers.length > 0;
      });

    return {
      priority: row.priority,
      priority_class: (row.current_production?.production_markets_current_2026_12_24 || []).length === 0
        ? 'WITHOUT_ANY_BUY_OPTION'
        : 'WITHOUT_AMAZON_COVERAGE',
      part_number: pn,
      asin,
      marketplace: row.marketplace,
      handoff_status: row.handoff_status,
      evidence_class: row.evidence?.class || null,
      evidence_route: row.evidence_route || null,
      reasons: row.reasons || [],
      product_title: row.product_title || null,
      product_title_enriched: enriched.product_title || row.product_title || null,
      alternative_asins_before: Array.isArray(row.alternative_asins) ? row.alternative_asins : [],
      alternative_asins: alternativeAsins,
      alternative_asins_added: alternativesAdded,
      brand_evidence: brandEvidence,
      part_identity_evidence: identityEvidence,
      delivery_evidence: deliveryEvidence,
      recovered_fields: recovery?.provenance || [],
      evidence_filled_before: row.evidence_filled || [],
      evidence_missing_before: missingBefore,
      evidence_missing_after: missingAfter,
      fields_enriched: enrichedFields,
      evidence_enriched: enrichedFields.length > 0 || identityFields.length > 0 || alternativesAdded.length > 0 || (recovery?.provenance || []).length > 0,
      identity_evidence_added: identityFields,
      listing_mpn_observed: mpn,
      gtin_observed: gtin,
      gtin_source: clean(row.ean_gtin) ? 'WAVE10I_HANDOFF' : (clean(enriched.ean_gtin) ? (enriched.gtin_source || 'ARCHIVE_SAME_ASIN_OBSERVATION') : (clean(registryGtin) ? 'VERIFIED_AMAZON_REGISTRY' : (gtinCandidates.length ? 'PART_FITMENT_EVIDENCE' : null))),
      independent_evidence_url: independentUrl,
      amazon_creators_api_used: false,
      activation_performed: false,
      matching_policy_changed: false,
      agent1_review_required: true,
      agent1_next_step: row.agent1_next_step || null
    };
  });

  const summarize = rows => {
    const parts = new Set(rows.map(r => r.part_number));
    const count = fn => rows.filter(fn).length;
    return {
      rows: rows.length,
      unique_parts: parts.size,
      rows_with_any_enrichment: count(r => r.evidence_enriched),
      rows_with_identity_evidence: count(r => r.part_identity_evidence.part_identity_present),
      rows_with_alternative_asins: count(r => r.alternative_asins.length > 0),
      alternative_asins_total: rows.reduce((sum, r) => sum + r.alternative_asins.length, 0),
      alternative_asins_added: rows.reduce((sum, r) => sum + r.alternative_asins_added.length, 0),
      rows_with_delivery_nl: count(r => r.delivery_evidence.ships_to_nl === true),
      rows_with_delivery_de: count(r => r.delivery_evidence.ships_to_de === true),
      rows_with_brand_evidence: count(r => r.brand_evidence.status !== 'MISSING'),
      rows_with_verified_brand: count(r => Boolean(r.brand_evidence.value) && r.brand_evidence.status !== 'TITLE_MENTION_ONLY_UNVERIFIED'),
      rows_with_official_documentation: count(r => Boolean(r.part_identity_evidence.official_parts_documentation)),
      rows_with_fitment_models: count(r => r.part_identity_evidence.fitment_models_count > 0),
      rows_with_fitment_evidence: count(r => r.part_identity_evidence.fitment_evidence_observations > 0),
      rows_with_documentary_fitments: count(r => r.part_identity_evidence.documentary_fitments_count > 0),
      rows_with_supersessions: count(r => r.part_identity_evidence.supersessions_count > 0),
      rows_with_registry_observations: count(r => r.part_identity_evidence.registry_observations.length > 0),
      rows_with_archive_recovery: count(r => r.recovered_fields.length > 0),
      evidence_missing_before: rows.reduce((acc, r) => { for (const f of r.evidence_missing_before) acc[f] = (acc[f] || 0) + 1; return acc; }, {}),
      evidence_missing_after: rows.reduce((acc, r) => { for (const f of r.evidence_missing_after) acc[f] = (acc[f] || 0) + 1; return acc; }, {})
    };
  };

  const summary = summarize(enrichedRows);
  const noBuySummary = summarize(enrichedRows.filter(r => r.priority_class === 'WITHOUT_ANY_BUY_OPTION'));
  const partsSummary = [];
  for (const pn of [...new Set(enrichedRows.map(r => r.part_number))].sort()) {
    const rows = enrichedRows.filter(r => r.part_number === pn);
    const first = rows[0];
    partsSummary.push({
      part_number: pn,
      priority_class: rows.some(r => r.priority_class === 'WITHOUT_ANY_BUY_OPTION') ? 'WITHOUT_ANY_BUY_OPTION' : 'WITHOUT_AMAZON_COVERAGE',
      rows: rows.length,
      markets: [...new Set(rows.map(r => r.marketplace))].sort(),
      catalog_part_name: first.part_identity_evidence.catalog_part_name,
      fitment_models_count: first.part_identity_evidence.fitment_models_count,
      fitment_evidence_observations: first.part_identity_evidence.fitment_evidence_observations,
      official_documentation: Boolean(first.part_identity_evidence.official_parts_documentation),
      documentary_fitments_count: first.part_identity_evidence.documentary_fitments_count,
      supersessions_count: first.part_identity_evidence.supersessions_count,
      alternative_asins_total: [...new Set(rows.flatMap(r => r.alternative_asins))].length,
      delivery_nl_rows: rows.filter(r => r.delivery_evidence.ships_to_nl === true).length,
      delivery_de_rows: rows.filter(r => r.delivery_evidence.ships_to_de === true).length,
      evidence_missing_after: [...new Set(rows.flatMap(r => r.evidence_missing_after))].sort()
    });
  }

  const output = {
    schema_version: 'wave10j-amazon-evidence-enrichment-v1',
    phase: 'WAVE10J',
    generated_at: nowIso,
    source_handoff: 'output/wave10i/wave10i_amazon_handoff_500.json',
    source_delivery: handoff.source_delivery || null,
    owner: 'Agent 1 blijft eigenaar van Amazon-matching, Two-Gate en activatie. Wave 10J levert alleen verrijkt bewijs en prioriteit.',
    agent1_owner: true,
    measured_not_activated: true,
    activation_performed: false,
    amazon_creators_api_used: false,
    matching_policy_changed: false,
    missing_independent_asin_is_not_rejection: true,
    compatibility_first_preserved: true,
    activation_first_preserved: true,
    route_a_b_c_unchanged: true,
    two_gate_unchanged: true,
    evidence_reuse_policy: 'Alleen bestaande, gedateerde bronnen hergebruikt: same-ASIN archiefwaarnemingen, catalogus, officiële onderdelen-documentatie, fitments, fitment-waarnemingen, supersessies, knowledge-bank supplemental en het geverifieerde Amazon-register. Geen Amazon API, geen Creators API.',
    summary,
    without_any_buy_option_summary: noBuySummary,
    priority_order: {
      primary: 'WITHOUT_ANY_BUY_OPTION (28 rijen / 14 onderdelen) eerst',
      secondary: 'WITHOUT_AMAZON_COVERAGE (147 rijen / 56 onderdelen totaal)',
      note: 'Prioriteit is een sorteervolgorde voor Agent 1; het verandert geen matching- of activatieregel.'
    },
    source_statistics: {
      ...sources.counts,
      archive_index: {
        observations_indexed: [...observationIndex.byAsin.values()].reduce((sum, list) => sum + list.length, 0),
        unique_asins: observationIndex.byAsin.size,
        phases: observationIndex.phases?.length ?? null
      }
    },
    parts_summary: partsSummary,
    rows: enrichedRows
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2) + '\n');
  console.log(JSON.stringify({ output: path.relative(ROOT, OUT_PATH), summary, without_any_buy_option_summary: noBuySummary }, null, 1));
}

main();
