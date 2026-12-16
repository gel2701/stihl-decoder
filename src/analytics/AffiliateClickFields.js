/**
 * src/analytics/AffiliateClickFields.js
 *
 * Phase 119 — normalisation of the eight non-personal affiliate_click fields:
 *   provider, marketplace, part_number, offer_id, placement, product_class,
 *   page_type, model
 *
 * The function returns only those eight fields. Existing legacy attribution
 * fields remain stored separately by the tracker; this module never adds PII
 * and never invents a product class or model that is not evidenced by the
 * existing payload/metadata.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';

export const AFFILIATE_CLICK_FIELDS = Object.freeze([
  'provider',
  'marketplace',
  'part_number',
  'offer_id',
  'placement',
  'product_class',
  'page_type',
  'model'
]);

export const AFFILIATE_PLACEMENTS = Object.freeze(['primary', 'alternative', 'listing']);
export const AFFILIATE_PRODUCT_CLASSES = Object.freeze(['OEM', 'aftermarket', 'kit']);
export const AFFILIATE_PAGE_TYPES = Object.freeze(['part_detail', 'repair', 'search']);
export const AFFILIATE_PROVIDERS = Object.freeze(['amazon', 'ebay']);

const clean = value => (typeof value === 'string' ? value.trim() : '');
const lower = value => clean(value).toLowerCase();

function hostForUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function marketplaceFromHost(host) {
  if (!host) return '';
  if (/^amazon\.(nl|de|com)$/i.test(host)) return host.toLowerCase();
  if (/^ebay\.(nl|de|com)$/i.test(host)) return host.toLowerCase();
  return '';
}

function normalizeProviderValue({ provider, marketplace, destination_url } = {}) {
  const hostMarketplace = marketplaceFromHost(hostForUrl(destination_url));
  if (hostMarketplace) return hostMarketplace.startsWith('ebay') ? 'ebay' : 'amazon';
  const rawProvider = lower(provider);
  if (rawProvider === 'ebay' || rawProvider === 'amazon') return rawProvider;
  const marketplaceHint = lower(marketplace);
  if (marketplaceHint.includes('ebay')) return 'ebay';
  if (marketplaceHint.includes('amazon')) return 'amazon';
  return 'amazon';
}

function normalizeMarketplaceValue({ provider, marketplace, destination_url } = {}) {
  const hostMarketplace = marketplaceFromHost(hostForUrl(destination_url));
  if (hostMarketplace) return hostMarketplace;
  const claimed = lower(marketplace);
  if (/^(amazon|ebay)(\.[a-z]{2,6})?$/.test(claimed)) return claimed;
  return normalizeProviderValue({ provider, marketplace, destination_url }) === 'ebay' ? 'ebay.nl' : 'amazon.nl';
}

export function normalizeAffiliateProvider(input = {}) {
  return normalizeProviderValue(input);
}

export function normalizeAffiliateMarketplace(input = {}) {
  return normalizeMarketplaceValue(input);
}

export function normalizeAffiliatePlacement(input = {}) {
  const raw = lower(input.placement);
  if (AFFILIATE_PLACEMENTS.includes(raw)) return raw;
  if (raw.includes('alternative')) return 'alternative';
  if (
    raw === 'model_parts_table' ||
    raw === 'model_table' ||
    raw === 'guide_content' ||
    raw === 'search_results' ||
    raw.includes('listing')
  ) {
    return 'listing';
  }
  if (
    raw.includes('search') ||
    raw.includes('verified_product_card') ||
    raw.includes('quick_buy') ||
    raw.includes('verified_replacement')
  ) {
    return 'primary';
  }
  if (input.isModelTable === true) return 'listing';
  return 'primary';
}

export function normalizeProductClass(input = {}) {
  const explicit = lower(input.product_class);
  if (explicit === 'kit') return 'kit';
  if (explicit === 'oem') return 'OEM';
  if (explicit === 'aftermarket') return 'aftermarket';

  const packageClass = String(input.package_class || '').toUpperCase();
  if (packageClass === 'SERVICE_KIT' || packageClass.includes('KIT')) return 'kit';

  const classification = String(input.oem_brand_classification || '').toUpperCase();
  if (
    classification === 'GENUINE_STIHL' ||
    input.is_genuine_oem === true ||
    String(input.condition || '').toUpperCase() === 'ORIGINAL' ||
    /^stihl$/i.test(clean(input.brand))
  ) {
    return 'OEM';
  }

  const directOrVerified = input.product_verified === true || Boolean(classification);
  if (
    input.is_genuine_oem === false && directOrVerified ||
    classification ||
    String(input.condition || '').toUpperCase() === 'AFTERMARKET' ||
    (directOrVerified && clean(input.brand))
  ) {
    return 'aftermarket';
  }
  return null;
}

export function normalizePageType(input = {}) {
  const explicit = lower(input.page_type);
  if (AFFILIATE_PAGE_TYPES.includes(explicit)) return explicit;
  const pagePath = lower(input.page_path || input.path || '');
  if (pagePath.startsWith('/onderdeelnummer/') || pagePath.startsWith('/de/ersatzteilnummer/')) return 'part_detail';
  if (
    pagePath.startsWith('/reparatie/') ||
    pagePath.startsWith('/reparatur/') ||
    pagePath.startsWith('/storingen/') ||
    pagePath.startsWith('/gids/') ||
    pagePath.startsWith('/de/ratgeber/') ||
    pagePath.startsWith('/de/guides/')
  ) {
    return 'repair';
  }
  return 'search';
}

export function normalizeOfferId(input = {}) {
  const explicit = clean(input.offer_id) || clean(input.asin_if_known) || clean(input.offer_reference);
  if (explicit) return explicit.slice(0, 64);
  const href = typeof input.destination_url === 'string' ? input.destination_url : '';
  if (!href) return null;
  try {
    const url = new URL(href);
    const path = url.pathname || '';
    const asin = /\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?]|$)/i.exec(path);
    if (asin) return asin[1].toUpperCase();
    const item = /\/itm\/(\d{6,})/i.exec(path);
    if (item) return item[1];
  } catch {
    // An unusable URL yields no offer id; no guessing.
  }
  return null;
}

/**
 * Returns exactly the eight required affiliate_click fields.
 * `part_number` is canonical (11 digits) or null.
 */
export function normalizeAffiliateClickFields(input = {}) {
  const provider = normalizeProviderValue(input);
  const marketplace = normalizeMarketplaceValue(input);
  const rawPart = PartNormalizer.normalizePartNumber(input.part_number);
  const partNumber = /^[0-9]{11}$/.test(rawPart) ? rawPart : null;
  const model = clean(input.model).slice(0, 100) || null;
  return {
    provider,
    marketplace,
    part_number: partNumber,
    offer_id: normalizeOfferId(input),
    placement: normalizeAffiliatePlacement(input),
    product_class: normalizeProductClass(input),
    page_type: normalizePageType(input),
    model
  };
}
