/**
 * src/affiliate/AmazonSiteStripeCandidate.js
 *
 * Phase 113 — shared parser for owner-supplied SiteStripe product links.
 *
 * A SiteStripe link proves only which ASIN the owner copied from which
 * marketplace with which affiliate tag. It never proves that the ASIN is the
 * correct physical STIHL part. The candidate therefore always starts as
 * `ASIN_IDENTITY_UNVERIFIED` / `NEEDS_EVIDENCE` and must pass Two-Gate.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { checkHistoricalMismatch } from './HistoricalMismatches.js';

const TAGS = {
  'amazon.nl': env => env.AMAZON_ASSOCIATE_TAG_NL,
  'amazon.de': env => env.AMAZON_ASSOCIATE_TAG_DE
};

/**
 * @param {Object} item `{part_number, url}`
 * @param {Object} [env]
 * @returns {Object} candidate
 * @throws {Error} with a machine-readable code
 */
export function parseSiteStripe(item, env = process.env) {
  const part = PartNormalizer.normalizePartNumber(item?.part_number);
  if (!part || !PartCatalogResolver.resolvePartNumber(part)) throw new Error('INVALID_CANONICAL_PART');
  let url;
  try { url = new URL(item.url); } catch { throw new Error('INVALID_URL'); }
  if (url.protocol !== 'https:' || !['www.amazon.nl', 'www.amazon.de'].includes(url.hostname) || url.username || url.password || url.port || url.hash) throw new Error('INVALID_MARKETPLACE_URL');
  const market = url.hostname.slice(4);
  const tag = TAGS[market](env);
  if (!tag || url.searchParams.get('tag') !== tag) throw new Error('AFFILIATE_TAG_MISMATCH');
  const asin = url.pathname.match(/^\/(?:dp|gp\/product)\/([A-Z0-9]{10})\/?$/)?.[1];
  if (!asin || [...url.searchParams.keys()].some(key => key !== 'tag')) throw new Error('INVALID_ASIN_URL');
  const mismatch = checkHistoricalMismatch(part, asin, '', '');
  if (mismatch.isMismatch) throw new Error(`HISTORICAL_MISMATCH:${mismatch.record.id}`);
  return {
    part_number: part,
    marketplace: market,
    asin,
    source: 'MANUAL_SITESTRIPE_URL',
    affiliate_tag: tag,
    status: 'ASIN_IDENTITY_UNVERIFIED',
    activation_status: 'NEEDS_EVIDENCE',
    missing_evidence: ['INDEPENDENT_ASIN_IDENTITY', 'PRODUCT_TYPE_AND_BRAND', 'TWO_GATE', 'SHIPPING_AND_AUTHORIZATION']
  };
}
