import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  classifyAcquisitionPriority,
  isAsinRelationOnlyCandidate,
  REASSESSMENT_MAX_BATCH,
  REASSESSMENT_PRIORITY,
  releaseCandidateKey,
  selectBoundedRelease
} from '../src/affiliate/AsinRelationReassessment.js';
import { EVIDENCE_ROUTES } from '../src/affiliate/AmazonMatchingPolicy.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';

const root = path.resolve(import.meta.dirname, '..');
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));

const candidate = (part, asin, marketplace = 'amazon.de') => ({
  part_number: part,
  asin,
  marketplace
});

test('Phase 121A herkent alleen READY Route B-kandidaten zonder onafhankelijke ASIN-relatie', () => {
  const routeB = { status: 'READY_FOR_ACTIVATION', evidence: { evidence_route: EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE } };
  const base = candidate('11356401703', 'B08TRNPCZ3');
  assert.equal(isAsinRelationOnlyCandidate({ candidate: base, evaluation: routeB }), true);

  const routeA = {
    ...base,
    independent_evidence_url: 'https://dealer.example/part/11356401703',
    independent_evidence_scope: 'ASIN_PART_RELATION',
    independent_evidence_checked_at: '2026-12-11T00:00:00Z'
  };
  assert.equal(isAsinRelationOnlyCandidate({ candidate: routeA, evaluation: routeB }), false);
  assert.equal(isAsinRelationOnlyCandidate({
    candidate: base,
    evaluation: { status: 'READY_FOR_ACTIVATION', evidence: { evidence_route: EVIDENCE_ROUTES.INDEPENDENT_ASIN_VERIFIED } }
  }), false);
  assert.equal(isAsinRelationOnlyCandidate({ candidate: base, evaluation: { status: 'NEEDS_EVIDENCE', evidence: {} } }), false);
});

test('Phase 121A classificeert acquisitieprioriteit op de productiedekking', () => {
  assert.equal(classifyAcquisitionPriority({
    partNumber: '11356401703',
    buyableParts: ['00009302227'],
    marketplaceByPart: {}
  }), REASSESSMENT_PRIORITY.FIRST_BUY_LINK);
  assert.equal(classifyAcquisitionPriority({
    partNumber: '11356401703',
    buyableParts: ['11356401703'],
    marketplaceByPart: { '11356401703': ['ebay.nl'] }
  }), REASSESSMENT_PRIORITY.FIRST_AMAZON_LINK);
  assert.equal(classifyAcquisitionPriority({
    partNumber: '11356401703',
    buyableParts: ['11356401703'],
    marketplaceByPart: { '11356401703': ['amazon.nl', 'ebay.nl'] }
  }), REASSESSMENT_PRIORITY.EXTRA_AMAZON_OFFER);
});

test('Phase 121A begrenst de release op 15, eerste kooplink eerst en één kandidaat per onderdeel', () => {
  const ready = [];
  for (let i = 0; i < 20; i += 1) {
    ready.push(candidate(`1125000${String(i).padStart(4, '0')}`, `B0TEST${String(i).padStart(4, '0')}`));
  }
  ready.push(candidate('11250000000', 'B0TESTALT1'));
  ready.push(candidate('00009302227', 'B07TK01Z8'));
  const result = selectBoundedRelease({
    ready,
    excludedKeys: [releaseCandidateKey(candidate('11250000001', 'B0TEST0001'))],
    buyableParts: ['11356401703'],
    marketplaceByPart: {},
    maxCandidates: 50
  });
  assert.equal(result.summary.max_candidates, REASSESSMENT_MAX_BATCH);
  assert.equal(result.selected.length, 15);
  assert.equal(result.summary.selected_unique_parts, 15);
  assert.equal(result.selected.some(item => item.asin === 'B0TEST0000'), true);
  assert.equal(result.selected.some(item => item.asin === 'B0TEST0001'), false);
  assert.equal(result.selected.filter(item => item.part_number === '11250000000').length, 1);
  assert.equal(result.summary.excluded_already_released_or_active, 1);

  const withFirstBuy = selectBoundedRelease({
    ready: [candidate('11250000005', 'B0TEST0005'), candidate('00009302227', 'B07TK01Z8')],
    buyableParts: ['11250000005'],
    marketplaceByPart: { '11250000005': ['amazon.de'] },
    maxCandidates: 1
  });
  assert.equal(withFirstBuy.selected.length, 1);
  assert.equal(withFirstBuy.selected[0].part_number, '00009302227');
  assert.equal(withFirstBuy.selected[0].phase121a_priority, REASSESSMENT_PRIORITY.FIRST_BUY_LINK);
});

test('Phase 121A hermeting is reproduceerbaar en schrijft geen onbewezen of lege release', () => {
  const result = readJson('output/phase121a/phase121a_reassessment.json');
  assert.equal(result.phase, 'PHASE121A');
  assert.equal(result.archive.candidates, 9023);
  assert.equal(result.archive.statuses_with_same_asin_recovery.READY_FOR_ACTIVATION, 318);
  assert.equal(result.route_b_reassessment.ready_rows, 318);
  assert.equal(result.route_b_reassessment.unique_parts, 288);
  assert.equal(result.route_b_reassessment.production_covered_matching_marketplace, 318);
  assert.equal(result.route_b_reassessment.production_without_amazon_marketplace, 0);
  assert.equal(result.route_b_reassessment.excluded_already_released_or_active, 318);
  assert.equal(result.release_needed, false);
  assert.equal(result.release_reason, 'NO_NEW_READY_CANDIDATES_AFTER_REASSESSMENT');
  assert.equal(result.selection.selectable_candidates, 0);
  assert.equal(result.selected_candidates.length, 0);
  assert.equal(fs.existsSync(path.join(root, 'data', 'affiliate', 'amazon_owner_release_121a1.json')), false,
    'an empty release document must never be written');

  assert.equal(result.ready_candidates.length, 318);
  for (const row of result.ready_candidates) {
    assert.equal(row.evidence_route, EVIDENCE_ROUTES.AMAZON_LISTING_COMPATIBLE);
    assert.equal(row.already_released_or_active, true, `${row.part_number}/${row.asin} must already be covered`);
    assert.equal(row.production_covered_marketplace_before, true, `${row.part_number}/${row.asin} must be visible in production`);
  }

  assert.equal(result.delivery_cases_phase116.cases.length, 6);
  assert.equal(result.delivery_cases_phase116.resolved_active_in_production, 6);
  assert.equal(result.delivery_cases_phase116.still_without_active_offer, 0);

  // The release selection must stay bounded when new candidates would exist.
  const registry = new VerifiedOfferRegistry({
    productionActivationAllowed: false,
    registryPath: path.join(root, 'data', 'affiliate', 'verified_amazon_registry.json')
  });
  registry.loadFromFile();
  const env = {
    AMAZON_ASSOCIATE_TAG_NL: 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: 'srihldecode00-21',
    AMAZON_DIRECT_ASIN_ENABLED: 'true'
  };
  const doc = readJson('data/affiliate/amazon_owner_release_120a1.json');
  const fixedNow = Date.parse('2026-12-17T00:00:00Z');
  for (const item of doc.candidates) {
    const evaluation = evaluateAmazonCandidate({ candidate: item, registry, env, now: fixedNow });
    assert.ok(['READY_FOR_ACTIVATION', 'ALREADY_ACTIVE'].includes(evaluation.status));
  }
});
