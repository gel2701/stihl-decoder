import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as searchQueues from '../src/affiliate/CommercialSearchQueues.js';
import {
  DEFAULT_SAFETY_QUOTA_RESERVE,
  allocateDailyWorkflowBudget
} from '../src/affiliate/WorkflowCoordinator.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const SCRIPT_PATH = path.join(ROOT, 'scripts', 'dual_market_affiliate_expansion.mjs');
const SCRIPT_SOURCE = fs.readFileSync(SCRIPT_PATH, 'utf8');
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));

test('Wave 10I dagrun-script importeert elke gebruikte CommercialSearchQueues-export (isCoverageFresh regressie)', () => {
  const importBlocks = [...SCRIPT_SOURCE.matchAll(/import\s*\{([^}]*)\}\s*from\s*'([^']+)';/g)];
  const importMatch = importBlocks.find(block => block[2] === '../src/affiliate/CommercialSearchQueues.js');
  assert.ok(importMatch, 'importblok uit CommercialSearchQueues.js moet bestaan');
  const imported = new Set(importMatch[1].split(',').map(name => name.trim()).filter(Boolean));
  assert.ok(imported.has('isCoverageFresh'), 'isCoverageFresh moet geïmporteerd zijn');

  // Every exported identifier that is referenced in the script must be imported.
  // This catches the Wave 10H/10I ReferenceError class of defect for all exports.
  for (const exportName of Object.keys(searchQueues)) {
    const references = SCRIPT_SOURCE.match(new RegExp(`\\b${exportName}\\b`, 'g')) || [];
    const outsideImport = references.length - (imported.has(exportName) ? 1 : 0);
    if (outsideImport > 0) {
      assert.ok(imported.has(exportName), `${exportName} wordt gebruikt in het dagrun-script maar niet geïmporteerd`);
    }
  }
  const callSites = SCRIPT_SOURCE.split('\n')
    .map((line, idx) => ({ line: line.trim(), number: idx + 1 }))
    .filter(entry => /\bisCoverageFresh\s*\(/.test(entry.line));
  assert.ok(callSites.length >= 4, `minstens 4 isCoverageFresh-aanroepen verwacht, gevonden ${callSites.length}`);
  assert.ok(!/function\s+isCoverageFresh\b/.test(SCRIPT_SOURCE), 'isCoverageFresh hoort uit CommercialSearchQueues.js te komen');
});

test('Wave 10I isCoverageFresh respecteert vers, verlopen, ongeldig en cooldown', () => {
  const now = Date.parse('2026-12-17T09:00:00.000Z');
  assert.equal(searchQueues.DEFAULT_COVERAGE_COOLDOWN_DAYS, 3);
  assert.equal(searchQueues.isCoverageFresh(new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(), { now }), true);
  assert.equal(searchQueues.isCoverageFresh(new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString(), { now }), true);
  assert.equal(searchQueues.isCoverageFresh(new Date(now - 4 * 24 * 60 * 60 * 1000).toISOString(), { now }), false);
  assert.equal(searchQueues.isCoverageFresh(null, { now }), false);
  assert.equal(searchQueues.isCoverageFresh('geen-datum', { now }), false);
  assert.equal(searchQueues.isCoverageFresh(new Date(now - 90 * 60 * 1000).toISOString(), { now, cooldownDays: 0.1 }), true);
  assert.equal(searchQueues.isCoverageFresh(new Date(now - 120 * 60 * 1000).toISOString(), { now, cooldownDays: 0.05 }), false);
});

test('Wave 10I behoudt limiet 5.000, reserve 400 en batchmaximum 1.400', () => {
  assert.equal(DEFAULT_SAFETY_QUOTA_RESERVE, 400);
  assert.match(SCRIPT_SOURCE, /const MAX_BATCH_BUDGET_CALLS\s*=\s*1400;/);
  const budget = allocateDailyWorkflowBudget({ remainingQuota: 5000, limit: 5000, requestedCap: 1400 });
  assert.equal(budget.limit, 5000);
  assert.equal(budget.safety_reserve, 400);
  assert.equal(budget.usable_after_reserve, 4600);
  assert.equal(budget.total_budget, 1400);
  const unknown = allocateDailyWorkflowBudget({ remainingQuota: null, limit: 5000 });
  assert.equal(unknown.status, 'QUOTA_UNKNOWN');
  assert.equal(unknown.total_budget, 0);
  const reserve = allocateDailyWorkflowBudget({ remainingQuota: 400, limit: 5000 });
  assert.equal(reserve.total_budget, 0);
  assert.equal(reserve.status, 'RESERVE_PROTECTED');
});

test('Wave 10I dagrunmeting legt trigger, faaloorzaak, fix en niet-gepubliceerde offers vast', () => {
  const doc = readJson('output/wave10i/wave10i_dayrun_measurement.json');
  assert.equal(doc.window_start_utc, '2026-12-17T08:00:00.000Z');
  assert.equal(doc.trigger.watchdog_run_id, 50082497937);
  assert.equal(doc.trigger.watchdog_should_dispatch, true);
  assert.equal(doc.trigger.dispatch_reason, 'NO_RUN_IN_WINDOW');
  assert.equal(doc.trigger.run_id, 50082599021);
  assert.equal(doc.trigger.event, 'workflow_dispatch');
  assert.equal(doc.execution.successful, false);
  assert.equal(doc.execution.failed_step, 10);
  assert.equal(doc.execution.error_type, 'ReferenceError');
  assert.equal(doc.execution.error_message, 'isCoverageFresh is not defined');
  assert.ok(doc.execution.stack.some(line => line.includes('dual_market_affiliate_expansion.mjs')));
  assert.equal(doc.execution.ledger_artifact.outcome, 'FAILED');
  assert.equal(doc.execution.ledger_artifact.reason, 'FAILED_BEFORE_PUBLICATION');
  assert.equal(doc.execution.ledger_artifact.live_api_calls, null);
  assert.equal(doc.execution.automatic_pr_ci_merge_deploy.pr, false);
  assert.equal(doc.execution.automatic_pr_ci_merge_deploy.deploy, false);
  assert.equal(doc.fix.file, 'scripts/dual_market_affiliate_expansion.mjs');
  assert.equal(doc.fix.symbol, 'isCoverageFresh');
  assert.equal(doc.fix.imported_from, '../src/affiliate/CommercialSearchQueues.js');
  assert.ok(doc.fix.call_sites.length >= 4);
  assert.equal(doc.follow_up_runs.no_double_or_forced_batch, true);
  assert.ok(doc.follow_up_runs.skipped_runs.includes(50086465192));
  assert.ok(doc.follow_up_runs.later_same_failure_runs.includes(51547521458));
  assert.equal(doc.metrics.published_new_active_offers, 0);
  assert.equal(doc.metrics.published_new_unique_buyable_parts, 0);
  assert.equal(doc.artifact_analysis.added, 24);
  assert.equal(doc.artifact_analysis.changed, 636);
  assert.equal(doc.artifact_analysis.added_by_marketplace.EBAY_DE, 24);
});

test('Wave 10I bewaart de 24 verloren EBAY_DE-aanbiedingen zonder ze te importeren', () => {
  const doc = readJson('output/wave10i/wave10i_lost_offers_preserved.json');
  assert.equal(doc.source_run_id, 50082599021);
  assert.equal(doc.not_imported_to_production, true);
  assert.equal(doc.publication_attempted_by_wave10i, false);
  assert.equal(doc.before_count, 11285);
  assert.equal(doc.after_count, 11309);
  assert.equal(doc.added_offers.length, 24);
  assert.ok(doc.added_offers.every(offer => offer.marketplace === 'EBAY_DE' && offer.status === 'ACTIVE'));
  assert.equal(new Set(doc.added_offers.map(offer => offer.part_number)).size, 23);
  assert.equal(doc.changes_summary.changed, 636);
  assert.equal(doc.changes_summary.changed_top_fields.shipping_evidence_de, 615);
  assert.equal(doc.current_production_overlap.parts_with_any_de_coverage_current, 15);
  assert.equal(doc.current_production_overlap.parts_missing_any_de_coverage.length, 8);
  assert.ok(doc.current_production_overlap.parts_missing_any_de_coverage.includes('00008933706'));
  assert.equal(doc.current_production_overlap.parts_with_ebay_de_provider_current, 13);
  assert.equal(doc.current_production_overlap.parts_missing_ebay_de_provider.length, 10);
});

test('Wave 10I Amazon-overdracht 500: 199 READY eerst, 301 NEEDS met bewijsstap, alternatieven en overlap', () => {
  const doc = readJson('output/wave10i/wave10i_amazon_handoff_500.json');
  assert.equal(doc.agent1_owner, true);
  assert.equal(doc.matching_policy_changed, false);
  assert.equal(doc.activation_performed, false);
  assert.equal(doc.amazon_creators_api_used, false);
  assert.equal(doc.alternative_asins_preserved, true);
  assert.equal(doc.missing_independent_asin_is_not_rejection, true);
  assert.equal(doc.rows.length, 500);
  assert.equal(doc.summary.rows_total, 500);
  assert.equal(doc.summary.ready_for_activation, 199);
  assert.equal(doc.summary.needs_evidence, 301);
  assert.equal(doc.summary.unique_parts, 294);
  assert.equal(doc.summary.unique_asins, 466);
  assert.deepEqual(doc.summary.marketplaces, { 'amazon.nl': 98, 'amazon.de': 402 });
  assert.equal(doc.summary.rows_with_alternative_asins, 325);

  const first199 = doc.rows.slice(0, 199);
  const last301 = doc.rows.slice(199);
  assert.ok(first199.every(row => row.priority === 1 && row.handoff_status === 'READY_FOR_ACTIVATION'));
  assert.ok(last301.every(row => row.priority === 2 && row.handoff_status === 'NEEDS_EVIDENCE'));
  assert.ok(last301.every(row => typeof row.agent1_next_step === 'string' && row.agent1_next_step.length > 20));

  assert.equal(doc.summary.overlap_previous_deliveries.wave10d.exact_rows, 31);
  assert.equal(doc.summary.overlap_previous_deliveries.wave10d.exact_ready, 29);
  assert.equal(doc.summary.overlap_previous_deliveries.wave10d.exact_needs, 2);
  assert.equal(doc.summary.overlap_previous_deliveries.wave10d.shared_parts, 43);
  for (const wave of ['wave10e', 'wave10f', 'wave10g']) {
    assert.equal(doc.summary.overlap_previous_deliveries[wave].exact_rows, 0);
    assert.equal(doc.summary.overlap_previous_deliveries[wave].shared_parts, 43);
  }
  assert.equal(doc.rows.filter(row => row.overlap.earlier_exact_deliveries.includes('wave10d')).length, 31);

  const overlap = doc.summary.existing_active_offers;
  assert.equal(overlap.exact_asin_marketplace_in_registry_active, 157);
  assert.equal(overlap.ready_exact_active, 138);
  assert.equal(overlap.ready_exact_not_active_needs_overlay_check, 61);
  assert.equal(overlap.ready_production_row_market_covered, 199);
  assert.equal(overlap.ready_production_uncovered, 0);
  assert.equal(overlap.needs_production_uncovered_rows, 147);
  assert.equal(overlap.needs_production_uncovered_parts, 56);
  assert.equal(overlap.production_row_market_covered, 257);
  assert.equal(overlap.production_any_amazon_covered, 353);

  const quality = doc.summary.evidence_quality;
  assert.equal(quality.verified_document_rows, 7);
  assert.equal(quality.verified_document_ready, 6);
  assert.equal(quality.verified_document_needs, 1);
  assert.equal(quality.official_parts_documentation_unverified_curated_rows, 8);
  assert.equal(quality.unverified_curated_rows, 465);
  assert.equal(quality.structural_or_archive_only_rows, 27);
  assert.equal(quality.no_enrichment_rows, 1);
  assert.equal(
    quality.verified_document_rows + quality.unverified_curated_rows + quality.structural_or_archive_only_rows + quality.no_enrichment_rows,
    500
  );

  const allRowsHaveAlternativesArray = doc.rows.every(row => Array.isArray(row.alternative_asins));
  assert.equal(allRowsHaveAlternativesArray, true);
  assert.equal(doc.rows.reduce((total, row) => total + row.alternative_asins.length, 0), doc.summary.alternative_asins_total);
  assert.ok(doc.rows.every(row => row.evidence && ['VERIFIED_DOCUMENT', 'UNVERIFIED_CURATED', 'STRUCTURAL_OR_ARCHIVE_ONLY', 'NO_ENRICHMENT'].includes(row.evidence.class)));
  assert.ok(doc.rows.every(row => row.evidence_reuse && row.evidence_reuse.reuse_existing_evidence === true));
  assert.ok(doc.next_evidence_steps.some(step => step.reason === 'BRAND_NOT_VERIFIABLE' && step.rows === 204));
});

test('Wave 10I productiesnapshot scheidt groei van Agent 1 en Agent 2', () => {
  const doc = readJson('output/wave10i/wave10i_production_snapshot.json');
  assert.equal(doc.production.commit, '4aa2cdd246274d3c7dc75b15159a6e8072b82453');
  assert.equal(doc.production.environment, 'production');
  assert.equal(doc.active_offers.total, 18877);
  assert.equal(doc.active_offers.amazon, 3600);
  assert.equal(doc.active_offers.ebay, 15277);
  assert.equal(doc.unique_buyable_parts.total, 8426);
  assert.equal(doc.unique_buyable_parts.nl, 7731);
  assert.equal(doc.unique_buyable_parts.de, 4517);
  assert.equal(doc.unique_buyable_parts.both, 3822);
  assert.equal(doc.unique_buyable_parts.nl_only, 3909);
  assert.equal(doc.unique_buyable_parts.de_only, 695);
  assert.equal(doc.baseline_2026_12_16.active_offers.total, 17250);
  assert.equal(doc.baseline_2026_12_16.unique_buyable_parts.total, 7546);
  assert.equal(doc.growth_since_baseline.total_active, 1627);
  assert.equal(doc.growth_since_baseline.ebay_active, 1623);
  assert.equal(doc.growth_since_baseline.amazon_active, 4);
  assert.equal(doc.growth_since_baseline.unique_buyable_parts, 880);
  assert.equal(doc.growth_since_baseline.nl, 185);
  assert.equal(doc.growth_since_baseline.de, 762);
  assert.equal(doc.attribution.agent2_autonomous_dayruns.published_new_active_offers, 0);
  assert.equal(doc.attribution.agent2_autonomous_dayruns.published_new_unique_buyable_parts, 0);
  assert.equal(doc.attribution.agent1.new_active_offers, 1627);
  assert.equal(doc.attribution.agent1.new_unique_buyable_parts, 880);
  assert.equal(doc.commercial_engines.dispatcher.enabled, false);
  assert.equal(doc.commercial_engines.dispatcher.disabled_reason, 'DISPATCHER_DISABLED');
});
