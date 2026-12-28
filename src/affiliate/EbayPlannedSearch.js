/**
 * src/affiliate/EbayPlannedSearch.js
 *
 * Phase 100 — a resumable, per-part / per-marketplace / per-query search ledger.
 *
 * Phase 99 stopped a run correctly when the API was exhausted, but one level too
 * coarse: a part was either done or unprocessed, and the searches that *had*
 * succeeded inside that part were thrown away. This module records the plan
 * itself:
 *
 *   ledger.marketplaces[EBAY_NL].planned_queries = [
 *     { query: '1122 664 2200', status: 'DONE', completed_at },
 *     { query: '11226642200',  status: 'OPEN', attempts: 1, last_error: 'HTTP 429' }
 *   ]
 *
 * Consequences:
 *  - NO_LISTING_FOUND is only ever decided when every planned query on both
 *    marketplaces is DONE and produced no listing. Anything else is unfinished,
 *    so an empty quota can never be stored as "nothing for sale".
 *  - A resume executes only the queries that are still OPEN; the answers already
 *    received are not paid for twice.
 *  - Candidates found before an API failure are kept in the ledger (and the
 *    runner publishes the ACCEPT ones), so a partial pass still yields offers.
 *
 * The matching itself is unchanged: every candidate goes through
 * EbayHighVolumeEngine.evaluateOffer() with the evidence registry, exactly as
 * processBatch() does. This module only decides *what has been searched*.
 */

import { EbayHighVolumeEngine } from './EbayHighVolumeEngine.js';
import { PartNormalizer } from '../parts/PartNormalizer.js';

export const QUERY_STATUS = Object.freeze({ DONE: 'DONE', OPEN: 'OPEN' });

/**
 * The planned Browse queries for one part on one marketplace.
 *
 * The exact STIHL part number ladder always comes first (formatted with spaces,
 * compact, STIHL-prefixed). Caller hints are appended for the exact pass; in
 * `alternatives` mode only the hints are planned, because every hint already
 * contains the exact part number and repeating the ladder would spend quota a
 * second time without adding information.
 *
 * @param {string} partNumber 11-digit STIHL number
 * @param {{ extraQueries?: string[], mode?: 'exact'|'alternatives', maxQueries?: number }} [options]
 * @returns {string[]} ordered queries
 */
export function buildQueryPlan(partNumber, options = {}) {
  const compact = String(partNumber || '').replace(/[\s-]/g, '');
  if (!/^\d{11}$/.test(compact)) return [];
  const formatted = `${compact.slice(0, 4)} ${compact.slice(4, 7)} ${compact.slice(7)}`;
  const hints = (Array.isArray(options.extraQueries) ? options.extraQueries : [])
    .filter(query => typeof query === 'string' && query.trim())
    .map(query => query.trim());
  if (options.mode === 'alternatives' && hints.length > 0) {
    return [...new Set(hints)].slice(0, 3);
  }
  const plan = [formatted, compact, `STIHL ${compact}`];
  for (const hint of hints) if (!plan.includes(hint)) plan.push(hint);
  const max = Number(options.maxQueries);
  return plan.slice(0, Number.isFinite(max) && max > 0 ? max : 6);
}

/**
 * @param {string[]} plan
 * @returns {Array<{query: string, status: string, attempts: number}>}
 */
export function plannedQueries(plan) {
  return plan.map(query => ({ query, status: QUERY_STATUS.OPEN, attempts: 0 }));
}

/**
 * Builds an empty ledger for one part and both marketplaces.
 *
 * @param {string} partNumber
 * @param {{ marketplaces?: string[], plan?: string[] }} [options]
 * @returns {Object}
 */
function normalizeSearchTargets(targets, marketplaces) {
  if (Array.isArray(targets) && targets.length > 0) {
    return targets.map(target => {
      const marketplace = String(target?.marketplace || target?.marketplaceId || '').toUpperCase();
      const deliveryCountry = target?.deliveryCountry || target?.delivery_country
        ? String(target.deliveryCountry || target.delivery_country).toUpperCase()
        : null;
      return {
        marketplace,
        deliveryCountry,
        ledgerKey: target?.ledgerKey || `${marketplace}:${deliveryCountry || 'DEFAULT'}`
      };
    }).filter(target => target.marketplace);
  }
  return (marketplaces || ['EBAY_NL', 'EBAY_DE']).map(marketplace => ({
    marketplace,
    deliveryCountry: null,
    ledgerKey: marketplace
  }));
}

export function createPartLedger(partNumber, options = {}) {
  const plan = options.plan || buildQueryPlan(partNumber);
  const marketplaces = options.marketplaces || ['EBAY_NL', 'EBAY_DE'];
  const ledgerKeys = Array.isArray(options.targets) && options.targets.length > 0
    ? options.targets.map(target => target.ledgerKey)
    : marketplaces;
  const ledger = {
    part_number: partNumber,
    planned_at: new Date().toISOString(),
    plan,
    marketplaces: {},
    candidates: { active: [], review: [], rejected: [] },
    complete: false,
    decision: null
  };
  for (const ledgerKey of ledgerKeys) ledger.marketplaces[ledgerKey] = emptyMarketplace(plan);
  return ledger;
}

function emptyMarketplace(plan) {
  return {
    planned_queries: plannedQueries(plan),
    answered_queries: [],
    open_queries: plan.length,
    api_calls: 0,
    raw_results: 0,
    client_passed: 0,
    client_rejected: 0,
    // Phase 101: why the Browse client dropped listings before evaluateOffer().
    client_rejection_reasons: {},
    rejected_items: [],
    items_seen: 0,
    errors: [],
    last_error: null,
    last_attempt_at: null
  };
}

/**
 * Counts how much of the plan was actually searched.
 *
 * @param {Object} ledger
 * @returns {{planned: number, done: number, open: number, unfinished: boolean, per_marketplace: Object}}
 */
export function ledgerProgress(ledger) {
  const perMarketplace = {};
  let planned = 0;
  let done = 0;
  let open = 0;
  for (const [marketplace, state] of Object.entries(ledger?.marketplaces || {})) {
    const queries = Array.isArray(state.planned_queries) ? state.planned_queries : [];
    const marketplaceDone = queries.filter(entry => entry.status === QUERY_STATUS.DONE).length;
    const marketplaceOpen = queries.length - marketplaceDone;
    perMarketplace[marketplace] = {
      planned: queries.length,
      done: marketplaceDone,
      open: marketplaceOpen,
      open_queries: queries.filter(entry => entry.status !== QUERY_STATUS.DONE).map(entry => entry.query),
      api_calls: state.api_calls || 0
    };
    planned += queries.length;
    done += marketplaceDone;
    open += marketplaceOpen;
  }
  return { planned, done, open, unfinished: open > 0, per_marketplace: perMarketplace };
}

/**
 * Runs the planned Browse queries for one part, resuming a ledger when given.
 *
 * Every query is issued on its own (the client accepts an explicit `queryPlan`),
 * so a 429 on the second query of three leaves the first DONE, the second and
 * third OPEN, and the part unfinished — never "no listing found".
 */
export class EbayResumablePartSearch {
  /**
   * @param {Object} options
   * @param {Object} options.apiClient EbayBrowseApiClient (or compatible)
   * @param {Object} [options.evidenceRegistry]
   * @param {string[]} [options.marketplaces]
   * @param {boolean} [options.enrich]
   * @param {number} [options.maxEnrichments]
   */
  constructor(options = {}) {
    if (!options.apiClient) throw new Error('[EbayResumablePartSearch] apiClient is required');
    this.apiClient = options.apiClient;
    this.marketplaces = options.marketplaces ?? ['EBAY_NL', 'EBAY_DE'];
    this.searchTargets = normalizeSearchTargets(options.searchTargets, this.marketplaces);
    this.evaluateBothMarkets = options.evaluateBothMarkets === true || Boolean(options.searchTargets);
    this.enrich = options.enrich ?? true;
    this.maxEnrichments = options.maxEnrichments ?? 8;
    this.evidenceRegistry = options.evidenceRegistry || null;
    // Off by default: only a diagnostics run asks the client to explain its
    // pre-filter rejections (item id, title, reason).
    this.diagnostics = options.diagnostics === true;
    // Used only for classification, evaluateOffer() and enrichCandidate(): the
    // canonical matching and evidence rules stay in one place.
    this.engine = options.engine || new EbayHighVolumeEngine({
      apiClient: options.apiClient,
      marketplaces: this.marketplaces,
      vendors: ['ALL'],
      batchDelayMs: 0,
      enrich: this.enrich,
      maxEnrichments: this.maxEnrichments,
      evidenceRegistry: this.evidenceRegistry
    });
  }

  /**
   * @param {Object} params
   * @param {string} params.partNumber
   * @param {Object} [params.knownPart] catalog entry ({part_number, description, category, models})
   * @param {string[]} [params.extraQueries] model + part-type terms
   * @param {Object} [params.ledger] ledger from an earlier (unfinished) attempt
   * @param {'exact'|'alternatives'} [params.mode]
   * @param {number} [params.maxQueries]
   * @returns {Promise<Object>}
   */
  async searchPart(params = {}) {
    const part = PartNormalizer.normalizePartNumber(params.partNumber);
    if (!part) throw new Error(`[EbayResumablePartSearch] invalid part number: ${params.partNumber}`);
    const mode = params.mode === 'alternatives' ? 'alternatives' : 'exact';
    const plan = buildQueryPlan(part, {
      extraQueries: params.extraQueries || [],
      mode,
      maxQueries: params.maxQueries
    });
    const ledger = params.ledger && params.ledger.part_number === part
      ? params.ledger
      : createPartLedger(part, { marketplaces: this.marketplaces, targets: this.searchTargets, plan });
    for (const target of this.searchTargets) {
      if (!ledger.marketplaces[target.ledgerKey]) ledger.marketplaces[target.ledgerKey] = emptyMarketplace(plan);
    }
    ledger.mode = mode;

    const knownParts = params.knownPart
      ? [{
        part_number: part,
        description: params.knownPart.description || params.knownPart.part_name || '',
        category: params.knownPart.category || '',
        models: Array.isArray(params.knownPart.models) ? params.knownPart.models : [],
        official_manual_models: Array.isArray(params.knownPart.official_manual_models) ? params.knownPart.official_manual_models : [],
        official_manual_evidence: Array.isArray(params.knownPart.official_manual_evidence) ? params.knownPart.official_manual_evidence : []
      }]
      : [];
    const classification = this.engine.classifyPart(part, knownParts);
    const verifiedReplacements = Array.isArray(params.verifiedReplacements) ? params.verifiedReplacements : [];

    const errors = [];
    const quota = {};
    const collected = [];
    let apiCalls = 0;

    for (const target of this.searchTargets) {
      const marketplace = target.marketplace;
      const state = ledger.marketplaces[target.ledgerKey];
      if (!Array.isArray(state.planned_queries) || state.planned_queries.length === 0) {
        state.planned_queries = plannedQueries(plan);
      }
      // A ledger persisted before Phase 101 has no diagnostics fields; a resume
      // must not crash on them (and must not lose the reasons it then collects).
      if (!state.client_rejection_reasons || typeof state.client_rejection_reasons !== 'object') {
        state.client_rejection_reasons = {};
      }
      if (!Array.isArray(state.rejected_items)) state.rejected_items = [];
      if (!Array.isArray(state.errors)) state.errors = [];
      if (!Array.isArray(state.answered_queries)) state.answered_queries = [];
      const pending = state.planned_queries.filter(entry => entry.status !== QUERY_STATUS.DONE);
      for (const entry of pending) {
        entry.attempts = (entry.attempts || 0) + 1;
        entry.last_attempt_at = new Date().toISOString();
        state.last_attempt_at = entry.last_attempt_at;
        let res;
        try {
          if (target.deliveryCountry && typeof this.apiClient.searchPartSummariesForDelivery === 'function') {
            // Destination-aware query: explicit marketplace + deliveryCountry
            // filter, returning the filter evidence for that exact country.
            res = await this.apiClient.searchPartSummariesForDelivery({
              partNumber: part,
              country: target.deliveryCountry,
              marketplace,
              seller: 'ALL',
              limit: 10,
              query: entry.query,
              catalogPartName: knownParts[0]?.description || '',
              ...(verifiedReplacements.length ? { verifiedReplacements } : {})
            });
          } else {
            res = await this.apiClient.searchItems({
              partNumber: part,
              seller: 'ALL',
              marketplace,
              limit: 10,
              catalogModels: classification.models,
              catalogPartName: classification.catalog_name,
              ...(verifiedReplacements.length ? { verifiedReplacements } : {}),
              queryPlan: [entry.query],
              ...(target.deliveryCountry ? { deliveryCountry: target.deliveryCountry } : {}),
              ...(this.diagnostics ? { diagnostics: true } : {})
            });
          }
        } catch (error) {
          res = { success: false, items: [], errors: [error.message] };
        }
        if (!res || !res.success) {
          const message = res?.errors?.[0] || 'eBay Browse API request failed.';
          entry.status = QUERY_STATUS.OPEN;
          entry.last_error = message;
          state.last_error = message;
          state.errors.push(`${entry.query}: ${message}`);
          errors.push(`${target.ledgerKey}: ${message}`);
          if (res?.rate_limit) quota[marketplace] = res.rate_limit;
          // Stop this marketplace: the remaining queries stay OPEN for the
          // resume instead of burning attempts against an exhausted API.
          break;
        }
        entry.status = QUERY_STATUS.DONE;
        entry.completed_at = new Date().toISOString();
        delete entry.last_error;
        if (!state.answered_queries.includes(entry.query)) state.answered_queries.push(entry.query);
        state.api_calls = (state.api_calls || 0) + 1;
        apiCalls += 1;
        state.raw_results = (state.raw_results || 0) + (res.stats?.raw_count ?? res.items?.length ?? 0);
        state.client_passed = (state.client_passed || 0) + (res.stats?.client_passed_count ?? res.items?.length ?? 0);
        state.client_rejected = (state.client_rejected || 0) + (res.stats?.client_rejected_count || 0);
        for (const [code, count] of Object.entries(res.stats?.client_rejection_reasons || {})) {
          state.client_rejection_reasons[code] = (state.client_rejection_reasons[code] || 0) + count;
        }
        if (Array.isArray(res.stats?.rejected_items)) {
          for (const rejected of res.stats.rejected_items) {
            if (state.rejected_items.length >= 60) break;
            state.rejected_items.push({ marketplace, query: entry.query, ...rejected });
          }
        }
        for (const item of (Array.isArray(res.items) ? res.items : [])) {
          collected.push({
            ...item,
            ...(verifiedReplacements.length ? { verified_replacements: item.verified_replacements || verifiedReplacements } : {}),
            marketplace: item.marketplace || marketplace,
            marketplaceId: item.marketplaceId || marketplace,
            delivery_country: res.delivery_country || target.deliveryCountry || item.delivery_country || null,
            delivery_evidence: res.delivery_evidence || item.delivery_evidence || null,
            search_target: target.ledgerKey
          });
        }
      }
      state.open_queries = state.planned_queries.filter(entry => entry.status !== QUERY_STATUS.DONE).length;
    }

    const progress = ledgerProgress(ledger);
    const evaluated = await this.evaluateCandidates({
      part,
      collected,
      classification,
      ledger
    });

    const totals = this.sumMarketplaces(ledger);
    const rejectionReasons = {};
    const rejectedItems = [];
    for (const [marketplace, state] of Object.entries(ledger.marketplaces || {})) {
      for (const [code, count] of Object.entries(state.client_rejection_reasons || {})) {
        rejectionReasons[code] = (rejectionReasons[code] || 0) + count;
      }
      for (const rejected of (state.rejected_items || [])) {
        if (rejectedItems.length >= 80) break;
        rejectedItems.push({ marketplace, ...rejected });
      }
    }
    let decision;
    if (progress.unfinished) decision = 'UNFINISHED';
    else if (ledger.candidates.active.length > 0) decision = 'ACCEPT';
    else if (ledger.candidates.review.length > 0) decision = 'REVIEW';
    else if (ledger.candidates.rejected.length > 0) decision = 'REJECT';
    // A listing that the client filtered out is not "no listing": only a fully
    // answered plan that returned zero raw listings may claim that.
    else if (totals.raw_results > 0) decision = 'LISTINGS_FILTERED_OUT';
    else decision = 'NO_LISTING_FOUND';

    ledger.complete = !progress.unfinished;
    ledger.decision = decision;
    ledger.updated_at = new Date().toISOString();

    return {
      part_number: part,
      ledger,
      unfinished: progress.unfinished,
      decision,
      progress,
      open_queries: progress.open,
      planned_queries: progress.planned,
      open_query_list: Object.fromEntries(
        Object.entries(progress.per_marketplace).map(([marketplace, entry]) => [marketplace, entry.open_queries])
      ),
      new_candidates: evaluated.new_candidates,
      candidates: ledger.candidates,
      summary: {
        planned_queries: progress.planned,
        done_queries: progress.done,
        open_queries: progress.open,
        api_calls: apiCalls,
        raw_results: totals.raw_results,
        client_passed: totals.client_passed,
        client_rejected: totals.client_rejected,
        items_seen: totals.items_seen,
        active: ledger.candidates.active.length,
        needs_evidence: ledger.candidates.review.length,
        rejected: ledger.candidates.rejected.length,
        new_active: evaluated.new_candidates.active.length,
        new_needs_evidence: evaluated.new_candidates.review.length,
        new_rejected: evaluated.new_candidates.rejected.length,
        evidence_enriched: evaluated.evidence_enriched,
        evidence_reused: evaluated.evidence_reused
      },
      client_rejection_reasons: rejectionReasons,
      rejected_items: rejectedItems,
      errors,
      quota
    };
  }

  /**
   * Runs the canonical decision (evaluateOffer) over the items collected in this
   * attempt, completing missing evidence with getItem when the engine says so.
   * Candidates already recorded in the ledger are never evaluated twice.
   *
   * @private
   */
  async evaluateCandidates({ part, collected, classification, ledger }) {
    const newCandidates = { active: [], review: [], rejected: [] };
    let evidenceEnriched = 0;
    let evidenceReused = 0;
    let enrichmentsUsed = 0;
    const seen = new Set();
    for (const list of Object.values(ledger.candidates)) {
      for (const offer of list) seen.add(`${offer.marketplace}:${offer.item_id ?? offer.itemId}`);
    }

    // Phase 123: the same listing found on multiple marketplace/country search
    // targets is one candidate. Merge its shipping options and country-specific
    // Browse evidence before the single canonical evaluation.
    const merged = [];
    const byKey = new Map();
    for (const source of collected) {
      const itemId = source.item_id ?? source.itemId;
      if (!itemId) continue;
      const marketplace = source.marketplace || source.marketplaceId || null;
      const key = `${marketplace}:${itemId}`;
      if (seen.has(key)) continue;
      const candidateEvidence = source.delivery_evidence && typeof source.delivery_evidence === 'object'
        ? source.delivery_evidence
        : null;
      const evidenceCountry = candidateEvidence?.delivery_country
        ? String(candidateEvidence.delivery_country).toUpperCase()
        : (source.delivery_country ? String(source.delivery_country).toUpperCase() : null);
      let entry = byKey.get(key);
      if (!entry) {
        entry = {
          ...source,
          marketplace,
          marketplaceId: marketplace,
          _browse_by_country: {},
          _shipping_option_keys: new Map(),
          _aspect_keys: new Map()
        };
        byKey.set(key, entry);
        merged.push(entry);
      } else {
        entry.mpn = entry.mpn || source.mpn || '';
        entry.brand = entry.brand || source.brand || '';
        entry.manufacturer = entry.manufacturer || source.manufacturer || '';
        entry.gtin = entry.gtin || source.gtin || null;
        entry.itemAffiliateWebUrl = entry.itemAffiliateWebUrl || source.itemAffiliateWebUrl || '';
        entry.affiliate_url = entry.affiliate_url || source.affiliate_url || '';
        entry.title = entry.title || source.title || '';
        entry.price = entry.price ?? source.price;
        entry.item_price = entry.item_price ?? source.item_price;
      }
      if (candidateEvidence && evidenceCountry) {
        entry._browse_by_country[evidenceCountry] = {
          ...(entry._browse_by_country[evidenceCountry] || {}),
          ...candidateEvidence
        };
      }
      for (const option of (Array.isArray(source.shipping_options) ? source.shipping_options : [])) {
        const optionKey = JSON.stringify(option);
        if (!entry._shipping_option_keys.has(optionKey)) {
          entry._shipping_option_keys.set(optionKey, option);
        }
      }
      for (const aspect of (Array.isArray(source.aspects) ? source.aspects : [])) {
        const aspectKey = JSON.stringify(aspect);
        if (!entry._aspect_keys.has(aspectKey)) {
          entry._aspect_keys.set(aspectKey, aspect);
        }
      }
    }

    for (const entry of merged) {
      const itemId = entry.item_id ?? entry.itemId;
      const key = `${entry.marketplace}:${itemId}`;
      const item = {
        ...entry,
        shipping_options: [...entry._shipping_option_keys.values()],
        aspects: [...entry._aspect_keys.values()],
        browse_delivery_evidence_nl: entry._browse_by_country.NL || null,
        browse_delivery_evidence_de: entry._browse_by_country.DE || null
      };
      delete item._browse_by_country;
      delete item._shipping_option_keys;
      delete item._aspect_keys;
      delete item.delivery_evidence;

      const buildEvalOptions = current => (this.evaluateBothMarkets ? {
        evaluateBothMarkets: true,
        ...(current.browse_delivery_evidence_nl ? { browseDeliveryEvidenceNl: current.browse_delivery_evidence_nl } : {}),
        ...(current.browse_delivery_evidence_de ? { browseDeliveryEvidenceDe: current.browse_delivery_evidence_de } : {})
      } : {});
      let current = item;
      let verdict = this.engine.evaluateOffer(current, part, classification, buildEvalOptions(current));
      let enrichmentSource = null;
      const missingEvidence = verdict.decision === 'REVIEW'
        && Array.isArray(verdict.evidence_gaps) && verdict.evidence_gaps.length > 0
        && this.enrich
        && enrichmentsUsed < this.maxEnrichments;
      if (missingEvidence) {
        enrichmentsUsed += 1;
        const enrichment = await this.engine.enrichCandidate(current, { evidenceRegistry: this.evidenceRegistry });
        if (enrichment) {
          if (enrichment.evidence_reused) evidenceReused += 1;
          else evidenceEnriched += 1;
          enrichmentSource = enrichment.source;
          current = enrichment.item;
          verdict = this.engine.evaluateOffer(current, part, classification, buildEvalOptions(current));
        }
      }

      const source = current;
      const marketplace = current.marketplace || entry.marketplace || null;
      if (verdict.decision === 'ACCEPT' && verdict.offer) {
        newCandidates.active.push({
          part_number: part,
          marketplace,
          marketplaceId: marketplace,
          vendor: 'ALL',
          ...verdict.offer,
          match_type: verdict.match_type,
          decision: 'ACCEPT',
          status: 'ACTIVE',
          enrichment: enrichmentSource,
          ...(this.evaluateBothMarkets ? {
            shipping_nl_decision: verdict.offer.shipping_nl_decision,
            shipping_de_decision: verdict.offer.shipping_de_decision,
            shipping_nl_evidence: verdict.offer.shipping_nl_evidence,
            shipping_de_evidence: verdict.offer.shipping_de_evidence
          } : {})
        });
      } else if (verdict.decision === 'REVIEW' && verdict.offer) {
        newCandidates.review.push({
          part_number: part,
          marketplace,
          marketplaceId: marketplace,
          vendor: 'ALL',
          ...verdict.offer,
          status: 'NEEDS_EVIDENCE',
          reason_codes: verdict.reason_codes,
          first_blocking_step: verdict.first_blocking_step,
          evidence_gaps: verdict.evidence_gaps,
          enrichment: enrichmentSource ? { attempted: true, source: enrichmentSource } : { attempted: false }
        });
      } else {
        newCandidates.rejected.push({
          part_number: part,
          marketplace,
          vendor: 'ALL',
          item_id: itemId,
          title: source.title || '',
          mpn: source.mpn || '',
          reason: 'validation_failed',
          primary_reason: verdict.first_blocking_step || 'MISSING_REQUIRED_DATA',
          reason_codes: verdict.reason_codes,
          match_type: verdict.match_type,
          status: 'REJECTED'
        });
      }
    }
    for (const [bucket, list] of Object.entries(newCandidates)) {
      for (const offer of list) ledger.candidates[bucket].push(offer);
    }
    return { new_candidates: newCandidates, evidence_enriched: evidenceEnriched, evidence_reused: evidenceReused };
  }

  /** @private */
  sumMarketplaces(ledger) {
    const totals = { raw_results: 0, client_passed: 0, client_rejected: 0, api_calls: 0, items_seen: 0 };
    for (const state of Object.values(ledger.marketplaces || {})) {
      totals.raw_results += state.raw_results || 0;
      totals.client_passed += state.client_passed || 0;
      totals.client_rejected += state.client_rejected || 0;
      totals.api_calls += state.api_calls || 0;
      totals.items_seen += state.items_seen || 0;
    }
    return totals;
  }
}
