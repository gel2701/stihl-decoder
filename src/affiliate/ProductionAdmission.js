/**
 * src/affiliate/ProductionAdmission.js
 *
 * Wave 8I — production-first admission.
 *
 * Wave 8H wrote 233 new ACTIVE offers to the repository store, but only 33 of
 * them were new first buy links on production. The difference came from
 * publishing against the repository store instead of the live snapshot.
 *
 * This module answers one question before an offer is called new: does the
 * live production snapshot already give this part a buy link, and in which
 * marketplace? When the snapshot is not available, no first-purchase claim is
 * admissible at all — the offer is reported as `UNVERIFIED_CLAIM`.
 */

export const CLAIM_TYPE = Object.freeze({
  FIRST_DIRECT_LINK: 'FIRST_DIRECT_LINK',
  FIRST_EBAY_LINK: 'FIRST_EBAY_LINK',
  FIRST_AMAZON_LINK: 'FIRST_AMAZON_LINK',
  FIRST_NL_OPPORTUNITY: 'FIRST_NL_OPPORTUNITY',
  FIRST_DE_OPPORTUNITY: 'FIRST_DE_OPPORTUNITY',
  ADDITIONAL_OFFER: 'ADDITIONAL_OFFER'
});

export const ADMISSION_BLOCKER = Object.freeze({
  PRODUCTION_DATA_UNAVAILABLE: 'PRODUCTION_DATA_UNAVAILABLE',
  PART_NUMBER_INVALID: 'PART_NUMBER_INVALID',
  PART_ALREADY_BUYABLE: 'PART_ALREADY_BUYABLE',
  MARKETPLACE_ALREADY_COVERED: 'MARKETPLACE_ALREADY_COVERED'
});

const compact = value => String(value ?? '').replace(/\D/g, '');

export function normalizeMarketplace(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (raw === 'ebay_nl' || raw === 'ebay.nl' || raw === 'nl' || raw === 'ebay-nl') return 'ebay.nl';
  if (raw === 'ebay_de' || raw === 'ebay.de' || raw === 'de' || raw === 'ebay-de') return 'ebay.de';
  if (raw === 'amazon_nl' || raw === 'amazon.nl' || raw === 'amazon-nl') return 'amazon.nl';
  if (raw === 'amazon_de' || raw === 'amazon.de' || raw === 'amazon-de') return 'amazon.de';
  return raw;
}

export function marketplaceKind(marketplace) {
  const normalized = normalizeMarketplace(marketplace);
  if (!normalized) return null;
  if (normalized.startsWith('ebay.')) return 'EBAY';
  if (normalized.startsWith('amazon.')) return 'AMAZON';
  return 'OTHER';
}

export function marketplaceCountry(marketplace) {
  const normalized = normalizeMarketplace(marketplace);
  if (!normalized || !normalized.includes('.')) return null;
  return normalized.split('.').pop().toUpperCase();
}

/**
 * Builds an admission snapshot from the public production endpoint
 * `/api/database-monitor/buyable-parts.json`.
 *
 * @param {Object} payload
 * @param {Object} [options]
 * @returns {{ available: boolean, source: string, generated_at: string|null, parts: Map<string, Set<string>>, counts: Object }}
 */
export function buildProductionSnapshot(payload, { requiredFields = ['buyable_part_numbers', 'marketplace_by_part'] } = {}) {
  const missing = requiredFields.filter(field => payload?.[field] == null);
  if (!payload || typeof payload !== 'object' || missing.length > 0) {
    return {
      available: false,
      source: 'PRODUCTION_SNAPSHOT',
      generated_at: payload?.generatedAt || payload?.generated_at || null,
      parts: new Map(),
      counts: { parts: 0, offers: 0 },
      error: missing.length > 0 ? `MISSING_FIELDS:${missing.join(',')}` : 'PAYLOAD_INVALID'
    };
  }
  const parts = new Map();
  const marketplaceByPart = payload.marketplace_by_part && typeof payload.marketplace_by_part === 'object'
    ? payload.marketplace_by_part
    : {};
  for (const [rawPart, marketplaces] of Object.entries(marketplaceByPart)) {
    const pn = compact(rawPart);
    if (!/^\d{11}$/.test(pn)) continue;
    const set = new Set();
    for (const marketplace of (Array.isArray(marketplaces) ? marketplaces : [])) {
      const normalized = normalizeMarketplace(marketplace);
      if (normalized) set.add(normalized);
    }
    parts.set(pn, set);
  }
  for (const rawPart of (payload.buyable_part_numbers || [])) {
    const pn = compact(rawPart);
    if (!/^\d{11}$/.test(pn)) continue;
    if (!parts.has(pn)) parts.set(pn, new Set());
  }
  // Wave 10H: optional delivery-market map (`nl`/`de`) gives real per-country
  // coverage, including cross-border shipping proof. Older payloads keep the
  // provider-market fallback above.
  const deliveryParts = new Map();
  const hasDeliveryMap = payload.delivery_markets_by_part && typeof payload.delivery_markets_by_part === 'object'
    && Object.keys(payload.delivery_markets_by_part).length > 0;
  if (hasDeliveryMap) {
    for (const [rawPart, markets] of Object.entries(payload.delivery_markets_by_part)) {
      const pn = compact(rawPart);
      if (!/^\d{11}$/.test(pn)) continue;
      const set = new Set();
      for (const market of (Array.isArray(markets) ? markets : [])) {
        const value = String(market || '').toLowerCase();
        if (value === 'nl' || value === 'de') set.add(value);
      }
      if (set.size > 0) deliveryParts.set(pn, set);
    }
  }
  return {
    available: true,
    source: 'PRODUCTION_SNAPSHOT',
    generated_at: payload.generatedAt || payload.generated_at || null,
    parts,
    delivery_parts: hasDeliveryMap ? deliveryParts : null,
    counts: {
      parts: parts.size,
      declared_unique_parts: payload.unique_parts_count ?? null,
      declared_buyable_parts: Array.isArray(payload.buyable_part_numbers) ? payload.buyable_part_numbers.length : null,
      offers: Number(payload.active_offers_total || payload.ebay_active_offers_count || 0) || 0,
      ebay_offers: Number(payload.ebay_active_offers_count || 0) || 0,
      amazon_offers: Number(payload.amazon_active_offers_count || 0) || 0
    },
    error: null
  };
}

/**
 * Wave 10H — decides whether a production snapshot may steer queues and prove
 * a first buy link. A missing, empty, stale or inconsistent snapshot is not
 * trusted; callers must then record no first-purchase claim.
 *
 * @param {Object} snapshot result of buildProductionSnapshot
 * @param {Object} [options]
 * @param {number} [options.now]
 * @param {number} [options.maxAgeHours=24]
 */
export function assessProductionSnapshot(snapshot, { now = Date.now(), maxAgeHours = 24 } = {}) {
  const reasons = [];
  if (!snapshot || snapshot.available !== true) {
    return { reliable: false, reasons: ['SNAPSHOT_UNAVAILABLE'], age_hours: null, generated_at: null };
  }
  const parts = snapshot.parts instanceof Map ? snapshot.parts : new Map();
  if (parts.size === 0) reasons.push('EMPTY_SNAPSHOT');
  const generatedAt = snapshot.generated_at || null;
  const generatedMs = Date.parse(generatedAt || '');
  let ageHours = null;
  if (!Number.isFinite(generatedMs)) {
    reasons.push('MISSING_GENERATED_AT');
  } else {
    ageHours = Number((((Number(now) - generatedMs) / 3600000)).toFixed(2));
    if (ageHours > Math.max(0, Number(maxAgeHours) || 0)) reasons.push('STALE_SNAPSHOT');
    if (ageHours < -1) reasons.push('FUTURE_GENERATED_AT');
  }
  const declaredUnique = Number(snapshot.counts?.declared_unique_parts);
  if (Number.isFinite(declaredUnique) && declaredUnique !== parts.size) reasons.push('INCONSISTENT_SNAPSHOT_COUNT');
  let marketCount = 0;
  for (const markets of parts.values()) marketCount += markets instanceof Set ? markets.size : 0;
  if (parts.size > 0 && marketCount === 0) reasons.push('MISSING_MARKET_COVERAGE');
  return { reliable: reasons.length === 0, reasons, age_hours: ageHours, generated_at: generatedAt };
}

export function summarizeProductionSnapshot(snapshot) {
  const byMarket = {};
  const nl = new Set();
  const de = new Set();
  const parts = snapshot?.parts instanceof Map ? snapshot.parts : new Map();
  for (const [pn, rawMarkets] of parts.entries()) {
    for (const raw of (rawMarkets instanceof Set ? rawMarkets : [])) {
      const market = normalizeMarketplace(raw);
      if (!market) continue;
      byMarket[market] = (byMarket[market] || 0) + 1;
      if (market.endsWith('.nl')) nl.add(pn);
      if (market.endsWith('.de')) de.add(pn);
    }
  }
  const delivery = snapshot?.delivery_parts instanceof Map ? snapshot.delivery_parts : null;
  const deliveryNl = delivery ? [...delivery.values()].filter(set => set.has('nl')).length : nl.size;
  const deliveryDe = delivery ? [...delivery.values()].filter(set => set.has('de')).length : de.size;
  return {
    unique_parts: parts.size,
    nl_parts: deliveryNl,
    de_parts: deliveryDe,
    by_marketplace: byMarket,
    delivery_market_aware: Boolean(delivery),
    ebay_parts: [...parts.entries()].filter(([, markets]) => [...(markets || [])].some(m => String(m).startsWith('ebay.'))).length,
    amazon_parts: [...parts.entries()].filter(([, markets]) => [...(markets || [])].some(m => String(m).startsWith('amazon.'))).length
  };
}

/**
 * Classifies an offer against production. Every first-* flag is listed, and
 * `claim_type` is the most specific one.
 *
 * @param {Object} input
 * @param {string} input.partNumber
 * @param {string} input.marketplace
 * @param {Object} input.production snapshot from buildProductionSnapshot
 * @returns {Object}
 */
export function classifyProductionClaim({ partNumber, marketplace, production }) {
  const pn = compact(partNumber);
  if (!/^\d{11}$/.test(pn)) {
    return { admissible: false, claim_type: null, blocker: ADMISSION_BLOCKER.PART_NUMBER_INVALID, part_number: pn };
  }
  if (!production || production.available !== true) {
    return {
      admissible: false,
      claim_type: null,
      blocker: ADMISSION_BLOCKER.PRODUCTION_DATA_UNAVAILABLE,
      part_number: pn,
      note: 'No live production snapshot: a first-purchase claim may not be recorded.'
    };
  }
  const normalized = normalizeMarketplace(marketplace);
  const existing = production.parts.get(pn) || new Set();
  const delivery = production.delivery_parts instanceof Map ? (production.delivery_parts.get(pn) || new Set()) : null;
  const existingList = delivery ? [...delivery].sort() : [...existing].sort();
  const kind = marketplaceKind(normalized);
  const country = marketplaceCountry(normalized);
  const alreadyBuyable = existing.size > 0 || existingList.length > 0;
  const sameMarketplace = normalized ? existing.has(normalized) : false;
  const nlCovered = delivery ? delivery.has('nl') : existingList.some(mp => mp.endsWith('.nl'));
  const deCovered = delivery ? delivery.has('de') : existingList.some(mp => mp.endsWith('.de'));
  const providerKnown = existing.size > 0;
  const kindCovered = kind === 'EBAY'
    ? (providerKnown ? [...existing].some(mp => mp.startsWith('ebay.')) : alreadyBuyable)
    : (kind === 'AMAZON'
      ? (providerKnown ? [...existing].some(mp => mp.startsWith('amazon.')) : alreadyBuyable)
      : false);
  const firsts = [];
  if (!alreadyBuyable) firsts.push(CLAIM_TYPE.FIRST_DIRECT_LINK);
  if (kind === 'EBAY' && !kindCovered) firsts.push(CLAIM_TYPE.FIRST_EBAY_LINK);
  if (kind === 'AMAZON' && !kindCovered) firsts.push(CLAIM_TYPE.FIRST_AMAZON_LINK);
  if (country === 'NL' && !nlCovered) firsts.push(CLAIM_TYPE.FIRST_NL_OPPORTUNITY);
  if (country === 'DE' && !deCovered) firsts.push(CLAIM_TYPE.FIRST_DE_OPPORTUNITY);

  let claimType = CLAIM_TYPE.ADDITIONAL_OFFER;
  if (firsts.includes(CLAIM_TYPE.FIRST_DIRECT_LINK)) claimType = CLAIM_TYPE.FIRST_DIRECT_LINK;
  else if (firsts.includes(CLAIM_TYPE.FIRST_EBAY_LINK)) claimType = CLAIM_TYPE.FIRST_EBAY_LINK;
  else if (firsts.includes(CLAIM_TYPE.FIRST_AMAZON_LINK)) claimType = CLAIM_TYPE.FIRST_AMAZON_LINK;
  else if (firsts.length > 0) claimType = firsts[0];

  return {
    admissible: true,
    part_number: pn,
    marketplace: normalized,
    claim_type: claimType,
    firsts,
    production_marketplaces: existingList,
    already_buyable: alreadyBuyable,
    same_marketplace_already_covered: sameMarketplace,
    blocker: sameMarketplace ? ADMISSION_BLOCKER.MARKETPLACE_ALREADY_COVERED : (alreadyBuyable ? ADMISSION_BLOCKER.PART_ALREADY_BUYABLE : null)
  };
}

/**
 * Counts claims for a list of offers. Duplicate claims for the same part in one
 * batch are counted once, so parallel batches cannot inflate the number of
 * first buy links.
 *
 * @param {Array<{part_number:string, marketplace:string}>} offers
 * @param {Object} production
 */
export function summarizeProductionClaims(offers = [], production) {
  const summary = {
    production_available: production?.available === true,
    production_generated_at: production?.generated_at || null,
    offers: 0,
    admissible: 0,
    inadmissible: 0,
    unique_parts: 0,
    first_direct_link: 0,
    first_ebay_link: 0,
    first_amazon_link: 0,
    first_nl_opportunity: 0,
    first_de_opportunity: 0,
    additional_offer: 0,
    claims: [],
    blocked: {}
  };
  const seenParts = new Set();
  const seenFirsts = new Set();
  for (const offer of offers) {
    const claim = classifyProductionClaim({
      partNumber: offer?.part_number,
      marketplace: offer?.marketplace,
      production
    });
    summary.offers += 1;
    if (!claim.admissible) {
      summary.inadmissible += 1;
      summary.blocked[claim.blocker] = (summary.blocked[claim.blocker] || 0) + 1;
      summary.claims.push(claim);
      continue;
    }
    summary.admissible += 1;
    seenParts.add(claim.part_number);
    for (const first of claim.firsts) {
      const key = `${claim.part_number}|${first}`;
      if (seenFirsts.has(key)) continue;
      seenFirsts.add(key);
      if (first === CLAIM_TYPE.FIRST_DIRECT_LINK) summary.first_direct_link += 1;
      else if (first === CLAIM_TYPE.FIRST_EBAY_LINK) summary.first_ebay_link += 1;
      else if (first === CLAIM_TYPE.FIRST_AMAZON_LINK) summary.first_amazon_link += 1;
      else if (first === CLAIM_TYPE.FIRST_NL_OPPORTUNITY) summary.first_nl_opportunity += 1;
      else if (first === CLAIM_TYPE.FIRST_DE_OPPORTUNITY) summary.first_de_opportunity += 1;
    }
    if (claim.claim_type === CLAIM_TYPE.ADDITIONAL_OFFER) summary.additional_offer += 1;
    summary.claims.push(claim);
  }
  summary.unique_parts = seenParts.size;
  return summary;
}
