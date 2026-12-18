/**
 * tests/phase126_dual_market_growth.test.js
 *
 * Phase 126 — Complete Wave 5 & Dual-Market Growth.
 * Covers:
 *  - real quota below the 120 reserve -> 0 live Browse calls;
 *  - 162 open checkpoints preserved as PENDING_QUOTA, 585 completed skipped;
 *  - offline evidence reuse (0 ACCEPT, 0 calls) and P0/P1/P2 priority state;
 *  - exact matching, conflicting MPN, product type, kits/multipacks, separate
 *    NL/DE shipping proof and affiliate campaign;
 *  - add-only import (0 changes), retained ACTIVE offers and no duplicates;
 *  - NL/DE publication, market badges and search fallbacks;
 *  - Amazon authorized-source check unchanged (3,600 / 2,180);
 *  - production snapshot unchanged (7,775 combined) with 0 growth.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  loadEbayOfferStore,
  loadEbayStoreSummary,
  ebayOfferKey
} from '../src/affiliate/EbayOfferStore.js';
import { selectPublishableEbayOffer } from '../src/affiliate/EbayAffiliateProvider.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';

const root = path.resolve(import.meta.dirname, '..');
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const norm = value => String(value || '').replace(/[^0-9]/g, '');
const CAMPAIGN = '5339245312';
process.env.EBAY_ENABLED = 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
process.env.DE_INDEX_APPROVED = 'true';

const results = readJson('output/phase126/phase126_results.json');
const quotaGate = readJson('output/phase126/quota_gate.json');
const checkpointIndex = readJson('output/phase126/checkpoint_index.json');
const offlineReview = readJson('output/phase126/offline_review.json');
const liveSummary = readJson('output/phase126/live/acquisition_summary.json');
const importReceipt = readJson('output/phase126/live/ebay_import_receipt.json');
const productionChecks = readJson('output/phase126/live/production_checks.json');
const coverageBaseline = readJson('output/phase126/coverage_baseline.json');
const archiveScan = readJson('output/phase126/archive_scan.json');
const amazonCheck = readJson('output/phase126/amazon_check.json');
const workstockSelection = readJson('output/phase126/new_workstock_selection.json');
const phase125Workstock = readJson('output/phase125/commercial_workstock.json');
const phase125After = readJson('output/phase125/live/checkpoint_index_after.json');

function ebayItem(overrides = {}) {
  return {
    itemId: 'v1|121000000001|0',
    title: 'STIHL 1125 120 1607 luchtfilter',
    mpn: '1125 120 1607',
    brand: 'STIHL',
    seller: { username: 'phase126_seller' },
    price: { value: '12.50', currency: 'EUR' },
    shippingOptions: [{ shippingCost: { value: '0.00', currency: 'EUR' }, shipToLocations: ['NL'] }],
    itemAffiliateWebUrl: `https://www.ebay.nl/itm/121000000001?campid=${CAMPAIGN}`,
    condition: 'NEW',
    marketplace: 'EBAY_NL',
    ...overrides
  };
}

test('Phase 126 — 1. live quota is below the 120 reserve and 0 Browse calls were made', () => {
  assert.equal(results.status, 'BLOCKED_BY_BROWSE_QUOTA_BELOW_SAFETY_RESERVE');
  assert.equal(quotaGate.browse_search.limit, 5000);
  assert.equal(quotaGate.browse_search.count, 4900);
  assert.equal(quotaGate.browse_search.remaining, 100);
  assert.ok(quotaGate.browse_search.remaining < quotaGate.safety_reserve_calls);
  assert.equal(quotaGate.safety_reserve_calls, 120);
  assert.equal(quotaGate.usable_search_budget, 0);
  assert.equal(quotaGate.live_search_allowed, false);
  assert.equal(quotaGate.decision, 'NO_LIVE_SEARCH_QUOTA_BELOW_RESERVE');
  assert.equal(quotaGate.http_429_observed, false);
  assert.equal(quotaGate.blocked, false);
  assert.equal(quotaGate.reset_is_not_evidence, true);
  assert.equal(quotaGate.browse_search.reset, '2026-12-18T08:00:00.000Z');
  assert.deepEqual(quotaGate.marketplaces, ['EBAY_NL', 'EBAY_DE']);
  assert.equal(quotaGate.campaign_id, CAMPAIGN);
  assert.equal(quotaGate.browse_calls_made_for_acquisition, 0);

  assert.equal(liveSummary.total_calls_this_run, 0);
  assert.deepEqual(liveSummary.calls_this_run, { search: 0, get_item: 0, get_items: 0 });
  assert.equal(liveSummary.batches_completed, 0);
  assert.equal(liveSummary.parts_researched_live, 0);
  assert.equal(liveSummary.stopped_reason, 'QUOTA_BELOW_RESERVE');
  assert.equal(results.live_acquisition.browse_api_calls_used, 0);
  assert.equal(results.quota.reserve_respected, true);
});

test('Phase 126 — 2. 162 open checkpoints are preserved and 585 completed ones are not repeated', () => {
  assert.equal(checkpointIndex.phase125_completed_live_checkpoints, 585);
  assert.equal(checkpointIndex.phase125_completed_checkpoints_skipped, 585);
  assert.equal(checkpointIndex.phase125_open_checkpoints_loaded, 162);
  assert.equal(checkpointIndex.checkpoints_resumed_live, 0);
  assert.equal(checkpointIndex.checkpoints_completed_this_phase, 0);
  assert.equal(checkpointIndex.remaining_open_checkpoints, 162);
  assert.equal(checkpointIndex.blocked_by_quota, 162);
  assert.deepEqual(checkpointIndex.open_by_group, { P1: 162 });
  assert.deepEqual(checkpointIndex.open_target_counts, { 'EBAY_NL:DE': 162, 'EBAY_DE:DE': 162 });
  assert.equal(checkpointIndex.open_query_count, 324);
  assert.equal(checkpointIndex.open_parts.length, 162);
  assert.equal(new Set(checkpointIndex.open_parts).size, 162);
  assert.deepEqual(new Set(checkpointIndex.open_parts), new Set(phase125After.remaining_pending_parts));

  const completedLiveFiles = fs.readdirSync(path.join(root, 'output/phase125/live/checkpoints'))
    .filter(name => name.endsWith('.json'));
  const completedParts = completedLiveFiles.map(name => norm(name.replace(/\.json$/, '')));
  assert.equal(completedParts.length, 585);
  assert.equal(completedParts.filter(part => checkpointIndex.open_parts.includes(part)).length, 0,
    'a completed Phase 125 part is never in the open Phase 126 set');
  assert.equal(checkpointIndex.skipped_completed_checkpoints.rerun_api_calls, 0);

  const phase126Files = fs.readdirSync(path.join(root, 'output/phase126/checkpoints'))
    .filter(name => name.endsWith('.json'));
  assert.equal(phase126Files.length, 162);
  const phase126Names = new Set(phase126Files.map(name => norm(name.replace(/\.json$/, ''))));
  assert.equal(phase126Names.has(completedParts[0]), false, 'no new checkpoint for an already completed part');
  for (const part of checkpointIndex.open_parts) {
    const cp = readJson(`output/phase126/checkpoints/${part}.json`);
    assert.equal(cp.part_number, part);
    assert.equal(cp.status, 'PENDING_QUOTA');
    assert.equal(cp.complete, false);
    assert.equal(cp.phase126.blocked_reason, 'QUOTA_BELOW_RESERVE');
    assert.equal(cp.phase126.quota_remaining_at_block, 100);
    assert.equal(cp.phase126.api_calls_this_phase, 0);
    assert.deepEqual(Object.keys(cp.marketplaces).sort(), ['EBAY_DE:DE', 'EBAY_NL:DE']);
    for (const state of Object.values(cp.marketplaces)) {
      assert.ok(state.planned_queries.some(query => query.status === 'OPEN'));
      assert.equal(state.api_calls, 0);
    }
  }
});

test('Phase 126 — 3. stored offline evidence stays REVIEW/NEEDS_EVIDENCE and priorities are respected', () => {
  assert.equal(offlineReview.network_calls, 0);
  assert.equal(offlineReview.candidates_evaluated, 21);
  assert.equal(offlineReview.parts_with_candidates, 9);
  assert.deepEqual(offlineReview.source_counts, {
    stored_needs_evidence_candidates: 17,
    additional_evidence_registry_item_details: 4
  });
  assert.deepEqual(offlineReview.decisions, { REVIEW: 21 });
  assert.deepEqual(offlineReview.classifications, { NEEDS_EVIDENCE: 21 });
  assert.equal(offlineReview.accepted, 0);
  assert.equal(offlineReview.accepted_candidates.length, 0);
  assert.equal(offlineReview.candidates_remaining_needs_evidence, 21);
  assert.equal(offlineReview.candidates_rejected, 0);
  assert.ok(offlineReview.per_candidate.every(row => row.network_calls === 0));
  assert.ok(offlineReview.per_candidate.every(row => row.classification === 'NEEDS_EVIDENCE'));
  assert.ok(offlineReview.per_candidate.some(row => (row.evidence_gaps || []).includes('SHIPPING_TO_DE')));
  assert.equal(results.offline_review.needs_evidence_to_accept, 0);
  assert.equal(results.offline_review.accepted_ebay_nl, 0);
  assert.equal(results.offline_review.accepted_ebay_de, 0);

  // P0 = neither country, P1 = NL only (missing DE), P2 = DE only (missing NL).
  assert.equal(phase125Workstock.summary.workstock_count, 750);
  assert.equal(phase125Workstock.summary.groups_selected.P0, 500);
  assert.equal(phase125Workstock.summary.groups_selected.P1, 250);
  assert.equal(phase125Workstock.summary.groups_selected.P2, 0);
  const p0 = phase125Workstock.candidates.find(row => row.phase125_priority === 'P0');
  const p1 = phase125Workstock.candidates.find(row => row.phase125_priority === 'P1');
  assert.equal(p0.current_buy_coverage.nl_buyable, false);
  assert.equal(p0.current_buy_coverage.de_buyable, false);
  assert.deepEqual(p0.missing_delivery_countries, ['NL', 'DE']);
  assert.equal(p1.current_buy_coverage.nl_buyable, true);
  assert.equal(p1.current_buy_coverage.de_buyable, false);
  assert.deepEqual(p1.missing_delivery_countries, ['DE']);
  assert.ok(checkpointIndex.open_parts.every(part => {
    const row = phase125Workstock.candidates.find(item => item.part_number === part);
    return row && row.phase125_priority === 'P1' && row.current_buy_coverage.nl_buyable === true && row.current_buy_coverage.de_buyable === false;
  }));

  assert.equal(workstockSelection.status, 'SELECTION_SKIPPED_INSUFFICIENT_API_CAPACITY');
  assert.equal(workstockSelection.selected, 0);
  assert.deepEqual(workstockSelection.selected_by_priority, { P0: 0, P1: 0, P2: 0 });
  assert.deepEqual(workstockSelection.priority_target, { P0: 0.60, P1: 0.25, P2: 0.15 });
  assert.equal(workstockSelection.exclusions.excluded_phase121_to_phase125_total, 2150);
  assert.equal(results.new_workstock.selected, 0);
});

test('Phase 126 — 4. matching, MPN conflicts, product type, kits/multipacks and separate NL/DE proof', () => {
  const engine = new EbayHighVolumeEngine({ apiClient: {}, marketplaces: ['EBAY_NL'], vendors: ['ALL'] });
  const classification = { type: 'air_filter', models: [], validatedGtins: [] };
  const exact = engine.evaluateOffer(ebayItem(), '11251201607', classification);
  assert.equal(exact.decision, 'ACCEPT', exact.reason_codes.join('; '));
  assert.equal(exact.match_type, 'EXACT_MPN');
  assert.equal(exact.offer.ships_to_nl, true);
  assert.equal(exact.offer.shipping_status, 'SHIPS_TO_NL_CONFIRMED');
  assert.equal(exact.offer.evidence.affiliate.campaign_id, CAMPAIGN);

  const wrongPart = engine.evaluateOffer(ebayItem({ title: 'STIHL 1125 120 1608 luchtfilter', mpn: '1125 120 1608' }), '11251201607', classification);
  assert.equal(wrongPart.decision, 'REJECT');
  assert.ok(wrongPart.reason_codes.includes('PART_NUMBER_MISMATCH'));
  const wrongCategory = engine.evaluateOffer(ebayItem({ title: 'STIHL 1125 120 1607 Vergaser' }), '11251201607', classification);
  assert.equal(wrongCategory.decision, 'REJECT');
  assert.ok(wrongCategory.reason_codes.includes('PRODUCT_TYPE_CONFLICT'));
  const conflictingMpn = engine.evaluateOffer(ebayItem({ mpn: '1125 120 1608' }), '11251201607', classification);
  assert.equal(conflictingMpn.decision, 'REJECT');
  assert.ok(conflictingMpn.reason_codes.includes('CONFLICTING_MPN'));
  const kit = engine.evaluateOffer(ebayItem({ title: 'STIHL 1125 120 1607 luchtfilter set met bougie' }), '11251201607', classification);
  assert.equal(kit.decision, 'REJECT');
  assert.ok(kit.reason_codes.includes('BUNDLE_OR_KIT'));
  const multipack = engine.evaluateOffer(ebayItem({ title: 'STIHL 1125 120 1607 luchtfilter 2er Set Multipack' }), '11251201607', classification);
  assert.ok(['REVIEW', 'REJECT'].includes(multipack.decision), 'multipack is never silently treated as a single unit');
  assert.notEqual(multipack.decision, 'ACCEPT');
  const unknownShipping = engine.evaluateOffer(ebayItem({ shippingOptions: [] }), '11251201607', classification);
  assert.equal(unknownShipping.decision, 'REVIEW');
  assert.equal(unknownShipping.status, 'NEEDS_EVIDENCE');
  assert.ok(unknownShipping.reason_codes.includes('SHIPPING_NOT_CONFIRMED'));
  const excludedShipping = engine.evaluateOffer(ebayItem({
    shippingOptions: [{ shippingCost: { value: '5.00', currency: 'EUR' }, shipToLocations: ['DE'] }]
  }), '11251201607', classification);
  assert.equal(excludedShipping.decision, 'REJECT');
  assert.ok(excludedShipping.reason_codes.includes('SHIPPING_NOT_CONFIRMED'));
  const wrongCampaign = engine.evaluateOffer(ebayItem({ itemAffiliateWebUrl: 'https://www.ebay.nl/itm/121000000001?campid=9999999999' }), '11251201607', classification);
  assert.equal(wrongCampaign.decision, 'REJECT');
  assert.ok(wrongCampaign.reason_codes.includes('CAMPAIGN_ID_MISMATCH'));

  const deTarget = new EbayHighVolumeEngine({ apiClient: {}, marketplaces: ['EBAY_DE'], vendors: ['ALL'] });
  const deBrowseEvidence = {
    source: 'BROWSE_DELIVERY_COUNTRY_FILTER',
    delivery_country: 'DE',
    confirmed: true,
    confirmed_at: new Date().toISOString()
  };
  const deAccepted = deTarget.evaluateOffer(ebayItem({
    marketplace: 'EBAY_DE',
    itemAffiliateWebUrl: `https://www.ebay.de/itm/121000000001?mkrid=707-53477-19255-0&campid=${CAMPAIGN}`,
    shippingOptions: [{ shippingCost: { value: '0.00', currency: 'EUR' }, shipToLocations: ['DE'] }],
    shipping_evidence_de: deBrowseEvidence
  }), '11251201607', classification, { market: 'DE' });
  assert.equal(deAccepted.decision, 'ACCEPT', deAccepted.reason_codes.join('; '));
  assert.equal(deAccepted.offer.ships_to_de, true);
  assert.equal(deAccepted.offer.ships_to_nl, false);
  assert.equal(deAccepted.offer.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.ok(deAccepted.offer.affiliate_url.includes(`campid=${CAMPAIGN}`));

  const deWithoutDeProof = deTarget.evaluateOffer(ebayItem({
    marketplace: 'EBAY_DE',
    itemAffiliateWebUrl: `https://www.ebay.de/itm/121000000001?mkrid=707-53477-19255-0&campid=${CAMPAIGN}`,
    shippingOptions: [{ shippingCost: { value: '0.00', currency: 'EUR' }, shipToLocations: ['NL'] }]
  }), '11251201607', classification, { market: 'DE' });
  assert.notEqual(deWithoutDeProof.decision, 'ACCEPT', 'NL proof never becomes a DE buy link');
});

test('Phase 126 — 5. add-only import is unchanged, ACTIVE is retained and NL/DE publication stays fail-closed', async () => {
  assert.equal(importReceipt.status, 'NO_IMPORTABLE_OFFERS_QUOTA_BLOCKED');
  assert.equal(importReceipt.counts.measured_offers, 0);
  assert.equal(importReceipt.import.records_selected, 0);
  assert.equal(importReceipt.import.added, 0);
  assert.equal(importReceipt.import.updated, 0);
  assert.equal(importReceipt.import.conflicts, 0);
  assert.equal(importReceipt.import.rejected_by_gate, 0);
  assert.equal(importReceipt.import.no_changes, true);
  assert.equal(importReceipt.import.verified, true);
  assert.equal(importReceipt.archive.active_before, 11379);
  assert.equal(importReceipt.archive.active_after, 11379);
  assert.equal(importReceipt.imported.length, 0);
  assert.equal(results.import.new_active_ebay_nl, 0);
  assert.equal(results.import.new_active_ebay_de, 0);
  assert.equal(results.import.new_first_nl_buy_opportunities, 0);
  assert.equal(results.import.new_first_de_buy_opportunities, 0);
  assert.equal(results.import.new_first_combined_buy_opportunities, 0);

  const archive = loadEbayOfferStore(path.join(root, 'data/affiliate/ebay_offers.json'));
  const summary = loadEbayStoreSummary(path.join(root, 'data/affiliate/ebay_offers.json'), { includeRows: false });
  assert.equal(summary.active, 11379);
  assert.equal(summary.activeParts.size, 4336);
  assert.equal(archive.offers.length, new Set(archive.offers.map(offer => ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number))).size);
  assert.equal(archiveScan.existing_active_retention.checked, 251);
  assert.equal(archiveScan.existing_active_retention.failed, 0);
  assert.equal(archiveScan.open_checkpoint_archive_active_offers, 190);
  assert.equal(archiveScan.open_checkpoint_archive_offers_with_de_delivery_evidence, 0);
  assert.equal(productionChecks.retention.checked, 251);
  assert.equal(productionChecks.retention.failed, 0);
  assert.equal(productionChecks.archive_integrity.no_duplicate_active_records, true);
  assert.equal(productionChecks.open_checkpoint_pages.parts_checked, 162);
  assert.equal(productionChecks.open_checkpoint_pages.nl_passed, 162);
  assert.equal(productionChecks.open_checkpoint_pages.de_passed, 162);
  assert.equal(productionChecks.open_checkpoint_pages.failed, 0);

  const { renderPartDetailPageHtml } = await import('../src/components/PartDetailPageTemplate.js');
  const { renderGermanPartPage } = await import('../src/components/de/GermanPages.js');
  const nlOnly = archive.offers.find(offer => offer.part_number === '42027089502' && offer.item_id === 'v1|334810542214|0');
  assert.ok(nlOnly);
  const nlOffer = selectPublishableEbayOffer(nlOnly, '42027089502', { market: 'NL' });
  assert.ok(nlOffer);
  assert.ok(nlOffer.url.includes(`campid=${CAMPAIGN}`));
  assert.equal(selectPublishableEbayOffer(nlOnly, '42027089502', { market: 'DE' }), null);
  const renderedNl = renderPartDetailPageHtml({
    part_number: '42027089502', part_name: 'Afdichtring', fitment_count: 1, fitments: [], offers: [nlOffer]
  }, null, 'https://www.stihldecoder.nl');
  assert.equal(renderedNl.includes('Verzending NL bevestigd'), true);
  assert.equal(renderedNl.includes('ebay.de/itm/334810542214'), false);

  const deOnly = archive.offers.find(offer => offer.part_number === '11244402200' && offer.item_id === 'v1|165974090011|0');
  assert.ok(deOnly);
  const deOffer = selectPublishableEbayOffer(deOnly, '11244402200', { market: 'DE' });
  assert.ok(deOffer);
  assert.ok(deOffer.url.includes(`campid=${CAMPAIGN}`));
  assert.equal(selectPublishableEbayOffer(deOnly, '11244402200', { market: 'NL' }), null);
  const database = readJson('data/stihl_database.json');
  const renderedDe = renderGermanPartPage('11244402200', database);
  assert.equal(renderedDe.includes('165974090011'), true);
  assert.equal(renderedDe.includes(`campid=${CAMPAIGN}`), true);
  assert.equal(renderedDe.includes('Lieferung nach Deutschland bestätigt'), true);
  assert.equal(renderedDe.includes('ebay.nl/itm/165974090011'), false);
  const renderedNlOnlyOnDe = renderGermanPartPage('42027089502', database);
  assert.equal(renderedNlOnlyOnDe.includes('ebay.de/itm/334810542214'), false);
  assert.equal(renderedNlOnlyOnDe.includes('Lieferung nach Deutschland bestätigt'), false);

  const fallbackOnly = renderPartDetailPageHtml({
    part_number: '42027089502', part_name: 'Afdichtring', fitment_count: 1, fitments: [],
    offers: [{
      provider: 'ebay', marketplace: 'ebay.nl',
      url: `https://www.ebay.nl/sch/i.html?_nkw=42027089502&campid=${CAMPAIGN}`,
      match_type: 'SEARCH_LINK'
    }]
  }, null, 'https://www.stihldecoder.nl');
  assert.equal(fallbackOnly.includes('Verzending NL bevestigd'), false);
});

test('Phase 126 — 6. Amazon stays unchanged and coverage/snapshot are preserved without double counting', () => {
  assert.equal(amazonCheck.new_authorized_source_available, false);
  assert.equal(amazonCheck.open_checkpoint_parts_with_registry_offers, 20);
  assert.equal(amazonCheck.open_checkpoint_registry_offers, 29);
  assert.deepEqual(amazonCheck.open_checkpoint_registry_offers_by_marketplace, { 'amazon.de': 12, 'amazon.nl': 17 });
  assert.equal(amazonCheck.open_checkpoint_registry_offers_with_de_delivery, 0);
  assert.deepEqual(amazonCheck.open_checkpoint_production_delivery_markets, { nl: 162 });
  assert.equal(amazonCheck.owner_release_120a1_open_parts_already_processed.length, 2);
  assert.ok(amazonCheck.owner_release_120a1_open_parts_already_processed.every(row => (
    row.status === 'ALREADY_ACTIVE' && row.reasons.includes('EXISTING_ACTIVE_OFFER_KEPT') && row.activation === null
  )));
  assert.equal(amazonCheck.new_offers_activated, 0);
  assert.equal(amazonCheck.amazon_changed, false);
  assert.equal(amazonCheck.existing_active_preserved, true);
  assert.equal(amazonCheck.production_amazon_active_offers_before, 3600);
  assert.equal(amazonCheck.production_amazon_active_parts_before, 2180);

  assert.equal(coverageBaseline.snapshot_metrics.unique_parts_count, 7775);
  assert.equal(coverageBaseline.snapshot_metrics.nl_unique_parts_count, 7631);
  assert.equal(coverageBaseline.snapshot_metrics.de_unique_parts_count, 3916);
  assert.equal(coverageBaseline.snapshot_metrics.ebay_active_offers_count, 13927);
  assert.equal(coverageBaseline.snapshot_metrics.ebay_active_parts_count, 6309);
  assert.equal(coverageBaseline.snapshot_metrics.amazon_active_offers_count, 3600);
  assert.equal(coverageBaseline.snapshot_metrics.amazon_active_parts_count, 2180);
  assert.deepEqual(coverageBaseline.strict_measured, {
    nl_total: 7631,
    de_total: 3916,
    combined_total: 7775,
    both_count: 3772,
    nl_only_count: 3859,
    de_only_count: 144,
    neither_count: 10705
  });
  assert.deepEqual(results.coverage_after.strict_measured, coverageBaseline.strict_measured);
  assert.deepEqual(results.coverage_after.delta, {
    nl_total: 0,
    de_total: 0,
    combined_total: 0,
    both_count: 0,
    nl_only_count: 0,
    de_only_count: 0,
    neither_count: 0
  });
  assert.deepEqual(results.coverage_after.first_buy_opportunities, {
    nl: 0, de: 0, combined: 0, extra_active_on_buyable_parts: 0, new_unique_ebay_parts: 0
  });
  assert.equal(results.coverage_after.amazon_unchanged, true);
  assert.equal(results.baseline.production_version.commit, '76dcd369be90cf555a39a539d233f9ddf418b404');
  assert.equal(results.coverage_after.production_commit, '94dd799d154b519532ed1ae22fd12edd4debd85d');
  assert.equal(productionChecks.production_commit, '94dd799d154b519532ed1ae22fd12edd4debd85d');
  assert.equal(productionChecks.coverage_retained.no_nl_loss, true);
  assert.equal(productionChecks.coverage_retained.no_de_loss, true);
  assert.equal(productionChecks.coverage_retained.no_combined_loss, true);
  assert.equal(productionChecks.amazon_unchanged, true);
  assert.equal(productionChecks.snapshot.unique_parts_count, 7775);
  assert.equal(productionChecks.snapshot.active_offers_total, 17527);
});
