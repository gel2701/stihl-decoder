/**
 * src/affiliate/EbayBrowsePagination.js
 *
 * Phase 109B.1 — Central eBay Browse pagination contract.
 *
 * The Browse API rejects an `offset` that is not a multiple of `limit`
 * (`offset === 0 || offset % limit === 0`) with HTTP 400. Phase 109B planned
 * its follow-up pages with the Phase 109 page size of 50 (`offset=50, 250,
 * 450`) but requested them with `limit=200`, so 63 planned sweeps could never
 * succeed and 12 searches burned against a guaranteed 400.
 *
 * This module owns three things so the defect cannot come back:
 *   1. `validateBrowsePagination()` / `assertValidBrowsePagination()` — one
 *      gate that every paginated request passes before it reaches eBay.
 *   2. Coverage bookkeeping — which result ranges earlier DONE pages really
 *      covered, so a small page (limit=50) is never mistaken for a fully
 *      researched large page (limit=200) and fully covered ranges are skipped.
 *   3. Failure classification + bounded attempts — invalid request, quota and
 *      transient errors are treated differently and never retried forever.
 *
 * No network access, no storage, no engine state: pure and unit-testable.
 */

export const BROWSE_MAX_LIMIT = 200;
export const BROWSE_MAX_OFFSET = 10000;

/**
 * Page sizes used to fill a gap in front of an already covered range. Every
 * candidate divides the smaller alignments as well, so an offset that is a
 * multiple of a larger step is always a multiple of the next candidate.
 */
export const BROWSE_PAGE_STEPS = Object.freeze([200, 100, 50, 25, 20, 10, 5, 4, 2, 1]);

export const SWEEP_FAILURE_CATEGORIES = Object.freeze({
  INVALID_PAGINATION: 'INVALID_PAGINATION',
  INVALID_REQUEST: 'INVALID_REQUEST',
  QUOTA: 'QUOTA',
  AUTH: 'AUTH',
  TRANSIENT: 'TRANSIENT',
  UNKNOWN: 'UNKNOWN'
});

const SWEEP_STATUSES = Object.freeze({
  DONE: 'DONE',
  SKIPPED_EXHAUSTED_PAGE: 'SKIPPED_EXHAUSTED_PAGE'
});

/**
 * A sweep is only definitively finished when eBay actually answered the whole
 * planned page (`DONE`) or when a shallower page proved there are no more
 * results (`SKIPPED_EXHAUSTED_PAGE`). `ERROR`, `INVALID_REQUEST` and
 * `RETRY_EXHAUSTED` entries stay in the work queue.
 *
 * @param {Object|null} entry checkpoint entry from `progress.done_sweeps`
 * @returns {boolean}
 */
export function isDefinitiveSweepCompletion(entry) {
  return Boolean(entry && (entry.status === SWEEP_STATUSES.DONE || entry.status === SWEEP_STATUSES.SKIPPED_EXHAUSTED_PAGE));
}

export function isRetryExhausted(entry) {
  return Boolean(entry && entry.status === 'RETRY_EXHAUSTED');
}

/**
 * Reads a count that eBay or a checkpoint explicitly reported.
 *
 * `null`, `undefined`, an empty string, `NaN` and negative values all mean
 * "unknown" — never zero. `Number(null) === 0` is exactly the trap that let a
 * `DONE` page with `total: null` look like an exhausted result set and hide the
 * remaining pages (Phase 109B.1 correction).
 *
 * An explicit `0` stays `0`: it is a real report of zero results.
 *
 * @param {*} value
 * @returns {number|null} non-negative integer or null when unknown
 */
export function readReportedCount(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.floor(num);
}

/**
 * @param {{offset: number, limit: number}} params
 * @returns {{valid: boolean, offset: number, limit: number, code: string|null, reason: string|null}}
 */
export function validateBrowsePagination(params = {}) {
  const rawOffset = params.offset === undefined || params.offset === null ? 0 : params.offset;
  const rawLimit = params.limit === undefined || params.limit === null ? 50 : params.limit;
  const offset = Number(rawOffset);
  const limit = Number(rawLimit);

  const reject = (code, reason) => ({ valid: false, offset, limit, code, reason });

  if (!Number.isFinite(offset) || !Number.isInteger(offset) || offset < 0) {
    return reject('INVALID_OFFSET', `offset must be a non-negative integer (received ${rawOffset})`);
  }
  if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit < 1 || limit > BROWSE_MAX_LIMIT) {
    return reject('INVALID_LIMIT', `limit must be an integer between 1 and ${BROWSE_MAX_LIMIT} (received ${rawLimit})`);
  }
  if (offset > BROWSE_MAX_OFFSET) {
    return reject('OFFSET_OUT_OF_RANGE', `offset must not exceed ${BROWSE_MAX_OFFSET} (received ${offset})`);
  }
  if (offset !== 0 && offset % limit !== 0) {
    return reject(
      'OFFSET_NOT_MULTIPLE_OF_LIMIT',
      `offset ${offset} is not a multiple of limit ${limit}; eBay Browse requires offset === 0 or offset % limit === 0`
    );
  }
  return { valid: true, offset, limit, code: null, reason: null };
}

export function isValidBrowsePagination(params = {}) {
  return validateBrowsePagination(params).valid;
}

/**
 * Throws instead of silently sending an unservable request.
 * @param {{offset?: number, limit?: number}} params
 */
export function assertValidBrowsePagination(params = {}) {
  const check = validateBrowsePagination(params);
  if (!check.valid) {
    const err = new Error(`[ebay-browse] invalid pagination: ${check.reason}`);
    err.code = check.code;
    err.offset = check.offset;
    err.limit = check.limit;
    throw err;
  }
  return check;
}

/**
 * Snaps a legacy/derived task onto the nearest valid Browse page without ever
 * moving the window backwards over data it has not covered.
 *
 * @param {{offset?: number, limit?: number}} task
 * @returns {{offset: number, limit: number, migrated: boolean, from: Object|null, reason: string|null}}
 */
export function migrateSweepPagination(task = {}) {
  const rawOffset = Math.max(0, Number(task.offset) || 0);
  const rawLimit = Number(task.limit) || 50;
  const check = validateBrowsePagination({ offset: rawOffset, limit: rawLimit });
  if (check.valid) {
    return { offset: check.offset, limit: check.limit, migrated: false, from: null, reason: null };
  }
  const limit = Math.max(1, Math.min(BROWSE_MAX_LIMIT, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 50));
  const offset = Math.min(BROWSE_MAX_OFFSET, Math.max(0, Math.floor(rawOffset / limit) * limit));
  const snapped = validateBrowsePagination({ offset, limit });
  const safe = snapped.valid
    ? snapped
    : validateBrowsePagination({ offset: 0, limit: Math.min(BROWSE_MAX_LIMIT, limit) });
  return {
    offset: safe.offset,
    limit: safe.limit,
    migrated: true,
    from: { offset: rawOffset, limit: rawLimit },
    reason: check.reason
  };
}

export function paginationGroupKey(entry = {}) {
  if (!entry || !entry.marketplace || !entry.query) return null;
  const seller = entry.seller && entry.seller !== 'ALL' ? entry.seller : 'ALL';
  return `${entry.marketplace}|${seller}|${String(entry.query).trim()}`;
}

export function pageRange(offset, limit) {
  const start = Math.max(0, Number(offset) || 0);
  const size = Math.max(1, Number(limit) || 1);
  return { start, end: start + size };
}

export function mergeCoverageIntervals(intervals = []) {
  const sorted = intervals
    .filter(i => i && Number.isFinite(i.start) && Number.isFinite(i.end) && i.end > i.start)
    .map(i => ({ start: i.start, end: i.end }))
    .sort((a, b) => a.start - b.start);
  const merged = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

function overlapsAny(intervals, start, end) {
  return intervals.some(i => start < i.end && end > i.start);
}

/**
 * Derives, per pagination group, which result ranges earlier checkpoints prove
 * were actually returned by eBay.
 *
 * A DONE page covers `[offset, offset + min(raw_count, limit))`. Its declared
 * `limit` is respected, so a completed `limit=50` page never claims the 200
 * results of a `limit=200` page. A page that returned fewer items than its
 * limit (or reached `total`) also proves the group ends there.
 *
 * @param {Object<string, Object>} doneSweeps checkpoint `done_sweeps` map
 * @returns {Map<string, {intervals: Array<{start:number,end:number}>, exhausted_at: number|null, pages: Array<Object>}>}
 */
export function buildCoverageIndex(doneSweeps = {}) {
  const groups = new Map();
  const ensure = key => {
    if (!groups.has(key)) groups.set(key, { intervals: [], exhausted_at: null, pages: [] });
    return groups.get(key);
  };

  for (const [id, meta] of Object.entries(doneSweeps || {})) {
    if (!meta || typeof meta !== 'object') continue;
    const group = paginationGroupKey(meta);
    if (!group) continue;
    const offset = Math.max(0, Number(meta.offset) || 0);
    const limit = Math.max(1, Math.min(BROWSE_MAX_LIMIT, Number(meta.limit) || 50));
    // Only an explicitly reported count is evidence. A missing raw_count must
    // never become 0 (which would look like an empty page), and a missing total
    // must never become 0 (which would mark the group exhausted).
    const rawReported = readReportedCount(meta.raw_count);
    const summariesReported = readReportedCount(meta.summaries);
    const rawCandidate = rawReported !== null ? rawReported : summariesReported;
    const rawCount = rawCandidate === null ? null : Math.min(rawCandidate, limit);
    const total = readReportedCount(meta.total);
    const bucket = ensure(group);
    bucket.pages.push({
      id,
      status: meta.status || null,
      offset,
      limit,
      raw_count: rawCount,
      total,
      at: meta.at || null
    });

    if (meta.status !== 'DONE') continue;
    // An unproven page covers nothing: it may be searched again rather than
    // hiding results behind an assumed full page.
    const covered = rawCount === null ? 0 : rawCount;
    if (covered > 0) bucket.intervals.push({ start: offset, end: offset + covered });
    const exhausted = (rawCount !== null && rawCount < limit) || (total !== null && offset + covered >= total);
    if (exhausted) {
      const exhaustedAt = offset + covered;
      bucket.exhausted_at = bucket.exhausted_at === null ? exhaustedAt : Math.min(bucket.exhausted_at, exhaustedAt);
    }
  }

  for (const bucket of groups.values()) {
    bucket.intervals = mergeCoverageIntervals(bucket.intervals);
  }
  return groups;
}

/**
 * Plans the pages still required to cover `[0, maxOffset)` without holes.
 *
 * Rules:
 *  - every page satisfies `offset === 0 || offset % limit === 0`;
 *  - the pages tile the range without gaps and without overlap;
 *  - ranges a previous checkpoint already covered are skipped entirely;
 *  - a partially covered range is re-read with the largest page that starts at
 *    the first uncovered offset, so a 50-item legacy page never masks results
 *    51-200 of the same 200-block.
 *
 * @param {Object} options
 * @param {{intervals?: Array, exhausted_at?: number|null}} [options.coverage]
 * @param {number} options.maxOffset exclusive upper bound of the plan
 * @param {number} [options.pageSize=200]
 * @returns {Array<{offset:number, limit:number, overlaps_prior_coverage:boolean, reason:string}>}
 */
export function planCoveragePages({ coverage = null, maxOffset, pageSize = BROWSE_MAX_LIMIT } = {}) {
  const size = Math.max(1, Math.min(BROWSE_MAX_LIMIT, Number(pageSize) || BROWSE_MAX_LIMIT));
  const intervals = mergeCoverageIntervals(coverage?.intervals || []);
  const rawExhaustedAt = coverage?.exhausted_at;
  const exhaustedAt = rawExhaustedAt === null || rawExhaustedAt === undefined
    ? null
    : (Number.isFinite(Number(rawExhaustedAt)) ? Number(rawExhaustedAt) : null);

  let bound = Math.max(0, Number(maxOffset) || 0);
  if (exhaustedAt !== null) {
    // A group that ended before the first block needs no pages at all.
    if (exhaustedAt <= 0) return [];
    // Keep the planned range inside the known end of the result set; rounding
    // up to the next full page avoids a chain of 1-item pages at the tail.
    const roundedEnd = Math.ceil(exhaustedAt / size) * size;
    bound = Math.min(bound, Math.max(0, Math.min(BROWSE_MAX_OFFSET, roundedEnd)));
  }

  const pages = [];
  let cursor = 0;
  let guard = 0;
  while (cursor < bound && guard < 500) {
    guard += 1;
    // A page that returned fewer results than its limit already proved the
    // result set ends there: nothing behind it can be paged.
    if (exhaustedAt !== null && cursor >= exhaustedAt) break;
    const covering = intervals.find(i => cursor >= i.start && cursor < i.end);
    if (covering) {
      cursor = Math.min(covering.end, bound);
      continue;
    }
    const remaining = bound - cursor;
    const candidates = BROWSE_PAGE_STEPS
      .filter(step => step <= size && step <= remaining && cursor % step === 0);
    if (candidates.length === 0) break;
    let limit = null;
    for (const step of candidates) {
      if (!overlapsAny(intervals, cursor, cursor + step)) { limit = step; break; }
    }
    const overlaps = limit === null;
    if (limit === null) limit = candidates[candidates.length - 1];
    pages.push({
      offset: cursor,
      limit,
      overlaps_prior_coverage: overlaps,
      reason: overlaps ? 'PARTIAL_PRIOR_COVERAGE' : (limit === size ? 'FULL_PAGE' : 'GAP_FILL')
    });
    cursor += limit;
  }
  return pages;
}

/**
 * Cheap structural audit of a sweep plan: validity, gaps within a pagination
 * group, duplicate pages and unexpected overlaps.
 *
 * A group may start after 0 when the plan records `assumed_covered_ranges`
 * (for example the legacy limit=50 page of an original Phase 109 sweep); that
 * range is researched data, not a hole. Any other hole is reported.
 *
 * @param {Array<Object>} sweeps
 * @returns {{valid: boolean, pages: number, groups: number, invalid: Array, gaps: Array, duplicates: Array, overlaps: Array}}
 */
export function auditSweepPlan(sweeps = []) {
  const invalid = [];
  const duplicates = [];
  const overlaps = [];
  const gaps = [];
  const byGroup = new Map();
  const assumedByGroup = new Map();

  for (const task of sweeps) {
    const check = validateBrowsePagination({ offset: task.offset, limit: task.limit });
    if (!check.valid) {
      invalid.push({ id: task.id, offset: task.offset, limit: task.limit, code: check.code, reason: check.reason });
      continue;
    }
    const group = task.pagination_group || paginationGroupKey(task);
    if (!group) continue;
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push({ id: task.id, offset: check.offset, limit: check.limit });
    if (Array.isArray(task.assumed_covered_ranges) && task.assumed_covered_ranges.length > 0) {
      if (!assumedByGroup.has(group)) assumedByGroup.set(group, []);
      assumedByGroup.get(group).push(...task.assumed_covered_ranges);
    }
  }

  for (const [group, pages] of byGroup.entries()) {
    const sorted = pages.slice().sort((a, b) => a.offset - b.offset);
    const assumed = mergeCoverageIntervals(assumedByGroup.get(group) || []);
    const isAssumedCovered = (start, end) => assumed.some(i => i.start <= start && i.end >= end);
    let cursor = 0;
    for (const page of sorted) {
      if (page.offset < cursor) {
        overlaps.push({ group, id: page.id, offset: page.offset, limit: page.limit, expected_at_least: cursor });
      }
      if (page.offset > cursor && !isAssumedCovered(cursor, page.offset)) {
        gaps.push({ group, from: cursor, to: page.offset, first_page: page.id });
      }
      if (pages.filter(p => p.offset === page.offset).length > 1) {
        duplicates.push({ group, offset: page.offset });
      }
      cursor = Math.max(cursor, page.offset + page.limit);
    }
  }

  return {
    valid: invalid.length === 0 && gaps.length === 0 && duplicates.length === 0 && overlaps.length === 0,
    pages: sweeps.length,
    groups: byGroup.size,
    invalid,
    gaps,
    duplicates,
    overlaps
  };
}

/**
 * Classifies a failed Browse sweep so the engine can distinguish a request that
 * can never succeed (invalid pagination / invalid request) from a temporary
 * failure (5xx, network) and from an exhausted quota (429).
 *
 * The eBay `errorId`/`message` from the response body is preserved when the
 * client could read it.
 *
 * @param {Object} res result of `EbayBrowseApiClient.searchSweep()`
 * @returns {{category: string, retryable: boolean, http_status: number|null, code: string|null, message: string|null}}
 */
export function classifySweepFailure(res = {}) {
  const httpStatus = Number.isFinite(Number(res.http_status)) ? Number(res.http_status) : null;
  const code = res.error_code || (Array.isArray(res.errors) && res.errors.length > 0 ? String(res.errors[0]) : null);
  const message = res.error_message || (Array.isArray(res.errors) && res.errors.length > 0 ? res.errors.join('; ') : null);
  const base = { http_status: httpStatus, code, message };

  if (res.pagination_rejected || res.pagination_error) {
    return { ...base, category: SWEEP_FAILURE_CATEGORIES.INVALID_PAGINATION, retryable: false, code: code || res.pagination_error?.code || null, message: message || res.pagination_error?.reason || null };
  }
  if (httpStatus === 429 || res.rate_limited) {
    return { ...base, category: SWEEP_FAILURE_CATEGORIES.QUOTA, retryable: false };
  }
  if (httpStatus === 400 || httpStatus === 422) {
    return { ...base, category: SWEEP_FAILURE_CATEGORIES.INVALID_REQUEST, retryable: false };
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return { ...base, category: SWEEP_FAILURE_CATEGORIES.AUTH, retryable: false };
  }
  if (httpStatus !== null && httpStatus >= 500) {
    return { ...base, category: SWEEP_FAILURE_CATEGORIES.TRANSIENT, retryable: true };
  }
  if (httpStatus === null) {
    return { ...base, category: SWEEP_FAILURE_CATEGORIES.TRANSIENT, retryable: true };
  }
  return { ...base, category: SWEEP_FAILURE_CATEGORIES.UNKNOWN, retryable: true };
}

/**
 * Bounded attempt state for one sweep. `attempts` is persisted in the
 * checkpoint so a restart cannot reset the counter and retry forever.
 *
 * @param {Object} options
 * @param {Object|null} options.previous existing checkpoint entry
 * @param {Object} options.failure result of `classifySweepFailure()`
 * @param {number} [options.maxAttempts=3]
 * @param {string} [options.at] ISO timestamp
 * @returns {{status: string, attempts: number, retryable: boolean, exhausted: boolean, category: string, error: string|null, error_code: string|null, error_message: string|null, http_status: number|null}}
 */
export function nextSweepAttemptState({ previous = null, failure = {}, maxAttempts = 3, at = new Date().toISOString() } = {}) {
  const previousAttempts = Math.max(0, Number(previous?.attempts) || 0);
  const attempts = previousAttempts + 1;
  const limit = Math.max(1, Number(maxAttempts) || 3);
  const category = failure.category || SWEEP_FAILURE_CATEGORIES.UNKNOWN;
  const retryable = failure.retryable === true && attempts < limit;
  let status = 'ERROR';
  if (category === SWEEP_FAILURE_CATEGORIES.INVALID_PAGINATION) status = 'INVALID_PAGINATION';
  else if (category === SWEEP_FAILURE_CATEGORIES.INVALID_REQUEST) status = 'INVALID_REQUEST';
  else if (category === SWEEP_FAILURE_CATEGORIES.QUOTA) status = 'QUOTA_BLOCKED';
  else if (category === SWEEP_FAILURE_CATEGORIES.AUTH) status = 'AUTH_FAILED';
  else if (!retryable) status = 'RETRY_EXHAUSTED';

  return {
    status,
    attempts,
    retryable,
    exhausted: !retryable && category === SWEEP_FAILURE_CATEGORIES.TRANSIENT,
    category,
    error: failure.message || failure.code || 'SWEEP_FAILED',
    error_code: failure.code || null,
    error_message: failure.message || null,
    http_status: failure.http_status ?? null,
    at
  };
}

/**
 * Appends a failure to the bounded per-sweep history so the original eBay
 * response survives later successes and retries.
 *
 * @param {Array<Object>} history
 * @param {Object} entry
 * @param {number} [maxEntries=5]
 */
export function appendSweepFailureHistory(history, entry, maxEntries = 5) {
  const list = Array.isArray(history) ? history.slice() : [];
  list.push({
    at: entry?.at || new Date().toISOString(),
    status: entry?.status || null,
    category: entry?.category || null,
    http_status: entry?.http_status ?? null,
    error: entry?.error || null,
    error_code: entry?.error_code || null,
    error_message: entry?.error_message || null,
    attempts: entry?.attempts || null
  });
  return list.slice(-Math.max(1, Number(maxEntries) || 5));
}

/**
 * Reports, for the 58 original Phase 109 sweeps, whether the plan still has to
 * (re)read their first page. That is the case when no checkpoint proves their
 * `limit=50` offset-0 page was completed: a plan may not treat them as
 * researched without evidence.
 *
 * A group that is not part of the plan at all is neither researched nor
 * re-read; it is reported separately as `not_planned` and never counted as
 * evidence.
 *
 * @param {Array<Object>} tasks planned sweeps
 * @param {Array<string>} originalGroups `marketplace|seller|query` keys of the original sweeps
 * @returns {{total: number, planned: number, with_evidence: number, without_evidence: Array<string>, not_planned: Array<string>, excludes_original_58_sweeps: boolean}}
 */
export function describeOriginalSweepCoverage(tasks = [], originalGroups = []) {
  const groups = new Set(originalGroups);
  const planned = new Set();
  const withoutEvidence = new Set();
  for (const task of tasks) {
    const group = task.pagination_group || paginationGroupKey(task);
    if (!group || !groups.has(group)) continue;
    planned.add(group);
    if (Number(task.offset) === 0) withoutEvidence.add(group);
  }
  const notPlanned = [...groups].filter(group => !planned.has(group)).sort();
  return {
    total: groups.size,
    planned: planned.size,
    with_evidence: planned.size - withoutEvidence.size,
    without_evidence: [...withoutEvidence].sort(),
    not_planned: notPlanned,
    excludes_original_58_sweeps: withoutEvidence.size === 0
  };
}

/**
 * Low-level helper: strips a plan task down to the fields the engine needs and
 * normalizes its pagination. Useful for migrated plans and tests.
 */
export function normalizeSweepTask(task = {}) {
  const migration = migrateSweepPagination(task);
  const query = String(task.query || '').trim();
  const seller = task.seller && task.seller !== 'ALL' ? String(task.seller) : 'ALL';
  const marketplace = task.marketplace;
  return {
    ...task,
    seller,
    query,
    offset: migration.offset,
    limit: migration.limit,
    pagination_group: task.pagination_group || `${marketplace}|${seller}|${query}`,
    id: task.id || `${marketplace}:${seller}:${query}:off${migration.offset}_l${migration.limit}`,
    ...(migration.migrated ? { pagination_migration: { from: migration.from, reason: migration.reason, at: new Date().toISOString() } } : {})
  };
}

