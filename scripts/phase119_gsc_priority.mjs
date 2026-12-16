#!/usr/bin/env node
/**
 * scripts/phase119_gsc_priority.mjs
 *
 * Phase 119 — build the deterministic top-500 commercial priority list from
 * measured GSC demand, canonical catalog parts and canonical fitments, limited
 * to parts that currently have no direct Amazon/eBay buy link.
 *
 * Inputs are read-only and local (no network):
 *   - data/gsc/phase104_keyword_baseline.json (GSC_EXPORT)
 *   - data/parts_catalog.json
 *   - data/stihl_database.json
 *   - data/parts/fitments/model_part_fitments_shard_*.jsonl.gz
 *   - output/phase119/buyable_before.json (production snapshot)
 *
 * Output: output/phase119/gsc_priority.json
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { loadKeywordBaseline, buildKeywordMapping, resetKeywordBaselineCache } from '../src/seo/KeywordIntelligence.js';
import { prioritizeGscParts } from '../src/seo/GscPriority.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));

resetKeywordBaselineCache();
const baseline = loadKeywordBaseline({ force: true });
const mapping = buildKeywordMapping(baseline);

const catalogDoc = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'));
const catalogParts = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
const databaseModels = readJson(path.join(projectRoot, 'data', 'stihl_database.json')).models || [];

const buyableDoc = readJson(path.join(projectRoot, 'output', 'phase119', 'buyable_before.json'));
const buyablePartNumbers = buyableDoc.buyable_part_numbers || [];

const fitmentsMeta = readJson(path.join(projectRoot, 'data', 'model_part_fitments.json'));
const fitments = [];
for (const shardFile of fitmentsMeta.shard_files || []) {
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

const output = prioritizeGscParts({
  baseline,
  mappingRows: mapping.rows || [],
  databaseModels,
  catalogParts,
  fitments,
  buyablePartNumbers,
  limit: 500,
  generatedAt: new Date().toISOString(),
  snapshotMeta: {
    generated_at: buyableDoc.generatedAt || null,
    source: 'output/phase119/buyable_before.json (productie /api/database-monitor/buyable-parts.json)'
  }
});

const outPath = path.join(projectRoot, 'output', 'phase119', 'gsc_priority.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(output, null, 2), 'utf8');

console.log(JSON.stringify({
  output: 'output/phase119/gsc_priority.json',
  data_available: output.gsc.data_available,
  period: [output.gsc.measurement_start, output.gsc.measurement_end],
  measured_rows_used: output.gsc.measured_rows_used,
  families_measured: output.summary.gsc_families_measured,
  families_with_fitments: output.summary.gsc_families_with_fitments,
  exact_part_queries: output.summary.exact_part_queries_measured,
  parts_with_demand_and_no_buy_link: output.summary.parts_with_measured_demand_and_no_buy_link,
  prioritized_count: output.summary.prioritized_count,
  top10: output.candidates.slice(0, 10).map(c => ({
    rank: c.rank,
    part_number: c.part_number,
    name: c.part_name_normalized || c.part_name,
    families: c.model_families,
    impressions: c.impressions,
    clicks: c.clicks,
    position: c.average_position,
    score: c.score
  }))
}, null, 2));
