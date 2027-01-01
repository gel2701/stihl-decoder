/**
 * Affiliate attribution context for STIHLDecoder.
 *
 * Adds a non-personal sub-ID to outbound marketplace URLs at render time so
 * Amazon Associates (ascsubtag) and eBay Partner Network (customid) can
 * attribute clicks to the page type, part, model, placement and link type.
 * It never changes the associate tag or EPN campaign ID, and never removes
 * an existing non-empty sub-ID.
 */

const MARKETPLACE_DISPLAY = Object.freeze({
  'amazon.nl': 'Amazon.nl',
  'amazon.de': 'Amazon.de',
  'amazon.com': 'Amazon.com',
  'ebay.nl': 'eBay.nl',
  'ebay.de': 'eBay.de',
  'ebay.com': 'eBay.com',
  'bol.com': 'Bol.com'
});

const AMAZON_HOST_PATTERN = /^(?:www\.)?amazon\.(?:nl|de|com)$/i;
const EBAY_HOST_PATTERN = /^(?:www\.)?ebay\.(?:nl|de|com)$/i;
const BOL_PARTNER_HOST_PATTERN = /^partner\.bol\.com$/i;

function cleanSegment(value, maxLength = 24) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength);
}

export function getMarketplaceDisplayName(marketplace) {
  const key = String(marketplace || '').trim().toLowerCase();
  return MARKETPLACE_DISPLAY[key] || null;
}

/**
 * Makes the marketplace domain explicit in a CTA label, for example
 * "Bekijk onderdeel op Amazon" -> "... op Amazon.nl".
 * Labels that already name a domain are left unchanged.
 */
export function localizeMarketplaceLabel(label, marketplace) {
  const text = String(label || '');
  if (!text) return text;
  const display = getMarketplaceDisplayName(marketplace);
  if (!display) return text;
  if (display === 'Bol.com') {
    if (/bol\.com/i.test(text)) return text;
    return text.replace(/\bBol\b/g, 'Bol.com');
  }
  const provider = display.startsWith('Amazon') ? 'Amazon' : 'eBay';
  if (new RegExp(`${provider}\\.(?:nl|de|com)`, 'i').test(text)) return text;
  return text.replace(new RegExp(`\\b${provider}\\b`, 'g'), display);
}

/**
 * Builds a short, deterministic, zero-PII attribution ID.
 * @param {Object} ctx
 * @returns {string}
 */
export function buildAffiliateSubId(ctx = {}) {
  const marketplace = String(ctx.marketplace || '').toLowerCase();
  const provider = String(ctx.provider || (marketplace.startsWith('ebay') ? 'ebay' : (marketplace.startsWith('bol') ? 'bol' : 'amazon'))).toLowerCase();
  const marketCode = String(ctx.market || '').toLowerCase();
  const locale = String(ctx.locale || '').toLowerCase();
  const market = marketCode === 'de' || /\.de$/.test(marketplace) || locale.startsWith('de') ? 'de' : 'nl';
  const providerSegment = provider === 'ebay' ? 'eb' : (provider === 'bol' ? 'bl' : 'az');

  const segments = ['sd', providerSegment, market];
  const pageType = cleanSegment(ctx.pageType || ctx.page_type || 'page', 16);
  if (pageType) segments.push(pageType);

  const partNumber = cleanSegment(ctx.partNumber || ctx.part_number || '', 20).replace(/-/g, '');
  const model = cleanSegment(ctx.model || ctx.modelContext || ctx.modelSlug || '', 18).replace(/-/g, '');
  if (partNumber) segments.push(`p${partNumber}`);
  else if (model) segments.push(`m${model}`);

  const placement = cleanSegment(ctx.placement || '', 20);
  if (placement) segments.push(placement);

  if (String(ctx.linkType || '').toUpperCase() === 'DIRECT_OFFER') segments.push('d');
  else if (String(ctx.linkType || '').toUpperCase() === 'SEARCH_FALLBACK') segments.push('s');

  return segments.join('_').slice(0, 100).replace(/_+$/, '');
}

/**
 * Adds the correct marketplace sub-ID to a supported affiliate URL.
 * Returns the original string when the URL is unsupported or invalid.
 * @param {string} rawUrl
 * @param {Object} ctx
 * @returns {string}
 */
export function withAffiliateAttribution(rawUrl, ctx = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return rawUrl;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return rawUrl;
  }
  if (parsed.protocol !== 'https:') return rawUrl;

  let provider = null;
  if (AMAZON_HOST_PATTERN.test(parsed.hostname)) provider = 'amazon';
  else if (EBAY_HOST_PATTERN.test(parsed.hostname)) provider = 'ebay';
  else if (BOL_PARTNER_HOST_PATTERN.test(parsed.hostname) && parsed.pathname === '/click/click') provider = 'bol';
  if (!provider) return rawUrl;

  const paramName = provider === 'amazon' ? 'ascsubtag' : (provider === 'bol' ? 'subid' : 'customid');
  const existing = parsed.searchParams.get(paramName);
  if (existing && existing.trim()) return rawUrl;

  const tld = parsed.hostname.toLowerCase().endsWith('.de') ? 'de' : (parsed.hostname.toLowerCase().endsWith('.com') ? 'com' : 'nl');
  const subId = buildAffiliateSubId({
    ...ctx,
    provider,
    marketplace: ctx.marketplace || (provider === 'bol' ? 'bol.com' : `${provider}.${tld}`)
  });
  if (!subId) return rawUrl;

  parsed.searchParams.set(paramName, subId);
  return parsed.toString();
}
