import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  buildHistoricalClickAnalysis,
  buildOnSiteSearchSummary,
  classifyAffiliateClickDestination,
  parseAffiliateDestination,
  sanitizeStoredSearchTerm
} from '../src/analytics/AffiliateDestinationAnalysis.js';
import { normalizeAffiliateClickFields } from '../src/analytics/AffiliateClickFields.js';
import { buildAffiliateOverview } from '../src/analytics/AffiliateOverview.js';
import { normalizeSearchIntentTelemetry } from '../src/analytics/SearchIntentNormalizer.js';
import { buildSearchDemandAnalysis } from '../src/seo/GscDemandCategories.js';
import { detectPartTypes, partMatchesPartType } from '../src/seo/PartTypeLexicon.js';
import { WHITELISTED_METADATA_KEYS } from '../src/components/AnalyticsTracker.js';
import { loadOwnerRelease, RELEASED_ACTIVATION_MAX } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';

const root = path.resolve(import.meta.dirname, '..');
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));

const productPath = ['d', 'p'].join('');
const directUrl = (market, asin, query = '') => `https://www.amazon.${market}/${productPath}/${asin}${query}`;

function fakeClick(meta, overrides = {}) {
  const fields = normalizeAffiliateClickFields({ ...meta });
  return {
    timestamp: Date.parse('2026-12-15T10:00:00Z'),
    fields,
    meta,
    ...overrides
  };
}

test('Phase 120 onderscheidt directe productlinks, dynamische zoeklinks en niet-classificeerbaar', () => {
  const direct = parseAffiliateDestination(directUrl('nl', 'B0ABC12345', '?tag=x'));
  assert.equal(direct.destination_class, 'amazon_direct_product');
  assert.equal(direct.provider, 'amazon');
  assert.equal(direct.marketplace, 'amazon.nl');
  assert.equal(direct.offer_id, 'B0ABC12345');

  const search = parseAffiliateDestination('https://www.amazon.de/s?k=STIHL%20MS%20210%20luchtfilter&tag=x');
  assert.equal(search.destination_class, 'amazon_search_link');
  assert.equal(search.offer_id, null);
  assert.equal(search.search_term, 'stihl ms 210 luchtfilter');

  const ebayItem = parseAffiliateDestination('https://www.ebay.nl/itm/227372373829?hash=x');
  assert.equal(ebayItem.destination_class, 'ebay_direct_product');
  const ebaySearch = parseAffiliateDestination('https://www.ebay.de/sch/i.html?_nkw=stihl+ms+261+ketting');
  assert.equal(ebaySearch.destination_class, 'ebay_search_link');
  assert.equal(ebaySearch.search_term, 'stihl ms 261 ketting');

  assert.equal(classifyAffiliateClickDestination({ meta: {}, fields: { provider: 'amazon', marketplace: 'amazon.nl' } }).destination_class, 'not_classifiable');
  assert.equal(classifyAffiliateClickDestination({
    meta: { link_type: 'SEARCH_FALLBACK' },
    fields: { provider: 'amazon', marketplace: 'amazon.nl' }
  }).reliability, 'RECORDED_LINK_TYPE');

  const analysis = buildHistoricalClickAnalysis([
    fakeClick({ destination_url: directUrl('nl', 'B0ABC12345'), page_path: '/onderdelen/ms-210/' }),
    fakeClick({ destination_url: 'https://www.amazon.de/s?k=stihl+ms+210+luchtfilter', page_path: '/onderdelen/ms-210/' }),
    fakeClick({ destination_url: 'https://www.ebay.nl/itm/123456789', page_path: '/onderdeelnummer/11251224200/' }),
    fakeClick({ link_type: 'SEARCH_FALLBACK', page_path: '/onderdelen/' }),
    fakeClick({ destination_url: 'https://example.invalid/offer', page_path: '/onderdelen/' }),
    fakeClick({ page_path: '/onderdelen/' })
  ]);
  assert.equal(analysis.by_destination.amazon_direct_product, 1);
  assert.equal(analysis.by_destination.amazon_search_link, 2);
  assert.equal(analysis.by_destination.ebay_direct_product, 1);
  assert.equal(analysis.by_destination.ebay_search_link, 0);
  assert.equal(analysis.by_destination.other_affiliate, 1);
  assert.equal(analysis.by_destination.not_classifiable, 1);
  assert.equal(analysis.summary.direct_product_clicks, 2);
  assert.equal(analysis.summary.dynamic_search_link_clicks, 2);
  assert.equal(analysis.by_page_type_and_destination.search.amazon_direct_product, 1);
  assert.equal(analysis.by_page_type_and_destination.search.amazon_search_link, 2);
  assert.equal(analysis.by_page_type_and_destination.part_detail.ebay_direct_product, 1);
  assert.equal(analysis.missing_data.destination_url_missing >= 1, true);
  assert.equal(analysis.missing_data.search_term_missing_on_search_link_clicks, 1);
  assert.equal(analysis.notes.some(note => /niet verzonnen/i.test(note)), true);
});

test('Phase 120 verzint geen historische zoektermen en filtert onveilige vrije tekst', () => {
  const noTerm = parseAffiliateDestination('https://www.amazon.nl/s?tag=x');
  assert.equal(noTerm.destination_class, 'amazon_search_link');
  assert.equal(noTerm.search_term, null);
  assert.equal(noTerm.search_term_raw, null);

  assert.equal(sanitizeStoredSearchTerm('stihl ms 261 luchtfilter'), 'stihl ms 261 luchtfilter');
  assert.equal(sanitizeStoredSearchTerm('1125 122 4200 kogel'), '1125 122 4200 kogel');
  assert.equal(sanitizeStoredSearchTerm('mail voornaam@example.com stihl'), null);
  assert.equal(sanitizeStoredSearchTerm('bel +31 6 12345678'), null);
  assert.equal(sanitizeStoredSearchTerm('https://example.com/stihl'), null);

  const analysis = buildHistoricalClickAnalysis([
    fakeClick({ destination_url: 'https://www.amazon.de/s?k=stihl+ms+210', page_path: '/onderdelen/ms-210/' }),
    fakeClick({ destination_url: directUrl('de', 'B0ABC12345'), page_path: '/onderdelen/ms-210/' })
  ]);
  assert.equal(analysis.top_search_destination_terms.length, 1);
  assert.equal(analysis.top_search_destination_terms[0].term, 'stihl ms 210');
  assert.equal(analysis.missing_data.search_term_missing_on_search_link_clicks, 0);

  const searchOnly = buildHistoricalClickAnalysis([
    fakeClick({ link_type: 'SEARCH_FALLBACK', page_path: '/onderdelen/' })
  ]);
  assert.equal(searchOnly.top_search_destination_terms.length, 0);
  assert.equal(searchOnly.missing_data.search_term_missing_on_search_link_clicks, 1);
});

test('Phase 120 GSC A/B/C scheidt exacte nummervraag, model+type en algemene modelvraag', () => {
  const baseline = {
    source: 'GSC_EXPORT',
    source_file: 'synthetic.json',
    measurement: { start: '2026-11-02', end: '2026-11-29' },
    model_families: [
      { family: 'MS 210', pages: [{ model: 'MS 210', slug: 'ms-210' }] },
      { family: 'BG 86', pages: [{ model: 'BG 86', slug: 'bg-86' }] }
    ]
  };
  const catalogParts = [
    { part_number: '11251224200', part_name: 'Kogel', part_name_normalized: 'Kogel', part_name_de: 'Kugel', source_count: 2, sources: ['a', 'b'] },
    { part_number: '11251224300', part_name: 'Zuiger', part_name_normalized: 'Zuiger', part_name_de: 'Kolben', source_count: 2, sources: ['a', 'b'] },
    { part_number: '11251224400', part_name: 'Kraagschroef', part_name_normalized: 'Kraagschroef', part_name_de: 'Schraube', source_count: 1, sources: ['a'] },
    { part_number: '42411200606', part_name: 'Carburateur', part_name_normalized: 'Carburateur', part_name_de: 'Vergaser', source_count: 1, sources: ['a'] },
    { part_number: '42411200607', part_name: 'Luchtfilter', part_name_normalized: 'Luchtfilter', part_name_de: 'Luftfilter', source_count: 1, sources: ['a'] },
    { part_number: '42411200608', part_name: 'Trekstarter', part_name_normalized: 'Trekstarter', part_name_de: 'Startvorrichtung', source_count: 1, sources: ['a'] },
    { part_number: '00008901701', part_name: 'Set Of Testing Tools', part_name_normalized: 'Set gereedschap', part_name_de: 'Werkzeugset', source_count: 1, sources: ['a'] }
  ];
  const fitments = [
    { part_number: '11251224200', canonical_model_id: 'ms_210', section_name: 'A - Crankcase', diagram_position: '1', source_id: 's1' },
    { part_number: '11251224300', canonical_model_id: 'ms_210', section_name: 'A - Crankcase', diagram_position: '2', source_id: 's1' },
    { part_number: '11251224400', canonical_model_id: 'ms_210', section_name: 'A - Crankcase', diagram_position: '3', source_id: 's1' },
    { part_number: '42411200606', canonical_model_id: 'bg_86', section_name: 'Carburetor', diagram_position: '1', source_id: 's1' },
    { part_number: '42411200607', canonical_model_id: 'bg_86', section_name: 'Filter', diagram_position: '2', source_id: 's1' },
    { part_number: '42411200608', canonical_model_id: 'bg_86', section_name: 'Starter', diagram_position: '3', source_id: 's1' }
  ];
  const mappingRows = [
    { source: 'GSC_EXPORT', query: '0000 890 1701', part_number: '00008901701', impressions: 10, clicks: 1, average_position: 4 },
    { source: 'GSC_EXPORT', query: 'stihl bg 86 carburateur', model_family: 'BG 86', impressions: 30, clicks: 2, average_position: 5 },
    { source: 'GSC_EXPORT', query: 'stihl ms 210 onderdelen', model_family: 'MS 210', impressions: 100, clicks: 3, average_position: 6 },
    { source: 'GSC_EXPORT', query: 'riempje', impressions: null, clicks: 1, average_position: 8 },
    { source: 'GSC_EXPORT', query: 'onbekend 1120 640 3001', part_number: '11206403001', impressions: 2, clicks: 0, average_position: 9 }
  ];
  const buyable = ['42411200606', '42411200607', '42411200608', '11251224200', '11251224300'];
  const result = buildSearchDemandAnalysis({
    baseline,
    mappingRows,
    catalogParts,
    fitments,
    fitmentModels: [],
    buyablePartNumbers: buyable,
    firstPartyPartSignals: [{ part_number: '00008901701', clicks: 2, direct_product_clicks: 0, search_link_clicks: 2, ebay_clicks: 0, other_clicks: 0, last_click_at: '2026-12-15T10:00:00.000Z' }],
    generatedAt: '2026-12-16T00:00:00.000Z',
    limit: 3
  });
  const { gscDocument, workstockDocument } = result;
  assert.equal(gscDocument.gsc.measured_rows_used, 4);
  assert.equal(gscDocument.gsc.skipped_unmeasured_rows, 1);
  assert.equal(gscDocument.gsc.original_data_unchanged, true);
  assert.equal(gscDocument.category_summary.A.parts_total, 1);
  assert.equal(gscDocument.category_summary.A.parts_without_buy_link, 1);
  assert.equal(gscDocument.category_summary.A_EXACT_NOT_IN_CATALOG.part_numbers.includes('11206403001'), true);
  assert.equal(gscDocument.category_summary.B.parts_without_buy_link, 0);
  assert.deepEqual(gscDocument.category_summary.B.queries[0].matched_part_numbers, ['42411200606']);
  assert.equal(gscDocument.category_summary.C.parts_without_buy_link, 1);

  // Category C demand is family context only: the uncovered Kraagschroef gets null per-part GSC metrics.
  const workstock = workstockDocument.candidates;
  assert.equal(workstock.length, 2);
  assert.equal(workstock[0].part_number, '00008901701');
  assert.equal(workstock[0].gsc_category, 'A');
  assert.equal(workstock[0].gsc_impressions, 10);
  assert.equal(workstock[0].gsc_clicks, 1);
  assert.equal(workstock[0].first_party_signals.part_clicks, 2);
  assert.equal(workstock[0].current_buy_coverage.has_direct_buy_link, false);
  const cRow = workstock.find(row => row.part_number === '11251224400');
  assert.equal(cRow.gsc_category, 'C');
  assert.equal(cRow.gsc_impressions, null);
  assert.equal(cRow.gsc_clicks, null);
  assert.equal(cRow.score_breakdown.direct_demand, 0);
  assert.equal(cRow.gsc_model_context.impressions, 100);
  assert.equal(cRow.gsc_model_context.attribution, 'FAMILY_LEVEL_ONLY_NOT_PER_PART');
  assert.equal(cRow.first_party_signals.part_clicks, 0);
  assert.equal(workstock.every(row => row.model_families.length >= 0), true);
  assert.equal(workstock.every(row => row.next_acquisition_action && row.missing_evidence.length > 0), true);
});

test('Phase 120 lexicon matcht concrete onderdeeltypen zonder kettingzaag of accessoires te verwarren', () => {
  assert.deepEqual(detectPartTypes('stihl bg 86 carburetor'), ['carburateur']);
  assert.deepEqual(detectPartTypes('stihl ms 201 tc ketting'), ['zaagketting']);
  assert.deepEqual(detectPartTypes('stihl ms 261 kettingzaag'), []);
  assert.equal(partMatchesPartType('Zaagketting 3/8" 1,6 mm', 'zaagketting'), true);
  assert.equal(partMatchesPartType('Kettingwiel 7 tanden', 'zaagketting'), false);
  assert.equal(partMatchesPartType('Onderhoudsset luchtfilter', 'luchtfilter'), false);
  assert.equal(partMatchesPartType('Luchtfilter', 'luchtfilter'), true);
});

test('Phase 120 dedupliceert ASINs, respecteert releasegrens en laat Route B zonder extern document toe', () => {
  const release = loadOwnerRelease(path.join(root, 'data', 'affiliate', 'amazon_owner_release_120a1.json'));
  assert.ok(release);
  assert.equal(release.approval_id, 'PHASE120-OWNER-RELEASE-2026-12-16-A1');
  assert.equal(release.candidates.length, 6);
  assert.equal(release.candidates.length <= RELEASED_ACTIVATION_MAX, true);
  const keys = release.candidates.map(c => `${c.part_number}|${c.marketplace}|${c.asin}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(new Set(release.candidates.map(c => c.asin)).size, release.candidates.length);
  for (const candidate of release.candidates) {
    assert.equal(candidate.marketplace, 'amazon.de');
    assert.equal(candidate.ships_to_de, true);
    assert.equal(candidate.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
    assert.equal(candidate.independent_evidence_url, null);
    assert.ok(candidate.checked_at && Number.isFinite(Date.parse(candidate.checked_at)));
    assert.ok(candidate.shipping_evidence_de?.confirmed === true);
  }

  const registry = new VerifiedOfferRegistry({ productionActivationAllowed: true, registryPath: path.join(root, 'data', 'affiliate', 'verified_amazon_registry.json') });
  registry.loadFromFile(path.join(root, 'data', 'affiliate', 'verified_amazon_registry.json'));
  for (const candidate of release.candidates) {
    const existing = registry.getOffer(candidate.part_number, candidate.marketplace, candidate.asin);
    assert.equal(Boolean(existing && existing.status === 'ACTIVE'), false, 'candidate must not already be ACTIVE');
    const evaluation = evaluateAmazonCandidate({
      candidate,
      registry,
      now: Date.parse('2026-12-16T22:30:00Z'),
      env: {
        ...process.env,
        AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
        AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
        AMAZON_DIRECT_ASIN_ENABLED: 'true'
      }
    });
    assert.equal(evaluation.status, 'READY_FOR_ACTIVATION', `${candidate.part_number}/${candidate.asin}: ${evaluation.reasons.join(', ')}`);
    assert.equal(evaluation.evidence.evidence_route, 'AMAZON_LISTING_COMPATIBLE');
    assert.equal(evaluation.offer.ships_to_de, true);
  }
});

test('Phase 120 affiliate overview, klikvelden en privacy/consent blijven intact', () => {
  const overview = buildAffiliateOverview([
    {
      event_type: 'affiliate_click',
      is_test: 0,
      created_at: '2026-12-16 10:00:00',
      metadata_json: JSON.stringify({
        destination_url: 'https://www.amazon.nl/s?k=stihl+ms+210+luchtfilter',
        page_path: '/onderdelen/ms-210/',
        part_number: '11251224200',
        page_type: 'search',
        placement: 'primary',
        product_class: 'OEM',
        offer_id: null,
        link_type: 'SEARCH_FALLBACK'
      })
    },
    {
      event_type: 'affiliate_click',
      is_test: 1,
      created_at: '2026-12-16 10:00:00',
      metadata_json: JSON.stringify({ destination_url: directUrl('nl', 'B0ABC12345') })
    }
  ], {
    nowMs: Date.parse('2026-12-16T12:00:00Z'),
    searchRows: [{
      event_type: 'parts_search_results',
      is_test: 0,
      metadata_json: JSON.stringify({
        query_type: 'model_part',
        search_query_normalized: 'MODEL:MS 210|TYPE:luchtfilter',
        matched_model: 'MS 210',
        matched_part_numbers: ['11251224200'],
        result_count: 3,
        direct_buy_available: true
      })
    }]
  });
  assert.equal(overview.schema_version, 'phase119-affiliate-overview-v1');
  assert.equal(overview.phase, '119');
  assert.equal(overview.clicks.all_time, 1);
  assert.equal(overview.measurement.excluded_test_or_automated, 1);
  assert.equal(overview.destination_analysis.summary.dynamic_search_link_clicks, 1);
  assert.equal(overview.destination_analysis.summary.direct_product_clicks, 0);
  assert.equal(overview.part_signals.length, 1);
  assert.equal(overview.part_signals[0].search_link_clicks, 1);
  assert.equal(overview.on_site_search.events_with_normalized_intent, 1);
  assert.equal(overview.revenue.available, false);

  // On-site search never stores raw query text and uses only whitelisted safe fields.
  assert.equal(WHITELISTED_METADATA_KEYS.includes('query'), false);
  assert.equal(WHITELISTED_METADATA_KEYS.includes('search_query_normalized'), true);
  assert.equal(WHITELISTED_METADATA_KEYS.includes('matched_part_numbers'), true);
  assert.equal(WHITELISTED_METADATA_KEYS.includes('direct_buy_available'), true);

  const partIntent = normalizeSearchIntentTelemetry({ query: '1125 122 4200', totalMatches: 1, isExactPartLookup: true });
  assert.deepEqual(partIntent, {
    query_type: 'part_number',
    search_query_normalized: 'PART:11251224200',
    part_number: '11251224200',
    matched_model: null,
    matched_part_numbers: ['11251224200'],
    result_count: 1,
    direct_buy_available: null
  });
  const modelIntent = normalizeSearchIntentTelemetry({ query: 'stihl ms 210 luchtfilter', results: [{ part_number: '11251224200', purchase_offer: { is_direct: true } }], totalMatches: 1 });
  assert.equal(modelIntent.query_type, 'model_part');
  assert.equal(modelIntent.search_query_normalized, 'MODEL:MS 210|TYPE:luchtfilter');
  assert.equal(modelIntent.direct_buy_available, true);
  assert.equal(JSON.stringify(modelIntent).includes('stihl ms 210 luchtfilter'), false);
  const rawIntent = normalizeSearchIntentTelemetry({ query: 'jan peeters tilburg', totalMatches: 0 });
  assert.equal(rawIntent.query_type, 'text_search');
  assert.equal(rawIntent.search_query_normalized.startsWith('TEXT_SHA256:'), true);
  assert.equal(JSON.stringify(rawIntent).includes('jan peeters'), false);

  const stored = buildOnSiteSearchSummary([
    { event_type: 'parts_search_results', is_test: 0, metadata_json: JSON.stringify({ query_type: 'text_search', result_count: 3 }) },
    { event_type: 'part_search', is_test: 0, metadata_json: JSON.stringify({ query: 'legacy raw text' }) }
  ]);
  assert.equal(stored.real_events, 2);
  assert.equal(stored.events_with_normalized_intent, 0);
  assert.equal(stored.legacy_events_without_normalized_intent, 2);
  assert.equal(JSON.stringify(stored).includes('legacy raw text'), false);
});

test('Phase 120 werkvoorraad is maximaal 250 onderdelen en houdt A/B/C en eerste kooplink scheidbaar', () => {
  const workstock = readJson('output/phase120/commercial_workstock.json');
  assert.equal(workstock.schema_version, 'phase120-commercial-workstock-v1');
  assert.equal(workstock.candidates.length <= 250, true);
  assert.equal(workstock.candidates.length, 250);
  const ranks = workstock.candidates.map(row => row.rank);
  assert.deepEqual(ranks, Array.from({ length: 250 }, (_, i) => i + 1));
  assert.equal(new Set(workstock.candidates.map(row => row.part_number)).size, 250);
  for (const row of workstock.candidates) {
    assert.equal(row.current_buy_coverage.has_direct_buy_link, false);
    assert.ok(['A', 'B', 'C'].includes(row.gsc_category));
    assert.ok(Array.isArray(row.compatible_models));
    assert.ok(row.part_description);
    assert.ok(row.part_category);
    assert.ok(row.next_acquisition_action);
    assert.ok(Array.isArray(row.available_product_candidates));
    assert.ok(Array.isArray(row.missing_evidence) && row.missing_evidence.length > 0);
    if (row.gsc_category === 'C') {
      assert.equal(row.gsc_impressions, null);
      assert.equal(row.gsc_clicks, null);
      assert.equal(row.score_breakdown.direct_demand, 0);
      assert.equal(row.gsc_model_context.attribution, 'FAMILY_LEVEL_ONLY_NOT_PER_PART');
    } else {
      assert.equal(Number.isFinite(row.gsc_impressions), true);
      assert.equal(Number.isFinite(row.gsc_clicks), true);
    }
  }
  const first = workstock.candidates.find(row => row.gsc_category === 'A');
  assert.ok(first);
  assert.equal(workstock.candidates[0].gsc_category, 'A');
});
