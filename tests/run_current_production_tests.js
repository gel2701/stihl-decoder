/**
 * Canonical Current Production Test Runner for STIHL Decoder
 *
 * Executes all active production contracts, baseline suites, canonical policies,
 * serial recovery validations, and official anchor resolution suites.
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Ensure SQLite database is initialized
const dbPath = path.join(rootDir, 'data', 'stihl_database.db');
if (process.argv.includes('--seed-db') || !fs.existsSync(dbPath)) {
  console.log('📦 Seeding SQLite database from canonical JSON before running tests...');
  spawnSync(process.execPath, ['data/seed.cjs'], { cwd: rootDir, stdio: 'inherit' });
}

export const currentProductionSuites = [
  'tests/official_serial_anchor_and_range_semantics.test.js',
  'tests/serial_decoder_recovery_current.test.js',
  'tests/baseline.test.js',
  'tests/canonical_policy.test.js',
  'tests/phase36_serial_user_value_engine.test.js',
  'tests/render_www_alignment.test.js',
  'tests/production_validation.test.js',
  'tests/decoder.test.js',
  'tests/model_first_passport.test.js',
  'tests/passport_serial_enrichment.test.js',
  'tests/affiliate_foundation.test.js',
  'tests/passport_hardening.test.js',
  'tests/wave7_build_purchase_year_separation.test.js',
  'tests/wave8_service_kit_activation.test.js',
  'tests/wave8_commercial_reconciliation.test.js',
  'tests/evidence_integrity_hardening.test.js',
  'tests/phase49a_user_trust.test.js',
  'tests/phase49a_drive_context.test.js',
  'tests/phase49a_content_quality.test.js',
  'tests/phase49a_part_series_routes.test.js',
  'tests/homepage_browser_module_graph.test.js',
  'tests/sitewide_google_analytics.test.js',
  'tests/clarity_data_export.test.js',
  'tests/critical_api_contracts.test.js',
  'tests/phase49b_guide_content.test.js',
  'tests/phase49b_guide_safety.test.js',
  'tests/phase49b_guide_sources.test.js',
  'tests/phase49b_guide_links.test.js',
  'tests/phase51_official_serial_evidence.test.js',
  'tests/phase51b_official_serial_aliases.test.js',
  'tests/phase52a_parts_harvester.test.js',
  'tests/phase52b_full_parts_catalog.test.js',
  'tests/phase52c_parts_production_integration.test.js',
  'tests/phase53a_serial_evidence_import.test.js',
  'tests/phase53a_reproducibility.test.js',
  'tests/phase54a_parts_amazon_affiliate.test.js',
  'tests/phase54a_h_amazon_link_integrity.test.js',
  'tests/phase54b_homepage_parts_ux.test.js',
  'tests/phase54c_parts_seo.test.js',
  'tests/phase54d_part_indexation_pilot.test.js',
  'tests/phase54e_parts_technical_enrichment.test.js',
  'tests/phase54f_controlled_reharvest.test.js',
  'tests/phase54f_b_staging_adjudication.test.js',
  'tests/phase54f_b_r1_promotion_eligibility.test.js',
  'tests/phase54f_c_evidence_escalation.test.js',
  'tests/phase54f_d_multisection_resolution.test.js',
  'tests/phase54f_e_scope_resolution.test.js',
  'tests/phase54f_f_unmasked_evidence.test.js',
  'tests/phase54f_g_duplicate_conflict_resolution.test.js',
  'tests/phase54f_h_backlog_finalization.test.js',
  'tests/phase55a_manual_serial_import.test.js',
  'tests/phase55b_serial_delta.test.js',
  'tests/phase55c_serial_delta.test.js',
  'tests/phase55d_serial_delta.test.js',
  'tests/phase55e_serial_delta.test.js',
  'tests/phase56a_parts_commercial_growth.test.js',
  'tests/phase56b_amazon_exact_match_pilot.test.js',
  'tests/phase56c_affiliate_production_readiness.test.js',
  'tests/phase56d_parts_discovery_seo_wave2.test.js',
  'tests/phase56e_parts_discovery_quality_growth.test.js',
  'tests/phase56f_growth_search_conversion.test.js',
  'tests/phase56g_seo_affiliate_diagrams.test.js',
  'tests/phase56h_section_resolution.test.js',
  'tests/phase56i_wave4_activation.test.js',
  'tests/phase56j_high_value_section_recovery.test.js',
  'tests/phase56k_external_evidence_pilot.test.js',
  'tests/phase56l_drive_type_family_resolution.test.js',
  'tests/phase56m_drive_coverage_triage.test.js',
  'tests/phase56n_machine_eligibility_boundary.test.js',
  'tests/phase56o_re_rm_rma_drive_expansion.test.js',
  'tests/phase56p_mb_drive_expansion.test.js',
  'tests/phase57a_parts_affiliate_linking.test.js',
  'tests/phase57a1_affiliate_discovery_evidence.test.js',
  'tests/phase57a2_real_evidence_import_security.test.js',
  'tests/phase58a_ghs_catalog_harvest.test.js',
  'tests/phase58a1_ghs_deferred_recovery.test.js',
  'tests/phase59b_amazon_affiliate_compliance.test.js',
  'tests/phase59c_amazon_product_matching_pilot.test.js',
  'tests/phase59d_verified_amazon_product_links.test.js',
  'tests/phase59d1_production_readiness_consistency.test.js',
  'tests/phase59e_pilot_activation.test.js',
  'tests/phase59e1_live_pilot_simulation.test.js',
  'tests/phase59f_amazon_scaling.test.js',
  'tests/phase59f1_match_correction.test.js',
  'tests/ux_modernization_fase1_2.test.js',
  'tests/phase3_direct_parts_integration.test.js',
  'tests/phase4_intelligent_search.test.js',
  'tests/phase5_intelligent_parts_search.test.js',
  'tests/phase6_catalog_coverage_quality.test.js',
  'tests/phase60_commercial_growth.test.js',
  'tests/phase60_1_evidence_recovery.test.js',
  'tests/phase61d_diagram_honesty.test.js',
  'tests/affiliate_quality_gate.test.js',
  'tests/phase61_verified_affiliate_activation.test.js',
  'tests/phase62_affiliate_scaling.test.js',
  'tests/phase64_model_recognition_regression.test.js',
  'tests/phase65_creators_client.test.js',
  'tests/phase65_candidate_matcher.test.js',
  'tests/phase65_affiliate_health.test.js',
  'tests/phase65_production_safety.test.js',
  'tests/phase66a_batch250.test.js',
  'tests/phase66b_research25.test.js',
  'tests/phase67_creators_transport.test.js',
  'tests/phase67_creators_probe.test.js',
  'tests/phase68_affiliate_conversion.test.js',
  'tests/phase683_tracking_integrity.test.js',
  'tests/phase683_guide_registry.test.js',
  'tests/phase69_expansion_batch.test.js',
  'tests/phase70_multimarket_affiliate.test.js',
  'tests/phase72_amazon_growth.test.js',
  'tests/phase73_amazon_100.test.js',
  'tests/phase74_amazon_growth.test.js',
  'tests/phase75_amazon_growth.test.js',
  'tests/phase71_ebay_affiliate_adapter.test.js',
  'tests/phase76a_ebay_browse.test.js',
  'tests/phase76a_ebay_provider.test.js',
  'tests/phase76c_high_volume_engine.test.js',
  'tests/phase76c_ebay_live_offer_validation.test.js',
  'tests/phase76e_pilot_fixes.test.js',
  'tests/phase76g_offer_validation.test.js',
  'tests/phase80_affiliate_activation.test.js',
  'tests/phase80_1_activation_pipeline.test.js',
  'tests/phase80_2_evidence_recovery.test.js',
  'tests/phase80_3_shipping_recovery.test.js',
  'tests/phase80_4_public_activation.test.js',
  'tests/phase81_gsc_first_scaling.test.js',
  'tests/phase83_catalog_supersession_integrity.test.js',
  'tests/phase84_affiliate_recovery.test.js',
  'tests/phase86_coverage_and_amazon_availability.test.js',
  'tests/phase87_amazon_recovery.test.js',
  'tests/phase87_1_amazon_expansion.test.js',
  'tests/phase87_2_amazon_expansion.test.js',
  'tests/phase87_3_unlimited_amazon_activation.test.js',
  'tests/phase88_amazon_maximum_growth.test.js',
  'tests/phase89_amazon_expansion_1500.test.js',
  'tests/phase90_amazon_growth_optimization.test.js',
  'tests/phase92_affiliate_coverage_expansion.test.js',
  'tests/phase93_affiliate_recovery_expansion.test.js',
  'tests/phase94_evidence_recovery_model_coverage.test.js',
  'tests/phase95_targeted_activation_coverage.test.js',
  'tests/phase96_ebay_activation_batch.test.js',
  'tests/phase96_ebay_store_bootstrap.test.js',
  'tests/phase97_ebay_alternative_search.test.js',
  'tests/phase97_ebay_activation_batch.test.js',
  'tests/phase97_ebay_store_refresh.test.js',
  'tests/phase100_ebay_partial_failure.test.js',
  'tests/phase101_filter_diagnostics.test.js',
  'tests/phase100_amazon_affiliate_expansion.test.js',
  'tests/phase101_amazon_evidence_recovery.test.js',
  'tests/phase102_amazon_evidence_recovery.test.js',
  'tests/phase103_amazon_evidence_activation.test.js',
  'tests/phase104_amazon_gsc_first_expansion.test.js',
  'tests/phase104_geo_knowledge.test.js',
  'tests/phase104b_gsc_activation.test.js',
  'tests/phase104c_gsc_growth.test.js',
  'tests/phase105_affiliate_revenue.test.js',
  'tests/phase107_public_parts_recovery.test.js',
  'tests/phase107b_public_variant_parts.test.js',
  'tests/phase107c_public_coverage.test.js',
  'tests/phase105_bulk_matching_engine.test.js',
  'tests/phase106_bulk_expansion_engine.test.js',
  'tests/phase108_ebay_recovery.test.js',
  'tests/phase108c_ebay_live_recovery.test.js',
  'tests/phase109_ebay_expansion.test.js',
  'tests/phase109a_memory_and_resilience.test.js',
  'tests/phase109b_high_yield_seller_expansion.test.js',
  'tests/phase109b1_pagination_recovery.test.js',
  'tests/phase109c_checkpoint_durability.test.js',
  'tests/phase86_1_affiliate_click_recovery.test.js',
  'tests/phase81_1_offer_visibility.test.js',
  'tests/phase81_2_homepage_parts_ux.test.js',
  'tests/phase79b_amazon_buy_buttons.test.js',
  'tests/phase79_passport_visibility.test.js',
  'tests/multi_marketplace_buttons.test.js',
  'tests/wave6_commercial_and_integrity.test.js',
  'tests/wave7_revenue_seo_localization.test.js',
  'tests/phase91_model_recovery_passport.test.js',
  'tests/de1_german_market.test.js',
  'tests/de2_de_activation.test.js',
  'tests/de3_german_launch_readiness.test.js',
  'tests/de4_german_production_launch.test.js',
  'tests/de4c_german_durability.test.js',
  'tests/de6_international_seo.test.js',
  'tests/amazon_de1_german_activation.test.js',
  'tests/passport_model_data_integrity.test.js',
  'tests/ci_sharding_and_seed_cache.test.js',
  'tests/wave8i_shared_knowledge.test.js',
  'tests/wave8j_knowledge_bank.test.js',
  'tests/dual_market_expansion.test.js',
  'tests/de_international_parity.test.js',
  'tests/ux1_commercial_conversion.test.js',
  'tests/ux1b_visual_parts.test.js',
  'tests/ux2_conversion_catalog.test.js',
  'tests/ux2_bol_placements.test.js',
  'tests/ux2a_compact_commerce.test.js',
  'tests/ux2c_customer_first_layout.test.js',
  'tests/ux3_exploded_parts_catalog.test.js',
  'tests/ux3b_archive_diagram_recovery.test.js',
  'tests/ux3c_archive_visual_validation.test.js',
  'tests/wave8m_sitemap_seo_analytics.test.js',
  'tests/wave8n_autonomous_growth.test.js',
  'tests/phase113_amazon_continuous_engine.test.js',
  'tests/phase113a_amazon_continuous_admin.test.js',
  'tests/phase119_amazon_gsc_conversion.test.js',
  'tests/phase131a_infrastructure_optimization.test.js',
  'tests/phase131a_supplier_adapter.test.js',
  'tests/phase131a_machinegarage.test.js',
  'tests/phase135_clarity_ux.test.js',
  'tests/phase136_machinegarage.test.js',
  'tests/phase137_smart_maintenance.test.js',
  'tests/instruction_video_integration.test.js',
  'tests/admin_auth_login.test.js',
  'tests/video_commerce_engine.test.js',
  'tests/cleaning_maintenance_products.test.js',
  'tests/start_diagnosis_integration.test.js',
  'tests/official_stihl_manuals.test.js',
  'tests/handleidingen3_maintenance_commerce.test.js',
  'tests/handleidingen5_maintenance_commerce.test.js',
  'tests/handleidingen7_visibility_recovery.test.js',
  'tests/wave10i_commercial_production_acceptance.test.js',
  'tests/wave10j_queues_simulated.test.js',
  'tests/wave10j_recovery_safety.test.js',
  'tests/wave10k_quota_guard.test.js',
  'tests/serial1_official_range_integration.test.js',
  'tests/serial2_catalog_expansion.test.js',
  'tests/serial3_verified_fitment.test.js',
  'tests/serial4_documentary_fitment.test.js',
  'tests/wave10l_measured_commercial_scaling.test.js',
  'tests/wave10m_commercial_coverage_acceleration.test.js',
  'tests/wave10n_priority_commercial_growth.test.js',
  'tests/wave10o_amazon_global_earnings.test.js',
  'tests/wave10p_commercial_growth.test.js',
  'tests/clarity1_ux_conversion.test.js',
  'tests/wave10p_commercial_execution.test.js',
  'tests/wave10q_amazon_activation.test.js',
  'tests/wave10r_amazon_matching_recovery.test.js',
  'tests/wave10s_amazon_commercial_scaling.test.js',
  'tests/wave10t_amazon_local_delivery.test.js',
  'tests/wave10u_first_buy_coverage.test.js',
  'tests/wave10y_road_to_50.test.js',
  'tests/wave10z_quota_security.test.js',
  'tests/wave11a_autonomous_growth.test.js',
  'tests/wave11b_quota_accountability.test.js'
];

export const SUITE_DURATION_HINTS_MS = {
  'tests/serial1_official_range_integration.test.js': 9000,
  'tests/serial2_catalog_expansion.test.js': 6000,
  'tests/serial3_verified_fitment.test.js': 4000,
  'tests/serial4_documentary_fitment.test.js': 4000,
  'tests/wave10n_priority_commercial_growth.test.js': 3000,
  'tests/wave10o_amazon_global_earnings.test.js': 4000,
  'tests/wave10p_commercial_growth.test.js': 4000,
  'tests/phase135_clarity_ux.test.js': 3500,
  'tests/phase136_machinegarage.test.js': 6000,
  'tests/phase137_smart_maintenance.test.js': 12000,
  'tests/phase56i_wave4_activation.test.js': 123023,
  'tests/phase53a_reproducibility.test.js': 94899,
  'tests/phase56p_mb_drive_expansion.test.js': 78841,
  'tests/production_validation.test.js': 74901,
  'tests/phase109a_memory_and_resilience.test.js': 39452,
  'tests/phase56o_re_rm_rma_drive_expansion.test.js': 35537,
  'tests/phase56b_amazon_exact_match_pilot.test.js': 28996,
  'tests/phase52a_parts_harvester.test.js': 26986,
  'tests/phase6_catalog_coverage_quality.test.js': 25140,
  'tests/phase109b1_pagination_recovery.test.js': 16874,
  'tests/phase52b_full_parts_catalog.test.js': 15317,
  'tests/phase109b_high_yield_seller_expansion.test.js': 14202,
  'tests/phase91_model_recovery_passport.test.js': 13581,
  'tests/phase54e_parts_technical_enrichment.test.js': 11899,
  'tests/phase109_ebay_expansion.test.js': 11895,
  'tests/de6_international_seo.test.js': 11802,
  'tests/wave7_revenue_seo_localization.test.js': 9306,
  'tests/wave8_service_kit_activation.test.js': 4200,
  'tests/wave8_commercial_reconciliation.test.js': 2600,
  'tests/phase79b_amazon_buy_buttons.test.js': 8688,
  'tests/phase56e_parts_discovery_quality_growth.test.js': 8369,
  'tests/phase56g_seo_affiliate_diagrams.test.js': 8320,
  'tests/phase56j_high_value_section_recovery.test.js': 8179,
  'tests/phase54c_parts_seo.test.js': 7845,
  'tests/de3_german_launch_readiness.test.js': 6784,
  'tests/phase55a_manual_serial_import.test.js': 6500,
  'tests/phase52c_parts_production_integration.test.js': 6374,
  'tests/wave6_commercial_and_integrity.test.js': 6038,
  'tests/phase54d_part_indexation_pilot.test.js': 5868,
  'tests/phase68_affiliate_conversion.test.js': 5809,
  'tests/phase72_amazon_growth.test.js': 5620,
  'tests/phase61d_diagram_honesty.test.js': 5509,
  'tests/phase80_2_evidence_recovery.test.js': 5433,
  'tests/phase74_amazon_growth.test.js': 5232,
  'tests/de1_german_market.test.js': 5181,
  'tests/phase104b_gsc_activation.test.js': 5093,
  'tests/passport_model_data_integrity.test.js': 5000,
  'tests/ci_sharding_and_seed_cache.test.js': 2500,
  'tests/de_international_parity.test.js': 5000,
  'tests/ux1_commercial_conversion.test.js': 8000,
  'tests/ux1b_visual_parts.test.js': 8000,
  'tests/ux2_conversion_catalog.test.js': 15000,
  'tests/ux2a_compact_commerce.test.js': 20000,
  'tests/ux2c_customer_first_layout.test.js': 20000,
  'tests/ux3_exploded_parts_catalog.test.js': 25000,
  'tests/ux3b_archive_diagram_recovery.test.js': 25000,
  'tests/ux3c_archive_visual_validation.test.js': 15000,
  'tests/wave8m_sitemap_seo_analytics.test.js': 5000
};

// Co-locate related artifact-mutating suites cleanly when sharding locally or on shared dirs
const SUITE_CO_LOCATED_GROUPS = [
  ['tests/phase53a_serial_evidence_import.test.js', 'tests/phase53a_reproducibility.test.js'],
  ['tests/phase66a_batch250.test.js', 'tests/phase80_3_shipping_recovery.test.js']
];

export function buildSuiteShards(totalShards, suites = currentProductionSuites) {
  if (!Number.isInteger(totalShards) || totalShards < 1) {
    throw new Error(`Invalid totalShards: ${totalShards}`);
  }
  const shards = Array.from({ length: totalShards }, () => ({ suites: [], estimatedMs: 0 }));
  const assigned = new Set();
  const suiteSet = new Set(suites);

  // Assign grouped suites together first
  const units = [];
  for (const grp of SUITE_CO_LOCATED_GROUPS) {
    const members = grp.filter(s => suiteSet.has(s) && !assigned.has(s));
    if (members.length > 0) {
      for (const m of members) assigned.add(m);
      units.push({
        suites: members,
        weight: members.reduce((sum, s) => sum + (SUITE_DURATION_HINTS_MS[s] || 1000), 0)
      });
    }
  }
  for (const s of suites) {
    if (assigned.has(s)) continue;
    units.push({ suites: [s], weight: SUITE_DURATION_HINTS_MS[s] || 1000 });
  }

  // Deterministic LPT bin-packing (longest estimated runtime first)
  units.sort((a, b) => b.weight - a.weight || a.suites[0].localeCompare(b.suites[0]));
  for (const unit of units) {
    let bestIdx = 0;
    for (let i = 1; i < shards.length; i++) {
      if (shards[i].estimatedMs < shards[bestIdx].estimatedMs) bestIdx = i;
    }
    shards[bestIdx].suites.push(...unit.suites);
    shards[bestIdx].estimatedMs += unit.weight;
  }
  return shards;
}

function getArg(prefix) {
  const hit = process.argv.find(a => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function runAggregateMode(aggDir, expectedShardsRaw) {
  const expectedShards = Number(expectedShardsRaw || 0);
  if (!fs.existsSync(aggDir)) {
    console.error(`🚨 AGGREGATE ERROR: directory not found: ${aggDir}`);
    process.exit(1);
  }
  const jsonFiles = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.json')) jsonFiles.push(full);
    }
  };
  walk(aggDir);

  const seenShards = new Set();
  const executedSuites = new Map();
  const failedSuites = [];

  for (const file of jsonFiles) {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (expectedShards > 0 && doc.shard) seenShards.add(Number(doc.shard));
    for (const r of (doc.results || [])) {
      if (executedSuites.has(r.suite)) {
        console.error(`🚨 DUPLICATE SUITE EXECUTION across shards: ${r.suite}`);
        process.exit(1);
      }
      executedSuites.set(r.suite, r);
      if (r.status !== 'PASS') failedSuites.push(r);
    }
  }

  if (expectedShards > 0) {
    for (let i = 1; i <= expectedShards; i++) {
      if (!seenShards.has(i)) {
        console.error(`🚨 MISSING SHARD REPORT: shard ${i}/${expectedShards} did not report.`);
        process.exit(1);
      }
    }
  }

  const missingSuites = currentProductionSuites.filter(s => !executedSuites.has(s));
  const extraSuites = [...executedSuites.keys()].filter(s => !currentProductionSuites.includes(s));

  console.log('===============================================================');
  console.log('📊 AGGREGATED CONTRACT TEST SUMMARY (PARALLEL RUNNERS)');
  console.log('===============================================================');
  console.log(`Inventory Suites : ${currentProductionSuites.length}`);
  console.log(`Executed Suites  : ${executedSuites.size}`);
  console.log(`Missing Suites   : ${missingSuites.length}`);
  console.log(`Extra Suites     : ${extraSuites.length}`);
  console.log(`Failed Suites    : ${failedSuites.length}`);
  if (missingSuites.length > 0) {
    console.error(`🚨 Missing suites:\n  - ${missingSuites.join('\n  - ')}`);
  }
  if (failedSuites.length > 0) {
    for (const f of failedSuites) {
      console.error(`  ❌ ${f.suite} [FAIL] (${f.duration}ms, exit=${f.exitCode})`);
      console.error(`::error title=Suite failed::${f.suite} exited with ${f.exitCode}`);
    }
  }
  if (missingSuites.length > 0 || extraSuites.length > 0 || failedSuites.length > 0 || executedSuites.size !== currentProductionSuites.length) {
    process.exit(1);
  }
  console.log(`🎉 ALL ${currentProductionSuites.length} PRODUCTION CONTRACT SUITES VERIFIED COMPLETE & GREEN!`);
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMain) {
  const aggregateDir = getArg('--aggregate-dir=');
  if (aggregateDir) {
    runAggregateMode(path.resolve(rootDir, aggregateDir), getArg('--expected-shards='));
  }

  const shardArg = getArg('--shard=') || process.env.TEST_SHARD || null;
  const summaryOut = getArg('--summary-out=');
  let suitesToRun = currentProductionSuites;
  let shardMeta = { shard: 1, totalShards: 1 };

  if (shardArg) {
    const m = /^(\d+)\/(\d+)$/.exec(shardArg.trim());
    if (!m) throw new Error(`Invalid --shard format "${shardArg}", expected K/N`);
    const k = Number(m[1]);
    const n = Number(m[2]);
    if (k < 1 || k > n) throw new Error(`Shard index ${k} out of range 1..${n}`);
    const shards = buildSuiteShards(n, currentProductionSuites);
    suitesToRun = shards[k - 1].suites;
    shardMeta = { shard: k, totalShards: n };
  }

  console.log('===============================================================');
  console.log(`🚀 RUNNING STIHL DECODER CANONICAL PRODUCTION SUITE (Shard ${shardMeta.shard}/${shardMeta.totalShards}: ${suitesToRun.length}/${currentProductionSuites.length} suites)`);
  console.log('===============================================================\n');

  const runStart = Date.now();
  let totalFailures = 0;
  const results = [];

  for (const suite of suitesToRun) {
    console.log(`▶ Executing ${suite}...`);
    const start = Date.now();
    const res = spawnSync(process.execPath, [suite], {
      cwd: rootDir,
      env: { ...process.env, NODE_ENV: 'test' },
      stdio: 'inherit'
    });
    const duration = Date.now() - start;

    if (res.status === 0) {
      console.log(`✅ ${suite} PASSED (${duration}ms)\n`);
      results.push({ suite, status: 'PASS', duration });
    } else {
      console.error(`❌ ${suite} FAILED with exit code ${res.status} (${duration}ms)\n`);
      console.error(`::error title=Suite failed::${suite} exited with ${res.status}`);
      results.push({ suite, status: 'FAIL', duration, exitCode: res.status });
      totalFailures++;
    }
  }

  const totalWallMs = Date.now() - runStart;
  console.log('===============================================================');
  console.log(`📊 PRODUCTION SUITE SUMMARY (Shard ${shardMeta.shard}/${shardMeta.totalShards}, ${Math.round(totalWallMs / 1000)}s)`);
  console.log('===============================================================');
  for (const r of results) {
    console.log(`  ${r.status === 'PASS' ? '✅' : '❌'} ${r.suite} [${r.status}] (${r.duration}ms)`);
  }
  console.log('---------------------------------------------------------------');
  console.log(`Total Suites: ${results.length} | Passed: ${results.length - totalFailures} | Failed: ${totalFailures}`);
  console.log('===============================================================\n');

  if (summaryOut) {
    const fullSummaryPath = path.resolve(rootDir, summaryOut);
    fs.mkdirSync(path.dirname(fullSummaryPath), { recursive: true });
    fs.writeFileSync(fullSummaryPath, JSON.stringify({
      shard: shardMeta.shard,
      totalShards: shardMeta.totalShards,
      totalSuitesExpectedInShard: suitesToRun.length,
      passed: results.length - totalFailures,
      failed: totalFailures,
      durationMs: totalWallMs,
      results
    }, null, 2) + '\n', 'utf8');
  }

  if (totalFailures > 0) {
    console.error(`🚨 PRODUCTION SUITE FAILURE: ${totalFailures} suite(s) failed.`);
    process.exit(1);
  } else {
    console.log('🎉 ALL EXECUTED PRODUCTION SUITES PASSED 100% CLEANLY!');
    process.exit(0);
  }
}
