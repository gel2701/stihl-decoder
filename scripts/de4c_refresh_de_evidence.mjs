/**
 * scripts/de4c_refresh_de_evidence.mjs
 *
 * Phase DE-4C — safe refresh of the German delivery evidence.
 *
 * The German buy links stay available only while their `deliveryCountry:DE`
 * proof is fresh. This runner re-proves exactly the part numbers whose proof is
 * about to expire (or already expired) and writes a new confirmation only when
 * the eBay Browse API actually returned that listing with HTTP 200 under the
 * German delivery filter.
 *
 * Guarantees:
 *   - dry run by default; nothing is written without --apply,
 *   - only due part numbers are queried (fresh proof is reused, no API call),
 *   - the budget respects the measured Browse quota and stops on HTTP 429,
 *   - product match, price, title and affiliate URL are copied unchanged,
 *   - no record is added or deleted; Dutch facts are never touched,
 *   - without API access the existing evidence is kept and expired proof is
 *     never presented as current.
 *
 * Usage:
 *   node scripts/de4c_refresh_de_evidence.mjs                        # dry run
 *   node scripts/de4c_refresh_de_evidence.mjs --apply                # write + backup
 *   node scripts/de4c_refresh_de_evidence.mjs --window-days=10 --budget=200
 *   node scripts/de4c_refresh_de_evidence.mjs --part=00006421239 --json
 *
 * Exit codes: 0 no problem (including "nothing due" and "no API access"),
 *             2 the store could not be read or written.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { buildDeTitleQuery } from '../src/affiliate/DeMarketActivation.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import {
  DEFAULT_MAX_API_CALLS,
  DEFAULT_QUERIES_PER_PART,
  DEFAULT_REFRESH_WINDOW_DAYS,
  MAX_QUERIES_PER_PART,
  QUOTA_RESERVE,
  applyGermanEvidenceRefreshResult,
  planGermanEvidenceRefresh,
  planGermanRefreshCapacity,
  resolveRefreshBudget,
  summarizeGermanEvidence,
  toPartKey
} from '../src/affiliate/DeEvidenceRefresh.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

export const DEFAULT_STORE_PATH = path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json');
export const REFRESH_REPORT_PATH = path.join(rootDir, 'data', 'affiliate', 'de4c_refresh_report.json');
export const RETRY_DEFER_DAYS = 3;
const RETRY_DEFER_MS = RETRY_DEFER_DAYS * 24 * 60 * 60 * 1000;

function positiveInt(value, fallback = null) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function sleep(ms) {
  return new Promise(resolve => { setTimeout(resolve, ms); });
}

/**
 * @param {string[]} argv
 */
export function parseArgs(argv = []) {
  const args = {
    apply: false,
    json: false,
    storePath: process.env.EBAY_OFFER_STORE_PATH || DEFAULT_STORE_PATH,
    reportPath: REFRESH_REPORT_PATH,
    windowDays: DEFAULT_REFRESH_WINDOW_DAYS,
    budget: positiveInt(process.env.DE_REFRESH_MAX_API_CALLS, DEFAULT_MAX_API_CALLS),
    maxParts: null,
    perDay: 'auto',
    queriesPerPart: MAX_QUERIES_PER_PART,
    delayMs: positiveInt(process.env.DE_REFRESH_DELAY_MS, 0) ?? 0,
    partNumbers: [],
    previousReportPath: process.env.DE_REFRESH_PREVIOUS_REPORT
      ? path.resolve(process.env.DE_REFRESH_PREVIOUS_REPORT)
      : null
  };
  for (const raw of argv) {
    if (raw === '--apply') args.apply = true;
    else if (raw === '--dry-run') args.apply = false;
    else if (raw === '--json') args.json = true;
    else if (raw.startsWith('--store=')) args.storePath = path.resolve(raw.slice('--store='.length));
    else if (raw.startsWith('--report=')) args.reportPath = path.resolve(raw.slice('--report='.length));
    else if (raw.startsWith('--window-days=')) args.windowDays = positiveInt(raw.slice('--window-days='.length), args.windowDays) ?? args.windowDays;
    else if (raw.startsWith('--budget=')) args.budget = positiveInt(raw.slice('--budget='.length), args.budget) ?? args.budget;
    else if (raw.startsWith('--parts=')) args.maxParts = positiveInt(raw.slice('--parts='.length), null);
    else if (raw.startsWith('--per-day=')) {
      const value = raw.slice('--per-day='.length);
      args.perDay = value === 'all' || value === 'auto' ? value : (positiveInt(value, null) ?? args.perDay);
    }
    else if (raw.startsWith('--queries-per-part=')) args.queriesPerPart = positiveInt(raw.slice('--queries-per-part='.length), args.queriesPerPart) ?? args.queriesPerPart;
    else if (raw.startsWith('--delay-ms=')) args.delayMs = positiveInt(raw.slice('--delay-ms='.length), args.delayMs) ?? args.delayMs;
    else if (raw.startsWith('--part=')) {
      const part = toPartKey(raw.slice('--part='.length));
      if (part) args.partNumbers.push(part);
    }
    else if (raw.startsWith('--previous-report=')) {
      args.previousReportPath = path.resolve(raw.slice('--previous-report='.length));
    }
  }
  return args;
}

function readStore(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Writes the store atomically and keeps a timestamped backup first.
 *
 * @param {string} filePath
 * @param {Object} doc
 * @returns {{ backupPath: string|null }}
 */
export function writeStoreAtomically(filePath, doc) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let backupPath = null;
  if (fs.existsSync(filePath)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupPath = `${filePath}.bak-${stamp}`;
    fs.copyFileSync(filePath, backupPath);
  }
  const tempPath = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tempPath, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(tempPath, filePath);
  return { backupPath };
}

/**
 * Query variants for one part, cheapest and most specific first:
 *  1. the query that originally proved a listing of this part,
 *  2. the formatted part number, the GTIN (only when its check digit is valid),
 *     `STIHL <part>`, the dashed form and the raw number,
 *  3. the documented title-words rung.
 *
 * A part with several listings frequently needs more than one variant: the
 * first query returns a subset, a later one returns the rest. Truncating the
 * ladder left those listings expired forever (DE-4C P2), so every meaningful
 * variant is kept here and the caller only stops once all targeted listings are
 * proven or the list is exhausted.
 *
 * @param {Array<Object>} offers
 * @param {number} [maxQueries]
 * @returns {string[]}
 */
export function buildRefreshQueryPlan(offers, maxQueries = MAX_QUERIES_PER_PART) {
  const list = Array.isArray(offers) ? offers : [];
  const first = list[0] || {};
  const part = toPartKey(first.part_number);
  const gtin = String(first.gtin || '').trim();
  let gtinValid = false;
  if (gtin) {
    try {
      gtinValid = validateGtin(gtin).valid === true;
    } catch {
      gtinValid = false;
    }
  }
  const formatted = part.length === 11 ? `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}` : part;
  const dashed = part.length === 11 ? `${part.slice(0, 4)}-${part.slice(4, 7)}-${part.slice(7)}` : '';
  const original = list
    .map(offer => (offer && offer.shipping_evidence_de && typeof offer.shipping_evidence_de.query === 'string'
      ? offer.shipping_evidence_de.query.trim()
      : ''))
    .filter(Boolean);
  // Wave 10M: offers that were originally proven by a seller-scoped sweep
  // carry `deliveryCountry:DE,sellers:{name}` in their evidence filter. The
  // refresh must repeat that seller filter; without it the listing is drowned
  // out (for example 649 STIHL items for one seller) and never returns.
  const sellerScoped = extractSellerScopedEvidence(list);
  const titleQuery = part ? buildDeTitleQuery(first.title, part) : '';

  const byStrategy = {
    previous: original.map(query => ({ query })),
    'seller-part': sellerScoped && (formatted || part) ? [{ query: formatted || part, seller: sellerScoped.seller }] : [],
    'seller-previous': sellerScoped
      ? sellerScoped.queries.slice(0, 2).map(query => ({ query, seller: sellerScoped.seller }))
      : [],
    part: formatted ? [{ query: formatted }] : [],
    gtin: gtinValid ? [{ query: gtin }] : [],
    'stihl-part': part ? [{ query: `STIHL ${part}` }] : [],
    'seller-title': sellerScoped && titleQuery ? [{ query: titleQuery, seller: sellerScoped.seller }] : [],
    dashed: dashed ? [{ query: dashed }] : [],
    title: titleQuery ? [{ query: titleQuery }] : [],
    'part-raw': part ? [{ query: part }] : []
  };

  const ordered = [];
  const seen = new Set();
  for (const strategy of REFRESH_QUERY_STRATEGIES) {
    for (const raw of byStrategy[strategy] || []) {
      const item = raw && typeof raw === 'object' ? raw : { query: raw };
      const query = String(item.query || '').trim();
      const seller = item.seller ? String(item.seller).trim() : null;
      const key = `${seller || ''}|${query.toLowerCase()}`;
      if (!query || seen.has(key)) continue;
      seen.add(key);
      ordered.push(seller ? { strategy, query, seller } : { strategy, query });
    }
  }

  const limit = Math.max(1, Math.min(MAX_QUERIES_PER_PART, Math.floor(Number(maxQueries) || MAX_QUERIES_PER_PART)));
  const mandatory = sellerScoped ? ['seller-part', 'part', 'gtin', 'title'] : MANDATORY_REFRESH_STRATEGIES;
  return selectRefreshQueries(ordered, limit, mandatory);
}

/**
 * Finds the seller filter of the offer evidence, when present.
 * @param {Array<Object>} offers
 * @returns {{seller: string, queries: string[], offer_count: number}|null}
 */
export function extractSellerScopedEvidence(offers) {
  const counts = new Map();
  for (const offer of (Array.isArray(offers) ? offers : [])) {
    const evidence = offer && offer.shipping_evidence_de;
    if (!evidence || typeof evidence !== 'object') continue;
    const match = /sellers:\{([^}]+)\}/.exec(String(evidence.filter || ''));
    const seller = match ? match[1].trim() : '';
    if (!seller) continue;
    const existing = counts.get(seller) || { seller, queries: [], offer_count: 0 };
    existing.offer_count += 1;
    const query = String(evidence.query || '').trim();
    if (query && !existing.queries.includes(query)) existing.queries.push(query);
    counts.set(seller, existing);
  }
  const list = [...counts.values()].sort((a, b) => b.offer_count - a.offer_count || a.seller.localeCompare(b.seller));
  return list[0] || null;
}

/**
 * The variants in descending order of yield. `previous` is the query that
 * already returned a listing of this part; the part, GTIN and title variants
 * identify the part itself; the seller-scoped variants repeat a proven seller
 * filter; the remaining rungs are alternate spellings.
 */
export const REFRESH_QUERY_STRATEGIES = Object.freeze([
  'previous',
  'seller-part',
  'seller-previous',
  'part',
  'gtin',
  'stihl-part',
  'seller-title',
  'dashed',
  'title',
  'part-raw'
]);

/**
 * The identity variants that must stay reachable inside the cap, because they
 * are the only rungs that carry new identifying information instead of another
 * spelling of the part number.
 */
export const MANDATORY_REFRESH_STRATEGIES = Object.freeze(['part', 'gtin', 'title']);

/**
 * Takes at most `limit` variants out of the ordered candidate plan, but never
 * silently loses the identity variants.
 *
 * A part with several listings records one proven query per listing; those
 * push the GTIN and title rungs past the cap. When that happens the least
 * promising optional rung (from the end: the compact duplicate first) makes way
 * for the missing identity variant, so a cap of six still reaches the GTIN and
 * the German title words.
 *
 * @param {Array<{ strategy: string, query: string }>} ordered
 * @param {number} limit
 * @returns {Array<{ strategy: string, query: string }>}
 */
export function selectRefreshQueries(ordered, limit, mandatoryStrategies = MANDATORY_REFRESH_STRATEGIES) {
  const list = Array.isArray(ordered) ? ordered.slice() : [];
  const cap = Math.max(1, Math.min(MAX_QUERIES_PER_PART, Math.floor(Number(limit) || MAX_QUERIES_PER_PART)));
  const selected = list.slice(0, cap);
  const mandatory = Array.isArray(mandatoryStrategies) ? mandatoryStrategies : MANDATORY_REFRESH_STRATEGIES;
  const isMandatory = entry => mandatory.includes(entry.strategy);
  const missing = list.slice(cap).filter(isMandatory);

  for (let index = selected.length - 1; index >= 0 && missing.length > 0; index -= 1) {
    if (isMandatory(selected[index])) continue;
    selected.splice(index, 1);
    selected.push(missing.shift());
  }
  return selected;
}

/**
 * @param {Array<Object>} offers
 * @param {number} [maxQueries]
 * @returns {string[]}
 */
export function buildRefreshQueries(offers, maxQueries = MAX_QUERIES_PER_PART) {
  return buildRefreshQueryPlan(offers, maxQueries).map(entry => entry.query);
}

/**
 * @param {Object} options
 * @param {string} options.storePath
 * @param {boolean} [options.apply]
 * @param {number} [options.windowDays]
 * @param {number} [options.budget]
 * @param {number|null} [options.maxParts]
 * @param {number} [options.queriesPerPart]
 * @param {string[]} [options.partNumbers]
 * @param {Object} [options.client]
 * @param {number} [options.now]
 * @param {string|null} [options.reportPath] null disables the report file
 * @returns {Promise<Object>}
 */
export async function runGermanEvidenceRefresh(options = {}) {
  const storePath = options.storePath || DEFAULT_STORE_PATH;
  const apply = options.apply === true;
  const windowDays = options.windowDays ?? DEFAULT_REFRESH_WINDOW_DAYS;
  const now = options.now ?? Date.now();
  const reportPath = options.reportPath === undefined ? REFRESH_REPORT_PATH : options.reportPath;
  const budgetRequested = positiveInt(options.budget, DEFAULT_MAX_API_CALLS) ?? DEFAULT_MAX_API_CALLS;
  const queriesPerPart = Math.max(1, Math.min(MAX_QUERIES_PER_PART, positiveInt(options.queriesPerPart, DEFAULT_QUERIES_PER_PART) ?? DEFAULT_QUERIES_PER_PART));
  const perDay = options.perDay ?? 'auto';
  const delayMs = Math.max(0, positiveInt(options.delayMs, positiveInt(process.env.DE_REFRESH_DELAY_MS, 0) ?? 0) ?? 0);

  const doc = readStore(storePath);
  if (!doc || !Array.isArray(doc.offers)) {
    throw new Error(`geen geldige offerstore: ${storePath}`);
  }

  const summaryBefore = summarizeGermanEvidence(doc.offers, { now, windowDays });
  const previousReport = options.previousReport && typeof options.previousReport === 'object'
    ? options.previousReport
    : null;
  const previousRetryState = previousReport && previousReport.retry_state && typeof previousReport.retry_state === 'object'
    ? previousReport.retry_state
    : {};
  const plan = planGermanEvidenceRefresh(doc.offers, {
    now,
    windowDays,
    maxParts: options.maxParts ?? null,
    partNumbers: options.partNumbers || []
  });
  // Wave 10M: a part that returned no listing after all query variants was
  // retried every single day and consumed the full budget. Defer those parts
  // for three days via the durable retry_state in the previous refresh report
  // (the offer records themselves stay untouched).
  const dueTotalBeforeDeferral = plan.verify.length;
  const deferredParts = [];
  if (Object.keys(previousRetryState).length > 0) {
    plan.verify = plan.verify.filter((entry) => {
      const state = previousRetryState[entry.part_number];
      const until = Date.parse(state && state.defer_until ? state.defer_until : '');
      if (Number.isFinite(until) && until > now) {
        deferredParts.push(entry.part_number);
        return false;
      }
      return true;
    });
  }
  plan.parts_due_total = dueTotalBeforeDeferral;
  plan.parts_deferred = deferredParts.length;
  plan.parts_due = plan.verify.length;
  plan.offers_due = plan.verify.reduce((sum, entry) => sum + (Array.isArray(entry.offers) ? entry.offers.length : 0), 0);
  const carryPreviousRetryState = () => {
    const carried = {};
    for (const [part, state] of Object.entries(previousRetryState)) {
      const until = Date.parse(state && state.defer_until ? state.defer_until : '');
      if (Number.isFinite(until) && until > now) carried[part] = state;
    }
    return carried;
  };
  // The backlog is spread over the days that are left before the earliest
  // proof expires, so a daily run clears the 30-day cliff instead of facing it.
  let capacity = planGermanRefreshCapacity(plan, {
    now,
    queriesPerPart,
    perDay,
    reserve: QUOTA_RESERVE
  });

  const report = {
    phase: 'DE-4C',
    generated_at: new Date(now).toISOString(),
    mode: apply ? 'APPLY' : 'DRY_RUN',
    status: 'NO_WORK',
    store_path: storePath,
    store_written: false,
    backup_path: null,
    window_days: windowDays,
    credentials: { present: false, missing: [] },
    budget: { requested: budgetRequested, limit: 0, used: 0, source: 'NOT_RESOLVED', quota_remaining: null },
    capacity,
    evidence_before: summaryBefore,
    evidence_after: summaryBefore,
    plan: {
      parts_total: plan.parts_total,
      parts_due: plan.parts_due,
      parts_due_total: plan.parts_due_total ?? plan.parts_due,
      parts_deferred: plan.parts_deferred || 0,
      parts_reused: plan.parts_fresh,
      offers_due: plan.offers_due,
      parts_planned: capacity.parts_planned,
      parts_checked: 0,
      parts_remaining: plan.parts_due
    },
    results: {
      api_calls: 0,
      parts_refreshed: 0,
      items_refreshed: 0,
      items_not_returned: 0,
      api_errors: 0,
      rate_limited: false
    },
    retry_state: carryPreviousRetryState(),
    parts: [],
    notes: []
  };

  const finish = (status) => {
    report.status = status;
    if (status === 'NO_WORK') report.notes.push('Geen enkel Duits bewijs is aan verversing toe; niets aangepast.');
    if (report.plan.parts_deferred > 0) {
      report.notes.push(`${report.plan.parts_deferred} onderdeel(en) zonder teruggeziene aanbieding zijn ${RETRY_DEFER_DAYS} dagen uitgesteld via retry_state; hun oude bewijs blijft ongewijzigd en verlopen bewijs blijft verlopen.`);
    }
    if (status === 'BLOCKED_NO_CREDENTIALS') {
      report.notes.push('Geen eBay-API-toegang: bestaand bewijs blijft ongewijzigd en verlopen bewijs wordt niet als actueel gepresenteerd.');
    }
    if (reportPath) {
      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    }
    return report;
  };

  if (plan.verify.length === 0) return finish('NO_WORK');

  const client = options.client || new EbayBrowseApiClient({
    marketplaceId: 'EBAY_DE',
    deliveryCountry: 'DE',
    epnCampaignId: process.env.EBAY_EPN_CAMPAIGN_ID
  });
  const preflight = typeof client.preflight === 'function' ? client.preflight() : { ready: false, missing: ['client'] };
  report.credentials = {
    present: preflight.ready === true,
    missing: Array.isArray(preflight.missing) ? preflight.missing.filter(name => name !== 'EBAY_ENABLED') : []
  };
  if (preflight.ready !== true) {
    report.budget.limit = 0;
    return finish('BLOCKED_NO_CREDENTIALS');
  }

  // A quota read costs no Browse call. When it is unavailable the requested
  // budget is used unchanged and the report says so.
  let quota = null;
  if (typeof client.getRateLimitQuota === 'function') {
    try {
      quota = await client.getRateLimitQuota();
    } catch {
      quota = null;
    }
  }
  const budget = resolveRefreshBudget({ budget: budgetRequested, quota });
  report.budget = {
    requested: budgetRequested,
    limit: budget.limit,
    used: 0,
    source: budget.source,
    quota_remaining: budget.quota_remaining
  };
  capacity = planGermanRefreshCapacity(plan, {
    now,
    queriesPerPart,
    perDay,
    reserve: QUOTA_RESERVE,
    quota
  });
  // At most one part per available call: the loop itself stops on the budget,
  // so a small budget must still be able to prove at least one part.
  capacity.parts_planned = Math.min(capacity.parts_planned, budget.limit);
  capacity.calls_planned = capacity.parts_planned * queriesPerPart;
  capacity.sufficient = capacity.calls_available === null
    ? capacity.parts_planned >= capacity.parts_per_day_required
    : capacity.calls_planned <= capacity.calls_available;
  report.capacity = capacity;
  report.plan.parts_planned = capacity.parts_planned;
  if (budget.limit <= 0) {
    report.notes.push('Het beschikbare Browse-quotum staat geen verversing toe.');
    return finish('NO_BUDGET');
  }

  let offers = doc.offers;
  let budgetUsed = 0;
  let stoppedByRateLimit = false;
  const queue = plan.verify.slice(0, capacity.parts_planned);

  for (const entry of queue) {
    if (budgetUsed >= budget.limit) break;
    const queryPlan = buildRefreshQueryPlan(entry.offers, queriesPerPart);
    const queries = queryPlan.map(item => item.query);
    const partResult = {
      part_number: entry.part_number,
      reason: entry.reason,
      single_listing: entry.single_listing === true,
      german_buy_links: entry.german_buy_links ?? entry.offers.length,
      queries: [],
      query_strategies: [],
      query_details: [],
      outcome: 'NOT_CHECKED',
      items_refreshed: 0,
      items_not_returned: entry.offers.length,
      http_status: null,
      error: null
    };
    partResult.query_strategies = queryPlan.map(item => item.strategy);

    // Listings of this part that still lack a confirmed answer. The next query
    // variant is only used for these, so a partial first answer never ends the
    // work for a part with several listings and nothing is counted twice.
    let outstanding = entry.offers.slice();

    for (const queryEntry of queryPlan) {
      const query = queryEntry.query;
      if (budgetUsed >= budget.limit || outstanding.length === 0) break;
      if (delayMs > 0 && report.results.api_calls > 0) await sleep(delayMs);
      budgetUsed += 1;
      report.results.api_calls += 1;
      partResult.queries.push(query);
      partResult.query_details.push({ query, strategy: queryEntry.strategy, seller: queryEntry.seller || null });
      const answer = await client.searchPartSummariesForDelivery({
        partNumber: entry.part_number,
        country: 'DE',
        marketplace: 'EBAY_DE',
        query,
        seller: queryEntry.seller || 'ALL',
        limit: 100
      });

      if (answer && answer.rate_limited === true) {
        stoppedByRateLimit = true;
        partResult.outcome = 'RATE_LIMITED';
        partResult.http_status = answer.http_status ?? 429;
        partResult.error = (answer.errors && answer.errors[0]) || 'HTTP 429';
        break;
      }

      if (!answer || answer.success !== true || Number(answer.http_status) !== 200) {
        report.results.api_errors += 1;
        partResult.outcome = 'API_ERROR';
        partResult.http_status = answer ? answer.http_status ?? null : null;
        partResult.error = (answer && Array.isArray(answer.errors) && answer.errors[0]) || 'geen bevestigd antwoord';
        continue;
      }

      const applied = applyGermanEvidenceRefreshResult(offers, { ...entry, offers: outstanding }, answer, { now });
      offers = applied.offers;
      const returned = new Set((Array.isArray(answer.items) ? answer.items : [])
        .map(item => (item && typeof item === 'object' ? String(item.item_id || '') : ''))
        .filter(Boolean));
      const provenNow = outstanding.filter(offer => returned.has(String(offer.item_id || '')));
      outstanding = outstanding.filter(offer => !returned.has(String(offer.item_id || '')));
      partResult.http_status = 200;
      if (provenNow.length > 0) {
        partResult.items_refreshed += provenNow.length;
        report.results.items_refreshed += provenNow.length;
        partResult.outcome = outstanding.length === 0 ? 'REFRESHED' : 'PARTIAL';
      } else if (partResult.outcome !== 'PARTIAL') {
        partResult.outcome = 'NOT_RETURNED';
      }
    }

    partResult.items_not_returned = outstanding.length;
    report.results.items_not_returned += outstanding.length;
    if (partResult.items_refreshed > 0) report.results.parts_refreshed += 1;
    report.plan.parts_checked += 1;
    report.parts.push(partResult);
    const previousRetry = previousRetryState[partResult.part_number] || null;
    if (partResult.items_not_returned > 0 && (partResult.outcome === 'NOT_RETURNED' || partResult.outcome === 'PARTIAL')) {
      report.retry_state[partResult.part_number] = {
        failures: Math.max(0, Number(previousRetry && previousRetry.failures) || 0) + 1,
        defer_until: new Date(now + RETRY_DEFER_MS).toISOString(),
        last_attempt_at: new Date(now).toISOString(),
        last_outcome: partResult.outcome,
        queries_tried: partResult.queries.length,
        seller_scoped: partResult.query_details.some(detail => Boolean(detail.seller)),
        items_not_returned: partResult.items_not_returned
      };
    } else if (partResult.outcome !== 'API_ERROR' && partResult.outcome !== 'RATE_LIMITED') {
      delete report.retry_state[partResult.part_number];
    }
    if (stoppedByRateLimit) break;
  }
  report.plan.parts_remaining = Math.max(0, plan.parts_due - report.results.parts_refreshed);

  report.results.rate_limited = stoppedByRateLimit;
  report.budget.used = budgetUsed;
  report.evidence_after = summarizeGermanEvidence(offers, { now, windowDays });

  if (capacity.sufficient === false) {
    report.notes.push(`Het beschikbare Browse-quotum (${capacity.quota_remaining}, reserve ${capacity.reserve}) is kleiner dan de ${capacity.calls_planned} calls die deze dag nodig zijn; ${report.plan.parts_remaining} onderdelen blijven voor de volgende run.`);
  }
  if (stoppedByRateLimit) {
    report.notes.push('De API gaf HTTP 429: de run is gestopt en de resterende onderdelen wachten op de volgende run (cooldown).');
  }
  if (report.plan.parts_remaining > 0) {
    report.notes.push(`Herstartbaar: nog ${report.plan.parts_remaining} van ${plan.parts_due} onderdelen te verversen; opnieuw bevestigd bewijs wordt bij de volgende run overgeslagen.`);
  }

  if (report.results.items_refreshed > 0 && apply) {
    const nextDoc = {
      ...doc,
      updated_at: new Date(now).toISOString(),
      offers
    };
    const { backupPath } = writeStoreAtomically(storePath, nextDoc);
    report.store_written = true;
    report.backup_path = backupPath;
  } else if (report.results.items_refreshed > 0) {
    report.notes.push('Dry run: nieuw bewijs is gevonden maar niet weggeschreven. Voeg --apply toe.');
  }

  // Wave 11B: release the central quota lease on clean completion. Injected
  // mock clients in tests do not implement the method.
  if (typeof client.finishBudgetLease === 'function') {
    await client.finishBudgetLease().catch(() => null);
  }
  if (report.results.items_refreshed > 0) {
    return finish(stoppedByRateLimit ? 'PARTIAL_RATE_LIMITED' : 'REFRESHED');
  }
  if (stoppedByRateLimit) {
    report.notes.push('De API-limiet is bereikt; de resterende onderdelen blijven ongewijzigd.');
    return finish('RATE_LIMITED');
  }
  report.notes.push('De API gaf geen nieuwe bevestiging voor de gecontroleerde onderdelen; bestaand bewijs is behouden.');
  return finish('NO_NEW_PROOF');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (process.env.EBAY_ENABLED !== 'false') process.env.EBAY_ENABLED = 'true';

  let previousReport = null;
  if (args.previousReportPath) {
    try {
      if (fs.existsSync(args.previousReportPath)) {
        previousReport = JSON.parse(fs.readFileSync(args.previousReportPath, 'utf8'));
      }
    } catch (error) {
      console.error(`DE-4C previous report ignored: ${error.message}`);
    }
  }

  let report;
  try {
    report = await runGermanEvidenceRefresh({
      storePath: args.storePath,
      apply: args.apply,
      windowDays: args.windowDays,
      budget: args.budget,
      maxParts: args.maxParts,
      perDay: args.perDay,
      queriesPerPart: args.queriesPerPart,
      delayMs: args.delayMs,
      partNumbers: args.partNumbers,
      reportPath: args.reportPath,
      previousReport
    });
  } catch (error) {
    console.error(`DE-4C evidence refresh: ${error.message}`);
    process.exit(2);
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }

  const before = report.evidence_before;
  const after = report.evidence_after;
  console.log('===============================================================');
  console.log(`DE-4C DUITSE BEWIJSVERVERSING — ${report.mode}`);
  console.log('===============================================================');
  console.log(`Status:        ${report.status}`);
  console.log(`Store:         ${report.store_path}`);
  console.log(`Bewijs vooraf: ${before.usable}/${before.total} bruikbaar · verloopt ${before.next_expiry || 'n.v.t.'} · ${before.expired} verlopen · ${before.invalid} onvolledig`);
  console.log(`Te verversen:  ${report.plan.parts_due} onderdelen (${report.plan.offers_due} aanbiedingen), ${report.plan.parts_reused} onderdelen nog ruim geldig`);
  const cap = report.capacity;
  console.log(`Capaciteit:    ${cap.parts_planned} onderdelen gepland · ${cap.parts_per_day_required}/dag nodig · ${cap.parts_per_day_sustainable}/dag houdbaar · ${cap.days_left === null ? 'geen einddatum' : `nog ${cap.days_left} dagen tot ${String(cap.earliest_expiry).slice(0, 10)}`} · quotum ${cap.sufficient === null ? 'onbekend' : (cap.sufficient ? 'voldoende' : 'onvoldoende')}`);
  console.log(`API:           ${report.results.api_calls} calls van budget ${report.budget.limit} (${report.budget.source}${report.budget.quota_remaining === null ? '' : `, resterend quotum ${report.budget.quota_remaining}`})`);
  console.log(`Resultaat:     ${report.results.items_refreshed} aanbiedingen opnieuw bevestigd, ${report.results.items_not_returned} niet teruggezien`);
  if (report.store_written) console.log(`Geschreven:    ${report.store_path}${report.backup_path ? ` (backup: ${path.basename(report.backup_path)})` : ''}`);
  console.log(`Bewijs na:     ${after.usable}/${after.total} bruikbaar · verloopt ${after.next_expiry || 'n.v.t.'}`);
  for (const note of report.notes) console.log(`Let op:        ${note}`);
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  await main();
}
