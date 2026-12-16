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
  seller_sweeps: 0.10,
  direct_de_verification: 0.05,
  NO_DE_LINK: 0.35,
  NO_BUY_LINK: 0.25,
  CANDIDATE_MISSING_EVIDENCE: 0.10,
  NO_NL_LINK: 0.05,
  EXTRA_OFFER: 0.05
});

export const DEFAULT_COVERAGE_COOLDOWN_DAYS = 3;

function modelKey(value) {
  return String(value || '').replace(/_/g, ' ').trim().toUpperCase().replace(/\s+/g, '');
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
  const isMaintenance = meta.maintenance === true || sections.some(s => /maintenance|service|filter|chain|lubric|oil/i.test(String(s)));
  const isRepair = meta.repair === true || sections.some(s => /repair|engine|piston|carburetor|ignition|clutch|starter|handle|housing/i.test(String(s)));
  return {
    gsc: hasGsc ? 0 : 1,
    gsc_tier: hasGsc ? gscTier : 99,
    section: isMaintenance ? 0 : (isRepair ? 1 : 2),
    models: Array.isArray(meta.models) ? meta.models.length : 0,
    part_number: String(part || '')
  };
}

function compareRank(a, b) {
  return (a.rank.gsc - b.rank.gsc)
    || (a.rank.gsc_tier - b.rank.gsc_tier)
    || (a.rank.section - b.rank.section)
    || (a.rank.models - b.rank.models)
    || a.rank.part_number.localeCompare(b.rank.part_number);
}

function infoForPart(pn, partMeta) {
  const meta = partMeta instanceof Map ? (partMeta.get(pn) || {}) : (partMeta?.[pn] || {});
  return {
    models: Array.isArray(meta.models) ? meta.models : (meta.models instanceof Set ? [...meta.models] : []),
    sections: Array.isArray(meta.sections) ? meta.sections : (meta.sections instanceof Set ? [...meta.sections] : []),
    gsc_models: Array.isArray(meta.gsc_models) ? meta.gsc_models : [],
    gsc_tier: Number(meta.gsc_tier) || 0,
    maintenance: meta.maintenance === true,
    repair: meta.repair === true
  };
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
  now = Date.now(),
  cooldownDays = DEFAULT_COVERAGE_COOLDOWN_DAYS,
  limitPerQueue = 5000
} = {}) {
  const cooldown = {
    NO_DE_LINK: coverage?.covered_de_parts || {},
    NO_NL_LINK: coverage?.covered_nl_parts || {},
    NO_BUY_LINK: coverage?.covered_nl_parts || {},
    EXTRA_OFFER: coverage?.covered_extra_parts || {},
    CANDIDATE_MISSING_EVIDENCE: coverage?.covered_candidate_parts || {}
  };

  const normalizePart = (value) => String(value || '').replace(/[^0-9A-Za-z]/g, '');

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
    if (nlOk) nlParts.add(pn);
    if (deOk) deParts.add(pn);
  };

  for (const offer of (Array.isArray(ebayOffers) ? ebayOffers : [])) collectOffer(offer);
  for (const offer of (Array.isArray(amazonOffers) ? amazonOffers : [])) collectOffer(offer, { amazon: true });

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
  for (const pn of candidateByPart.keys()) catalog.add(pn);

  const queues = Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [name, []]));
  const skippedByCooldown = Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [name, 0]));
  const totals = Object.fromEntries(COMMERCIAL_QUEUE_NAMES.map(name => [name, 0]));

  const push = (queueName, pn) => {
    const meta = infoForPart(pn, partMeta);
    const entry = {
      part_number: pn,
      rank: commercialPartRank(pn, meta),
      gsc_tier: meta.gsc_tier || 0,
      gsc_models: meta.gsc_models,
      models: meta.models,
      sections: meta.sections,
      maintenance: meta.maintenance,
      repair: meta.repair,
      active_offers: activeOfferCountByPart.get(pn) || 0
    };
    totals[queueName] += 1;
    queues[queueName].push(entry);
  };

  const recentlyCovered = (queueName, pn) => isCoverageFresh(cooldown[queueName]?.[pn], { now, cooldownDays });

  for (const pn of catalog) {
    const hasNl = nlParts.has(pn);
    const hasDe = deParts.has(pn);
    if (!hasNl && !hasDe) {
      if (recentlyCovered('NO_BUY_LINK', pn)) skippedByCooldown.NO_BUY_LINK += 1;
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
    const entry = {
      part_number: pn,
      rank: commercialPartRank(pn, meta),
      gsc_tier: meta.gsc_tier || 0,
      gsc_models: meta.gsc_models,
      models: meta.models,
      sections: meta.sections,
      maintenance: meta.maintenance,
      repair: meta.repair,
      active_offers: activeOfferCountByPart.get(pn) || 0,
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

  const queueLimit = Number.isFinite(Number(limitPerQueue)) ? Math.max(0, Math.floor(Number(limitPerQueue))) : null;
  for (const name of COMMERCIAL_QUEUE_NAMES) {
    queues[name].sort(compareRank);
    if (queueLimit !== null) queues[name] = queues[name].slice(0, queueLimit);
  }

  return {
    schema_version: 'commercial-search-queues-v1',
    generated_at: new Date(now).toISOString(),
    cooldown_days: cooldownDays,
    queue_totals: totals,
    skipped_recently_covered: skippedByCooldown,
    coverage_counts: {
      nl_buyable_parts: nlParts.size,
      de_buyable_parts: deParts.size,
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
    coverage_counts: queueDoc?.coverage_counts || {},
    queues: summarizeQueues(queueDoc)
  };
}

export { modelKey };
