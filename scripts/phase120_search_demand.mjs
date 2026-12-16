#!/usr/bin/env node
/**
 * scripts/phase120_search_demand.mjs
 *
 * Phase 120 — reproducible Search Demand to Direct Buy workstock.
 * Reads the unchanged GSC baseline, catalog, database models, fitments, the
 * current buyable snapshot and (when available) the live Phase 120 affiliate
 * overview with first-party click/search signals.
 *
 * Outputs:
 *   output/phase120/gsc_demand_categories.json
 *   output/phase120/commercial_workstock.json
 *   output/phase120/phase120_workstock_candidates.json
 *   output/phase120/phase120_results.json
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { loadKeywordBaseline, buildKeywordMapping, resetKeywordBaselineCache } from '../src/seo/KeywordIntelligence.js';
import { buildSearchDemandAnalysis } from '../src/seo/GscDemandCategories.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const readJson = filePath => (fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : null);
const clean = value => (typeof value === 'string' ? value.trim() : '');
const outputDir = path.join(projectRoot, 'output', 'phase120');
fs.mkdirSync(outputDir, { recursive: true });

resetKeywordBaselineCache();
const baseline = loadKeywordBaseline({ force: true });
const mapping = buildKeywordMapping(baseline);

const catalogDoc = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'));
const catalogParts = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const databaseModels = readJson(path.join(projectRoot, 'data', 'stihl_database.json'))?.models || [];

const buyableDoc = readJson(path.join(outputDir, 'buyable_before.json'))
  || readJson(path.join(projectRoot, 'output', 'phase119', 'buyable_before.json'));
const buyablePartNumbers = buyableDoc?.buyable_part_numbers || [];

const fitmentsMeta = readJson(path.join(projectRoot, 'data', 'model_part_fitments.json'));
const fitments = [];
for (const shardFile of fitmentsMeta?.shard_files || []) {
  const fullPath = path.join(projectRoot, 'data', shardFile);
  const text = zlib.gunzipSync(fs.readFileSync(fullPath)).toString('utf8');
  for (const line of text.split('\n')) {
    if (!line) continue;
    const row = JSON.parse(line);
    fitments.push({
      part_number: row.part_number,
      canonical_model_id: row.canonical_model_id,
      section_key: row.section_key,
      section_name: row.section_name,
      diagram_position: row.diagram_position,
      source_id: row.source_id
    });
  }
}

const phase117 = readJson(path.join(projectRoot, 'output', 'phase117', 'phase117_candidate_results.json'));
const existingCandidates = (phase117?.candidates || []).map(row => ({
  part_number: row.part_number,
  asin: row.asin || null,
  marketplace: row.marketplace || null,
  status: row.evidence_status || row.status || null,
  reasons: Array.isArray(row.reasons) ? row.reasons : [],
  observation_date: row.observation_date || null,
  source: 'PHASE117_EVIDENCE_ARCHIVE'
}));

const de11 = readJson(path.join(projectRoot, 'data', 'affiliate', 'de11_alternative_asins.json'));
const de11Candidates = [];
for (const result of de11?.results || []) {
  for (const candidate of result.candidates || []) {
    de11Candidates.push({
      part_number: result.part_number,
      asin: candidate.asin || null,
      marketplace: 'amazon.de',
      status: candidate.deliverable ? 'RECORDED_DELIVERABLE_CANDIDATE' : 'RECORDED_NOT_DELIVERABLE',
      reasons: candidate.deliverable ? [] : ['NOT_DELIVERABLE_DE'],
      observation_date: result.checked_at || null,
      source: 'DE11_ALTERNATIVE_ASINS'
    });
  }
}

const ebayDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'));
const ebayMap = new Map();
for (const offer of ebayDoc?.offers || []) {
  if (String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
  const part = clean(offer.part_number).replace(/[^0-9]/g, '');
  if (part.length !== 11) continue;
  if (!ebayMap.has(part)) {
    ebayMap.set(part, { part_number: part, offers_count: 0, marketplaces: new Set(), brands: new Set(), mpns: new Set(), gtins: new Set() });
  }
  const entry = ebayMap.get(part);
  entry.offers_count += 1;
  if (offer.marketplace) entry.marketplaces.add(String(offer.marketplace).toUpperCase());
  if (offer.brand) entry.brands.add(String(offer.brand).toUpperCase());
  if (offer.mpn) entry.mpns.add(String(offer.mpn));
  if (offer.gtin) entry.gtins.add(String(offer.gtin));
}
const ebayReferences = [...ebayMap.values()].map(entry => ({
  part_number: entry.part_number,
  offers_count: entry.offers_count,
  marketplaces: [...entry.marketplaces].sort(),
  brands: [...entry.brands].sort().slice(0, 5),
  mpns: [...entry.mpns].sort().slice(0, 5),
  gtins: [...entry.gtins].sort().slice(0, 5)
}));

const overview = readJson(path.join(outputDir, 'affiliate_overview.json'));
const firstPartyPartSignals = Array.isArray(overview?.part_signals) ? overview.part_signals : [];
const destinationSearchTerms = Array.isArray(overview?.destination_analysis?.top_search_destination_terms)
  ? overview.destination_analysis.top_search_destination_terms
  : [];
const onSiteSearchIntents = Array.isArray(overview?.on_site_search?.top_normalized_intents)
  ? overview.on_site_search.top_normalized_intents
  : [];

const generatedAt = new Date().toISOString();
const analysis = buildSearchDemandAnalysis({
  baseline,
  mappingRows: mapping.rows || [],
  databaseModels,
  catalogParts,
  fitments,
  buyablePartNumbers,
  firstPartyPartSignals,
  destinationSearchTerms,
  onSiteSearchIntents,
  existingCandidates: existingCandidates.concat(de11Candidates),
  ebayReferences,
  limit: 250,
  workstockLimit: 250,
  generatedAt,
  snapshotMeta: {
    generated_at: buyableDoc?.generatedAt || null,
    source: 'output/phase120/buyable_before.json (productie /api/database-monitor/buyable-parts.json)'
  }
});

const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
writeJson(path.join(outputDir, 'gsc_demand_categories.json'), analysis.gscDocument);
writeJson(path.join(outputDir, 'commercial_workstock.json'), analysis.workstockDocument);
writeJson(path.join(outputDir, 'phase120_workstock_candidates.json'), {
  schema_version: 'phase120-workstock-candidates-v1',
  phase: '120',
  generated_at: generatedAt,
  note: 'Per prioriteitsonderdeel de gemeten categorie, familiecontext, first-party signalen en kandidaatbeschikbaarheid. Geen synthetische vraag.',
  candidates: analysis.workstockCandidates
});

const coverageBefore = readJson(path.join(outputDir, 'coverage_before.json'));
const continuousBefore = readJson(path.join(outputDir, 'continuous_before.json'));
const summary = {
  schema_version: 'phase120-results-v1',
  phase: '120',
  generated_at: generatedAt,
  overview_loaded: Boolean(overview),
  overview_generated_at: overview?.generated_at || null,
  gsc: analysis.gscDocument.gsc,
  category_summary: {
    A: analysis.gscDocument.category_summary.A,
    B: analysis.gscDocument.category_summary.B,
    C: analysis.gscDocument.category_summary.C,
    A_EXACT_NOT_IN_CATALOG: analysis.gscDocument.category_summary.A_EXACT_NOT_IN_CATALOG,
    UNLINKED: analysis.gscDocument.category_summary.UNLINKED
  },
  workstock_summary: analysis.workstockDocument.summary,
  affiliate_click_analysis: overview?.destination_analysis
    ? {
        total_real_clicks: overview.destination_analysis.total_real_clicks,
        by_destination: overview.destination_analysis.by_destination,
        by_destination_reliability: overview.destination_analysis.by_destination_reliability,
        summary: overview.destination_analysis.summary,
        missing_data: overview.destination_analysis.missing_data,
        field_availability: overview.destination_analysis.field_availability
      }
    : null,
  on_site_search: overview?.on_site_search || null,
  baseline_production: {
    coverage: coverageBefore ? {
      generated_at: coverageBefore.generated_at,
      catalog_parts: coverageBefore.catalog_parts,
      amazon: coverageBefore.amazon,
      ebay: coverageBefore.ebay,
      combined: coverageBefore.combined
    } : null,
    continuous: continuousBefore ? {
      generated_at: continuousBefore.generated_at,
      queue_total: continuousBefore.queue_total,
      statuses: continuousBefore.statuses,
      paused: continuousBefore.paused,
      killed: continuousBefore.killed,
      active_sources: continuousBefore.active_sources,
      source_errors: continuousBefore.source_errors
    } : null
  },
  source_availability: {
    gsc_live_api: 'NOT_AUTHORIZED_NO_CREDENTIALS',
    gsc_export_used: 'data/gsc/gsc_export_2026-11-02_2026-11-29.json',
    amazon_creators_api: 'NOT_CONFIGURED',
    sitestripe_batch: 'NOT_CONFIGURED',
    supplier_feed: 'NOT_CONFIGURED',
    existing_links: 'NOT_CONFIGURED',
    knowledge_base: 'ACCESS_UNAVAILABLE_WINDOWS_PATH_NOT_MOUNTED',
    ebay_information_source: 'data/affiliate/ebay_offers.json (identity support only; not Amazon ASIN proof)'
  }
};
writeJson(path.join(outputDir, 'phase120_results.json'), summary);

console.log(JSON.stringify({
  outputs: [
    'output/phase120/gsc_demand_categories.json',
    'output/phase120/commercial_workstock.json',
    'output/phase120/phase120_workstock_candidates.json',
    'output/phase120/phase120_results.json'
  ],
  overview_loaded: Boolean(overview),
  gsc_rows: analysis.gscDocument.gsc.measured_rows_used,
  category_summary: summary.category_summary,
  workstock_summary: analysis.workstockDocument.summary
}, null, 2));
