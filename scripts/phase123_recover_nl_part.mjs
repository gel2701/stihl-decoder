#!/usr/bin/env node
/**
 * scripts/phase123_recover_nl_part.mjs
 *
 * Targeted Phase 123 NL recovery for one P1 part whose existing NL delivery
 * proof disappeared from the production store during the release rewrite.
 * Uses one existing Browse target (EBAY_DE deliveryCountry NL) and the existing
 * planned-search/engine/evidence-registry infrastructure.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayResumablePartSearch, buildQueryPlan } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';

const PART = '00001903421';
const outDir = path.join(projectRoot, 'output', 'phase123');
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => fs.mkdirSync(path.dirname(filePath), { recursive: true })
  || fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== '5339245312') {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312.');
  process.exit(2);
}

const workstock = readJson(path.join(outDir, 'commercial_workstock.json'));
const partRow = workstock.candidates.find(row => row.part_number === PART);
if (!partRow) throw new Error(`Part ${PART} missing from workstock`);
const knownPart = {
  part_number: PART,
  description: `${partRow.part_description || ''} ${partRow.part_name || ''}`.trim(),
  category: partRow.part_category || '',
  models: Array.isArray(partRow.compatible_models) ? partRow.compatible_models : []
};

const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) throw new Error('eBay preflight not ready');
const evidenceRegistry = new EbayEvidenceRegistry({
  path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json')
});
const engine = new EbayHighVolumeEngine({
  apiClient,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: false,
  maxEnrichments: 0,
  evidenceRegistry
});
const target = { marketplace: 'EBAY_DE', deliveryCountry: 'NL' };
const search = new EbayResumablePartSearch({
  apiClient,
  evidenceRegistry,
  marketplaces: ['EBAY_DE'],
  searchTargets: [target],
  evaluateBothMarkets: true,
  enrich: false,
  maxEnrichments: 0,
  engine
});

const classification = engine.classifyPart(PART, [knownPart]);
const plan = buildQueryPlan(PART, { maxQueries: 1 });
const quotaBefore = await apiClient.getRateLimitQuota();
const ledger = {
  part_number: PART,
  phase123_group: 'P1',
  recovery_target: 'EBAY_DE:NL',
  planned_at: new Date().toISOString(),
  plan,
  marketplaces: {
    'EBAY_DE:NL': {
      planned_queries: plan.map(query => ({ query, status: 'OPEN', attempts: 0 })),
      answered_queries: [],
      open_queries: plan.length,
      api_calls: 0,
      raw_results: 0,
      client_passed: 0,
      client_rejected: 0,
      client_rejection_reasons: {},
      rejected_items: [],
      items_seen: 0,
      errors: [],
      last_error: null,
      last_attempt_at: null
    }
  },
  candidates: { active: [], review: [], rejected: [] },
  complete: false,
  decision: null
};

const result = await search.searchPart({ partNumber: PART, knownPart, ledger, mode: 'exact', maxQueries: 1 });
writeJson(path.join(outDir, 'recovery_nl_checkpoint_00001903421.json'), result.ledger);
evidenceRegistry.save();

const active = (result.candidates?.active || []).map(offer => ({
  part_number: PART,
  marketplace: offer.marketplace || offer.marketplaceId || 'EBAY_DE',
  marketplaceId: offer.marketplace || offer.marketplaceId || 'EBAY_DE',
  ...offer,
  ships_to_nl: offer.ships_to_nl === true,
  ships_to_de: offer.ships_to_de === true,
  shipping_nl_decision: offer.shipping_nl_decision,
  shipping_de_decision: offer.shipping_de_decision,
  shipping_nl_evidence: offer.shipping_nl_evidence,
  shipping_de_evidence: offer.shipping_de_evidence,
  decision: 'ACCEPT',
  status: 'ACTIVE',
  source: 'PHASE123_NL_RECOVERY'
}));
if (active.length > 0) {
  saveEbayOfferStoreStreaming(path.join(outDir, 'recovery_nl_run_store.json'), active, {
    campaignId: process.env.EBAY_EPN_CAMPAIGN_ID
  });
}
const quotaAfter = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'recovery_nl_00001903421.json'), {
  schema_version: 'phase123-nl-recovery-v1',
  part_number: PART,
  target: 'EBAY_DE:NL',
  classification_summary: {
    part_number: classification.part_number,
    product_type: classification.type
  },
  quota_before_remaining: quotaBefore.search_quota?.remaining ?? null,
  quota_after_remaining: quotaAfter.search_quota?.remaining ?? null,
  search_calls: apiClient.httpRequests.search,
  get_item_calls: apiClient.httpRequests.get_item,
  decision: result.decision,
  active_count: active.length,
  review_count: result.candidates?.review?.length || 0,
  rejected_count: result.candidates?.rejected?.length || 0,
  active,
  review: (result.candidates?.review || []).map(offer => ({
    item_id: offer.item_id,
    marketplace: offer.marketplace,
    decision: offer.decision,
    reason_codes: offer.reason_codes || [],
    shipping_nl_decision: offer.shipping_nl_decision,
    shipping_de_decision: offer.shipping_de_decision,
    shipping_nl_evidence: offer.shipping_nl_evidence || null,
    shipping_de_evidence: offer.shipping_de_evidence || null
  })),
  rejected: result.candidates?.rejected || []
});
console.log(JSON.stringify({
  part: PART,
  decision: result.decision,
  active: active.length,
  review: result.candidates?.review?.length || 0,
  rejected: result.candidates?.rejected?.length || 0,
  quota_before_remaining: quotaBefore.search_quota?.remaining ?? null,
  quota_after_remaining: quotaAfter.search_quota?.remaining ?? null
}, null, 2));
