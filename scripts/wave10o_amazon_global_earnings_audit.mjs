#!/usr/bin/env node
/**
 * Wave 10O — international Amazon link audit (static, read-only, no clicks).
 *
 * Samples existing ACTIVE Amazon offers from the central verified registry
 * across both marketplaces, OEM/aftermarket, supersessions, alternative ASINs,
 * maintenance products, accessories and YouTube video description links.
 *
 * It validates URL structure, marketplace, tracking ID, original ASIN and
 * search fallback. It does NOT open affiliate links, make test purchases or
 * bypass Amazon restrictions. Final marketplace, final product identity,
 * exact-vs-alternative redirect and commission attribution therefore stay
 * explicitly NOT_OBSERVED.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAmazonTagForMarket } from '../src/affiliate/MarketContext.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
const SUPERSESSIONS_PATH = path.join(ROOT, 'data', 'parts_supersessions.json');
const MAINTENANCE_PATH = path.join(ROOT, 'data', 'maintenance_commerce.json');
const ACCESSORIES_PATH = path.join(ROOT, 'data', 'maintenance_accessories.json');
const VIDEO_DESCRIPTIONS_PATH = path.join(ROOT, 'output', 'video-commerce', 'youtube_descriptions.md');
const OUTPUT_PATH = path.join(ROOT, 'data', 'affiliate', 'amazon_global_earnings_audit.json');
const ALLOWED_HOSTS = new Set(['amazon.nl', 'amazon.de', 'www.amazon.nl', 'www.amazon.de']);
const ASIN_RE = /^[A-Z0-9]{10}$/;

function readJson(filePath, fallback = null) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return fallback; }
}

function normalizeHost(hostname) {
  return String(hostname || '').toLowerCase();
}

function extractPartNumbers(value, out = new Set()) {
  if (!value) return out;
  if (typeof value === 'string') {
    for (const match of value.matchAll(/\b\d{11}\b/g)) out.add(match[0]);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) extractPartNumbers(item, out);
    return out;
  }
  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      extractPartNumbers(key, out);
      if (item && typeof item === 'object') {
        for (const field of ['part_number', 'partNumber', 'canonical_part_number', 'from_part', 'to_part']) {
          if (typeof item[field] === 'string') extractPartNumbers(item[field], out);
        }
        if (Array.isArray(item.items)) extractPartNumbers(item.items, out);
      }
      if (typeof item === 'string') extractPartNumbers(item, out);
    }
  }
  return out;
}

function pickEvenly(items, count) {
  if (!Array.isArray(items) || items.length === 0 || count <= 0) return [];
  if (items.length <= count) return [...items];
  const picked = [];
  const used = new Set();
  for (let i = 0; i < count; i += 1) {
    let index = Math.round((i * (items.length - 1)) / (count - 1));
    while (used.has(index)) index = (index + 1) % items.length;
    used.add(index);
    picked.push(items[index]);
  }
  return picked;
}

function auditUrl(rawUrl, { expectedMarketplace = null, expectedTag = null, expectedAsin = null, kind = 'direct' } = {}) {
  const result = {
    url: typeof rawUrl === 'string' ? rawUrl.replace(/ascsubtag=[^&]+/g, 'ascsubtag=[runtime]') : null,
    present: typeof rawUrl === 'string' && rawUrl.length > 0,
    https: false,
    host: null,
    allowed_host: false,
    marketplace_matches_record: null,
    path: null,
    path_matches_kind: false,
    asin_in_url: null,
    original_asin_matches: null,
    tracking_id: null,
    tracking_id_valid: false,
    tracking_id_matches_record: null,
    has_sub_attribution: false,
    valid: false,
    issues: []
  };
  if (!result.present) { result.issues.push('MISSING_URL'); return result; }
  let parsed;
  try { parsed = new URL(rawUrl); } catch { result.issues.push('INVALID_URL'); return result; }
  result.https = parsed.protocol === 'https:';
  if (!result.https) result.issues.push('NOT_HTTPS');
  result.host = normalizeHost(parsed.hostname);
  result.allowed_host = ALLOWED_HOSTS.has(result.host);
  if (!result.allowed_host) result.issues.push('UNSUPPORTED_HOST');
  const normalizedMarketplace = result.host.replace(/^www\./, '');
  if (expectedMarketplace) {
    result.marketplace_matches_record = normalizedMarketplace === String(expectedMarketplace).toLowerCase();
    if (!result.marketplace_matches_record) result.issues.push('MARKETPLACE_MISMATCH');
  }
  result.path = parsed.pathname;
  const dpMatch = parsed.pathname.match(/^\/dp\/([A-Z0-9]{10})\/?$/);
  const searchMatch = parsed.pathname.match(/^\/s\/?$/);
  if (kind === 'direct') {
    result.path_matches_kind = Boolean(dpMatch);
    result.asin_in_url = dpMatch ? dpMatch[1] : null;
    if (!dpMatch) result.issues.push('NOT_DIRECT_PRODUCT_PATH');
    if (expectedAsin) {
      result.original_asin_matches = result.asin_in_url === String(expectedAsin).toUpperCase();
      if (!result.original_asin_matches) result.issues.push('ASIN_MISMATCH');
    }
  } else {
    result.path_matches_kind = Boolean(searchMatch) && Boolean(parsed.searchParams.get('k'));
    if (!result.path_matches_kind) result.issues.push('NOT_SEARCH_PATH');
  }
  const tags = parsed.searchParams.getAll('tag');
  result.tracking_id = tags.length === 1 ? tags[0] : null;
  const expected = expectedTag || (normalizedMarketplace.startsWith('amazon.') ? getAmazonTagForMarket(normalizedMarketplace) : null);
  result.tracking_id_valid = tags.length === 1 && Boolean(tags[0]) && (!expected || tags[0] === expected);
  if (!result.tracking_id_valid) result.issues.push(tags.length === 0 ? 'MISSING_TRACKING_ID' : (tags.length > 1 ? 'MULTIPLE_TRACKING_IDS' : 'TRACKING_ID_MISMATCH'));
  result.has_sub_attribution = Boolean(parsed.searchParams.get('ascsubtag'));
  result.valid = result.https && result.allowed_host && result.path_matches_kind && result.tracking_id_valid
    && result.marketplace_matches_record !== false && result.original_asin_matches !== false;
  return result;
}

function main() {
  const registry = readJson(REGISTRY_PATH, { offers: [] });
  const active = (registry.offers || []).filter((offer) => offer && offer.status === 'ACTIVE' && offer.asin && offer.marketplace);
  if (active.length === 0) throw new Error('No ACTIVE Amazon offers available for audit');

  const supersessions = readJson(SUPERSESSIONS_PATH, { relations: [] });
  const supersessionParts = new Set();
  for (const relation of (supersessions.relations || [])) {
    if (relation?.from_part) supersessionParts.add(String(relation.from_part).replace(/\D/g, ''));
    if (relation?.to_part) supersessionParts.add(String(relation.to_part).replace(/\D/g, ''));
  }
  const maintenanceData = readJson(MAINTENANCE_PATH, {});
  const maintenanceParts = new Set([...JSON.stringify(maintenanceData).matchAll(/\b\d{11}\b/g)].map((match) => match[0]));
  const accessories = readJson(ACCESSORIES_PATH, { products: [] });
  const accessoryParts = new Set((accessories.products || []).map((product) => String(product.partNumber || '').replace(/\D/g, '')).filter(Boolean));

  const byPart = new Map();
  for (const offer of active) {
    const pn = String(offer.part_number || '').replace(/\D/g, '');
    if (!byPart.has(pn)) byPart.set(pn, []);
    byPart.get(pn).push(offer);
  }
  const sortedActive = [...active].sort((a, b) => `${a.marketplace}|${a.asin}|${a.part_number}`.localeCompare(`${b.marketplace}|${b.asin}|${b.part_number}`));
  const isOem = (offer) => offer.oem_brand_classification === 'GENUINE_STIHL' || /^stihl$/i.test(String(offer.brand || '').trim());
  const alternativeOffers = [];
  for (const list of byPart.values()) {
    const ordered = [...list].sort((a, b) => `${a.marketplace}|${a.asin}`.localeCompare(`${b.marketplace}|${b.asin}`));
    if (new Set(ordered.map((offer) => `${offer.marketplace}|${offer.asin}`)).size <= 1) continue;
    alternativeOffers.push(...ordered.slice(1));
  }

  const strataPools = {
    amazon_nl: sortedActive.filter((offer) => offer.marketplace === 'amazon.nl'),
    amazon_de: sortedActive.filter((offer) => offer.marketplace === 'amazon.de'),
    oem_stihl: sortedActive.filter(isOem),
    aftermarket: sortedActive.filter((offer) => !isOem(offer)),
    supersession: sortedActive.filter((offer) => supersessionParts.has(String(offer.part_number || '').replace(/\D/g, ''))),
    alternative_asin: alternativeOffers.sort((a, b) => `${a.marketplace}|${a.asin}|${a.part_number}`.localeCompare(`${b.marketplace}|${b.asin}|${b.part_number}`)),
    maintenance: sortedActive.filter((offer) => maintenanceParts.has(String(offer.part_number || '').replace(/\D/g, ''))),
    accessories: sortedActive.filter((offer) => accessoryParts.has(String(offer.part_number || '').replace(/\D/g, '')))
  };

  const sampleMap = new Map();
  const adjust = (offer, stratum) => {
    const key = `${offer.marketplace}|${offer.asin}|${offer.part_number}`;
    if (!sampleMap.has(key)) sampleMap.set(key, { offer, strata: new Set(), source: 'verified_amazon_registry' });
    sampleMap.get(key).strata.add(stratum);
  };
  const perStratumTargets = {
    amazon_nl: 6, amazon_de: 6, oem_stihl: 6, aftermarket: 6,
    supersession: 6, alternative_asin: 6, maintenance: 6, accessories: 4
  };
  const stratumAvailability = {};
  for (const [stratum, pool] of Object.entries(strataPools)) {
    stratumAvailability[stratum] = pool.length;
    for (const offer of pickEvenly(pool, perStratumTargets[stratum] || 4)) adjust(offer, stratum);
  }

  const videoLinks = [];
  if (fs.existsSync(VIDEO_DESCRIPTIONS_PATH)) {
    const markdown = fs.readFileSync(VIDEO_DESCRIPTIONS_PATH, 'utf8');
    const uniqueUrls = new Set();
    for (const match of markdown.matchAll(/https:\/\/(?:www\.)?amazon\.(?:nl|de)\/dp\/[A-Z0-9]{10}\?[^\s)]+/g)) uniqueUrls.add(match[0]);
    const registryByAsin = new Map(active.map((offer) => [`${offer.marketplace}|${offer.asin}`, offer]));
    for (const url of [...uniqueUrls].sort()) {
      const parsed = new URL(url);
      const asin = parsed.pathname.match(/\/dp\/([A-Z0-9]{10})/)?.[1] || null;
      const marketplace = normalizeHost(parsed.hostname).replace(/^www\./, '');
      const offer = asin ? registryByAsin.get(`${marketplace}|${asin}`) : null;
      videoLinks.push({ url, asin, marketplace, offer: offer || null });
    }
  }
  for (const video of videoLinks) {
    if (video.offer) adjust(video.offer, 'youtube_video');
  }

  // Fill the sample to at least 50 unique registry offers with a deterministic
  // even spread over all ACTIVE offers.
  const minimumRegistrySample = 50;
  if (sampleMap.size < minimumRegistrySample) {
    for (const offer of pickEvenly(sortedActive, minimumRegistrySample)) adjust(offer, 'general_active_spread');
  }

  const items = [];
  for (const { offer, strata, source } of sampleMap.values()) {
    const direct = auditUrl(offer.direct_affiliate_url, {
      expectedMarketplace: offer.marketplace,
      expectedTag: offer.affiliate_tag || getAmazonTagForMarket(offer.marketplace),
      expectedAsin: offer.asin,
      kind: 'direct'
    });
    if (offer.affiliate_tag && direct.tracking_id && offer.affiliate_tag !== direct.tracking_id) {
      direct.tracking_id_valid = false;
      if (!direct.issues.includes('RECORD_TAG_MISMATCH')) direct.issues.push('RECORD_TAG_MISMATCH');
      direct.valid = false;
    }
    const search = auditUrl(offer.search_fallback_url, {
      expectedMarketplace: offer.marketplace,
      expectedTag: offer.affiliate_tag || getAmazonTagForMarket(offer.marketplace),
      kind: 'search'
    });
    items.push({
      source,
      strata: [...strata],
      part_number: offer.part_number,
      marketplace: offer.marketplace,
      asin: offer.asin,
      brand: offer.brand || null,
      oem_brand_classification: offer.oem_brand_classification || null,
      is_oem_stihl: isOem(offer),
      verification_date: offer.verification_date || null,
      direct,
      search_fallback: search,
      redirect_observation: {
        status: 'NOT_TESTED_NO_AUTHORIZED_GEO_TEST',
        final_marketplace: null,
        final_product_identity: null,
        exact_match_or_alternative: null
      },
      commission_observation: 'NOT_OBSERVED_NO_ACCOUNT_REPORT_ACCESS'
    });
  }
  for (const video of videoLinks) {
    const direct = auditUrl(video.url, {
      expectedMarketplace: video.marketplace,
      expectedTag: getAmazonTagForMarket(video.marketplace),
      expectedAsin: video.asin,
      kind: 'direct'
    });
    items.push({
      source: 'youtube_description',
      strata: ['youtube_video_link'],
      part_number: video.offer?.part_number || null,
      marketplace: video.marketplace,
      asin: video.asin,
      brand: video.offer?.brand || null,
      oem_brand_classification: video.offer?.oem_brand_classification || null,
      is_oem_stihl: video.offer ? isOem(video.offer) : null,
      verification_date: video.offer?.verification_date || null,
      matched_registry_offer: Boolean(video.offer),
      direct,
      search_fallback: null,
      redirect_observation: {
        status: 'NOT_TESTED_NO_AUTHORIZED_GEO_TEST',
        final_marketplace: null,
        final_product_identity: null,
        exact_match_or_alternative: null
      },
      commission_observation: 'NOT_OBSERVED_NO_ACCOUNT_REPORT_ACCESS'
    });
  }

  const staticDeviations = items.filter((item) => !item.direct.valid || (item.search_fallback && !item.search_fallback.valid));
  const countBy = (predicate) => items.filter(predicate).length;
  const strataCounts = {};
  for (const item of items) for (const stratum of item.strata) strataCounts[stratum] = (strataCounts[stratum] || 0) + 1;

  const summary = {
    sampled_links: items.length,
    unique_offers: new Set(items.map((item) => `${item.marketplace}|${item.asin}|${item.part_number || ''}`)).size,
    registry_offers_in_sample: sampleMap.size,
    video_links_checked: videoLinks.length,
    video_links_matched_registry: videoLinks.filter((video) => video.offer).length,
    static_valid_links: countBy((item) => item.direct.valid),
    tracking_id_valid: countBy((item) => item.direct.tracking_id_valid),
    original_asin_valid: countBy((item) => item.direct.original_asin_matches === true),
    search_fallback_checked: countBy((item) => Boolean(item.search_fallback)),
    search_fallback_valid: countBy((item) => item.search_fallback?.valid === true),
    static_deviations: staticDeviations.length,
    oem_stihl_links: countBy((item) => item.is_oem_stihl === true),
    aftermarket_links: countBy((item) => item.is_oem_stihl === false),
    live_redirects_confirmed: 0,
    international_redirects_confirmed: 0,
    affiliate_commission_confirmed: 0,
    marketplaces: {
      'amazon.nl': countBy((item) => item.marketplace === 'amazon.nl'),
      'amazon.de': countBy((item) => item.marketplace === 'amazon.de')
    },
    strata: strataCounts,
    stratum_availability: stratumAvailability,
    stratum_notes: {
      accessories: 'Voor de drie accessoire-producten in maintenance_accessories.json bestaan geen ACTIVE Amazon-aanbiedingen; daarom 0 in deze Amazon-linkaudit.',
      alternative_asin: 'Onderdelen met meer dan één bestaande ACTIVE Amazon-aanbieding (andere ASIN of tweede marketplace).'
    },
    program_risk: {
      exact_match_guaranteed: false,
      observed_product_deviations: 0,
      unobserved_risk: 'Amazon Global Earning/OneLink kan bij een internationale bezoeker een lokaal alternatief of zoekresultaten tonen. Dat is niet live getest en mag nooit als compatibiliteit of levering worden opgeslagen.'
    }
  };

  const output = {
    schema_version: 'amazon-global-earnings-audit-v1',
    status: staticDeviations.length === 0 ? 'MEASURED_STATIC_AUDIT_ALL_VALID' : 'MEASURED_STATIC_AUDIT_WITH_DEVIATIONS',
    measured_at: new Date().toISOString(),
    method: 'STATIC_LINK_AUDIT_ONLY_NO_AFFILIATE_CLICKS_NO_TEST_PURCHASES',
    source_registry: 'data/affiliate/verified_amazon_registry.json',
    source_video_descriptions: fs.existsSync(VIDEO_DESCRIPTIONS_PATH) ? 'output/video-commerce/youtube_descriptions.md' : null,
    sample_policy: 'Deterministic representative sample across amazon.nl/de, OEM/aftermarket, supersessions, alternative ASINs, maintenance, accessories and YouTube description links.',
    summary,
    deviations: staticDeviations.map((item) => ({
      part_number: item.part_number,
      marketplace: item.marketplace,
      asin: item.asin,
      source: item.source,
      strata: item.strata,
      direct_issues: item.direct.issues,
      search_issues: item.search_fallback?.issues || []
    })),
    items
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({ output: path.relative(ROOT, OUTPUT_PATH), summary }, null, 2));
}

main();
