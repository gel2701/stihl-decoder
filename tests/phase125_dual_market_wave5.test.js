/**
 * tests/phase125_dual_market_wave5.test.js
 *
 * Phase 125 — eBay NL/DE Coverage Expansion, Wave 5.
 * Covers:
 *  - new 750-part workstock without repeating Phase 121-124 parts;
 *  - P0/P1/P2 priority and quota/checkpoint safety;
 *  - stored-evidence reuse and separate review-recovery stock;
 *  - exact matching, conflicting MPN, product type, kits, separate NL/DE proof;
 *  - add-only import, retained ACTIVE offers and campaign URLs;
 *  - NL-only/DE-only publication, badges and search fallbacks;
 *  - first NL/DE/combined opportunities without duplicates;
 *  - Amazon unchanged, Phase 124 reconciliation and production checks when present.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  loadEbayOfferStore,
  loadEbayStoreSummary,
  mergeEbayOfferRecord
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

const results = readJson('output/phase125/phase125_results.json');
const workstock = readJson('output/phase125/commercial_workstock.json');
const summary = readJson('output/phase125/workstock_summary.json');
const checkpointIndex = readJson('output/phase125/checkpoint_index.json');
const checkpointAfter = readJson('output/phase125/live/checkpoint_index_after.json');
const quotaGate = readJson('output/phase125/quota_gate.json');
const quotaBefore = readJson('output/phase125/quota_before.json');
const quotaAfter = readJson('output/phase125/live/quota_after.json');
const reevaluation = readJson('output/phase125/review_reevaluation.json');
const recoveryStock = readJson('output/phase125/recovery_stock.json');
const receipt = readJson('output/phase125/live/ebay_import_receipt.json');
const reconciliation = readJson('output/phase125/phase124_reconciliation.json');
const productionChecks = fs.existsSync(path.join(root, 'output/phase125/live/production_checks.json'))
  ? readJson('output/phase125/live/production_checks.json')
  : null;

function ebayItem(overrides = {}) {
  return {
    itemId: 'v1|121000000001|0',
    title: 'STIHL 1125 120 1607 luchtfilter',
    mpn: '1125 120 1607',
    brand: 'STIHL',
    seller: { username: 'phase125_seller' },
    price: { value: '12.50', currency: 'EUR' },
    shippingOptions: [{ shippingCost: { value: '0.00', currency: 'EUR' }, shipToLocations: ['NL'] }],
    itemAffiliateWebUrl: `https://www.ebay.nl/itm/121000000001?campid=${CAMPAIGN}`,
    condition: 'NEW',
    marketplace: 'EBAY_NL',
    ...overrides
  };
}

const checkpointExists = part => fs.existsSync(path.join(root, 'output/phase125/checkpoints', `${part}.json`));

test('Phase 125 — 1. new workstock excludes Phase 121-124 and uses P0/P1 priority', () => {
  assert.equal(quotaGate.browse_search.remaining, quotaBefore.search_quota.remaining);
  assert.equal(quotaGate.safety_reserve_calls, 120);
  assert.equal(quotaGate.usable_search_budget, 2380);
  assert.equal(quotaGate.live_search_allowed, true);
  assert.equal(quotaGate.decision, 'LIVE_SEARCH_ALLOWED');
  assert.equal(quotaGate.http_429_observed, false);
  assert.deepEqual(quotaGate.marketplaces, ['EBAY_NL', 'EBAY_DE']);
  assert.equal(quotaGate.campaign_id, CAMPAIGN);

  assert.equal(workstock.summary.workstock_count, 750);
  assert.equal(workstock.candidates.length, 750);
  assert.equal(workstock.summary.groups_selected.P0, 500);
  assert.equal(workstock.summary.groups_selected.P1, 250);
  assert.equal(workstock.summary.groups_selected.P2, 0);
  assert.equal(workstock.summary.eligible_parts.P2, 0);
  assert.equal(new Set(workstock.candidates.map(row => row.part_number)).size, 750);
  assert.equal(workstock.exclusions.phase121_to_phase124_parts, 1400);
  assert.equal(workstock.exclusions.canonical_parts, 18480);
  assert.equal(summary.summary.selected_with_P3_repeated_clicks, 7);
  assert.equal(summary.summary.selected_with_P4_gsc, 489);

  const phase121 = readJson('output/phase121/phase121_results.json');
  const phase122 = readJson('output/phase122/commercial_workstock.json');
  const phase123 = readJson('output/phase123/commercial_workstock.json');
  const excluded = new Set([
    ...(phase121.parts || []).map(row => norm(row.part_number)),
    ...phase122.candidates.map(row => norm(row.part_number)),
    ...phase123.candidates.map(row => norm(row.part_number))
  ]);
  assert.equal(excluded.size, 1400);
  assert.equal(workstock.candidates.filter(row => excluded.has(row.part_number)).length, 0,
    'no Phase 121-124 part is repeated in the general search batch');
  assert.ok(workstock.candidates.every(row => row.current_buy_coverage.group === row.phase125_priority));
  assert.ok(workstock.candidates.every(row => ['P0', 'P1'].includes(row.phase125_priority)));
  assert.ok(workstock.candidates.every(row => row.missing_delivery_countries.length > 0));
  assert.ok(workstock.candidates.some(row => row.secondary_priority === 'P3'));
  assert.ok(workstock.candidates.some(row => row.secondary_priority === 'P4'));

  const p0 = workstock.candidates.find(row => row.phase125_priority === 'P0');
  const p1 = workstock.candidates.find(row => row.phase125_priority === 'P1');
  assert.equal(p0.current_buy_coverage.nl_buyable, false);
  assert.equal(p0.current_buy_coverage.de_buyable, false);
  assert.deepEqual(p0.missing_delivery_countries, ['NL', 'DE']);
  assert.equal(p1.current_buy_coverage.nl_buyable, true);
  assert.equal(p1.current_buy_coverage.de_buyable, false);
  assert.deepEqual(p1.missing_delivery_countries, ['DE']);
});

test('Phase 125 — 2. stored evidence is reused offline and checkpoints cover both destinations', () => {
  assert.equal(summary.offline_recovery.stored_candidates_evaluated, 24);
  assert.deepEqual(summary.offline_recovery.decisions, { ACCEPT: 3, REVIEW: 21 });
  assert.deepEqual(summary.offline_recovery.recovered_part_numbers, ['11211625010', '11246641001', '41281824504']);
  assert.equal(summary.offline_recovery.recovered_offers, 3);
  assert.equal(reevaluation.network_calls, 0);
  assert.equal(reevaluation.workstock_stored_candidates.accepted_candidates.length, 3);
  assert.equal(recoveryStock.new_evidence_accepts_on_selected_workstock, 3);
  assert.equal(recoveryStock.phase123_review_recovery.candidates, 828);
  assert.equal(recoveryStock.phase124_live_review_candidates, 588);
  assert.equal(recoveryStock.stored_needs_evidence_ledger_total, 1722);

  const checkpointFiles = fs.readdirSync(path.join(root, 'output/phase125/checkpoints')).filter(name => name.endsWith('.json'));
  assert.equal(checkpointFiles.length, 747);
  assert.equal(checkpointIndex.pending_live_checkpoints, 747);
  assert.equal(checkpointIndex.selected_parts, 750);
  assert.deepEqual(summary.pending_live_by_group, { P0: 500, P1: 247 });
  assert.equal(checkpointExists('11211625010'), false, 'offline recovered part is not searched again');
  assert.equal(checkpointExists('11246641001'), false, 'offline recovered part is not searched again');
  assert.equal(checkpointExists('41281824504'), false, 'offline recovered part is not searched again');

  const p0Part = workstock.candidates
    .find(row => row.phase125_priority === 'P0' && checkpointExists(row.part_number)).part_number;
  const p0Checkpoint = readJson(`output/phase125/checkpoints/${p0Part}.json`);
  assert.equal(p0Checkpoint.status, 'PENDING_LIVE');
  assert.equal(p0Checkpoint.complete, false);
  assert.equal(p0Checkpoint.phase125_group, 'P0');
  assert.deepEqual(Object.keys(p0Checkpoint.marketplaces).sort(), ['EBAY_DE:DE', 'EBAY_DE:NL', 'EBAY_NL:DE', 'EBAY_NL:NL']);
  for (const state of Object.values(p0Checkpoint.marketplaces)) {
    assert.ok(state.planned_queries.length >= 1);
    assert.ok(state.planned_queries.every(query => query.status === 'OPEN'));
    assert.equal(state.open_queries, state.planned_queries.length);
    assert.equal(state.api_calls, 0);
  }

  const p1Part = workstock.candidates
    .find(row => row.phase125_priority === 'P1' && checkpointExists(row.part_number)).part_number;
  const p1Checkpoint = readJson(`output/phase125/checkpoints/${p1Part}.json`);
  assert.equal(p1Checkpoint.phase125_group, 'P1');
  assert.equal(p1Checkpoint.status, 'PENDING_LIVE');
  assert.deepEqual(Object.keys(p1Checkpoint.marketplaces).sort(), ['EBAY_DE:DE', 'EBAY_NL:DE']);
  for (const state of Object.values(p1Checkpoint.marketplaces)) {
    assert.ok(state.planned_queries.every(query => query.status === 'OPEN'));
    assert.equal(state.api_calls, 0);
  }
});

test('Phase 125 — 3. live run respects quota, batches, checkpoint resume and exact matching', () => {
  assert.equal(quotaAfter.search_quota.remaining, 120);
  assert.ok(quotaAfter.search_quota.remaining >= 120, 'run stopped at/above the safety reserve');
  assert.equal(quotaAfter.search_quota.reset, '2026-12-18T08:00:00.000Z');
  assert.equal(results.summary.total_calls_this_run, 2399);
  assert.equal(results.summary.calls_this_run.search_calls, 2170);
  assert.equal(results.summary.calls_this_run.get_item_calls, 229);
  assert.equal(results.summary.calls_this_run.get_items_calls, 0);
  assert.equal((results.summary.total_calls_this_run / 585).toFixed(2), '4.10');
  assert.ok(results.summary.total_calls_this_run / 585 < 4.25,
    'calls per live researched part stays near the Phase 124 level (4.03)');
  assert.equal(results.summary.batches_completed, 24);
  assert.equal(results.summary.batch_size_max, 25);
  assert.equal(results.summary.completed_live_checkpoints, 585);
  assert.equal(results.summary.remaining_pending_checkpoints, 162);
  assert.equal(checkpointAfter.completed_live_checkpoints, 585);
  assert.equal(checkpointAfter.remaining_pending_checkpoints, 162);
  const remaining = new Set(checkpointAfter.remaining_pending_parts);
  assert.equal(remaining.size, 162);
  assert.equal(checkpointAfter.remaining_pending_parts.filter(part => !checkpointExists(part)).length, 0);
  assert.equal(results.summary.decisions.DEFERRED_QUOTA, 1);
  assert.equal(results.summary.stopped_reason, 'QUOTA_BUDGET_REACHED');
  assert.equal(results.summary.accept_counts.accepted_offers_total, 143);
  assert.equal(results.summary.accept_counts.accepted_ebay_nl, 69);
  assert.equal(results.summary.accept_counts.accepted_ebay_de, 74);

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

  const deClassification = { type: 'air_filter', models: [], validatedGtins: [] };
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
  }), '11251201607', deClassification, { market: 'DE' });
  assert.equal(deAccepted.decision, 'ACCEPT', deAccepted.reason_codes.join('; '));
  assert.equal(deAccepted.offer.ships_to_de, true);
  assert.equal(deAccepted.offer.ships_to_nl, false);
  assert.equal(deAccepted.offer.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  const deWrongCampaign = deTarget.evaluateOffer(ebayItem({
    marketplace: 'EBAY_DE',
    itemAffiliateWebUrl: `https://www.ebay.de/itm/121000000001?mkrid=707-53477-19255-0&campid=9999999999`,
    shippingOptions: [{ shippingCost: { value: '0.00', currency: 'EUR' }, shipToLocations: ['DE'] }],
    shipping_evidence_de: deBrowseEvidence
  }), '11251201607', deClassification, { market: 'DE' });
  assert.equal(deWrongCampaign.decision, 'REJECT');
});

test('Phase 125 — 4. add-only import keeps existing ACTIVE and preserves per-country shipping proof', () => {
  assert.equal(receipt.counts.measured_offers, 143);
  assert.equal(receipt.counts.already_active, 44);
  assert.equal(receipt.counts.part_already_buyable, 15);
  assert.equal(receipt.counts.extra_offer_visible, 10);
  assert.equal(receipt.counts.ready_to_activate, 84);
  assert.equal(receipt.counts.needs_evidence, 0);
  assert.equal(receipt.counts.rejected, 0);
  assert.equal(receipt.import.records_selected, 94);
  assert.equal(receipt.import.unique_parts_selected, 94);
  assert.equal(receipt.import.expected_new_production_parts, 84);
  assert.equal(receipt.import.extra_offers_on_buyable_parts, 10);
  assert.equal(receipt.import.extra_offers_nl, 10);
  assert.equal(receipt.import.extra_offers_de, 0);
  assert.equal(receipt.import.added, 94);
  assert.equal(receipt.import.updated, 0);
  assert.equal(receipt.import.conflicts, 0);
  assert.equal(receipt.import.rejected_by_gate, 0);
  assert.equal(receipt.import.verified, true);
  assert.equal(receipt.archive.active_before, 11285);
  assert.equal(receipt.archive.active_after, 11379);
  assert.equal(receipt.archive.nl_before, 7165);
  assert.equal(receipt.archive.nl_after, 7185);
  assert.equal(receipt.archive.de_before, 4120);
  assert.equal(receipt.archive.de_after, 4194);

  const archive = loadEbayOfferStore(path.join(root, 'data/affiliate/ebay_offers.json'));
  const archiveSummary = loadEbayStoreSummary(path.join(root, 'data/affiliate/ebay_offers.json'), { includeRows: false });
  assert.equal(archiveSummary.active, 11381);
  assert.equal(archiveSummary.activeParts.size, 4338);
  const keys = new Set(archive.offers.map(offer => `${offer.part_number}|${offer.marketplace}|${offer.item_id}`));
  assert.equal(keys.size, archive.offers.length, 'no duplicate ACTIVE records');
  assert.equal(archive.offers.filter(offer => offer.status === 'ACTIVE').length, 11381);

  let preserved = 0;
  for (const rel of [
    'output/phase123/ebay_import_receipt.json',
    'output/phase124/ebay_import_receipt.json',
    'output/phase124/live/ebay_import_receipt.json'
  ]) {
    const prior = readJson(rel);
    for (const row of (prior.imported || [])) {
      const record = archive.offers.find(offer => norm(offer.part_number) === norm(row.part_number)
        && offer.item_id === row.item_id
        && offer.marketplace === String(row.marketplace).toUpperCase());
      assert.ok(record && record.status === 'ACTIVE', `${row.part_number} existing ACTIVE preserved`);
      preserved += 1;
    }
  }
  assert.equal(preserved, 157);

  const importedRecords = archive.offers.filter(offer => (receipt.imported || []).some(row => (
    norm(row.part_number) === norm(offer.part_number)
    && String(row.marketplace).toUpperCase() === offer.marketplace
    && row.item_id === offer.item_id
  )));
  assert.equal(importedRecords.length, 94);
  assert.ok(importedRecords.every(offer => offer.status === 'ACTIVE' && offer.decision === 'ACCEPT'));
  assert.ok(importedRecords.every(offer => offer.campaign_id === CAMPAIGN));
  assert.ok(importedRecords.every(offer => String(offer.affiliate_url).includes(`campid=${CAMPAIGN}`)));

  const nlOnly = importedRecords.find(offer => offer.part_number === '42027089502' && offer.item_id === 'v1|334810542214|0');
  assert.ok(nlOnly);
  assert.equal(nlOnly.marketplace, 'EBAY_NL');
  assert.equal(nlOnly.ships_to_nl, true);
  assert.equal(nlOnly.ships_to_de, false);
  assert.equal(nlOnly.affiliate_url_de, null);
  assert.equal(nlOnly.shipping_status, 'SHIPS_TO_NL_CONFIRMED');

  const deOnly = importedRecords.find(offer => offer.part_number === '11244402200' && offer.item_id === 'v1|165974090011|0');
  assert.ok(deOnly);
  assert.equal(deOnly.marketplace, 'EBAY_DE');
  assert.equal(deOnly.ships_to_de, true);
  assert.equal(deOnly.ships_to_nl, false);
  assert.equal(deOnly.affiliate_url_nl, null);
  assert.equal(deOnly.shipping_status, 'SHIPPING_UNKNOWN');
  assert.equal(deOnly.shipping_evidence.confirmed, false);
  assert.ok(deOnly.affiliate_url.includes('mkrid=707-53477-19255-0'));
});

test('Phase 125 — 5. NL-only and DE-only publication, badges, fallbacks and evidence retention', async () => {
  // Import the templates after the eBay env is set so the default resolver
  // registers its cached eBay provider for the German page too.
  const { renderPartDetailPageHtml } = await import('../src/components/PartDetailPageTemplate.js');
  const { renderGermanPartPage } = await import('../src/components/de/GermanPages.js');
  const archive = loadEbayOfferStore(path.join(root, 'data/affiliate/ebay_offers.json'));
  const nlOnly = archive.offers.find(offer => offer.part_number === '42027089502' && offer.item_id === 'v1|334810542214|0');
  assert.ok(nlOnly);
  const nlOffer = selectPublishableEbayOffer(nlOnly, '42027089502', { market: 'NL' });
  assert.ok(nlOffer);
  assert.equal(nlOffer.marketplace, 'ebay.nl');
  assert.ok(nlOffer.url.includes(`campid=${CAMPAIGN}`));
  assert.equal(selectPublishableEbayOffer(nlOnly, '42027089502', { market: 'DE' }), null,
    'NL-only offer must never be a direct DE buy link');
  assert.equal(selectPublishableEbayOffer(nlOnly, '42027089502').marketplace, 'ebay.nl');

  const renderedNl = renderPartDetailPageHtml({
    part_number: '42027089502',
    part_name: 'Afdichtring',
    fitment_count: 1,
    fitments: [],
    offers: [nlOffer]
  }, null, 'https://www.stihldecoder.nl');
  assert.equal(renderedNl.includes('Verzending NL bevestigd'), true);
  assert.equal(renderedNl.includes('Lieferstatus DE geprüft'), false);
  assert.equal(renderedNl.includes('334810542214'), true);
  assert.equal(renderedNl.includes('ebay.de/itm/334810542214'), false);

  const deOnly = archive.offers.find(offer => offer.part_number === '11244402200' && offer.item_id === 'v1|165974090011|0');
  assert.ok(deOnly);
  const deOffer = selectPublishableEbayOffer(deOnly, '11244402200', { market: 'DE' });
  assert.ok(deOffer);
  assert.equal(deOffer.marketplace, 'ebay.de');
  assert.ok(deOffer.url.includes(`campid=${CAMPAIGN}`));
  assert.equal(selectPublishableEbayOffer(deOnly, '11244402200', { market: 'NL' }), null,
    'DE-only offer must never be a direct NL buy link');
  assert.equal(selectPublishableEbayOffer(deOnly, '11244402200'), null,
    'a DE-only offer is not shown as a default Dutch direct buy option');

  const database = readJson('data/stihl_database.json');
  const renderedDe = renderGermanPartPage('11244402200', database);
  assert.equal(renderedDe.includes('165974090011'), true);
  assert.equal(renderedDe.includes(`campid=${CAMPAIGN}`), true);
  assert.equal(renderedDe.includes('Lieferung nach Deutschland bestätigt'), true);
  assert.equal(renderedDe.includes('ebay.nl/itm/165974090011'), false);

  const renderedNlOnlyOnDe = renderGermanPartPage('42027089502', database);
  assert.equal(renderedNlOnlyOnDe.includes('ebay.de/itm/334810542214'), false,
    'NL-only listing must not appear as a direct DE buy link');
  assert.equal(renderedNlOnlyOnDe.includes('Lieferung nach Deutschland bestätigt'), false);

  const fallbackOnly = renderPartDetailPageHtml({
    part_number: '42027089502',
    part_name: 'Afdichtring',
    fitment_count: 1,
    fitments: [],
    offers: [{
      provider: 'ebay',
      marketplace: 'ebay.nl',
      url: `https://www.ebay.nl/sch/i.html?_nkw=42027089502&campid=${CAMPAIGN}`,
      match_type: 'SEARCH_LINK'
    }]
  }, null, 'https://www.stihldecoder.nl');
  assert.equal(fallbackOnly.includes('Verzending NL bevestigd'), false,
    'search fallback must not show a confirmed shipping badge');

  const { record: merged } = mergeEbayOfferRecord(nlOnly, {
    ...nlOnly,
    ships_to_nl: false,
    shipping_status: 'SHIPPING_UNKNOWN',
    shipping_evidence: null,
    affiliate_url_nl: null,
    ships_to_de: false,
    shipping_status_de: 'SHIPPING_UNKNOWN',
    shipping_evidence_de: null
  });
  assert.equal(merged.ships_to_nl, true);
  assert.equal(merged.shipping_evidence.confirmed, true);
  assert.equal(merged.shipping_status, 'SHIPS_TO_NL_CONFIRMED');
  assert.equal(merged.affiliate_url_nl, nlOnly.affiliate_url_nl);

  const { record: mergedDe } = mergeEbayOfferRecord(deOnly, {
    ...deOnly,
    ships_to_de: false,
    shipping_status_de: 'SHIPPING_UNKNOWN',
    shipping_evidence_de: null,
    affiliate_url_de: null
  });
  assert.equal(mergedDe.ships_to_de, true);
  assert.equal(mergedDe.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.equal(mergedDe.shipping_evidence_de.confirmed, true);
  assert.equal(mergedDe.affiliate_url_de, deOnly.affiliate_url_de);
});

test('Phase 125 — 6. first NL/DE/combined growth is measured without double counting', () => {
  assert.equal(results.summary.first_nl_buy_opportunities, 11);
  assert.equal(results.summary.first_de_buy_opportunities, 74);
  assert.equal(results.summary.first_combined_buy_opportunities, 84);
  assert.equal(new Set(results.summary.first_nl_parts).size, 11);
  assert.equal(new Set(results.summary.first_de_parts).size, 74);
  assert.equal(new Set(results.summary.first_combined_parts).size, 84);
  assert.equal(results.summary.imported_counts.imported_total, 94);
  assert.equal(results.summary.imported_counts.new_parts, 84);
  assert.equal(results.summary.imported_counts.extra_offers_on_buyable_parts, 10);
  assert.equal(results.summary.imported_counts.new_active_offers_ebay_nl, 20);
  assert.equal(results.summary.imported_counts.new_active_offers_ebay_de, 74);
  assert.equal(results.summary.imported_counts.new_active_nl, 21);
  assert.equal(results.summary.imported_counts.new_active_de, 74);
  assert.equal(results.summary.active_country_upgrades, 0);
  assert.deepEqual(results.summary.coverage_before_live, {
    nl_total: 7620,
    de_total: 3842,
    combined_total: 7691,
    both_count: 3771,
    nl_only_count: 3849,
    de_only_count: 71,
    neither_count: 10789
  });
  const firstNl = results.candidates.filter(row => row.first_nl_buy_opportunity);
  const firstDe = results.candidates.filter(row => row.first_de_buy_opportunity);
  const firstCombined = results.candidates.filter(row => row.first_combined_buy_opportunity);
  assert.equal(firstNl.length, 11);
  assert.equal(firstDe.length, 74);
  assert.equal(firstCombined.length, 84);
  assert.ok(firstNl.every(row => row.ships_to_nl === true));
  assert.ok(firstDe.every(row => row.ships_to_de === true));
  assert.ok(results.candidates.every(row => !(row.ships_to_nl && !row.ships_to_de && row.first_de_buy_opportunity)));
  assert.equal(new Set(results.candidates.filter(row => row.imported_into_archive).map(row => `${row.part_number}|${row.marketplace}|${row.item_id}`)).size, 94);
});

test('Phase 125 — 7. Amazon unchanged, reconciliation resolved and production checks when present', () => {
  const baseline = readJson('output/phase125/coverage_baseline.json');
  assert.equal(baseline.snapshot_metrics.amazon_active_offers_count, 3600);
  assert.equal(baseline.snapshot_metrics.amazon_active_parts_count, 2180);
  assert.ok(results.candidates.every(row => ['EBAY_NL', 'EBAY_DE'].includes(row.marketplace)));

  assert.equal(reconciliation.network_calls, 0);
  assert.equal(reconciliation.difference_a_ebay_active_counts.difference, 18);
  assert.equal(reconciliation.difference_a_ebay_active_counts.status, 'EXPLAINED_EXISTING_PRODUCTION_RECORDS_COMPOSITE_KEY_DEDUP');
  assert.ok(Object.values(reconciliation.difference_a_ebay_active_counts.arithmetic_check).every(Boolean));
  assert.equal(reconciliation.difference_b_browse_quota_counts.local_calls_total, 2179);
  assert.equal(reconciliation.difference_b_browse_quota_counts.analytics_count_after, 2170);
  assert.equal(reconciliation.difference_b_browse_quota_counts.status, 'EXPLAINED_ANALYTICS_COUNTER_LAG_AND_PRECOMPLETED_TIMING');
  assert.ok(Object.values(reconciliation.difference_b_browse_quota_counts.arithmetic_check).every(Boolean));
  assert.deepEqual(reconciliation.unresolved_differences, []);

  if (productionChecks) {
    assert.equal(results.summary.coverage_after_source, 'production_snapshot');
    assert.equal(productionChecks.failed, 0);
    assert.equal(productionChecks.checked, 94);
    assert.equal(productionChecks.nl_pages_checked, 94);
    assert.equal(productionChecks.de_pages_checked, 94);
    assert.equal(productionChecks.retention.failed, 0);
    assert.equal(productionChecks.coverage_retained.no_nl_loss, true);
    assert.equal(productionChecks.coverage_retained.no_de_loss, true);
    assert.equal(productionChecks.coverage_retained.no_combined_loss, true);
    assert.equal(results.summary.snapshot_after.amazon_active_offers_count, 3600);
    assert.equal(results.summary.snapshot_after.amazon_active_parts_count, 2180);
    assert.equal(results.summary.amazon_unchanged, true);
  } else {
    assert.equal(results.summary.coverage_after_source, 'projected_from_archive');
    assert.equal(results.summary.production_verification, null);
  }
});
