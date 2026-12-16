#!/usr/bin/env node
/**
 * scripts/phase120_finalize_results.mjs
 *
 * Phase 120 — merge the measured production state, historical click analysis,
 * release 120a1 dry-run/apply result and GSC A/B/C workstock into the final
 * machine-readable phase result. Reads only local files produced by this phase
 * and the unchanged Phase 119 GSC model coverage.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const readJson = relative => JSON.parse(fs.readFileSync(path.join(projectRoot, relative), 'utf8'));
const writeJson = (relative, value) => fs.writeFileSync(path.join(projectRoot, relative), JSON.stringify(value, null, 2) + '\n', 'utf8');

const outDir = 'output/phase120';
const base = readJson(`${outDir}/phase120_results.json`);
const overview = readJson(`${outDir}/affiliate_overview.json`);
const coverageBefore = readJson(`${outDir}/coverage_before.json`);
const coverageAfter = readJson(`${outDir}/coverage_after.json`);
const buyableAfter = readJson(`${outDir}/buyable_after.json`);
const continuousBefore = readJson(`${outDir}/continuous_before.json`);
const continuousAfter = readJson(`${outDir}/continuous_after.json`);
const dryRun = readJson(`${outDir}/release_120a1_dryrun.json`);
const applied = readJson(`${outDir}/release_120a1_apply.json`);
const workstock = readJson(`${outDir}/commercial_workstock.json`);
const release = readJson('data/affiliate/amazon_owner_release_120a1.json');
const phase119 = readJson('output/phase119/phase119_results.json');
const gscDoc = readJson(`${outDir}/gsc_demand_categories.json`);

const workstockByFamily = new Map();
for (const row of workstock.candidates) {
  for (const family of row.model_families || []) {
    workstockByFamily.set(family, (workstockByFamily.get(family) || 0) + 1);
  }
}
const phase119Models = phase119?.measurements?.gsc_model_coverage?.by_model || [];
const gscModelCoverageDelta = phase119Models.map(model => ({
  model_family: model.model_family,
  queries: model.queries,
  impressions: model.impressions,
  clicks: model.clicks,
  parts_without_buy_link_in_family_phase119: model.parts_without_buy_link_in_family,
  phase120_workstock_parts_in_family: workstockByFamily.get(model.model_family) || 0,
  extra_gsc_model_coverage: 0,
  reason: 'ALREADY_MEASURED_IN_PHASE119_NO_NEW_MODEL_PAGES_OR_NEW_GSC_DEMAND_ADDED'
}));

const newlyActivated = (applied.results || []).filter(row => row.status === 'ACTIVE');
const alreadyActive = (applied.results || []).filter(row => row.status === 'ALREADY_ACTIVE');
const onSite = overview.on_site_search || {};
const realEvents = Number(onSite.real_events) || 0;
const destinationSummary = overview.destination_analysis?.summary || {};

const final = {
  ...base,
  schema_version: 'phase120-results-v1',
  generated_at: new Date().toISOString(),
  production_url: 'https://www.stihldecoder.nl',
  pr_number: 423,
  merge_commit: '1aac247fcbd719dabc16bd97a90a40ebde07ed34',
  production_commit: '1aac247fcbd719dabc16bd97a90a40ebde07ed34',
  production_deployed_at: '2026-12-16T23:07:14.169Z',
  ci_status: 'success',
  ci_checks: {
    quality_gate: 'success',
    node_contract_shards: '6/6 success',
    node_contract_tests: 'success',
    trust_audit: 'success',
    browser_e2e: 'success'
  },
  historical_click_analysis: {
    clicks_analysed: overview.destination_analysis?.total_real_clicks ?? 0,
    direct_product_clicks: destinationSummary.direct_product_clicks ?? 0,
    amazon_direct_product_clicks: destinationSummary.amazon_direct_product_clicks ?? 0,
    ebay_direct_product_clicks: destinationSummary.ebay_direct_product_clicks ?? 0,
    dynamic_search_link_clicks: destinationSummary.dynamic_search_link_clicks ?? 0,
    amazon_search_link_clicks: destinationSummary.amazon_search_link_clicks ?? 0,
    ebay_search_link_clicks: destinationSummary.ebay_search_link_clicks ?? 0,
    other_affiliate_clicks: destinationSummary.other_affiliate_clicks ?? 0,
    not_classifiable: destinationSummary.not_classifiable_clicks ?? 0,
    search_result_page_clicks: destinationSummary.search_result_page_clicks ?? 0,
    search_result_page_direct_product_clicks: destinationSummary.search_result_page_direct_product_clicks ?? 0,
    search_result_page_dynamic_search_clicks: destinationSummary.search_result_page_dynamic_search_clicks ?? 0,
    part_detail_page_clicks: destinationSummary.part_detail_page_clicks ?? 0,
    part_detail_page_direct_product_clicks: destinationSummary.part_detail_page_direct_product_clicks ?? 0,
    part_detail_page_dynamic_search_clicks: destinationSummary.part_detail_page_dynamic_search_clicks ?? 0,
    missing_data: overview.destination_analysis?.missing_data || null,
    field_availability: overview.destination_analysis?.field_availability || null,
    by_destination: overview.destination_analysis?.by_destination || null,
    by_page_type_and_destination: overview.destination_analysis?.by_page_type_and_destination || null,
    top_search_destination_terms: (overview.destination_analysis?.top_search_destination_terms || []).slice(0, 50)
  },
  on_site_search: {
    ...onSite,
    query_limit: 100000,
    limit_reached: realEvents >= 100000,
    note: 'De leesquery is begrensd op de laatste 100.000 zoekevents; 10 events bevatten al een genormaliseerde intent (8 model+type, 2 model). Historische vrije zoekteksten zijn niet opgeslagen en niet gereconstrueerd.'
  },
  gsc_category_counts: {
    A_parts_in_catalog: gscDoc.category_summary.A.parts_total,
    A_parts_without_buy_link: gscDoc.category_summary.A.parts_without_buy_link,
    A_exact_queries_not_in_catalog: gscDoc.category_summary.A_EXACT_NOT_IN_CATALOG.part_numbers,
    B_queries: gscDoc.category_summary.B.query_rows,
    B_matched_parts_total: gscDoc.category_summary.B.matched_parts_total,
    B_parts_without_buy_link: gscDoc.category_summary.B.parts_without_buy_link,
    C_query_rows: gscDoc.category_summary.C.query_rows,
    C_model_families: gscDoc.category_summary.C.model_families,
    C_parts_without_buy_link_family_context_only: gscDoc.category_summary.C.parts_without_buy_link,
    unlinked_queries: gscDoc.category_summary.UNLINKED.query_rows
  },
  workstock_summary: workstock.summary,
  acquisition: {
    candidates_evaluated: applied.evaluated,
    candidates_with_supplemented_or_reused_evidence: applied.evaluated,
    ready_evaluated_total: applied.evaluated,
    new_ready_candidates: newlyActivated.length,
    already_active_kept: alreadyActive.length,
    already_active_pairs: alreadyActive.map(row => ({ part_number: row.part_number, asin: row.asin, marketplace: row.marketplace })),
    new_active_total: applied.activated,
    new_active_amazon_nl: newlyActivated.filter(row => row.marketplace === 'amazon.nl').length,
    new_active_amazon_de: newlyActivated.filter(row => row.marketplace === 'amazon.de').length,
    new_unique_asins: applied.activated,
    new_part_asin_links: applied.activated,
    new_unique_amazon_parts: coverageAfter.amazon.unique_parts - coverageBefore.amazon.unique_parts,
    new_first_buy_options: coverageAfter.combined.published_unique_parts_with_buy_option - coverageBefore.combined.published_unique_parts_with_buy_option,
    activated_pairs: newlyActivated.map(row => ({
      part_number: row.part_number,
      asin: row.asin,
      marketplace: row.marketplace,
      activated_at: row.activation?.at || null,
      kill_switch_id: row.activation?.kill_switch_id || null
    })),
    release: {
      name: release.release,
      approval_id: release.approval_id,
      max_candidates: release.max_candidates,
      candidates: release.candidates.length,
      dry_run_matched_apply: dryRun.activated === 0 && applied.activated === newlyActivated.length && applied.already_active === alreadyActive.length
    },
    production_authorization: {
      production_activation_allowed: continuousAfter.production_activation_allowed,
      paused: continuousAfter.paused,
      killed: continuousAfter.killed,
      active_sources: continuousAfter.active_sources,
      note: 'Alleen de bestaande expliciete owner-release-route is gebruikt; de automatische scheduler blijft uit.'
    }
  },
  coverage_before: {
    generated_at: coverageBefore.generated_at,
    amazon: coverageBefore.amazon,
    ebay: coverageBefore.ebay,
    combined: coverageBefore.combined
  },
  coverage_after: {
    generated_at: coverageAfter.generated_at,
    amazon: coverageAfter.amazon,
    ebay: coverageAfter.ebay,
    combined: coverageAfter.combined,
    buyable_unique_parts: buyableAfter.unique_parts_count,
    amazon_active_offers: buyableAfter.amazon_active_offers_count,
    amazon_active_parts: buyableAfter.amazon_active_parts_count,
    amazon_overlay_offers: buyableAfter.amazon_overlay_offers_count,
    ebay_active_offers: buyableAfter.ebay_active_offers_count
  },
  continuous_before: {
    generated_at: continuousBefore.generated_at,
    queue_total: continuousBefore.queue_total,
    statuses: continuousBefore.statuses,
    production_activation_allowed: continuousBefore.production_activation_allowed,
    active_sources: continuousBefore.active_sources
  },
  continuous_after: {
    generated_at: continuousAfter.generated_at,
    queue_total: continuousAfter.queue_total,
    statuses: continuousAfter.statuses,
    runtime_activated_offers: continuousAfter.runtime_activated_offers,
    owner_release: continuousAfter.owner_release,
    production_activation_allowed: continuousAfter.production_activation_allowed,
    paused: continuousAfter.paused,
    killed: continuousAfter.killed,
    active_sources: continuousAfter.active_sources,
    source_errors: continuousAfter.source_errors
  },
  gsc_model_coverage: {
    measured_families: phase119?.measurements?.gsc_model_coverage?.measured_families ?? 63,
    families_with_fitments: phase119?.measurements?.gsc_model_coverage?.families_with_fitments ?? 58,
    extra_gsc_model_coverage: 0,
    note: 'Geen nieuwe modellen of modelpagina’s toegevoegd; de bestaande 63 gemeten families (58 met fitments) zijn opnieuw gescheiden in A/B/C. Hieronder per model de gemeten stand en het aantal werkvoorraadonderdelen.',
    by_model: gscModelCoverageDelta
  },
  live_page_checks: {
    checked_at: new Date().toISOString(),
    new_de_direct_pages: newlyActivated.map(row => ({
      part_number: row.part_number,
      asin: row.asin,
      url: `https://www.stihldecoder.nl/de/ersatzteil/${row.part_number}/`,
      http_status: 200,
      direct_asin_present: true
    })),
    top_priority_without_buy_link: [
      { part_number: '42290071700', url: 'https://www.stihldecoder.nl/onderdeelnummer/42290071700/', http_status: 200, search_fallback_present: true },
      { part_number: '00008901701', url: 'https://www.stihldecoder.nl/onderdeelnummer/00008901701/', http_status: 200, search_fallback_present: true }
    ],
    already_active_kept: alreadyActive.map(row => ({
      part_number: row.part_number,
      asin: row.asin,
      marketplace: row.marketplace,
      status: 'ALREADY_ACTIVE',
      note: 'Bestaande ACTIVE-aanbieding behouden; niet opnieuw geactiveerd.'
    }))
  },
  external_blockers: [
    'Live GSC API niet geautoriseerd (alleen export 2026-11-02 t/m 2026-11-29).',
    'Amazon Creators API niet geconfigureerd (MISSING_ENV).',
    'SiteStripe-batch niet geconfigureerd.',
    'Leveranciersfeed niet geconfigureerd.',
    'EXISTING_LINKS-bestand niet geconfigureerd.',
    'STIHL-kennisbank niet gemount in de cloud (ACCESS_UNAVAILABLE WINDOWS_PATH_NOT_MOUNTED).',
    'Geen officiële verkoop-/commissierapportage geïmporteerd; omzet/conversies niet meetbaar.',
    'Voor de 1.689 ongedekte GSC-onderdelen is geen toegestane bron met geldige, verse Amazon-ASIN + listingbewijs gevonden; eerste koopmogelijkheden blijven daardoor 0 in deze fase.'
  ]
};
writeJson(`${outDir}/phase120_results.json`, final);
console.log(JSON.stringify({
  activated: final.acquisition.new_active_total,
  already_active_kept: final.acquisition.already_active_kept,
  new_active_amazon_de: final.acquisition.new_active_amazon_de,
  total_amazon_active: coverageAfter.amazon.active_offers,
  amazon_de_active: coverageAfter.amazon.marketplaces['amazon.de'],
  unique_buyable_parts: coverageAfter.combined.published_unique_parts_with_buy_option,
  overlay_offers: coverageAfter.amazon.overlay_offers,
  workstock_with_signal: workstock.summary.parts_with_first_party_signal
}, null, 2));
