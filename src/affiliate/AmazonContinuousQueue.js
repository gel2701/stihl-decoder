/**
 * src/affiliate/AmazonContinuousQueue.js
 *
 * Phase 113 — one persistent, resumable queue for Amazon offer candidates.
 *
 * The queue owns only bookkeeping:
 *   - the lifecycle status of every candidate,
 *   - the durable checkpoint that makes a restart continue instead of repeat,
 *   - the daily limit, retry/backoff policy, pause state and kill switch.
 *
 * It never verifies, never activates and never changes a gate. The engine
 * (`AmazonContinuousEngine.js`) calls Two-Gate and the existing registry for
 * every decision. The queue is written atomically so a crash can never leave a
 * half-written checkpoint.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const AMAZON_QUEUE_STATUSES = Object.freeze({
  DISCOVERED: 'DISCOVERED',
  TECHNICAL_MATCH_ACCEPTED: 'TECHNICAL_MATCH_ACCEPTED',
  NEEDS_EVIDENCE: 'NEEDS_EVIDENCE',
  READY_FOR_ACTIVATION: 'READY_FOR_ACTIVATION',
  ACTIVE: 'ACTIVE',
  ALREADY_ACTIVE: 'ALREADY_ACTIVE',
  REJECTED: 'REJECTED',
  SOURCE_UNAVAILABLE: 'SOURCE_UNAVAILABLE'
});

export const AMAZON_QUEUE_VERSION = 1;

export const RUNNABLE_STATUSES = new Set([
  AMAZON_QUEUE_STATUSES.DISCOVERED,
  AMAZON_QUEUE_STATUSES.TECHNICAL_MATCH_ACCEPTED,
  AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
  AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION
]);

/** Commercial priority models from the GSC work queue (Phase 105). */
export const GSC_PRIORITY_MODELS = Object.freeze(['MS 201', 'MS 261', 'MS 880', 'FS 90', 'MS 200']);

export const DEFAULT_DAILY_LIMIT = 400;
export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_BACKOFF_BASE_MS = 15 * 60 * 1000;
export const DEFAULT_BACKOFF_MAX_MS = 24 * 60 * 60 * 1000;

const clean = input => (typeof input === 'string' ? input.trim() : '');
const upper = input => clean(input).toUpperCase();

export function candidateKey(candidate) {
  const part = clean(candidate?.part_number).replace(/[^0-9]/g, '');
  const market = clean(candidate?.marketplace).toLowerCase();
  const asin = upper(candidate?.asin);
  if (!part || !market || !asin) return null;
  return `${part}|${market}|${asin}`;
}

export function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * A stable fingerprint of the evidence a candidate carries. A retry is only
 * allowed when the fingerprint changed or a distinct backoff moment passed, so
 * a candidate without new information is never re-investigated forever.
 *
 * @param {Object} candidate
 * @returns {string}
 */
export function evidenceFingerprint(candidate = {}) {
  const payload = JSON.stringify({
    title: clean(candidate.product_title || candidate.title),
    description: clean(candidate.description),
    brand: clean(candidate.brand),
    manufacturer: clean(candidate.manufacturer),
    mpn: clean(candidate.manufacturer_part_number || candidate.mpn),
    gtin: clean(candidate.ean_gtin || candidate.gtin || candidate.ean),
    source: clean(candidate.source),
    evidence_url: clean(candidate.independent_evidence_url),
    delivery: clean(candidate.delivery_status || candidate.deliveryBlock || ''),
    ships_to_nl: candidate.ships_to_nl ?? null,
    ships_to_de: candidate.ships_to_de ?? null,
    checked_at: clean(candidate.last_shipping_verified_de || candidate.shipping_checked_at || candidate.checked_at || candidate.verification_date)
  });
  return crypto.createHash('sha1').update(payload).digest('hex');
}

/** @returns {Object} a fresh, empty queue document */
export function createAmazonQueue(seed = {}) {
  const now = new Date(Number(seed.now) || Date.now()).toISOString();
  return {
    version: AMAZON_QUEUE_VERSION,
    phase: '113',
    created_at: now,
    updated_at: now,
    control: {
      paused: false,
      paused_at: null,
      killed: false,
      killed_reason: null,
      updated_at: now
    },
    daily: {
      date: utcDay(Number(seed.now) || Date.now()),
      processed: 0,
      activated: 0,
      limit: Number.isSafeInteger(seed.dailyLimit) && seed.dailyLimit > 0 ? seed.dailyLimit : DEFAULT_DAILY_LIMIT
    },
    items: {},
    activations: [],
    source_status: {},
    last_success_at: null,
    last_cycle_at: null,
    cursor: { last_key: null, last_selected_at: null },
    totals: {
      cycles: 0,
      processed: 0,
      activated: 0,
      needs_evidence: 0,
      rejected: 0,
      already_active: 0,
      source_unavailable: 0
    }
  };
}

/** @param {string} queuePath @returns {Object} */
export function loadAmazonQueue(queuePath) {
  try {
    if (!fs.existsSync(queuePath)) return createAmazonQueue();
    const doc = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return createAmazonQueue();
    const base = createAmazonQueue();
    return {
      ...base,
      ...doc,
      control: { ...base.control, ...(doc.control || {}) },
      daily: { ...base.daily, ...(doc.daily || {}) },
      totals: { ...base.totals, ...(doc.totals || {}) },
      items: doc.items && typeof doc.items === 'object' ? doc.items : {},
      activations: Array.isArray(doc.activations) ? doc.activations : [],
      source_status: doc.source_status && typeof doc.source_status === 'object' ? doc.source_status : {},
      cursor: { ...base.cursor, ...(doc.cursor || {}) }
    };
  } catch {
    return createAmazonQueue();
  }
}

/** @param {string} queuePath @param {Object} queue */
export function saveAmazonQueue(queuePath, queue) {
  const next = { ...queue, updated_at: new Date().toISOString() };
  fs.mkdirSync(path.dirname(queuePath), { recursive: true });
  const tmp = `${queuePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, queuePath);
  return next;
}

/**
 * Add a candidate to the queue. Duplicates are ignored. A rejected candidate
 * reopens only when its evidence fingerprint changed; a candidate that is
 * ACTIVE or ALREADY_ACTIVE is never reopened.
 *
 * @param {Object} queue
 * @param {Object} candidate
 * @param {Object} [options]
 * @param {string} [options.source]
 * @param {number} [options.now]
 * @returns {{ added: boolean, reopened: boolean, key: string|null, reason: string|null }}
 */
export function enqueueCandidate(queue, candidate, options = {}) {
  const key = candidateKey(candidate);
  if (!key) return { added: false, reopened: false, key: null, reason: 'INVALID_CANDIDATE_KEY' };
  const nowMs = Number(options.now) || Date.now();
  const now = new Date(nowMs).toISOString();
  const fingerprint = evidenceFingerprint(candidate);
  const existing = queue.items[key];

  if (existing) {
    if (existing.status === AMAZON_QUEUE_STATUSES.ACTIVE || existing.status === AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE) {
      return { added: false, reopened: false, key, reason: 'ALREADY_COVERED' };
    }
    const changed = existing.evidence_fingerprint !== fingerprint;
    const sources = new Set([...(existing.sources || []), options.source || candidate.source].filter(Boolean));
    const reopenStatuses = existing.status === AMAZON_QUEUE_STATUSES.REJECTED
      || (existing.status === AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE && existing.awaiting_new_evidence === true);
    const shouldReopen = Boolean(changed && reopenStatuses);
    queue.items[key] = {
      ...existing,
      sources: [...sources],
      evidence_fingerprint: changed ? fingerprint : existing.evidence_fingerprint,
      evidence: changed ? { ...(candidate.evidence || {}), ...(existing.evidence || {}) } : existing.evidence,
      source_payload: changed ? { ...existing.source_payload, ...candidate } : existing.source_payload,
      reopened_at: changed ? now : existing.reopened_at || null,
      status: shouldReopen ? AMAZON_QUEUE_STATUSES.DISCOVERED : existing.status,
      awaiting_new_evidence: changed ? false : existing.awaiting_new_evidence === true,
      parked: changed ? false : existing.parked === true,
      attempts: shouldReopen ? 0 : existing.attempts,
      next_attempt_at: shouldReopen ? now : existing.next_attempt_at,
      updated_at: now
    };
    queue.updated_at = now;
    return { added: false, reopened: shouldReopen, key, reason: changed ? 'EVIDENCE_UPDATED' : 'DUPLICATE' };
  }

  queue.items[key] = {
    key,
    part_number: clean(candidate.part_number).replace(/[^0-9]/g, ''),
    asin: upper(candidate.asin),
    marketplace: clean(candidate.marketplace).toLowerCase(),
    status: AMAZON_QUEUE_STATUSES.DISCOVERED,
    sources: [options.source || candidate.source || 'UNKNOWN'].filter(Boolean),
    source_payload: candidate,
    evidence: candidate.evidence || {},
    evidence_fingerprint: fingerprint,
    last_evaluated_fingerprint: null,
    awaiting_new_evidence: false,
    attempts: 0,
    max_attempts: Number.isSafeInteger(candidate.max_attempts) ? candidate.max_attempts : DEFAULT_MAX_ATTEMPTS,
    next_attempt_at: now,
    parked: false,
    last_error: null,
    last_reasons: [],
    priority: Number(candidate.priority) || 0,
    first_seen_at: now,
    updated_at: now,
    history: [{ at: now, status: AMAZON_QUEUE_STATUSES.DISCOVERED, by: options.source || candidate.source || 'UNKNOWN' }]
  };
  queue.updated_at = now;
  return { added: true, reopened: false, key, reason: null };
}

function asPriorityBasis(queue, item, context) {
  const buyableParts = context.buyableParts instanceof Set ? context.buyableParts : null;
  const covered = buyableParts ? buyableParts.has(item.part_number) : null;
  const priorityParts = context.priorityParts instanceof Set ? context.priorityParts : null;
  let score = 0;
  // 0. Parts from the existing Phase 112 discovery work queue (zero-link stock).
  if (priorityParts && priorityParts.has(item.part_number)) score += 300;
  // 1. Parts without any direct buy link first (only when the live snapshot is known).
  if (covered === false) score += 2000;
  // 2. Strict status readiness priority: READY_FOR_ACTIVATION > TECHNICAL_MATCH_ACCEPTED > DISCOVERED > NEEDS_EVIDENCE.
  if (item.status === AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION) score += 1000;
  else if (item.status === AMAZON_QUEUE_STATUSES.TECHNICAL_MATCH_ACCEPTED) score += 500;
  else if (item.status === AMAZON_QUEUE_STATUSES.DISCOVERED) score += 250;
  // 3. GSC priority models.
  const models = Array.isArray(item.source_payload?.model_compatibility)
    ? item.source_payload.model_compatibility
    : (Array.isArray(context.modelCompatibility) ? context.modelCompatibility : []);
  const priorityModels = new Set(context.priorityModels || GSC_PRIORITY_MODELS);
  if (models.some(model => [...priorityModels].some(pm => String(model).toUpperCase().includes(pm.toUpperCase())))) score += 150;
  // 4. Candidates that already carry complete technical & shipping evidence.
  const payload = item.source_payload || {};
  if (payload.independent_evidence_url) score += 60;
  if (payload.delivery_status === 'SHIPS' || payload.ships_to_de === true || payload.ships_to_nl === true) score += 20;
  if (/^stihl$/i.test(String(payload.brand || '')) || /\b(?:stens|sägenspezi|saegenspezi|hipa|adefol|oregon|rotary|gartenwelt|proline|vhbw|mtanlo|haishine|shentian)\b/i.test(String(payload.brand || ''))) score += 20;
  // 5. Explicit source priority (SiteStripe intake by the owner goes first).
  score += Number(item.priority) || 0;
  return score;
}

/**
 * Pick the next candidate that may run now.
 *
 * @param {Object} queue
 * @param {Object} [options]
 * @param {number} [options.now]
 * @param {Set<string>} [options.buyableParts] live production snapshot; omit when unknown
 * @param {Set<string>} [options.priorityParts] Phase 112 discovery work queue
 * @param {number} [options.dailyLimit]
 * @param {boolean} [options.killSwitch]
 * @returns {{ item: Object|null, reason: string|null }}
 */
export function selectNextCandidate(queue, options = {}) {
  const nowMs = Number(options.now) || Date.now();
  if (options.killSwitch === true || queue.control?.killed === true) return { item: null, reason: 'KILL_SWITCH_ACTIVE' };
  if (queue.control?.paused === true) return { item: null, reason: 'PAUSED' };

  const day = utcDay(nowMs);
  if (queue.daily.date !== day) {
    queue.daily = { ...queue.daily, date: day, processed: 0, activated: 0 };
  }
  const limit = Number.isSafeInteger(options.dailyLimit) && options.dailyLimit >= 0
    ? options.dailyLimit
    : Number(queue.daily.limit) || DEFAULT_DAILY_LIMIT;
  if (queue.daily.processed >= limit) return { item: null, reason: 'DAILY_LIMIT_REACHED' };

  // Phase 133: compute the priority score once per runnable candidate instead
  // of on every comparison. Sorting 9k queued candidates used to rebuild the
  // GSC model Set and rescan models inside the comparator (~O(n log n) work).
  const readyActivationAllowed = options.productionActivationAllowed === true;
  const scored = [];
  for (const item of Object.values(queue.items)) {
    if (!RUNNABLE_STATUSES.has(item.status)) continue;
    if (item.parked === true) continue;
    const sameFingerprint = item.awaiting_new_evidence === true
      && item.evidence_fingerprint
      && item.evidence_fingerprint === item.last_evaluated_fingerprint;
    // A fully proven candidate stays parked while activation is disabled by
    // policy; once the owner enables activation it is runnable again without
    // needing new evidence. Without this, the daily limit is spent re-checking
    // proven candidates that cannot activate yet.
    if (sameFingerprint && !(readyActivationAllowed && item.status === AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION)) continue;
    if (item.status === AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE && item.attempts >= item.max_attempts) continue;
    const nextAt = Date.parse(item.next_attempt_at || '');
    if (Number.isFinite(nextAt) && nextAt > nowMs) continue;
    scored.push({
      item,
      score: asPriorityBasis(queue, item, options),
      seen: Date.parse(item.first_seen_at || '') || 0
    });
  }
  if (scored.length === 0) return { item: null, reason: 'NO_RUNNABLE_CANDIDATE' };

  scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    if (a.seen !== b.seen) return a.seen - b.seen;
    return a.item.key.localeCompare(b.item.key);
  });
  return { item: scored[0].item, reason: null };
}

/**
 * Backoff between attempts: 15 min, 30 min, 1 h, 2 h ... capped at 24 h.
 *
 * @param {number} attempts already finished attempts (>= 1)
 * @param {Object} [options]
 * @returns {number} epoch milliseconds
 */
export function nextAttemptAt(attempts, options = {}) {
  const base = Number(options.baseMs) || DEFAULT_BACKOFF_BASE_MS;
  const max = Number(options.maxMs) || DEFAULT_BACKOFF_MAX_MS;
  const nowMs = Number(options.now) || Date.now();
  const exponent = Math.max(0, Math.min(10, (Number(attempts) || 1) - 1));
  return nowMs + Math.min(base * (2 ** exponent), max);
}

/**
 * Record the outcome of one candidate. `ACTIVE` increments the daily and total
 * activation counters; every attempt counts toward the daily limit.
 *
 * @param {Object} queue
 * @param {string} key
 * @param {Object} result
 * @param {Object} [options]
 * @returns {Object} updated item
 */
const TRANSIENT_NEEDS_EVIDENCE_RE = /^(?:ACTIVATION_DISABLED|SOURCE_UNAVAILABLE|LOCK_|RATE_LIMIT|TIMEOUT|DAILY_LIMIT)/i;

export function recordCandidateResult(queue, key, result = {}, options = {}) {
  const nowMs = Number(options.now) || Date.now();
  const now = new Date(nowMs).toISOString();
  const item = queue.items[key];
  if (!item) return null;

  const previousStatus = item.status;
  const status = Object.values(AMAZON_QUEUE_STATUSES).includes(result.status)
    ? result.status
    : AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE;
  const attempts = (item.attempts || 0) + (status === AMAZON_QUEUE_STATUSES.ACTIVE || status === AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE ? 0 : 1);
  const reasonsList = Array.isArray(result.reasons) ? result.reasons.slice(0, 20) : [];
  const hasTransientReason = reasonsList.some(r => TRANSIENT_NEEDS_EVIDENCE_RE.test(String(r || '')));
  const activationDisabledByPolicy = status === AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION
    && reasonsList.some(r => /^ACTIVATION_DISABLED_BY_POLICY/i.test(String(r || '')));
  const awaitingNewEvidence = (status === AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE && !hasTransientReason)
    || activationDisabledByPolicy;

  queue.items[key] = {
    ...item,
    status,
    attempts,
    last_evaluated_fingerprint: item.evidence_fingerprint || null,
    awaiting_new_evidence: awaitingNewEvidence,
    last_error: result.error || null,
    last_reasons: reasonsList,
    // Wave 10C §8 — the rules version that produced this status. A status from
    // an older rule set is re-evaluated before it can ever activate.
    evidence_rules_version: result.rules_version || item.evidence_rules_version || null,
    last_evaluated_at: now,
    next_attempt_at: [
      AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE,
      AMAZON_QUEUE_STATUSES.DISCOVERED,
      AMAZON_QUEUE_STATUSES.TECHNICAL_MATCH_ACCEPTED,
      AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION
    ].includes(status)
      ? new Date(nextAttemptAt(attempts, options)).toISOString()
      : now,
    parked: status === AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE && attempts >= item.max_attempts,
    evidence: { ...(item.evidence || {}), ...(result.evidence || {}) },
    activation: result.activation || item.activation || null,
    updated_at: now,
    history: [...(item.history || []), { at: now, status, reasons: reasonsList.slice(0, 5), by: options.by || 'engine' }].slice(-25)
  };

  if (queue.daily.date !== utcDay(nowMs)) {
    queue.daily = { ...queue.daily, date: utcDay(nowMs), processed: 0, activated: 0 };
  }
  queue.daily.processed += 1;
  queue.totals.processed = (queue.totals.processed || 0) + 1;
  if (status === AMAZON_QUEUE_STATUSES.ACTIVE) {
    queue.daily.activated += 1;
    queue.totals.activated = (queue.totals.activated || 0) + 1;
    queue.activations = [...(queue.activations || []), {
      key,
      part_number: item.part_number,
      asin: item.asin,
      marketplace: item.marketplace,
      at: now,
      previous_status: previousStatus
    }].slice(-5000);
    queue.last_success_at = now;
  } else if (status === AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE) {
    queue.totals.needs_evidence = (queue.totals.needs_evidence || 0) + 1;
  } else if (status === AMAZON_QUEUE_STATUSES.REJECTED) {
    queue.totals.rejected = (queue.totals.rejected || 0) + 1;
  } else if (status === AMAZON_QUEUE_STATUSES.ALREADY_ACTIVE) {
    queue.totals.already_active = (queue.totals.already_active || 0) + 1;
  }
  queue.cursor = { last_key: key, last_selected_at: now };
  queue.updated_at = now;
  return queue.items[key];
}

/**
 * Record one finished processing cycle.
 *
 * Phase 113D — the cycle counter was never incremented, so `totals.cycles`
 * stayed at 0 while the scheduler ran. The engine calls this exactly once after
 * it holds the lock and has written its checkpoint:
 *
 *   - a rejected lock attempt is not a cycle by this worker and is not counted,
 *   - the count is persisted with the checkpoint, so a restart continues the
 *     sequence instead of repeating it,
 *   - historical numbers are never invented; the counter starts where the saved
 *     queue says it is.
 *
 * @param {Object} queue
 * @param {number} [now]
 * @param {Object} [details]
 * @param {string|null} [details.reason] why the cycle processed nothing
 * @param {string|null} [details.key] the candidate that was attempted
 * @returns {Object} the same queue
 */
export function recordCycleCompletion(queue, now = Date.now(), details = {}) {
  const at = new Date(Number(now) || Date.now()).toISOString();
  queue.totals = queue.totals && typeof queue.totals === 'object' ? queue.totals : {};
  queue.totals.cycles = (Number(queue.totals.cycles) || 0) + 1;
  queue.last_cycle_at = at;
  if (details.reason) queue.last_cycle_reason = String(details.reason);
  if (details.key) queue.last_cycle_key = String(details.key);
  queue.updated_at = at;
  return queue;
}

/** @param {Object} queue @param {string} [reason] @param {number} [now] */
export function pauseAmazonQueue(queue, reason = '', now = Date.now()) {
  const at = new Date(now).toISOString();
  queue.control = { ...queue.control, paused: true, paused_at: at, paused_reason: reason || null, updated_at: at };
  queue.updated_at = at;
  return queue;
}

/** @param {Object} queue @param {number} [now] */
export function resumeAmazonQueue(queue, now = Date.now()) {
  const at = new Date(now).toISOString();
  queue.control = { ...queue.control, paused: false, paused_at: null, paused_reason: null, updated_at: at };
  queue.updated_at = at;
  return queue;
}

/** @param {Object} queue @param {boolean} active @param {string} [reason] @param {number} [now] */
export function setAmazonQueueKillSwitch(queue, active, reason = '', now = Date.now()) {
  const at = new Date(now).toISOString();
  queue.control = {
    ...queue.control,
    killed: active === true,
    killed_reason: active === true ? (reason || 'OPERATOR_KILL_SWITCH') : null,
    updated_at: at
  };
  queue.updated_at = at;
  return queue;
}

/** @param {Object} queue @param {string} source @param {Object} status @param {number} [now] */
export function recordSourceStatus(queue, source, status = {}, now = Date.now()) {
  const at = new Date(now).toISOString();
  queue.source_status = {
    ...queue.source_status,
    [source]: {
      status: status.status || 'UNKNOWN',
      reason: status.reason || null,
      missing: Array.isArray(status.missing) ? status.missing : [],
      checked_at: at,
      last_success_at: status.status === 'READY' ? at : (queue.source_status?.[source]?.last_success_at || null)
    }
  };
  queue.updated_at = at;
  return queue;
}

function countByStatus(queue) {
  const counts = Object.fromEntries(Object.values(AMAZON_QUEUE_STATUSES).map(status => [status, 0]));
  for (const item of Object.values(queue.items)) {
    if (counts[item.status] === undefined) counts[item.status] = 0;
    counts[item.status] += 1;
  }
  return counts;
}

function collectBlockedReasonSummary(queue) {
  const counts = new Map();
  let awaitingNewEvidenceCount = 0;
  for (const item of Object.values(queue.items || {})) {
    if (!item || typeof item !== 'object') continue;
    if (item.awaiting_new_evidence === true) awaitingNewEvidenceCount += 1;
    if (![AMAZON_QUEUE_STATUSES.NEEDS_EVIDENCE, AMAZON_QUEUE_STATUSES.REJECTED, AMAZON_QUEUE_STATUSES.READY_FOR_ACTIVATION, AMAZON_QUEUE_STATUSES.SOURCE_UNAVAILABLE].includes(item.status)) {
      continue;
    }
    const reason = (Array.isArray(item.last_reasons) && item.last_reasons[0]) || item.status;
    counts.set(reason, (counts.get(reason) || 0) + 1);
  }
  const topReasons = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([reason, count]) => ({ reason, count }));
  return { awaitingNewEvidenceCount, topReasons };
}

/**
 * The operator overview. Measured numbers only; a value that cannot be
 * measured stays null.
 *
 * @param {Object} queue
 * @param {Object} [options]
 * @returns {Object}
 */
export function buildAmazonQueueStatus(queue, options = {}) {
  const nowMs = Number(options.now) || Date.now();
  const now = new Date(nowMs).toISOString();
  const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
  const today = utcDay(nowMs);
  const activations = Array.isArray(queue.activations) ? queue.activations : [];
  const activeToday = activations.filter(a => String(a.at || '').slice(0, 10) === today);
  const activeWeek = activations.filter(a => Date.parse(a.at || '') >= weekAgo);
  const counts = countByStatus(queue);
  const { awaitingNewEvidenceCount, topReasons } = collectBlockedReasonSummary(queue);
  const uniqueActivatedParts = new Set(activations.map(a => a.part_number)).size;
  const sourceErrors = Object.entries(queue.source_status || {})
    .filter(([, value]) => value && value.status !== 'READY')
    .map(([source, value]) => ({ source, status: value.status, reason: value.reason, checked_at: value.checked_at }));

  return {
    phase: '113',
    generated_at: now,
    queue_total: Object.keys(queue.items).length,
    statuses: counts,
    processed_today: queue.daily?.date === today ? queue.daily.processed : 0,
    new_active_today: activeToday.length,
    new_active_today_nl: activeToday.filter(a => a.marketplace === 'amazon.nl').length,
    new_active_today_de: activeToday.filter(a => a.marketplace === 'amazon.de').length,
    new_active_7d: activeWeek.length,
    new_unique_parts_with_buy_link: uniqueActivatedParts,
    needs_additional_evidence: counts.NEEDS_EVIDENCE + counts.TECHNICAL_MATCH_ACCEPTED,
    awaiting_new_evidence: awaitingNewEvidenceCount,
    top_blocked_reasons: topReasons,
    ready_for_activation: counts.READY_FOR_ACTIVATION,
    active_sources: Object.entries(queue.source_status || {})
      .filter(([, value]) => value && value.status === 'READY')
      .map(([source]) => source),
    source_errors: sourceErrors,
    last_successful_cycle: queue.last_success_at,
    last_cycle_at: queue.last_cycle_at,
    paused: queue.control?.paused === true,
    killed: queue.control?.killed === true,
    killed_reason: queue.control?.killed_reason || null,
    daily_limit: queue.daily?.limit ?? null,
    daily_processed: queue.daily?.processed ?? 0,
    daily_date: queue.daily?.date ?? null,
    tries_without_new_evidence: counts.NEEDS_EVIDENCE,
    totals: queue.totals || {},
    cursor: queue.cursor || null,
    production_activation_allowed: options.productionActivationAllowed === true
  };
}
