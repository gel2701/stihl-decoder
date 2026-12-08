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
if (!fs.existsSync(dbPath)) {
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
  'tests/evidence_integrity_hardening.test.js',
  'tests/phase49a_user_trust.test.js',
  'tests/phase49a_drive_context.test.js',
  'tests/phase49a_content_quality.test.js',
  'tests/phase49a_part_series_routes.test.js',
  'tests/homepage_browser_module_graph.test.js',
  'tests/sitewide_google_analytics.test.js',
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
  'tests/passport_model_data_integrity.test.js'
];

console.log('===============================================================');
console.log('🚀 RUNNING STIHL DECODER CANONICAL CURRENT PRODUCTION SUITE');
console.log('===============================================================\n');

let totalFailures = 0;
const results = [];

for (const suite of currentProductionSuites) {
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
    // Surface the failing suite in the GitHub Actions annotation, so a red
    // run names the suite without downloading a 20-minute log.
    console.error(`::error title=Suite failed::${suite} exited with ${res.status}`);
    results.push({ suite, status: 'FAIL', duration, exitCode: res.status });
    totalFailures++;
  }
}

console.log('===============================================================');
console.log('📊 PRODUCTION SUITE SUMMARY');
console.log('===============================================================');
for (const r of results) {
  console.log(`  ${r.status === 'PASS' ? '✅' : '❌'} ${r.suite} [${r.status}] (${r.duration}ms)`);
}
console.log('---------------------------------------------------------------');
console.log(`Total Suites: ${results.length} | Passed: ${results.length - totalFailures} | Failed: ${totalFailures}`);
console.log('===============================================================\n');

if (totalFailures > 0) {
  console.error(`🚨 PRODUCTION SUITE FAILURE: ${totalFailures} suite(s) failed.`);
  process.exit(1);
} else {
  console.log('🎉 ALL CURRENT PRODUCTION SUITES PASSED 100% CLEANLY!');
  process.exit(0);
}
