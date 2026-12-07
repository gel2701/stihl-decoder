/**
 * src/affiliate/EbayEvidenceBlockerClassifier.js
 *
 * Phase 109E — Makes the preserved NEEDS_EVIDENCE backlog explainable.
 *
 * Every open candidate is reduced to the *first* condition that actually stops
 * it, using the existing Two-Gate rules. The classifier never relaxes a gate,
 * never invents evidence and never re-decides an offer: it only reads the
 * verdict data the engine already recorded (`first_blocking_step`,
 * `reason_codes`, the getItem failure reason and the candidate's own
 * reference).
 *
 * The output is used by `--mode audit_evidence` to report the backlog per
 * blocker type with candidate counts and GSC priority, so the next search round
 * can be aimed at the blockers that are actually resolvable.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';

const norm = part => PartNormalizer.normalizePartNumber(part);

export const BLOCKER_TYPES = Object.freeze({
  LISTING_REFERENCE_MISSING: 'LISTING_REFERENCE_MISSING',
  LISTING_UNAVAILABLE: 'LISTING_UNAVAILABLE',
  PART_NUMBER_MISMATCH: 'PART_NUMBER_MISMATCH',
  CONFLICTING_EVIDENCE: 'CONFLICTING_EVIDENCE',
  PRODUCT_IDENTITY_EVIDENCE_MISSING: 'PRODUCT_IDENTITY_EVIDENCE_MISSING',
  BUNDLE_OR_KIT: 'BUNDLE_OR_KIT',
  OUT_OF_STOCK: 'OUT_OF_STOCK',
  AFFILIATE_URL_INVALID: 'AFFILIATE_URL_INVALID',
  SHIPPING_NOT_CONFIRMED: 'SHIPPING_NOT_CONFIRMED',
  UNCLASSIFIED: 'UNCLASSIFIED'
});

/**
 * Row order deliberately follows the engine's evaluation order, so the first
 * match is the real first blocker rather than an arbitrary reason code.
 */
export const BLOCKER_PRECEDENCE = Object.freeze([
  BLOCKER_TYPES.LISTING_REFERENCE_MISSING,
  BLOCKER_TYPES.LISTING_UNAVAILABLE,
  BLOCKER_TYPES.PART_NUMBER_MISMATCH,
  BLOCKER_TYPES.CONFLICTING_EVIDENCE,
  BLOCKER_TYPES.PRODUCT_IDENTITY_EVIDENCE_MISSING,
  BLOCKER_TYPES.BUNDLE_OR_KIT,
  BLOCKER_TYPES.OUT_OF_STOCK,
  BLOCKER_TYPES.AFFILIATE_URL_INVALID,
  BLOCKER_TYPES.SHIPPING_NOT_CONFIRMED,
  BLOCKER_TYPES.UNCLASSIFIED
]);

/**
 * `automatic` = can a future automatic search/verification round resolve it
 * without relaxing a gate. Conflict/reference problems cannot: they need human
 * adjudication or a genuinely different listing.
 */
export const BLOCKER_TAXONOMY = Object.freeze({
  [BLOCKER_TYPES.LISTING_REFERENCE_MISSING]: {
    label_nl: 'Geen listingreferentie',
    gate: 'SOURCE',
    automatic: false,
    resolvable_by: ['NEW_SELLER_SWEEP']
  },
  [BLOCKER_TYPES.LISTING_UNAVAILABLE]: {
    label_nl: 'Listing niet meer beschikbaar',
    gate: 'SOURCE',
    automatic: true,
    resolvable_by: ['ALTERNATIVE_LISTING', 'NEW_SELLER_SWEEP']
  },
  [BLOCKER_TYPES.PART_NUMBER_MISMATCH]: {
    label_nl: 'Onderdeelnummer matcht niet',
    gate: 'IDENTITY',
    automatic: true,
    resolvable_by: ['ALTERNATIVE_LISTING', 'GET_ITEM_PRODUCT_FIELDS']
  },
  [BLOCKER_TYPES.CONFLICTING_EVIDENCE]: {
    label_nl: 'Tegenstrijdig bewijs',
    gate: 'IDENTITY',
    automatic: false,
    resolvable_by: ['HUMAN_ADJUDICATION']
  },
  [BLOCKER_TYPES.PRODUCT_IDENTITY_EVIDENCE_MISSING]: {
    label_nl: 'Productidentiteit niet bewezen',
    gate: 'IDENTITY',
    automatic: true,
    resolvable_by: ['GET_ITEM_PRODUCT_FIELDS', 'ALTERNATIVE_LISTING', 'AMAZON_EVIDENCE']
  },
  [BLOCKER_TYPES.BUNDLE_OR_KIT]: {
    label_nl: 'Bundel of set in plaats van één onderdeel',
    gate: 'IDENTITY',
    automatic: false,
    resolvable_by: ['ALTERNATIVE_LISTING']
  },
  [BLOCKER_TYPES.OUT_OF_STOCK]: {
    label_nl: 'Niet op voorraad',
    gate: 'AVAILABILITY',
    automatic: true,
    resolvable_by: ['ALTERNATIVE_LISTING']
  },
  [BLOCKER_TYPES.AFFILIATE_URL_INVALID]: {
    label_nl: 'Affiliatelink ongeldig',
    gate: 'AFFILIATE',
    automatic: true,
    resolvable_by: ['GET_ITEM_AFFILIATE_URL']
  },
  [BLOCKER_TYPES.SHIPPING_NOT_CONFIRMED]: {
    label_nl: 'NL-verzending niet bevestigd',
    gate: 'SHIPPING',
    automatic: true,
    resolvable_by: ['GET_ITEM_SHIPPING_OPTIONS', 'EBAY_NL_ALTERNATIVE_LISTING']
  },
  [BLOCKER_TYPES.UNCLASSIFIED]: {
    label_nl: 'Geen bruikbare blokkade vastgelegd',
    gate: 'UNKNOWN',
    automatic: false,
    resolvable_by: ['NEXT_RUN_DIAGNOSTICS']
  }
});

const REASON_CODE_BLOCKERS = Object.freeze({
  MISSING_REQUIRED_DATA: BLOCKER_TYPES.LISTING_REFERENCE_MISSING,
  SHIPPING_NOT_CONFIRMED: BLOCKER_TYPES.SHIPPING_NOT_CONFIRMED,
  SHIPPING_TO_NL: BLOCKER_TYPES.SHIPPING_NOT_CONFIRMED,
  DOES_NOT_SHIP: BLOCKER_TYPES.SHIPPING_NOT_CONFIRMED,
  PRODUCT_IDENTITY_EVIDENCE_MISSING: BLOCKER_TYPES.PRODUCT_IDENTITY_EVIDENCE_MISSING,
  TITLE_ONLY: BLOCKER_TYPES.PRODUCT_IDENTITY_EVIDENCE_MISSING,
  TITLE_ONLY_NEEDS_EVIDENCE: BLOCKER_TYPES.PRODUCT_IDENTITY_EVIDENCE_MISSING,
  PART_NUMBER_MISMATCH: BLOCKER_TYPES.PART_NUMBER_MISMATCH,
  CONFLICTING_MPN: BLOCKER_TYPES.CONFLICTING_EVIDENCE,
  CONFLICTING_TITLE_PART_NUMBER: BLOCKER_TYPES.CONFLICTING_EVIDENCE,
  PRODUCT_TYPE_CONFLICT: BLOCKER_TYPES.CONFLICTING_EVIDENCE,
  CONTRADICTORY_MATCH: BLOCKER_TYPES.CONFLICTING_EVIDENCE,
  HISTORICAL_MISMATCH: BLOCKER_TYPES.CONFLICTING_EVIDENCE,
  INCORRECT_MATCH_CONFIRMED: BLOCKER_TYPES.CONFLICTING_EVIDENCE,
  BUNDLE_OR_KIT: BLOCKER_TYPES.BUNDLE_OR_KIT,
  MULTIPACK: BLOCKER_TYPES.BUNDLE_OR_KIT,
  OUT_OF_STOCK: BLOCKER_TYPES.OUT_OF_STOCK,
  AFFILIATE_URL_INVALID: BLOCKER_TYPES.AFFILIATE_URL_INVALID,
  CAMPAIGN_ID_MISMATCH: BLOCKER_TYPES.AFFILIATE_URL_INVALID
});

/** getItem failure reasons that prove the listing itself is gone. */
const TERMINAL_GET_ITEM_REASONS = new Set(['ITEM_NOT_FOUND', 'ITEM_UNPARSEABLE']);

const RESOLVED_STATUSES = new Set(['ACTIVE', 'REJECTED', 'COVERED_BY_AMAZON', 'COVERED_BY_EXISTING_ACTIVE']);

/**
 * @param {string|null} code
 * @returns {string|null}
 */
export function blockerForReasonCode(code) {
  if (!code) return null;
  return REASON_CODE_BLOCKERS[String(code)] || null;
}

/**
 * The actual first blocking condition of one candidate.
 *
 * @param {Object} candidate stored NEEDS_EVIDENCE candidate
 * @param {Object} [resolution] stored resolution for that candidate
 * @returns {{ blocker: string, reason_code: string|null, source: string }}
 */
export function firstBlockingCondition(candidate = {}, resolution = {}) {
  if (!candidate || typeof candidate !== 'object') {
    return { blocker: BLOCKER_TYPES.UNCLASSIFIED, reason_code: null, source: 'NO_CANDIDATE' };
  }
  if (!candidate.item_id) {
    return { blocker: BLOCKER_TYPES.LISTING_REFERENCE_MISSING, reason_code: 'MISSING_ITEM_REFERENCE', source: 'CANDIDATE' };
  }
  const unavailableReason = resolution?.get_item_unavailable_reason;
  if (unavailableReason && TERMINAL_GET_ITEM_REASONS.has(String(unavailableReason))) {
    return { blocker: BLOCKER_TYPES.LISTING_UNAVAILABLE, reason_code: String(unavailableReason), source: 'GET_ITEM_FAILURE' };
  }
  const step = resolution?.first_blocking_step || candidate.first_blocking_step || null;
  const fromStep = blockerForReasonCode(step);
  if (fromStep) return { blocker: fromStep, reason_code: step, source: 'FIRST_BLOCKING_STEP' };

  const codes = [
    ...(Array.isArray(resolution?.reason_codes) ? resolution.reason_codes : []),
    ...(Array.isArray(candidate.reason_codes) ? candidate.reason_codes : [])
  ];
  for (const code of codes) {
    const blocker = blockerForReasonCode(code);
    if (blocker) return { blocker, reason_code: code, source: 'REASON_CODE' };
  }
  return { blocker: BLOCKER_TYPES.UNCLASSIFIED, reason_code: step, source: 'NO_RECORDED_REASON' };
}

/**
 * @param {Object} candidate
 * @param {Object} [resolution]
 * @param {Object} [options]
 * @param {boolean} [options.gscPriority]
 * @param {string[]} [options.gscPriorityModels]
 * @returns {Object}
 */
export function classifyEvidenceBlocker(candidate = {}, resolution = {}, options = {}) {
  const status = resolution?.status || 'NEEDS_EVIDENCE';
  const first = firstBlockingCondition(candidate, resolution);
  const taxonomy = BLOCKER_TAXONOMY[first.blocker] || BLOCKER_TAXONOMY[BLOCKER_TYPES.UNCLASSIFIED];
  return {
    part_number: norm(candidate?.part_number) || null,
    marketplace: candidate?.marketplace || candidate?.marketplaceId || 'EBAY_NL',
    item_id: candidate?.item_id || null,
    status,
    resolved: RESOLVED_STATUSES.has(status),
    blocker: first.blocker,
    blocker_label_nl: taxonomy.label_nl,
    gate: taxonomy.gate,
    automatic: taxonomy.automatic,
    resolvable_by: [...taxonomy.resolvable_by],
    reason_code: first.reason_code,
    reason_source: first.source,
    reason_codes: [
      ...new Set([
        ...(Array.isArray(resolution?.reason_codes) ? resolution.reason_codes : []),
        ...(Array.isArray(candidate?.reason_codes) ? candidate.reason_codes : [])
      ])
    ],
    get_item_unavailable_reason: resolution?.get_item_unavailable_reason || null,
    alternative_searched: Boolean(resolution?.alternative_search),
    gsc_priority: options.gscPriority === true,
    gsc_priority_models: Array.isArray(options.gscPriorityModels) ? options.gscPriorityModels : [],
    source: candidate?.source || null
  };
}

/**
 * @param {Array<Object>} candidates
 * @param {Object} resolutions keyed by the candidate composite key
 * @param {Object} [options]
 * @param {Map<string, {gscPriority: boolean, models: string[]}>|Object} [options.gscByPart]
 * @param {(candidate: Object) => string} [options.keyOf]
 * @returns {Object} report with per-blocker counts, GSC priority and samples
 */
export function summarizeEvidenceBlockers(candidates = [], resolutions = {}, options = {}) {
  const gscByPart = options.gscByPart instanceof Map
    ? options.gscByPart
    : new Map(Object.entries(options.gscByPart || {}));
  const keyOf = typeof options.keyOf === 'function'
    ? options.keyOf
    : candidate => {
      const pn = norm(candidate?.part_number);
      const marketplace = candidate?.marketplace || candidate?.marketplaceId || 'EBAY_NL';
      return `${pn}|${marketplace}|${candidate?.item_id || ''}`;
    };

  const rows = [];
  let resolved = 0;
  for (const candidate of candidates) {
    const key = keyOf(candidate);
    const resolution = resolutions[key] || {};
    const pn = norm(candidate?.part_number);
    const gsc = gscByPart.get(pn) || null;
    const row = classifyEvidenceBlocker(candidate, resolution, {
      gscPriority: gsc?.gscPriority === true,
      gscPriorityModels: gsc?.models || []
    });
    if (row.resolved) {
      resolved += 1;
      continue;
    }
    rows.push(row);
  }

  const byBlocker = new Map();
  for (const row of rows) {
    if (!byBlocker.has(row.blocker)) {
      const taxonomy = BLOCKER_TAXONOMY[row.blocker] || BLOCKER_TAXONOMY[BLOCKER_TYPES.UNCLASSIFIED];
      byBlocker.set(row.blocker, {
        blocker: row.blocker,
        label_nl: taxonomy.label_nl,
        gate: taxonomy.gate,
        automatic: taxonomy.automatic,
        resolvable_by: [...taxonomy.resolvable_by],
        count: 0,
        gsc_priority_count: 0,
        marketplaces: {},
        gsc_priority_models: {},
        sample_parts: [],
        example_item_ids: []
      });
    }
    const bucket = byBlocker.get(row.blocker);
    bucket.count += 1;
    bucket.marketplaces[row.marketplace] = (bucket.marketplaces[row.marketplace] || 0) + 1;
    if (row.gsc_priority) {
      bucket.gsc_priority_count += 1;
      for (const model of row.gsc_priority_models) {
        bucket.gsc_priority_models[model] = (bucket.gsc_priority_models[model] || 0) + 1;
      }
    }
    if (row.part_number && bucket.sample_parts.length < 10 && !bucket.sample_parts.includes(row.part_number)) {
      bucket.sample_parts.push(row.part_number);
    }
    if (row.item_id && bucket.example_item_ids.length < 3) bucket.example_item_ids.push(row.item_id);
  }

  const order = new Map(BLOCKER_PRECEDENCE.map((blocker, index) => [blocker, index]));
  const byBlockerList = [...byBlocker.values()]
    .map(bucket => ({
      ...bucket,
      gsc_priority_models: Object.entries(bucket.gsc_priority_models)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([model, count]) => ({ model, count }))
    }))
    .sort((a, b) => b.count - a.count || (order.get(a.blocker) ?? 99) - (order.get(b.blocker) ?? 99));

  const byMarketplace = {};
  for (const row of rows) {
    byMarketplace[row.marketplace] = (byMarketplace[row.marketplace] || 0) + 1;
  }

  return {
    generated_at: new Date().toISOString(),
    candidates_total: candidates.length,
    open_candidates: rows.length,
    resolved_candidates: resolved,
    gsc_priority_open: rows.filter(row => row.gsc_priority).length,
    automatically_resolvable_open: rows.filter(row => row.automatic).length,
    by_marketplace: byMarketplace,
    by_blocker: byBlockerList,
    classification_rule: 'FIRST_BLOCKING_CONDITION_OF_EXISTING_TWO_GATE_VERDICT',
    gates_relaxed: [],
    candidates: rows
  };
}

/**
 * Markdown table for the delivery report / Render output.
 *
 * @param {Object} summary result of summarizeEvidenceBlockers
 * @returns {string}
 */
export function renderEvidenceBlockerTable(summary = {}) {
  const byBlocker = Array.isArray(summary.by_blocker) ? summary.by_blocker : [];
  const lines = [
    '| Blokkade | Kandidaat | GSC-prioriteit | Poort | Automatisch oplosbaar | Mogelijk via |',
    '|---|---:|---:|---|---|---|'
  ];
  for (const row of byBlocker) {
    lines.push(`| ${row.label_nl} (\`${row.blocker}\`) | ${row.count} | ${row.gsc_priority_count} | ${row.gate} | ${row.automatic ? 'ja' : 'nee'} | ${(row.resolvable_by || []).join(', ')} |`);
  }
  if (byBlocker.length === 0) {
    lines.push('| Geen open kandidaten gevonden | 0 | 0 | — | — | — |');
  }
  return lines.join('\n');
}
