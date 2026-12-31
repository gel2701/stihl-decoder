/**
 * src/affiliate/MarketContext.js
 *
 * Phase DE-1 — Country-specific affiliate market context.
 *
 * One shared technical parts database, two separate commercial markets.
 * The delivery destination is decisive, not the marketplace domain:
 * a listing on eBay.de or Amazon.de that was only proven to ship to the
 * Netherlands is NOT a confirmed German offer, and the reverse is equally true.
 *
 * Rules enforced here:
 *  - `ships_to_nl` and `ships_to_de` are separate facts with separate evidence
 *    and separate verification timestamps.
 *  - A market only shows an offer as direct when that market's shipping fact is
 *    explicitly confirmed AND carries evidence or a verification timestamp.
 *  - A missing fact is `NEEDS_EVIDENCE`; it is never inferred from the
 *    marketplace domain, from a product match, or from the other country.
 *  - Legacy Dutch fields are read through an explicit compatibility map so no
 *    existing Dutch shipping proof is lost, and they are never reused for DE.
 *  - Affiliate identifiers are marketplace-bound: Amazon.nl `srihldecoder2-21`,
 *    Amazon.de `srihldecode00-21`, eBay rotation NL `1346-53482-19255-0`,
 *    eBay rotation DE `707-53477-19255-0`.
 */

import { AmazonAffiliateProvider } from './AmazonAffiliateProvider.js';
import { validateEbayAffiliateUrl } from './EbayOfferStore.js';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { evaluateAmazonLocalDelivery, isAmazonMarketplace } from './AmazonLocalDeliveryPolicy.js';

/** Committed, already-authorized eBay Partner Network campaign. */
export const COMMITTED_EBAY_CAMPAIGN_ID = '5339245312';

export const MARKET_SHIPPING_STATUS = Object.freeze({
  CONFIRMED: 'CONFIRMED',
  NEEDS_EVIDENCE: 'NEEDS_EVIDENCE',
  DOES_NOT_SHIP: 'DOES_NOT_SHIP'
});

export const MARKETS = Object.freeze({
  NL: Object.freeze({
    code: 'NL',
    locale: 'nl-NL',
    label: 'Nederland',
    deliveryCountry: 'NL',
    currency: 'EUR',
    amazon: Object.freeze({
      marketplace: 'amazon.nl',
      display: 'Amazon.nl',
      envTag: 'AMAZON_ASSOCIATE_TAG_NL',
      defaultTag: 'srihldecoder2-21'
    }),
    ebay: Object.freeze({
      marketplaceId: 'EBAY_NL',
      site: 'ebay.nl',
      display: 'eBay.nl',
      rotationId: '1346-53482-19255-0',
      siteId: '146'
    }),
    shipping: Object.freeze({
      flag: 'ships_to_nl',
      evidence: 'shipping_evidence_nl',
      verifiedAt: 'last_shipping_verified_nl',
      cost: 'shipping_cost_nl',
      // Legacy fields that already hold valid Dutch proof in the stores.
      legacyFlag: ['ships_to_nl'],
      legacyStatus: ['shipping_status', 'shipping_to_nl_status'],
      legacyEvidence: ['shipping_evidence_nl', 'shipping_evidence', 'shipping_evidence_url', 'shipping_evidence_description'],
      legacyVerifiedAt: ['last_shipping_verified_nl', 'shipping_checked_at'],
      confirmedStatusValues: ['SHIPS_TO_NL_CONFIRMED'],
      rejectedStatusValues: ['DOES_NOT_SHIP_TO_NL', 'SHIPPING_REJECTED'],
      // The Dutch store already carries offer-level statuses produced by the
      // existing verification pipeline. They stay authoritative for NL so no
      // valid Dutch proof is invalidated by the new per-country model.
      trustExistingStatus: true
    })
  }),
  DE: Object.freeze({
    code: 'DE',
    locale: 'de-DE',
    label: 'Deutschland',
    deliveryCountry: 'DE',
    currency: 'EUR',
    amazon: Object.freeze({
      marketplace: 'amazon.de',
      display: 'Amazon.de',
      envTag: 'AMAZON_ASSOCIATE_TAG_DE',
      defaultTag: 'srihldecode00-21'
    }),
    ebay: Object.freeze({
      marketplaceId: 'EBAY_DE',
      site: 'ebay.de',
      display: 'eBay.de',
      rotationId: '707-53477-19255-0',
      siteId: '77'
    }),
    shipping: Object.freeze({
      flag: 'ships_to_de',
      evidence: 'shipping_evidence_de',
      verifiedAt: 'last_shipping_verified_de',
      cost: 'shipping_cost_de',
      // No legacy German fields exist. Nothing Dutch may stand in for them.
      legacyFlag: [],
      legacyStatus: ['shipping_status_de', 'shipping_to_de_status'],
      legacyEvidence: ['shipping_evidence_de'],
      legacyVerifiedAt: ['last_shipping_verified_de', 'shipping_checked_at_de'],
      confirmedStatusValues: ['SHIPS_TO_DE_CONFIRMED'],
      rejectedStatusValues: ['DOES_NOT_SHIP_TO_DE', 'SHIPPING_REJECTED_DE'],
      // No German pipeline exists yet, so no status may stand in for evidence.
      trustExistingStatus: false
    })
  })
});

/**
 * @param {string} marketCode
 * @returns {typeof MARKETS.NL}
 */
export function getMarket(marketCode) {
  return MARKETS[String(marketCode || 'NL').toUpperCase()] || MARKETS.NL;
}

/**
 * @param {string} locale
 * @returns {'NL'|'DE'}
 */
export function getMarketForLocale(locale) {
  return String(locale || '').toLowerCase().startsWith('de') ? 'DE' : 'NL';
}

/**
 * Amazon associate tag for a marketplace, with strict marketplace isolation.
 * @param {string} marketplace
 * @returns {string}
 */
export function getAmazonTagForMarket(marketplace) {
  const mkt = String(marketplace || 'amazon.nl').trim().toLowerCase();
  const config = mkt === 'amazon.de' ? MARKETS.DE.amazon : MARKETS.NL.amazon;
  const envValue = process.env[config.envTag];
  return (envValue && envValue.trim()) || config.defaultTag;
}

/**
 * eBay campaign id currently authorized for the site.
 * @returns {string}
 */
export function getEbayCampaignId() {
  const envValue = process.env.EBAY_EPN_CAMPAIGN_ID;
  return (envValue && String(envValue).trim()) || COMMITTED_EBAY_CAMPAIGN_ID;
}

/**
 * Whether affiliate output is globally enabled.
 * @returns {boolean}
 */
export function isAffiliateOutputEnabled() {
  return process.env.AFFILIATE_ENABLED !== 'false' && process.env.AFFILIATE_ENABLED !== '0';
}

function firstDefinedValue(source, keys) {
  for (const key of keys) {
    if (source && source[key] !== undefined && source[key] !== null && source[key] !== '') {
      return source[key];
    }
  }
  return undefined;
}

/**
 * Reads one market's shipping fact from an offer without borrowing the other
 * market's fields.
 *
 * @param {Object} offer
 * @param {'NL'|'DE'} marketCode
 * @returns {{ flag: boolean|null, status: string|null, evidence: unknown, verified_at: string|null, cost: number|null, fields: string[] }}
 */
export function readMarketShippingFact(offer, marketCode) {
  const market = getMarket(marketCode);
  const shipping = market.shipping;
  const source = offer && typeof offer === 'object' ? offer : {};
  const fields = [];

  let flag;
  if (source[shipping.flag] === true || source[shipping.flag] === false) {
    flag = source[shipping.flag];
    fields.push(shipping.flag);
  } else {
    const legacy = firstDefinedValue(source, shipping.legacyFlag);
    flag = typeof legacy === 'boolean' ? legacy : null;
    if (flag !== null) fields.push(`legacy:${shipping.legacyFlag.find(key => source[key] === legacy) || shipping.flag}`);
  }

  const status = firstDefinedValue(source, shipping.legacyStatus);
  if (status !== undefined) {
    fields.push(`status:${status}`);
  }

  // Migration of already-produced evidence: when a marketplace pipeline recorded
  // a positive status for this market and no explicit boolean exists, the status
  // is the proof. Only markets that had such a pipeline enable this.
  let statusConfirmed = false;
  if (typeof status === 'string' && shipping.confirmedStatusValues.includes(status)) {
    statusConfirmed = true;
    if (flag === null) {
      flag = true;
      fields.push('status-confirmed');
    }
  }

  const evidence = firstDefinedValue(source, shipping.legacyEvidence) ?? null;
  if (evidence) fields.push('evidence');

  const verifiedAtRaw = firstDefinedValue(source, shipping.legacyVerifiedAt);
  const verified_at = typeof verifiedAtRaw === 'string' ? verifiedAtRaw : null;
  if (verified_at) fields.push('verified_at');

  const rawCost = source[shipping.cost];
  const cost = Number.isFinite(Number(rawCost)) && rawCost !== null && rawCost !== '' ? Number(rawCost) : null;

  return {
    flag,
    status: typeof status === 'string' ? status : null,
    statusConfirmed,
    evidence,
    verified_at,
    cost,
    fields
  };
}

/**
 * Normalizes both markets' shipping facts on a single offer record.
 * Used by the migration audit and by the German rendering layer.
 *
 * @param {Object} offer
 * @returns {{ ships_to_nl: boolean|null, ships_to_de: boolean|null, evidence_nl: unknown, evidence_de: unknown, last_shipping_verified_nl: string|null, last_shipping_verified_de: string|null }}
 */
export function normalizeShippingRecord(offer) {
  const nl = readMarketShippingFact(offer, 'NL');
  const de = readMarketShippingFact(offer, 'DE');
  return {
    ships_to_nl: nl.flag,
    ships_to_de: de.flag,
    evidence_nl: nl.evidence,
    evidence_de: de.evidence,
    last_shipping_verified_nl: nl.verified_at,
    last_shipping_verified_de: de.verified_at
  };
}

/**
 * Evaluates whether an offer may be shown as a direct offer for a market.
 *
 * CONFIRMED requires an explicit positive shipping fact AND evidence or a
 * verification timestamp. A flag without evidence stays NEEDS_EVIDENCE so a
 * future batch job cannot promote an unproven listing by setting one boolean.
 *
 * @param {Object} offer
 * @param {'NL'|'DE'} marketCode
 * @param {number} [now]
 * @returns {{ market: string, status: string, confirmed: boolean, reason: string, evidence_at: string|null, fields: string[], basis?: string, local_marketplace?: boolean, local_marketplace_default?: boolean }}
 */
export function evaluateMarketShipping(offer, marketCode, now = Date.now()) {
  const market = getMarket(marketCode);
  // Wave 10T — Amazon Local Delivery First. Every Amazon offer goes through the
  // single central policy: the local marketplace (amazon.nl in NL, amazon.de in
  // DE) is deliverable by default, an explicit refusal blocks that market, and
  // cross-border delivery still needs separate recorded proof. eBay keeps its
  // own delivery proof rules below unchanged.
  if (offer && typeof offer === 'object' && isAmazonMarketplace(offer.marketplace)) {
    const amazon = evaluateAmazonLocalDelivery(offer, market.code, now);
    return {
      market: market.code,
      status: amazon.confirmed
        ? MARKET_SHIPPING_STATUS.CONFIRMED
        : (amazon.refused ? MARKET_SHIPPING_STATUS.DOES_NOT_SHIP : MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE),
      confirmed: amazon.confirmed,
      reason: amazon.reason,
      evidence_at: amazon.evidence_at,
      fields: [amazon.basis, amazon.local_marketplace ? 'local_marketplace' : 'cross_border'].filter(Boolean),
      basis: amazon.basis,
      local_marketplace: amazon.local_marketplace,
      local_marketplace_default: amazon.local_marketplace_default,
      policy_version: amazon.policy_version
    };
  }
  const fact = readMarketShippingFact(offer, marketCode);
  const statusValues = market.shipping.rejectedStatusValues;

  if (fact.flag === false) {
    return {
      market: market.code,
      status: MARKET_SHIPPING_STATUS.DOES_NOT_SHIP,
      confirmed: false,
      reason: 'SHIPPING_FLAG_FALSE',
      evidence_at: fact.verified_at,
      fields: fact.fields
    };
  }

  if (fact.status && statusValues.includes(fact.status)) {
    return {
      market: market.code,
      status: MARKET_SHIPPING_STATUS.DOES_NOT_SHIP,
      confirmed: false,
      reason: `SHIPPING_STATUS_${fact.status}`,
      evidence_at: fact.verified_at,
      fields: fact.fields
    };
  }

  if (fact.flag !== true) {
    return {
      market: market.code,
      status: MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE,
      confirmed: false,
      reason: fact.status
        ? `SHIPPING_STATUS_${fact.status}`
        : `NO_${market.deliveryCountry}_SHIPPING_FACT`,
      evidence_at: fact.verified_at,
      fields: fact.fields
    };
  }

  // A positive flag alone is not proof. Evidence, a verification timestamp, or
  // (for markets with an existing verification pipeline) a positive status must
  // accompany it, and no contradictory status may exist.
  const statusIsTrustedProof = market.shipping.trustExistingStatus && fact.statusConfirmed;
  if (!fact.evidence && !fact.verified_at && !statusIsTrustedProof) {
    return {
      market: market.code,
      status: MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE,
      confirmed: false,
      reason: `FLAG_WITHOUT_${market.deliveryCountry}_EVIDENCE`,
      evidence_at: null,
      fields: fact.fields
    };
  }

  return {
    market: market.code,
    status: MARKET_SHIPPING_STATUS.CONFIRMED,
    confirmed: true,
    reason: statusIsTrustedProof && !fact.evidence && !fact.verified_at
      ? `SHIPS_TO_${market.deliveryCountry}_CONFIRMED_BY_EXISTING_STATUS`
      : `SHIPS_TO_${market.deliveryCountry}_CONFIRMED`,
    evidence_at: fact.verified_at,
    fields: fact.fields
  };
}

/**
 * Partitions resolved offers into what may be shown for a market.
 *
 * @param {Array<Object>} offers
 * @param {'NL'|'DE'} marketCode
 * @returns {{ direct_offers: Array<Object>, needs_evidence: Array<Object>, excluded: Array<Object> }}
 */
export function partitionOffersForMarket(offers, marketCode) {
  const direct = [];
  const needsEvidence = [];
  const excluded = [];

  for (const offer of (Array.isArray(offers) ? offers : [])) {
    if (!offer || offer.is_direct === false) {
      excluded.push({ offer, evaluation: null });
      continue;
    }
    const evaluation = evaluateMarketShipping(offer, marketCode);
    if (evaluation.confirmed) {
      direct.push({
        ...offer,
        market_shipping_status: evaluation.status,
        market_shipping_evaluated: marketCode,
        delivery_basis: evaluation.basis || null,
        local_marketplace_default: evaluation.local_marketplace_default === true
      });
    } else if (evaluation.status === MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE) {
      needsEvidence.push({ offer, evaluation });
    } else {
      excluded.push({ offer, evaluation });
    }
  }

  return { direct_offers: direct, needs_evidence: needsEvidence, excluded };
}

/**
 * Builds the strictly market-shaped Amazon search fallback.
 * @param {string} partNumber
 * @param {string} partName
 * @param {'NL'|'DE'} marketCode
 * @returns {Object|null}
 */
export function buildAmazonMarketSearchOffer(partNumber, partName, marketCode) {
  const market = getMarket(marketCode);
  const part = PartNormalizer.normalizePartNumber(partNumber);
  if (!part) return null;
  const tag = getAmazonTagForMarket(market.amazon.marketplace);
  if (!tag) return null;
  const provider = new AmazonAffiliateProvider({ partnerTag: tag });
  const url = provider.buildSearchUrl(part, tag, { partName }, {}, market.amazon.marketplace);
  return {
    type: 'SEARCH_FALLBACK',
    provider: 'amazon',
    marketplace: market.amazon.marketplace,
    display_marketplace: market.amazon.display,
    asin: null,
    item_id: null,
    tag,
    url,
    brand: null,
    is_direct: false,
    is_verified: false,
    offer_type: 'SEARCH_LINK',
    market: market.code
  };
}

/**
 * Builds the strictly market-shaped eBay search fallback, reusing the already
 * authorized EPN campaign and the marketplace's own rotation ID.
 *
 * @param {string} partNumber
 * @param {string} partName
 * @param {'NL'|'DE'} marketCode
 * @returns {Object|null}
 */
export function buildEbayMarketSearchOffer(partNumber, partName, marketCode) {
  const market = getMarket(marketCode);
  if (process.env.EBAY_AFFILIATE_ENABLED === 'false' || process.env.EBAY_AFFILIATE_ENABLED === '0') {
    return null;
  }
  const part = PartNormalizer.normalizePartNumber(partNumber);
  if (!part) return null;
  const campaignId = getEbayCampaignId();
  const formattedPart = PartNormalizer.formatPartNumber(part);
  const cleanName = String(partName || '').replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  const query = cleanName ? `STIHL ${formattedPart} ${cleanName}` : `STIHL ${formattedPart}`;

  const url = new URL(`https://${market.ebay.site}/sch/i.html`);
  url.searchParams.set('_nkw', query);
  url.searchParams.set('mkevt', '1');
  url.searchParams.set('mkcid', '1');
  url.searchParams.set('mkrid', market.ebay.rotationId);
  url.searchParams.set('siteid', market.ebay.siteId);
  url.searchParams.set('campid', campaignId);
  url.searchParams.set('toolid', '10049');

  const validation = validateEbayAffiliateUrl(url.toString(), campaignId);
  if (!validation.valid) return null;

  return {
    type: 'SEARCH_FALLBACK',
    provider: 'ebay',
    marketplace: market.ebay.site,
    marketplace_id: market.ebay.marketplaceId,
    display_marketplace: market.ebay.display,
    part_number: part,
    asin: null,
    item_id: null,
    tag: null,
    url: validation.url,
    affiliate_url: validation.url,
    link_type: 'SEARCH_FALLBACK',
    match_type: 'SEARCH_LINK',
    is_direct: false,
    is_verified: false,
    offer_type: 'SEARCH_LINK',
    market: market.code
  };
}

/**
 * Market-shaped search fallbacks, local marketplace first.
 *
 * @param {Object} params
 * @param {string} params.partNumber
 * @param {string} [params.partName]
 * @param {'NL'|'DE'} params.market
 * @returns {Array<Object>}
 */
export function buildMarketSearchOffers({ partNumber, partName = '', market = 'NL' } = {}) {
  const offers = [
    buildEbayMarketSearchOffer(partNumber, partName, market),
    buildAmazonMarketSearchOffer(partNumber, partName, market)
  ].filter(Boolean);
  return offers;
}

/**
 * Local marketplace first, then cross-border marketplaces, then the other
 * provider. Deterministic: never ordered by expected commission.
 *
 * @param {Object} offer
 * @param {'NL'|'DE'} marketCode
 * @returns {number}
 */
export function getMarketOfferRank(offer, marketCode) {
  const market = getMarket(marketCode);
  const provider = String(offer?.provider || 'amazon').toLowerCase();
  const marketplace = String(offer?.marketplace || '').toLowerCase();
  const isLocalMarketplace = marketplace === market.amazon.marketplace
    || marketplace === market.ebay.site
    || (market.code === 'NL' && marketplace === 'bol.com');
  const localProviderRank = provider === 'amazon' && marketplace === market.amazon.marketplace ? 0 : (provider === 'bol' ? 1 : 2);
  if (isLocalMarketplace) return localProviderRank;
  return 3 + localProviderRank;
}

/**
 * @param {Array<Object>} offers
 * @param {'NL'|'DE'} marketCode
 * @returns {Array<Object>}
 */
export function sortOffersForMarket(offers, marketCode) {
  return [...(Array.isArray(offers) ? offers : [])].sort((a, b) => getMarketOfferRank(a, marketCode) - getMarketOfferRank(b, marketCode));
}

/**
 * Verifies that an affiliate URL is market-conform: the domain belongs to the
 * market, and the Amazon tag is the tag of that exact marketplace.
 *
 * @param {string} rawUrl
 * @param {'NL'|'DE'} marketCode
 * @returns {{ valid: boolean, reason: string|null }}
 */
export function validateMarketAffiliateUrl(rawUrl, marketCode) {
  const market = getMarket(marketCode);
  if (typeof rawUrl !== 'string' || !rawUrl) return { valid: false, reason: 'INVALID_URL' };
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'INVALID_URL' };
  }
  const host = parsed.hostname.toLowerCase();
  if (market.code === 'NL' && host === 'partner.bol.com' && parsed.pathname === '/click/click') {
    const s = parsed.searchParams.get('s');
    const f = parsed.searchParams.get('f');
    const dest = parsed.searchParams.get('url') || '';
    if (s !== '1573864' || f !== 'TXL' || !/^https:\/\/(?:www\.)?bol\.com\/nl\//i.test(dest)) {
      return { valid: false, reason: 'BOL_TRACKING_MISMATCH' };
    }
    return { valid: true, reason: null };
  }
  const allowedHosts = [market.amazon.marketplace, market.ebay.site, `www.${market.ebay.site}`, `www.${market.amazon.marketplace}`];
  if (!allowedHosts.includes(host)) {
    return { valid: false, reason: 'MARKETPLACE_DOMAIN_MISMATCH' };
  }
  if (host.includes('amazon.')) {
    const tag = parsed.searchParams.get('tag');
    const expected = getAmazonTagForMarket(market.amazon.marketplace);
    if (!tag || tag !== expected) {
      return { valid: false, reason: 'AMAZON_TAG_MISMATCH' };
    }
  }
  if (host.includes('ebay.')) {
    const validation = validateEbayAffiliateUrl(rawUrl, getEbayCampaignId());
    if (!validation.valid) return { valid: false, reason: validation.reason };
    const rotation = parsed.searchParams.get('mkrid');
    if (rotation !== market.ebay.rotationId) {
      return { valid: false, reason: 'EBAY_ROTATION_MISMATCH' };
    }
  }
  return { valid: true, reason: null };
}

/**
 * Reports which market-specific campaign configuration is still required.
 * No credentials are read from files; only presence of environment variables.
 *
 * @returns {{ ebay: Object, amazon: Object, missing: string[] }}
 */
export function getMarketCampaignConfig() {
  const missing = [];
  const amazon = {};
  for (const [code, market] of Object.entries(MARKETS)) {
    const envValue = process.env[market.amazon.envTag];
    const tag = getAmazonTagForMarket(market.amazon.marketplace);
    amazon[code] = {
      marketplace: market.amazon.marketplace,
      tag,
      source: envValue ? `env:${market.amazon.envTag}` : 'repository-default',
      marketplaceSpecific: tag === market.amazon.defaultTag || Boolean(envValue)
    };
    if (!tag) missing.push(market.amazon.envTag);
  }

  const campaignId = getEbayCampaignId();
  const ebay = {
    campaignId,
    source: process.env.EBAY_EPN_CAMPAIGN_ID ? 'env:EBAY_EPN_CAMPAIGN_ID' : 'committed-store',
    authorizedCampaign: campaignId === COMMITTED_EBAY_CAMPAIGN_ID,
    markets: Object.fromEntries(Object.entries(MARKETS).map(([code, market]) => [code, {
      marketplaceId: market.ebay.marketplaceId,
      site: market.ebay.site,
      rotationId: market.ebay.rotationId,
      // One authorized EPN campaign covers both programs; no extra German
      // campaign is required, but a DE-only sub-ID would improve reporting.
      additionalCampaignRequired: false
    }]))
  };
  if (!ebay.authorizedCampaign) missing.push('EBAY_EPN_CAMPAIGN_ID');

  return { ebay, amazon, missing };
}

/**
 * Audits a set of offers for both markets. Used by the DE-1 report and tests.
 *
 * @param {Array<Object>} offers
 * @returns {Object}
 */
export function auditOffersByMarket(offers) {
  const list = Array.isArray(offers) ? offers : [];
  const result = {
    total: list.length,
    NL: { confirmed: 0, needs_evidence: 0, does_not_ship: 0 },
    DE: { confirmed: 0, needs_evidence: 0, does_not_ship: 0 },
    both: 0,
    none: 0
  };

  for (const offer of list) {
    const nl = evaluateMarketShipping(offer, 'NL');
    const de = evaluateMarketShipping(offer, 'DE');
    if (nl.confirmed) result.NL.confirmed += 1;
    else if (nl.status === MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE) result.NL.needs_evidence += 1;
    else result.NL.does_not_ship += 1;

    if (de.confirmed) result.DE.confirmed += 1;
    else if (de.status === MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE) result.DE.needs_evidence += 1;
    else result.DE.does_not_ship += 1;

    if (nl.confirmed && de.confirmed) result.both += 1;
    if (!nl.confirmed && !de.confirmed) result.none += 1;
  }

  return result;
}
