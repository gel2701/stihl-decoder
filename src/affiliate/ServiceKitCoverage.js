/**
 * src/affiliate/ServiceKitCoverage.js
 *
 * Wave 8 — Service Kit commercial coverage (pure, no IO).
 *
 * Doel: één feitelijke definitie van "deze onderhoudsset is direct koopbaar".
 * Een set is direct koopbaar wanneer er voor het OEM-onderdeelnummer van de set
 * minstens één reeds toegestane directe aanbieding bestaat (Amazon of eBay).
 * Een zoekfallback telt nooit mee. De functie leest uitsluitend de al
 * vastgestelde ACTIVE/opgeloste aanbiedingen en doet zelf geen matching.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';

export const SERVICE_KIT_COVERAGE_STATES = Object.freeze({
  DIRECT_BUY: 'DIRECT_BUY',
  NO_DIRECT_OFFER: 'NO_DIRECT_OFFER',
  NO_PART_NUMBER: 'NO_PART_NUMBER'
});

const key = (value) => PartNormalizer.normalizePartNumber(value) || '';

function toOfferList(map, partNumber) {
  if (!map || !partNumber) return [];
  const value = typeof map.get === 'function' ? map.get(partNumber) : map[partNumber];
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function directUrlOf(offer) {
  if (!offer || typeof offer !== 'object') return null;
  if (offer.is_direct === false) return null;
  if (offer.link_type && offer.link_type !== 'DIRECT_OFFER' && offer.link_type !== 'DIRECT_EBAY_ITEM') return null;
  return offer.url || offer.affiliate_url || offer.item_url || offer.direct_affiliate_url || null;
}

function isDirectOffer(offer) {
  return Boolean(directUrlOf(offer));
}

function marketplaceOf(offer, fallback) {
  return String(offer.marketplace || offer.marketplace_id || fallback || '').toLowerCase();
}

/**
 * @param {Array<Object>} kits registry kits
 * @param {Object} offers
 * @param {Array<Object>} [offers.amazonOffers] ACTIVE Amazon offers
 * @param {Map<string, Array<Object>>} [offers.ebayOffers] resolvable eBay offers per part
 * @param {Set<string>|Iterable<string>} [offers.catalogParts] canonical catalog part numbers
 * @returns {Array<Object>} one entry per kit
 */
export function describeServiceKitCoverage(kits = [], offers = {}) {
  const amazonOffers = Array.isArray(offers.amazonOffers) ? offers.amazonOffers : [];
  const ebayOffers = offers.ebayOffers || null;
  const catalogParts = offers.catalogParts
    ? new Set([...offers.catalogParts].map(key).filter(Boolean))
    : null;

  const amazonByPart = new Map();
  for (const offer of amazonOffers) {
    if (!offer || String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
    const pn = key(offer.part_number);
    if (!pn) continue;
    if (!amazonByPart.has(pn)) amazonByPart.set(pn, []);
    amazonByPart.get(pn).push(offer);
  }

  return (Array.isArray(kits) ? kits : []).map((kit) => {
    const partNumber = key(kit.part_number);
    const amazon = partNumber ? amazonByPart.get(partNumber) || [] : [];
    const ebay = partNumber ? toOfferList(ebayOffers, partNumber).filter(isDirectOffer) : [];
    const directOffers = [
      ...amazon.map(offer => ({ source: 'amazon', marketplace: marketplaceOf(offer, 'amazon.nl'), url: offer.direct_affiliate_url || offer.url || null })),
      ...ebay.map(offer => ({ source: 'ebay', marketplace: marketplaceOf(offer, 'ebay.nl'), url: directUrlOf(offer) }))
    ].filter(offer => Boolean(offer.url));

    const state = !partNumber
      ? SERVICE_KIT_COVERAGE_STATES.NO_PART_NUMBER
      : (directOffers.length > 0 ? SERVICE_KIT_COVERAGE_STATES.DIRECT_BUY : SERVICE_KIT_COVERAGE_STATES.NO_DIRECT_OFFER);

    return {
      kit_number: kit.kit_number || null,
      part_number: partNumber || null,
      title: kit.title || null,
      in_parts_catalog: catalogParts ? catalogParts.has(partNumber) : Boolean(kit.in_parts_catalog),
      contents_count: Array.isArray(kit.contents) ? kit.contents.length : 0,
      models_count: Array.isArray(kit.models) ? kit.models.length : (Array.isArray(kit.variants) ? kit.variants.length : 0),
      amazon_offers: amazon.length,
      ebay_offers: ebay.length,
      direct_offers: directOffers.length,
      marketplaces: [...new Set(directOffers.map(offer => offer.marketplace).filter(Boolean))].sort(),
      state,
      has_direct_buy: state === SERVICE_KIT_COVERAGE_STATES.DIRECT_BUY
    };
  });
}

/**
 * @param {Array<Object>} entries output of describeServiceKitCoverage
 * @returns {Object} totals
 */
export function summarizeServiceKitCoverage(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  const withDirect = list.filter(entry => entry.has_direct_buy);
  return {
    kits_total: list.length,
    kits_with_part_number: list.filter(entry => entry.part_number).length,
    kits_in_parts_catalog: list.filter(entry => entry.in_parts_catalog).length,
    kits_with_amazon_offer: list.filter(entry => entry.amazon_offers > 0).length,
    kits_with_ebay_offer: list.filter(entry => entry.ebay_offers > 0).length,
    kits_with_direct_buy: withDirect.length,
    kits_without_direct_buy: list.length - withDirect.length,
    kits_without_part_number: list.filter(entry => entry.state === SERVICE_KIT_COVERAGE_STATES.NO_PART_NUMBER).length,
    amazon_offers_total: list.reduce((sum, entry) => sum + entry.amazon_offers, 0),
    ebay_offers_total: list.reduce((sum, entry) => sum + entry.ebay_offers, 0),
    marketplaces_used: [...new Set(withDirect.flatMap(entry => entry.marketplaces))].sort()
  };
}
