/**
 * Intelligent Parts Search Engine for STIHLDecoder.nl
 * Phase 5 — Intelligent Parts Search & Multi-Dimensional Catalog Filtering
 *
 * Provides authoritative, verified parts discovery across all 18,480 canonical parts:
 * 1. Part Number Formats (compact, spaced, dashed, dotted, series-prefix)
 * 2. Multilingual Synonyms & Technical Components (Dutch, German, English)
 * 3. Verified Supersessions & Replacement Parts (data/parts_supersessions.json)
 * 4. Model Scoping & Variant Filtering (e.g. MS 260, MS 261 C-M, FS 450)
 * 5. Structured Part Categorization (Filters, Ontsteking, Zaaguitrusting, etc.)
 * 6. Non-negotiable Trust & Compatibility Guards (Bevestigde compatibiliteit)
 * 7. Verified Amazon Affiliate Integration
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { PartNormalizer } from '../parts/PartNormalizer.js';
import { PartNameNormalizer } from '../parts/PartNameNormalizer.js';
import { defaultVerifiedOfferRegistry } from '../affiliate/VerifiedOfferRegistry.js';
import { classifyPackagingFromText } from '../affiliate/TwoGateVerifier.js';
import { AmazonAffiliateProvider, COMMERCIAL_TIERS, extractTargetedSearchKeywords } from '../affiliate/AmazonAffiliateProvider.js';
import { EbayAffiliateProvider } from '../affiliate/EbayAffiliateProvider.js';
import { BolAffiliateProvider, defaultBolAffiliateProvider } from '../affiliate/BolAffiliateProvider.js';
import { sameCommercialEbayOffer } from '../affiliate/EbayOfferStore.js';
import { defaultResolverInstance } from '../affiliate/AffiliateOfferResolver.js';
import { evaluateMarketShipping, validateMarketAffiliateUrl } from '../affiliate/MarketContext.js';
import { isPartIndexable, getIndexablePartEntry } from '../seo/PartIndexationRegistry.js';
import { SectionResolutionRegistry } from '../parts/SectionResolutionRegistry.js';
import { directOfferCtaLabel, searchOfferCtaLabel } from '../affiliate/OfferCtaCopy.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const supersessionsPath = path.join(rootDir, 'data', 'parts_supersessions.json');

let cachedSupersessions = null;
function getSupersessions() {
  if (cachedSupersessions === null) {
    try {
      if (fs.existsSync(supersessionsPath)) {
        const raw = fs.readFileSync(supersessionsPath, 'utf8');
        const doc = JSON.parse(raw);
        cachedSupersessions = Array.isArray(doc.relations) ? doc.relations : (Array.isArray(doc) ? doc : []);
      } else {
        cachedSupersessions = [];
      }
    } catch (e) {
      cachedSupersessions = [];
    }
  }
  return cachedSupersessions;
}

export const PART_CATEGORIES = {
  FILTERS: { id: 'filters', label: 'Filters (Lucht & Brandstof)', icon: '💨' },
  IGNITION: { id: 'ontsteking', label: 'Ontsteking & Bougies', icon: '⚡' },
  CARBURETOR: { id: 'carburateur', label: 'Carburateur & Brandstof', icon: '🎛️' },
  CUTTING_EQUIPMENT: { id: 'zaaguitrusting', label: 'Zaagkettingen & Bladen', icon: '🪚' },
  TRIMMER_EQUIPMENT: { id: 'maaigarnituur', label: 'Maaikoppen & Draad', icon: '🌱' },
  STARTER: { id: 'starter', label: 'Starters & Aandrijving', icon: '🔄' },
  CLUTCH: { id: 'koppeling', label: 'Koppeling & Tandwielen', icon: '⚙️' },
  ENGINE: { id: 'motor', label: 'Cilinder, Zuiger & Motor', icon: '🔥' },
  OIL_SYSTEM: { id: 'oliesmering', label: 'Oliepomp & Smering', icon: '🛢️' },
  BODY: { id: 'behuizing', label: 'Handgrepen & Behuizing', icon: '🛡️' },
  HARDWARE: { id: 'bevestiging', label: 'Schroeven & Bevestiging', icon: '🔩' },
  OTHER: { id: 'overig', label: 'Overige Onderdelen', icon: '📦' }
};

export const MACHINE_TYPES = {
  CHAINSAW: { id: 'kettingzagen', label: 'Kettingzagen' },
  BRUSHCUTTER: { id: 'bosmaaiers', label: 'Bosmaaiers & Trimmers' },
  BLOWER: { id: 'bladblazers', label: 'Bladblazers & Zuighakselaars' },
  HEDGE_TRIMMER: { id: 'heggenscharen', label: 'Heggenscharen' },
  CUT_OFF_SAW: { id: 'doorslijpers', label: 'Doorslijpers' },
  LAWN_MOWER: { id: 'grasmaaiers', label: 'Grasmaaiers' },
  OTHER: { id: 'overig', label: 'Overige Machines' }
};

/**
 * Classifies part into standard category based on name and function.
 */
export function classifyPartCategory(partName = '') {
  const name = String(partName || '').toLowerCase();

  // Fasteners & hardware checked early so titles with "Chainsaw Parts - M5 Nut" or "Screw for guide bar" are classified as hardware
  if (/schroef|torxschroef|zeskantschroef|zeskantbout|kraagschroef|screw|schraube|moer|opsteekmoer|vierkantmoer|drukmoer|nut|mutter|sluitring|washer|scheibe|borgring|borgclip|circlip|sprengring|klem|clip|bout|bolt|tapeind|stud|cylindrical pin|snap ring|grooved ball bearing|groefkogellager|kogellager|naaldlager|needle cage|helicoil/i.test(name)) {
    return PART_CATEGORIES.HARDWARE;
  }
  if (/luchtfilter|air filter|luftfilter|brandstoffilter|fuel filter|kraftstofffilter|filterelement|filter element|filter|filterzak|saugkopf|pickup body|zuigkop|service kit|onderhoudsset|onderhoudset/i.test(name)) {
    return PART_CATEGORIES.FILTERS;
  }
  if (/bougie|spark plug|zündkerze|zundkerze|ontsteking|ignition|stecker|bougiedop|kortsluitkabel|vliegwiel|flywheel|control unit|wiring harness|kabelboom|contactveer|cable harness|lead retainer/i.test(name)) {
    return PART_CATEGORIES.IGNITION;
  }
  if (/carburateur|carburetor|carburettor|vergaser|membraan|diaphragm|pakking|pakkingset|gasket|dichtung|revisieset|carb set|fixed jet|vaste sproeier|vlotter|doseerventiel|inlet control|strainer|spindle|fuel tank|brandstoftank|tank vent|filler cap|fuel hose|brandstofslang|tankdop|inlaatspruitstuk/i.test(name)) {
    return PART_CATEGORIES.CARBURETOR;
  }
  if (/zaagketting|saw chain|sägekette|sagekette|ketting(?!enzaag)|\bchain(?!saw)\b|zaagblad|guide bar|schwert|spreader|kettingspanner|chain tensioner/i.test(name)) {
    return PART_CATEGORIES.CUTTING_EQUIPMENT;
  }
  if (/maaikop|mowing head|autocut|trimmer|maaidraad|trimmer line|polycut|duocut|slagmes|messenset|snijmes|maaibalk|mowing blade|cutter blade|rider plate|limit stop|deflector|thrust plate|skirt|protection|guard ring/i.test(name)) {
    return PART_CATEGORIES.TRIMMER_EQUIPMENT;
  }
  if (/starter|repeteerstarter|trekstarter|handstarter|recoil|anwerfer|startkoord|starter rope|startveer|terugloopveer|starterklink|rewind spring|seilrolle|starter grip|pawl/i.test(name)) {
    return PART_CATEGORIES.STARTER;
  }
  if (/koppeling|koppelingstrommel|clutch|kupplung|kettingwiel|ringkettingwiel|sprocket|kettenrad|rim sprocket|rondsel|aandrijfwiel|clutch drum|drive shaft|pinion|flexible liner/i.test(name)) {
    return PART_CATEGORIES.CLUTCH;
  }
  if (/cilinder|cylinder|zylinder|zuiger|zuigerset|piston|kolben|zuigerveer|zuigerpen|piston ring|keerring|oliekeerring|oil seal|crankshaft|krukas|krukaslager|drijfstang|crankcase|carter|uitlaat|uitlaatkap|muffler|auspuff|cooling plate/i.test(name)) {
    return PART_CATEGORIES.ENGINE;
  }
  if (/oliepomp|oil pump|ölpumpe|olpumpe|olieslang|wormwiel|worm gear|schneckentrieb|grease|vet|lubricant|smeermiddel/i.test(name)) {
    return PART_CATEGORIES.OIL_SYSTEM;
  }
  if (/handgreep|handle|griff|av-veer|veerelement|annular buffer|bumper spike|tandkam|behuizing|housing|kap|cover|haube|harness|draagharnas|hip pad|chest strap|chest plate|shoulder plate|shroud|shutter|handbeschermer|throttle|gashendel|rubber buffer|av spring/i.test(name)) {
    return PART_CATEGORIES.BODY;
  }

  return PART_CATEGORIES.OTHER;
}

/**
 * Normalizes user part number input across all writing styles.
 */
export function normalizeSearchPartNumber(rawInput = '') {
  if (!rawInput || typeof rawInput !== 'string') return null;
  const s = rawInput.trim();
  const digitsOnly = s.replace(/\D/g, '');

  // 11 digits: exact part number
  if (digitsOnly.length === 11) {
    return {
      canonical: digitsOnly,
      formatted: `${digitsOnly.slice(0, 4)} ${digitsOnly.slice(4, 7)} ${digitsOnly.slice(7)}`,
      type: 'EXACT_PART_NUMBER'
    };
  }

  // 4 digits starting with 0, 1, 4: STIHL series prefix
  if (digitsOnly.length === 4 && /^[014]/.test(digitsOnly)) {
    return {
      canonical: digitsOnly,
      formatted: `Serie ${digitsOnly}`,
      type: 'SERIES_PREFIX'
    };
  }

  return null;
}

/**
 * Checks for supersession or replacement relationships.
 */
export function checkPartSupersession(canonicalPartNo) {
  if (!canonicalPartNo) return null;
  const relations = getSupersessions();

  // 1. Is this part superseded by a newer part?
  const forward = relations.find(r => r.from_part === canonicalPartNo && r.active_in_catalog);
  if (forward) {
    return {
      type: 'SUPERSEDED_BY',
      target_part: forward.to_part,
      target_part_formatted: `${forward.to_part.slice(0, 4)} ${forward.to_part.slice(4, 7)} ${forward.to_part.slice(7)}`,
      component: forward.component,
      provenance_status: forward.provenance_status || null,
      applicability: forward.applicability || null,
      scope: forward.scope || null,
      source_document: forward.source_document,
      source_text: forward.source_text,
      label: `Vervangen door onderdeel ${forward.to_part.slice(0, 4)} ${forward.to_part.slice(4, 7)} ${forward.to_part.slice(7)}`
    };
  }

  // 2. Does this part replace an older part?
  const backward = relations.find(r => r.to_part === canonicalPartNo && r.active_in_catalog);
  if (backward) {
    return {
      type: 'REPLACES',
      target_part: backward.from_part,
      target_part_formatted: `${backward.from_part.slice(0, 4)} ${backward.from_part.slice(4, 7)} ${backward.from_part.slice(7)}`,
      component: backward.component,
      provenance_status: backward.provenance_status || null,
      applicability: backward.applicability || null,
      scope: backward.scope || null,
      source_document: backward.source_document,
      source_text: backward.source_text,
      label: `Vervangt vorig onderdeel ${backward.from_part.slice(0, 4)} ${backward.from_part.slice(4, 7)} ${backward.from_part.slice(7)}`
    };
  }

  return null;
}

export const AMAZON_MARKETPLACE_TAGS = {
  'amazon.nl': 'srihldecoder2-21',
  'amazon.de': 'srihldecode00-21'
};

/**
 * Returns the affiliate tag that belongs to the given marketplace.
 * Tags are never mixed between marketplaces.
 * @param {string} [marketplace]
 * @returns {string}
 */
export function getAmazonTagForMarketplace(marketplace = 'amazon.nl') {
  const mkt = String(marketplace || 'amazon.nl').trim().toLowerCase();
  if (mkt === 'amazon.de') {
    return process.env.AMAZON_ASSOCIATE_TAG_DE || AMAZON_MARKETPLACE_TAGS['amazon.de'];
  }
  return process.env.AMAZON_ASSOCIATE_TAG_NL || process.env.AMAZON_ASSOCIATE_TAG || AMAZON_MARKETPLACE_TAGS['amazon.nl'];
}

const OFFER_CLASS_PRIORITY = {
  GENUINE_STIHL: 0,
  GENUINE_STIHL_OEM: 0,
  OEM_SUPPLIER_EQUIVALENT: 1,
  MANUFACTURER_AFTERMARKET: 2
};

function orderOffersByMarketplace(offers, marketCode = 'NL') {
  const isDe = String(marketCode || 'NL').toUpperCase() === 'DE';
  const mktRank = (offer) => {
    const mkt = String(offer.marketplace || (isDe ? 'amazon.de' : 'amazon.nl')).toLowerCase();
    if (isDe) {
      if (mkt === 'amazon.de') return 0;
      if (mkt === 'ebay.de') return 1;
      if (mkt === 'amazon.nl') return 2;
      if (mkt === 'ebay.nl') return 3;
      return 4;
    }
    if (mkt === 'amazon.nl') return 0;
    if (mkt === 'amazon.de') return 1;
    if (mkt === 'ebay.nl') return 2;
    if (mkt === 'ebay.de') return 3;
    return 4;
  };
  const delivRank = (offer) => {
    if (isDe) {
      return evaluateMarketShipping(offer, 'DE').confirmed ? 0 : 1;
    }
    if (offer.shipping_to_nl_status === 'DOES_NOT_SHIP_TO_NL' || offer.ships_to_nl === false) return 1;
    if (String(offer.marketplace || '').toLowerCase() === 'amazon.de' && offer.shipping_to_nl_status && offer.shipping_to_nl_status !== 'SHIPS_TO_NL_CONFIRMED') return 1;
    return 0;
  };
  const classRank = (offer) => OFFER_CLASS_PRIORITY[offer.oem_brand_classification] ?? 3;
  return [...offers].sort((a, b) => {
    const da = delivRank(a), db = delivRank(b);
    if (da !== db) return da - db;
    const ca = classRank(a), cb = classRank(b);
    if (ca !== cb) return ca - cb;
    return mktRank(a) - mktRank(b);
  });
}

/**
 * Resolves purchase offer(s) for a part across all marketplaces and providers.
 * All ACTIVE, verified direct offers (Amazon.nl, Amazon.de, eBay.nl, eBay.de) are returned.
 * Falls back to a compliant targeted search when no direct offer is eligible.
 */
let cachedAmazonProvider = null;
let cachedAmazonProviderTag = null;
function getSharedAmazonProvider() {
  const tag = process.env.AMAZON_ASSOCIATE_TAG || '';
  if (!cachedAmazonProvider || cachedAmazonProviderTag !== tag) {
    cachedAmazonProvider = new AmazonAffiliateProvider({ partnerTag: tag });
    cachedAmazonProviderTag = tag;
  }
  return cachedAmazonProvider;
}

export function resolvePurchaseOffer(partNumber, partName = '', options = {}) {
  const norm = PartNormalizer.normalizePartNumber(partNumber);
  if (!norm) return null;

  const provider = getSharedAmazonProvider();

  if (defaultVerifiedOfferRegistry.offers.size === 0) {
    try {
      defaultVerifiedOfferRegistry.loadFromFile();
    } catch (e) {
      // ignore
    }
  }

  // 1a. All ACTIVE Amazon offers across marketplaces (Amazon.nl first, then Amazon.de)
  const activeAmazonOffers = typeof defaultVerifiedOfferRegistry.getActiveOffers === 'function'
    ? defaultVerifiedOfferRegistry.getActiveOffers(norm)
    : [];
  const amazonOffers = orderOffersByMarketplace(activeAmazonOffers).map((offer) => {
    const marketplace = String(offer.marketplace || 'amazon.nl').toLowerCase();
    const tag = offer.affiliate_tag || getAmazonTagForMarketplace(marketplace);
    return {
      provider: 'amazon',
      marketplace,
      asin: offer.asin,
      tag,
      url: `https://${marketplace}/dp/${offer.asin}?tag=${encodeURIComponent(tag)}`,
      brand: offer.brand || offer.manufacturer || null,
      oem_brand_classification: offer.oem_brand_classification || null,
      shipping_to_nl_status: offer.shipping_to_nl_status || null,
      label: directOfferCtaLabel({ provider: 'amazon', ...offer }, 'nl-NL'),
      is_direct: true
    };
  });

  // 1b. All ACTIVE eBay offers from the canonical eBay offer store (eBay.nl first, then eBay.de)
  const ebayProvider = options.ebayProvider || defaultResolverInstance.ebayProvider;
  const rawEbayOffers = (ebayProvider && typeof ebayProvider.isEnabled === 'function' && ebayProvider.isEnabled())
    ? ebayProvider.getOffers({ canonicalPartNumber: norm, partNumber: norm, partName })
    : [];
  const ebayOffers = orderOffersByMarketplace(Array.isArray(rawEbayOffers) ? rawEbayOffers : []).map((offer) => {
    const marketplace = String(offer.marketplace || 'ebay.nl').toLowerCase();
    return {
      provider: 'ebay',
      marketplace,
      item_id: offer.item_id || null,
      asin: null,
      tag: null,
      url: offer.url || offer.affiliate_url,
      brand: offer.brand || offer.seller_name || null,
      seller_name: offer.seller_name || '',
      item_price: offer.item_price ?? offer.price ?? null,
      currency: offer.currency || 'EUR',
      oem_brand_classification: offer.oem_brand_classification || (/^stihl$/i.test(String(offer.brand || '').trim()) ? 'GENUINE_STIHL' : 'MANUFACTURER_AFTERMARKET'),
      package_class: offer.package_class || offer.package_type || null,
      label: directOfferCtaLabel({ provider: 'ebay', ...offer }, 'nl-NL'),
      is_direct: true
    };
  });

  // 1c. All ACTIVE Bol.com offers for NL (never DE)
  const resolveMarket = String(options.market || 'NL').toUpperCase() === 'DE' ? 'DE' : 'NL';
  const bolProvider = options.bolProvider || defaultBolAffiliateProvider;
  const rawBolOffers = (resolveMarket === 'NL' && bolProvider && typeof bolProvider.isEnabled === 'function' && bolProvider.isEnabled())
    ? bolProvider.getActiveOffersForPart(norm, { market: resolveMarket })
    : [];
  const bolOffers = rawBolOffers.map((offer) => ({
    provider: 'bol',
    marketplace: 'bol.com',
    bol_product_id: offer.bol_product_id || null,
    asin: null,
    item_id: null,
    tag: null,
    product_url: offer.product_url || null,
    url: offer.affiliate_url || offer.url,
    affiliate_url: offer.affiliate_url || offer.url,
    brand: offer.brand || null,
    oem_brand_classification: offer.oem_brand_classification || null,
    is_genuine_oem: offer.is_genuine_oem === true,
    package_class: offer.package_class || 'SINGLE_UNIT',
    label: directOfferCtaLabel({ provider: 'bol', ...offer }, 'nl-NL'),
    is_direct: true
  }));

  const combinedDirectOffers = [...amazonOffers, ...bolOffers, ...ebayOffers];
  if (combinedDirectOffers.length > 0) {
    const primary = combinedDirectOffers[0];
    return {
      type: primary.provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : (primary.provider === 'bol' ? 'DIRECT_BOL_ITEM' : 'DIRECT_ASIN'),
      provider: primary.provider,
      tier: COMMERCIAL_TIERS.DIRECT_VERIFIED,
      url: primary.url,
      asin: primary.asin || null,
      item_id: primary.item_id || null,
      bol_product_id: primary.bol_product_id || null,
      marketplace: primary.marketplace,
      label: primary.label,
      brand: primary.brand,
      is_direct: true,
      offers: combinedDirectOffers
    };
  }

  // 2. Safe compliant targeted search (Amazon.nl), plus Amazon.de when configured
  const nlTag = getAmazonTagForMarketplace('amazon.nl');
  const fallbackUrl = provider.buildSearchUrl(norm, nlTag, { partName });
  const offers = [{
    provider: 'amazon',
    marketplace: 'amazon.nl',
    asin: null,
    tag: nlTag,
    url: fallbackUrl,
    brand: null,
    label: searchOfferCtaLabel({ provider: 'amazon', marketplace: 'amazon.nl' }, 'nl-NL'),
    is_direct: false
  }];
  const deTag = process.env.AMAZON_ASSOCIATE_TAG_DE;
  if (deTag && typeof provider.buildSearchUrl === 'function') {
    offers.push({
      provider: 'amazon',
      marketplace: 'amazon.de',
      asin: null,
      tag: deTag,
      url: provider.buildSearchUrl(norm, deTag, { partName }, {}, 'amazon.de'),
      brand: null,
      label: searchOfferCtaLabel({ provider: 'amazon', marketplace: 'amazon.de' }, 'nl-NL'),
      is_direct: false
    });
  }

  return {
    type: 'SEARCH_FALLBACK',
    tier: COMMERCIAL_TIERS.TARGETED_SEARCH,
    url: fallbackUrl,
    asin: null,
    marketplace: 'amazon.nl',
    label: searchOfferCtaLabel({ provider: 'amazon', marketplace: 'amazon.nl' }, 'nl-NL'),
    brand: null,
    is_direct: false,
    offers
  };
}

export const getPartAffiliateOffer = resolvePurchaseOffer;

/**
 * Multi-marketplace affiliate offer resolver for commercial part cards.
 * Collects all eligible ACTIVE direct offers (Amazon.nl, Amazon.de, eBay.nl)
 * and builds compliant search fallbacks only for marketplaces without direct offers
 * and with valid affiliate configuration.
 *
 * @param {string} partNumber
 * @param {string} [partName]
 * @param {Object} [options]
 * @param {'NL'|'DE'} [options.market='NL'] rendering market; decides which delivery fact an offer needs
 * @returns {Object|null}
 */
export function getPartAffiliateOffers(partNumber, partName = '', options = {}) {
  const norm = PartNormalizer.normalizePartNumber(partNumber);
  if (!norm) return null;

  if (process.env.AFFILIATE_ENABLED === 'false' || process.env.AFFILIATE_ENABLED === '0') {
    return {
      part_number: norm,
      direct_offers: [],
      search_offers: [],
      all_offers: [],
      primary_offer: null,
      direct_marketplace_count: 0,
      has_direct_offers: false
    };
  }

  const registry = options.verifiedRegistry || defaultVerifiedOfferRegistry;
  if (registry && registry.offers && registry.offers.size === 0 && typeof registry.loadFromFile === 'function') {
    try {
      registry.loadFromFile();
    } catch (e) {
      // ignore
    }
  }

  const amazonEnabled = process.env.AMAZON_AFFILIATE_ENABLED !== 'false' && process.env.AMAZON_AFFILIATE_ENABLED !== '0';
  const amazonProvider = options.verifiedRegistry
    ? new AmazonAffiliateProvider({
        partnerTag: process.env.AMAZON_ASSOCIATE_TAG || '',
        verifiedRegistry: registry
      })
    : getSharedAmazonProvider();

  const directByMarketplace = new Map();
  const seenAsin = new Set();

  // Phase DE-10: the caller states which market it renders for. The German page
  // asks for German-buyable offers (German delivery proof), every other page
  // keeps the existing Dutch rule. No offer passes both gates by accident.
  const offerMarket = String(options.market || 'NL').toUpperCase() === 'DE' ? 'DE' : 'NL';

  // 1a. Amazon ACTIVE offers — filter to market eligibility before ordering and slot deduplication
  if (amazonEnabled && registry && typeof registry.getActiveOffers === 'function') {
    const marketOffers = offerMarket === 'DE' && typeof registry.getActiveOffersForMarket === 'function'
      ? registry.getActiveOffersForMarket(norm, 'DE')
      : registry.getActiveOffers(norm);
    const activeAmazonOffers = orderOffersByMarketplace(marketOffers, offerMarket);
    for (const offer of activeAmazonOffers) {
      const marketplace = String(offer.marketplace || 'amazon.nl').toLowerCase();
      if (marketplace !== 'amazon.nl' && marketplace !== 'amazon.de') continue;
      const asin = String(offer.asin || '').trim().toUpperCase();
      if (!asin) continue;
      const dedupeKey = `${marketplace}:${asin}`;
      if (seenAsin.has(dedupeKey)) continue;
      seenAsin.add(dedupeKey);

      // Phase 118: keep every distinct ACTIVE offer of a marketplace so a
      // second verified buy option stays reachable. consolidateOffersForDisplay
      // splits the list into one primary per slot and compact alternatives.
      {
        const marketplaceOffers = directByMarketplace.get(marketplace) || [];
        const tag = offer.affiliate_tag || getAmazonTagForMarketplace(marketplace);
        const displayMkt = marketplace === 'amazon.de' ? 'Amazon.de' : 'Amazon.nl';
        const isGenuineOem = offer.oem_brand_classification === 'GENUINE_STIHL' || /^stihl$/i.test(String(offer.brand || '').trim());
        const pkgInfo = classifyPackagingFromText(offer.product_title || '', offer);
        const pkgClass = pkgInfo.package_class || 'SINGLE_UNIT';
        const pkgQty = Number(offer.package_quantity) > 1 ? Number(offer.package_quantity) : (pkgInfo.detected_quantity || 1);
        const formattedNo = PartNormalizer.formatPartNumber(norm) || norm;
        const cleanNlBase = PartNameNormalizer.normalizeDisplayName(partName || offer.part_name_normalized || '', norm).replace(/^stihl\s+/i, '').trim() || 'onderdeel';
        const nlLower = cleanNlBase.charAt(0).toLowerCase() + cleanNlBase.slice(1);
        const brandClean = offer.brand && !/^stihl$/i.test(String(offer.brand).trim()) ? String(offer.brand).trim() : '';
        const displayTitleNl = isGenuineOem
          ? `Origineel STIHL ${pkgClass === 'SERVICE_KIT' ? 'onderhoudsset' : (pkgQty > 1 ? `${nlLower} (${pkgQty}-pack)` : nlLower)} – ${formattedNo}`
          : `${brandClean ? `${brandClean} ` : ''}passend ${pkgClass === 'SERVICE_KIT' ? 'onderhoudsset' : (pkgQty > 1 ? `${nlLower} (${pkgQty}-pack)` : nlLower)} – ${formattedNo}`;
        const consolidatedLabel = directOfferCtaLabel({
          provider: 'amazon',
          marketplace,
          brand: offer.brand || null,
          oem_brand_classification: offer.oem_brand_classification || null,
          is_genuine_oem: isGenuineOem,
          package_class: pkgClass
        }, 'nl-NL');
        marketplaceOffers.push({
          type: 'DIRECT_ASIN',
          provider: 'amazon',
          marketplace,
          display_marketplace: displayMkt,
          asin,
          item_id: null,
          tag,
          url: `https://${marketplace}/dp/${asin}?tag=${encodeURIComponent(tag)}`,
          brand: offer.brand || offer.manufacturer || null,
          oem_brand_classification: offer.oem_brand_classification || null,
          is_genuine_oem: isGenuineOem,
          package_class: pkgClass,
          package_type: offer.package_type || pkgClass,
          package_quantity: pkgQty,
          is_multipack: Boolean(offer.is_multipack || pkgQty > 1),
          title: displayTitleNl,
          display_title_nl: displayTitleNl,
          raw_product_title: offer.product_title || null,
          shipping_to_nl_status: offer.shipping_to_nl_status || null,
          shipping_status: offer.shipping_status || null,
          shipping_checked_at: offer.shipping_checked_at || offer.last_shipping_verified || null,
          shipping_evidence_url: offer.shipping_evidence_url || null,
          shipping_evidence_description: offer.shipping_evidence_description || null,
          delivery_evidence: offer.delivery_evidence || null,
          delivery_evidence_date: offer.delivery_evidence_date || null,
          last_shipping_verified_nl: offer.last_shipping_verified_nl || null,
          shipping_evidence_nl: offer.shipping_evidence_nl || null,
          delivery_basis: offer.delivery_basis || null,
          delivery_basis_nl: offer.delivery_basis_nl || null,
          delivery_basis_de: offer.delivery_basis_de || null,
          local_marketplace_default: offer.local_marketplace_default === true,
          local_marketplace_default_nl: offer.local_marketplace_default_nl === true,
          local_marketplace_default_de: offer.local_marketplace_default_de === true,
          delivery_policy_version: offer.delivery_policy_version || null,
          // Phase DE-1: carry both markets' shipping facts through the offer so
          // the German layer can evaluate them without re-reading the registry.
          ships_to_nl: offer.ships_to_nl ?? (offer.shipping_to_nl_status === 'SHIPS_TO_NL_CONFIRMED' ? true : null),
          ships_to_de: offer.ships_to_de ?? null,
          shipping_evidence_de: offer.shipping_evidence_de ?? null,
          last_shipping_verified_de: offer.last_shipping_verified_de ?? null,
          label: `Koop bij ${displayMkt}`,
          consolidated_label: consolidatedLabel,
          is_direct: true,
          is_verified: true,
          offer_type: 'DIRECT_ASIN'
        });
        directByMarketplace.set(marketplace, marketplaceOffers);
      }
    }
  }

  // 1b. eBay ACTIVE offers — Step 1: market & delivery selection + market-conform affiliate URL,
  // THEN rank and deduplicate per marketplace:itemId so NL offers never shadow DE offers (and vice versa).
  const ebayProvider = options.ebayProvider || defaultResolverInstance.ebayProvider || new EbayAffiliateProvider();
  const rawEbayOffers = (ebayProvider && typeof ebayProvider.isEnabled === 'function' && ebayProvider.isEnabled())
    ? ebayProvider.getOffers({ canonicalPartNumber: norm, partNumber: norm, partName, market: offerMarket })
    : [];
  const marketEligibleEbay = [];
  for (const offer of (Array.isArray(rawEbayOffers) ? rawEbayOffers : [])) {
    if (!offer || typeof offer !== 'object') continue;
    if (!evaluateMarketShipping(offer, offerMarket).confirmed) continue;
    const rawMkt = String(offer.marketplace || (offer.marketplace_id === 'EBAY_DE' ? 'ebay.de' : 'ebay.nl')).toLowerCase();
    const nlUrl = offer.affiliate_url_nl || '';
    const resolvedMarketplace = offerMarket === 'DE'
      ? 'ebay.de'
      : (nlUrl ? 'ebay.nl' : (rawMkt === 'ebay.de' ? 'ebay.de' : 'ebay.nl'));
    const resolvedUrl = offerMarket === 'DE'
      ? (offer.affiliate_url_de || (rawMkt === 'ebay.de' ? (offer.url || offer.affiliate_url) : ''))
      : (nlUrl || offer.url || offer.affiliate_url);
    if (!resolvedUrl) continue;
    if (offerMarket === 'DE' && !validateMarketAffiliateUrl(resolvedUrl, 'DE').valid) continue;
    marketEligibleEbay.push({
      ...offer,
      marketplace: resolvedMarketplace,
      marketplace_id: resolvedMarketplace === 'ebay.de' ? 'EBAY_DE' : 'EBAY_NL',
      url: resolvedUrl,
      affiliate_url: resolvedUrl
    });
  }
  const orderedEbay = orderOffersByMarketplace(marketEligibleEbay, offerMarket);
  const seenEbayKeys = new Set();
  for (const offer of orderedEbay) {
    const itemId = String(offer.item_id || '').trim();
    const marketplace = offer.marketplace;
    if (!itemId || !marketplace) continue;
    const dedupeKey = `${marketplace}:${itemId}`;
    if (seenEbayKeys.has(dedupeKey)) continue;
    seenEbayKeys.add(dedupeKey);

    const displayMkt = marketplace === 'ebay.de' ? 'eBay.de' : 'eBay.nl';

    // Phase 131: keep every distinct verified eBay offer, so a second seller
    // or a second marketplace can stay reachable as a compact alternative.
    // consolidateOffersForDisplay still selects exactly one primary per slot
    // and suppresses exact commercial duplicates.
    {
      const marketplaceOffers = directByMarketplace.get(marketplace) || [];
      const isEbayOem = /^stihl$/i.test(String(offer.brand || '').trim()) || /\b(?:genuine|original|origineel)\s+stihl\b/i.test(String(offer.title || ''));
      const ebayPkg = classifyPackagingFromText(offer.title || '', offer);
      const ebayPkgClass = offer.package_class || ebayPkg.package_class || 'SINGLE_UNIT';
      const formattedNo = PartNormalizer.formatPartNumber(norm) || norm;
      const cleanNlBase = PartNameNormalizer.normalizeDisplayName(partName || '', norm).replace(/^stihl\s+/i, '').trim() || 'onderdeel';
      const nlLower = cleanNlBase.charAt(0).toLowerCase() + cleanNlBase.slice(1);
      const displayTitleNl = isEbayOem
        ? `Origineel STIHL ${nlLower} – ${formattedNo}`
        : `Passend ${nlLower} (${offer.brand || offer.seller_name || 'eBay'}) – ${formattedNo}`;
      const consolidatedLabel = directOfferCtaLabel({
        provider: 'ebay',
        marketplace,
        brand: offer.brand || null,
        oem_brand_classification: isEbayOem ? 'GENUINE_STIHL' : 'MANUFACTURER_AFTERMARKET',
        is_genuine_oem: isEbayOem,
        package_class: ebayPkgClass
      }, 'nl-NL');
      marketplaceOffers.push({
        type: 'DIRECT_EBAY_ITEM',
        provider: 'ebay',
        marketplace,
        display_marketplace: displayMkt,
        asin: null,
        item_id: itemId,
        tag: null,
        url: offer.url,
        affiliate_url: offer.url,
        affiliate_url_nl: offer.affiliate_url_nl || null,
        affiliate_url_de: offer.affiliate_url_de || null,
        brand: offer.brand || offer.seller_name || null,
        oem_brand_classification: isEbayOem ? 'GENUINE_STIHL' : 'MANUFACTURER_AFTERMARKET',
        is_genuine_oem: isEbayOem,
        package_class: ebayPkgClass,
        package_quantity: ebayPkg.detected_quantity || 1,
        is_multipack: Boolean(ebayPkg.is_multipack),
        title: displayTitleNl,
        display_title_nl: displayTitleNl,
        raw_product_title: offer.title || null,
        seller_name: offer.seller_name || '',
        item_price: offer.item_price ?? offer.price ?? null,
        shipping_cost_nl: offer.shipping_cost_nl ?? null,
        shipping_cost_de: offer.shipping_cost_de ?? null,
        currency: offer.currency || 'EUR',
        marketplace_id: offer.marketplace_id || null,
        // Phase DE-1: never let a Dutch shipping proof stand in for a German one.
        ships_to_nl: offer.ships_to_nl ?? (offer.shipping_status === 'SHIPS_TO_NL_CONFIRMED' ? true : null),
        ships_to_de: offer.ships_to_de ?? null,
        shipping_status: offer.shipping_status || null,
        shipping_status_de: offer.shipping_status_de || null,
        shipping_evidence_de: offer.shipping_evidence_de || null,
        last_shipping_verified_nl: offer.last_shipping_verified_nl || null,
        last_shipping_verified_de: offer.last_shipping_verified_de || null,
        label: `Koop bij ${displayMkt}`,
        consolidated_label: consolidatedLabel,
        is_direct: true,
        is_verified: true,
        offer_type: 'DIRECT_EBAY_ITEM'
      });
      directByMarketplace.set(marketplace, marketplaceOffers);
    }
  }

  // 1c. Bol.com ACTIVE offers (strictly NL market only in this phase)
  const bolProvider = options.bolProvider || defaultBolAffiliateProvider;
  if (offerMarket === 'NL' && bolProvider && typeof bolProvider.isEnabled === 'function' && bolProvider.isEnabled()) {
    const rawBolOffers = bolProvider.getActiveOffersForPart(norm, { market: 'NL' });
    const seenBolIds = new Set();
    for (const offer of rawBolOffers) {
      const bolId = String(offer.bol_product_id || '').trim();
      if (!bolId || seenBolIds.has(bolId)) continue;
      seenBolIds.add(bolId);
      const marketplaceOffers = directByMarketplace.get('bol.com') || [];
      const isBolOem = offer.is_genuine_oem === true || offer.oem_brand_classification === 'GENUINE_STIHL' || /^stihl$/i.test(String(offer.brand || '').trim());
      const bolPkg = classifyPackagingFromText(offer.title || '', offer);
      const bolPkgClass = offer.package_class || bolPkg.package_class || 'SINGLE_UNIT';
      const formattedNo = PartNormalizer.formatPartNumber(norm) || norm;
      const cleanNlBase = PartNameNormalizer.normalizeDisplayName(partName || '', norm).replace(/^stihl\s+/i, '').trim() || 'onderdeel';
      const nlLower = cleanNlBase.charAt(0).toLowerCase() + cleanNlBase.slice(1);
      const displayTitleNl = isBolOem
        ? `Origineel STIHL ${nlLower} – ${formattedNo}`
        : `Passend ${nlLower} (${offer.brand || 'Bol.com'}) – ${formattedNo}`;
      const consolidatedLabel = directOfferCtaLabel({
        provider: 'bol',
        marketplace: 'bol.com',
        brand: offer.brand || null,
        oem_brand_classification: offer.oem_brand_classification || (isBolOem ? 'GENUINE_STIHL' : 'MANUFACTURER_AFTERMARKET'),
        is_genuine_oem: isBolOem,
        package_class: bolPkgClass
      }, 'nl-NL');
      marketplaceOffers.push({
        type: 'DIRECT_BOL_ITEM',
        provider: 'bol',
        marketplace: 'bol.com',
        display_marketplace: 'Bol.com',
        asin: null,
        item_id: null,
        bol_product_id: bolId,
        tag: null,
        product_url: offer.product_url || null,
        url: offer.affiliate_url || offer.url,
        affiliate_url: offer.affiliate_url || offer.url,
        brand: offer.brand || null,
        oem_brand_classification: offer.oem_brand_classification || (isBolOem ? 'GENUINE_STIHL' : 'MANUFACTURER_AFTERMARKET'),
        is_genuine_oem: isBolOem,
        package_class: bolPkgClass,
        package_quantity: offer.package_quantity || bolPkg.detected_quantity || 1,
        is_multipack: Boolean(offer.is_multipack || bolPkg.is_multipack),
        title: displayTitleNl,
        display_title_nl: displayTitleNl,
        raw_product_title: offer.title || null,
        ships_to_nl: true,
        ships_to_de: null,
        shipping_status: 'SHIPS_TO_NL_CONFIRMED',
        shipping_evidence_nl: offer.shipping_evidence_nl || null,
        last_shipping_verified_nl: offer.last_shipping_verified_nl || null,
        label: 'Bekijk op Bol.com',
        consolidated_label: consolidatedLabel,
        is_direct: true,
        is_verified: true,
        offer_type: 'DIRECT_BOL_ITEM'
      });
      directByMarketplace.set('bol.com', marketplaceOffers);
    }
  }

  const orderedMkts = offerMarket === 'DE'
    ? ['amazon.de', 'ebay.de', 'amazon.nl', 'ebay.nl']
    : ['amazon.nl', 'bol.com', 'amazon.de', 'ebay.nl', 'ebay.de'];
  const direct_offers = orderOffersByMarketplace(
    orderedMkts
      .filter(mkt => directByMarketplace.has(mkt))
      .flatMap(mkt => directByMarketplace.get(mkt) || []),
    offerMarket
  );

  // 2. Search fallbacks ONLY for marketplaces without direct offers & with valid affiliate config
  const search_offers = [];

  if (!directByMarketplace.has('amazon.nl') && amazonEnabled) {
    const nlTag = amazonProvider.getAssociateTag('amazon.nl') || getAmazonTagForMarketplace('amazon.nl');
    if (nlTag) {
      search_offers.push({
        type: 'SEARCH_FALLBACK',
        provider: 'amazon',
        marketplace: 'amazon.nl',
        display_marketplace: 'Amazon.nl',
        asin: null,
        item_id: null,
        tag: nlTag,
        url: amazonProvider.buildSearchUrl(norm, nlTag, { partName }, {}, 'amazon.nl'),
        brand: null,
        label: 'Zoek op Amazon.nl',
        is_direct: false,
        is_verified: false,
        offer_type: 'SEARCH_LINK'
      });
    }
  }

  if (!directByMarketplace.has('amazon.de') && amazonEnabled) {
    const deTag = amazonProvider.getAssociateTag('amazon.de');
    if (deTag) {
      search_offers.push({
        type: 'SEARCH_FALLBACK',
        provider: 'amazon',
        marketplace: 'amazon.de',
        display_marketplace: 'Amazon.de',
        asin: null,
        item_id: null,
        tag: deTag,
        url: amazonProvider.buildSearchUrl(norm, deTag, { partName }, {}, 'amazon.de'),
        brand: null,
        label: 'Zoek op Amazon.de',
        is_direct: false,
        is_verified: false,
        offer_type: 'SEARCH_LINK'
      });
    }
  }

  if (!directByMarketplace.has('ebay.nl') && ebayProvider && typeof ebayProvider.buildSearchOffer === 'function') {
    const ebaySearch = ebayProvider.buildSearchOffer({ canonicalPartNumber: norm, partNumber: norm, partName });
    if (ebaySearch) {
      search_offers.push({
        ...ebaySearch,
        type: 'SEARCH_FALLBACK',
        display_marketplace: 'eBay.nl',
        offer_type: 'SEARCH_LINK'
      });
    }
  }

  const all_offers = [...direct_offers, ...search_offers];
  return {
    part_number: norm,
    direct_offers,
    search_offers,
    all_offers,
    primary_offer: direct_offers[0] || search_offers[0] || null,
    direct_marketplace_count: direct_offers.length,
    has_direct_offers: direct_offers.length > 0
  };
}

/**
 * Wave 6C Marketplace Consolidation (Amazon & eBay):
 * Presents unified provider/origin/packaging options rather than duplicate country-by-country
 * buttons while preserving all underlying ASINs, eBay item IDs, tags, and marketplace proofs.
 */
export function consolidateOffersForDisplay(multiOfferOrArray, options = {}) {
  const locale = options.locale === 'de-DE' ? 'de-DE' : 'nl-NL';
  const isGerman = locale === 'de-DE';
  const preferredSuffix = isGerman ? '.de' : '.nl';

  let rawDirect = [];
  let rawSearch = [];
  if (Array.isArray(multiOfferOrArray)) {
    for (const o of multiOfferOrArray) {
      if (!o) continue;
      if (o.is_direct === true || o.is_verified === true || o.match_type === 'MANUAL_ASIN' || o.match_type === 'EBAY_ACTIVE' || o.offer_type === 'DIRECT_EBAY_ITEM' || o.offer_type === 'DIRECT_ASIN' || o.offer_type === 'DIRECT_BOL_ITEM') {
        rawDirect.push(o);
      } else {
        rawSearch.push(o);
      }
    }
  } else if (multiOfferOrArray && typeof multiOfferOrArray === 'object') {
    rawDirect = Array.isArray(multiOfferOrArray.direct_offers) ? multiOfferOrArray.direct_offers : [];
    rawSearch = Array.isArray(multiOfferOrArray.search_offers) ? multiOfferOrArray.search_offers : [];
  }

  const labelFor = (offer, isDirect) => {
    const locale = isGerman ? 'de-DE' : 'nl-NL';
    if (!isDirect) return searchOfferCtaLabel(offer, locale);
    const pkg = offer.package_class || classifyPackagingFromText(offer.raw_product_title || offer.title || '', offer).package_class;
    return directOfferCtaLabel({ ...offer, package_class: pkg }, locale);
  };

  const providerRank = (p) => (p === 'amazon' ? 0 : (p === 'bol' ? 1 : 2));
  const sortedDirect = [...rawDirect].sort((a, b) => {
    const provA = String(a.provider || 'amazon').toLowerCase();
    const provB = String(b.provider || 'amazon').toLowerCase();
    if (provA !== provB) return providerRank(provA) - providerRank(provB);
    const oemA = (a.is_genuine_oem || a.oem_brand_classification === 'GENUINE_STIHL') ? 0 : 1;
    const oemB = (b.is_genuine_oem || b.oem_brand_classification === 'GENUINE_STIHL') ? 0 : 1;
    if (oemA !== oemB) return oemA - oemB;
    const mktA = String(a.marketplace || '').toLowerCase();
    const mktB = String(b.marketplace || '').toLowerCase();
    const prefA = mktA.endsWith(preferredSuffix) ? 0 : 1;
    const prefB = mktB.endsWith(preferredSuffix) ? 0 : 1;
    return prefA - prefB;
  });

  // The observed listing title distinguishes two real variants (for example a
  // full-chisel and a semi-chisel chain) that share one generic display title.
  const normalizeTitle = (o) => String(o.raw_product_title || o.title || o.display_title_nl || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const slotParts = (o) => {
    const prov = String(o.provider || 'amazon').toLowerCase();
    const oemTier = (o.is_genuine_oem || o.oem_brand_classification === 'GENUINE_STIHL') ? 'OEM' : 'AFTERMARKET';
    const pkgKey = o.package_class || (Number(o.package_quantity) > 1 ? `MULTI_${o.package_quantity}` : 'SINGLE');
    const mkt = String(o.marketplace || '').toLowerCase();
    const asin = String(o.asin || '').trim().toUpperCase();
    return { prov, oemTier, pkgKey, mkt, asin, slotKey: `${prov}::${oemTier}::${pkgKey}` };
  };

  // Extra verified buy options use the same neutral direct CTA as primary
  // offers. The product label (Origineel STIHL / Aftermarket / Onderhoudsset)
  // stays visible separately, so origin never becomes part of the button text.
  const alternativeLabelFor = (o) => directOfferCtaLabel(o, isGerman ? 'de-DE' : 'nl-NL');

  const seenSlots = new Set();
  const directOffers = [];
  const directOfferObjects = new Set();
  const directProviders = new Set();
  for (const o of sortedDirect) {
    const { prov, slotKey } = slotParts(o);
    if (seenSlots.has(slotKey)) continue;
    seenSlots.add(slotKey);
    directProviders.add(prov);
    directOfferObjects.add(o);
    directOffers.push({
      ...o,
      cta_label: labelFor(o, true)
    });
  }

  // Additional verified direct offers that stay reachable next to the primary
  // button. Identical copies (same ASIN, or the same listing repeated) are
  // suppressed; a different marketplace, brand, package form or variant stays
  // visible as a compact alternative.
  const shownIdentities = new Set();
  const shownAsins = new Set();
  const shownSlotTitles = new Map();
  const identityOf = (o) => {
    const { prov, mkt, asin } = slotParts(o);
    return `${prov}|${mkt}|${asin || o.item_id || o.bol_product_id || o.url || ''}`;
  };
  const registerShown = (o) => {
    const { prov, mkt, asin, oemTier, pkgKey } = slotParts(o);
    shownIdentities.add(identityOf(o));
    if (asin) shownAsins.add(`${prov}|${asin}`);
    const slotMktKey = `${prov}|${mkt}|${oemTier}|${pkgKey}`;
    if (!shownSlotTitles.has(slotMktKey)) shownSlotTitles.set(slotMktKey, new Set());
    shownSlotTitles.get(slotMktKey).add(normalizeTitle(o));
  };
  for (const o of directOffers) registerShown(o);

  const alternativeOffers = [];
  const shownOffers = [...directOffers];
  let suppressedDuplicates = 0;
  for (const o of sortedDirect) {
    if (directOfferObjects.has(o)) continue;
    const { prov, mkt, asin, oemTier, pkgKey } = slotParts(o);
    if (shownIdentities.has(identityOf(o))) {
      suppressedDuplicates += 1;
      continue;
    }
    if (prov === 'ebay') {
      // Phase 131: a different seller, GTIN, MPN, marketplace or package form
      // is a distinct buy option; a renewed copy from the same seller is not.
      if (shownOffers.some((shown) => String(shown.provider || '').toLowerCase() === 'ebay' && sameCommercialEbayOffer(o, shown))) {
        suppressedDuplicates += 1;
        continue;
      }
      registerShown(o);
      shownOffers.push(o);
      alternativeOffers.push({
        ...o,
        cta_label: labelFor(o, true),
        alternative_label: alternativeLabelFor(o)
      });
      continue;
    }
    // The same ASIN on a second marketplace is the same physical offer copy.
    if (asin && shownAsins.has(`${prov}|${asin}`)) {
      suppressedDuplicates += 1;
      continue;
    }
    const slotMktKey = `${prov}|${mkt}|${oemTier}|${pkgKey}`;
    const title = normalizeTitle(o);
    if (shownSlotTitles.has(slotMktKey) && shownSlotTitles.get(slotMktKey).has(title)) {
      suppressedDuplicates += 1;
      continue;
    }
    registerShown(o);
    shownOffers.push(o);
    alternativeOffers.push({
      ...o,
      cta_label: labelFor(o, true),
      alternative_label: alternativeLabelFor(o)
    });
  }

  const sortedSearch = [...rawSearch].sort((a, b) => {
    const mktA = String(a.marketplace || '').toLowerCase();
    const mktB = String(b.marketplace || '').toLowerCase();
    const prefA = mktA.endsWith(preferredSuffix) ? 0 : 1;
    const prefB = mktB.endsWith(preferredSuffix) ? 0 : 1;
    return prefA - prefB;
  });

  const searchOffers = [];
  const seenSearchProv = new Set();
  for (const s of sortedSearch) {
    const prov = String(s.provider || 'amazon').toLowerCase();
    if (directProviders.has(prov) || seenSearchProv.has(prov)) continue;
    seenSearchProv.add(prov);
    searchOffers.push({
      ...s,
      cta_label: labelFor(s, false)
    });
  }

  return {
    direct_offers: directOffers,
    alternative_offers: alternativeOffers,
    search_offers: searchOffers,
    all_offers: [...directOffers, ...alternativeOffers, ...searchOffers],
    suppressed_duplicate_offers: suppressedDuplicates
  };
}

/**
 * Enriches a resolved part for search presentation.
 */
export function enrichSearchResultPart(partObj, database = null) {
  if (!partObj) return null;
  const partNo = partObj.part_number;
  const formattedNo = partObj.part_number_display || (partNo ? `${partNo.slice(0, 4)} ${partNo.slice(4, 7)} ${partNo.slice(7)}` : '');
  const cleanName = partObj.part_name_normalized || partObj.part_name || 'STIHL Vervangingsonderdeel';

  const category = classifyPartCategory(cleanName);
  const supersession = checkPartSupersession(partNo);
  const purchaseOffer = resolvePurchaseOffer(partNo, cleanName);
  const purchaseOffers = getPartAffiliateOffers(partNo, cleanName);

  // Determine compatible models
  let compatibleModels = [];
  let diagramSection = partObj.section_name || null;
  let diagramPosition = partObj.diagram_position || null;

  if (Array.isArray(partObj.compatible_models) && partObj.compatible_models.length > 0) {
    compatibleModels = partObj.compatible_models;
  } else if (!(database && Array.isArray(database.model_part_fitments))) {
    const summary = PartCatalogResolver.getPartCompatibilitySummary(partNo);
    if (summary && Array.isArray(summary.compatible_models)) {
      compatibleModels = summary.compatible_models;
    }
    if (!diagramSection && summary?.primary_section) {
      diagramSection = summary.primary_section;
    }
  } else {
    const resolved = PartCatalogResolver.resolvePartNumber(partNo, database);
    if (resolved && Array.isArray(resolved.compatible_models)) {
      compatibleModels = resolved.compatible_models;
    }
    if (!diagramSection && resolved?.technical_profile?.sections?.[0]) {
      diagramSection = resolved.technical_profile.sections[0];
    }
  }

  // Compatibility status: Bevestigde compatibiliteit vs Indicatieve modelreeks
  const hasConfirmedModels = compatibleModels.length > 0;
  const compatibilityStatus = hasConfirmedModels ? 'CONFIRMED' : 'INDICATIVE';
  const compatibilityBadge = hasConfirmedModels ? '✓ Bevestigde compatibiliteit' : '≈ Indicatieve modelreeks';
  const compatibilityClass = hasConfirmedModels
    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
    : 'bg-amber-500/10 text-amber-300 border-amber-500/20';

  // Determine primary machine type
  let machineType = MACHINE_TYPES.OTHER;
  for (const m of compatibleModels) {
    const cat = String(m.category || m.category_slug || '').toLowerCase();
    const name = String(m.model_name || '').toUpperCase();
    if (cat.includes('kettingzaag') || name.startsWith('MS ') || name.startsWith('02')) {
      machineType = MACHINE_TYPES.CHAINSAW;
      break;
    }
    if (cat.includes('bosmaaier') || name.startsWith('FS ')) {
      machineType = MACHINE_TYPES.BRUSHCUTTER;
      break;
    }
    if (cat.includes('bladblazer') || name.startsWith('BG ') || name.startsWith('BR ') || name.startsWith('SH ')) {
      machineType = MACHINE_TYPES.BLOWER;
      break;
    }
    if (cat.includes('heggenschaar') || name.startsWith('HS ')) {
      machineType = MACHINE_TYPES.HEDGE_TRIMMER;
      break;
    }
    if (cat.includes('doorslijper') || name.startsWith('TS ')) {
      machineType = MACHINE_TYPES.CUT_OFF_SAW;
      break;
    }
  }

  // UX-1: keep the verified German catalog name available for DE pages and
  // for searchers that enter "Griffschale". Never invent a translation.
  const germanName = partObj.part_name_de ? String(partObj.part_name_de).trim() : null;
  return {
    part_number: partNo,
    part_number_display: formattedNo,
    part_name: cleanName,
    part_name_de: germanName,
    category_id: category.id,
    category_label: category.label,
    category_icon: category.icon,
    origin_type: 'OEM-referentie',
    compatibility_status: compatibilityStatus,
    compatibility_badge: compatibilityBadge,
    compatibility_class: compatibilityClass,
    machine_type_id: machineType.id,
    machine_type_label: machineType.label,
    compatible_models: compatibleModels,
    compatible_models_count: compatibleModels.length,
    diagram_section: diagramSection,
    diagram_position: diagramPosition,
    part_detail_url: `/onderdeelnummer/${partNo}/`,
    purchase_offer: purchaseOffer,
    purchase_offers: purchaseOffers,
    supersession: supersession
  };
}

/**
 * Main Search Function for Intelligent Parts Search
 *
 * @param {string} query
 * @param {Object} [filters={}]
 * @param {Object} [options={}]
 * @returns {Object}
 */
export function searchIntelligentParts(query = '', rawFilters = {}, options = {}) {
  // UX-1: the UI sends "all" for unselected filters; treat it as absent so it
  // never scopes the track-2 search to a model or category named "all".
  const filters = { ...(rawFilters || {}) };
  for (const key of ['machine_type', 'category', 'model', 'compatibility']) {
    if (typeof filters[key] === 'string' && filters[key].trim().toLowerCase() === 'all') filters[key] = '';
  }
  const rawQ = (typeof query === 'string' ? query : '').trim();
  const limit = Math.max(1, Math.min(options.limit || 30, 100));
  const page = Math.max(1, options.page || 1);
  const offset = (page - 1) * limit;
  const database = options.database || null;

  const parsedPartNo = normalizeSearchPartNumber(rawQ);

  let rawCandidates = [];
  let isExactPartLookup = false;
  let activeSupersessionNotice = null;

  // Track 1: Part Number Search (11 digits or series prefix)
  if (parsedPartNo && parsedPartNo.type === 'EXACT_PART_NUMBER') {
    isExactPartLookup = true;
    const resolved = PartCatalogResolver.resolvePartNumber(parsedPartNo.canonical, database);
    if (resolved && resolved.part_number) {
      rawCandidates.push(resolved);
    }
    // Check if part has a supersession replacement
    activeSupersessionNotice = checkPartSupersession(parsedPartNo.canonical);
    if (activeSupersessionNotice && activeSupersessionNotice.target_part) {
      const targetResolved = PartCatalogResolver.resolvePartNumber(activeSupersessionNotice.target_part, database);
      if (targetResolved && targetResolved.part_number) {
        rawCandidates.push(targetResolved);
      }
    }
  } else if (parsedPartNo && parsedPartNo.type === 'SERIES_PREFIX') {
    // 4-digit series prefix e.g. "1121"
    rawCandidates = PartCatalogResolver.searchParts(parsedPartNo.canonical, 150, { database });
  } else {
    // Track 2: Model Scoping or General Search
    const modelExtraction = PartCatalogResolver.extractModelAndComponent(rawQ);
    const hasPureModelQuery = modelExtraction && modelExtraction.canonical_model_id && !modelExtraction.component_query;
    const targetModelId = filters.model || (hasPureModelQuery ? modelExtraction.canonical_model_id : null);

    const preloadedModelParts = targetModelId
      ? PartCatalogResolver.getPartsForModel(targetModelId, null, null, database)
      : [];
    const hasModelParts = Boolean(targetModelId && preloadedModelParts && preloadedModelParts.length > 0);

    if (hasModelParts && (!modelExtraction || !modelExtraction.component_query)) {
      // Return parts for this model
      rawCandidates = preloadedModelParts;
    } else {
      // General / composite / text search
      rawCandidates = PartCatalogResolver.searchParts(rawQ, 150, {
        database,
        modelId: filters.model || options.modelId
      });
    }
  }

  // Enrich raw parts
  let enriched = rawCandidates.map(p => enrichSearchResultPart(p, database)).filter(Boolean);

  // Deduplicate by part number
  const seen = new Set();
  enriched = enriched.filter(p => {
    if (seen.has(p.part_number)) return false;
    seen.add(p.part_number);
    return true;
  });

  // Apply Multi-Dimensional Filters
  if (filters.machine_type && filters.machine_type !== 'all') {
    enriched = enriched.filter(p => p.machine_type_id === filters.machine_type);
  }

  if (filters.category && filters.category !== 'all') {
    enriched = enriched.filter(p => p.category_id === filters.category);
  }

  if (filters.compatibility && filters.compatibility !== 'all') {
    enriched = enriched.filter(p => p.compatibility_status === filters.compatibility);
  }

  if (filters.model && filters.model !== 'all') {
    const filterModelClean = filters.model.toLowerCase().replace(/[^a-z0-9]/g, '');
    enriched = enriched.filter(p => {
      return p.compatible_models.some(m => {
        const mClean = (m.model_name || m.slug || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return mClean.includes(filterModelClean);
      });
    });
  }

  if (filters.has_direct_link === true || filters.has_direct_link === 'true') {
    enriched = enriched.filter(p => p.purchase_offer && p.purchase_offer.is_direct);
  }

  const totalMatches = enriched.length;
  const paginatedResults = enriched.slice(offset, offset + limit);
  const totalPages = Math.ceil(totalMatches / limit) || 1;

  // Available filter counts based on current candidate set
  const availableCategories = Object.values(PART_CATEGORIES).map(cat => ({
    ...cat,
    count: enriched.filter(p => p.category_id === cat.id).length
  })).filter(c => c.count > 0);

  const availableMachineTypes = Object.values(MACHINE_TYPES).map(mt => ({
    ...mt,
    count: enriched.filter(p => p.machine_type_id === mt.id).length
  })).filter(m => m.count > 0);

  return {
    query: rawQ,
    is_exact_part_lookup: isExactPartLookup,
    total_matches: totalMatches,
    page,
    limit,
    total_pages: totalPages,
    results: paginatedResults,
    supersession_notice: activeSupersessionNotice,
    available_filters: {
      categories: availableCategories,
      machine_types: availableMachineTypes
    },
    applied_filters: filters
  };
}
