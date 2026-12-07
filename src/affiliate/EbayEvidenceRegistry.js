/**
 * src/affiliate/EbayEvidenceRegistry.js
 *
 * Phase 80 — Shared, persistable evidence registry for eBay items.
 *
 * A getItem response is expensive (rate-limited API call) and its product
 * identity / shipping facts do not change minute to minute. This registry
 * stores the normalized detail per item so the same listing is never verified
 * twice inside the freshness window, and so a batch can resume without
 * re-buying the same evidence.
 *
 * Phase 109E — Negative evidence.
 * Phase 109D re-bought roughly 136 `getItem` details on every consecutive run
 * without activating anything: a listing whose detail call returns 404, "no
 * item" or an unparseable body was never written down, so the next run asked
 * eBay again. The registry now also stores that a detail is *unavailable*,
 * with a retry window per failure class. A dead listing is retried after the
 * terminal window (7 days); a transient/network failure after a short one.
 * Positive evidence always wins and clears the negative record.
 *
 * The registry stores EVIDENCE only. It never stores a decision: decisions are
 * recomputed from evidence by OfferEvidenceMatcher so a stale approval can
 * never survive a rule change.
 */

import fs from 'fs';
import path from 'path';

export const EBAY_EVIDENCE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A removed/unparseable listing will not come back within days. */
export const EBAY_EVIDENCE_TERMINAL_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
/** Network hiccups and eBay 5xx: worth another try later the same day. */
export const EBAY_EVIDENCE_TRANSIENT_RETRY_MS = 6 * 60 * 60 * 1000;
/** Missing/expired credentials or kill-switch: retry after the operator fixes it. */
export const EBAY_EVIDENCE_CONFIG_RETRY_MS = 60 * 60 * 1000;
/** Rate limited: eBay asks us to back off. */
export const EBAY_EVIDENCE_RATE_LIMIT_RETRY_MS = 15 * 60 * 1000;

export const GET_ITEM_FAILURE_CODES = Object.freeze({
  ITEM_NOT_FOUND: 'ITEM_NOT_FOUND',
  ITEM_UNPARSEABLE: 'ITEM_UNPARSEABLE',
  RATE_LIMITED: 'RATE_LIMITED',
  AUTH_FAILED: 'AUTH_FAILED',
  CONFIGURATION_MISSING: 'CONFIGURATION_MISSING',
  TRANSIENT_ERROR: 'TRANSIENT_ERROR',
  UNKNOWN_FAILURE: 'UNKNOWN_FAILURE'
});

/**
 * Classifies a failed getItem result into a stable failure code and a retry
 * window. Terminal failures (the listing is gone) are not retried for a week;
 * transient ones are retried much sooner.
 *
 * @param {Object} [result]
 * @returns {{ code: string, terminal: boolean, retry_after_ms: number, message: string }}
 */
export function classifyGetItemFailure(result = {}) {
  const errors = (Array.isArray(result?.errors) ? result.errors : []).map(error => String(error || ''));
  const joined = errors.join(' | ');
  const status = Number(result?.http_status);
  const failure = (code, terminal, retryAfterMs) => ({
    code,
    terminal,
    retry_after_ms: retryAfterMs,
    message: joined || `HTTP ${Number.isFinite(status) ? status : 'n/a'}`
  });

  if (status === 429 || /rate.?limit|429/i.test(joined)) {
    return failure(GET_ITEM_FAILURE_CODES.RATE_LIMITED, false, EBAY_EVIDENCE_RATE_LIMIT_RETRY_MS);
  }
  if (status === 404 || status === 410 || /returned no item/i.test(joined)) {
    return failure(GET_ITEM_FAILURE_CODES.ITEM_NOT_FOUND, true, EBAY_EVIDENCE_TERMINAL_RETRY_MS);
  }
  if (/could not be parsed/i.test(joined)) {
    return failure(GET_ITEM_FAILURE_CODES.ITEM_UNPARSEABLE, true, EBAY_EVIDENCE_TERMINAL_RETRY_MS);
  }
  if (status === 401 || status === 403) {
    return failure(GET_ITEM_FAILURE_CODES.AUTH_FAILED, false, EBAY_EVIDENCE_CONFIG_RETRY_MS);
  }
  if (/not configured|disabled|not ready/i.test(joined)) {
    return failure(GET_ITEM_FAILURE_CODES.CONFIGURATION_MISSING, false, EBAY_EVIDENCE_CONFIG_RETRY_MS);
  }
  if ((Number.isFinite(status) && status >= 500) || /failed|network|timeout|fetch|abort/i.test(joined)) {
    return failure(GET_ITEM_FAILURE_CODES.TRANSIENT_ERROR, false, EBAY_EVIDENCE_TRANSIENT_RETRY_MS);
  }
  return failure(GET_ITEM_FAILURE_CODES.UNKNOWN_FAILURE, false, EBAY_EVIDENCE_TRANSIENT_RETRY_MS);
}

export class EbayEvidenceRegistry {
  /**
   * @param {Object} [options]
   * @param {string} [options.path] JSON file path; null keeps it in memory only
   * @param {number} [options.maxAgeMs]
   * @param {number} [options.negativeMaxAgeMs] hard cap on how long a negative
   *   record may suppress a retry (defaults to the evidence freshness window)
   */
  constructor(options = {}) {
    this.path = options.path || null;
    this.maxAgeMs = options.maxAgeMs ?? EBAY_EVIDENCE_MAX_AGE_MS;
    this.negativeMaxAgeMs = options.negativeMaxAgeMs ?? EBAY_EVIDENCE_MAX_AGE_MS;
    this.items = new Map();
    this.stats = {
      hits: 0,
      misses: 0,
      recorded: 0,
      negative_recorded: 0,
      negative_hits: 0,
      changes: 0
    };
    if (this.path) this.load();
  }

  /**
   * @param {string} itemId
   * @param {Object} [options]
   * @param {number} [options.now]
   * @param {number} [options.maxAgeMs]
   * @returns {Object|null} fresh evidence copy flagged with reused: true
   */
  get(itemId, options = {}) {
    if (typeof itemId !== 'string' || !itemId) return null;
    const record = this.items.get(itemId);
    if (!record || record.available === false) {
      this.stats.misses++;
      return null;
    }
    const now = options.now ?? Date.now();
    const maxAgeMs = options.maxAgeMs ?? this.maxAgeMs;
    const fetchedAt = Date.parse(record.fetched_at || '');
    if (!Number.isFinite(fetchedAt) || (now - fetchedAt) > maxAgeMs) {
      this.stats.misses++;
      return null;
    }
    this.stats.hits++;
    return { ...record, reused: true, age_ms: now - fetchedAt };
  }

  /**
   * Raw stored record (positive or negative), regardless of freshness.
   * Used for diagnostics and for the negative-retry decision.
   *
   * @param {string} itemId
   * @returns {Object|null}
   */
  entry(itemId) {
    if (typeof itemId !== 'string' || !itemId) return null;
    return this.items.get(itemId) || null;
  }

  /**
   * True when a previous getItem failure is still inside its retry window, so
   * the same dead listing must not be bought again yet.
   *
   * @param {string} itemId
   * @param {Object} [options]
   * @param {number} [options.now]
   * @param {number} [options.maxAgeMs]
   * @returns {{ unavailable: boolean, reason: string, retry_after_at: string|null, fetched_at: string|null, marketplace: string|null, age_ms: number }|null}
   */
  isUnavailable(itemId, options = {}) {
    const record = this.entry(itemId);
    if (!record || record.available !== false) return null;
    const now = options.now ?? Date.now();
    const fetchedAt = Date.parse(record.fetched_at || '');
    const retryAt = Date.parse(record.retry_after_at || '');
    const maxAgeMs = options.maxAgeMs ?? this.negativeMaxAgeMs;
    const suppressedUntil = Number.isFinite(retryAt) ? retryAt : (fetchedAt + maxAgeMs);
    if (!Number.isFinite(suppressedUntil) || now >= suppressedUntil) return null;
    if (Number.isFinite(fetchedAt) && (now - fetchedAt) > maxAgeMs) return null;
    this.stats.negative_hits++;
    return {
      unavailable: true,
      reason: record.reason || 'UNKNOWN_FAILURE',
      retry_after_at: record.retry_after_at || null,
      fetched_at: record.fetched_at || null,
      marketplace: record.marketplace || null,
      age_ms: Number.isFinite(fetchedAt) ? now - fetchedAt : 0
    };
  }

  /**
   * @param {string} itemId
   * @param {Object} record normalized item detail evidence
   * @returns {Object|null} the stored record
   */
  record(itemId, record) {
    if (typeof itemId !== 'string' || !itemId || !record || typeof record !== 'object') return null;
    const stored = {
      ...record,
      available: true,
      item_id: itemId,
      fetched_at: record.fetched_at || new Date().toISOString(),
      reused: false
    };
    this.items.set(itemId, stored);
    this.stats.recorded++;
    this.stats.changes++;
    return stored;
  }

  /**
   * Remembers that a detail could not be obtained, so an unchanged failure is
   * not re-bought on the next run.
   *
   * @param {string} itemId
   * @param {Object} [options]
   * @param {string} [options.reason] a GET_ITEM_FAILURE_CODES value
   * @param {string|null} [options.marketplace]
   * @param {number} [options.retryAfterMs]
   * @param {number} [options.now]
   * @returns {Object|null}
   */
  recordUnavailable(itemId, options = {}) {
    if (typeof itemId !== 'string' || !itemId) return null;
    const now = options.now ?? Date.now();
    const retryAfterMs = Math.max(0, Number(options.retryAfterMs ?? EBAY_EVIDENCE_TRANSIENT_RETRY_MS) || 0);
    const stored = {
      available: false,
      item_id: itemId,
      marketplace: options.marketplace || null,
      reason: options.reason || GET_ITEM_FAILURE_CODES.UNKNOWN_FAILURE,
      fetched_at: new Date(now).toISOString(),
      retry_after_at: new Date(now + retryAfterMs).toISOString(),
      reused: false
    };
    this.items.set(itemId, stored);
    this.stats.negative_recorded++;
    this.stats.changes++;
    return stored;
  }

  /**
   * @param {string} [filePath]
   */
  load(filePath = this.path) {
    if (!filePath) return;
    try {
      if (!fs.existsSync(filePath)) return;
      const doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const items = doc && typeof doc.items === 'object' && doc.items ? doc.items : {};
      for (const [itemId, record] of Object.entries(items)) {
        if (record && typeof record === 'object') this.items.set(itemId, record);
      }
    } catch {
      // A corrupt evidence cache must never break activation: start empty.
      this.items.clear();
    }
  }

  /**
   * @param {string} [filePath]
   */
  save(filePath = this.path) {
    if (!filePath) return;
    let tmp = null;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const header = {
        schema_version: '1.1.0',
        updated_at: new Date().toISOString(),
        max_age_ms: this.maxAgeMs,
        negative_max_age_ms: this.negativeMaxAgeMs,
        item_count: this.items.size,
        stats: this.stats
      };
      // Phase 109C: stream the registry instead of stringifying the whole map.
      // On the ~23 MB production registry the old Object.fromEntries +
      // JSON.stringify pair tripled the peak RSS of every checkpoint write on a
      // 512 MiB container, which is exactly where the OOM kills happened.
      tmp = `${filePath}.${process.pid}.tmp`;
      const fd = fs.openSync(tmp, 'w');
      try {
        const headerJson = JSON.stringify(header, null, 2);
        let buffer = [headerJson.slice(0, -2), ',\n  "items": {\n'];
        let buffered = buffer.join('').length;
        const flush = () => {
          if (buffer.length > 0) {
            fs.writeSync(fd, buffer.join(''), null, 'utf8');
            buffer = [];
            buffered = 0;
          }
        };
        let first = true;
        for (const [itemId, record] of this.items.entries()) {
          const chunk = `${first ? '' : ',\n'}    ${JSON.stringify(itemId)}: ${JSON.stringify(record, null, 2).replace(/\n/g, '\n    ')}`;
          buffer.push(chunk);
          buffered += chunk.length;
          first = false;
          if (buffered >= 65536) flush();
        }
        buffer.push('\n  }\n}\n');
        flush();
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, filePath);
      tmp = null;
    } catch {
      // Persistence is best-effort; in-memory caching still applies. Never leave
      // a half-written cache behind: the store keeps the previous valid file.
      try { if (tmp && fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* best effort */ }
    }
  }

  /**
   * @returns {{ size: number, hits: number, misses: number, recorded: number, negative_recorded: number, negative_hits: number, negative_entries: number, changes: number }}
   */
  summary() {
    let negativeEntries = 0;
    for (const record of this.items.values()) {
      if (record && record.available === false) negativeEntries += 1;
    }
    return { size: this.items.size, ...this.stats, negative_entries: negativeEntries };
  }
}
