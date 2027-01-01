/**
 * src/affiliate/EbayBrowseApiClient.js
 *
 * Phase 80 — eBay Browse API client with canonical evidence pass-through.
 *
 * Responsibilities (single layer, no duplicated decisions):
 *  - OAuth + rate-limited Browse searches per marketplace.
 *  - `filter=deliveryCountry:NL` on every search, with the successful filter
 *    result recorded as explicit shipping evidence (see EbayShippingEvidence).
 *  - getItem enrichment for candidates that still need product identity or
 *    shipping evidence, cached per item so the same listing is never verified
 *    twice.
 *  - Fail-closed transport: affiliate URL, campaign id, out-of-stock and
 *    explicit non-NL destinations.
 *
 * Product matching itself is delegated to OfferEvidenceMatcher so client,
 * engine, provider and store all apply exactly the same taxonomy.
 */

import { classifyOffer, MATCH_TYPES, isBundleTitle, isOfficialPackListing, extractPartNumbers } from './OfferEvidenceMatcher.js';
import {
  BROWSE_DELIVERY_FILTER,
  buildBrowseDeliveryEvidence,
  collectShippingDestinations,
  evaluateShippingEvidence,
  SHIPPING_STATUS
} from './EbayShippingEvidence.js';
import { validateBrowsePagination } from './EbayBrowsePagination.js';

/**
 * Public reference zip for the Netherlands. The official Browse API guide says
 * `contextualLocation` must always contain the country code *and* the zip code
 * when zip codes are used in that country. Without a zip eBay omits the
 * calculated-shipping `shippingOptions` container, which is indistinguishable
 * from "does not ship". This is a city-centre reference point, not a person's
 * address; `EBAY_CONTEXTUAL_ZIP` overrides it.
 */
export const NL_REFERENCE_ZIP = '1017AB';
export const DE_REFERENCE_ZIP = '10115';

export const BULK_ITEM_SCOPE = 'https://api.ebay.com/oauth/api_scope/buy.item.bulk';

// Includes the localized names eBay.nl returns for French and Dutch sellers.
const MPN_ASPECT_NAME = /^(?:mpn|manufacturer\s*part\s*number|hersteller-?nummer|herstellernummer|artikelnummer(?:\s*van\s*fabrikant)?|referenznummer|part\s*number|teilenummer|onderdeelnummer|num[eé]ro\s*de\s*pi[eè]ce(?:\s*fabricant)?|pi[eè]ce\s*n[°o]|r[eé]f[eé]rence\s*fabricant)$/i;
const GTIN_ASPECT_NAME = /^(?:gtin(?:-?13|-?14)?|ean(?:-?code)?|upc|isbn)$/i;
const BRAND_ASPECT_NAME = /^(?:brand|marke|merk|manufacturer|hersteller)$/i;

/**
 * Reads the rate-limit headers eBay reports on a failed Browse call. They are
 * only surfaced (never invented): when the API says nothing, this returns null.
 *
 * @param {Object} response fetch Response
 * @returns {{http_status: number, retry_after: string|null, limit: string|null, remaining: string|null, reset: string|null}|null}
 */
function readRateLimitHeaders(response) {
  if (!response || typeof response !== 'object') return null;
  const read = name => {
    const value = response.headers && typeof response.headers.get === 'function'
      ? response.headers.get(name)
      : null;
    return value == null ? null : String(value);
  };
  const info = {
    http_status: Number(response.status) || null,
    retry_after: read('retry-after'),
    limit: read('x-ratelimit-limit') ?? read('x-rate-limit-limit'),
    remaining: read('x-ratelimit-remaining') ?? read('x-rate-limit-remaining'),
    reset: read('x-ratelimit-reset') ?? read('x-rate-limit-reset')
  };
  if (info.retry_after == null && info.limit == null && info.remaining == null && info.reset == null) return null;
  return info;
}

/**
 * Reads the eBay error payload of a failed Browse call so the real `errorId`
 * and message survive into the checkpoints (Phase 109B.1, requirement 6).
 * Missing or unreadable bodies yield nulls — nothing is invented.
 *
 * @param {Object} response fetch Response
 * @returns {Promise<{error_code: string|null, error_message: string|null, errors: Array<Object>}>}
 */
async function readEbayErrorPayload(response) {
  const empty = { error_code: null, error_message: null, errors: [] };
  if (!response || typeof response.json !== 'function') return empty;
  try {
    const body = await response.json();
    const list = Array.isArray(body?.errors) ? body.errors : [];
    const first = list[0] || null;
    const errorCode = first?.errorId != null ? String(first.errorId) : null;
    const message = first
      ? ([first.message, first.longMessage].filter(Boolean).join(' — ') || null)
      : (body?.message ? String(body.message) : null);
    return {
      error_code: errorCode,
      error_message: message,
      errors: list.map(e => ({
        error_id: e?.errorId != null ? String(e.errorId) : null,
        message: e?.message || null,
        long_message: e?.longMessage || null,
        parameters: Array.isArray(e?.parameters) ? e.parameters : []
      }))
    };
  } catch {
    return empty;
  }
}

/**
 * @param {*} values
 * @returns {string[]}
 */
function uniqueStrings(values) {
  const out = [];
  for (const value of (Array.isArray(values) ? values : [])) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

/**
 * Flattens every aspect eBay can return for one item: the localizedAspects list
 * (always present) plus the `product` container's aspects and aspect groups
 * (only with fieldgroups=PRODUCT). Localized aspect objects use name/value or
 * localizedName/localizedValues depending on the container.
 *
 * @param {Object} raw getItem response
 * @returns {Array<{ name: string, value: string }>}
 */
export function normalizeDetailAspects(raw) {
  if (!raw || typeof raw !== 'object') return [];
  const out = [];
  const seen = new Set();
  const add = aspect => {
    if (!aspect || typeof aspect !== 'object') return;
    const name = String(aspect.name ?? aspect.localizedName ?? '').trim();
    if (!name) return;
    const values = [
      aspect.value,
      ...(Array.isArray(aspect.values) ? aspect.values : []),
      ...(Array.isArray(aspect.localizedValues) ? aspect.localizedValues : [])
    ];
    for (const value of values) {
      const text = typeof value === 'string' ? value.trim() : (value != null && typeof value !== 'object' ? String(value) : '');
      if (!text) continue;
      const key = `${name}\u0000${text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, value: text });
    }
  };
  for (const aspect of (Array.isArray(raw.localizedAspects) ? raw.localizedAspects : [])) add(aspect);
  const product = raw.product && typeof raw.product === 'object' ? raw.product : null;
  for (const aspect of (Array.isArray(product?.aspects) ? product.aspects : [])) add(aspect);
  for (const group of (Array.isArray(product?.aspectGroups) ? product.aspectGroups : [])) {
    for (const aspect of (Array.isArray(group?.aspects) ? group.aspects : [])) add(aspect);
  }
  return out;
}

/**
 * @param {Array<{ name: string, value: string }>} aspects
 * @param {RegExp} pattern
 * @returns {string[]}
 */
export function aspectValues(aspects, pattern) {
  return (Array.isArray(aspects) ? aspects : [])
    .filter(aspect => pattern.test(aspect.name))
    .map(aspect => aspect.value);
}

export class EbayBrowseApiClient {
  constructor(options = {}) {
    this.clientId = options.clientId ?? process.env.EBAY_CLIENT_ID;
    this.clientSecret = options.clientSecret ?? process.env.EBAY_CLIENT_SECRET;
    this.epnCampaignId = options.epnCampaignId ?? process.env.EBAY_EPN_CAMPAIGN_ID;
    this.marketplaceId = options.marketplaceId ?? process.env.EBAY_MARKETPLACE_ID ?? 'EBAY_DE';
    this.defaultSeller = options.defaultSeller ?? 'saegenspezi_de';
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.mockToken = options.mockToken ?? null;
    this.sleepFn = options.sleepFn ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.deliveryCountry = options.deliveryCountry ?? 'NL';
    this.contextualZip = options.contextualZip ?? process.env.EBAY_CONTEXTUAL_ZIP ?? null;
    // The NL zip is required for calculated shipping; a reference zip is used
    // unless one is configured. `referenceZipFallback: false` reproduces the
    // historical country-only context (used by the controlled comparison).
    this.referenceZipFallback = options.referenceZipFallback !== false;
    this.contextualZipByCountry = {
      NL: this.contextualZip || (this.referenceZipFallback ? NL_REFERENCE_ZIP : null),
      DE: options.contextualZipDe ?? process.env.EBAY_CONTEXTUAL_ZIP_DE ?? (this.referenceZipFallback ? DE_REFERENCE_ZIP : null)
    };
    this.bulkToken = this.mockToken;
    this.bulkTokenExpiry = this.mockToken ? Infinity : 0;
    this.bulkTokenError = null;
    // Wave 10J: optional endpoint overrides let the regression test exercise
    // the real request/parse paths against a local simulated eBay API without
    // spending live quota. Production keeps the official endpoints by default.
    this.tokenEndpoint = options.tokenEndpoint ?? process.env.EBAY_OAUTH_TOKEN_ENDPOINT ?? 'https://api.ebay.com/identity/v1/oauth2/token';
    this.browseApiEndpoint = options.browseApiEndpoint ?? process.env.EBAY_BROWSE_API_ENDPOINT ?? 'https://api.ebay.com/buy/browse/v1/item_summary/search';
    this.itemDetailEndpoint = options.itemDetailEndpoint ?? process.env.EBAY_ITEM_ENDPOINT ?? 'https://api.ebay.com/buy/browse/v1/item';
    this.rateLimitEndpoint = options.rateLimitEndpoint ?? process.env.EBAY_RATE_LIMIT_ENDPOINT ?? 'https://api.ebay.com/developer/analytics/v1_beta/rate_limit/';
    // Wave 11A: only real official endpoints are production-live. Test doubles
    // with a mock token or an overridden endpoint never activate the lazy guard.
    this.endpointOverridden = Boolean(
      options.tokenEndpoint || options.browseApiEndpoint || options.itemDetailEndpoint || options.rateLimitEndpoint
      || process.env.EBAY_OAUTH_TOKEN_ENDPOINT || process.env.EBAY_BROWSE_API_ENDPOINT
      || process.env.EBAY_ITEM_ENDPOINT || process.env.EBAY_RATE_LIMIT_ENDPOINT
    );
    this.cachedAccessToken = this.mockToken;
    this.tokenExpiry = this.mockToken ? Infinity : 0;
    this.lastQueryAt = 0;
    this.partCache = new Map();
    this.itemDetailCache = new Map();
    this.lastAuthError = null;
    // Wave 8F: real HTTP accounting. A caller-side "call" can be a cache hit or
    // a locally rejected request; only these counters match eBay's quota.
    this.httpRequests = { total: 0, search: 0, get_item: 0, get_items: 0, oauth: 0, rate_limit: 0 };
    this.cacheHits = { search: 0, get_item: 0 };
    // Wave 10Z/11A: central quota guard. An explicit guard instance always wins;
    // Wave 11A makes the guard fail-closed by default for real production
    // credentials on the official endpoints, so manual scripts and processes
    // outside GitHub can no longer bypass the shared ledger and reconciliation.
    this.budgetGuard = options.budgetGuard && typeof options.budgetGuard === 'object' ? options.budgetGuard : null;
    this.budgetGuardDisabled = options.budgetGuard === false;
    this._lazyBudgetGuard = undefined;
  }

  isConfigured() {
    return process.env.EBAY_ENABLED === 'true' && Boolean(this.fetchFn && (this.mockToken || (this.clientId && this.clientSecret)));
  }

  hasAffiliateConfig() {
    return /^\d+$/.test(String(this.epnCampaignId ?? ''));
  }

  preflight() {
    const missing = [];
    if (!this.mockToken && !this.clientId) missing.push('EBAY_CLIENT_ID');
    if (!this.mockToken && !this.clientSecret) missing.push('EBAY_CLIENT_SECRET');
    if (!this.hasAffiliateConfig()) missing.push('EBAY_EPN_CAMPAIGN_ID');
    if (!this.fetchFn) missing.push('fetch');
    return { enabled: process.env.EBAY_ENABLED === 'true', ready: this.isConfigured() && this.hasAffiliateConfig(), missing };
  }

  async resolveBudgetGuard() {
    if (this.budgetGuard) return this.budgetGuard;
    if (this.budgetGuardDisabled) return null;
    if (this._lazyBudgetGuard !== undefined) return this._lazyBudgetGuard;
    const mode = String(process.env.EBAY_CALL_BUDGET_GUARD || '').toLowerCase();
    const realLiveConfiguration = !this.mockToken
      && Boolean(this.clientId && this.clientSecret)
      && !this.endpointOverridden;
    const testEnvironment = String(process.env.NODE_ENV || '').toLowerCase() === 'test';
    // Default-on for real live traffic; `on` also forces guard use in tests.
    // Explicit `off` remains available only for local test/diagnostic setups.
    const guardRequired = mode === 'on'
      || (mode !== 'off' && !testEnvironment && realLiveConfiguration);
    if (!guardRequired) {
      this.budgetGuardDisabled = true;
      this._lazyBudgetGuard = null;
      return null;
    }
    const { EbayCallBudgetGuard } = await import('./EbayCallBudgetGuard.js');
    const { createGitHubCentralQuotaClient } = await import('./CentralQuotaLedger.js');
    // A manual or external process without a workflow batch id still gets a
    // stable batch id per agent, so restarts in one window cannot reset 1,400.
    const batchId = process.env.EBAY_CALL_BATCH_ID
      || (process.env.GITHUB_RUN_ID ? `gh-run-${process.env.GITHUB_RUN_ID}` : `manual-${process.env.EBAY_CALL_AGENT || 'shared'}`);
    // Wave 11B: real live traffic must use the cross-runtime central store.
    const centralRequired = guardRequired && realLiveConfiguration && !testEnvironment;
    const centralClient = centralRequired ? createGitHubCentralQuotaClient({ env: process.env }) : null;
    this._lazyBudgetGuard = new EbayCallBudgetGuard({
      batchId,
      clientId: this.clientId,
      workflow: process.env.GITHUB_WORKFLOW || null,
      agent: process.env.EBAY_CALL_AGENT || null,
      quotaProvider: async () => this.getRateLimitQuota(),
      centralClient,
      centralRequired
    });
    return this._lazyBudgetGuard;
  }

  /**
   * Wave 11B: cleanly release the central quota batch lease at the end of a
   * run so its unused ceiling returns to the shared window. Crashes never call
   * this; their batch stays allocated and is stopped conservatively.
   */
  async finishBudgetLease() {
    const guard = this.budgetGuard || this._lazyBudgetGuard;
    if (!guard || typeof guard.finishCentralLease !== 'function') {
      return { ok: true, released: false, reason: 'NO_ACTIVE_GUARD' };
    }
    if (typeof guard.centralActive === 'function' && !guard.centralActive()) {
      return { ok: true, released: false, reason: 'CENTRAL_NOT_ACTIVE' };
    }
    try {
      return await guard.finishCentralLease();
    } catch (error) {
      return { ok: false, released: false, reason: 'CENTRAL_RELEASE_FAILED', error: String(error?.message || error) };
    }
  }

  /**
   * Wave 10Z: called immediately before every Browse HTTP request, including
   * retries. Returns null when allowed, or a failure descriptor when blocked.
   */
  async beforeGuardedBrowseCall(kind, meta = {}) {
    const guard = await this.resolveBudgetGuard();
    if (!guard) return null;
    const decision = await guard.beforeBrowseCall({ kind, ...meta });
    if (decision.allowed) return null;
    return {
      error: `eBay quota guard blocked ${kind}: ${decision.reason}`,
      extra: {
        quota_guard_blocked: true,
        quota_guard_reason: decision.reason,
        quota_guard: decision
      }
    };
  }

  async afterGuardedBrowseCall(kind, response, error = null) {
    const guard = await this.resolveBudgetGuard();
    if (!guard) return;
    try {
      await guard.afterBrowseCall({
        kind,
        http_status: Number(response?.status) || null,
        rate_limit: response ? readRateLimitHeaders(response) : null,
        error: error ? String(error.message || error) : null
      });
    } catch {
      // Guard telemetry must never crash the transport.
    }
  }

  buildAffiliateUrl(itemAffiliateWebUrl) {
    if (!this.hasAffiliateConfig() || typeof itemAffiliateWebUrl !== 'string') return '';
    try {
      const url = new URL(itemAffiliateWebUrl);
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^(?:[a-z0-9-]+\.)*ebay\.(?:de|nl|com)$/i.test(url.hostname)) return '';
      const ids = [...url.searchParams.getAll('campid'), ...url.searchParams.getAll('affiliateCampaignId')];
      if (ids.length !== 1 || ids[0] !== String(this.epnCampaignId)) return '';
      return url.toString();
    } catch {
      return '';
    }
  }

  /**
   * Builds X-EBAY-C-ENDUSERCTX.
   *
   * Per the official Browse API documentation the contextualLocation value must
   * contain the delivery country and, when zip codes are used in that country,
   * the postal code. The Netherlands uses postal codes, so a configured
   * EBAY_CONTEXTUAL_ZIP makes shipping options (and therefore per-item shipping
   * proof) actually returnable. Without it eBay may omit the shippingOption
   * container entirely, which used to be indistinguishable from "does not ship".
   *
   * @returns {string}
   */
  contextualZipFor(country = this.deliveryCountry) {
    const code = String(country || '').toUpperCase();
    const zip = this.contextualZipByCountry?.[code];
    return zip ? String(zip).replace(/\s+/g, '').toUpperCase() : null;
  }

  countHttp(kind) {
    this.httpRequests[kind] = (this.httpRequests[kind] || 0) + 1;
    this.httpRequests.total += 1;
  }

  getTelemetrySnapshot() {
    const searchCalls = this.httpRequests.search || 0;
    const getItemCalls = this.httpRequests.get_item || 0;
    const getItemsCalls = this.httpRequests.get_items || 0;
    const oauthCalls = this.httpRequests.oauth || 0;
    const rateLimitCalls = this.httpRequests.rate_limit || 0;
    const cacheHitsSearch = this.cacheHits.search || 0;
    const cacheHitsGetItem = this.cacheHits.get_item || 0;
    return {
      search_calls: searchCalls,
      get_item_calls: getItemCalls,
      get_items_calls: getItemsCalls,
      oauth_calls: oauthCalls,
      rate_limit_calls: rateLimitCalls,
      cache_hits_search: cacheHitsSearch,
      cache_hits_get_item: cacheHitsGetItem,
      total_cache_hits: cacheHitsSearch + cacheHitsGetItem,
      total_http_requests: this.httpRequests.total || 0
    };
  }

  buildEndUserContext(country = this.deliveryCountry) {
    const code = String(country || this.deliveryCountry || 'NL').toUpperCase();
    const zip = this.contextualZipFor(code);
    const location = zip
      ? `country%3D${code}%2Czip%3D${encodeURIComponent(zip)}`
      : `country%3D${code}`;
    return `affiliateCampaignId=${this.epnCampaignId},contextualLocation=${location}`;
  }

  async getAccessToken() {
    if (!this.isConfigured() || !this.hasAffiliateConfig()) return null;
    this.lastAuthError = null;
    if (this.cachedAccessToken && Date.now() < this.tokenExpiry - 60000) return this.cachedAccessToken;
    try {
      this.countHttp('oauth');
      const response = await this.fetchFn(this.tokenEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`
        },
        body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'https://api.ebay.com/oauth/api_scope' }).toString()
      });
      if (!response.ok) {
        this.lastAuthError = `OAuth HTTP ${response.status}`;
        return null;
      }
      const data = await response.json();
      if (!data.access_token) {
        this.lastAuthError = 'OAuth response missing access_token';
        return null;
      }
      this.cachedAccessToken = data.access_token;
      this.tokenExpiry = Date.now() + (Number(data.expires_in) || 7200) * 1000;
      return this.cachedAccessToken;
    } catch {
      this.lastAuthError = 'OAuth request failed';
      return null;
    }
  }

  async searchItems(searchParams = {}) {
    const fail = (error, extra = {}) => ({ success: false, items: [], total: 0, errors: [error], ...extra });
    if (process.env.EBAY_ENABLED !== 'true') return fail('eBay disabled.');
    if (!this.isConfigured() || !this.hasAffiliateConfig()) return fail('eBay Browse API not configured.');
    // Phase 76D: per-call marketplace override (engine searches NL and DE with one client)
    const marketplaceId = ['EBAY_DE', 'EBAY_NL'].includes(searchParams.marketplace) ? searchParams.marketplace : this.marketplaceId;
    if (!['EBAY_DE', 'EBAY_NL'].includes(marketplaceId)) return fail('Unsupported eBay marketplace.');
    const part = String(searchParams.partNumber ?? '').trim();
    const compact = part.replace(/[\s-]/g, '');
    if (!/^\d{11}$/.test(compact)) return fail('Valid partNumber required.');
    const substitutes = Array.isArray(searchParams.verifiedSubstitutes) ? searchParams.verifiedSubstitutes : [];
    // Phase 97: caller-supplied query hints surface *other* listings of the same
    // part (e.g. model + part name). They only change what is searched; identity
    // still has to be proven by the engine.
    const extraQueries = (Array.isArray(searchParams.extraQueries) ? searchParams.extraQueries : [])
      .filter(query => typeof query === 'string' && query.trim())
      .map(query => query.trim())
      .slice(0, 3);
    // Phase 100: an explicit plan lets a caller issue one planned query at a
    // time and record which of them completed, so a 429 on the second of three
    // does not discard the answer of the first.
    const explicitQueries = (Array.isArray(searchParams.queryPlan) ? searchParams.queryPlan : [])
      .filter(query => typeof query === 'string' && query.trim())
      .map(query => query.trim())
      .slice(0, 6);
    // Phase 76C: seller filter optional — null/''/'ALL' searches all suitable sellers
    const seller = Object.prototype.hasOwnProperty.call(searchParams, 'seller') ? searchParams.seller : this.defaultSeller;
    const key = `${marketplaceId}:${seller ?? 'ALL'}:${compact}:${substitutes.join(',')}:${extraQueries.join('|')}:${explicitQueries.join('|')}`;
    if (this.partCache.has(key)) {
      this.cacheHits.search += 1;
      return this.partCache.get(key);
    }
    const token = await this.getAccessToken();
    if (!token) return fail(this.lastAuthError || 'Unable to acquire OAuth token for eBay Browse API.');
    const formatted = `${compact.slice(0, 4)} ${compact.slice(4, 7)} ${compact.slice(7)}`;
    let queries = explicitQueries.length > 0
      ? [...explicitQueries]
      : [formatted, compact, `STIHL ${compact}`];
    if (explicitQueries.length === 0) {
      for (const substitute of (Array.isArray(searchParams.verifiedSubstitutes) ? searchParams.verifiedSubstitutes : []).slice(0, 2)) {
        if (/^\d{11}$/.test(String(substitute))) queries.push(`STIHL ${substitute}`);
      }
      for (const query of extraQueries) {
        if (!queries.includes(query)) queries.push(query);
      }
    }
    // Phase 76D: maxQueries bounds fan-out for large batches (default full ladder)
    queries = queries.slice(0, Math.max(1, Math.min(queries.length, Number(searchParams.maxQueries) || queries.length)));
    const items = new Map();
    // Phase 76G: funnel instrumentation — raw API results vs client-passed results
    const rawSummaries = [];
    const rawUnique = new Set();
    const sellerFilter = seller && seller !== 'ALL' ? `,sellers:{${seller}}` : '';
    const filter = `${BROWSE_DELIVERY_FILTER}${sellerFilter}`;
    const endUserContext = this.buildEndUserContext();
    const answeredQueries = [];
    for (const query of queries) {
      try {
        const wait = 1000 - (Date.now() - this.lastQueryAt);
        if (this.lastQueryAt && wait > 0) await this.sleepFn(wait);
        const url = new URL(this.browseApiEndpoint);
        url.searchParams.set('q', query);
        // Phase 80: deliveryCountry:NL restricts results to items that can be
        // delivered to NL; the successful response is recorded as evidence.
        url.searchParams.set('filter', filter);
        url.searchParams.set('limit', String(Math.max(1, Math.min(200, Number(searchParams.limit) || 10))));
        this.lastQueryAt = Date.now();
        const guardBlock = await this.beforeGuardedBrowseCall('search', { query, marketplace: marketplaceId });
        if (guardBlock) return fail(guardBlock.error, guardBlock.extra);
        this.countHttp('search');
        const response = await this.fetchFn(url.toString(), {
          headers: {
            Authorization: `Bearer ${token}`,
            'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
            'X-EBAY-C-ENDUSERCTX': endUserContext
          }
        });
        await this.afterGuardedBrowseCall('search', response);
        if (!response.ok) return fail(`eBay Browse API returned HTTP ${response.status}`, { rate_limit: readRateLimitHeaders(response) });
        const body = await response.json();
        answeredQueries.push(query);
        for (const raw of (Array.isArray(body.itemSummaries) ? body.itemSummaries : [])) {
          rawSummaries.push(raw);
          if (raw?.itemId) rawUnique.add(raw.itemId);
        }
      } catch {
        return fail('eBay Browse API request failed.');
      }
    }
    // Verified substitutes declared by the caller are the only alternative part
    // numbers a title match may reference without becoming a contradiction.
    const verifiedReplacements = [
      ...(Array.isArray(searchParams.verifiedReplacements) ? searchParams.verifiedReplacements : []),
      ...substitutes
        .filter(substitute => /^\d{11}$/.test(String(substitute)))
        .map(substitute => ({ part_number: compact, replacement_part_number: String(substitute), verified: true }))
    ];
    const deliveryEvidence = buildBrowseDeliveryEvidence({
      marketplaceId,
      filter,
      httpStatus: 200,
      applied: answeredQueries.length > 0,
      itemCount: rawUnique.size,
      queries: answeredQueries,
      endUserContext
    });
    // Phase 101: opt-in funnel diagnostics. When a caller asks for them, the
    // client returns *why* it dropped a listing before evaluateOffer(); the
    // default response keeps exactly its previous shape.
    const collectRejected = searchParams.diagnostics === true ? [] : null;
    const parse = this.parseItemSummariesDetailed(rawSummaries, compact, searchParams.verifiedSubstitutes, {
      marketplace: marketplaceId,
      deliveryEvidence,
      catalogModels: searchParams.catalogModels,
      catalogPartName: searchParams.catalogPartName || '',
      verifiedReplacements,
      collectRejected
    });
    for (const item of parse.items) {
      if (!items.has(item.item_id)) items.set(item.item_id, item);
    }
    const stats = {
      raw_count: rawSummaries.length,
      raw_unique_count: rawUnique.size,
      client_passed_count: items.size,
      client_rejected_count: parse.rejected_count,
      client_rejection_reasons: parse.rejection_reasons,
      query_count: queries.length,
      ...(collectRejected ? { rejected_items: collectRejected.slice(0, 40) } : {})
    };
    const result = {
      success: true,
      items: [...items.values()],
      total: items.size,
      errors: [],
      stats,
      delivery_evidence: deliveryEvidence
    };
    this.partCache.set(key, result);
    return result;
  }

  /**
   * Phase DE-2: one Browse search restricted to a delivery country, returning
   * the raw item summaries instead of NL-adjudicated offers.
   *
   * It exists so German delivery eligibility can be proven with the same class
   * of evidence the Dutch pipeline uses (`deliveryCountry:<CC>`), without ever
   * writing a Dutch fact from a German response. The caller owns the decision.
   *
   * @param {Object} params
   * @param {string} params.partNumber 11-digit canonical part number
   * @param {string} [params.country='DE'] ISO-2 delivery country
   * @param {string} [params.marketplace='EBAY_DE'] EBAY_DE | EBAY_NL
   * @param {string} [params.seller='ALL'] eBay seller filter
   * @param {number} [params.limit=100]
   * @param {number} [params.offset=0]
   * @param {string} [params.sort]
   * @param {string} [params.query] explicit query (defaults to the part number)
   * @returns {Promise<{ success: boolean, items: Array<Object>, total: number, filter: string|null, query: string|null, marketplace: string|null, http_status: number|null, end_user_context: string|null, rate_limit: Object|null, rate_limited: boolean, errors: string[] }>}
   */
  async searchPartSummariesForDelivery(params = {}) {
    const fail = (error, extra = {}) => ({
      success: false,
      items: [],
      total: 0,
      filter: null,
      query: null,
      marketplace: null,
      http_status: null,
      end_user_context: null,
      rate_limit: null,
      rate_limited: false,
      errors: [error],
      ...extra
    });
    if (process.env.EBAY_ENABLED !== 'true') return fail('eBay disabled.');
    if (!this.isConfigured() || !this.hasAffiliateConfig()) return fail('eBay Browse API not configured.');
    const country = String(params.country || 'DE').toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) return fail('country must be an ISO-2 code.');
    const marketplaceId = ['EBAY_DE', 'EBAY_NL'].includes(params.marketplace) ? params.marketplace : this.marketplaceId;
    const rawQuery = typeof params.query === 'string' && params.query.trim() ? params.query.trim() : '';
    const part = String(params.partNumber ?? '').replace(/[\s-]/g, '');
    if (!rawQuery && !/^\d{11}$/.test(part)) return fail('Valid partNumber or query required.');
    const limit = Math.max(1, Math.min(200, Number(params.limit) || 100));
    const offset = Math.max(0, Number(params.offset) || 0);
    if (offset > 0) {
      const pagination = validateBrowsePagination({ offset, limit });
      if (!pagination.valid) return fail(`Invalid Browse pagination: ${pagination.reason}`, { pagination_rejected: true });
    }
    const token = await this.getAccessToken();
    if (!token) return fail(this.lastAuthError || 'Unable to acquire OAuth token for eBay Browse API.');

    const seller = Object.prototype.hasOwnProperty.call(params, 'seller') ? params.seller : 'ALL';
    const sellerFilter = seller && seller !== 'ALL' ? `,sellers:{${seller}}` : '';
    const filter = `deliveryCountry:${country}${sellerFilter}`;
    const query = rawQuery || `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`;
    // Same encoded header the search path uses, including the zip this country
    // needs; a country-only header drops calculated-shipping costs.
    const endUserContext = this.buildEndUserContext(country);

    try {
      const wait = 1000 - (Date.now() - this.lastQueryAt);
      if (this.lastQueryAt && wait > 0) await this.sleepFn(wait);
      const url = new URL(this.browseApiEndpoint);
      url.searchParams.set('q', query);
      url.searchParams.set('filter', filter);
      url.searchParams.set('limit', String(limit));
      if (offset > 0) url.searchParams.set('offset', String(offset));
      if (params.sort === 'newlyListed' || params.sort === 'endingSoonest' || params.sort === 'price') {
        url.searchParams.set('sort', String(params.sort));
      }
      this.lastQueryAt = Date.now();
      const guardBlock = await this.beforeGuardedBrowseCall('search', { query, marketplace: marketplaceId, part_number: params.partNumber ?? null });
      if (guardBlock) {
        return fail(guardBlock.error, {
          filter,
          query,
          marketplace: marketplaceId,
          http_status: null,
          end_user_context: endUserContext,
          rate_limit: null,
          rate_limited: false,
          ...guardBlock.extra
        });
      }
      this.countHttp('search');
      const response = await this.fetchFn(url.toString(), {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
          'X-EBAY-C-ENDUSERCTX': endUserContext
        }
      });
      await this.afterGuardedBrowseCall('search', response);
      const rateLimit = response.ok ? null : readRateLimitHeaders(response);
      if (!response.ok) {
        return fail(`eBay Browse API returned HTTP ${response.status}`, {
          filter,
          query,
          marketplace: marketplaceId,
          http_status: Number(response.status) || null,
          end_user_context: endUserContext,
          rate_limit: rateLimit,
          rate_limited: Number(response.status) === 429
        });
      }
      const body = await response.json();
      const summaries = Array.isArray(body?.itemSummaries) ? body.itemSummaries : [];
      const items = summaries
        .filter(raw => raw && typeof raw.itemId === 'string' && raw.itemId)
        .map(raw => {
          const affiliateUrl = this.buildAffiliateUrl(raw.itemAffiliateWebUrl) || null;
          const opts = Array.isArray(raw.shippingOptions) ? raw.shippingOptions : [];
          let shippingCost = null;
          for (const opt of opts) {
            const val = this.parseAmount(opt?.shippingCost?.value);
            if (val !== null && (shippingCost === null || val < shippingCost)) shippingCost = val;
          }
          return {
            item_id: raw.itemId,
            title: typeof raw.title === 'string' ? raw.title : '',
            mpn: raw.mpn ?? '',
            brand: raw.brand ?? '',
            manufacturer: raw.manufacturer ?? '',
            gtin: raw.gtin ?? null,
            aspects: Array.isArray(raw.localizedAspects) ? raw.localizedAspects : [],
            price: this.parseAmount(raw.price?.value),
            item_price: this.parseAmount(raw.price?.value),
            currency: raw.price?.currency || null,
            shipping_cost: shippingCost,
            seller_name: typeof raw.seller?.username === 'string' ? raw.seller.username : null,
            shipping_options: opts,
            buying_options: Array.isArray(raw.buyingOptions) ? raw.buyingOptions : [],
            marketplace: marketplaceId,
            marketplaceId,
            delivery_country: country,
            affiliate_url: affiliateUrl,
            itemAffiliateWebUrl: affiliateUrl,
            image_url: raw.image?.imageUrl ?? null,
            condition: raw.condition ?? null,
            quantity: Number.isFinite(Number(raw.quantity)) ? Number(raw.quantity) : null
          };
        });
      const deliveryEvidence = buildBrowseDeliveryEvidence({
        deliveryCountry: country,
        marketplaceId,
        filter,
        httpStatus: 200,
        applied: true,
        itemCount: items.length,
        queries: [query],
        endUserContext
      });
      return {
        success: true,
        items,
        raw_count: summaries.length,
        total: Number.isFinite(Number(body?.total)) ? Number(body.total) : items.length,
        filter,
        query,
        marketplace: marketplaceId,
        delivery_country: country,
        delivery_evidence: deliveryEvidence,
        http_status: 200,
        end_user_context: endUserContext,
        rate_limit: null,
        rate_limited: false,
        errors: []
      };
    } catch {
      return fail('eBay Browse API request failed.', { filter, query, marketplace: marketplaceId, end_user_context: endUserContext });
    }
  }

  /**
   * Multi-result Browse sweep (up to 200 items per API call) for high-yield
   * seller / series / category discovery via the inverted MPN index.
   * Always enforces `deliveryCountry:NL` and valid EPN campaign URLs.
   *
   * @param {Object} params
   * @param {string} params.query
   * @param {string} [params.marketplace] EBAY_NL | EBAY_DE
   * @param {string|null} [params.seller] seller username or 'ALL'
   * @param {number} [params.limit=50]
   * @param {number} [params.offset=0]
   * @param {string} [params.sort] Browse sort (e.g. `newlyListed`)
   */
  async searchSweep(params = {}) {
    const fail = (error, extra = {}) => ({ success: false, summaries: [], total: 0, errors: [error], ...extra });
    if (process.env.EBAY_ENABLED !== 'true') return fail('eBay disabled.');
    if (!this.isConfigured() || !this.hasAffiliateConfig()) return fail('eBay Browse API not configured.');
    const marketplaceId = ['EBAY_DE', 'EBAY_NL'].includes(params.marketplace) ? params.marketplace : this.marketplaceId;
    if (!['EBAY_DE', 'EBAY_NL'].includes(marketplaceId)) return fail('Unsupported eBay marketplace.');
    const query = String(params.query || '').trim();
    if (!query) return fail('Valid sweep query required.');

    // Phase 109B.1 — one central gate before any OAuth token or Browse call:
    // eBay rejects `offset % limit !== 0` with HTTP 400, so an unservable
    // request must never leave this process.
    const pagination = validateBrowsePagination({ offset: params.offset ?? 0, limit: params.limit ?? 50 });
    if (!pagination.valid) {
      return fail(`Invalid Browse pagination: ${pagination.reason}`, {
        pagination_rejected: true,
        pagination_error: { code: pagination.code, reason: pagination.reason, offset: pagination.offset, limit: pagination.limit },
        error_code: pagination.code,
        error_message: pagination.reason,
        http_status: null,
        rate_limited: false
      });
    }

    const token = await this.getAccessToken();
    if (!token) return fail(this.lastAuthError || 'Unable to acquire OAuth token for eBay Browse API.');

    const seller = Object.prototype.hasOwnProperty.call(params, 'seller') ? params.seller : 'ALL';
    const sellerFilter = seller && seller !== 'ALL' ? `,sellers:{${seller}}` : '';
    const deliveryCountry = /^[A-Z]{2}$/i.test(String(params.deliveryCountry || ''))
      ? String(params.deliveryCountry).toUpperCase()
      : 'NL';
    const baseDeliveryFilter = deliveryCountry === 'NL'
      ? BROWSE_DELIVERY_FILTER
      : `deliveryCountry:${deliveryCountry}`;
    const filter = `${baseDeliveryFilter}${sellerFilter}`;
    const endUserContext = this.buildEndUserContext(deliveryCountry);
    const limit = Math.max(1, Math.min(200, Number(params.limit) || 50));
    const offset = Math.max(0, Number(params.offset) || 0);

    try {
      const wait = 1000 - (Date.now() - this.lastQueryAt);
      if (this.lastQueryAt && wait > 0) await this.sleepFn(wait);
      const url = new URL(this.browseApiEndpoint);
      url.searchParams.set('q', query);
      url.searchParams.set('filter', filter);
      url.searchParams.set('limit', String(limit));
      if (offset > 0) url.searchParams.set('offset', String(offset));
      // Wave 8H: `newlyListed` reaches listings published after earlier rounds;
      // it changes only the order of the same filtered result set.
      if (params.sort === 'newlyListed' || params.sort === 'endingSoonest' || params.sort === 'price') {
        url.searchParams.set('sort', String(params.sort));
      }
      this.lastQueryAt = Date.now();
      const guardBlock = await this.beforeGuardedBrowseCall('search', { query, marketplace: marketplaceId });
      if (guardBlock) return fail(guardBlock.error, { ...guardBlock.extra, http_status: null, rate_limited: false });
      this.countHttp('search');
      const response = await this.fetchFn(url.toString(), {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
          'X-EBAY-C-ENDUSERCTX': endUserContext
        }
      });
      await this.afterGuardedBrowseCall('search', response);
      if (!response.ok) {
        const ebayError = await readEbayErrorPayload(response);
        return fail(`eBay Browse API returned HTTP ${response.status}`, {
          http_status: response.status,
          error_code: ebayError.error_code,
          error_message: ebayError.error_message,
          ebay_errors: ebayError.errors,
          rate_limit: readRateLimitHeaders(response)
        });
      }
      const body = await response.json();
      const rawSummaries = Array.isArray(body.itemSummaries) ? body.itemSummaries : [];
      const deliveryEvidence = buildBrowseDeliveryEvidence({
        marketplaceId,
        filter,
        httpStatus: 200,
        applied: true,
        itemCount: rawSummaries.length,
        queries: [query],
        endUserContext
      });
      const summaries = [];
      for (const item of rawSummaries) {
        if (!item?.itemId) continue;
        const affiliateUrl = this.buildAffiliateUrl(item.itemAffiliateWebUrl);
        if (!affiliateUrl) continue;
        if (item.estimatedAvailabilities?.some(a => a?.estimatedAvailabilityStatus === 'OUT_OF_STOCK')) continue;
        const shipping = evaluateShippingEvidence({
          shippingOptions: item.shippingOptions,
          browseDeliveryEvidence: deliveryEvidence
        });
        if (shipping.status === SHIPPING_STATUS.DOES_NOT_SHIP) continue;
        const logistics = collectShippingDestinations(item.shippingOptions);
        summaries.push({
          item_id: item.itemId,
          title: String(item.title || ''),
          mpn: item.mpn ?? '',
          brand: item.brand ?? '',
          manufacturer: item.manufacturer ?? '',
          gtin: item.gtin ?? null,
          aspects: Array.isArray(item.localizedAspects) ? item.localizedAspects : [],
          seller_name: item.seller?.username ?? '',
          item_price: this.parseAmount(item.price?.value),
          currency: item.price?.currency ?? null,
          shipping_cost_nl: shipping.shipping_cost_nl,
          ships_to_nl: shipping.confirmed_to_nl,
          shipping_status: shipping.status,
          shipping_destinations: logistics.destinations,
          shipping_evidence: { browse_delivery: deliveryEvidence },
          evidence: { shipping: shipping.evidence },
          item_url: affiliateUrl,
          affiliate_url: affiliateUrl,
          itemAffiliateWebUrl: affiliateUrl,
          image_url: item.image?.imageUrl ?? null,
          condition: item.condition ?? null,
          quantity: Number.isFinite(Number(item.quantity)) ? Number(item.quantity) : null,
          marketplace: marketplaceId,
          marketplaceId: marketplaceId
        });
      }
      return {
        success: true,
        summaries,
        raw_count: rawSummaries.length,
        total: Number.isFinite(Number(body.total)) ? Number(body.total) : rawSummaries.length,
        delivery_evidence: deliveryEvidence,
        rate_limit: readRateLimitHeaders(response),
        errors: []
      };
    } catch {
      return fail('eBay Browse API request failed.');
    }
  }

  /**
   * Fetches full item detail (getItem) and normalizes the fields that matter for
   * activation: MPN, GTIN, brand, product aspects, shipping, quantity, affiliate URL.
   *
   * @param {string} itemId
   * @param {Object} [options]
   * @param {string} [options.marketplace] EBAY_NL | EBAY_DE
   * @param {boolean} [options.fieldgroupsProduct=true] request the PRODUCT field group
   *   (adds the `product` container with mpns/gtins/aspects; without it the
   *   seller-declared MPN is often missing and identity can never be proven)
   * @param {boolean} [options.force] bypass the in-memory cache
   * @returns {Promise<{ success: boolean, item: Object|null, cached: boolean, errors: string[] }>}
   */
  async getItem(itemId, options = {}) {
    const fail = (error, extra = {}) => ({ success: false, item: null, cached: false, errors: [error], ...extra });
    if (typeof itemId !== 'string' || !itemId) return fail('itemId required.');
    if (process.env.EBAY_ENABLED !== 'true') return fail('eBay disabled.');
    if (!this.isConfigured() || !this.hasAffiliateConfig()) return fail('eBay Browse API not configured.');
    const marketplaceId = ['EBAY_DE', 'EBAY_NL'].includes(options.marketplace) ? options.marketplace : this.marketplaceId;
    const deliveryCountry = /^[A-Z]{2}$/i.test(String(options.deliveryCountry || ''))
      ? String(options.deliveryCountry).toUpperCase()
      : this.deliveryCountry;
    const cacheKey = `${marketplaceId}:${deliveryCountry}:${itemId}`;
    if (!options.force && this.itemDetailCache.has(cacheKey)) {
      this.cacheHits.get_item += 1;
      return { success: true, item: this.itemDetailCache.get(cacheKey), cached: true, errors: [] };
    }
    const token = await this.getAccessToken();
    if (!token) return fail(this.lastAuthError || 'Unable to acquire OAuth token for eBay Browse API.');
    try {
      const url = new URL(`${this.itemDetailEndpoint}/${encodeURIComponent(itemId)}`);
      if (options.fieldgroupsProduct !== false) url.searchParams.set('fieldgroups', 'PRODUCT');
      const guardBlock = await this.beforeGuardedBrowseCall('get_item', { item_id: itemId, marketplace: marketplaceId });
      if (guardBlock) return fail(guardBlock.error, { http_status: null, ...guardBlock.extra });
      this.countHttp('get_item');
      const response = await this.fetchFn(url.toString(), {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
          'X-EBAY-C-ENDUSERCTX': this.buildEndUserContext(deliveryCountry)
        }
      });
      await this.afterGuardedBrowseCall('get_item', response);
      if (!response.ok) return fail(`eBay getItem returned HTTP ${response.status}`, { http_status: response.status, rate_limit: readRateLimitHeaders(response) });
      const body = await response.json();
      if (!body || body.errors || !body.itemId) return fail('eBay getItem returned no item.');
      const detail = this.parseItemDetail(body, marketplaceId);
      if (!detail) return fail('eBay getItem response could not be parsed.');
      this.itemDetailCache.set(cacheKey, detail);
      return { success: true, item: detail, cached: false, errors: [] };
    } catch {
      return fail('eBay getItem request failed.');
    }
  }

  /**
   * OAuth token for the bulk `getItems` resource. eBay grants `buy.item.bulk`
   * separately from the plain Browse scope, and a token without it fails the
   * whole call with HTTP 403. It is requested once per process and the failure
   * reason is kept so a caller can tell "not authorized" from "no shipping".
   *
   * @returns {Promise<string|null>}
   */
  async getBulkAccessToken() {
    if (this.bulkToken && Date.now() < this.bulkTokenExpiry - 60000) return this.bulkToken;
    if (this.bulkTokenError) return null;
    if (process.env.EBAY_ENABLED !== 'true' || !this.isConfigured() || !this.hasAffiliateConfig()) {
      this.bulkTokenError = 'eBay Browse API not configured.';
      return null;
    }
    try {
      this.countHttp('oauth');
      const response = await this.fetchFn(this.tokenEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64')}`
        },
        body: new URLSearchParams({ grant_type: 'client_credentials', scope: BULK_ITEM_SCOPE }).toString()
      });
      if (!response.ok) {
        this.bulkTokenError = `OAuth bulk scope HTTP ${response.status}`;
        return null;
      }
      const data = await response.json();
      if (!data.access_token) {
        this.bulkTokenError = 'OAuth bulk response missing access_token';
        return null;
      }
      this.bulkToken = data.access_token;
      this.bulkTokenExpiry = Date.now() + (Number(data.expires_in) || 7200) * 1000;
      return this.bulkToken;
    } catch {
      this.bulkTokenError = 'OAuth bulk request failed';
      return null;
    }
  }

  /**
   * Bulk item lookup (`GET /buy/browse/v1/item`, max 20 ids, resource
   * `buy.browse.item.bulk`). It has its own quota, so it is the cheapest way to
   * ask eBay for the `shippingOptions` of listings we already stored.
   *
   * The method is a Limited Release API and returns only a subset of fields: it
   * carries shipping, price, GTIN and the affiliate URL, but no title or
   * aspects. Callers must therefore use it for shipping evidence only and keep
   * the stored identity data as it is.
   *
   * @param {string[]} itemIds 1..20 RESTful item ids
   * @param {{ marketplace?: string, quantityForShippingEstimate?: number }} [options]
   * @returns {Promise<{ success: boolean, items: Array<Object>, requested: number, returned: number, http_status: number|null, bulk_authorized: boolean, error_code: string|null, errors: string[] }>}
   */
  async getItems(itemIds, options = {}) {
    const ids = (Array.isArray(itemIds) ? itemIds : [])
      .map(id => String(id || '').trim())
      .filter(Boolean)
      .slice(0, 20);
    const fail = (error, extra = {}) => ({
      success: false, items: [], requested: ids.length, returned: 0,
      http_status: null, bulk_authorized: false, error_code: null, errors: [error], ...extra
    });
    if (ids.length === 0) return fail('At least one item id is required.');
    if (process.env.EBAY_ENABLED !== 'true') return fail('eBay disabled.');
    if (!this.isConfigured() || !this.hasAffiliateConfig()) return fail('eBay Browse API not configured.');
    const marketplaceId = ['EBAY_DE', 'EBAY_NL'].includes(options.marketplace) ? options.marketplace : this.marketplaceId;
    const token = await this.getBulkAccessToken();
    if (!token) return fail(this.bulkTokenError || 'Bulk item scope unavailable.', { error_code: 'BULK_SCOPE_UNAVAILABLE' });
    try {
      const url = new URL(this.itemDetailEndpoint);
      url.searchParams.set('item_ids', ids.join(','));
      if (Number(options.quantityForShippingEstimate) > 0) {
        url.searchParams.set('quantity_for_shipping_estimate', String(Math.floor(Number(options.quantityForShippingEstimate))));
      }
      const guardBlock = await this.beforeGuardedBrowseCall('get_items', { item_count: ids.length, marketplace: marketplaceId });
      if (guardBlock) return fail(guardBlock.error, { http_status: null, ...guardBlock.extra });
      this.countHttp('get_items');
      const response = await this.fetchFn(url.toString(), {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-EBAY-C-MARKETPLACE-ID': marketplaceId,
          // The buyer is in the Netherlands: the estimate is always for NL
          // delivery, whichever marketplace the seller lists on.
          'X-EBAY-C-ENDUSERCTX': this.buildEndUserContext('NL')
        }
      });
      await this.afterGuardedBrowseCall('get_items', response);
      const httpStatus = Number(response.status) || null;
      if (!response.ok) {
        const ebayError = await readEbayErrorPayload(response);
        return fail(`eBay getItems returned HTTP ${response.status}`, {
          http_status: httpStatus,
          error_code: ebayError.error_code || (httpStatus === 403 ? 'BULK_SCOPE_FORBIDDEN' : null),
          rate_limit: readRateLimitHeaders(response)
        });
      }
      const body = await response.json();
      const rawItems = Array.isArray(body?.items) ? body.items : [];
      const shippingOptions = new Map();
      const items = [];
      for (const raw of rawItems) {
        if (!raw?.itemId) continue;
        const options_ = Array.isArray(raw.shippingOptions) ? raw.shippingOptions : [];
        shippingOptions.set(raw.itemId, options_);
        const destinations = collectShippingDestinations(options_);
        items.push({
          item_id: raw.itemId,
          marketplace: marketplaceId,
          shipping_options: options_,
          shipping_destinations: destinations.destinations,
          shipping_cost_nl: destinations.costs.NL ?? null,
          gtin: raw.gtin ?? null,
          price: raw.price?.value != null ? Number(raw.price.value) : null,
          currency: raw.price?.currency ?? null,
          affiliate_url: this.buildAffiliateUrl(raw.itemAffiliateWebUrl),
          availability: Array.isArray(raw.estimatedAvailabilities)
            ? raw.estimatedAvailabilities.map(a => a?.estimatedAvailabilityStatus).filter(Boolean)
            : [],
          fetched_at: new Date().toISOString()
        });
      }
      return {
        success: true,
        items,
        requested: ids.length,
        returned: items.length,
        missing_ids: ids.filter(id => !shippingOptions.has(id)),
        http_status: httpStatus,
        bulk_authorized: true,
        error_code: null,
        rate_limit: readRateLimitHeaders(response),
        errors: []
      };
    } catch {
      return fail('eBay getItems request failed.');
    }
  }

  /**
   * Queries eBay Developer Analytics `/rate_limit/` (read-only; spends 0 Browse calls)
   * to measure remaining Browse quota before starting a live batch.
   *
   * @returns {Promise<{ measured_at: string, source: string, status: string, http_status: number|null, browse: Array<Object>, search_quota: Object|null, item_bulk_quota: Object|null, blocked: boolean|null, resume_after: string|null, error: string|null }>}
   */
  async getRateLimitQuota() {
    const measuredAt = new Date().toISOString();
    const base = {
      measured_at: measuredAt,
      source: 'eBay Developer Analytics API /developer/analytics/v1_beta/rate_limit',
      status: 'UNAVAILABLE',
      http_status: null,
      browse: [],
      search_quota: null,
      item_bulk_quota: null,
      blocked: null,
      resume_after: null,
      error: null
    };
    if (process.env.EBAY_ENABLED !== 'true' || !this.isConfigured() || !this.hasAffiliateConfig()) {
      return { ...base, error: 'eBay Browse API not configured.' };
    }
    const token = await this.getAccessToken();
    if (!token) return { ...base, error: this.lastAuthError || 'OAuth token unavailable.' };
    try {
      this.countHttp('rate_limit');
      const response = await this.fetchFn(this.rateLimitEndpoint, {
        headers: { Authorization: `Bearer ${token}` }
      });
      base.http_status = Number(response.status) || null;
      if (!response.ok) {
        return {
          ...base,
          status: response.status === 429 ? 'RATE_LIMITED' : 'UNAVAILABLE',
          blocked: response.status === 429 ? true : null,
          error: `Analytics rate_limit returned HTTP ${response.status}`
        };
      }
      const doc = await response.json();
      const browse = [];
      for (const api of (Array.isArray(doc?.rateLimits) ? doc.rateLimits : [])) {
        if (!/browse/i.test(api?.apiName || '')) continue;
        for (const resource of (Array.isArray(api.resources) ? api.resources : [])) {
          for (const rate of (Array.isArray(resource.rates) ? resource.rates : [])) {
            browse.push({
              api: api.apiName,
              resource: resource.name,
              count: Number(rate.count ?? 0),
              limit: Number(rate.limit ?? 0),
              remaining: Number(rate.remaining ?? 0),
              reset: rate.reset || null,
              time_window_seconds: Number(rate.timeWindow ?? 86400)
            });
          }
        }
      }
      const searchQuota = browse.find(entry => entry.resource === 'buy.browse') || null;
      const bulkQuota = browse.find(entry => entry.resource === 'buy.browse.item.bulk') || null;
      return {
        ...base,
        status: 'OK',
        browse,
        search_quota: searchQuota,
        item_bulk_quota: bulkQuota,
        blocked: searchQuota ? Number(searchQuota.remaining) <= 0 : null,
        resume_after: searchQuota?.reset || null
      };
    } catch (err) {
      return { ...base, error: String(err?.message || 'Analytics rate_limit request failed.') };
    }
  }

  /**
   * Normalizes a getItem (or item summary) payload to the shared evidence shape.
   *
   * @param {Object} raw
   * @param {string} [marketplaceId]
   * @returns {Object|null}
   */
  parseItemDetail(raw, marketplaceId = null) {
    if (!raw || typeof raw !== 'object' || !raw.itemId) return null;
    const aspects = normalizeDetailAspects(raw);
    const product = raw.product && typeof raw.product === 'object' ? raw.product : null;
    // eBay returns the seller-declared MPN/GTIN in different places depending on
    // the item: the top-level fields, the `product` container (only with
    // fieldgroups=PRODUCT) or, when no ePID is linked, the localizedAspects.
    // Reading only raw.mpn used to lose the identity proof for most listings.
    const declaredMpns = uniqueStrings([
      raw.mpn,
      ...(Array.isArray(product?.mpns) ? product.mpns : []),
      ...aspectValues(aspects, MPN_ASPECT_NAME)
    ]);
    const declaredGtins = uniqueStrings([
      raw.gtin,
      ...(Array.isArray(product?.gtins) ? product.gtins : []),
      ...aspectValues(aspects, GTIN_ASPECT_NAME)
    ]);
    const shippingOptions = Array.isArray(raw.shippingOptions) ? raw.shippingOptions : [];
    const destinations = collectShippingDestinations(shippingOptions);
    return {
      item_id: raw.itemId,
      marketplace: marketplaceId,
      title: typeof raw.title === 'string' ? raw.title : '',
      mpn: declaredMpns[0] || '',
      mpns: declaredMpns,
      gtin: declaredGtins[0] || null,
      gtins: declaredGtins,
      brand: uniqueStrings([raw.brand, product?.brand, ...aspectValues(aspects, BRAND_ASPECT_NAME)])[0] || '',
      manufacturer: typeof raw.manufacturer === 'string' ? raw.manufacturer : '',
      aspects,
      shipping_options: shippingOptions,
      shipping_destinations: destinations.destinations,
      shipping_cost_nl: destinations.costs.NL ?? null,
      affiliate_url: this.buildAffiliateUrl(raw.itemAffiliateWebUrl),
      item_url: typeof raw.itemWebUrl === 'string' ? raw.itemWebUrl : null,
      // Browse `quantity` is AVAILABLE STOCK, never a multipack signal.
      quantity: Number.isFinite(Number(raw.quantity)) ? Number(raw.quantity) : null,
      available_quantity: Number.isFinite(Number(raw.quantity)) ? Number(raw.quantity) : null,
      condition: raw.condition ?? null,
      seller_name: raw.seller?.username ?? '',
      seller_feedback_percentage: Number.isFinite(Number(raw.seller?.feedbackPercentage)) ? Number(raw.seller.feedbackPercentage) : null,
      price: raw.price?.value != null ? Number(raw.price.value) : null,
      currency: raw.price?.currency ?? null,
      // Browse `quantity` is the AVAILABLE STOCK, never a multipack signal.
      available_quantity: Number.isFinite(Number(raw.quantity)) ? Number(raw.quantity) : null,
      availability: Array.isArray(raw.estimatedAvailabilities)
        ? raw.estimatedAvailabilities.map(a => a?.estimatedAvailabilityStatus).filter(Boolean)
        : [],
      fetched_at: new Date().toISOString()
    };
  }

  parseItemSummaries(itemSummaries, targetPartNumber = '', verifiedSubstitutes = [], options = {}) {
    return this.parseItemSummariesDetailed(itemSummaries, targetPartNumber, verifiedSubstitutes, options).items;
  }

  /**
   * Parses raw Browse item summaries.
   *
   * Phase 76G instrumentation (rejection reasons, funnel counts) is preserved.
   * Phase 80: product identity is decided by OfferEvidenceMatcher and shipping by
   * EbayShippingEvidence, so every layer applies the same rules.
   *
   * @returns {{items: Array<Object>, rejected_count: number, rejection_reasons: Object<string, number>}}
   */
  parseItemSummariesDetailed(itemSummaries, targetPartNumber = '', verifiedSubstitutes = [], options = {}) {
    const results = [];
    const seen = new Set();
    const rejection_reasons = {};
    let rejected_count = 0;
    const rejectedItems = Array.isArray(options.collectRejected) ? options.collectRejected : null;
    const reject = (reason, item = null) => {
      rejected_count++;
      rejection_reasons[reason] = (rejection_reasons[reason] || 0) + 1;
      if (!rejectedItems || rejectedItems.length >= 100) return;
      const title = typeof item?.title === 'string' ? item.title : '';
      rejectedItems.push({
        item_id: item?.itemId ?? null,
        title: title.slice(0, 200),
        reason,
        part_numbers_in_title: extractPartNumbers(title),
        has_affiliate_url: Boolean(item?.itemAffiliateWebUrl)
      });
    };
    const compact = String(targetPartNumber || '').replace(/[\s-]/g, '');
    if (!/^\d{11}$/.test(compact)) return { items: results, rejected_count, rejection_reasons };
    const deliveryEvidence = options.deliveryEvidence || null;
    const marketplace = options.marketplace || options.marketplaceId || null;
    // Phase 101: optional sink for rejected summaries (item id, title, reason),
    // so a filtered-out part can be explained without guessing.
    const collectRejected = Array.isArray(options.collectRejected) ? options.collectRejected : null;
    for (const item of (Array.isArray(itemSummaries) ? itemSummaries : [])) {
      if (!item?.itemId) { reject('MISSING_REQUIRED_DATA', item); continue; }
      if (seen.has(item.itemId)) { reject('DUPLICATE_ITEM', item); continue; }
      const affiliateUrl = this.buildAffiliateUrl(item.itemAffiliateWebUrl);
      if (!affiliateUrl) {
        reject(
          typeof item.itemAffiliateWebUrl === 'string' && item.itemAffiliateWebUrl.includes('campid=') ? 'CAMPAIGN_ID_MISMATCH' : 'AFFILIATE_URL_INVALID',
          item
        );
        continue;
      }
      const title = String(item.title || '');
      const identity = classifyOffer({
        targetPart: compact,
        title,
        mpn: item.mpn,
        gtin: item.gtin,
        aspects: item.localizedAspects,
        brand: item.brand,
        manufacturer: item.manufacturer,
        catalogModels: options.catalogModels,
        verifiedReplacements: options.verifiedReplacements
      });
      if (identity.status === 'REJECTED') {
        reject(identity.reason_codes[0] || 'PART_NUMBER_MISMATCH', item);
        continue;
      }
      // Bundle/kit titles with a title-only match fail closed here; bundle titles
      // with an exact MPN reach the engine, which records BUNDLE_OR_KIT itself.
      if (identity.match_type === MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE
        && isBundleTitle(title)
        && !isOfficialPackListing(title, options.catalogPartName || '')) {
        reject('BUNDLE_OR_KIT', item);
        continue;
      }
      if (item.estimatedAvailabilities?.some(a => a.estimatedAvailabilityStatus === 'OUT_OF_STOCK')) { reject('OUT_OF_STOCK', item); continue; }
      const shipping = evaluateShippingEvidence({
        shippingOptions: item.shippingOptions,
        browseDeliveryEvidence: deliveryEvidence
      });
      if (shipping.status === SHIPPING_STATUS.DOES_NOT_SHIP) {
        reject('SHIPPING_NOT_CONFIRMED', item);
        continue;
      }
      seen.add(item.itemId);
      const logistics = collectShippingDestinations(item.shippingOptions);
      results.push({
        item_id: item.itemId,
        title,
        mpn: item.mpn ?? '',
        brand: item.brand ?? '',
        manufacturer: item.manufacturer ?? '',
        gtin: item.gtin ?? null,
        aspects: Array.isArray(item.localizedAspects) ? item.localizedAspects : [],
        seller_name: item.seller?.username ?? '',
        item_price: this.parseAmount(item.price?.value),
        currency: item.price?.currency ?? null,
        shipping_cost_nl: shipping.shipping_cost_nl,
        ships_to_nl: shipping.confirmed_to_nl,
        shipping_status: shipping.status,
        shipping_known: logistics.destinations.length > 0,
        shipping_destinations: logistics.destinations,
        shipping_evidence: { browse_delivery: deliveryEvidence },
        evidence: { shipping: shipping.evidence },
        item_url: affiliateUrl,
        affiliate_url: affiliateUrl,
        itemAffiliateWebUrl: affiliateUrl,
        image_url: item.image?.imageUrl ?? null,
        condition: item.condition ?? null,
        quantity: Number.isFinite(Number(item.quantity)) ? Number(item.quantity) : null,
        marketplace,
        marketplaceId: marketplace,
        match_type: identity.match_type,
        match_basis: identity.match_basis,
        corroboration: identity.corroboration,
        verified_replacements: (Array.isArray(options.verifiedReplacements) ? options.verifiedReplacements : [])
          .filter(replacement => identity.match_type !== MATCH_TYPES.VERIFIED_REPLACEMENT
            || (identity.corroboration || []).some(c => c.matched?.includes(replacement.replacement_part_number)))
      });
    }
    return { items: results, rejected_count, rejection_reasons };
  }

  /**
   * @private
   * @param {*} value
   * @returns {number|null}
   */
  parseAmount(value) {
    return value != null && /^\d+(?:\.\d+)?$/.test(String(value)) ? Number(value) : null;
  }
}
