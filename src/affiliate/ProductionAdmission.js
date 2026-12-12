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
  return {
    available: true,
    source: 'PRODUCTION_SNAPSHOT',
    generated_at: payload.generatedAt || payload.generated_at || null,
    parts,
    counts: {
      parts: parts.size,
      offers: Number(payload.active_offers_total || payload.ebay_active_offers_count || 0) || 0,
      ebay_offers: Number(payload.ebay_active_offers_count || 0) || 0,
      amazon_offers: Number(payload.amazon_active_offers_count || 0) || 0
    },
    error: null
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
  const existingList = [...existing].sort();
  const kind = marketplaceKind(normalized);
  const country = marketplaceCountry(normalized);
  const alreadyBuyable = existingList.length > 0;
  const sameMarketplace = normalized ? existing.has(normalized) : false;
  const firsts = [];
  if (!alreadyBuyable) firsts.push(CLAIM_TYPE.FIRST_DIRECT_LINK);
  if (kind === 'EBAY' && !existingList.some(mp => mp.startsWith('ebay.'))) firsts.push(CLAIM_TYPE.FIRST_EBAY_LINK);
  if (kind === 'AMAZON' && !existingList.some(mp => mp.startsWith('amazon.'))) firsts.push(CLAIM_TYPE.FIRST_AMAZON_LINK);
  if (country === 'NL' && !existingList.some(mp => mp.endsWith('.nl'))) firsts.push(CLAIM_TYPE.FIRST_NL_OPPORTUNITY);
  if (country === 'DE' && !existingList.some(mp => mp.endsWith('.de'))) firsts.push(CLAIM_TYPE.FIRST_DE_OPPORTUNITY);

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
