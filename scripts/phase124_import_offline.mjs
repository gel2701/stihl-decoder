#!/usr/bin/env node
/**
 * scripts/phase124_import_offline.mjs
 *
 * Phase 124 — add-only activation of stored candidates that the existing
 * engine accepts from already stored evidence (0 Browse API calls).
 *
 * Uses the existing EbayHighVolumeEngine, evidence registry, offer store and
 * MeasuredOfferImporter. No new search engine and no duplicate ACTIVE record.
 */

import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import {
  loadProductionDeliveryMarkets,
  importMeasuredOffers,
  resolveCommittedArchivePath
} from '../src/affiliate/MeasuredOfferImporter.js';
import {
  saveEbayOfferStoreStreaming,
  loadEbayOfferStore,
  loadEbayStoreSummary
} from '../src/affiliate/EbayOfferStore.js';

const CAMPAIGN = '5339245312';
const outDir = path.join(projectRoot, 'output', 'phase124');
const readJson = filePath => JSON.parse(fs.readFileSync(filePath, 'utf8'));
const writeJson = (filePath, value) => fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
const norm = value => String(value || '').replace(/[^0-9]/g, '');

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const reevaluation = readJson(path.join(outDir, 'review_reevaluation.json'));
const snapshot = readJson(path.join(outDir, 'buyable_before.json'));
const quotaGate = readJson(path.join(outDir, 'quota_gate.json'));
const workstock = readJson(path.join(projectRoot, 'output', 'phase123', 'commercial_workstock.json'));
const workstockByPart = new Map((workstock.candidates || []).map(row => [norm(row.part_number), row]));
const needsDoc = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {} });

const acceptedParts = (reevaluation.workstock_stored_candidates.accepted_candidates || []).map(row => row.part_number);
const acceptedCandidates = (reevaluation.workstock_stored_candidates.per_candidate || [])
  .filter(row => row.decision === 'ACCEPT' && acceptedParts.includes(row.part_number));
if (acceptedCandidates.length === 0) {
  console.log(JSON.stringify({ ok: true, message: 'NO_OFFLINE_ACCEPTED_CANDIDATES', imported: 0 }, null, 2));
  process.exit(0);
}

const evidenceRegistry = new EbayEvidenceRegistry({
  path: path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json')
});
const engine = new EbayHighVolumeEngine({
  apiClient: {},
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: false,
  maxEnrichments: 0,
  evidenceRegistry
});

const activeOffers = [];
const recoveryDetails = [];
const deliveryMarkets = loadProductionDeliveryMarkets(snapshot);
const storedByPartLookup = (target) => {
  const part = norm(target.part_number);
  return Object.values(needsDoc.items || {}).find(item => (
    norm(item.part_number) === part
    && (item.listing_id === target.item_id || item.raw_item?.item_id === target.item_id)
  )) || null;
};
for (const candidate of acceptedCandidates) {
  const part = norm(candidate.part_number);
  const stored = storedByPartLookup(candidate);
  if (!stored) throw new Error(`Stored candidate missing for ${part} ${candidate.item_id}`);
  const raw = stored.raw_item || {};
  const detail = evidenceRegistry.get(candidate.item_id);
  const item = detail ? { ...raw, item_detail: detail } : raw;
  const partRow = workstockByPart.get(part) || {};
  const knownPart = {
    part_number: part,
    description: `${partRow.part_description || ''} ${partRow.part_name || ''}`.trim(),
    category: partRow.part_category || '',
    models: Array.isArray(partRow.compatible_models) ? partRow.compatible_models : []
  };
  const classification = engine.classifyPart(part, [knownPart]);
  const verdict = engine.evaluateOffer(item, part, classification, { evaluateBothMarkets: true });
  if (verdict.decision !== 'ACCEPT' || !verdict.offer) {
    throw new Error(`Offline candidate ${part} ${candidate.item_id} did not ACCEPT: ${verdict.decision} ${JSON.stringify(verdict.reason_codes)}`);
  }
  const offer = {
    part_number: part,
    marketplace: candidate.marketplace,
    marketplaceId: candidate.marketplace,
    ...verdict.offer,
    match_type: verdict.match_type,
    decision: 'ACCEPT',
    status: 'ACTIVE',
    source: 'PHASE124_OFFLINE_EVIDENCE_REUSE',
    commercial_priority: { group: partRow.phase123_priority || null, rank: partRow.rank ?? null }
  };
  activeOffers.push(offer);
  recoveryDetails.push({
    part_number: part,
    marketplace: candidate.marketplace,
    item_id: candidate.item_id,
    title: offer.title,
    match_type: verdict.match_type,
    brand: offer.brand,
    seller_name: offer.seller_name,
    ships_to_nl: offer.ships_to_nl === true,
    ships_to_de: offer.ships_to_de === true,
    shipping_nl_decision: offer.shipping_nl_decision,
    shipping_de_decision: offer.shipping_de_decision,
    shipping_nl_evidence: offer.shipping_nl_evidence || null,
    shipping_de_evidence: offer.shipping_de_evidence || null,
    affiliate_url: offer.affiliate_url,
    baseline_delivery_markets: deliveryMarkets[part] || [],
    detail_source: detail ? 'EBAY_EVIDENCE_REGISTRY_REUSE' : 'STORED_CANDIDATE_RAW_ITEM',
    network_calls: 0
  });
  console.log(`[phase124-import] accepted part=${part} item=${candidate.item_id} nl=${offer.ships_to_nl} de=${offer.ships_to_de} match=${verdict.match_type}`);
}

const runStorePath = path.join(outDir, 'run_store.json');
const runStoreWrite = saveEbayOfferStoreStreaming(runStorePath, activeOffers, { campaignId: CAMPAIGN });
const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
const archivePath = resolveCommittedArchivePath(projectRoot);
const archiveBefore = loadEbayOfferStore(archivePath);
const archiveBeforeActive = archiveBefore.offers.filter(offer => String(offer.status || '').toUpperCase() === 'ACTIVE').length;

const receipt = importMeasuredOffers({
  measured: activeOffers.map(offer => ({
    part_number: offer.part_number,
    marketplace: offer.marketplace,
    item_id: offer.item_id
  })),
  sourceStorePath: runStorePath,
  productionSnapshot: snapshot,
  archivePath,
  campaignId: CAMPAIGN,
  includeRunStoreDeltas: false
});
const archiveAfter = loadEbayOfferStore(archivePath);
const archiveSummaryAfter = loadEbayStoreSummary(archivePath, { includeRows: false });

const finalReceipt = {
  ...receipt,
  phase124_offline_recovery: {
    network_calls: 0,
    quota_gate_decision: quotaGate.decision,
    usable_search_budget: quotaGate.usable_search_budget,
    accepted_candidates: recoveryDetails,
    run_store: {
      path: path.relative(projectRoot, runStorePath),
      write: runStoreWrite,
      active_offers: runStoreSummary.active,
      active_parts: runStoreSummary.activeParts.size
    },
    archive_active_before: archiveBeforeActive,
    archive_active_after_verified: archiveSummaryAfter.active,
    no_duplicate_active: receipt.import.added === archiveSummaryAfter.active - archiveBeforeActive
  }
};
writeJson(path.join(outDir, 'ebay_import_receipt.json'), finalReceipt);
writeJson(path.join(outDir, 'offline_recovery.json'), {
  schema_version: 'phase124-offline-recovery-v1',
  phase: '124',
  generated_at: new Date().toISOString(),
  network_calls: 0,
  recovered: recoveryDetails,
  run_store_write: runStoreWrite,
  import: finalReceipt.import,
  archive: finalReceipt.archive,
  classifications: finalReceipt.classifications
});
console.log(JSON.stringify({
  classified: finalReceipt.counts,
  import: finalReceipt.import,
  archive: finalReceipt.archive,
  imported: finalReceipt.imported,
  no_duplicate_active: finalReceipt.phase124_offline_recovery.no_duplicate_active
}, null, 2));
