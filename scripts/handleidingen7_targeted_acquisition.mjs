#!/usr/bin/env node
/**
 * HANDLEIDINGEN-7 — small targeted acquisition for existing open
 * NEEDS_EVIDENCE candidates after all existing ACTIVE visibility work.
 *
 * Reuses the existing evidence registry and engine rules:
 *  - fresh registry evidence is reused without an API call;
 *  - only stale/missing listing detail is fetched with getItem;
 *  - identity, shipping and affiliate rules stay in evaluateOffer();
 *  - accepted offers go to an add-only run store for the existing importer;
 *  - the open ledger is not rewritten here.
 */
import fs from 'node:fs';
import path from 'node:path';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';

const CAMPAIGN = '5339245312';
const MAX_CALLS = 8;
const RESERVE_CALLS = 400;
const OUT_DIR = path.join(projectRoot, 'output', 'handleidingen-7', 'ebay');
const RUN_STORE_PATH = path.join(OUT_DIR, 'run_store_search.json');
const EVIDENCE_PATH = path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json');
const LEDGER_PATH = path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json');
const CATALOG_PATH = path.join(projectRoot, 'data', 'parts_catalog.json');
const MAINTENANCE_PATH = path.join(projectRoot, 'data', 'maintenance_commerce.json');

const TARGETS = [
  { part_number: '11141227400', listing_ids: ['v1|167054477125|0', 'v1|277545091464|0'] },
  { part_number: '41401210800', listing_ids: ['v1|156636738404|0', 'v1|156470209016|0'] },
  { part_number: '41801215800', listing_ids: ['v1|406309157824|0'] },
  { part_number: '11203581800', listing_ids: ['v1|298339782901|0', 'v1|296702003667|0'] }
];

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

fs.mkdirSync(OUT_DIR, { recursive: true });
const ledger = readJson(LEDGER_PATH, { items: {} });
const ledgerRows = Object.values(ledger.items || {});
const catalog = readJson(CATALOG_PATH, { parts: [] });
const maintenance = readJson(MAINTENANCE_PATH, { models: {} });

function officialManualEvidence(partNumber) {
  const evidence = [];
  for (const model of Object.values(maintenance.models || {})) {
    for (const item of model.items || []) {
      for (const part of item.parts || []) {
        if (norm(part.part_number) !== partNumber) continue;
        if (!model.model_name || !item.manual?.document_id || item.manual.page == null) continue;
        evidence.push({
          model: model.model_name,
          document_id: item.manual.document_id,
          revision: item.manual.revision || null,
          page: item.manual.page,
          url: item.manual.page_url || null,
          basis: part.match_basis || null
        });
      }
    }
  }
  return evidence;
}

const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
const evidenceRegistry = new EbayEvidenceRegistry({ path: EVIDENCE_PATH });
const engine = new EbayHighVolumeEngine({
  apiClient,
  marketplaces: ['EBAY_NL'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: true,
  maxEnrichments: MAX_CALLS,
  evidenceRegistry
});

const quotaBefore = await apiClient.getRateLimitQuota();
writeJson(path.join(OUT_DIR, 'quota_before.json'), quotaBefore);
const remaining = quotaBefore.search_quota?.remaining ?? null;
if (quotaBefore.blocked === true || (remaining != null && remaining - RESERVE_CALLS < MAX_CALLS)) {
  const stopped = {
    schema_version: 'handleidingen-7-targeted-acquisition-v1',
    generated_at: new Date().toISOString(),
    stopped_reason: 'QUOTA_RESERVE_OR_BLOCKED',
    quota_before: quotaBefore,
    reserve_calls: RESERVE_CALLS,
    max_calls: MAX_CALLS,
    calls_this_invocation: { total: 0, get_item: 0, search: 0 },
    accepted: [],
    results: []
  };
  writeJson(path.join(OUT_DIR, 'acquisition.json'), stopped);
  console.log(JSON.stringify(stopped, null, 2));
  process.exit(0);
}

const startHttp = { ...apiClient.httpRequests };
const startTime = new Date().toISOString();
const callsUsed = () => ((apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0))
  + ((apiClient.httpRequests.search || 0) - (startHttp.search || 0))
  + ((apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0));

const accepted = [];
const results = [];
let stoppedReason = null;

for (const target of TARGETS) {
  const part = target.part_number;
  const catalogPart = (catalog.parts || []).find((p) => norm(p.part_number) === part) || null;
  const summary = PartCatalogResolver.getPartCompatibilitySummary(part);
  const manualEvidence = officialManualEvidence(part);
  const knownPart = {
    part_number: part,
    description: catalogPart?.part_name || '',
    category: '',
    models: (summary?.compatible_models || []).map((m) => m.model_name),
    official_manual_models: manualEvidence.map((entry) => entry.model),
    official_manual_evidence: manualEvidence
  };
  const classification = engine.classifyPart(part, [knownPart]);

  for (const itemId of target.listing_ids) {
    if (callsUsed() >= MAX_CALLS) {
      stoppedReason = 'MAX_CALLS_REACHED';
      results.push({ part_number: part, item_id: itemId, status: 'DEFERRED_MAX_CALLS' });
      continue;
    }
    const row = ledgerRows.find((entry) => norm(entry.part_number) === part
      && entry.listing_id === itemId
      && String(entry.marketplace || 'EBAY_NL') === 'EBAY_NL');
    if (!row) {
      results.push({ part_number: part, item_id: itemId, status: 'LEDGER_ROW_MISSING' });
      continue;
    }
    const raw = row.raw_item || {};
    const item = {
      itemId,
      item_id: itemId,
      marketplace: 'EBAY_NL',
      marketplaceId: 'EBAY_NL',
      title: raw.title || row.title || '',
      mpn: raw.mpn || '',
      brand: raw.brand || '',
      manufacturer: raw.manufacturer || '',
      gtin: raw.gtin || null,
      price: raw.price != null ? { value: Number(raw.price), currency: raw.currency || 'EUR' } : null,
      seller: { username: raw.seller_name || '' },
      condition: raw.condition || null,
      quantity: raw.quantity ?? null,
      itemAffiliateWebUrl: raw.affiliate_url || raw.item_url || '',
      affiliate_url: raw.affiliate_url || raw.item_url || '',
      item_url: raw.item_url || '',
      shippingOptions: Array.isArray(raw.shipping_options) ? raw.shipping_options : [],
      aspects: Array.isArray(raw.aspects) ? raw.aspects : [],
      ships_to_nl: raw.ships_to_nl,
      shipping_status: raw.shipping_status,
      shipping_evidence: raw.shipping_evidence,
      shipping_cost_nl: raw.shipping_cost_nl ?? null,
      ledger_key: row.key,
      ledger_evidence_gaps: Array.isArray(row.evidence_gaps) ? row.evidence_gaps : []
    };
    const beforeVerdict = engine.evaluateOffer(item, part, classification, { market: 'NL' });
    let enrichedItem = item;
    let enrichmentSource = null;
    if (beforeVerdict.decision !== 'ACCEPT') {
      const cached = evidenceRegistry.get(itemId);
      const enrichment = await engine.enrichCandidate(item, { evidenceRegistry });
      if (enrichment) {
        enrichedItem = enrichment.item;
        enrichmentSource = enrichment.source || (cached ? 'REGISTRY' : 'GET_ITEM');
      }
    }
    const verdict = engine.evaluateOffer(enrichedItem, part, classification, { market: 'NL' });
    let savedOffer = null;
    if (verdict.decision === 'ACCEPT' && verdict.offer) {
      savedOffer = {
        part_number: part,
        marketplace: 'EBAY_NL',
        marketplaceId: 'EBAY_NL',
        vendor: 'ALL',
        ...verdict.offer,
        item_id: itemId,
        decision: 'ACCEPT',
        status: 'ACTIVE',
        source: 'HANDLEIDINGEN7_TARGETED_GETITEM'
      };
      accepted.push(savedOffer);
    }
    results.push({
      part_number: part,
      catalog_name: catalogPart?.part_name || null,
      fitment_count: (summary?.compatible_models || []).reduce((sum, m) => sum + (m.fitment_count || 0), 0),
      item_id: itemId,
      ledger_key: row.key,
      title: enrichedItem.title || item.title,
      marketplace: 'EBAY_NL',
      before_decision: beforeVerdict.decision,
      before_reason_codes: beforeVerdict.reason_codes,
      evidence_gaps_before: beforeVerdict.evidence_gaps,
      enrichment: enrichmentSource,
      decision: verdict.decision,
      status: verdict.status,
      match_type: verdict.match_type || null,
      reason_codes: verdict.reason_codes,
      first_blocking_step: verdict.first_blocking_step || null,
      evidence_gaps: verdict.evidence_gaps,
      mpn_after: enrichedItem.mpn || '',
      aspects_after: Array.isArray(enrichedItem.aspects) ? enrichedItem.aspects.map((a) => `${a.name}=${a.value}`).slice(0, 12) : [],
      shipping_evidence_confirmed: Boolean(enrichedItem.item_detail?.shipping_options?.length || enrichedItem.shipping_evidence?.confirmed),
      offer_saved: savedOffer ? { item_id: savedOffer.item_id, title: savedOffer.title, price: savedOffer.item_price, url: savedOffer.affiliate_url } : null
    });
    console.log(`[handleidingen-7] part=${part} item=${itemId} parent=${beforeVerdict.decision} enrich=${enrichmentSource || 'none'} decision=${verdict.decision} reasons=${verdict.reason_codes.join(',')} calls=${callsUsed()}`);
  }
}

if (accepted.length > 0) {
  saveEbayOfferStoreStreaming(RUN_STORE_PATH, accepted, { campaignId: CAMPAIGN });
}
const quotaAfter = await apiClient.getRateLimitQuota();
writeJson(path.join(OUT_DIR, 'quota_after.json'), quotaAfter);

const output = {
  schema_version: 'handleidingen-7-targeted-acquisition-v1',
  generated_at: new Date().toISOString(),
  started_at: startTime,
  campaign_id: CAMPAIGN,
  policy: 'Small targeted batch after all existing ACTIVE visibility recovery; reuse fresh registry evidence; getItem only for missing/stale evidence; open ledger is not rewritten; only evaluateOffer ACCEPT enters the add-only run store.',
  reserve_calls: RESERVE_CALLS,
  max_calls: MAX_CALLS,
  calls_this_invocation: {
    get_item: (apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0),
    search: (apiClient.httpRequests.search || 0) - (startHttp.search || 0),
    get_items: (apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0),
    total: callsUsed()
  },
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  stopped_reason: stoppedReason,
  accepted_count: accepted.length,
  accepted_parts: [...new Set(accepted.map((o) => o.part_number))],
  run_store_path: accepted.length > 0 ? path.relative(projectRoot, RUN_STORE_PATH) : null,
  results
};
writeJson(path.join(OUT_DIR, 'acquisition.json'), output);
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(OUT_DIR, 'acquisition.json')),
  calls_this_invocation: output.calls_this_invocation,
  accepted_count: output.accepted_count,
  accepted_parts: output.accepted_parts,
  stopped_reason: output.stopped_reason,
  results: output.results.map((r) => ({
    part: r.part_number,
    item: r.item_id,
    enrich: r.enrichment,
    decision: r.decision,
    match: r.match_type,
    reasons: r.reason_codes,
    gaps: r.evidence_gaps
  }))
}, null, 2));
