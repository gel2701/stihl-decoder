/**
 * src/affiliate/CommercialSearchQueues.js
 *
 * Wave 10G — Dynamic commercial search queues.
 *
 * Builds separate, dynamically refreshed queues from the current catalog,
 * active eBay/Amazon coverage, open evidence candidates and fitment metadata:
 *
 *   NO_BUY_LINK   parts without any confirmed NL or DE buy option
 *   NO_NL_LINK    parts with a DE buy option but no NL buy option
 *   NO_DE_LINK    parts with an NL buy option but no DE buy option
 *   CANDIDATE_MISSING_EVIDENCE  parts with OPEN candidates awaiting evidence
 *   EXTRA_OFFER   already buyable parts (both markets) eligible for extra offers
 *
 * Queues never relax a gate. They only decide which part to search next and in
 * which order. GSC priority models rank first, then maintenance and repair
 * sections, then parts with fewer existing offers.
 */

export const COMMERCIAL_QUEUE_NAMES = Object.freeze([
  'NO_BUY_LINK',
  'NO_NL_LINK',
  'NO_DE_LINK',
  'CANDIDATE_MISSING_EVIDENCE',
  'EXTRA_OFFER'
]);

export const COMMERCIAL_QUEUE_WEIGHTS = Object.freeze({
  seller_sweeps: 0.05,
  direct_de_verification: 0.05,
  NO_BUY_LINK: 0.50,
  NO_DE_LINK: 0.25,
  NO_NL_LINK: 0.05,
  CANDIDATE_MISSING_EVIDENCE: 0.05,
  EXTRA_OFFER: 0.05
});

// Wave 10L: the successful German gap route must never crowd out the search
// for parts without any buy link. When enough NO_BUY_LINK candidates are
// available, this share of the batch budget is reserved for that route.
export const NO_BUY_LINK_MINIMUM_SHARE = 0.40;
// A NO_BUY_LINK part is searched in both markets (NL + DE), so one part costs
// about two Browse calls. This converts the reserved share into a candidate
// requirement before the floor is applied.
export const NO_BUY_LINK_ESTIMATED_CALLS_PER_PART = 2;

export const DEFAULT_COVERAGE_COOLDOWN_DAYS = 3;

// Wave 10M: extra spelling rungs per marketplace are bounded so the 40%
// NO_BUY_LINK budget covers more distinct parts instead of one part endlessly.
export const NO_BUY_LINK_MAX_QUERIES_PER_MARKET = 2;
export const NO_BUY_LINK_MARKET_ORDER = Object.freeze(['DE', 'NL']);
export const SERIAL4_PRIORITY_RESERVE_SHARE = 0.12;
// Wave 10P: the reserve is defined on the 250-slot priority window and is
// spread over the first part of that window, so a measured NO_BUY_LINK budget
// actually reaches the reserved SERIAL-4 parts. The anchor makes the daily
// rotation deterministic; step 1 is the first run after the 26-12 baseline.
export const SERIAL4_PRIORITY_WINDOW_SIZE = 250;
export const SERIAL4_PRIORITY_SPREAD_FACTOR = 4;
export const SERIAL4_ROTATION_ANCHOR_UTC = '2026-12-26T00:00:00.000Z';
export function computeSerial4RotationStep(now = Date.now()) {
  const anchor = Date.parse(SERIAL4_ROTATION_ANCHOR_UTC);
  const dayMs = 24 * 60 * 60 * 1000;
  const t = Number(now);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, Math.floor((t - anchor) / dayMs));
}

// Names that identify maintenance or wear parts. Fitment section names alone
// miss parts such as "Onderhoudsset 36" or "Mes" that live in another section.
export const MAINTENANCE_WEAR_NAME_PATTERN = /\b(?:onderhouds?set|wartungsset|service\s?kit|revisieset|membraanset|carburateur-?revisieset|carburetor\s?kit|bougie|bougiekap|bougiestekker|spark\s?plug|zuendkerze|zündkerze|luchtfilter|luftfilter|air\s?filter|brandstoffilter|fuel\s?filter|benzinefilter|carburateur|vergaser|carburetor|membraan|diaphragm|startkoord|startseil|starthendel|startdeksel|handstarter|startmotor|starter|ketting|kette|chain|maaimes|mowing\s?blade|mes|zuiger|piston|cilinder|cylinder|zuigerveer|piston\s?ring|keerring|oil\s?seal|krukas|crankshaft|lagers?|bearing|koppeling|clutch|kettingwiel|sprocket|ontstekings|ignition|oliepomp|oil\s?pump|demper|muffler|brandstofslang|fuel\s?hose|slang|hose|pakking|gasket|klep|valve|veer|spring|tandwiel|filter)\b/i;

import { validateGtin } from './GtinValidator.js';

function modelKey(value) {
  return String(value || '').replace(/_/g, ' ').trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * @param {string|Object} value part name or catalog part object
 * @returns {boolean} true for maintenance or wear part names
 */
export function isMaintenanceOrWearName(value) {
  if (value && typeof value === 'object') {
    const text = [value.part_name, value.part_name_normalized, value.part_name_de, value.part_name_raw]
      .filter(Boolean)
      .join(' ');
    return MAINTENANCE_WEAR_NAME_PATTERN.test(text);
  }
  return MAINTENANCE_WEAR_NAME_PATTERN.test(String(value || ''));
}

function normalizeQueryText(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function validGtinDigits(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!/^\d{8}$|^\d{12,14}$/.test(digits)) return null;
  try {
    return validateGtin(digits).valid === true ? digits : null;
  } catch {
    return null;
  }
}

/**
 * Wave 10M — planned, non-repeating search queries for a part without any buy
 * link. The plan uses existing evidence first (untried spellings from an earlier
 * checkpoint, proven supersession numbers, a valid GTIN from a stored open
 * candidate), then spelling variants and catalog names (NL/DE/EN). Queries that
 * were already tried for the same marketplace are filtered out, so a fruitless
 * query is not repeated without a demonstrably different strategy.
 *
 * @param {Object} input
 * @param {string} input.partNumber 11-digit part number
 * @param {Object} [input.meta] part metadata from the commercial queue
 * @param {'DE'|'NL'} [input.market]
 * @param {Object|null} [input.history] search_history entry for this queue part
 * @param {number} [input.now]
 * @param {number} [input.maxQueries]
 * @returns {Array<{query: string, strategy: string}>}
 */
export function buildNoBuyLinkQueryPlan({
  partNumber,
  meta = {},
  market = 'DE',
  history = null,
  now = Date.now(),
  maxQueries = NO_BUY_LINK_MAX_QUERIES_PER_MARKET
} = {}) {
  const pn = String(partNumber || '').replace(/[^0-9]/g, '');
  if (!/^\d{11}$/.test(pn)) return [];
  const side = String(market || 'DE').toUpperCase() === 'NL' ? 'NL' : 'DE';
  const formatted = `${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)}`;
  const dashed = `${pn.slice(0, 4)}-${pn.slice(4, 7)}-${pn.slice(7)}`;
  const checkpoint = meta.gsc_checkpoint && typeof meta.gsc_checkpoint === 'object' ? meta.gsc_checkpoint : {};
  const attempts = Array.isArray(history?.query_attempts) ? history.query_attempts : [];
  const attempted = new Set();
  for (const attempt of attempts) {
    if (!attempt || !attempt.query) continue;
    const attemptMarket = String(attempt.market || '').toUpperCase();
    if (attemptMarket && attemptMarket !== side) continue;
    attempted.add(normalizeQueryText(attempt.query));
  }
  const legacyHistory = Boolean(history && typeof history === 'object' && !Array.isArray(history.query_attempts) && Object.keys(history).length > 0);
  if (legacyHistory) attempted.add(normalizeQueryText(formatted));
  if (checkpoint.complete === true && Array.isArray(checkpoint.plans)) {
    for (const query of checkpoint.plans) attempted.add(normalizeQueryText(query));
  }

  const candidates = [];
  const seen = new Set();
  const add = (query, strategy) => {
    const clean = String(query || '').trim().replace(/\s+/g, ' ');
    const key = normalizeQueryText(clean);
    if (!clean || seen.has(key)) return;
    seen.add(key);
    candidates.push({ query: clean, strategy });
  };

  if (Array.isArray(checkpoint.untried_queries)) {
    for (const query of checkpoint.untried_queries) add(query, 'checkpoint-untried');
  }
  for (const rawTarget of (Array.isArray(meta.supersession_targets) ? meta.supersession_targets : [])) {
    const target = String(rawTarget || '').replace(/[^0-9]/g, '');
    if (!/^\d{11}$/.test(target) || target === pn) continue;
    add(`${target.slice(0, 4)} ${target.slice(4, 7)} ${target.slice(7)}`, 'supersession');
    add(target, 'supersession-compact');
  }
  for (const rawGtin of (Array.isArray(meta.open_candidate_gtins) ? meta.open_candidate_gtins : [])) {
    const gtin = validGtinDigits(rawGtin);
    if (gtin) add(gtin, 'gtin');
  }
  add(formatted, 'formatted');
  add(pn, 'compact');
  add(`STIHL ${pn}`, 'stihl-compact');
  add(dashed, 'dashed');
  const name = side === 'DE'
    ? (meta.part_name_de || meta.part_name || meta.part_name_normalized || '')
    : (meta.part_name_nl || meta.part_name_normalized || meta.part_name || meta.part_name_de || '');
  const words = String(name || '')
    .replace(/[^0-9A-Za-z\u00C0-\u017F]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .join(' ');
  if (words) add(`${words} ${pn}`, 'title-words');
  if (side === 'NL' && words) {
    add(`STIHL ${words.split(' ').slice(0, 2).join(' ')} ${formatted}`, 'nl-targeted-name');
  }
  for (const altName of (Array.isArray(meta.alt_names) ? meta.alt_names : [])) {
    const altClean = String(altName || '').replace(/[^0-9A-Za-z\u00C0-\u017F]+/g, ' ').trim();
    if (altClean) add(`STIHL ${altClean} ${formatted}`, 'alt-name');
  }

  // Never repeat an attempted spelling for the same marketplace, even after
  // the cooldown. A part only returns when a new strategy exists (for example
  // a new GTIN candidate, a proven supersession or a fresh checkpoint query).
  const available = candidates.filter(entry => !attempted.has(normalizeQueryText(entry.query)));
  const cap = Math.max(1, Math.min(8, Math.floor(Number(maxQueries) || NO_BUY_LINK_MAX_QUERIES_PER_MARKET)));
  return available.slice(0, cap);
}

/**
 * Wave 10Y — proven Wave 10X `de1` strategy: one exact formatted part-number
 * query on EBAY_DE with deliveryCountry DE. It is the primary route on the
 * first visit of a part without any buy link. A part with prior attempts
 * continues with the remaining planned spelling variants.
 */
export function noBuyLinkDe1Query(partNumber) {
  const pn = String(partNumber || '').replace(/[^0-9]/g, '');
  if (!/^\d{11}$/.test(pn)) return null;
  return `${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)}`;
}

export function isNoBuyLinkDe1PrimaryVisit(history = null) {
  const priorQueries = Array.isArray(history?.query_attempts) ? history.query_attempts.length : 0;
  return priorQueries === 0 && !(Number(history?.attempts) > 0);
}

export function buildNoBuyLinkDe1Plan({ partNumber, history = null } = {}) {
  if (!isNoBuyLinkDe1PrimaryVisit(history)) return [];
  const query = noBuyLinkDe1Query(partNumber);
  return query ? [{ query, strategy: 'formatted' }] : [];
}

/**
 * Wave 11A: detects whether the exact DE formatted `de1` query was already
 * attempted for a part. Used to avoid repeating the same paid query across
 * the daily run and the supplementary autonomous batch in one quota window.
 */
export function historyHasDe1Attempt(history = null, partNumber) {
  const expected = noBuyLinkDe1Query(partNumber);
  if (!expected) return false;
  const attempts = Array.isArray(history?.query_attempts) ? history.query_attempts : [];
  return attempts.some(attempt => String(attempt?.market || '').toUpperCase() === 'DE'
    && String(attempt?.query || '').replace(/\s+/g, ' ').trim() === expected);
}

function normalizeSet(value) {
  if (value instanceof Set) return value;
  if (Array.isArray(value)) return new Set(value);
  return new Set();
}

function timestampMs(value) {
  if (!value) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

export function isCoverageFresh(value, {
  now = Date.now(),
  cooldownDays = DEFAULT_COVERAGE_COOLDOWN_DAYS
} = {}) {
  const at = timestampMs(value);
  if (at === null) return false;
  const maxAgeMs = Math.max(0, Number(cooldownDays) || 0) * 24 * 60 * 60 * 1000;
  return (now - at) <= maxAgeMs;
}

/**
 * Computes a deterministic priority tuple for a part.
 * Lower tuple sorts first.
 */
export function commercialPartRank(part, meta = {}) {
  const gscTier = Number(meta.gsc_tier);
  const hasGsc = Number.isFinite(gscTier) && gscTier > 0;
  const sections = Array.isArray(meta.sections)
    ? meta.sections
    : (meta.sections instanceof Set ? [...meta.sections] : []);
  const nameText = meta.part_names || [meta.part_name, meta.part_name_normalized, meta.part_name_de, meta.part_name_raw]
    .filter(Boolean)
    .join(' ');
  const maintenanceName = meta.maintenance_wear === true || isMaintenanceOrWearName(nameText);
  const isMaintenance = meta.maintenance === true || meta.maintenance_proven_priority === true || maintenanceName || sections.some(s => /maintenance|service|filter|chain|lubric|oil/i.test(String(s)));
  const isRepair = meta.repair === true || sections.some(s => /repair|engine|piston|carburetor|ignition|clutch|starter|handle|housing/i.test(String(s)));
  const impressions = Math.max(0, Number(meta.gsc_impressions) || 0);
  const userDemand = Math.max(0, Number(meta.user_demand_score) || 0);
  const exactPartDemand = meta.gsc_exact_part === true || impressions > 0 || userDemand > 0;
  // Owner priority order (Wave 10M): measured demand for the part without any
  // buy link first, then maintenance/wear first links, then GSC model reach.
  const demandTier = exactPartDemand ? 0 : (isMaintenance ? 1 : (hasGsc ? 2 : 3));
  const serial4Priority = meta.serial4_verified_priority === true;
  const maintenanceProven = meta.maintenance_proven_priority === true;
  const workstockRank = Number(meta.gsc_workstock_rank);
  return {
    demand_tier: demandTier,
    impressions: -impressions,
    user_demand: -userDemand,
    serial4_rank: serial4Priority ? 0 : 1,
    maintenance_proven_rank: maintenanceProven ? 0 : 1,
    maintenance_rank: isMaintenance ? 0 : 1,
    workstock_rank: Number.isFinite(workstockRank) && workstockRank > 0 ? workstockRank : 999999,
    gsc: hasGsc ? 0 : 1,
    gsc_tier: hasGsc ? gscTier : 99,
    section: isMaintenance ? 0 : (isRepair ? 1 : 2),
    models: Array.isArray(meta.models) ? meta.models.length : 0,
    part_number: String(part || '')
  };
}

function compareRank(a, b) {
  return (a.rank.demand_tier - b.rank.demand_tier)
    || (a.rank.impressions - b.rank.impressions)
    || (a.rank.user_demand - b.rank.user_demand)
    || (a.rank.serial4_rank - b.rank.serial4_rank)
    || (a.rank.maintenance_proven_rank - b.rank.maintenance_proven_rank)
    || (a.rank.maintenance_rank - b.rank.maintenance_rank)
    || (a.rank.workstock_rank - b.rank.workstock_rank)
    || (a.rank.gsc - b.rank.gsc)
    || (a.rank.gsc_tier - b.rank.gsc_tier)
    || (a.rank.section - b.rank.section)
    || (a.rank.models - b.rank.models)
    || ((a.search_attempts || 0) - (b.search_attempts || 0))
    || a.rank.part_number.localeCompare(b.rank.part_number);
}

function infoForPart(pn, partMeta) {
  const meta = partMeta instanceof Map ? (partMeta.get(pn) || {}) : (partMeta?.[pn] || {});
  return {
    models: Array.isArray(meta.models) ? meta.models : (meta.models instanceof Set ? [...meta.models] : []),
    sections: Array.isArray(meta.sections) ? meta.sections : (meta.sections instanceof Set ? [...meta.sections] : []),
    gsc_models: Array.isArray(meta.gsc_models) ? meta.gsc_models : [],
    gsc_tier: Number(meta.gsc_tier) || 0,
    gsc_impressions: Math.max(0, Number(meta.gsc_impressions) || 0),
    gsc_clicks: Math.max(0, Number(meta.gsc_clicks) || 0),
    gsc_workstock_rank: Number(meta.gsc_workstock_rank) || 0,
    gsc_exact_part: meta.gsc_exact_part === true,
    gsc_checkpoint: meta.gsc_checkpoint || null,
    untried_queries: Array.isArray(meta.untried_queries) ? meta.untried_queries : [],
    user_demand_score: Math.max(0, Number(meta.user_demand_score) || 0),
    maintenance: meta.maintenance === true || meta.maintenance_proven_priority === true,
    maintenance_wear: meta.maintenance_wear === true || isMaintenanceOrWearName(meta.part_names || [meta.part_name, meta.part_name_normalized, meta.part_name_de, meta.part_name_raw].filter(Boolean).join(' ')),
    repair: meta.repair === true,
    part_names: meta.part_names || '',
    part_name: meta.part_name || '',
    part_name_normalized: meta.part_name_normalized || '',
    part_name_de: meta.part_name_de || '',
    open_candidate_count: Math.max(0, Number(meta.open_candidate_count) || 0),
    open_candidate_gtins: Array.isArray(meta.open_candidate_gtins) ? meta.open_candidate_gtins : [],
    supersession_targets: Array.isArray(meta.supersession_targets) ? meta.supersession_targets : [],
    kb_records: Math.max(0, Number(meta.kb_records) || 0),
    serial4_verified_priority: meta.serial4_verified_priority === true,
    maintenance_proven_priority: meta.maintenance_proven_priority === true,
    maintenance_item_keys: Array.isArray(meta.maintenance_item_keys) ? meta.maintenance_item_keys : []
  };
}

function queueMetaFields(meta) {
  return {
    gsc_impressions: Math.max(0, Number(meta.gsc_impressions) || 0),
    gsc_clicks: Math.max(0, Number(meta.gsc_clicks) || 0),
    gsc_workstock_rank: Number(meta.gsc_workstock_rank) || 0,
    gsc_exact_part: meta.gsc_exact_part === true,
    gsc_checkpoint: meta.gsc_checkpoint || null,
    untried_queries: Array.isArray(meta.untried_queries) ? meta.untried_queries : [],
    user_demand_score: Math.max(0, Number(meta.user_demand_score) || 0),
    maintenance_wear: meta.maintenance_wear === true || isMaintenanceOrWearName(meta.part_names || [meta.part_name, meta.part_name_normalized, meta.part_name_de].filter(Boolean).join(' ')),
    part_names: meta.part_names || '',
    part_name: meta.part_name || '',
    part_name_normalized: meta.part_name_normalized || '',
    part_name_de: meta.part_name_de || '',
    open_candidate_count: Math.max(0, Number(meta.open_candidate_count) || 0),
    open_candidate_gtins: Array.isArray(meta.open_candidate_gtins) ? meta.open_candidate_gtins : [],
    supersession_targets: Array.isArray(meta.supersession_targets) ? meta.supersession_targets : [],
    kb_records: Math.max(0, Number(meta.kb_records) || 0),
    serial4_verified_priority: meta.serial4_verified_priority === true,
    maintenance_proven_priority: meta.maintenance_proven_priority === true,
    maintenance_item_keys: Array.isArray(meta.maintenance_item_keys) ? meta.maintenance_item_keys : []
  };
}

/**
 * Wave 10N/10P — Reserves a bounded share (default 12%) of the 250-slot
 * priority window for confirmed SERIAL-4 priority parts without displacing
 * the top 88% of GSC/demand/maintenance priorities or increasing total API
 * budget. Wave 10P rotates the reserved pool across runs and spreads the
 * reserved slots over the reachable front of the window, so different
 * priority parts get a turn and the fixed reserve no longer sits unreachable
 * at the end of a longer in-memory queue.
 *
 * @param {Array<Object>} sortedList
 * @param {number} limit
 * @param {number} [share]
 * @param {Object} [options]
 * @param {number} [options.rotationStep] deterministic run/day counter
 */
export function interleaveSerial4PriorityQueue(sortedList, limit, share = SERIAL4_PRIORITY_RESERVE_SHARE, options = {}) {
  const list = Array.isArray(sortedList) ? sortedList : [];
  const numericLimit = Number(limit);
  if (!Number.isFinite(numericLimit) || numericLimit <= 0) return list;
  const effectiveLimit = Math.max(0, Math.floor(numericLimit));
  if (list.length <= effectiveLimit && list.every((e) => e?.serial4_verified_priority !== true)) {
    return list.slice(0, effectiveLimit);
  }
  const priorityWindow = Math.min(effectiveLimit, SERIAL4_PRIORITY_WINDOW_SIZE);
  const maxReserve = Math.max(0, Math.min(
    priorityWindow,
    Math.floor(priorityWindow * Math.max(0, Math.min(0.5, Number(share) || 0)))
  ));
  const serial4All = list.filter((e) => e?.serial4_verified_priority === true);
  const nonSerial4 = list.filter((e) => e?.serial4_verified_priority !== true);
  if (maxReserve === 0 || serial4All.length === 0) return list.slice(0, effectiveLimit);

  const reserveCount = Math.min(maxReserve, serial4All.length);
  const baseSlots = priorityWindow - reserveCount;
  const baseHead = nonSerial4.slice(0, baseSlots);
  const rotationStepRaw = Number(options?.rotationStep);
  const rotationStep = Number.isFinite(rotationStepRaw) ? Math.max(0, Math.floor(rotationStepRaw)) : 0;
  const start = serial4All.length > 0 ? (rotationStep * reserveCount) % serial4All.length : 0;
  const serial4Reserve = [];
  for (let i = 0; i < serial4All.length && serial4Reserve.length < reserveCount; i += 1) {
    serial4Reserve.push(serial4All[(start + i) % serial4All.length]);
  }

  // Spread the reserved slots over the front of the priority window so the
  // measured budget reaches them. All top baseHead (88%) items remain inside
  // the 250-slot window; only their relative positions shift.
  const spreadWindow = Math.min(
    priorityWindow,
    Math.max(reserveCount, reserveCount * SERIAL4_PRIORITY_SPREAD_FACTOR)
  );
  const reservePositions = new Set();
  for (let j = 0; j < reserveCount; j += 1) {
    let pos = Math.floor(((j + 0.5) * spreadWindow) / reserveCount);
    while (reservePositions.has(pos) && pos < spreadWindow - 1) pos += 1;
    while (reservePositions.has(pos) && pos > 0) pos -= 1;
    reservePositions.add(pos);
  }
  const windowEntries = [];
  let baseIndex = 0;
  let reserveIndex = 0;
  for (let pos = 0; pos < priorityWindow; pos += 1) {
    if (reservePositions.has(pos) && reserveIndex < serial4Reserve.length) {
      windowEntries.push(serial4Reserve[reserveIndex]);
      reserveIndex += 1;
    } else if (baseIndex < baseHead.length) {
      windowEntries.push(baseHead[baseIndex]);
      baseIndex += 1;
    } else {
      break;
    }
  }
  while (windowEntries.length < priorityWindow && reserveIndex < serial4Reserve.length) {
    windowEntries.push(serial4Reserve[reserveIndex]);
    reserveIndex += 1;
  }
  while (windowEntries.length < priorityWindow && baseIndex < nonSerial4.length) {
    windowEntries.push(nonSerial4[baseIndex]);
    baseIndex += 1;
  }
  const result = windowEntries.slice(0, priorityWindow);
  if (effectiveLimit > priorityWindow) {
    // Continue with the remaining non-SERIAL-4 ranking behind the priority
    // window; the total queue capacity and API budget do not change.
    const nextStart = nonSerial4.indexOf(baseHead[baseHead.length - 1]) + 1;
    const tailStart = baseIndex > 0 ? Math.max(baseIndex, nextStart) : 0;
    for (let i = tailStart; i < nonSerial4.length && result.length < effectiveLimit; i += 1) {
      result.push(nonSerial4[i]);
    }
  }
  return result;
}

/**
 * Builds all five commercial search queues from current state.
 *
 * @param {Object} input
 * @param {Iterable<string>} input.catalogPartNumbers
 * @param {Array<Object>} input.ebayOffers
 * @param {Array<Object>} input.amazonOffers
 * @param {Array<Object>} [input.candidateRecords] OPEN needs-evidence records
 * @param {Map<string,Object>|Object} [input.partMeta]
 * @param {Object} [input.coverage]
 * @param {Map<string,Iterable<string>>|Object<string,Iterable<string>>} [input.productionMarketsByPart]
 * @param {boolean} [input.productionCoverageReliable]
 * @param {number} [input.now]
 * @param {number} [input.cooldownDays]
 * @param {number} [input.limitPerQueue]
 */
export function buildCommercialSearchQueues({
  catalogPartNumbers = [],
  ebayOffers = [],
  amazonOffers = [],
  candidateRecords = [],
  partMeta = new Map(),
  coverage = {},
  productionMarketsByPart = null,
  productionCoverageReliable = null,
  serial4RotationStep = 0,
  now = Date.now(),
  cooldownDays = DEFAULT_COVERAGE_COOLDOWN_DAYS,
  limitPerQueue = 5000,
  priorityOrder = [],
  forceIncludeParts = [],
  forceDe1Parts = []
} = {}) {
  const cooldown = {
    NO_DE_LINK: coverage?.covered_de_parts || {},
    NO_NL_LINK: coverage?.covered_nl_parts || {},
    NO_BUY_LINK: coverage?.covered_nl_parts || {},
    EXTRA_OFFER: coverage?.covered_extra_parts || {},
    CANDIDATE_MISSING_EVIDENCE: coverage?.covered_candidate_parts || {}
  };
  const searchHistory = coverage?.search_history || {};

  const normalizePart = (value) => String(value || '').replace(/[^0-9A-Za-z]/g, '');
  const priorityList = [...new Set((Array.isArray(priorityOrder) ? priorityOrder : []).map(normalizePart).filter(pn => pn.length === 11))];
  const priorityRank = new Map(priorityList.map((pn, index) => [pn, index]));
  const forceIncludeSet = new Set((Array.isArray(forceIncludeParts) ? forceIncludeParts : []).map(normalizePart).filter(pn => pn.length === 11));
  const forceDe1Set = new Set((Array.isArray(forceDe1Parts) ? forceDe1Parts : []).map(normalizePart).filter(pn => pn.length === 11));

  const offerNlParts = new Set();
  const offerDeParts = new Set();
  const productionNlParts = new Set();
  const productionDeParts = new Set();
  const nlParts = new Set();
  const deParts = new Set();
  const activeOfferCountByPart = new Map();

  const collectOffer = (offer, { amazon = false } = {}) => {
    if (!offer || offer.status !== 'ACTIVE') return;
    const pn = normalizePart(offer.part_number);
    if (!pn) return;
    activeOfferCountByPart.set(pn, (activeOfferCountByPart.get(pn) || 0) + 1);
    const mkt = String(offer.marketplace || '').toUpperCase();
    const nlOk = amazon
      ? (offer.ships_to_nl === true || offer.nl_confirmed === true || String(offer.shipping_status || '').toUpperCase().includes('NL'))
      : (offer.ships_to_nl === true || offer.nl_confirmed === true);
    const deOk = amazon
      ? (mkt === 'AMAZON.DE' && (offer.ships_to_de === true || offer.ships_to_de_confirmed === true || String(offer.shipping_status_de || '').toUpperCase().includes('CONFIRMED')))
      : (offer.ships_to_de === true || offer.shipping_status_de === 'SHIPS_TO_DE_CONFIRMED' || String(offer.shipping_status_de || '').toUpperCase().includes('CONFIRMED'));
    if (nlOk) offerNlParts.add(pn);
    if (deOk) offerDeParts.add(pn);
  };

  for (const offer of (Array.isArray(ebayOffers) ? ebayOffers : [])) collectOffer(offer);
  for (const offer of (Array.isArray(amazonOffers) ? amazonOffers : [])) collectOffer(offer, { amazon: true });

  // Wave 10H: production coverage (including runtime offers from both affiliate
  // providers) is authoritative for queue classification. A part that already
  // has a live NL/DE buy link is reclassified and never queried again as a gap.
  const suppliedProduction = productionMarketsByPart instanceof Map
    ? productionMarketsByPart
    : (productionMarketsByPart && typeof productionMarketsByPart === 'object'
        ? new Map(Object.entries(productionMarketsByPart))
        : new Map());
  const productionReliable = productionCoverageReliable === true
    || (productionCoverageReliable == null && suppliedProduction.size > 0);
  const productionMarketCounts = {};
  if (productionReliable) {
    for (const [rawPart, rawMarkets] of suppliedProduction.entries()) {
      const pn = normalizePart(rawPart);
      if (!pn) continue;
      const markets = Array.isArray(rawMarkets) || rawMarkets instanceof Set ? [...rawMarkets] : [];
      for (const rawMarket of markets) {
        const market = String(rawMarket || '').toLowerCase();
        if (!market) continue;
        productionMarketCounts[market] = (productionMarketCounts[market] || 0) + 1;
        if (market.endsWith('.nl') || market === 'nl') productionNlParts.add(pn);
        if (market.endsWith('.de') || market === 'de') productionDeParts.add(pn);
      }
    }
  }
  for (const pn of offerNlParts) nlParts.add(pn);
  for (const pn of offerDeParts) deParts.add(pn);
  for (const pn of productionNlParts) nlParts.add(pn);
  for (const pn of productionDeParts) deParts.add(pn);

  const candidateByPart = new Map();
  for (const record of (Array.isArray(candidateRecords) ? candidateRecords : [])) {
    if (!record) continue;
    const pn = normalizePart(record.part_number);
    if (!pn) continue;
    if (!candidateByPart.has(pn)) candidateByPart.set(pn, []);
    candidateByPart.get(pn).push(record);
  }

  const catalog = new Set();
  for (const value of catalogPartNumbers) {
    const pn = normalizePart(value);
    if (pn) catalog.add(pn);
  }
  for (const pn of nlParts) catalog.add(pn);
  for (const pn of deParts) catalog.add(pn);
  for (const pn of productionNlParts) catalog.add(pn);
  for (const pn of productionDeParts) catalog.add(pn);
  for (const pn of candidateByPart.keys()) catalog.add(pn);
  for (const pn of priorityList) catalog.add(pn);
  for (const pn of forceIncludeSet) catalog.add(pn);
  for (const pn of forceDe1Set) catalog.add(pn);

  const queues = Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [name, []]));
  const skippedByCooldown = Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [name, 0]));
  const skippedExhaustedByQueryPlan = Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [name, 0]));
  const totals = Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [name, 0]));

  const push = (queueName, pn) => {
    const meta = infoForPart(pn, partMeta);
    const history = searchHistory?.[queueName]?.[pn] || null;
    // Wave 10M: a NO_BUY_LINK part whose query variants are exhausted for both
    // markets must not permanently occupy a queue slot before truncation.
    if (queueName === 'NO_BUY_LINK'
      && !forceIncludeSet.has(pn)
      && Array.isArray(history?.query_attempts)
      && history.query_attempts.length > 0) {
      const hasUnusedPlan = NO_BUY_LINK_MARKET_ORDER.some(market =>
        buildNoBuyLinkQueryPlan({ partNumber: pn, meta, market, history }).length > 0);
      if (!hasUnusedPlan) {
        skippedExhaustedByQueryPlan.NO_BUY_LINK += 1;
        return;
      }
    }
    const entry = {
      part_number: pn,
      rank: commercialPartRank(pn, meta),
      gsc_tier: meta.gsc_tier || 0,
      gsc_models: meta.gsc_models,
      models: meta.models,
      sections: meta.sections,
      maintenance: meta.maintenance,
      repair: meta.repair,
      ...queueMetaFields(meta),
      active_offers: activeOfferCountByPart.get(pn) || 0,
      search_attempts: Number(history?.attempts) || 0,
      last_attempt_at: history?.last_attempt_at || null,
      last_success_at: history?.last_success_at || null,
      force_de1_primary: queueName === 'NO_BUY_LINK' && forceDe1Set.has(pn),
      ...(priorityRank.has(pn) ? { priority_order: priorityRank.get(pn) } : {})
    };
    totals[queueName] += 1;
    queues[queueName].push(entry);
  };

  const recentlyCovered = (queueName, pn) => {
    const history = searchHistory?.[queueName]?.[pn] || null;
    const nextEligible = timestampMs(history?.next_eligible_at);
    if (nextEligible !== null && nextEligible > now) return true;
    const historyAt = timestampMs(history?.last_attempt_at || history?.last_success_at || history?.last_searched_at);
    const legacyAt = timestampMs(cooldown[queueName]?.[pn]);
    const latest = Math.max(historyAt ?? -Infinity, legacyAt ?? -Infinity);
    if (latest === -Infinity) return false;
    return isCoverageFresh(latest, { now, cooldownDays });
  };

  for (const pn of catalog) {
    const hasNl = nlParts.has(pn);
    const hasDe = deParts.has(pn);
    if (!hasNl && !hasDe) {
      if (!forceIncludeSet.has(pn) && recentlyCovered('NO_BUY_LINK', pn)) skippedByCooldown.NO_BUY_LINK += 1;
      else push('NO_BUY_LINK', pn);
      continue;
    }
    if (hasDe && !hasNl) {
      if (recentlyCovered('NO_NL_LINK', pn)) skippedByCooldown.NO_NL_LINK += 1;
      else push('NO_NL_LINK', pn);
      continue;
    }
    if (hasNl && !hasDe) {
      if (recentlyCovered('NO_DE_LINK', pn)) skippedByCooldown.NO_DE_LINK += 1;
      else push('NO_DE_LINK', pn);
      continue;
    }
    // Both markets already buyable: extra offers only.
    if (recentlyCovered('EXTRA_OFFER', pn)) skippedByCooldown.EXTRA_OFFER += 1;
    else push('EXTRA_OFFER', pn);
  }

  for (const [pn, records] of candidateByPart.entries()) {
    if (recentlyCovered('CANDIDATE_MISSING_EVIDENCE', pn)) {
      skippedByCooldown.CANDIDATE_MISSING_EVIDENCE += 1;
      continue;
    }
    const meta = infoForPart(pn, partMeta);
    const history = searchHistory?.CANDIDATE_MISSING_EVIDENCE?.[pn] || null;
    const entry = {
      part_number: pn,
      rank: commercialPartRank(pn, meta),
      gsc_tier: meta.gsc_tier || 0,
      gsc_models: meta.gsc_models,
      models: meta.models,
      sections: meta.sections,
      maintenance: meta.maintenance,
      repair: meta.repair,
      ...queueMetaFields(meta),
      active_offers: activeOfferCountByPart.get(pn) || 0,
      search_attempts: Number(history?.attempts) || 0,
      last_attempt_at: history?.last_attempt_at || null,
      last_success_at: history?.last_success_at || null,
      candidate_count: records.length,
      candidates: records.slice(0, 5).map(record => ({
        key: record.key || null,
        marketplace: record.marketplace || null,
        listing_id: record.listing_id || null,
        part_number: pn,
        blocking_reason: record.blocking_reason || null,
        reason_codes: Array.isArray(record.reason_codes) ? record.reason_codes : [],
        last_decision: record.recovery?.last_decision || null
      }))
    };
    totals.CANDIDATE_MISSING_EVIDENCE += 1;
    queues.CANDIDATE_MISSING_EVIDENCE.push(entry);
  }

  const promotePriority = (queueName, list) => {
    if (queueName !== 'NO_BUY_LINK' || priorityList.length === 0 || !Array.isArray(list) || list.length === 0) return list;
    const byPart = new Map(list.map(entry => [entry.part_number, entry]));
    const head = priorityList.map(pn => byPart.get(pn)).filter(Boolean);
    if (head.length === 0) return list;
    const headSet = new Set(head.map(entry => entry.part_number));
    return [...head, ...list.filter(entry => !headSet.has(entry.part_number))];
  };

  const queueLimit = Number.isFinite(Number(limitPerQueue)) ? Math.max(0, Math.floor(Number(limitPerQueue))) : null;
  for (const name of COMMERCIAL_QUEUE_NAMES) {
    queues[name].sort(compareRank);
    queues[name] = promotePriority(name, queues[name]);
    if (queueLimit !== null) {
      queues[name] = interleaveSerial4PriorityQueue(queues[name], queueLimit, SERIAL4_PRIORITY_RESERVE_SHARE, {
        rotationStep: serial4RotationStep
      });
      queues[name] = promotePriority(name, queues[name]);
    }
  }

  return {
    schema_version: 'commercial-search-queues-v1',
    generated_at: new Date(now).toISOString(),
    cooldown_days: cooldownDays,
    queue_totals: totals,
    skipped_recently_covered: skippedByCooldown,
    skipped_exhausted_by_query_plan: skippedExhaustedByQueryPlan,
    production_coverage: {
      reliable: productionReliable,
      nl_parts: productionNlParts.size,
      de_parts: productionDeParts.size,
      unique_parts: new Set([...productionNlParts, ...productionDeParts]).size,
      market_counts: productionMarketCounts
    },
    coverage_counts: {
      nl_buyable_parts: nlParts.size,
      de_buyable_parts: deParts.size,
      repo_offer_nl_parts: offerNlParts.size,
      repo_offer_de_parts: offerDeParts.size,
      production_coverage_reliable: productionReliable,
      production_nl_parts: productionNlParts.size,
      production_de_parts: productionDeParts.size,
      no_buy_link_parts: totals.NO_BUY_LINK + skippedByCooldown.NO_BUY_LINK,
      amazon_nl_parts: amazonOffers.filter(o => o?.status === 'ACTIVE' && (o.ships_to_nl === true || String(o.marketplace || '').toLowerCase() === 'amazon.nl')).length,
      candidate_parts: candidateByPart.size
    },
    queues
  };
}

export function summarizeQueues(queueDoc) {
  const summary = {};
  for (const name of COMMERCIAL_QUEUE_NAMES) {
    const list = queueDoc?.queues?.[name] || [];
    summary[name] = {
      queued: queueDoc?.queue_totals?.[name] ?? list.length,
      included: list.length,
      skipped_recently_covered: queueDoc?.skipped_recently_covered?.[name] ?? 0,
      gsc_priority_parts: list.filter(entry => entry.gsc_tier > 0).length,
      maintenance_parts: list.filter(entry => entry.maintenance === true).length,
      repair_parts: list.filter(entry => entry.repair === true).length,
      demand_parts: list.filter(entry => entry.gsc_exact_part === true || entry.gsc_impressions > 0 || entry.user_demand_score > 0).length,
      maintenance_wear_parts: list.filter(entry => entry.maintenance_wear === true).length,
      parts_with_open_candidates: list.filter(entry => entry.open_candidate_count > 0).length,
      parts_with_untried_queries: list.filter(entry => Array.isArray(entry.untried_queries) && entry.untried_queries.length > 0).length,
      top_parts: list.slice(0, 25).map(entry => entry.part_number)
    };
  }
  return summary;
}

/**
 * Wave 10G — Dynamic budget redistribution.
 * Each phase receives its weighted share, plus unused budget from earlier
 * phases. Unused calls are returned so later phases can use them.
 */
export function nextPhaseAllowance({
  totalBudget,
  weight,
  spent,
  carryBudget = 0
} = {}) {
  const total = Math.max(0, Math.floor(Number(totalBudget) || 0));
  const used = Math.max(0, Math.floor(Number(spent) || 0));
  const planned = Math.floor(total * Math.max(0, Number(weight) || 0));
  const carry = Math.max(0, Math.floor(Number(carryBudget) || 0));
  const remaining = Math.max(0, total - used);
  const allowance = Math.min(remaining, planned + carry);
  return {
    total_budget: total,
    planned_calls: planned,
    carry_in: carry,
    allowance_calls: allowance,
    phase_end_call_index: used + allowance
  };
}

export function settlePhaseBudget({ plannedCalls = 0, carryBudget = 0, usedCalls = 0 } = {}) {
  const planned = Math.max(0, Math.floor(Number(plannedCalls) || 0));
  const used = Math.max(0, Math.floor(Number(usedCalls) || 0));
  const carry = Math.max(0, Math.floor(Number(carryBudget) || 0));
  // The phase pool is planned + carry-in. Whatever was not used stays
  // available for later phases instead of being discarded.
  return Math.max(0, carry + planned - used);
}

/**
 * Wave 10H — yield-based route weights. Baseline weights are the prior; measured
 * route performance (new NL/DE buy links per Browse call) shifts budget toward
 * routes that actually render. A floor keeps every route explorable.
 */
/**
 * Projects normalised raw route weights onto a simplex with lower bounds.
 * Routes below their minimum are fixed at that minimum; the remaining share is
 * distributed proportionally over the unconstrained routes. This keeps the
 * measured yield ordering intact while a hard floor protects a route.
 */
function projectWeightsOntoMinimums(rawWeights, names, minimums) {
  const minFor = (name) => Math.max(0, Math.min(1, Number(minimums?.[name]) || 0));
  const rawFor = (name) => Math.max(0, Number(rawWeights?.[name]) || 0);
  const minSum = names.reduce((sum, name) => sum + minFor(name), 0);
  if (minSum >= 1) {
    return Object.fromEntries(names.map(name => [name, minFor(name) / (minSum || 1)]));
  }
  const fixed = new Map();
  let free = [...names];
  let remaining = 1;
  while (free.length > 0) {
    const freeSum = free.reduce((sum, name) => sum + rawFor(name), 0);
    const proposed = {};
    for (const name of free) {
      proposed[name] = freeSum > 0
        ? (rawFor(name) / freeSum) * remaining
        : remaining / free.length;
    }
    const below = free.filter(name => proposed[name] < minFor(name) - 1e-12);
    if (below.length === 0) {
      for (const name of free) fixed.set(name, proposed[name]);
      break;
    }
    for (const name of below) {
      fixed.set(name, minFor(name));
      remaining -= minFor(name);
    }
    free = free.filter(name => !fixed.has(name));
    if (remaining <= 0) {
      return Object.fromEntries(names.map(name => [name, minFor(name) / (minSum || 1)]));
    }
  }
  const total = names.reduce((sum, name) => sum + (fixed.get(name) || 0), 0) || 1;
  return Object.fromEntries(names.map(name => [name, (fixed.get(name) || 0) / total]));
}

export function computeMeasuredRouteWeights({
  baselineWeights = COMMERCIAL_QUEUE_WEIGHTS,
  routePerformance = {},
  priorCalls = 200,
  priorYield = 0.03,
  floor = 0.02,
  minimumRouteShares = {},
  availableCandidates = null,
  minimumShareCandidateRequirements = {}
} = {}) {
  const names = Object.keys(baselineWeights || {});
  const baselineSum = names.reduce((sum, name) => sum + Math.max(0, Number(baselineWeights[name]) || 0), 0);
  const normalizedBaseline = Object.fromEntries(names.map(name => [
    name,
    baselineSum > 0 ? Math.max(0, Number(baselineWeights[name]) || 0) / baselineSum : 1 / Math.max(1, names.length)
  ]));
  const prior = Math.max(1, Number(priorCalls) || 200);
  const baselineYield = Math.max(0.001, Number(priorYield) || 0.03);
  const minShare = Math.max(0, Math.min(0.5, Number(floor) || 0));
  const genericFloorActive = minShare > 0 && names.length * minShare < 1;
  const rawScores = {};
  const routeMetrics = {};
  let measuredRoutes = 0;
  for (const name of names) {
    const base = normalizedBaseline[name];
    const record = routePerformance?.[name] || {};
    const calls = Math.max(0, Number(record.calls) || 0);
    const firstNl = Math.max(0, Number(record.first_nl_links) || 0);
    const firstDe = Math.max(0, Number(record.first_de_links) || 0);
    const newLinks = firstNl + firstDe;
    if (calls > 0) measuredRoutes += 1;
    const smoothedYield = (newLinks + baselineYield * prior) / (calls + prior);
    const relativeYield = smoothedYield / baselineYield;
    // A route with equal smoothed yield keeps its baseline share; measured
    // outperformance scales the share up and underperformance scales it down.
    rawScores[name] = base * relativeYield;
    routeMetrics[name] = {
      calls,
      first_nl_links: firstNl,
      first_de_links: firstDe,
      new_buy_links: newLinks,
      measured_yield: calls > 0 ? Number((newLinks / calls).toFixed(4)) : null,
      smoothed_yield: Number(smoothedYield.toFixed(6)),
      relative_yield_vs_prior: Number(relativeYield.toFixed(4)),
      baseline_weight: Number(base.toFixed(4))
    };
  }
  const rawSum = Object.values(rawScores).reduce((sum, value) => sum + value, 0);
  const rawWeights = {};
  for (const name of names) rawWeights[name] = rawSum > 0 ? rawScores[name] / rawSum : normalizedBaseline[name];

  const minimums = {};
  const candidateRequirements = {};
  for (const name of names) {
    let minimum = genericFloorActive ? minShare : 0;
    const specificRaw = Number(minimumRouteShares?.[name]);
    if (Number.isFinite(specificRaw) && specificRaw > 0) {
      const specific = Math.min(1, specificRaw);
      const requiredRaw = Number(minimumShareCandidateRequirements?.[name]);
      const required = Number.isFinite(requiredRaw) && requiredRaw > 0 ? requiredRaw : null;
      const availabilityGiven = Boolean(availableCandidates)
        && typeof availableCandidates === 'object'
        && Object.prototype.hasOwnProperty.call(availableCandidates, name);
      const availableRaw = availabilityGiven ? Number(availableCandidates[name]) : null;
      const enoughCandidates = !availabilityGiven
        ? true
        : (Number.isFinite(availableRaw) && (required === null ? availableRaw > 0 : availableRaw >= required));
      candidateRequirements[name] = {
        minimum_share: Number(specific.toFixed(4)),
        available_candidates: Number.isFinite(availableRaw) ? availableRaw : null,
        required_candidates: required,
        applied: enoughCandidates
      };
      if (enoughCandidates) minimum = Math.max(minimum, specific);
    }
    minimums[name] = minimum;
  }

  let weights = projectWeightsOntoMinimums(rawWeights, names, minimums);
  weights = Object.fromEntries(names.map(name => [name, Number(weights[name].toFixed(6))]));
  const roundedSum = Object.values(weights).reduce((sum, value) => sum + value, 0);
  if (names.length > 0 && Math.abs(roundedSum - 1) > 1e-6) {
    const adjust = names.reduce((best, name) => {
      const slack = (weights[name] ?? 0) - (minimums[name] ?? 0);
      const bestSlack = (weights[best] ?? 0) - (minimums[best] ?? 0);
      return slack > bestSlack ? name : best;
    }, names[0]);
    weights[adjust] = Number((weights[adjust] + (1 - roundedSum)).toFixed(6));
  }
  return {
    source: measuredRoutes > 0 ? 'MEASURED_WITH_PRIOR' : 'BASELINE_PRIOR',
    measured_routes: measuredRoutes,
    prior_calls: prior,
    prior_yield: baselineYield,
    floor: minShare,
    minimum_route_shares: Object.fromEntries(names.map(name => [name, Number((minimums[name] || 0).toFixed(4))])),
    candidate_requirements: candidateRequirements,
    baseline_weights: normalizedBaseline,
    weights,
    route_metrics: routeMetrics
  };
}

export function orderRoutesByMeasuredYield(routes = [], weights = {}, baselineOrder = []) {
  const orderIndex = new Map((Array.isArray(baselineOrder) ? baselineOrder : routes).map((name, index) => [name, index]));
  return [...routes].sort((a, b) => {
    const diff = (Number(weights?.[b]) || 0) - (Number(weights?.[a]) || 0);
    if (diff !== 0) return diff;
    return (orderIndex.get(a) ?? 999) - (orderIndex.get(b) ?? 999);
  });
}

export function accumulateRoutePerformance({
  previous = {},
  runMetrics = {},
  now = Date.now()
} = {}) {
  const next = { ...(previous || {}) };
  const at = new Date(now).toISOString();
  for (const [name, raw] of Object.entries(runMetrics || {})) {
    if (!raw || typeof raw !== 'object') continue;
    const prev = previous?.[name] || {};
    const calls = Math.max(0, Number(raw.calls) || 0);
    const firstNl = Math.max(0, Number(raw.first_nl_links) || 0);
    const firstDe = Math.max(0, Number(raw.first_de_links) || 0);
    const totalCalls = Math.max(0, Number(prev.calls) || 0) + calls;
    const totalNl = Math.max(0, Number(prev.first_nl_links) || 0) + firstNl;
    const totalDe = Math.max(0, Number(prev.first_de_links) || 0) + firstDe;
    const newLinks = totalNl + totalDe;
    next[name] = {
      runs: Math.max(0, Number(prev.runs) || 0) + 1,
      calls: totalCalls,
      parts_attempted: Math.max(0, Number(prev.parts_attempted) || 0) + Math.max(0, Number(raw.parts_attempted) || 0),
      activated_offers: Math.max(0, Number(prev.activated_offers) || 0) + Math.max(0, Number(raw.activated_offers) || 0),
      first_nl_links: totalNl,
      first_de_links: totalDe,
      first_any_links: Math.max(0, Number(prev.first_any_links) || 0) + Math.max(0, Number(raw.first_any_links) || 0),
      measured_yield: totalCalls > 0 ? Number((newLinks / totalCalls).toFixed(4)) : null,
      last_run_at: at,
      last_run: {
        calls,
        parts_attempted: Math.max(0, Number(raw.parts_attempted) || 0),
        activated_offers: Math.max(0, Number(raw.activated_offers) || 0),
        first_nl_links: firstNl,
        first_de_links: firstDe,
        first_any_links: Math.max(0, Number(raw.first_any_links) || 0)
      }
    };
  }
  return next;
}

export function validateWorkflowDispatchRun(run, { windowStartUtc, auditPattern } = {}) {
  if (!run || typeof run !== 'object') return false;
  if (run.event !== 'workflow_dispatch') return false;
  const title = String(run.display_title || run.name || '');
  const pattern = auditPattern || /\b(audit|readonly|read-only|recovery|no-live|monitor|diagnostic)\b/i;
  if (pattern.test(title)) return false;
  const created = Date.parse(run.created_at || run.createdAt || '');
  const windowStart = Date.parse(windowStartUtc || '');
  if (Number.isFinite(windowStart) && Number.isFinite(created) && created < windowStart) return false;
  return true;
}

export function normalizeQueueSummaryForReport(queueDoc) {
  return {
    generated_at: queueDoc?.generated_at || null,
    cooldown_days: queueDoc?.cooldown_days ?? DEFAULT_COVERAGE_COOLDOWN_DAYS,
    queue_totals: queueDoc?.queue_totals || {},
    skipped_recently_covered: queueDoc?.skipped_recently_covered || {},
    production_coverage: queueDoc?.production_coverage || { reliable: false },
    coverage_counts: queueDoc?.coverage_counts || {},
    queues: summarizeQueues(queueDoc)
  };
}

export { modelKey };
