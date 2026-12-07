/**
 * scripts/phase105_activation_priority.mjs
 *
 * Berekent de activation-first werkvoorraad: welke modellen en onderdelen zonder
 * eerste koopmogelijkheid het eerst aandacht verdienen, op basis van gemeten
 * dekking (Phase 104C) en gemeten GSC-zoekvraag (Phase 104B/C).
 *
 * Activeert niets. Zonder marketplace-toegang blijft de status `NOT_EXECUTED`.
 *
 * Gebruik: node scripts/phase105_activation_priority.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { rankActivationPriorities } from '../src/analytics/ActivationPriority.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const reportPath = path.join(rootDir, 'reports', 'phase105_activation_priority.json');

function readJson(relativePath) {
  const absolute = path.join(rootDir, relativePath);
  if (!fs.existsSync(absolute)) return null;
  return JSON.parse(fs.readFileSync(absolute, 'utf8'));
}

function main() {
  const coveragePath = ['reports/phase105_affiliate_coverage.json', 'reports/phase104c_affiliate_coverage.json']
    .find((relative) => fs.existsSync(path.join(rootDir, relative)));
  const coverage = coveragePath ? readJson(coveragePath) : null;
  if (!coverage || !Array.isArray(coverage.priority_models)) {
    console.error('Geen dekkingsrapport (reports/phase105_affiliate_coverage.json of phase104c) beschikbaar; niets berekend.');
    process.exitCode = 1;
    return;
  }
  const baseline = readJson('reports/phase104c_production_baseline.json');
  const demand = baseline?.search_demand || null;

  const report = {
    ...rankActivationPriorities({ models: coverage.priority_models, demand }),
    source: {
      coverage: coveragePath,
      demand: baseline ? 'reports/phase104c_production_baseline.json#search_demand' : null
    }
  };

  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log('▶ Phase 105 — activation-first werkvoorraad');
  for (const entry of report.measured_ranking.slice(0, 10)) {
    console.log(`  #${entry.rank} ${entry.model}: ${entry.parts_without_buy_option} zonder koopoptie, dekking ${entry.coverage_percent}%, GSC-vertoningen ${entry.demand_impressions ?? 'null'}, score ${entry.opportunity_score ?? 'null'}`);
  }
  console.log(`  onderdelen in werkvoorraad: ${report.part_work_queue.length}`);
  console.log(`  activatie: ${report.activation.status} (${report.activation.reason})`);
  console.log('  rapport: reports/phase105_activation_priority.json');
}

main();
