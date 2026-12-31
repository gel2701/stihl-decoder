/**
 * src/analytics/AffiliateDestinationAnalysis.js
 *
 * Phase 120 — classify stored first-party affiliate clicks by their actual
 * destination and summarise historical search intent without inventing data.
 *
 * Rules:
 *   - The clicked destination URL, when stored, is the primary evidence.
 *   - When no URL was stored, only explicit stored link_type/offer_type fields
 *     may separate direct from search; a search term is never inferred.
 *   - A click on an Amazon/eBay search URL is a search destination, not a direct
 *     product purchase link, even when it came from a part detail page.
 *   - Search terms are read only from the stored destination query parameter
 *     (Amazon `k`, eBay `_nkw`/`q`). Missing history stays missing.
 *   - No raw free text is persisted here; the aggregator uses sanitised,
 *     non-personal search terms only and counts discarded unsafe values.
 */

export const DESTINATION_CLASSES = Object.freeze([
  'amazon_direct_product',
  'amazon_search_link',
  'ebay_direct_product',
  'ebay_search_link',
  'bol_direct_product',
  'other_affiliate',
  'not_classifiable'
]);

export const DESTINATION_LABELS = Object.freeze({
  amazon_direct_product: 'Directe Amazon-productlink',
  amazon_search_link: 'Dynamische Amazon-zoeklink',
  ebay_direct_product: 'Directe eBay-productlink',
  ebay_search_link: 'Dynamische eBay-zoeklink',
  bol_direct_product: 'Directe Bol-productlink',
  other_affiliate: 'Andere bestaande affiliatebestemming',
  not_classifiable: 'Niet betrouwbaar classificeerbaar'
});

const clean = value => (typeof value === 'string' ? value.trim() : '');
const finite = value => typeof value === 'number' && Number.isFinite(value);

function emptyDestinationCounts() {
  return Object.fromEntries(DESTINATION_CLASSES.map(key => [key, 0]));
}

function hostKind(hostname) {
  const host = hostname.toLowerCase().replace(/^www\./, '');
  if (/^amazon\.(nl|de|com)$/.test(host)) return { provider: 'amazon', marketplace: host };
  if (/^ebay\.(nl|de|com)$/.test(host)) return { provider: 'ebay', marketplace: host };
  if (host === 'bol.com' || host === 'partner.bol.com') return { provider: 'bol', marketplace: 'bol.com' };
  return null;
}

/**
 * Sanitises a search term that was actually stored in a destination URL.
 * Returns null for PII-like or unsafe values; the caller counts these misses.
 *
 * @param {*} rawValue
 * @returns {string|null}
 */
export function sanitizeStoredSearchTerm(rawValue) {
  if (typeof rawValue !== 'string') return null;
  let value = rawValue;
  try {
    value = decodeURIComponent(rawValue.replace(/\+/g, ' '));
  } catch {
    value = rawValue.replace(/\+/g, ' ');
  }
  value = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!value) return null;
  if (value.length > 120) value = value.slice(0, 120).trim();
  if (/@|https?:\/\/|www\./i.test(value)) return null;
  // Remove canonical STIHL part numbers (4-3-4 or 11 digits) before checking
  // whether the remaining text contains phone-like or other long digit runs.
  const withoutParts = value
    .replace(/\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g, ' ')
    .replace(/\b\d{11}\b/g, ' ');
  if (/\b\d{6,}\b/.test(withoutParts)) return null;
  if (/\b(?:\+?\d[\d\s().-]{7,}\d)\b/.test(withoutParts)) return null;
  return value;
}

function extractPartNumbers(term) {
  const found = new Set();
  for (const match of String(term || '').matchAll(/\b(\d{4})[\s.-]?(\d{3})[\s.-]?(\d{4})\b/g)) {
    found.add(`${match[1]}${match[2]}${match[3]}`);
  }
  for (const match of String(term || '').matchAll(/\b(\d{11})\b/g)) {
    found.add(match[1]);
  }
  return [...found];
}

/**
 * Parse a stored destination URL. Never guesses when the URL is missing or
 * unreadable.
 *
 * @param {*} destinationUrl
 * @returns {Object|null}
 */
export function parseAffiliateDestination(destinationUrl) {
  const raw = clean(destinationUrl);
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = hostKind(url.hostname);
  const path = url.pathname || '/';
  if (!host) {
    return {
      provider: 'other',
      marketplace: url.hostname.toLowerCase().replace(/^www\./, ''),
      destination_class: 'other_affiliate',
      offer_id: null,
      search_term_raw: null,
      search_term: null,
      search_term_rejected: false
    };
  }

  if (host.provider === 'amazon') {
    const dp = /^\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:\/|$)/i.exec(path);
    if (dp) {
      return {
        provider: 'amazon',
        marketplace: host.marketplace,
        destination_class: 'amazon_direct_product',
        offer_id: dp[1].toUpperCase(),
        search_term_raw: null,
        search_term: null,
        search_term_rejected: false
      };
    }
    const isSearch = /^\/s(?:\/|$)/i.test(path) || /^\/search(?:\/|$)/i.test(path) || url.searchParams.has('k');
    if (isSearch) {
      const rawTerm = url.searchParams.get('k') || url.searchParams.get('field-keywords') || null;
      const searchTerm = sanitizeStoredSearchTerm(rawTerm);
      return {
        provider: 'amazon',
        marketplace: host.marketplace,
        destination_class: 'amazon_search_link',
        offer_id: null,
        search_term_raw: rawTerm,
        search_term: searchTerm,
        search_term_rejected: Boolean(rawTerm) && searchTerm === null
      };
    }
    return {
      provider: 'amazon',
      marketplace: host.marketplace,
      destination_class: 'other_affiliate',
      offer_id: null,
      search_term_raw: null,
      search_term: null,
      search_term_rejected: false
    };
  }

  const item = /^\/itm\/([A-Za-z0-9_-]+)/i.exec(path);
  if (item) {
    return {
      provider: 'ebay',
      marketplace: host.marketplace,
      destination_class: 'ebay_direct_product',
      offer_id: item[1],
      search_term_raw: null,
      search_term: null,
      search_term_rejected: false
    };
  }
  const isSearch = /^\/(?:sch|s|search)(?:\/|$)/i.test(path) || url.searchParams.has('_nkw') || url.searchParams.has('q');
  if (isSearch) {
    const rawTerm = url.searchParams.get('_nkw') || url.searchParams.get('q') || null;
    const searchTerm = sanitizeStoredSearchTerm(rawTerm);
    return {
      provider: 'ebay',
      marketplace: host.marketplace,
      destination_class: 'ebay_search_link',
      offer_id: null,
      search_term_raw: rawTerm,
      search_term: searchTerm,
      search_term_rejected: Boolean(rawTerm) && searchTerm === null
    };
  }
  return {
    provider: 'ebay',
    marketplace: host.marketplace,
    destination_class: 'other_affiliate',
    offer_id: null,
    search_term_raw: null,
    search_term: null,
    search_term_rejected: false
  };
}

function fallbackDestinationFromRecordedFields(meta, fields) {
  const linkType = clean(meta?.link_type).toUpperCase();
  const offerType = clean(meta?.offer_type).toUpperCase();
  const direct = ['DIRECT_OFFER', 'DIRECT_ASIN', 'DIRECT_EBAY_ITEM', 'DIRECT_BOL_ITEM', 'MANUAL_ASIN', 'ALTERNATIVE_DIRECT'].includes(linkType)
    || ['MANUAL_ASIN', 'ALTERNATIVE_DIRECT', 'DIRECT_OFFER', 'DIRECT_ASIN', 'DIRECT_EBAY_ITEM', 'DIRECT_BOL_ITEM'].includes(offerType)
    || meta?.product_verified === true;
  const search = linkType === 'SEARCH_FALLBACK' || offerType === 'SEARCH_LINK';
  if (!direct && !search) {
    return { destination_class: 'not_classifiable', reliability: 'UNCLASSIFIABLE', offer_id: null, search_term: null };
  }
  const provider = fields.provider === 'ebay' ? 'ebay' : (fields.provider === 'bol' ? 'bol' : 'amazon');
  return {
    destination_class: provider === 'bol' ? 'bol_direct_product' : `${provider}_${direct ? 'direct_product' : 'search_link'}`,
    reliability: 'RECORDED_LINK_TYPE',
    offer_id: direct ? (fields.offer_id || null) : null,
    search_term: null
  };
}

/**
 * Classify one normalised stored click.
 *
 * @param {Object} input
 * @param {Object} input.meta parsed metadata_json
 * @param {Object} input.fields normalised Phase 119 fields
 * @returns {Object}
 */
export function classifyAffiliateClickDestination({ meta = {}, fields = {} } = {}) {
  const parsed = parseAffiliateDestination(meta.destination_url);
  if (parsed) {
    return {
      destination_class: parsed.destination_class,
      reliability: 'DESTINATION_URL',
      provider: parsed.provider || fields.provider || null,
      marketplace: parsed.marketplace || fields.marketplace || null,
      offer_id: parsed.offer_id || fields.offer_id || null,
      search_term: parsed.search_term,
      search_term_present: Boolean(parsed.search_term_raw),
      search_term_rejected: parsed.search_term_rejected,
      destination_url_present: true
    };
  }
  const fallback = fallbackDestinationFromRecordedFields(meta, fields);
  return {
    ...fallback,
    provider: fields.provider || null,
    marketplace: fields.marketplace || null,
    search_term_present: false,
    search_term_rejected: false,
    destination_url_present: false
  };
}

function hasStoredCanonicalPlacement(meta) {
  return ['primary', 'alternative', 'listing'].includes(clean(meta?.placement).toLowerCase());
}

function hasStoredCanonicalPageType(meta) {
  return ['part_detail', 'repair', 'search'].includes(clean(meta?.page_type).toLowerCase());
}

function emptyPageTypeCounts() {
  return { search: emptyDestinationCounts(), part_detail: emptyDestinationCounts(), repair: emptyDestinationCounts() };
}

/**
 * Aggregate historical click analysis for the overview/DTO.
 *
 * @param {Array<Object>} clicks normalised real clicks (each with fields + meta)
 * @returns {Object}
 */
export function buildHistoricalClickAnalysis(clicks = []) {
  const list = Array.isArray(clicks) ? clicks : [];
  const byDestination = emptyDestinationCounts();
  const reliability = { DESTINATION_URL: 0, RECORDED_LINK_TYPE: 0, UNCLASSIFIABLE: 0 };
  const byPageTypeAndDestination = emptyPageTypeCounts();
  const fieldAvailability = {
    click_date: 0,
    destination_url: 0,
    recorded_link_type_or_offer_type: 0,
    provider: 0,
    marketplace: 0,
    page_path_or_page_type: 0,
    part_number: 0,
    model: 0,
    placement_new_field: 0,
    page_type_new_field: 0,
    offer_id_stored: 0,
    search_term_from_destination_url: 0
  };
  const missingData = {
    destination_url_missing: 0,
    search_term_missing_on_search_link_clicks: 0,
    search_term_rejected_as_unsafe: 0,
    part_number_missing: 0,
    model_missing: 0,
    not_classifiable: 0
  };
  const termMap = new Map();

  for (const click of list) {
    const meta = click?.meta || {};
    const fields = click?.fields || {};
    const classified = classifyAffiliateClickDestination({ meta, fields });
    const destinationClass = DESTINATION_CLASSES.includes(classified.destination_class)
      ? classified.destination_class
      : 'not_classifiable';
    byDestination[destinationClass] += 1;
    reliability[classified.reliability] += 1;
    const pageType = ['search', 'part_detail', 'repair'].includes(fields.page_type) ? fields.page_type : 'search';
    byPageTypeAndDestination[pageType][destinationClass] += 1;

    if (Number.isFinite(click?.timestamp)) fieldAvailability.click_date += 1;
    if (clean(meta.destination_url)) fieldAvailability.destination_url += 1;
    if (clean(meta.link_type) || clean(meta.offer_type) || typeof meta.product_verified === 'boolean') fieldAvailability.recorded_link_type_or_offer_type += 1;
    if (clean(meta.provider) || clean(meta.marketplace)) {
      if (clean(meta.provider)) fieldAvailability.provider += 1;
      if (clean(meta.marketplace)) fieldAvailability.marketplace += 1;
    }
    if (clean(meta.page_path) || clean(meta.page_type)) fieldAvailability.page_path_or_page_type += 1;
    if (fields.part_number) fieldAvailability.part_number += 1;
    if (fields.model) fieldAvailability.model += 1;
    if (hasStoredCanonicalPlacement(meta)) fieldAvailability.placement_new_field += 1;
    if (hasStoredCanonicalPageType(meta)) fieldAvailability.page_type_new_field += 1;
    if (fields.offer_id) fieldAvailability.offer_id_stored += 1;
    if (classified.search_term) fieldAvailability.search_term_from_destination_url += 1;

    if (!classified.destination_url_present) missingData.destination_url_missing += 1;
    if (classified.destination_class === 'not_classifiable') missingData.not_classifiable += 1;
    if (!fields.part_number) missingData.part_number_missing += 1;
    if (!fields.model) missingData.model_missing += 1;
    if (classified.search_term_rejected) missingData.search_term_rejected_as_unsafe += 1;
    if ((destinationClass === 'amazon_search_link' || destinationClass === 'ebay_search_link') && !classified.search_term) {
      missingData.search_term_missing_on_search_link_clicks += 1;
    }

    if (classified.search_term) {
      if (!termMap.has(classified.search_term)) {
        termMap.set(classified.search_term, {
          term: classified.search_term,
          clicks: 0,
          part_numbers: new Set(extractPartNumbers(classified.search_term)),
          marketplaces: new Map(),
          page_types: new Map(),
          providers: new Map()
        });
      }
      const entry = termMap.get(classified.search_term);
      entry.clicks += 1;
      if (classified.marketplace) entry.marketplaces.set(classified.marketplace, (entry.marketplaces.get(classified.marketplace) || 0) + 1);
      if (classified.provider) entry.providers.set(classified.provider, (entry.providers.get(classified.provider) || 0) + 1);
      entry.page_types.set(pageType, (entry.page_types.get(pageType) || 0) + 1);
    }
  }

  const topSearchDestinationTerms = [...termMap.values()]
    .sort((a, b) => (b.clicks - a.clicks) || a.term.localeCompare(b.term))
    .slice(0, 50)
    .map(entry => ({
      term: entry.term,
      clicks: entry.clicks,
      part_numbers: [...entry.part_numbers].sort(),
      marketplaces: Object.fromEntries([...entry.marketplaces.entries()].sort()),
      providers: Object.fromEntries([...entry.providers.entries()].sort()),
      page_types: Object.fromEntries([...entry.page_types.entries()].sort())
    }));

  const directProductClicks = byDestination.amazon_direct_product + byDestination.ebay_direct_product;
  const searchDestinationClicks = byDestination.amazon_search_link + byDestination.ebay_search_link;
  const fromSearchPages = byPageTypeAndDestination.search;
  const fromPartDetailPages = byPageTypeAndDestination.part_detail;

  return {
    total_real_clicks: list.length,
    by_destination: byDestination,
    by_destination_reliability: reliability,
    by_page_type_and_destination: byPageTypeAndDestination,
    summary: {
      direct_product_clicks: directProductClicks,
      amazon_direct_product_clicks: byDestination.amazon_direct_product,
      ebay_direct_product_clicks: byDestination.ebay_direct_product,
      dynamic_search_link_clicks: searchDestinationClicks,
      amazon_search_link_clicks: byDestination.amazon_search_link,
      ebay_search_link_clicks: byDestination.ebay_search_link,
      other_affiliate_clicks: byDestination.other_affiliate,
      not_classifiable_clicks: byDestination.not_classifiable,
      search_result_page_clicks: fromSearchPages.amazon_direct_product + fromSearchPages.amazon_search_link + fromSearchPages.ebay_direct_product + fromSearchPages.ebay_search_link + fromSearchPages.other_affiliate + fromSearchPages.not_classifiable,
      search_result_page_direct_product_clicks: fromSearchPages.amazon_direct_product + fromSearchPages.ebay_direct_product,
      search_result_page_dynamic_search_clicks: fromSearchPages.amazon_search_link + fromSearchPages.ebay_search_link,
      part_detail_page_clicks: fromPartDetailPages.amazon_direct_product + fromPartDetailPages.amazon_search_link + fromPartDetailPages.ebay_direct_product + fromPartDetailPages.ebay_search_link + fromPartDetailPages.other_affiliate + fromPartDetailPages.not_classifiable,
      part_detail_page_direct_product_clicks: fromPartDetailPages.amazon_direct_product + fromPartDetailPages.ebay_direct_product,
      part_detail_page_dynamic_search_clicks: fromPartDetailPages.amazon_search_link + fromPartDetailPages.ebay_search_link
    },
    field_availability: fieldAvailability,
    missing_data: missingData,
    top_search_destination_terms: topSearchDestinationTerms,
    notes: [
      'De bestemmings-URL is leidend wanneer die is opgeslagen; anders alleen expliciet opgeslagen link_type/offer_type.',
      'Een klik op een Amazon- of eBay-zoeklink is een zoekbestemming en geen directe productkooplink.',
      'Zoektermen komen uitsluitend uit de opgeslagen bestemmings-URL; ontbrekende historische zoektermen worden niet verzonnen.',
      'Een klik is geen verkoop.'
    ]
  };
}

/**
 * Summarise stored on-site search events without free text. Only previously
 * normalised fields are counted; legacy rows without such fields are reported
 * as missing, never reconstructed.
 *
 * @param {Array<Object>} searchRows analytics_events rows
 */
export function buildOnSiteSearchSummary(searchRows = []) {
  const rows = (Array.isArray(searchRows) ? searchRows : []).filter(row => row && typeof row.event_type === 'string');
  let realEvents = 0;
  let excludedTestOrAutomated = 0;
  let withNormalizedIntent = 0;
  const byQueryType = new Map();
  const intentMap = new Map();
  for (const row of rows) {
    let meta = {};
    try {
      meta = typeof row.metadata_json === 'string' ? JSON.parse(row.metadata_json || '{}') : (row.metadata_json || {});
    } catch {
      meta = {};
    }
    if (row.is_test === true || Number(row.is_test) === 1 || meta.automation_reason || meta.automated_client) {
      excludedTestOrAutomated += 1;
      continue;
    }
    realEvents += 1;
    const queryType = clean(meta.query_type) || 'UNKNOWN';
    byQueryType.set(queryType, (byQueryType.get(queryType) || 0) + 1);
    const normalized = clean(meta.search_query_normalized);
    if (!normalized) continue;
    withNormalizedIntent += 1;
    const key = `${normalized}|${clean(meta.matched_model)}|${clean(meta.query_type)}|${clean(meta.direct_buy_available)}`;
    if (!intentMap.has(key)) {
      intentMap.set(key, {
        search_query_normalized: normalized,
        query_type: clean(meta.query_type) || null,
        matched_model: clean(meta.matched_model) || null,
        matched_part_numbers: Array.isArray(meta.matched_part_numbers)
          ? meta.matched_part_numbers.map(value => String(value).replace(/[^0-9]/g, '')).filter(value => value.length === 11).slice(0, 5)
          : [],
        result_count: finite(Number(meta.result_count)) ? Number(meta.result_count) : null,
        direct_buy_available: typeof meta.direct_buy_available === 'boolean' ? meta.direct_buy_available : null,
        events: 0
      });
    }
    intentMap.get(key).events += 1;
  }
  const eventTypes = {};
  for (const row of rows) eventTypes[row.event_type] = (eventTypes[row.event_type] || 0) + 1;
  return {
    data_status: realEvents > 0 ? 'MEASURED_FIRST_PARTY_SEARCH_EVENTS' : 'NO_SEARCH_EVENTS_AVAILABLE',
    event_types: eventTypes,
    real_events: realEvents,
    excluded_test_or_automated: excludedTestOrAutomated,
    events_with_normalized_intent: withNormalizedIntent,
    legacy_events_without_normalized_intent: realEvents - withNormalizedIntent,
    by_query_type: Object.fromEntries([...byQueryType.entries()].sort((a, b) => b[1] - a[1])),
    top_normalized_intents: [...intentMap.values()]
      .sort((a, b) => (b.events - a.events) || String(a.search_query_normalized).localeCompare(String(b.search_query_normalized)))
      .slice(0, 50),
    notes: [
      'Historische zoekevents bevatten meestal geen opgeslagen vrije zoekterm; die is niet gereconstrueerd.',
      'Nieuwe zoekevents slaan alleen genormaliseerde onderdeel-, model- en categoriecodes of een niet-omkeerbare hash op.'
    ]
  };
}
