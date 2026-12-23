/**
 * src/affiliate/UserDemandSignal.js
 * Phase 137 — privacy-friendly User Demand Intelligence (pure module).
 *
 * Turns consent-gated, aggregated Machinegarage part actions into a bounded
 * extra priority signal for the EXISTING affiliate prioritisation. This is not
 * a second affiliate queue or decision model:
 *   - only canonical 11-digit part numbers, model slugs and market NL/DE are kept;
 *   - serial numbers, notes, dossier content and e-mail addresses are dropped;
 *   - bot/automation events and test events never count;
 *   - repeated actions on the same part/model/market/action/day are deduplicated;
 *   - missing production data yields status NO_PRODUCTION_DEMAND_YET and an
 *     empty signal set. No demand is ever invented.
 */

export const USER_DEMAND_SCHEMA_VERSION = 'phase137-user-demand-v1';

export const USER_DEMAND_EVENT_TYPES = Object.freeze([
  'machinegarage_part_saved',
  'machinegarage_part_watch',
  'machinegarage_watch_availability',
  'maintenance_part_click',
  'machinegarage_parts_click'
]);

export const USER_DEMAND_ACTION_WEIGHTS = Object.freeze({
  SAVE_PART: 3,
  WATCH_PART: 4,
  WATCH_AVAILABILITY_FIRST: 4,
  WATCH_AVAILABILITY_OFFER: 2,
  PART_CLICK: 1,
  GARAGE_PARTS_CLICK: 1
});

export const USER_DEMAND_MAX_SIGNALS = 100;
export const USER_DEMAND_MAX_SCORE = 100;

function normalizePartNumber(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return /^\d{11}$/.test(digits) ? digits : null;
}

function normalizeModelSlug(value) {
  const raw = String(value ?? '').trim().toLowerCase().slice(0, 64);
  return /^[a-z0-9][a-z0-9._-]*$/.test(raw) ? raw : null;
}

function normalizeMarket(meta = {}, pagePath = '') {
  const raw = String(meta?.market || '').trim().toUpperCase();
  if (raw === 'NL' || raw === 'NEDERLAND') return 'NL';
  if (raw === 'DE' || raw === 'DEUTSCHLAND') return 'DE';
  const page = String(meta?.page_path || pagePath || '');
  const lang = String(meta?.site_language || meta?.locale || meta?.language || '').toLowerCase();
  if (page === '/de' || page.startsWith('/de/') || lang.startsWith('de')) return 'DE';
  return 'NL';
}

function isTestValue(value) {
  return Number(value) === 1 || value === true;
}

function parseMeta(row) {
  if (row && typeof row.metadata === 'object' && row.metadata) return row.metadata;
  if (row && typeof row.metadata_json === 'string' && row.metadata_json) {
    try {
      const parsed = JSON.parse(row.metadata_json);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function dayOf(row) {
  const raw = row?.created_at || row?.createdAt || row?.timestamp || '';
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

function mapAction(eventType, meta) {
  if (eventType === 'machinegarage_part_saved') return 'SAVE_PART';
  if (eventType === 'machinegarage_part_watch') return 'WATCH_PART';
  if (eventType === 'machinegarage_watch_availability') {
    const action = String(meta?.action_context || '').toUpperCase();
    if (action.includes('FIRST')) return 'WATCH_AVAILABILITY_FIRST';
    return 'WATCH_AVAILABILITY_OFFER';
  }
  if (eventType === 'maintenance_part_click') return 'PART_CLICK';
  if (eventType === 'machinegarage_parts_click') return 'GARAGE_PARTS_CLICK';
  return null;
}

function buildExistingOfferLookup(buyableByMarket) {
  const nl = new Set();
  const de = new Set();
  const add = (target, list) => {
    if (!list) return;
    for (const raw of list) {
      const pn = normalizePartNumber(raw);
      if (pn) target.add(pn);
    }
  };
  if (buyableByMarket && typeof buyableByMarket === 'object') {
    add(nl, buyableByMarket.NL || buyableByMarket.nl);
    add(de, buyableByMarket.DE || buyableByMarket.de);
  }
  return {
    available: Boolean(buyableByMarket && typeof buyableByMarket === 'object' && (nl.size > 0 || de.size > 0 || buyableByMarket.available === true)),
    nl,
    de,
    has(market, partNumber) {
      if (!this.available) return null;
      return market === 'DE' ? de.has(partNumber) : nl.has(partNumber);
    }
  };
}

/**
 * Aggregates consent-gated telemetry rows into demand signals per
 * (canonical part number, model slug, market). Deduplication is per day and
 * per action, so repeated clicks or saves on one day count once.
 *
 * @param {Array<Object>} rows analytics rows ({event_type, metadata_json|metadata, is_test, created_at})
 * @param {Object} [options]
 * @param {Object} [options.buyableByMarket] { NL: Set|Array, DE: Set|Array } from the live buyable snapshot
 * @param {number} [options.maxSignals]
 * @returns {Object}
 */
export function aggregateUserDemandRows(rows = [], { buyableByMarket = null, maxSignals = USER_DEMAND_MAX_SIGNALS } = {}) {
  const lookup = buildExistingOfferLookup(buyableByMarket);
  const list = Array.isArray(rows) ? rows : [];
  const dedupe = new Set();
  const groups = new Map();
  let considered = 0;
  let skippedTestOrAutomation = 0;
  let skippedUnknown = 0;

  for (const row of list) {
    const eventType = String(row?.event_type || row?.eventType || '').trim();
    if (!USER_DEMAND_EVENT_TYPES.includes(eventType)) continue;
    considered += 1;
    if (isTestValue(row.is_test) || isTestValue(row.isTest)) {
      skippedTestOrAutomation += 1;
      continue;
    }
    const meta = parseMeta(row);
    if (meta.automation_reason || meta.automation === true) {
      skippedTestOrAutomation += 1;
      continue;
    }
    const partNumber = normalizePartNumber(meta.part_number);
    const action = mapAction(eventType, meta);
    const day = dayOf(row);
    if (!partNumber || !action || !day) {
      skippedUnknown += 1;
      continue;
    }
    const modelSlug = normalizeModelSlug(meta.model_slug || row.model_slug);
    const market = normalizeMarket(meta, row.page_path || '');
    const dedupeKey = `${day}|${serviceDayBucket(eventType, action)}|${partNumber}|${modelSlug || 'general'}|${market}`;
    if (dedupe.has(dedupeKey)) continue;
    dedupe.add(dedupeKey);

    const groupKey = `${partNumber}|${modelSlug || 'general'}|${market}`;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        part_number: partNumber,
        model_slug: modelSlug,
        market,
        actions: { save: 0, watch: 0, part_click: 0, garage_parts_click: 0, watch_first_availability: 0, watch_offer: 0 },
        days: new Set(),
        action_weight: 0
      });
    }
    const group = groups.get(groupKey);
    group.days.add(day);
    if (action === 'SAVE_PART') group.actions.save += 1;
    else if (action === 'WATCH_PART') group.actions.watch += 1;
    else if (action === 'PART_CLICK') group.actions.part_click += 1;
    else if (action === 'GARAGE_PARTS_CLICK') group.actions.garage_parts_click += 1;
    else if (action === 'WATCH_AVAILABILITY_FIRST') group.actions.watch_first_availability += 1;
    else if (action === 'WATCH_AVAILABILITY_OFFER') group.actions.watch_offer += 1;
    group.action_weight += USER_DEMAND_ACTION_WEIGHTS[action] || 1;
  }

  const signals = [];
  for (const group of groups.values()) {
    const uniqueDays = group.days.size;
    const totalActions = group.actions.save + group.actions.watch + group.actions.part_click
      + group.actions.garage_parts_click + group.actions.watch_first_availability + group.actions.watch_offer;
    // Bounded score: repeated same-day actions are already deduped; extra days
    // add a small capped bonus. Never exceeds USER_DEMAND_MAX_SCORE.
    const score = Math.min(USER_DEMAND_MAX_SCORE, group.action_weight + Math.min(uniqueDays, 5));
    signals.push({
      part_number: group.part_number,
      model_slug: group.model_slug,
      market: group.market,
      actions: totalActions,
      action_breakdown: { ...group.actions },
      save_actions: group.actions.save,
      watch_actions: group.actions.watch,
      part_click_actions: group.actions.part_click + group.actions.garage_parts_click,
      unique_days: uniqueDays,
      demand_score: score,
      has_existing_offer: lookup.has(group.market, group.part_number)
    });
  }

  signals.sort((a, b) => b.demand_score - a.demand_score
    || b.actions - a.actions
    || a.part_number.localeCompare(b.part_number)
    || a.market.localeCompare(b.market));

  const limit = Number.isSafeInteger(maxSignals) && maxSignals > 0 ? maxSignals : USER_DEMAND_MAX_SIGNALS;
  const trimmed = signals.slice(0, limit);
  const uniqueParts = new Set(signals.map((s) => s.part_number));
  const uniqueModels = new Set(signals.map((s) => s.model_slug).filter(Boolean));
  const byPart = {};
  for (const signal of signals) {
    if (!byPart[signal.part_number]) {
      byPart[signal.part_number] = {
        part_number: signal.part_number,
        demand_score: 0,
        actions: 0,
        markets: [],
        models: [],
        has_existing_offer: { NL: null, DE: null }
      };
    }
    const agg = byPart[signal.part_number];
    agg.demand_score = Math.min(USER_DEMAND_MAX_SCORE * 2, agg.demand_score + signal.demand_score);
    agg.actions += signal.actions;
    if (!agg.markets.includes(signal.market)) agg.markets.push(signal.market);
    if (signal.model_slug && !agg.models.includes(signal.model_slug)) agg.models.push(signal.model_slug);
    agg.has_existing_offer[signal.market] = signal.has_existing_offer;
  }

  const totalSignals = signals.length;
  return {
    schema_version: USER_DEMAND_SCHEMA_VERSION,
    status: totalSignals > 0 ? 'MEASURED_CONSENTED_ACTIONS' : 'NO_PRODUCTION_DEMAND_YET',
    source: 'consent_gated_machinegarage_telemetry_is_test_0',
    generated_at: new Date().toISOString(),
    totals: {
      events_considered: considered,
      deduped_signals: totalSignals,
      signals_returned: trimmed.length,
      unique_parts: uniqueParts.size,
      unique_models: uniqueModels.size,
      save_actions: signals.reduce((sum, s) => sum + s.save_actions, 0),
      watch_actions: signals.reduce((sum, s) => sum + s.watch_actions, 0),
      part_click_actions: signals.reduce((sum, s) => sum + s.part_click_actions, 0),
      markets: {
        NL: signals.filter((s) => s.market === 'NL').length,
        DE: signals.filter((s) => s.market === 'DE').length
      },
      signals_without_offer: signals.filter((s) => s.has_existing_offer === false).length,
      signals_with_offer: signals.filter((s) => s.has_existing_offer === true).length,
      signals_with_unknown_offer_state: signals.filter((s) => s.has_existing_offer === null).length,
      skipped_test_or_automation: skippedTestOrAutomation,
      skipped_unknown_or_invalid: skippedUnknown
    },
    signals: trimmed,
    by_part: byPart,
    demand_related_activations: {
      status: 'NOT_MEASURED',
      count: null,
      note: 'Gebruikersvraag wordt pas aan activaties gekoppeld wanneer een bestaande prioriteitsrun een geverifieerde vraag heeft gebruikt en de activatie aantoonbaar daaruit volgt.'
    },
    privacy: {
      collected_fields: ['canonical_part_number', 'model_slug', 'market', 'action_counts', 'unique_days', 'has_existing_offer'],
      excluded_fields: ['serial_number', 'notes', 'dossier_content', 'email', 'documents', 'purchase_history'],
      test_and_bot_events_excluded: true,
      same_day_duplicates_removed: true,
      consent_gated: true
    }
  };
}

function serviceDayBucket(eventType, action) {
  if (eventType === 'machinegarage_watch_availability') return `WATCH_AVAILABILITY:${action}`;
  return action;
}

function toScoreMap(source) {
  const map = new Map();
  if (!source) return map;
  if (source instanceof Map) {
    for (const [part, value] of source.entries()) {
      const pn = normalizePartNumber(part);
      const score = Number(value && typeof value === 'object' ? (value.demand_score ?? value.score) : value);
      if (pn && Number.isFinite(score) && score > 0) map.set(pn, score);
    }
    return map;
  }
  if (Array.isArray(source)) {
    for (const signal of source) {
      const pn = normalizePartNumber(signal?.part_number);
      const score = Number(signal?.demand_score);
      if (!pn || !Number.isFinite(score) || score <= 0) continue;
      map.set(pn, Math.max(map.get(pn) || 0, score));
    }
    return map;
  }
  if (typeof source === 'object') {
    if (source.by_part && typeof source.by_part === 'object') return toScoreMap(source.by_part);
    if (Array.isArray(source.signals)) return toScoreMap(source.signals);
    for (const [part, value] of Object.entries(source)) {
      const pn = normalizePartNumber(part);
      const score = Number(value && typeof value === 'object' ? (value.demand_score ?? value.score) : value);
      if (pn && Number.isFinite(score) && score > 0) map.set(pn, score);
    }
  }
  return map;
}

/**
 * Normalizes any accepted demand input (analytics summary, signals array,
 * by_part object or Map) into a `Map<part_number, score>`.
 */
export function normalizeDemandScoreMap(source) {
  return toScoreMap(source);
}

/**
 * Bounded extra priority boost for the existing workqueue score. It never
 * changes the priority tier or any gate.
 */
export function userDemandScoreBoost(demandSource, partNumber, { maxBoost = 150, perPoint = 3 } = {}) {
  const pn = normalizePartNumber(partNumber);
  if (!pn) return 0;
  const map = demandSource instanceof Map ? demandSource : toScoreMap(demandSource);
  const score = Number(map.get(pn) || 0);
  if (!Number.isFinite(score) || score <= 0) return 0;
  return Math.min(maxBoost, Math.round(score * perPoint));
}
