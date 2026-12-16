import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { prioritizeGscParts, computeCandidateScore, PRIORITY_WEIGHTS, normalizeFamilyName } from '../src/seo/GscPriority.js';
import {
  AFFILIATE_CLICK_FIELDS,
  normalizeAffiliateClickFields
} from '../src/analytics/AffiliateClickFields.js';
import { buildAffiliateOverview } from '../src/analytics/AffiliateOverview.js';
import { renderInternalQualityDashboardHtml } from '../src/components/InternalQualityDashboardTemplate.js';
import { RELEASED_ACTIVATION_MAX } from '../src/affiliate/AmazonContinuousEngine.js';
import { EVIDENCE_ROUTES } from '../src/affiliate/AmazonMatchingPolicy.js';

const root = path.resolve(import.meta.dirname, '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');

function clickRow(overrides = {}) {
  return {
    event_type: 'affiliate_click',
    is_test: 0,
    metadata_json: JSON.stringify(overrides.metadata || {}),
    created_at: overrides.created_at || '2026-12-16 10:00:00'
  };
}

test('GSC-prioriteit gebruikt alleen gemeten GSC-rijen en verzint geen volumes', () => {
  const noBaseline = prioritizeGscParts({
    baseline: null,
    mappingRows: [{ query: 'stihl ms 210', impressions: 999, clicks: 10, model_family: 'MS 210' }],
    catalogParts: [{ part_number: '11251224200', part_name: 'Kogel' }],
    fitments: [{ part_number: '11251224200', canonical_model_id: 'ms_210', section_name: 'Crankcase' }]
  });
  assert.equal(noBaseline.gsc.data_available, false);
  assert.equal(noBaseline.summary.prioritized_count, 0);
  assert.equal(noBaseline.candidates.length, 0);

  const missingMeasures = prioritizeGscParts({
    baseline: { source: 'GSC_EXPORT' },
    mappingRows: [
      { source: 'GSC_EXPORT', query: 'stihl ms 210', model_family: 'MS 210', target_url: '/kettingzagen/ms-210/' },
      { source: 'GSC_EXPORT', query: 'stihl ms 210', model_family: 'MS 210', impressions: null, clicks: 2, target_url: '/kettingzagen/ms-210/' }
    ],
    catalogParts: [{ part_number: '11251224200', part_name: 'Kogel' }],
    fitments: [{ part_number: '11251224200', canonical_model_id: 'ms_210', section_name: 'Crankcase' }]
  });
  assert.equal(missingMeasures.gsc.measured_rows_used, 0);
  assert.equal(missingMeasures.summary.prioritized_count, 0);
  assert.equal(missingMeasures.gsc.skipped_unmeasured_rows, 2);
});

test('GSC-prioriteit koppelt families via fitments, geeft eerste kooplink-bonus en respecteert limiet', () => {
  const baseline = {
    source: 'GSC_EXPORT',
    source_file: 'synthetic_measured_export.json',
    measurement_start: '2026-11-02',
    measurement_end: '2026-11-29',
    measurement_days: 28,
    model_families: [{ family: 'MS 210', pages: [{ model: 'MS 210', slug: 'ms-210' }] }]
  };
  const mappingRows = [
    {
      source: 'GSC_EXPORT',
      query: 'stihl ms 210 onderdelen',
      impressions: 100,
      clicks: 4,
      average_position: 5,
      target_url: '/kettingzagen/ms-210/',
      model_family: normalizeFamilyName('ms 210'),
      commercial_relevance: 'HIGH',
      measurement_start: '2026-11-02',
      measurement_end: '2026-11-29'
    },
    {
      source: 'GSC_EXPORT',
      query: '1125 122 4200',
      impressions: 20,
      clicks: 1,
      average_position: 3,
      part_number: '1125 122 4200',
      commercial_relevance: 'HIGH',
      measurement_start: '2026-11-02',
      measurement_end: '2026-11-29'
    }
  ];
  const catalogParts = [
    { part_number: '11251224200', part_name: 'Kogel', part_name_normalized: 'Kogel' },
    { part_number: '11251224300', part_name: 'Schroef', part_name_normalized: 'Schroef' }
  ];
  const fitments = [
    { part_number: '11251224200', canonical_model_id: 'ms_210', section_name: 'Crankcase', diagram_position: '5', source_id: 'src-1' },
    { part_number: '11251224300', canonical_model_id: 'ms_210', section_name: 'Crankcase', diagram_position: '6', source_id: 'src-2' }
  ];
  const result = prioritizeGscParts({
    baseline,
    mappingRows,
    catalogParts,
    fitments,
    limit: 1,
    generatedAt: '2026-12-16T00:00:00.000Z'
  });
  assert.equal(result.gsc.data_available, true);
  assert.equal(result.gsc.source, 'GSC_EXPORT');
  assert.equal(result.gsc.comparison_status, 'NOT_MEASURED_ONLY_ONE_28_DAY_EXPORT_AVAILABLE');
  assert.equal(result.summary.prioritized_count, 1);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].part_number, '11251224200');
  assert.equal(result.candidates[0].has_direct_buy_link, false);
  assert.equal(result.candidates[0].missing_buy_link_bonus, PRIORITY_WEIGHTS.missing_buy_link);
  assert.equal(result.candidates[0].exact_part_search_query, true);
  assert.equal(result.candidates[0].impressions, 120);
  assert.equal(result.candidates[0].clicks, 5);
  assert.equal(result.candidates[0].model_families.includes('MS 210'), true);

  const withBonus = computeCandidateScore({ impressions: 100, clicks: 2, averagePosition: 5, commercialRelevance: 'HIGH', missingDirectBuyLink: true, technicalInfoScore: 5 }, { maxImpressions: 100, maxClicks: 2 });
  const withoutBonus = computeCandidateScore({ impressions: 100, clicks: 2, averagePosition: 5, commercialRelevance: 'HIGH', missingDirectBuyLink: false, technicalInfoScore: 5 }, { maxImpressions: 100, maxClicks: 2 });
  assert.equal(withBonus.total - withoutBonus.total, 10);

  const allBuyable = prioritizeGscParts({
    baseline,
    mappingRows,
    catalogParts,
    fitments,
    buyablePartNumbers: ['1125 122 4200', '11251224300']
  });
  assert.equal(allBuyable.summary.prioritized_count, 0);
});

test('vastgelegde GSC-prioriteitslijst is gemeten, begrensd tot 500 en bevat alleen onderdelen zonder kooplink', () => {
  const doc = JSON.parse(read('output/phase119/gsc_priority.json'));
  assert.equal(doc.schema_version, 'phase119-gsc-priority-v1');
  assert.equal(doc.gsc.data_available, true);
  assert.equal(doc.gsc.comparison_status.startsWith('NOT_MEASURED'), true);
  assert.equal(doc.gsc.landing_pages_status.startsWith('NOT_MEASURED'), true);
  assert.equal(doc.summary.prioritized_count <= 500, true);
  assert.equal(doc.candidates.length, doc.summary.prioritized_count);
  assert.ok(doc.candidates.length > 0);
  for (const candidate of doc.candidates) {
    assert.match(candidate.part_number, /^[0-9]{11}$/);
    assert.equal(candidate.has_direct_buy_link, false);
    assert.ok(candidate.gsc_queries > 0);
    assert.ok(candidate.impressions > 0);
    assert.equal(candidate.missing_buy_link_bonus, 10);
    assert.ok(candidate.score > 0 && candidate.score <= 100);
  }
});

test('acht affiliate_click-velden zijn exact, canoniek en bevatten nooit persoonsgegevens', () => {
  const normalized = normalizeAffiliateClickFields({
    provider: 'amazon',
    marketplace: 'amazon.de',
    destination_url: 'https://www.amazon.de/' + 'dp/' + 'B000000002?tag=example-21',
    part_number: '1125 122 4200',
    offer_id: 'B000000002',
    placement: 'verified_product_card',
    product_class: 'OEM',
    page_type: 'part_detail',
    model: 'MS 210',
    email: 'visitor@example.invalid',
    name: 'Test Bezoeker',
    ip: '192.0.2.10',
    user_agent: 'synthetic'
  });
  assert.deepEqual(Object.keys(normalized).sort(), [...AFFILIATE_CLICK_FIELDS].sort());
  assert.equal(AFFILIATE_CLICK_FIELDS.length, 8);
  assert.equal(normalized.provider, 'amazon');
  assert.equal(normalized.marketplace, 'amazon.de');
  assert.equal(normalized.part_number, '11251224200');
  assert.equal(normalized.offer_id, 'B000000002');
  assert.equal(normalized.placement, 'primary');
  assert.equal(normalized.product_class, 'OEM');
  assert.equal(normalized.page_type, 'part_detail');
  assert.equal(normalized.model, 'MS 210');
  assert.equal(JSON.stringify(normalized).includes('visitor@example.invalid'), false);
  assert.equal(JSON.stringify(normalized).includes('192.0.2.10'), false);

  const ebay = normalizeAffiliateClickFields({
    provider: 'amazon',
    destination_url: 'https://www.ebay.nl/' + 'itm/' + '123456789012',
    placement: 'model_parts_table',
    page_type: 'search',
    model: 'MS 261',
    link_type: 'DIRECT_OFFER'
  });
  assert.equal(ebay.provider, 'ebay');
  assert.equal(ebay.marketplace, 'ebay.nl');
  assert.equal(ebay.offer_id, '123456789012');
  assert.equal(ebay.placement, 'listing');
  assert.equal(ebay.product_class, null);
});

test('affiliate-overzicht telt echte kliks per venster, provider, marketplace en plaatsing zonder testverkeer', () => {
  const nowMs = Date.UTC(2026, 11, 16, 12, 0, 0);
  const rows = [
    clickRow({
      created_at: '2026-12-16 10:00:00',
      metadata: { provider: 'amazon', marketplace: 'amazon.nl', part_number: '1125 122 4200', offer_id: 'B000000001', placement: 'primary', product_class: 'OEM', page_type: 'part_detail', model: 'MS 210' }
    }),
    clickRow({
      created_at: '2026-12-13 10:00:00',
      metadata: { provider: 'amazon', marketplace: 'amazon.de', part_number: '1125 122 4200', asin_if_known: 'B000000002', product_verified: true, is_genuine_oem: false, placement: 'verified_product_card', page_path: '/onderdeelnummer/11251224200/', model: 'MS 210' }
    }),
    clickRow({
      created_at: '2026-12-16 09:00:00',
      metadata: { provider: 'ebay', marketplace: 'ebay.nl', part_number: '1125 122 4200', offer_id: '123456789012', placement: 'part_detail_alternative', product_class: 'kit', page_type: 'repair', model: 'MS 261' }
    }),
    { ...clickRow({ created_at: '2026-12-16 11:00:00', metadata: { provider: 'amazon', marketplace: 'amazon.nl', part_number: '1125 122 4200' } }), is_test: 1 },
    clickRow({
      created_at: '2026-12-16 11:30:00',
      metadata: { provider: 'amazon', marketplace: 'amazon.nl', part_number: '1125 122 4200', automation_reason: 'webdriver' }
    }),
    clickRow({
      created_at: '2026-11-06 09:00:00',
      metadata: { provider: 'amazon', marketplace: 'amazon.nl', part_number: '1125 122 4200', placement: 'model_parts_table', product_class: 'aftermarket', page_type: 'search' }
    })
  ];
  const gscPriority = {
    summary: { prioritized_count: 1 },
    gsc: {
      data_available: true,
      source_file: 'data/gsc/gsc_export_2026-11-02_2026-11-29.json',
      measurement_start: '2026-11-02',
      measurement_end: '2026-11-29',
      measurement_days: 28
    },
    candidates: [{ rank: 1, part_number: '11251224200', part_name: 'Kogel', model_families: ['MS 210'], impressions: 120, clicks: 5, average_position: 4.7, score: 95 }]
  };
  const overview = buildAffiliateOverview(rows, {
    nowMs,
    gscPriority,
    commissionSummary: { reports_imported: 0, overall: {} }
  });
  assert.deepEqual(overview.clicks, { today: 2, last_7d: 3, last_30d: 3, all_time: 4 });
  assert.deepEqual(overview.by_provider, { amazon: 3, ebay: 1, other: 0 });
  assert.equal(overview.by_marketplace_group.amazon_nl, 2);
  assert.equal(overview.by_marketplace_group.amazon_de, 1);
  assert.equal(overview.by_marketplace_group.ebay, 1);
  assert.deepEqual(overview.by_placement, { primary: 2, alternative: 1, listing: 1 });
  assert.equal(overview.by_product_class.OEM, 1);
  assert.equal(overview.by_product_class.aftermarket, 2);
  assert.equal(overview.by_product_class.kit, 1);
  assert.equal(overview.by_page_type.part_detail, 2);
  assert.equal(overview.by_page_type.repair, 1);
  assert.equal(overview.by_page_type.search, 1);
  assert.equal(overview.top_parts[0].part_number, '11251224200');
  assert.equal(overview.top_parts[0].clicks, 4);
  assert.equal(overview.top_models[0].model, 'MS 210');
  assert.equal(overview.top_models[0].clicks, 2);
  assert.equal(overview.measurement.excluded_test_or_automated, 2);
  assert.equal(overview.measurement.total_click_events, 6);
  assert.equal(overview.measurement.real_click_events, 4);
  assert.equal(overview.revenue.available, false);
  assert.equal(overview.revenue.confirmed_sales, null);
  assert.equal(overview.revenue.confirmed_commission_eur, null);
  assert.equal(overview.traffic_vs_clicks_vs_sales.organic_visits.measurable, false);
  assert.equal(overview.click_rate_per_100_organic_visits.measurable, false);
  assert.equal(overview.click_rate_per_100_organic_visits.value_per_100_organic_visits, null);
  assert.equal(overview.organic_opportunities.data_status, 'MEASURED_GSC_QUERY_DEMAND_MAPPED_VIA_FITMENTS');
  assert.equal(overview.organic_opportunities.top_unlinked_parts[0].part_number, '11251224200');
  assert.match(overview.disclaimer, /geen verkoop/i);

  const comparable = buildAffiliateOverview(rows, {
    nowMs,
    gscPriority,
    commissionSummary: { reports_imported: 0, overall: {} },
    comparable_organic_visits: { comparable: true, visits_30d: 1000, source: 'synthetic_ga4_landing_sessions' }
  });
  assert.equal(comparable.click_rate_per_100_organic_visits.measurable, true);
  assert.equal(comparable.click_rate_per_100_organic_visits.value_per_100_organic_visits, 0.3);
});

test('beveiligd dashboard toont compact affiliate-overzicht met scheiding tussen kliks, bezoeken en verkopen', () => {
  const minimalReport = {
    generated_at: '2026-12-16T00:00:00.000Z',
    total_parts_catalog_count: 18480,
    models_with_parts: 85,
    priority_models_summary: [],
    top_20_improvement_opportunities: [],
    fs460_deep_dive: null
  };
  const overview = buildAffiliateOverview([], {
    nowMs: Date.UTC(2026, 11, 16, 12, 0, 0),
    gscPriority: null,
    commissionSummary: { reports_imported: 0, overall: {} }
  });
  const html = renderInternalQualityDashboardHtml(minimalReport, 'https://www.stihldecoder.nl', { affiliateOverview: overview });
  assert.match(html, /Affiliate-overzicht/);
  assert.match(html, /Klikken vandaag/);
  assert.match(html, /Klikken laatste 7 dagen/);
  assert.match(html, /Klikken laatste 30 dagen/);
  assert.match(html, /Amazon\.nl/);
  assert.match(html, /Amazon\.de/);
  assert.match(html, /Primair/);
  assert.match(html, /Alternatief/);
  assert.match(html, /Meest aangeklikte onderdelen/);
  assert.match(html, /Meest aangeklikte STIHL-modellen/);
  assert.match(html, /Onderdelen met GSC-zoekvraag maar zonder directe kooplink/);
  assert.match(html, /Kliks per 100 organische bezoeken/);
  assert.match(html, /Niet berekenbaar/);
  assert.match(html, /Een klik is geen verkoop/);
  assert.match(html, /Onbekend \(geen officiële verkooprapportage geïmporteerd\)/);
  assert.doesNotMatch(html, /Gegarandeerd passend|meest verkocht/i);
  assert.match(html, /Fase 6 Kwaliteitsaudit/);
  assert.match(html, /Transparante Scoremethodologie/);
  assert.match(html, /Top Verbeterkansen/);
  assert.match(html, /geen officiële STIHL-compleetheid/);

  const legacyHtml = renderInternalQualityDashboardHtml(minimalReport, 'https://www.stihldecoder.nl');
  assert.equal(legacyHtml.includes('data-affiliate-overview="phase119"'), false);
  assert.match(legacyHtml, /Fase 6 Kwaliteitsaudit/);
});

test('acquisitie-audit rapporteert nul nieuwe ASINs eerlijk en zonder verzonnen bronnen', () => {
  const doc = JSON.parse(read('output/phase119/acquisition_status.json'));
  assert.equal(doc.schema_version, 'phase119-acquisition-audit-v1');
  assert.equal(doc.acquisition_batch_executed, false);
  assert.equal(doc.acquisition_result.new_unique_asins, 0);
  assert.equal(doc.acquisition_result.new_first_buy_options, 0);
  assert.equal(doc.acquisition_result.activate_released_attempted, false);
  assert.equal(doc.archive_priority_intersection.release_eligible, 0);
  assert.equal(doc.archive_priority_intersection.priority_candidate_asin_rows, 4);
  assert.deepEqual(doc.archive_priority_intersection.by_evidence_status, { NEEDS_EVIDENCE: 3, REJECTED: 1 });
  assert.equal(doc.gsc_priority.prioritized_buyable_overlap, 0);
  assert.equal(doc.queue.ready_for_activation, 0);
  assert.equal(doc.authorized_source_count, 1);
  assert.deepEqual(doc.authorized_sources_available, ['EVIDENCE_ARCHIVE']);
  assert.equal(doc.creators_api_terms.conditions.some(line => /10 qualifying sales in de afgelopen 30 dagen/.test(line)), true);
  assert.equal(doc.sources.find(source => source.id === 'CREATORS_API').reason, 'MISSING_ENV');
});

test('trackingcontracten, templates en releasegrenzen blijven intact', () => {
  const serverSource = read('server.js');
  assert.match(serverSource, /placement = data\.placement/);
  assert.match(serverSource, /normalizeAffiliateClickFields/);
  assert.match(serverSource, /affiliate_overview/);
  assert.match(serverSource, /offer_id: normalizedClick\.offer_id/);
  assert.match(serverSource, /placement: normalizedClick\.placement/);
  assert.match(serverSource, /product_class: normalizedClick\.product_class/);
  assert.match(serverSource, /page_type: normalizedClick\.page_type/);

  const analyticsTracker = read('src/components/AnalyticsTracker.js');
  for (const key of ['offer_id', 'product_class', 'page_type']) {
    assert.match(analyticsTracker, new RegExp(`'${key}'`));
  }
  const siteAnalytics = read('src/components/SiteAnalytics.js');
  assert.match(siteAnalytics, /window\.stihlAffiliateClickFields/);
  assert.match(siteAnalytics, /window\.stihlAffiliateEventParams/);
  assert.match(siteAnalytics, /window\.handleAffiliateClick = function handleAffiliateClick/);
  assert.match(siteAnalytics, /sendBeacon\('\/api\/affiliate\/track'/);
  assert.match(siteAnalytics, /getConsent\(\) !== 'granted'\) return/);

  const partDetail = read('src/components/PartDetailPageTemplate.js');
  assert.match(partDetail, /placement:'part_detail_search'/);
  assert.match(partDetail, /verified_product_card_de/);
  assert.match(partDetail, /offer_id: offerId/);
  const modelParts = read('src/components/ModelPartsPageTemplate.js');
  assert.match(modelParts, /placement: 'model_parts_table'/);
  assert.match(modelParts, /pageType: 'search'/);
  const guide = read('src/components/GuidePageTemplate.js');
  assert.match(guide, /placement: 'guide_content'/);
  assert.match(guide, /page_type: 'repair'/);

  assert.equal(RELEASED_ACTIVATION_MAX, 15);
  assert.equal(EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE, 'AMAZON_LISTING_COMPATIBLE');
});
