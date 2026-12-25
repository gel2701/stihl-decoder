/**
 * Video product resolver.
 *
 * Selects relevant products per video from the existing indices and asks the
 * existing affiliate engine (`getPartAffiliateOffers`) for active offers per
 * delivery market. This module never builds an affiliate URL itself and never
 * activates an offer. Missing offers become NEEDS_EVIDENCE work items.
 *
 * Product selection is content-driven:
 * - explicit owner-approved products come from the registry;
 * - topic rules are evaluated round-robin so one category (for example service
 *   kits) cannot fill all five slots and hide a relevant spark plug or chain;
 * - model-specific candidates can require a proven fitment for the video's
 *   machine/attachment context; a specific part is never presented as
 *   universally fitting.
 */

import {
  MAX_PRIMARY_PRODUCTS,
  VIDEO_COMMERCE_VERIFIED_ON,
  VIDEO_TOPIC_PRODUCT_RULES,
  findTopicRuleParts,
  getVideoCommerceEntry,
  listVideoCommerceEntries,
  resolveProductIdentity
} from './VideoCommerceRegistry.js';
import { getPartAffiliateOffers } from '../search/IntelligentPartsSearchEngine.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import {
  evaluateMarketShipping,
  getAmazonTagForMarket,
  getEbayCampaignId,
  validateMarketAffiliateUrl
} from '../affiliate/MarketContext.js';
import { MARKET_SHIPPING_STATUS } from '../affiliate/MarketContext.js';
import { loadNeedsEvidenceLedger, needsEvidenceKey } from '../affiliate/NeedsEvidenceLedger.js';

export const VIDEO_MARKETS = Object.freeze(['NL', 'DE']);

const MARKETPLACE_DOMAINS_FOR_MARKET = Object.freeze({
  NL: Object.freeze(['amazon.nl', 'ebay.nl', 'amazon.de', 'ebay.de']),
  DE: Object.freeze(['amazon.de', 'ebay.de', 'amazon.nl', 'ebay.nl'])
});

const fitmentCache = new Map();

function normalizeMarket(marketCode) {
  return String(marketCode || 'NL').trim().toUpperCase() === 'DE' ? 'DE' : 'NL';
}

function hostnameOf(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function getFitmentInfo(partNumber) {
  if (fitmentCache.has(partNumber)) return fitmentCache.get(partNumber);
  let models = [];
  try {
    if (typeof PartCatalogResolver?.getPartCompatibilitySummary === 'function') {
      const summary = PartCatalogResolver.getPartCompatibilitySummary(partNumber);
      const raw = Array.isArray(summary?.compatible_models) ? summary.compatible_models : [];
      models = raw.map((model) => String(model?.model_name || model?.model_id || '')
        .replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase())
        .filter(Boolean);
    }
  } catch {
    models = [];
  }
  const unique = [...new Set(models)];
  const info = { compatible_models: unique, count: unique.length };
  fitmentCache.set(partNumber, info);
  return info;
}

function matchesFitmentPattern(info, pattern) {
  if (!pattern) return true;
  let regex;
  try {
    regex = new RegExp(pattern, 'i');
  } catch {
    return false;
  }
  return (info.compatible_models || []).some((model) => regex.test(model));
}

/**
 * Defense-in-depth check on an offer that the existing engine already gated:
 * ACTIVE, direct, verified, correct marketplace domain, authorized campaign
 * configuration, and a confirmed delivery fact for the requested market.
 */
export function isOfferEligibleForMarket(offer, marketCode) {
  if (!offer || typeof offer !== 'object') return { eligible: false, reason: 'NO_OFFER' };
  const market = normalizeMarket(marketCode);
  if (offer.is_direct !== true) return { eligible: false, reason: 'NOT_DIRECT' };
  if (offer.is_verified !== true) return { eligible: false, reason: 'NOT_VERIFIED' };
  if (offer.status && String(offer.status).toUpperCase() !== 'ACTIVE') {
    return { eligible: false, reason: 'NOT_ACTIVE' };
  }
  const rawUrl = offer.url || offer.affiliate_url || offer.itemAffiliateWebUrl;
  if (typeof rawUrl !== 'string' || !rawUrl.startsWith('https://')) {
    return { eligible: false, reason: 'INVALID_URL' };
  }
  const host = hostnameOf(rawUrl);
  if (!host || !MARKETPLACE_DOMAINS_FOR_MARKET[market].includes(host)) {
    return { eligible: false, reason: 'MARKETPLACE_DOMAIN_MISMATCH' };
  }
  // Validate the affiliate configuration of the offer's own marketplace. The
  // tag/campaign are read from the existing configuration, never hardcoded here.
  const ownMarket = host.endsWith('.de') ? 'DE' : 'NL';
  if (host.startsWith('amazon.')) {
    const tag = new URL(rawUrl).searchParams.get('tag');
    if (!tag || tag !== getAmazonTagForMarket(host)) {
      return { eligible: false, reason: 'AMAZON_TAG_MISMATCH' };
    }
    if (ownMarket === market) {
      const urlCheck = validateMarketAffiliateUrl(rawUrl, market);
      if (!urlCheck.valid) return { eligible: false, reason: urlCheck.reason || 'MARKET_URL_INVALID' };
    }
  } else if (host.startsWith('ebay.')) {
    const campid = new URL(rawUrl).searchParams.get('campid');
    if (!campid || campid !== getEbayCampaignId()) {
      return { eligible: false, reason: 'EBAY_CAMPAIGN_MISMATCH' };
    }
  }
  // Use the existing delivery evaluation. When the resolver produced an offer
  // without explicit shipping fields, the existing market gate already
  // filtered it; do not invent a shipping fact.
  const hasExplicitShippingFact = market === 'NL'
    ? (offer.ships_to_nl !== undefined || offer.shipping_status !== undefined)
    : (offer.ships_to_de !== undefined || offer.shipping_status_de !== undefined);
  if (hasExplicitShippingFact) {
    const evaluation = evaluateMarketShipping(offer, market);
    if (!evaluation.confirmed) {
      return { eligible: false, reason: evaluation.status || MARKET_SHIPPING_STATUS.NEEDS_EVIDENCE };
    }
  }
  return { eligible: true, reason: null, url: rawUrl, host, marketplace: host };
}

function offerIdentity(offer) {
  return offer.item_id || offer.asin || offer.offer_id || offer.url || 'unknown';
}

function toPublicOffer(offer, market) {
  const rawUrl = offer.url || offer.affiliate_url || offer.itemAffiliateWebUrl;
  return {
    offer_id: offerIdentity(offer),
    provider: offer.provider || (String(offer.marketplace || '').startsWith('ebay') ? 'ebay' : 'amazon'),
    marketplace: String(offer.marketplace || '').toLowerCase(),
    url: rawUrl,
    is_direct: true,
    is_verified: true,
    status: 'ACTIVE',
    delivery_market: market,
    title: offer.title || offer.raw_product_title || null,
    brand: offer.brand || null,
    item_price: Number.isFinite(Number(offer.item_price)) ? Number(offer.item_price) : null,
    currency: offer.currency || 'EUR',
    offer_type: offer.offer_type || (offer.provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : 'DIRECT_ASIN'),
    package_class: offer.package_class || null
  };
}

/**
 * Resolve products for one video. `resolveOffers` is injectable so tests and
 * the dashboard can reuse the same logic without network or environment setup.
 */
export function resolveVideoProducts({
  videoKey,
  resolveOffers = getPartAffiliateOffers,
  markets = VIDEO_MARKETS,
  maxPrimary = MAX_PRIMARY_PRODUCTS,
  ruleLimit = 200
} = {}) {
  const entry = getVideoCommerceEntry(videoKey);
  if (!entry) return null;

  const products = [];
  const seenParts = new Set();
  const missingOffers = [];
  const fitmentRules = new Set(entry.fitment_filter_rules || []);

  const addProduct = ({ partNumber, role, priority, source, ruleId = null, requiresActiveOffer = false }) => {
    if (!partNumber || seenParts.has(partNumber)) return false;
    const identity = resolveProductIdentity(partNumber);
    if (!identity) return false;

    const fitment = getFitmentInfo(identity.part_number);
    if (entry.fitment_model_pattern && ruleId && fitmentRules.has(ruleId)
      && !matchesFitmentPattern(fitment, entry.fitment_model_pattern)) {
      return false;
    }

    const productMarkets = {};
    let hasAnyActiveOffer = false;
    for (const marketCode of markets) {
      const market = normalizeMarket(marketCode);
      let resolved = null;
      try {
        resolved = resolveOffers(identity.part_number, identity.name, { market });
      } catch {
        resolved = null;
      }
      const directOffers = Array.isArray(resolved?.direct_offers) ? resolved.direct_offers : [];
      const eligibleOffers = [];
      const seenOfferIds = new Set();
      let blockedReason = null;
      for (const offer of directOffers) {
        const check = isOfferEligibleForMarket(offer, market);
        if (!check.eligible) {
          if (!blockedReason) blockedReason = check.reason;
          continue;
        }
        const id = offerIdentity(offer);
        if (seenOfferIds.has(id)) continue;
        seenOfferIds.add(id);
        eligibleOffers.push(toPublicOffer(offer, market));
      }
      if (eligibleOffers.length > 0) hasAnyActiveOffer = true;
      productMarkets[market] = {
        active_offers: eligibleOffers,
        offer_status: eligibleOffers.length > 0 ? 'ACTIVE' : 'NEEDS_EVIDENCE',
        verification_status: eligibleOffers.length > 0 ? 'ACTIVE_VERIFIED' : 'NEEDS_EVIDENCE',
        blocked_reason: eligibleOffers.length > 0 ? null : (blockedReason || 'NO_ACTIVE_OFFER'),
        durable_link_path: market === 'DE' ? identity.catalog_landing_de : identity.catalog_landing_nl,
        landing_page: `https://www.stihldecoder.nl${market === 'DE' ? identity.catalog_landing_de : identity.catalog_landing_nl}`
      };
    }
    if (requiresActiveOffer && !hasAnyActiveOffer) return false;

    const hasProvenFitment = fitment.count > 0;
    const fitmentModelMatches = entry.fitment_model_pattern
      ? fitment.compatible_models.filter((model) => matchesFitmentPattern({ compatible_models: [model] }, entry.fitment_model_pattern))
      : [];
    const compatibility = identity.source === 'maintenance-accessories-catalog'
      ? 'Productinformatie; geen modelspecifieke fitment bewezen in de bestaande index. Controleer jouw machine en uitvoering.'
      : (hasProvenFitment
          ? `Bevestigde compatibiliteit met ${fitment.count} geregistreerd(e) model(len) volgens de bestaande fitmentindex; controleer jouw model en uitvoering.`
          : 'Geen modelspecifieke fitment bewezen in de bestaande index; niet universeel passend.');

    const product = {
      ...identity,
      role,
      source_rule: ruleId,
      source,
      commercial_priority: priority,
      compatibility,
      compatibility_status: hasProvenFitment ? 'PROVEN_FITMENT' : 'NO_PROVEN_FITMENT',
      compatible_models: fitment.compatible_models.slice(0, 12),
      fitment_model_pattern: entry.fitment_model_pattern || null,
      fitment_model_matches: fitmentModelMatches.slice(0, 12),
      compatible_models_count: fitment.count,
      markets: productMarkets,
      has_active_offer: hasAnyActiveOffer,
      last_commercial_verification_date: identity.last_verified || VIDEO_COMMERCE_VERIFIED_ON
    };
    if (!hasAnyActiveOffer) {
      missingOffers.push({
        part_number: identity.part_number,
        product_id: identity.product_id,
        product_name: identity.name,
        video_key: videoKey,
        status: 'NEEDS_EVIDENCE',
        missing_markets: markets.map(normalizeMarket).filter((m) => productMarkets[m].active_offers.length === 0),
        existing_workqueue: identity.affiliate_admission === 'NEEDS_EVIDENCE' ? 'data/maintenance_accessory_candidates.json' : null,
        next_evidence_step: 'Bestaande affiliate-engine en Two-Gate-beoordeling vereisen een gedateerd bewijs- en leveringsfeit; geen automatische activatie.'
      });
    } else {
      for (const marketCode of markets) {
        const market = normalizeMarket(marketCode);
        if (productMarkets[market].active_offers.length === 0) {
          missingOffers.push({
            part_number: identity.part_number,
            product_id: identity.product_id,
            product_name: identity.name,
            video_key: videoKey,
            status: 'MISSING_MARKET_COVERAGE',
            missing_markets: [market],
            existing_workqueue: null,
            next_evidence_step: 'Gebruik de bestaande commerciële wachtrij voor marktdekking; geen cross-border-levering claimen.'
          });
        }
      }
    }
    seenParts.add(partNumber);
    products.push(product);
    return true;
  };

  // 1. Explicit product identities from the registry.
  for (const ref of entry.product_refs) {
    addProduct({
      partNumber: ref.partNumber,
      role: ref.role || 'primary',
      priority: Number.isFinite(Number(ref.priority)) ? Number(ref.priority) : 50,
      source: ref.source || 'video-commerce-registry',
      requiresActiveOffer: false
    });
  }

  // 2. Topic-derived candidates from the existing part index. A candidate is
  // only added when the existing engine returns a proven active offer. We use a
  // round-robin per topic rule so every relevant category is represented before
  // a second product from the same category fills the remaining slot.
  const queues = new Map();
  for (const ruleId of entry.topic_rules) {
    if (!VIDEO_TOPIC_PRODUCT_RULES[ruleId]) continue;
    const candidates = findTopicRuleParts(ruleId, { limit: ruleLimit });
    // Prefer products with a proven fitment in the existing fitment index;
    // within that group keep a topic-specific order (TrimCut heads first for
    // the TrimCut video).
    candidates.sort((a, b) => {
      const fitA = getFitmentInfo(a.part_number).count > 0 ? 0 : 1;
      const fitB = getFitmentInfo(b.part_number).count > 0 ? 0 : 1;
      if (fitA !== fitB) return fitA - fitB;
      if (ruleId === 'mowing-head') {
        const aTrim = /trimcut/i.test(String(resolveProductIdentity(a.part_number)?.name || '')) ? 0 : 1;
        const bTrim = /trimcut/i.test(String(resolveProductIdentity(b.part_number)?.name || '')) ? 0 : 1;
        if (aTrim !== bTrim) return aTrim - bTrim;
      }
      return 0;
    });
    queues.set(ruleId, candidates);
  }
  let addedInRound = true;
  while (products.length < maxPrimary && addedInRound && queues.size > 0) {
    addedInRound = false;
    for (const ruleId of entry.topic_rules) {
      if (products.length >= maxPrimary) break;
      const queue = queues.get(ruleId);
      if (!queue || queue.length === 0) continue;
      while (queue.length > 0) {
        const candidate = queue.shift();
        if (seenParts.has(candidate.part_number)) continue;
        const added = addProduct({
          partNumber: candidate.part_number,
          role: 'primary',
          priority: candidate.commercial_priority,
          source: 'parts-index',
          ruleId,
          requiresActiveOffer: true
        });
        if (added) {
          addedInRound = true;
          break;
        }
      }
    }
  }

  products.sort((a, b) => {
    if (b.commercial_priority !== a.commercial_priority) return b.commercial_priority - a.commercial_priority;
    if (Number(b.has_active_offer) !== Number(a.has_active_offer)) return Number(b.has_active_offer) - Number(a.has_active_offer);
    return a.part_number.localeCompare(b.part_number);
  });

  const primary = products.slice(0, maxPrimary);
  const additional = products.slice(maxPrimary);

  return {
    schema_version: 1,
    video: entry,
    video_key: entry.video_key,
    youtube_id: entry.youtube_id,
    youtube_url: entry.youtube_url,
    markets: markets.map(normalizeMarket),
    primary_products: primary,
    additional_products: additional,
    missing_offers: missingOffers,
    product_count: products.length,
    active_offer_count: primary.reduce((sum, product) => sum + Object.values(product.markets)
      .reduce((inner, marketEntry) => inner + marketEntry.active_offers.length, 0), 0),
    resolved_at: new Date().toISOString()
  };
}

/**
 * Resolve every video in the central registry.
 */
export function resolveAllVideoProducts(options = {}) {
  const entries = listVideoCommerceEntries();
  const results = entries.map((entry) => resolveVideoProducts({ ...options, videoKey: entry.video_key })).filter(Boolean);
  // Annotate each product with the panel offer status used by the dashboard.
  for (const result of results) {
    for (const product of [...result.primary_products, ...result.additional_products]) {
      const statuses = Object.values(product.markets).map((entry) => entry.offer_status);
      product.offer_status = statuses.every((status) => status === 'ACTIVE')
        ? 'ACTIVE'
        : (statuses.some((status) => status === 'ACTIVE') ? 'PARTIAL_COVERAGE' : 'NEEDS_EVIDENCE');
    }
  }
  return results;
}

/**
 * Reuse the existing NEEDS_EVIDENCE ledger keys for missing video offers.
 * Read-only: reports which missing products are already in the central ledger
 * or the maintenance candidate workqueue. It never activates or publishes.
 */
export function findExistingWorkqueueReferences(resolved, { ledgerPath } = {}) {
  const ledger = loadNeedsEvidenceLedger(ledgerPath);
  const ledgerItems = Object.values(ledger.items || {});
  return (resolved?.missing_offers || []).map((missing) => {
    const ledgerHits = ledgerItems
      .filter((item) => item.part_number === missing.part_number)
      .map((item) => needsEvidenceKey(item.marketplace, item.item_id || item.asin, item.part_number));
    return { ...missing, ledger_references: ledgerHits };
  });
}
