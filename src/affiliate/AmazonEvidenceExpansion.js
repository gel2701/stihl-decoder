/**
 * src/affiliate/AmazonEvidenceExpansion.js
 *
 * Wave 10D — pure helpers for commercial evidence expansion.
 *
 * These functions only group and measure the evidence that already exists in
 * the evidence archive, the production snapshot and the eBay store. They add
 * no matching rule, no activation and no new gate. The central Amazon matching
 * policy stays in `AmazonContinuousEngine` and `TwoGateVerifier` (Fase 116 owns
 * those). Everything here answers: which candidates exist, which second ASIN
 * exists for the same part, which evidence field is still empty, and in which
 * commercial priority order the part should be worked.
 */

const compact = value => String(value ?? '').replace(/[^0-9]/g, '');

/** @param {string} raw */
export function normalizeMarketKey(raw) {
  const value = String(raw || '').toLowerCase();
  if (value === 'nl' || value === 'amazon.nl' || value === 'ebay.nl' || value === 'ebay_nl') return 'nl';
  if (value === 'de' || value === 'amazon.de' || value === 'ebay.de' || value === 'ebay_de') return 'de';
  return null;
}

/**
 * Commercial priority tags from Wave 10D §4. The number is the position in the
 * owner's priority list; a part keeps every tag that applies and the lowest
 * number becomes its primary priority.
 */
export const PRIORITY = Object.freeze({
  P1_NO_BUY_LINK: 1,
  P2_EBAY_WITHOUT_AMAZON: 2,
  P3_NL_WITHOUT_DE: 3,
  P4_GSC_PRIORITY_MODEL: 4,
  P5_MAINTENANCE_PART: 5,
  P6_REPAIR_PART: 6,
  P7_SERVICE_KIT: 7
});

export const PRIORITY_LABEL = Object.freeze({
  1: 'NO_DIRECT_BUY_LINK',
  2: 'EBAY_WITHOUT_AMAZON',
  3: 'NL_WITHOUT_DE',
  4: 'GSC_PRIORITY_MODEL',
  5: 'MAINTENANCE_PART',
  6: 'REPAIR_PART',
  7: 'SERVICE_KIT'
});

const SERVICE_KIT_RE = /\b(?:service\s*kit|wartungsset|wartungs\s*set|onderhoudsset|maintenance\s*kit|tune[\s-]?up|inspektionsset)\b/i;
const MAINTENANCE_RE = /\b(?:filter|luftfilter|air\s*filter|kraftstofffilter|fuel\s*filter|benzinefilter|spark\s*plug|z(?:ü|u)ndkerze|bougie|ketten(?:ö|o)l|kettingolie|chain\s*oil|(?:saw|s(?:ä|a)ge)chain|ketting|sch(?:ä|a)rf|sharpening|feile|file|riemen|belt|akku|battery|accu|oil\s*pump|(?:ö|o)lpumpe|fett|grease|lubricant)\b/i;
const REPAIR_RE = /\b(?:carburetor|vergaser|carburettor|cylinder|zylinder|crankcase|kurbelgeh(?:ä|a)use|piston|kolben|ignition|z(?:ü|u)ndung|starter|anlasser|rewind|seilzug|clutch|kupplung|handle|griff|tank|tankgeh(?:ä|a)use|hose|schlauch|bearing|lager|gasket|dichtung|seal|dichtring|valve|ventil|shaft|welle|gear|getriebe|crankshaft|kurbelwelle)\b/i;

/** @param {string} value */
export function isServiceKitSection(value) {
  return SERVICE_KIT_RE.test(String(value || ''));
}

/** @param {string} value */
export function isMaintenanceSection(value) {
  return MAINTENANCE_RE.test(String(value || ''));
}

/** @param {string} value */
export function isRepairSection(value) {
  return REPAIR_RE.test(String(value || ''));
}

/**
 * Classify one canonical part for the commercial worklist.
 *
 * @param {Object} input
 * @param {string} input.partNumber
 * @param {Iterable<string>} [input.productionMarkets] markets with a live buy link
 * @param {Iterable<string>} [input.ebayMarkets] markets covered by the eBay store
 * @param {Iterable<string>} [input.amazonMarkets] markets covered by a published Amazon offer
 * @param {Iterable<string>} [input.gscPriorityModels] matched GSC priority models
 * @param {Iterable<string>} [input.sections] diagram section names of the part
 * @param {boolean} [input.productionAvailable] false = no live snapshot, so P1-P3 are not claimed
 * @returns {{ part_number: string, primary_priority: number|null, primary_label: string|null, priorities: Array<{priority:number,label:string}> }}
 */
export function classifyCommercialPriority(input = {}) {
  const partNumber = compact(input.partNumber);
  if (!/^\d{11}$/.test(partNumber)) {
    return { part_number: partNumber, primary_priority: null, primary_label: null, priorities: [] };
  }
  const production = new Set([...(input.productionMarkets || [])].map(normalizeMarketKey).filter(Boolean));
  const ebay = new Set([...(input.ebayMarkets || [])].map(normalizeMarketKey).filter(Boolean));
  const amazon = new Set([...(input.amazonMarkets || [])].map(normalizeMarketKey).filter(Boolean));
  const models = [...(input.gscPriorityModels || [])].filter(Boolean);
  const sections = [...(input.sections || [])].filter(Boolean);
  const tags = [];

  if (input.productionAvailable === true) {
    const hasAnyBuyLink = production.size > 0 || ebay.size > 0;
    if (!hasAnyBuyLink) tags.push(PRIORITY.P1_NO_BUY_LINK);
    if (ebay.size > 0 && amazon.size === 0) tags.push(PRIORITY.P2_EBAY_WITHOUT_AMAZON);
    if (production.has('nl') && !production.has('de')) tags.push(PRIORITY.P3_NL_WITHOUT_DE);
  }
  if (models.length > 0) tags.push(PRIORITY.P4_GSC_PRIORITY_MODEL);
  if (sections.some(isServiceKitSection)) tags.push(PRIORITY.P7_SERVICE_KIT);
  else if (sections.some(isMaintenanceSection)) tags.push(PRIORITY.P5_MAINTENANCE_PART);
  if (sections.some(isRepairSection)) tags.push(PRIORITY.P6_REPAIR_PART);

  const unique = [...new Set(tags)].sort((a, b) => a - b);
  return {
    part_number: partNumber,
    primary_priority: unique.length > 0 ? unique[0] : null,
    primary_label: unique.length > 0 ? PRIORITY_LABEL[unique[0]] : null,
    priorities: unique.map(priority => ({ priority, label: PRIORITY_LABEL[priority] }))
  };
}

/**
 * Group the archived ASIN rows per canonical part and marketplace. A second
 * ASIN for the same part is an alternative product candidate: an earlier
 * rejected ASIN never makes the STIHL part unsuitable for affiliate sales.
 *
 * @param {Array<{part_number:string, asin:string, marketplace:string, status?:string}>} rows
 * @returns {{ parts_with_multiple_asins: number, parts_with_rejected_and_alternative: number, groups: Array<Object> }}
 */
export function groupAlternativeAsins(rows = []) {
  const byPartMarket = new Map();
  for (const row of rows) {
    const part = compact(row?.part_number);
    const asin = String(row?.asin || '').toUpperCase();
    const market = normalizeMarketKey(row?.marketplace);
    if (!/^\d{11}$/.test(part) || !/^[A-Z0-9]{10}$/.test(asin) || !market) continue;
    const key = `${part}|${market}`;
    if (!byPartMarket.has(key)) byPartMarket.set(key, new Map());
    const previous = byPartMarket.get(key).get(asin);
    const status = String(row?.status || 'UNKNOWN');
    if (!previous || (previous.status === 'REJECTED' && status !== 'REJECTED')) {
      byPartMarket.get(key).set(asin, { asin, status });
    }
  }
  const groups = [];
  let multiple = 0;
  let rejectedWithAlternative = 0;
  for (const [key, asins] of byPartMarket) {
    const [partNumber, marketplace] = key.split('|');
    const values = [...asins.values()];
    if (values.length < 2) continue;
    multiple += 1;
    const rejected = values.filter(value => value.status === 'REJECTED').map(value => value.asin);
    const alternative = values.filter(value => value.status !== 'REJECTED').map(value => value.asin);
    if (rejected.length > 0 && alternative.length > 0) rejectedWithAlternative += 1;
    groups.push({
      part_number: partNumber,
      marketplace,
      asins: values,
      rejected_asins: rejected,
      alternative_asins: alternative,
      unaffected_by_rejection: rejected.length > 0 && alternative.length > 0
    });
  }
  groups.sort((a, b) => b.asins.length - a.asins.length || a.part_number.localeCompare(b.part_number));
  return {
    groups,
    parts_with_multiple_asins: multiple,
    parts_with_rejected_and_alternative: rejectedWithAlternative
  };
}

/**
 * A GTIN may identify only one product. One GTIN on two canonical parts is a
 * conflict: it cannot prove identity for either of them.
 *
 * @param {Array<{part_number:string, asin:string, marketplace:string, gtin:string}>} rows
 */
export function detectGtinConflicts(rows = []) {
  const byGtin = new Map();
  for (const row of rows) {
    const gtin = compact(row?.gtin);
    const part = compact(row?.part_number);
    if (gtin.length < 8 || !/^\d{11}$/.test(part)) continue;
    if (!byGtin.has(gtin)) byGtin.set(gtin, { parts: new Set(), asins: new Set(), markets: new Set() });
    const entry = byGtin.get(gtin);
    entry.parts.add(part);
    if (row?.asin) entry.asins.add(String(row.asin).toUpperCase());
    const market = normalizeMarketKey(row?.marketplace);
    if (market) entry.markets.add(market);
  }
  const conflicts = [];
  let crossMarketplace = 0;
  for (const [gtin, entry] of byGtin) {
    if (entry.parts.size > 1) {
      conflicts.push({ gtin, parts: [...entry.parts].sort(), asins: [...entry.asins].sort() });
      continue;
    }
    if (entry.markets.size > 1) crossMarketplace += 1;
  }
  return {
    gtins: byGtin.size,
    conflicting_gtins: conflicts.length,
    conflicts,
    cross_marketplace_gtins: crossMarketplace
  };
}

/**
 * Which evidence fields are recorded for a candidate, and which are empty.
 * Presence only: this function never decides whether a candidate may activate.
 *
 * @param {Object} row
 * @returns {{ filled: Array<string>, missing: Array<string> }}
 */
export function evidenceFields(row = {}) {
  const filled = [];
  const missing = [];
  const push = (name, ok) => (ok ? filled : missing).push(name);
  push('BRAND', Boolean(String(row.brand || '').trim()));
  push('MANUFACTURER_PART_NUMBER', Boolean(String(row.manufacturer_part_number || '').trim()));
  push('GTIN', /^\d{8,14}$/.test(compact(row.ean_gtin)));
  push('PRODUCT_TITLE', Boolean(String(row.product_title || '').trim()));
  push('INDEPENDENT_EVIDENCE_URL', /^https?:\/\//i.test(String(row.independent_evidence_url || '')));
  push('DELIVERY_NL', row.ships_to_nl === true);
  push('DELIVERY_DE', row.ships_to_de === true);
  return { filled, missing };
}

/**
 * Delivery package for the agent that owns the central matching policy
 * (Fase 116). Rows keep the field names of the owner-release documents and add
 * only the measured evidence gaps and alternative ASINs.
 *
 * @param {Object} input
 * @param {Array<Object>} input.rows evaluated archive rows
 * @param {Map<string, string[]>} [input.alternativesByPartMarket] key `part|market`
 * @param {number} [input.maxRows]
 */
export function buildCandidateDeliveryPackage(input = {}) {
  const rows = Array.isArray(input.rows) ? input.rows : [];
  const alternatives = input.alternativesByPartMarket instanceof Map ? input.alternativesByPartMarket : new Map();
  const maxRows = Number.isSafeInteger(input.maxRows) && input.maxRows > 0 ? input.maxRows : 5000;
  const candidates = [];
  for (const row of rows) {
    if (!row || row.status === 'REJECTED') continue;
    const market = normalizeMarketKey(row.marketplace);
    const part = compact(row.part_number);
    if (!market || !/^\d{11}$/.test(part)) continue;
    const fields = evidenceFields(row);
    const key = `${part}|${market}`;
    candidates.push({
      part_number: part,
      asin: String(row.asin || '').toUpperCase(),
      marketplace: row.marketplace,
      brand: row.brand || null,
      brand_source: row.brand_source || null,
      ean_gtin: row.ean_gtin || null,
      gtin_source: row.gtin_source || null,
      manufacturer_part_number: row.manufacturer_part_number || null,
      manufacturer_part_number_source: row.manufacturer_part_number_source || null,
      product_title: row.product_title || null,
      independent_evidence_url: row.independent_evidence_url || null,
      independent_evidence_scope: row.independent_evidence_scope || null,
      independent_evidence_checked_at: row.independent_evidence_checked_at || null,
      delivery_status: row.delivery_status || null,
      delivery_destination_context: row.delivery_destination_context || null,
      ships_to_nl: row.ships_to_nl === true ? true : (row.ships_to_nl === false ? false : null),
      ships_to_de: row.ships_to_de === true ? true : (row.ships_to_de === false ? false : null),
      delivery_evidence_date: row.delivery_evidence_date || null,
      archive_phase: row.archive_phase || null,
      archive_path: row.archive_path || null,
      checked_at: row.checked_at || null,
      evidence_filled: fields.filled,
      evidence_missing: fields.missing,
      alternative_asins: (alternatives.get(key) || []).filter(asin => asin !== String(row.asin || '').toUpperCase())
    });
    if (candidates.length >= maxRows) break;
  }
  return {
    schema_version: 'amazon-candidate-evidence-package-v1',
    phase: 'WAVE10D',
    generated_at: new Date().toISOString(),
    measured_not_activated: true,
    note: 'Delivered evidence only. The central matching policy, TwoGateVerifier and every activation stay with the Fase 116 owner.',
    candidates
  };
}
