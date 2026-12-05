/**
 * src/affiliate/EbayLiveRecoveryRunner.js
 *
 * Phase 108C — Resumable, memory-safe eBay recovery runner for NEEDS_EVIDENCE
 * batches (Batch B: output/phase108/batches/ebay_ne_146_render.json).
 *
 * Design invariants:
 *  - Reuses EbayBrowseApiClient, EbayHighVolumeEngine, OfferEvidenceMatcher,
 *    EbayShippingEvidence, EbayEvidenceRegistry, EbayShippingEvidenceRegistry,
 *    EbayResumablePartSearch and saveEbayOfferStore — zero parallel logic.
 *  - Measures Browse API quota BEFORE starting via Developer Analytics
 *    (/rate_limit/); aborts without spending Browse quota if exhausted.
 *  - Persists atomic checkpoints per completed item check and per part under
 *    <outDir>/batches/<batchId>_progress.json so resume never repeats API calls.
 *  - Stops immediately on HTTP 429 with rate-limit metadata and unfinished state
 *    preserved; preserves every pre-existing ACTIVE offer and never duplicates.
 *
 * Phase 108D — container-wide memory safety:
 *  - Every heavy phase (registry load, API request, result publication) is
 *    checked against the *container* cgroup limit instead of the 400 MiB
 *    process RSS budget, which ignored the ~348 MiB production web server;
 *  - on insufficient capacity the run persists its checkpoint, spends no
 *    further API requests, keeps every proven offer and stops controlled with
 *    status CONTAINER_MEMORY_BUDGET;
 *  - every runner that writes the same persistent store serialises on one
 *    global atomic store lock, not only on a lock per batch id;
 *  - the closing report counts the store incrementally instead of reloading
 *    the whole offer store a second time (OOM-safe publication);
 *  - candidates that already carry independent OEM evidence are processed
 *    first (order only: no evidence norm, cap or Two-Gate rule is relaxed).
 */

import fs from 'node:fs';
import path from 'node:path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { OFFER_STATUSES } from './OfferEvidenceMatcher.js';
import { SHIPPING_STATUS } from './EbayShippingEvidence.js';
import { EbayHighVolumeEngine } from './EbayHighVolumeEngine.js';
import { EbayEvidenceRegistry } from './EbayEvidenceRegistry.js';
import { EbayShippingEvidenceRegistry } from './EbayShippingEvidenceRegistry.js';
import { EbayResumablePartSearch } from './EbayPlannedSearch.js';
import { ebayOfferKey, loadEbayOfferStore, saveEbayOfferStore } from './EbayOfferStore.js';
import {
  getEbayEvidenceRegistryPath,
  getEbayOfferStorePath,
  getEbayShippingEvidencePath
} from './AffiliateStoragePaths.js';
import {
  ContainerMemoryGuard,
  MEMORY_GUARD_STATUS
} from './ContainerMemoryGuard.js';
import { acquireAffiliateStoreLock } from './AffiliateStoreLock.js';

const RATE_LIMIT_RE = /HTTP 429|Too many requests|rate limit/i;
const UNAVAILABLE_RE = /HTTP 404|returned no item|not found/i;
const DEFAULT_MEMORY_BUDGET_MB = 400;
const DEFAULT_TIME_BUDGET_MS = 280000;
const DEFAULT_BATCH_DELAY_MS = 120;

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

/**
 * Independent-evidence score used only for processing order (never for a
 * decision): validated GTIN first, then a GHS archive source, then a dealer
 * source. Stable sort keeps the batch order among equal scores.
 */
function independentEvidenceScore(entry, enrichmentByPart) {
  const partNumber = PartNormalizer.normalizePartNumber(entry?.part_number);
  const enrich = partNumber ? enrichmentByPart.get(partNumber) : null;
  const independent = {
    ...(enrich?.independent_evidence || {}),
    ...(entry?.independent_evidence || {})
  };
  let score = 0;
  if (Array.isArray(independent.validated_gtins) && independent.validated_gtins.length > 0) score += 4;
  if (independent.ghs_source_url) score += 2;
  if (independent.dealer_source_url) score += 1;
  return score;
}

function writeJsonAtomic(filePath, data, indent = 2) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, indent).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return filePath && fs.existsSync(filePath)
      ? JSON.parse(fs.readFileSync(filePath, 'utf8'))
      : fallback;
  } catch {
    return fallback;
  }
}

function isRateLimitedResponse(res) {
  if (!res || res.success) return false;
  if (Number(res.http_status) === 429 || Number(res.rate_limit?.http_status) === 429) return true;
  return Array.isArray(res.errors) && res.errors.some(err => RATE_LIMIT_RE.test(String(err || '')));
}

function extractMpnSummary(detail, item, targetPart) {
  const mpns = [...new Set([
    item?.mpn,
    detail?.mpn,
    ...(Array.isArray(detail?.mpns) ? detail.mpns : [])
  ].filter(v => typeof v === 'string' && v.trim()))];
  const compactMpns = mpns.map(m => m.replace(/[\s\-./]/g, ''));
  return {
    declared_mpns: mpns,
    exact_mpn_match: compactMpns.includes(targetPart),
    conflicting_mpn: compactMpns.some(m => /^\d{11}$/.test(m) && m !== targetPart)
  };
}

function extractGtinSummary(detail, item, validatedGtins = []) {
  const listingGtins = [...new Set([
    item?.gtin,
    detail?.gtin,
    ...(Array.isArray(detail?.gtins) ? detail.gtins : [])
  ].map(g => String(g || '').replace(/\D/g, '')).filter(g => g.length >= 8))];
  const known = new Set((validatedGtins || []).map(g => String(g || '').replace(/\D/g, '')).filter(g => g.length >= 8));
  const matched = listingGtins.filter(g => known.has(g));
  return {
    listing_gtins: listingGtins,
    validated_catalog_gtins: [...known],
    gtin_corroborated: matched.length > 0,
    matched_gtins: matched
  };
}

/**
 * Loads optional independent cross-reference evidence (GHS, dealer, validated GTINs,
 * official models) from enriched_ebay_146_candidates.json & parts_catalog.json
 * without loading massive Amazon workspace caches.
 */
export function loadLightweightEnrichmentMap(options = {}) {
  const byPart = new Map();
  const enrichPath = options.enrichmentPath || null;
  const catalogPath = options.catalogPath || null;

  const enrichDoc = readJsonSafe(enrichPath, null);
  for (const cand of (Array.isArray(enrichDoc?.candidates) ? enrichDoc.candidates : [])) {
    const pn = PartNormalizer.normalizePartNumber(cand.part_number);
    if (!pn) continue;
    byPart.set(pn, {
      part_name: cand.part_name || '',
      models: Array.isArray(cand.models) ? cand.models : [],
      independent_evidence: cand.independent_evidence || {},
      ebay_items: Array.isArray(cand.ebay_items) ? cand.ebay_items : []
    });
  }

  const catalogByPart = new Map();
  const catDoc = readJsonSafe(catalogPath, null);
  const catList = Array.isArray(catDoc) ? catDoc : (Array.isArray(catDoc?.parts) ? catDoc.parts : []);
  for (const row of catList) {
    const pn = PartNormalizer.normalizePartNumber(row?.part_number);
    if (!pn) continue;
    catalogByPart.set(pn, {
      part_name: row.part_name || row.description || '',
      category: row.category || ''
    });
  }

  return { enrichmentByPart: byPart, catalogByPart };
}

export class EbayLiveRecoveryRunner {
  constructor(options = {}) {
    if (!options.apiClient) throw new Error('[EbayLiveRecoveryRunner] apiClient is required');
    this.apiClient = options.apiClient;
    this.storePath = options.storePath || getEbayOfferStorePath();
    this.evidencePath = options.evidencePath || getEbayEvidenceRegistryPath();
    this.shippingEvidencePath = options.shippingEvidencePath || getEbayShippingEvidencePath();
    this.outDir = path.resolve(options.outDir || path.join(process.cwd(), 'output', 'phase108'));
    this.batchId = options.batchId || 'ebay_ne_146_render';
    this.dryRun = options.dryRun === true;
    this.reset = options.reset === true;
    this.skipQuotaCheck = options.skipQuotaCheck === true;
    this.allowSearchFallback = options.allowSearchFallback !== false;
    this.confirmUnknownShippingViaSearch = options.confirmUnknownShippingViaSearch !== false;
    this.maxParts = Number.isFinite(Number(options.maxParts)) ? Math.max(1, Number(options.maxParts)) : Infinity;
    this.timeBudgetMs = Number.isFinite(Number(options.timeBudgetMs)) ? Math.max(1000, Number(options.timeBudgetMs)) : DEFAULT_TIME_BUDGET_MS;
    this.memoryBudgetMb = Number.isFinite(Number(options.memoryBudgetMb)) ? Math.max(128, Number(options.memoryBudgetMb)) : DEFAULT_MEMORY_BUDGET_MB;
    this.batchDelayMs = Number.isFinite(Number(options.batchDelayMs)) ? Math.max(0, Number(options.batchDelayMs)) : DEFAULT_BATCH_DELAY_MS;
    this.sleepFn = options.sleepFn || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.prioritizeEvidence = options.prioritizeEvidence !== false;
    this.memoryGuard = options.memoryGuard || new ContainerMemoryGuard({
      reserveMb: options.memoryReserveMb,
      minAvailableMb: options.minAvailableMemoryMb,
      processBudgetMb: this.memoryBudgetMb,
      containerLimitMb: options.containerLimitMb,
      readContainer: options.readContainerMemory,
      rssMb: options.rssMb
    });
    this.storeCountsBefore = null;
    this.storeCountsForecast = null;
    this.lockHandle = null;

    this.evidenceRegistry = options.evidenceRegistry || new EbayEvidenceRegistry({ path: this.evidencePath });
    this.shippingRegistry = options.shippingRegistry || new EbayShippingEvidenceRegistry({ path: this.shippingEvidencePath });
    this.engine = options.engine || new EbayHighVolumeEngine({
      apiClient: this.apiClient,
      evidenceRegistry: this.evidenceRegistry,
      batchDelayMs: this.batchDelayMs
    });
    this.searchRunner = new EbayResumablePartSearch({
      apiClient: this.apiClient,
      engine: this.engine,
      evidenceRegistry: this.evidenceRegistry,
      marketplaces: ['EBAY_NL', 'EBAY_DE'],
      enrich: true,
      maxEnrichments: 6
    });

    this.batchesDir = path.join(this.outDir, 'batches');
    fs.mkdirSync(this.batchesDir, { recursive: true });
    this.progressFile = path.join(this.batchesDir, `${this.batchId}_progress.json`);
    this.resultFile = path.join(this.batchesDir, `${this.batchId}_result.json`);
    this.auditFile = path.join(this.batchesDir, `${this.batchId}_audit.json`);
    // Phase 108D: the lock is keyed by the store path (global), so two
    // different batches can never rewrite the same persistent store.
    this.lockFile = `${this.storePath}.lock`;
  }

  acquireLock() {
    this.lockHandle = acquireAffiliateStoreLock({
      storePath: this.storePath,
      kind: 'EBAY_LIVE_RECOVERY_RUNNER',
      batchId: this.batchId,
      reset: this.reset
    });
    this.lockFile = this.lockHandle.lock_path;
  }

  releaseLock() {
    if (!this.lockHandle) {
      this.lockHandle = null;
      return;
    }
    this.lockHandle.release();
    this.lockHandle = null;
  }

  /**
   * Counts offers from an already-loaded store document (no reload).
   * @param {Object} storeDoc
   * @returns {{ offers_total: number, active_total: number, active_nl: number, active_de: number }}
   */
  countStore(storeDoc) {
    const offers = Array.isArray(storeDoc?.offers) ? storeDoc.offers : [];
    const active = offers.filter(offer => offer.status === OFFER_STATUSES.ACTIVE);
    return {
      offers_total: offers.length,
      active_total: active.length,
      active_nl: active.filter(offer => offer.marketplace === 'EBAY_NL').length,
      active_de: active.filter(offer => offer.marketplace === 'EBAY_DE').length
    };
  }

  loadProgress() {
    if (!this.reset) {
      const parsed = readJsonSafe(this.progressFile, null);
      if (parsed && String(parsed.batch_id) === this.batchId) {
        return {
          ...parsed,
          processed_parts: Array.isArray(parsed.processed_parts) ? parsed.processed_parts : [],
          checked_items: parsed.checked_items && typeof parsed.checked_items === 'object' ? parsed.checked_items : {},
          checked_searches: parsed.checked_searches && typeof parsed.checked_searches === 'object' ? parsed.checked_searches : {},
          search_ledgers: parsed.search_ledgers && typeof parsed.search_ledgers === 'object' ? parsed.search_ledgers : {},
          accepted_offers: Array.isArray(parsed.accepted_offers) ? parsed.accepted_offers : [],
          needs_evidence_offers: Array.isArray(parsed.needs_evidence_offers) ? parsed.needs_evidence_offers : [],
          rejected_offers: Array.isArray(parsed.rejected_offers) ? parsed.rejected_offers : [],
          audit_by_part: parsed.audit_by_part && typeof parsed.audit_by_part === 'object' ? parsed.audit_by_part : {},
          api_calls: parsed.api_calls && typeof parsed.api_calls === 'object'
            ? parsed.api_calls
            : { oauth_and_quota: 0, get_item: 0, search: 0, get_item_reused: 0 }
        };
      }
    }
    return {
      batch_id: this.batchId,
      started_at: new Date().toISOString(),
      updated_at: null,
      processed_parts: [],
      checked_items: {},
      checked_searches: {},
      search_ledgers: {},
      accepted_offers: [],
      needs_evidence_offers: [],
      rejected_offers: [],
      audit_by_part: {},
      api_calls: { oauth_and_quota: 0, get_item: 0, search: 0, get_item_reused: 0 },
      quota_before: null,
      quota_after: null,
      rate_limited: false,
      rate_limited_at: null,
      rate_limited_part: null,
      rate_limited_reason: null,
      complete: false
    };
  }

  persistCheckpoint(progress) {
    progress.updated_at = new Date().toISOString();
    writeJsonAtomic(this.progressFile, progress, 2);
    this.evidenceRegistry.save(this.evidencePath);
    this.shippingRegistry.save(this.shippingEvidencePath);
  }

  async resolveDetailForItem({ itemId, marketplace, progress }) {
    const checkKey = `${marketplace}:${itemId}`;
    const existingDetail = this.evidenceRegistry.get(itemId);
    if (existingDetail && (!existingDetail.marketplace || existingDetail.marketplace === marketplace)) {
      progress.api_calls.get_item_reused += 1;
      progress.checked_items[checkKey] = {
        status: 'DONE',
        source: 'EVIDENCE_REGISTRY',
        checked_at: existingDetail.fetched_at || new Date().toISOString()
      };
      return { ok: true, detail: existingDetail, source: 'EVIDENCE_REGISTRY', rateLimited: false };
    }

    const prevCheck = progress.checked_items[checkKey];
    if (prevCheck && prevCheck.status === 'UNAVAILABLE') {
      return { ok: false, unavailable: true, error: prevCheck.error || 'PREVIOUSLY_UNAVAILABLE', rateLimited: false };
    }

    const apiMemory = this.memoryGuard.check('BEFORE_API_REQUEST');
    if (!apiMemory.ok) {
      return { ok: false, memoryStop: true, memory: apiMemory, error: 'CONTAINER_MEMORY_BUDGET', rateLimited: false };
    }

    if (this.batchDelayMs > 0) await this.sleepFn(this.batchDelayMs);
    progress.api_calls.get_item += 1;
    const res = await this.apiClient.getItem(itemId, { marketplace, fieldgroupsProduct: true });

    if (isRateLimitedResponse(res)) {
      return { ok: false, rateLimited: true, error: res.errors?.[0] || 'HTTP 429', rate_limit: res.rate_limit || null };
    }
    if (!res.success || !res.item) {
      const err = res.errors?.[0] || 'GET_ITEM_FAILED';
      const unavailable = UNAVAILABLE_RE.test(err);
      progress.checked_items[checkKey] = {
        status: unavailable ? 'UNAVAILABLE' : 'ERROR',
        error: err,
        checked_at: new Date().toISOString()
      };
      return { ok: false, unavailable, error: err, rateLimited: false };
    }

    const detail = { ...res.item, marketplace: res.item.marketplace || marketplace };
    this.evidenceRegistry.record(itemId, detail);
    progress.checked_items[checkKey] = {
      status: 'DONE',
      source: 'GET_ITEM',
      checked_at: detail.fetched_at || new Date().toISOString()
    };
    return { ok: true, detail, source: 'GET_ITEM', rateLimited: false };
  }

  async confirmShippingViaBrowse({ partNumber, marketplace, itemId, catalogModels, verifiedReplacements, validatedGtins, progress }) {
    const searchKey = `${marketplace}:${partNumber}`;
    const cachedShip = this.shippingRegistry.get(itemId, marketplace);
    if (cachedShip) return { confirmed: true, evidence: cachedShip, rateLimited: false };

    const priorSearch = progress.checked_searches[searchKey];
    if (priorSearch) {
      return {
        confirmed: Array.isArray(priorSearch.item_ids) && priorSearch.item_ids.includes(itemId),
        evidence: priorSearch.delivery_evidence || null,
        rateLimited: false
      };
    }

    const shipMemory = this.memoryGuard.check('BEFORE_API_REQUEST');
    if (!shipMemory.ok) {
      return { confirmed: false, memoryStop: true, memory: shipMemory, rateLimited: false };
    }

    const formatted = `${partNumber.slice(0, 4)} ${partNumber.slice(4, 7)} ${partNumber.slice(7)}`;
    progress.api_calls.search += 1;
    const res = await this.apiClient.searchItems({
      partNumber,
      marketplace,
      queryPlan: [formatted],
      seller: 'ALL',
      limit: 10,
      catalogModels,
      verifiedReplacements
    });

    if (isRateLimitedResponse(res)) {
      return { confirmed: false, rateLimited: true, error: res.errors?.[0] || 'HTTP 429', rate_limit: res.rate_limit || null };
    }
    if (!res.success) {
      return { confirmed: false, rateLimited: false, error: res.errors?.[0] || 'SEARCH_FAILED' };
    }

    const returnedIds = (res.items || []).map(x => x.item_id).filter(Boolean);
    if (res.delivery_evidence?.confirmed === true) {
      for (const returnedId of returnedIds) {
        this.shippingRegistry.record(returnedId, marketplace, res.delivery_evidence);
      }
    }
    progress.checked_searches[searchKey] = {
      searched_at: new Date().toISOString(),
      item_ids: returnedIds,
      delivery_evidence: res.delivery_evidence || null
    };
    return {
      confirmed: returnedIds.includes(itemId),
      evidence: res.delivery_evidence || null,
      items: res.items || [],
      rateLimited: false
    };
  }

  evaluateCandidateWithEvidence({ partNumber, candidateMeta, itemRef, detail, browseEvidence }) {
    const marketplace = String(itemRef.marketplace || detail?.marketplace || 'EBAY_DE').toUpperCase();
    const shipEvidence = browseEvidence || this.shippingRegistry.get(itemRef.item_id, marketplace) || null;
    const evalItem = {
      item_id: itemRef.item_id,
      marketplace,
      marketplaceId: marketplace,
      title: detail?.title || itemRef.title || '',
      mpn: detail?.mpn || '',
      gtin: detail?.gtin || null,
      gtins: Array.isArray(detail?.gtins) ? detail.gtins : [],
      brand: detail?.brand || '',
      manufacturer: detail?.manufacturer || '',
      aspects: Array.isArray(detail?.aspects) ? detail.aspects : [],
      shipping_options: Array.isArray(detail?.shipping_options) ? detail.shipping_options : undefined,
      itemAffiliateWebUrl: detail?.affiliate_url || itemRef.affiliate_url || '',
      affiliate_url: detail?.affiliate_url || itemRef.affiliate_url || '',
      condition: detail?.condition ?? null,
      quantity: detail?.quantity ?? null,
      seller_name: detail?.seller_name || '',
      item_price: detail?.price ?? null,
      currency: detail?.currency || 'EUR',
      estimatedAvailabilities: Array.isArray(detail?.availability) ? detail.availability : undefined,
      verified_replacements: candidateMeta.verifiedReplacements,
      item_detail: detail,
      ...(shipEvidence ? { browse_delivery_evidence: shipEvidence } : {})
    };

    const classification = this.engine.classifyPart(partNumber, [{
      part_number: partNumber,
      description: candidateMeta.partName,
      category: candidateMeta.category,
      models: candidateMeta.models
    }]);
    classification.validatedGtins = candidateMeta.validatedGtins;

    const verdict = this.engine.evaluateOffer(evalItem, partNumber, classification);
    return { evalItem, classification, verdict, marketplace, shipEvidence };
  }

  /**
   * Executes resumable verification over the candidate list.
   * @param {Object} batchDoc parsed batch document ({ batch_id, parts: [...] })
   * @param {{ enrichmentByPart?: Map, catalogByPart?: Map }} [meta]
   */
  async run(batchDoc, meta = {}) {
    const startedAt = Date.now();
    const rawParts = Array.isArray(batchDoc) ? batchDoc : (Array.isArray(batchDoc?.parts) ? batchDoc.parts : []);
    const uniqueParts = [];
    const seenBatchParts = new Set();
    for (const entry of rawParts) {
      const pn = PartNormalizer.normalizePartNumber(entry?.part_number);
      if (!pn || seenBatchParts.has(pn)) continue;
      seenBatchParts.add(pn);
      uniqueParts.push(entry);
    }
    if (this.prioritizeEvidence && uniqueParts.length > 1) {
      const enrichmentByPart = meta.enrichmentByPart || new Map();
      uniqueParts.sort((a, b) => independentEvidenceScore(b, enrichmentByPart) - independentEvidenceScore(a, enrichmentByPart));
    }
    const evidencePriorityParts = uniqueParts.filter(entry => independentEvidenceScore(entry, meta.enrichmentByPart || new Map()) > 0).length;
    const enrichmentByPart = meta.enrichmentByPart || new Map();
    const catalogByPart = meta.catalogByPart || new Map();
    const campaignId = String(this.apiClient.epnCampaignId || process.env.EBAY_EPN_CAMPAIGN_ID || '');

    const preflight = this.apiClient.preflight();
    if (!preflight.ready) {
      return {
        batch_id: this.batchId,
        complete: false,
        stopped: 'EBAY_BROWSE_API_NOT_READY',
        exit_code: 2,
        activation_blocker: 'EBAY_BROWSE_API_NOT_READY',
        preflight
      };
    }

    this.acquireLock();
    try {
      const progress = this.loadProgress();
      progress.rate_limited = false;

      // Phase 108D: check the container budget BEFORE the full store load,
      // which is the first heavy allocation of a run.
      const initMemory = this.memoryGuard.check('BEFORE_REGISTRY_LOAD');
      if (!initMemory.ok) {
        progress.memory_stop = initMemory;
        this.persistCheckpoint(progress);
        return this.buildAndWriteReport(progress, null, uniqueParts.length, {
          startedAt,
          stopped: MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET,
          exitCode: 4,
          lightweight: true,
          memory: initMemory,
          evidencePriorityParts
        });
      }

      const storeBefore = loadEbayOfferStore(this.storePath);
      this.storeCountsBefore = this.countStore(storeBefore);
      this.storeCountsForecast = { ...this.storeCountsBefore };
      const activeBeforeByPart = new Set();
      const activeBeforeKeys = new Set();
      for (const offer of storeBefore.offers) {
        if (offer.status !== OFFER_STATUSES.ACTIVE) continue;
        const pn = PartNormalizer.normalizePartNumber(offer.part_number);
        if (pn) activeBeforeByPart.add(pn);
        activeBeforeKeys.add(ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number));
      }

      if (!this.skipQuotaCheck && typeof this.apiClient.getRateLimitQuota === 'function') {
        const quotaMemory = this.memoryGuard.check('BEFORE_API_REQUEST');
        if (!quotaMemory.ok) {
          progress.memory_stop = quotaMemory;
          this.persistCheckpoint(progress);
          return this.buildAndWriteReport(progress, storeBefore, uniqueParts.length, {
            startedAt,
            stopped: MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET,
            exitCode: 4,
            lightweight: true,
            memory: quotaMemory,
            evidencePriorityParts
          });
        }
        progress.api_calls.oauth_and_quota += 1;
        const quotaBefore = await this.apiClient.getRateLimitQuota();
        progress.quota_before = quotaBefore;
        if (quotaBefore.blocked === true || quotaBefore.http_status === 429) {
          progress.rate_limited = true;
          progress.rate_limited_at = new Date().toISOString();
          progress.rate_limited_reason = 'EBAY_QUOTA_EXHAUSTED_PREBATCH';
          this.persistCheckpoint(progress);
          const report = this.buildAndWriteReport(progress, storeBefore, uniqueParts.length, {
            startedAt, stopped: 'EBAY_QUOTA_EXHAUSTED', exitCode: 3
          });
          return report;
        }
      }

      const processedSet = new Set(progress.processed_parts);
      const acceptedKeys = new Set([
        ...activeBeforeKeys,
        ...progress.accepted_offers.map(o => ebayOfferKey(o.item_id, o.marketplace, o.part_number))
      ]);

      let processedThisRun = 0;
      let stoppedReason = null;
      let exitCode = 0;
      let peakRssMb = rssMb();

      const persistAccepted = offers => {
        if (this.dryRun || offers.length === 0) return null;
        const saved = saveEbayOfferStore(this.storePath, offers, { campaignId });
        // The saved document already holds the merged store, so the closing
        // report never has to reload the whole offer store again.
        if (saved?.doc) this.storeCountsForecast = this.countStore(saved.doc);
        return saved;
      };

      const mergeAuditDecision = (partNumber, record) => {
        progress.audit_by_part[partNumber] = record;
      };

      parts: for (const entry of uniqueParts) {
        const partNumber = PartNormalizer.normalizePartNumber(entry?.part_number);
        if (!partNumber || processedSet.has(partNumber)) continue;
        if (processedThisRun >= this.maxParts) break;

        const partMemory = this.memoryGuard.check('BEFORE_API_REQUEST');
        peakRssMb = Math.max(peakRssMb, partMemory.process_rss_mb || 0);
        if (!partMemory.ok) {
          progress.memory_stop = partMemory;
          stoppedReason = MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET;
          exitCode = 4;
          break;
        }
        if ((Date.now() - startedAt) > this.timeBudgetMs) {
          stoppedReason = 'TIME_BUDGET';
          break;
        }

        const enrich = enrichmentByPart.get(partNumber) || {};
        const catInfo = catalogByPart.get(partNumber) || {};
        const independent = {
          ghs_source_url: entry.independent_evidence?.ghs_source_url ?? enrich.independent_evidence?.ghs_source_url ?? null,
          dealer_source_url: entry.independent_evidence?.dealer_source_url ?? enrich.independent_evidence?.dealer_source_url ?? null,
          validated_gtins: [...new Set([
            ...(entry.independent_evidence?.validated_gtins || []),
            ...(enrich.independent_evidence?.validated_gtins || [])
          ])]
        };
        const candidateMeta = {
          partName: entry.part_name || enrich.part_name || catInfo.part_name || '',
          category: entry.category || catInfo.category || '',
          models: [...new Set([...(entry.models || []), ...(enrich.models || [])])],
          validatedGtins: independent.validated_gtins,
          verifiedReplacements: Array.isArray(entry.verified_replacements) ? entry.verified_replacements : []
        };

        if (activeBeforeByPart.has(partNumber)) {
          processedSet.add(partNumber);
          progress.processed_parts = [...processedSet];
          mergeAuditDecision(partNumber, {
            part_number: partNumber,
            part_name: candidateMeta.partName,
            decision: 'SKIPPED_ALREADY_ACTIVE',
            component_type: null,
            reason_codes: [],
            evidence_gaps: [],
            checked_items: [],
            independent_evidence: independent,
            timestamp: new Date().toISOString()
          });
          this.persistCheckpoint(progress);
          processedThisRun += 1;
          continue;
        }

        const candidateItems = Array.isArray(entry.candidate_item_ids) && entry.candidate_item_ids.length > 0
          ? entry.candidate_item_ids
          : (enrich.ebay_items || []).map(x => ({ item_id: x.item_id, marketplace: x.marketplace, title: x.title }));

        const itemAudits = [];
        const newlyAccepted = [];
        const partReviewOffers = [];
        const partRejectedOffers = [];
        let unavailableCount = 0;
        let hitRateLimit = false;
        let partActivated = false;

        for (const itemRef of candidateItems) {
          if (!itemRef?.item_id) continue;
          const marketplace = String(itemRef.marketplace || 'EBAY_DE').toUpperCase();
          const detailRes = await this.resolveDetailForItem({ itemId: itemRef.item_id, marketplace, progress });

          if (detailRes.memoryStop) {
            // Phase 108D: a container memory stop aborts the whole batch, not
            // just this candidate's item loop: the remaining candidate items
            // of this part were never examined, so the part must NOT be
            // marked as processed, otherwise every resume skips it forever.
            progress.memory_stop = detailRes.memory || null;
            stoppedReason = MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET;
            exitCode = 4;
            persistAccepted(newlyAccepted);
            this.persistCheckpoint(progress);
            break parts;
          }
          if (detailRes.rateLimited) {
            hitRateLimit = true;
            progress.rate_limited = true;
            progress.rate_limited_at = new Date().toISOString();
            progress.rate_limited_part = partNumber;
            progress.rate_limited_reason = 'EBAY_RATE_LIMITED';
            progress.last_rate_limit = detailRes.rate_limit || null;
            break;
          }
          if (!detailRes.ok) {
            if (detailRes.unavailable) unavailableCount += 1;
            itemAudits.push({
              item_id: itemRef.item_id,
              marketplace,
              source: 'GET_ITEM',
              decision: detailRes.unavailable ? 'UNAVAILABLE' : 'ERROR',
              error: detailRes.error
            });
            continue;
          }

          let evaluated = this.evaluateCandidateWithEvidence({
            partNumber,
            candidateMeta,
            itemRef,
            detail: detailRes.detail,
            browseEvidence: null
          });

          if (evaluated.verdict.decision === 'REVIEW'
            && evaluated.verdict.first_blocking_step === 'SHIPPING_NOT_CONFIRMED'
            && this.confirmUnknownShippingViaSearch) {
            const shipRes = await this.confirmShippingViaBrowse({
              partNumber,
              marketplace,
              itemId: itemRef.item_id,
              catalogModels: candidateMeta.models,
              verifiedReplacements: candidateMeta.verifiedReplacements,
              validatedGtins: candidateMeta.validatedGtins,
              progress
            });
            if (shipRes.rateLimited) {
              hitRateLimit = true;
              progress.rate_limited = true;
              progress.rate_limited_at = new Date().toISOString();
              progress.rate_limited_part = partNumber;
              progress.rate_limited_reason = 'EBAY_RATE_LIMITED';
              progress.last_rate_limit = shipRes.rate_limit || null;
              break;
            }
            if (shipRes.confirmed && shipRes.evidence) {
              evaluated = this.evaluateCandidateWithEvidence({
                partNumber,
                candidateMeta,
                itemRef,
                detail: detailRes.detail,
                browseEvidence: shipRes.evidence
              });
            }
          }

          const { verdict, classification, evalItem } = evaluated;
          const mpnSummary = extractMpnSummary(detailRes.detail, evalItem, partNumber);
          const gtinSummary = extractGtinSummary(detailRes.detail, evalItem, candidateMeta.validatedGtins);

          itemAudits.push({
            item_id: itemRef.item_id,
            marketplace,
            source: detailRes.source,
            decision: verdict.decision,
            status: verdict.status,
            match_type: verdict.match_type,
            reason_codes: verdict.reason_codes,
            evidence_gaps: verdict.evidence_gaps,
            mpn_evidence: mpnSummary,
            gtin_evidence: gtinSummary,
            component_type: classification.type,
            shipping_status: verdict.offer?.shipping_status || (verdict.reason_codes.includes('SHIPPING_NOT_CONFIRMED') ? SHIPPING_STATUS.UNKNOWN : null)
          });

          if (verdict.decision === 'ACCEPT' && verdict.offer) {
            const offerRecord = {
              part_number: partNumber,
              marketplace,
              marketplaceId: marketplace,
              ...verdict.offer
            };
            const key = ebayOfferKey(offerRecord.item_id, offerRecord.marketplace, offerRecord.part_number);
            if (!acceptedKeys.has(key)) {
              acceptedKeys.add(key);
              progress.accepted_offers.push(offerRecord);
              newlyAccepted.push(offerRecord);
            }
            partActivated = true;
            break;
          } else if (verdict.decision === 'REVIEW') {
            partReviewOffers.push({
              part_number: partNumber,
              item_id: itemRef.item_id,
              marketplace,
              title: evalItem.title,
              decision: verdict.decision,
              status: OFFER_STATUSES.NEEDS_EVIDENCE,
              reason_codes: verdict.reason_codes,
              first_blocking_step: verdict.first_blocking_step,
              evidence_gaps: verdict.evidence_gaps
            });
          } else {
            partRejectedOffers.push({
              part_number: partNumber,
              item_id: itemRef.item_id,
              marketplace,
              title: evalItem.title,
              primary_reason: verdict.first_blocking_step || verdict.reason_codes?.[0] || 'REJECTED',
              reason_codes: verdict.reason_codes,
              status: OFFER_STATUSES.REJECTED
            });
          }
        }

        if (hitRateLimit) {
          persistAccepted(newlyAccepted);
          this.persistCheckpoint(progress);
          stoppedReason = 'EBAY_RATE_LIMITED';
          exitCode = 3;
          break;
        }

        // Browse search fallback ONLY when all stored item_ids returned 404/unavailable
        // or the candidate carried no item_ids at all.
        if (!partActivated && this.allowSearchFallback
          && (candidateItems.length === 0 || unavailableCount === candidateItems.length)) {
          const fallback = await this.searchRunner.searchPart({
            partNumber,
            knownPart: {
              part_number: partNumber,
              part_name: candidateMeta.partName,
              category: candidateMeta.category,
              models: candidateMeta.models
            },
            ledger: progress.search_ledgers[partNumber] || null,
            mode: 'exact',
            maxQueries: 2
          });
          progress.search_ledgers[partNumber] = fallback.ledger;
          progress.api_calls.search += fallback.summary?.api_calls || 0;

          for (const offer of fallback.new_candidates?.active || []) {
            const key = ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number);
            if (!acceptedKeys.has(key)) {
              acceptedKeys.add(key);
              progress.accepted_offers.push(offer);
              newlyAccepted.push(offer);
            }
            partActivated = true;
          }
          for (const offer of fallback.new_candidates?.review || []) {
            partReviewOffers.push({
              part_number: partNumber,
              item_id: offer.item_id,
              marketplace: offer.marketplace,
              title: offer.title,
              decision: offer.decision,
              status: OFFER_STATUSES.NEEDS_EVIDENCE,
              reason_codes: offer.reason_codes || [],
              first_blocking_step: offer.first_blocking_step || null,
              evidence_gaps: offer.evidence_gaps || []
            });
          }
          for (const offer of fallback.new_candidates?.rejected || []) {
            partRejectedOffers.push({
              part_number: partNumber,
              item_id: offer.item_id,
              marketplace: offer.marketplace,
              title: offer.title || '',
              primary_reason: offer.primary_reason || 'REJECTED',
              reason_codes: offer.reason_codes || [],
              status: OFFER_STATUSES.REJECTED
            });
          }

          if (fallback.unfinished) {
            const rl = fallback.errors?.some(e => RATE_LIMIT_RE.test(String(e))) || Object.keys(fallback.quota || {}).length > 0;
            persistAccepted(newlyAccepted);
            if (rl) {
              progress.rate_limited = true;
              progress.rate_limited_at = new Date().toISOString();
              progress.rate_limited_part = partNumber;
              progress.rate_limited_reason = 'EBAY_RATE_LIMITED';
              progress.last_rate_limit = fallback.quota || null;
              this.persistCheckpoint(progress);
              stoppedReason = 'EBAY_RATE_LIMITED';
              exitCode = 3;
              break;
            }
            this.persistCheckpoint(progress);
            continue;
          }
        }

        if (newlyAccepted.length > 0) {
          persistAccepted(newlyAccepted);
        }

        if (!partActivated) {
          for (const rev of partReviewOffers) {
            if (!progress.needs_evidence_offers.some(x => x.part_number === rev.part_number && x.marketplace === rev.marketplace && x.item_id === rev.item_id)) {
              progress.needs_evidence_offers.push(rev);
            }
          }
          for (const rej of partRejectedOffers) {
            if (!progress.rejected_offers.some(x => x.part_number === rej.part_number && x.marketplace === rej.marketplace && x.item_id === rej.item_id)) {
              progress.rejected_offers.push(rej);
            }
          }
        }

        const partDecision = partActivated
          ? 'ACTIVE'
          : (partReviewOffers.length > 0 ? 'NEEDS_EVIDENCE' : (partRejectedOffers.length > 0 ? 'REJECTED' : 'NEEDS_EVIDENCE'));

        processedSet.add(partNumber);
        progress.processed_parts = [...processedSet];
        mergeAuditDecision(partNumber, {
          part_number: partNumber,
          part_name: candidateMeta.partName,
          decision: partDecision,
          reason_codes: [...new Set([
            ...partReviewOffers.flatMap(r => r.reason_codes || []),
            ...partRejectedOffers.flatMap(r => r.reason_codes || [])
          ])],
          evidence_gaps: [...new Set(partReviewOffers.flatMap(r => r.evidence_gaps || []))],
          independent_evidence: independent,
          checked_items: itemAudits,
          timestamp: new Date().toISOString()
        });

        processedThisRun += 1;
        this.persistCheckpoint(progress);
      }

      if (!this.skipQuotaCheck && !stoppedReason && typeof this.apiClient.getRateLimitQuota === 'function') {
        progress.quota_after = await this.apiClient.getRateLimitQuota();
      }
      // Phase 108D: the closing report must never be the run that trips the
      // container limit; it degrades to a forecast-only report when low.
      const publishMemory = this.memoryGuard.check('BEFORE_RESULT_PUBLISH');
      progress.complete = processedSet.size >= uniqueParts.length && !stoppedReason;
      this.persistCheckpoint(progress);

      return this.buildAndWriteReport(progress, storeBefore, uniqueParts.length, {
        startedAt,
        stopped: stoppedReason,
        exitCode,
        peakRssMb,
        processedThisRun,
        lightweight: !publishMemory.ok,
        memory: publishMemory,
        evidencePriorityParts
      });
    } finally {
      this.releaseLock();
    }
  }

  buildAndWriteReport(progress, storeBefore, totalParts, meta = {}) {
    // Phase 108D: counts come from the store snapshot the run already holds
    // (before + every saved merge). No second full store load, which is what
    // made the closing report itself heavy enough to be OOM-killed.
    const beforeCounts = this.storeCountsBefore || (storeBefore ? this.countStore(storeBefore) : null);
    const afterCounts = !beforeCounts
      ? null
      // Phase 108D: the forecast already includes every saved merge of this
      // run and holds only scalar counts. Copying `beforeCounts` in
      // lightweight mode understated offers_after/active_after.
      : { ...(this.storeCountsForecast || beforeCounts) };
    const auditEntries = Object.values(progress.audit_by_part || {});
    const newlyActiveParts = [...new Set(progress.accepted_offers.map(o => o.part_number))];
    const memoryGuardSummary = this.memoryGuard ? this.memoryGuard.summary() : null;

    const report = {
      phase: '108d',
      batch_id: this.batchId,
      generated_at: new Date().toISOString(),
      complete: Boolean(progress.complete),
      stopped: meta.stopped || null,
      exit_code: meta.exitCode || 0,
      dry_run: this.dryRun,
      memory: {
        status: !meta.memory?.ok && meta.lightweight === true
          ? MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET
          : (memoryGuardSummary?.status || MEMORY_GUARD_STATUS.OK),
        publication: meta.lightweight === true ? 'MEMORY_SAFE_FORECAST' : 'FULL',
        container_limit_mb: meta.memory?.container_limit_mb ?? memoryGuardSummary?.container_limit_mb ?? null,
        container_usage_mb: meta.memory?.container_usage_mb ?? memoryGuardSummary?.container_usage_mb ?? null,
        available_mb: meta.memory?.available_mb ?? null,
        reserve_mb: meta.memory?.reserve_mb ?? memoryGuardSummary?.reserve_mb ?? null,
        process_rss_mb: meta.memory?.process_rss_mb ?? rssMb(),
        budget_source: meta.memory?.source ?? memoryGuardSummary?.source ?? null,
        guard: memoryGuardSummary
      },
      memory_stop: progress.memory_stop || null,
      store: {
        path: this.storePath,
        offers_before: beforeCounts?.offers_total ?? null,
        active_before: beforeCounts?.active_total ?? null,
        offers_after: afterCounts?.offers_total ?? null,
        active_after: afterCounts?.active_total ?? null,
        active_nl_after: afterCounts?.active_nl ?? null,
        active_de_after: afterCounts?.active_de ?? null,
        after_source: !afterCounts
          ? 'MEMORY_SAFE_FORECAST_UNAVAILABLE'
          : (meta.lightweight === true ? 'MEMORY_SAFE_FORECAST' : 'INCREMENTAL_STORE_FORECAST')
      },
      metrics: {
        parts_in_batch: totalParts,
        evidence_priority_parts: meta.evidencePriorityParts ?? 0,
        parts_resolved: progress.processed_parts.length,
        parts_processed_this_run: meta.processedThisRun ?? 0,
        remaining_parts: Math.max(0, totalParts - progress.processed_parts.length),
        parts_skipped_already_active: auditEntries.filter(a => a.decision === 'SKIPPED_ALREADY_ACTIVE').length,
        new_active_offers: progress.accepted_offers.length,
        new_active_nl: progress.accepted_offers.filter(o => o.marketplace === 'EBAY_NL').length,
        new_active_de: progress.accepted_offers.filter(o => o.marketplace === 'EBAY_DE').length,
        new_active_parts: newlyActiveParts.length,
        needs_evidence_parts: auditEntries.filter(a => a.decision === 'NEEDS_EVIDENCE').length,
        rejected_parts: auditEntries.filter(a => a.decision === 'REJECTED').length,
        api_calls: progress.api_calls,
        duration_ms: Date.now() - (meta.startedAt || Date.now()),
        peak_rss_mb: memoryGuardSummary?.peak_process_rss_mb ?? meta.peakRssMb ?? rssMb(),
        memory_budget_mb: this.memoryBudgetMb
      },
      quota_before: progress.quota_before || null,
      quota_after: progress.quota_after || null,
      rate_limited: Boolean(progress.rate_limited),
      rate_limited_at: progress.rate_limited_at || null,
      rate_limited_part: progress.rate_limited_part || null,
      accepted_offers: progress.accepted_offers.map(o => ({
        part_number: o.part_number,
        marketplace: o.marketplace,
        item_id: o.item_id,
        match_type: o.match_type,
        title: o.title,
        affiliate_url: o.affiliate_url
      })),
      needs_evidence_offers: progress.needs_evidence_offers,
      rejected_offers: progress.rejected_offers
    };

    writeJsonAtomic(this.resultFile, report, 2);
    writeJsonAtomic(this.auditFile, {
      batch_id: this.batchId,
      generated_at: report.generated_at,
      total_audited: auditEntries.length,
      entries: auditEntries
    }, 2);

    return report;
  }
}
