/**
 * scripts/phase104_keyword_digest.mjs
 *
 * Wekelijks keywordoverzicht voor Phase 104. Leest de bevestigde GSC-baseline,
 * classificeert elke zoekvraag, mapt die op de bestaande canonieke pagina en
 * schrijft `reports/phase104_keyword_digest.json`.
 *
 * Er worden geen GSC-cijfers verzonnen: per zoekwoord blijven vertoningen,
 * klikken, CTR en positie NOT_MEASURED (null) zolang de export die niet levert.
 *
 * Gebruik: node scripts/phase104_keyword_digest.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildKeywordMapping,
  buildWeeklyDigest,
  describeBaselineMeasurement,
  loadKeywordBaseline
} from '../src/seo/KeywordIntelligence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outputDir = path.join(rootDir, 'reports');
const outputPath = path.join(outputDir, 'phase104_keyword_digest.json');

const baseline = loadKeywordBaseline();
const measurement = describeBaselineMeasurement();
const mapping = buildKeywordMapping(baseline);
const digest = buildWeeklyDigest(mapping);

const payload = {
  schema_version: '1.0.0',
  phase: '104',
  generated_at: digest.generated_at,
  property: digest.property,
  baseline_status: measurement.status,
  baseline_measurement: measurement,
  totals: digest.totals,
  per_query_metrics_available: digest.per_query_metrics_available,
  not_measured: digest.not_measured,
  intent_breakdown: digest.intent_breakdown,
  priority_model_coverage: digest.priority_model_coverage,
  parts_catalog_queries: digest.parts_catalog_queries,
  commercial_queries: digest.commercial_queries,
  missing_buy_options: digest.missing_buy_options,
  cannibalization: digest.cannibalization,
  recommendations: digest.recommendations,
  mapping_rows: mapping.rows
};

fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

console.log('Phase 104 — GSC keyword digest');
console.log('=======================================');
console.log(`Property               : ${payload.property}`);
console.log(`Baseline               : ${payload.baseline_status}`);
if (payload.baseline_measurement.status === 'MEASURED_GSC') {
  const m = payload.baseline_measurement;
  console.log(`Periode                : ${m.start} t/m ${m.end}`);
  console.log(`Vertoningen            : ${m.impressions}`);
  console.log(`Klikken                : ${m.clicks}`);
  console.log(`CTR                    : ${(m.ctr * 100).toFixed(2)}%`);
  console.log(`Gemiddelde positie     : ${m.average_position}`);
  console.log(`Zichtbare zoekvragen   : ${m.unique_queries_visible}`);
}
console.log(`Gemapte zoekvragen     : ${payload.totals.mapped_queries}`);
console.log(`Gemapte modellen       : ${payload.totals.mapped_models}`);
console.log(`Per-zoekwoord metrieken: ${payload.per_query_metrics_available ? 'MEASURED' : 'NOT_MEASURED'}`);
console.log(`Cannibalization        : ${payload.cannibalization.cannibalization_detected ? 'gevonden' : 'niet gevonden'}`);
console.log('');
console.log('Intentieverdeling:');
for (const entry of payload.intent_breakdown) {
  console.log(`  ${entry.label.padEnd(26)} ${entry.count}`);
}
console.log('');
console.log('Prioriteitsmodellen zonder gemeten zoekvraag:');
const missing = payload.priority_model_coverage.filter((row) => row.status === 'NO_MEASURED_QUERY');
if (missing.length === 0) {
  console.log('  (geen)');
} else {
  for (const row of missing) {
    console.log(`  [${row.tier}] ${row.model}`);
  }
}
console.log('');
console.log(`Geschreven: ${path.relative(rootDir, outputPath)}`);
