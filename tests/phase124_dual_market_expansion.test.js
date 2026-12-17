/**
 * tests/phase124_dual_market_expansion.test.js
 *
 * Phase 124 — Dual-Market Expansion After Quota Reset.
 * Covers:
 *  - quota reserve guard and resumable per-part/per-destination checkpoints;
 *  - resumption of the existing Phase 123 workstock without re-research;
 *  - offline reuse of stored evidence with separate NL/DE shipping decisions;
 *  - add-only import, preserved existing ACTIVE offers and campaign URLs;
 *  - measured first NL/DE/combined opportunities without double counting;
 *  - NL-only publication gating, badges, fallbacks and evidence retention;
 *  - Amazon unchanged and production verification when present.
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
import { renderPartDetailPageHtml } from '../src/components/PartDetailPageTemplate.js';

const root = path.resolve(import.meta.dirname, '..');
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const norm = value => String(value || '').replace(/[^0-9]/g, '');
const CAMPAIGN = '5339245312';
const RECOVERED_PART = '11061621110';
const RECOVERED_ITEM = 'v1|284171045146|0';
process.env.EBAY_ENABLED = 'true';
process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;

const results = readJson('output/phase124/phase124_results.json');
const quotaGate = readJson('output/phase124/quota_gate.json');
const quotaBefore = readJson('output/phase124/quota_before.json');
const resume = readJson('output/phase124/workstock_resume.json');
const reevaluation = readJson('output/phase124/review_reevaluation.json');
const receipt = readJson('output/phase124/ebay_import_receipt.json');
const productionChecks = fs.existsSync(path.join(root, 'output/phase124/production_checks.json'))
  ? readJson('output/phase124/production_checks.json')
  : null;

test('Phase 124 — 1. quota gate blocks live search below reserve and keeps resumable checkpoints', () => {
  assert.equal(quotaGate.browse_search.remaining, quotaBefore.search_quota.remaining);
  assert.ok(quotaGate.browse_search.remaining < quotaGate.safety_reserve_calls,
    'live quota must be below the safety reserve');
  assert.equal(quotaGate.safety_reserve_calls, 120);
  assert.equal(quotaGate.usable_search_budget, 0);
  assert.equal(quotaGate.live_search_allowed, false);
  assert.equal(quotaGate.decision, 'NO_LIVE_SEARCH_QUOTA_BELOW_RESERVE');
  assert.equal(quotaGate.http_429_observed, false);
  assert.deepEqual(quotaGate.marketplaces, ['EBAY_NL', 'EBAY_DE']);
  assert.equal(results.summary.browse_api_calls_total, 0);
  assert.equal(results.summary.live_researched_parts, 0);
  assert.equal(results.summary.calls_per_live_researched_part, null);
  assert.equal(results.summary.browse_api_calls_breakdown.search_calls, 0);
  assert.equal(results.summary.browse_api_calls_breakdown.get_item_calls, 0);
  assert.equal(results.summary.browse_api_calls_breakdown.get_items_calls, 0);

  const checkpointFiles = fs.readdirSync(path.join(root, 'output/phase124/checkpoints')).filter(name => name.endsWith('.json'));
  assert.equal(checkpointFiles.length, 541);
  assert.equal(resume.pending_live_acquisition_parts, 541);
  assert.equal(resume.previously_deferred_quota, 17);
  assert.equal(checkpointFiles.includes(`${RECOVERED_PART}.json`), false, 'recovered part is not queued again');
  const p0 = readJson('output/phase124/checkpoints/00007034900.json');
  assert.equal(p0.status, 'PENDING_QUOTA');
  assert.equal(p0.complete, false);
  assert.equal(p0.api_calls ?? 0, 0);
  assert.deepEqual(Object.keys(p0.marketplaces).sort(), ['EBAY_DE:DE', 'EBAY_DE:NL', 'EBAY_NL:DE', 'EBAY_NL:NL']);
  for (const state of Object.values(p0.marketplaces)) {
    assert.ok(state.planned_queries.length >= 1);
    assert.ok(state.planned_queries.every(query => query.status === 'OPEN'));
    assert.equal(state.open_queries, state.planned_queries.length);
    assert.equal(state.api_calls, 0);
  }
  const p1Part = resume.rows.find(row => row.phase124_priority === 'P1' && row.action === 'NEEDS_LIVE_ACQUISITION');
  assert.ok(p1Part);
  const p1 = readJson(`output/phase124/checkpoints/${p1Part.part_number}.json`);
  assert.deepEqual(Object.keys(p1.marketplaces).sort(), ['EBAY_DE:DE', 'EBAY_NL:DE']);
  assert.equal(p1.phase124_group, 'P1');
  assert.equal(fs.readdirSync(path.join(root, 'output/phase123/checkpoints')).filter(name => name.endsWith('.json')).length, 108,
    'Phase 123 complete checkpoints were not touched');
});

test('Phase 124 — 2. existing Phase 123 workstock is resumed without new workstock or re-research', () => {
  const workstock = readJson('output/phase123/commercial_workstock.json');
  const phase123 = readJson('output/phase123/phase123_results.json');
  const researched = new Set(phase123.parts.map(row => norm(row.part_number)));
  assert.equal(researched.size, 108);
  assert.equal(resume.source_workstock, 'output/phase123/commercial_workstock.json');
  assert.equal(resume.phase123_workstock_selected, 650);
  assert.equal(resume.phase123_researched_parts, 108);
  assert.equal(resume.remaining_at_start, 542);
  assert.deepEqual(resume.remaining_reclassified_live, { P0: 442, P1: 100 });
  assert.equal(resume.rows.length, 542);
  assert.equal(new Set(resume.rows.map(row => row.part_number)).size, 542);
  assert.equal(resume.rows.filter(row => researched.has(row.part_number)).length, 0);
  assert.equal(resume.rows.filter(row => row.previously_researched).length, 0);
  const workstockParts = new Set(workstock.candidates.map(row => norm(row.part_number)));
  assert.ok(resume.rows.every(row => workstockParts.has(row.part_number)));
  assert.equal(resume.offline_recovered_parts.length, 1);
  assert.equal(resume.offline_recovered_parts[0], RECOVERED_PART);
  assert.equal(resume.pending_live_acquisition_parts, 541);
  assert.deepEqual(resume.pending_live_acquisition_by_group, { P0: 441, P1: 100 });
  assert.equal(resume.rows.filter(row => row.phase123_status === 'DEFERRED_QUOTA').length, 17);
  assert.ok(resume.rows.every(row => row.missing_delivery_countries.length > 0));
});

test('Phase 124 — 3. stored evidence is reused offline with separate NL/DE decisions and no false DE proof', () => {
  assert.equal(reevaluation.network_calls, 0);
  assert.equal(results.summary.review_reevaluation.previous_review_round_reevaluated, 0);
  assert.equal(reevaluation.workstock_stored_candidates.parts_with_candidates, 31);
  assert.equal(reevaluation.workstock_stored_candidates.candidates_evaluated, 32);
  assert.deepEqual(reevaluation.workstock_stored_candidates.decisions, { REVIEW: 31, ACCEPT: 1 });
  assert.equal(reevaluation.workstock_stored_candidates.accepted_candidates.length, 1);
  assert.equal(reevaluation.workstock_stored_candidates.accepted_candidates[0].part_number, RECOVERED_PART);
  assert.equal(reevaluation.workstock_stored_candidates.accepted_candidates[0].match_type, 'EXACT_PART_NUMBER_WITH_CORROBORATION');
  assert.equal(reevaluation.phase123_carryover_grouping.phase123_review_recovery.candidates, 828);
  assert.equal(reevaluation.phase123_carryover_grouping.phase123_review_recovery.product_identity_missing, 821);
  assert.equal(reevaluation.phase123_carryover_grouping.phase123_batch_review.candidates, 109);

  const candidate = results.candidates.find(row => row.part_number === RECOVERED_PART && row.item_id === RECOVERED_ITEM);
  assert.ok(candidate);
  assert.equal(candidate.active_status, 'ACTIVE');
  assert.equal(candidate.decision, 'ACCEPT');
  assert.equal(candidate.marketplace, 'EBAY_NL');
  assert.equal(candidate.product_identity_proof.status, 'PROVEN');
  assert.equal(candidate.product_identity_proof.match_type, 'EXACT_PART_NUMBER_WITH_CORROBORATION');
  assert.equal(candidate.product_identity_proof.product_evidence.corroboration[0].source, 'EBAY_ITEM_ASPECT_MODEL');
  assert.equal(candidate.shipping_nl_decision, 'SHIPS_TO_NL_CONFIRMED');
  assert.equal(candidate.shipping_nl_evidence.delivery_country, 'NL');
  assert.equal(candidate.shipping_nl_evidence.confirmed, true);
  assert.equal(candidate.ships_to_nl, true);
  assert.equal(candidate.shipping_de_decision, 'SHIPPING_UNKNOWN');
  assert.equal(candidate.shipping_de_evidence.delivery_country, 'DE');
  assert.equal(candidate.shipping_de_evidence.confirmed, false);
  assert.equal(candidate.ships_to_de, false, 'no DE delivery is claimed without DE proof');
  assert.equal(candidate.reason_codes.length, 0);
  assert.equal(candidate.affiliate_url.includes(`campid=${CAMPAIGN}`), true);
  assert.match(candidate.affiliate_url, /mkrid=1346-53482-19255-0/);
  assert.ok(candidate.commercial_priority.group === 'P0' && candidate.commercial_priority.rank === 490);

  const reviewRows = results.candidates.filter(row => row.active_status === 'NEEDS_EVIDENCE');
  assert.equal(reviewRows.length, 31);
  assert.ok(reviewRows.every(row => row.reason_codes !== undefined && row.evidence_gaps !== undefined));
});

test('Phase 124 — 4. add-only import keeps existing ACTIVE offers and adds one new NL listing', () => {
  assert.equal(receipt.counts.measured_offers, 1);
  assert.equal(receipt.counts.ready_to_activate, 1);
  assert.equal(receipt.counts.needs_evidence, 0);
  assert.equal(receipt.counts.rejected, 0);
  assert.equal(receipt.import.added, 1);
  assert.equal(receipt.import.updated, 0);
  assert.equal(receipt.import.verified, true);
  assert.equal(receipt.import.expected_new_production_parts, 1);
  assert.equal(receipt.import.extra_offers_on_buyable_parts, 0);
  assert.equal(receipt.archive.active_before, 11166);
  assert.equal(receipt.archive.active_after, 11167);
  assert.equal(receipt.archive.nl_before, 7116);
  assert.equal(receipt.archive.nl_after, 7117);
  assert.equal(receipt.archive.de_before, 4050);
  assert.equal(receipt.archive.de_after, 4050);
  assert.equal(receipt.phase124_offline_recovery.no_duplicate_active, true);

  const archive = loadEbayOfferStore(path.join(root, 'data/affiliate/ebay_offers.json'));
  const summary = loadEbayStoreSummary(path.join(root, 'data/affiliate/ebay_offers.json'), { includeRows: false });
  assert.equal(summary.active, 11167);
  assert.equal(summary.activeParts.size, 4131);
  const matching = archive.offers.filter(row => row.part_number === RECOVERED_PART || row.item_id === RECOVERED_ITEM);
  assert.equal(matching.length, 1, 'no duplicate ACTIVE record');
  const record = matching[0];
  assert.equal(record.status, 'ACTIVE');
  assert.equal(record.decision, 'ACCEPT');
  assert.equal(record.marketplace, 'EBAY_NL');
  assert.equal(record.campaign_id, CAMPAIGN);
  assert.equal(record.ships_to_nl, true);
  assert.equal(record.ships_to_de, false);
  assert.equal(record.affiliate_url_de, null);
  assert.equal(record.shipping_evidence.confirmed, true);
  assert.equal(record.shipping_evidence_de.confirmed, false);
  assert.equal(record.affiliate_url.includes(`campid=${CAMPAIGN}`), true);

  const phase123Receipt = readJson('output/phase123/ebay_import_receipt.json');
  assert.equal(phase123Receipt.imported.length, 38);
  for (const row of phase123Receipt.imported) {
    const previous = archive.offers.find(offer => offer.part_number === norm(row.part_number)
      && offer.item_id === row.item_id
      && offer.marketplace === row.marketplace);
    assert.ok(previous && previous.status === 'ACTIVE', `${row.part_number} existing ACTIVE must be preserved`);
  }
});

test('Phase 124 — 5. first NL/combined growth is counted once and covered without double counting', () => {
  assert.equal(results.summary.first_nl_buy_opportunities, 1);
  assert.equal(results.summary.first_de_buy_opportunities, 0);
  assert.equal(results.summary.first_combined_buy_opportunities, 1);
  assert.deepEqual(results.summary.first_nl_parts, [RECOVERED_PART]);
  assert.deepEqual(results.summary.first_de_parts, []);
  assert.deepEqual(results.summary.first_combined_parts, [RECOVERED_PART]);
  assert.equal(new Set(results.summary.first_combined_parts).size, results.summary.first_combined_buy_opportunities);
  assert.equal(results.summary.active_country_upgrades, 0);

  assert.deepEqual(results.summary.coverage_before, {
    nl_total: 7604,
    de_total: 3772,
    combined_total: 7617,
    both_count: 3759,
    nl_only_count: 3845,
    de_only_count: 13,
    neither_count: 10863
  });
  assert.deepEqual(results.summary.coverage_after, {
    nl_total: 7605,
    de_total: 3772,
    combined_total: 7618,
    both_count: 3759,
    nl_only_count: 3846,
    de_only_count: 13,
    neither_count: 10862
  });
  assert.equal(results.summary.imported_counts.imported_total, 1);
  assert.equal(results.summary.imported_counts.new_active_offers_ebay_nl, 1);
  assert.equal(results.summary.imported_counts.new_active_offers_ebay_de, 0);
  assert.equal(results.summary.imported_counts.new_parts, 1);
  assert.equal(results.summary.archive.active_after, 11167);
  assert.equal(results.summary.archive.nl_after, 7117);
  assert.equal(results.summary.archive.de_after, 4050);

  const activeCandidates = results.candidates.filter(row => row.active_status === 'ACTIVE');
  assert.equal(activeCandidates.length, 1);
  assert.equal(activeCandidates[0].first_nl_buy_opportunity, true);
  assert.equal(activeCandidates[0].first_de_buy_opportunity, false);
  assert.equal(activeCandidates[0].first_combined_buy_opportunity, true);
});

test('Phase 124 — 6. NL-only offer publishes on NL, never on DE, and keeps confirmed evidence over empty data', () => {
  const archive = loadEbayOfferStore(path.join(root, 'data/affiliate/ebay_offers.json'));
  const record = archive.offers.find(row => row.part_number === RECOVERED_PART && row.item_id === RECOVERED_ITEM);
  assert.ok(record);

  const nlOffer = selectPublishableEbayOffer(record, RECOVERED_PART, { market: 'NL' });
  assert.ok(nlOffer, 'NL page must show the confirmed NL offer');
  assert.equal(nlOffer.marketplace, 'ebay.nl');
  assert.equal(nlOffer.ships_to_nl, true);
  assert.ok(nlOffer.url.includes(`campid=${CAMPAIGN}`));
  const defaultOffer = selectPublishableEbayOffer(record, RECOVERED_PART);
  assert.ok(defaultOffer, 'default Dutch context shows the NL-confirmed offer');
  assert.equal(defaultOffer.marketplace, 'ebay.nl');
  assert.equal(selectPublishableEbayOffer(record, RECOVERED_PART, { market: 'DE' }), null,
    'NL-only offer must never be a direct DE buy link');

  const rendered = renderPartDetailPageHtml({
    part_number: RECOVERED_PART,
    part_name: 'Sluitring',
    fitment_count: 1,
    fitments: [],
    offers: [
      nlOffer,
      {
        provider: 'amazon',
        marketplace: 'amazon.nl',
        url: `https://www.amazon.nl/s?k=${RECOVERED_PART}`,
        match_type: 'SEARCH_LINK'
      }
    ]
  }, null, 'https://www.stihldecoder.nl');
  assert.equal(rendered.includes('284171045146'), true);
  assert.equal(rendered.includes('Verzending NL bevestigd'), true);
  assert.equal(rendered.includes('ebay.de/itm/284171045146'), false);
  assert.equal(rendered.includes('Lieferstatus DE geprüft'), false);

  const { record: merged } = mergeEbayOfferRecord(record, {
    ...record,
    ships_to_nl: false,
    shipping_status: 'SHIPPING_UNKNOWN',
    shipping_evidence: null,
    ships_to_de: false,
    shipping_status_de: 'SHIPPING_UNKNOWN',
    shipping_evidence_de: null,
    affiliate_url_nl: null
  });
  assert.equal(merged.ships_to_nl, true, 'confirmed NL delivery is never overwritten by false');
  assert.equal(merged.shipping_evidence.confirmed, true, 'confirmed NL evidence is never overwritten by null');
  assert.equal(merged.shipping_status, 'SHIPS_TO_NL_CONFIRMED');
  assert.equal(merged.ships_to_de, false);
  assert.equal(merged.shipping_evidence_de.confirmed, false);

  const withDe = {
    ...record,
    ships_to_de: true,
    shipping_status_de: 'SHIPS_TO_DE_CONFIRMED',
    shipping_evidence_de: { delivery_country: 'DE', confirmed: true },
    affiliate_url_de: `https://www.ebay.de/itm/284171045146?mkrid=707-53477-19255-0&campid=${CAMPAIGN}`
  };
  const { record: mergedDe } = mergeEbayOfferRecord(withDe, {
    ...withDe,
    ships_to_de: false,
    shipping_status_de: 'SHIPPING_UNKNOWN',
    shipping_evidence_de: null,
    affiliate_url_de: null
  });
  assert.equal(mergedDe.ships_to_de, true);
  assert.equal(mergedDe.shipping_status_de, 'SHIPS_TO_DE_CONFIRMED');
  assert.equal(mergedDe.shipping_evidence_de.confirmed, true);
  assert.equal(mergedDe.affiliate_url_de, withDe.affiliate_url_de);
});

test('Phase 124 — 7. Amazon stays unchanged and production checks pass when present', () => {
  const baseline = readJson('output/phase124/coverage_baseline.json');
  assert.equal(baseline.snapshot_metrics.amazon_active_offers_count, 3600);
  assert.equal(baseline.snapshot_metrics.amazon_active_parts_count, 2180);
  assert.ok(results.candidates.every(row => ['EBAY_NL', 'EBAY_DE'].includes(row.marketplace)));
  assert.deepEqual(results.summary.review_reevaluation.decisions, { REVIEW: 31, ACCEPT: 1 });

  if (results.summary.snapshot_after) {
    assert.equal(results.summary.snapshot_after.amazon_active_offers_count, 3600);
    assert.equal(results.summary.snapshot_after.amazon_active_parts_count, 2180);
    assert.equal(results.summary.amazon_unchanged, true);
  } else {
    assert.equal(results.summary.amazon_unchanged, null);
  }

  if (productionChecks) {
    assert.equal(results.summary.coverage_after_source, 'production_snapshot');
    assert.equal(productionChecks.checked, 1);
    assert.equal(productionChecks.passed, 1);
    assert.equal(productionChecks.failed, 0);
    assert.equal(productionChecks.nl_pages_checked, 1);
    assert.equal(productionChecks.de_pages_checked, 1);
    const check = productionChecks.checks[0];
    assert.equal(check.part_number, RECOVERED_PART);
    assert.equal(check.status, 'PASS');
    assert.equal(check.nl.http_status, 200);
    assert.equal(check.de.http_status, 200);
    assert.equal(check.nl.imported_offer_visible, true);
    assert.equal(check.nl.campaign_present, true);
    assert.equal(check.de.imported_offer_visible, false, 'NL-only offer must not show as direct DE buy link');
    assert.equal(check.de.shipping_badge_rule_pass, true);
    assert.equal(check.nl.shipping_badge_rule_pass, true);
    assert.equal(check.snapshot.part_buyable, true);
    assert.equal(check.snapshot.expected_de, false);
    assert.deepEqual(check.snapshot.delivery_countries, ['nl']);
    assert.equal(productionChecks.retention.checked, 38);
    assert.equal(productionChecks.retention.failed, 0);
    assert.equal(productionChecks.coverage_retained.no_nl_loss, true);
    assert.equal(productionChecks.coverage_retained.no_de_loss, true);
    assert.equal(productionChecks.coverage_retained.no_combined_loss, true);
    const candidate = results.candidates.find(row => row.part_number === RECOVERED_PART);
    assert.equal(candidate.production_check.status, 'PASS');
  } else {
    assert.equal(results.summary.coverage_after_source, 'projected_from_archive');
    assert.equal(results.summary.production_verification, null);
  }
});
