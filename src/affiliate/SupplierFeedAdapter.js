/**
 * src/affiliate/SupplierFeedAdapter.js
 * Phase 131A — reusable, explicitly opt-in supplier feed adapter.
 *
 * This adapter only normalises an authorised supplier CSV feed (ADCELL format)
 * into CANDIDATE records. It is not a second affiliate engine:
 *   - every candidate has activation_allowed = false;
 *   - no tracking URL is fabricated; the feed's product deeplink is kept as-is;
 *   - the existing Two-Gate, evidence, shipping and offer-store gates remain the
 *     only path to an ACTIVE offer;
 *   - an adapter stays disabled unless the program is ACTIVE_AUTHORIZED and the
 *     owner explicitly confirmed authorisation + supplied an authorised feed.
 */

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { validateGtin } from './GtinValidator.js';

export const SUPPLIER_PROGRAM_STATUS = Object.freeze({
  ACTIVE_AUTHORIZED: 'ACTIVE_AUTHORIZED',
  FEED_AVAILABLE: 'FEED_AVAILABLE',
  NEEDS_AUTHORIZATION: 'NEEDS_AUTHORIZATION',
  NEEDS_EVIDENCE: 'NEEDS_EVIDENCE',
  PROGRAM_ENDED: 'PROGRAM_ENDED',
  UNSUITABLE: 'UNSUITABLE',
  // Legacy aliases kept for existing callers/tests.
  ENDED: 'PROGRAM_ENDED',
  CANDIDATE_REQUIRES_OWNER_CONSENT: 'CANDIDATE_REQUIRES_OWNER_CONSENT'
});

const RESEARCH_CHECKED_AT = '2026-12-20';

export const SUPPLIER_PROGRAMS = Object.freeze({
  simon_profi_technik_adcell_12457: Object.freeze({
    id: 'simon_profi_technik_adcell_12457',
    network: 'ADCELL',
    program_id: 12457,
    merchant: 'Simon Profi-Technik GmbH',
    status: SUPPLIER_PROGRAM_STATUS.PROGRAM_ENDED,
    ended_at: '2026-03-01',
    active: false,
    owner_authorization_required: true,
    authorized: false,
    feed_url: null,
    feed_format: 'CSV',
    commission_rate: 0.0385,
    cookie_days: 30,
    deeplink_allowed: true,
    sem_allowed: false,
    source_note: 'ADCELL program page states the program ended on 2026-03-01; public program catalog lists AWIN as current network (owner consent required for any new contract).'
  }),
  simon_profi_technik_awin_113884: Object.freeze({
    id: 'simon_profi_technik_awin_113884',
    network: 'AWIN',
    program_id: 113884,
    merchant: 'Simon Profi-Technik GmbH',
    status: SUPPLIER_PROGRAM_STATUS.NEEDS_AUTHORIZATION,
    active: true,
    public_program_status: 'ACTIVE',
    authorized: false,
    owner_authorization_required: true,
    feed_url: null,
    feed_format: 'CSV',
    feed_available: null,
    feed_status: 'UNVERIFIED_NO_AUTHORIZED_FEED_URL',
    commission_rate: null,
    cookie_days: null,
    deeplink_allowed: true,
    sem_allowed: null,
    shipping_evidence: {
      merchant_ships_to_nl: true,
      merchant_ships_to_de: true,
      source: 'https://www.simon-profi-technik.de/versand',
      product_level_shipping_still_required: true
    },
    oem_part_number_evidence: 'OBSERVED_ON_MERCHANT_PRODUCT_PAGES; FEED_MAPPING_UNVERIFIED',
    missing_authorization: ['OWNER_CONTRACT_CONSENT', 'AWIN_PUBLISHER_ACCOUNT', 'AUTHORIZED_FEED_URL', 'PUBLISHER_DEEPLINK_TEMPLATE'],
    checked_at: RESEARCH_CHECKED_AT,
    source_urls: [
      'https://www.affilitizer.com/programs/simon-profi-technik.de',
      'https://takenjoy.de/shop/simon-profi-technik',
      'https://www.simon-profi-technik.de/versand'
    ],
    source_note: 'AWIN merchant 113884 is an active program (Affilitizer lists Active since Feb 2025; a public publisher page contains awinmid=113884 deeplinks). No STIHLDecoder publisher contract, publisher ID or authorized CSV feed exists; the adapter stays disabled and no link is fabricated.'
  }),
  stihl_de_awin_20646: Object.freeze({
    id: 'stihl_de_awin_20646',
    network: 'AWIN',
    program_id: 20646,
    merchant: 'STIHL DE (official STIHL online shop)',
    status: SUPPLIER_PROGRAM_STATUS.FEED_AVAILABLE,
    active: true,
    public_program_status: 'ACTIVE',
    authorized: false,
    owner_authorization_required: true,
    feed_url: null,
    feed_format: 'CSV/XML',
    feed_available: true,
    feed_status: 'DOCUMENTED_PUBLICLY; AUTHORIZED_FEED_URL_REQUIRED',
    commission_rate: 0.08,
    commission_note: 'Up to 8% CPO standard; 5% CPO for voucher-driven sales; 30-day cookie.',
    cookie_days: 30,
    deeplink_allowed: true,
    sem_allowed: false,
    shipping_evidence: {
      merchant_ships_to_de: true,
      merchant_ships_to_nl: null,
      source: 'https://www.stihl.de/de/service-events/haeufige-fragen/online-shop-faq/versand-lieferung',
      note: 'STIHL.de documents delivery within Germany (and Click & Collect); delivery to the Netherlands is not confirmed.'
    },
    evidence_gaps: [
      'PUBLISHER_AUTHORIZATION_MISSING',
      'OEM_SPARE_PARTS_ASSORTMENT_UNVERIFIED',
      'OEM_PART_NUMBERS_IN_FEED_UNVERIFIED',
      'NL_DELIVERY_UNVERIFIED'
    ],
    missing_authorization: ['OWNER_CONTRACT_CONSENT', 'AWIN_PUBLISHER_ACCOUNT', 'AUTHORIZED_FEED_URL', 'PUBLISHER_DEEPLINK_TEMPLATE'],
    checked_at: RESEARCH_CHECKED_AT,
    source_urls: [
      'https://ui.awin.com/merchant-profile/20646',
      'https://www.stihl.de/de/service-events/kooperationsprogramm',
      'https://www.100partnerprogramme.de/p/stihl',
      'https://www.stihl.de/de/service-events/haeufige-fragen/online-shop-faq/versand-lieferung'
    ],
    source_note: 'Official STIHL DE partner program on AWIN: active, up to 8% CPO, 30-day cookie, documented full product data feed (CSV/XML) and product/category deep links, keyword buying forbidden. Feed availability is public; publisher authorization and feed URL are absent. The feed primarily covers STIHL machines/accessories; OEM spare-parts and OEM MPN coverage plus NL delivery must be proven before a pilot.'
  }),
  stihl_official_affiliate_pending: Object.freeze({
    id: 'stihl_official_affiliate_pending',
    network: 'UNKNOWN',
    program_id: null,
    merchant: 'STIHL (officieel affiliateprogramma)',
    status: SUPPLIER_PROGRAM_STATUS.NEEDS_AUTHORIZATION,
    application_status: 'PENDING_OWNER_PROGRAM_DATA',
    active: false,
    authorized: false,
    owner_authorization_required: true,
    feed_url: null,
    feed_format: null,
    feed_available: null,
    deeplink_allowed: null,
    missing_authorization: ['APPROVAL_CONFIRMATION', 'AUTHORIZED_TRACKING_TEMPLATE', 'AUTHORIZED_PRODUCT_FEED_URL', 'ALLOWED_MARKETS_AND_MARKETPLACES'],
    feed_mapping_ready: true,
    supported_feed_fields: ['oem_part_number', 'ean_gtin', 'replacement_part_numbers', 'product_name', 'marketplace', 'delivery_country', 'authorized_affiliate_link', 'dedup'],
    checked_at: '2026-12-28',
    source_urls: [],
    source_note: 'Eigenaar heeft zich aangemeld voor het officiële STIHL-affiliateprogramma. Goedkeuring, programmatoegang, productfeed en trackinglinks zijn nog niet beschikbaar; daarom geen fictieve links, geen activatie en geen aannames over commissies. Na toegang via bestaande SupplierFeedAdapter/registry/overlay integreren.'
  }),
  manomano_de_pending: Object.freeze({
    id: 'manomano_de_pending',
    network: 'UNKNOWN',
    program_id: null,
    merchant: 'ManoMano DE',
    status: SUPPLIER_PROGRAM_STATUS.NEEDS_AUTHORIZATION,
    application_status: 'PENDING_OWNER_PROGRAM_DATA',
    active: false,
    authorized: false,
    owner_authorization_required: true,
    feed_url: null,
    feed_format: null,
    feed_available: null,
    deeplink_allowed: null,
    market: 'DE',
    missing_authorization: ['APPROVAL_CONFIRMATION', 'AUTHORIZED_TRACKING_TEMPLATE', 'AUTHORIZED_PRODUCT_FEED_URL', 'ALLOWED_PRODUCT_SCOPES'],
    feed_mapping_ready: true,
    supported_feed_fields: ['oem_part_number', 'ean_gtin', 'replacement_part_numbers', 'product_name', 'marketplace', 'delivery_country', 'authorized_affiliate_link', 'dedup'],
    checked_at: '2026-12-28',
    source_urls: [],
    source_note: 'Eigenaar heeft zich aangemeld voor ManoMano DE. Goedkeuring, programmatoegang, productfeed en trackinglinks zijn nog niet beschikbaar; geen fictieve links of activatie. Na toegang onderzoeken op onderdelen, onderhoudsproducten, accessoires, gereedschappen en machines via de bestaande centrale architectuur.'
  }),
  schweihofer_de_direct: Object.freeze({
    id: 'schweihofer_de_direct',
    network: 'UNKNOWN',
    program_id: null,
    merchant: 'Schweihofer (STIHL Fachhändler, Mertingen/Lauingen)',
    status: SUPPLIER_PROGRAM_STATUS.NEEDS_EVIDENCE,
    active: false,
    authorized: false,
    owner_authorization_required: true,
    feed_url: null,
    feed_format: null,
    feed_available: false,
    deeplink_allowed: null,
    shipping_evidence: { merchant_ships_to_de: true, merchant_ships_to_nl: null },
    oem_part_number_evidence: 'OBSERVED_ON_PUBLIC_PRODUCT_PAGES (3,634 original STIHL parts, part numbers shown)',
    evidence_gaps: ['ACTIVE_AFFILIATE_PROGRAM_NOT_FOUND', 'AUTHORIZED_FEED_NOT_FOUND', 'NL_DELIVERY_UNVERIFIED'],
    checked_at: RESEARCH_CHECKED_AT,
    source_urls: ['https://schweihofer.de/collections/stihl-original-ersatzteile', 'https://schweihofer.de/pages/ersatzteil-finder'],
    source_note: 'Strong STIHL parts catalog with OEM part numbers, but no active affiliate program, feed or deeplink authorization was found. Not suitable for activation; candidate for direct owner outreach only.'
  }),
  stegemann_de_direct: Object.freeze({
    id: 'stegemann_de_direct',
    network: 'UNKNOWN',
    program_id: null,
    merchant: 'Stegemann (Billerbeck)',
    status: SUPPLIER_PROGRAM_STATUS.NEEDS_EVIDENCE,
    active: false,
    authorized: false,
    owner_authorization_required: true,
    feed_url: null,
    feed_format: null,
    feed_available: false,
    deeplink_allowed: null,
    shipping_evidence: { merchant_ships_to_de: true, merchant_ships_to_nl: null },
    oem_part_number_evidence: 'OBSERVED_ON_PUBLIC_PRODUCT_PAGES (STIHL article numbers)',
    evidence_gaps: ['ACTIVE_AFFILIATE_PROGRAM_NOT_FOUND', 'AUTHORIZED_FEED_NOT_FOUND', 'NL_DELIVERY_UNVERIFIED'],
    checked_at: RESEARCH_CHECKED_AT,
    source_urls: ['https://stegemann.de/Ersatzteile/Stihl', 'https://www.stegemann.de/Kontakt/UEber-uns'],
    source_note: 'STIHL spare parts shop with article numbers, but no active affiliate program or feed was found.'
  }),
  bol_com_site_1573864: Object.freeze({
    id: 'bol_com_site_1573864',
    network: 'BOL',
    program_id: 1573864,
    site_id: 1573864,
    merchant: 'Bol.com',
    status: SUPPLIER_PROGRAM_STATUS.NEEDS_AUTHORIZATION,
    active: false,
    authorized: false,
    owner_authorization_required: true,
    account_status: 'NIEUW',
    api_access_confirmed: false,
    feed_access_confirmed: false,
    feed_url: null,
    feed_format: null,
    feed_available: null,
    feed_status: 'UNVERIFIED_NO_AUTHORIZED_API_OR_FEED_ACCESS',
    deeplink_allowed: null,
    ships_to_nl: null,
    ships_to_de: null,
    missing_authorization: ['CONFIRMED_PARTNER_ACCESS', 'AUTHORIZED_API_OR_FEED_ACCESS', 'TRACKING_TEMPLATE', 'OWNER_ACTIVATION_CONSENT'],
    checked_at: '2026-12-23',
    source_note: 'Bol Affiliate Site ID 1573864; historical account status Nieuw. API and product feed access are not confirmed. No credentials, tracking links, product matches or activations are created; the adapter stays disabled until access is confirmed and the owner approves.'
  }),
  stihl_uk_awin_128489: Object.freeze({
    id: 'stihl_uk_awin_128489',
    network: 'AWIN',
    program_id: 128489,
    merchant: 'STIHL UK',
    status: SUPPLIER_PROGRAM_STATUS.UNSUITABLE,
    active: false,
    authorized: false,
    owner_authorization_required: true,
    feed_url: null,
    feed_format: null,
    deeplink_allowed: false,
    unsuitability_reason: 'UK programme; no NL/DE delivery or STIHLDecoder market focus verified.',
    checked_at: RESEARCH_CHECKED_AT,
    source_urls: ['https://ui.awin.com/merchant-profile/128489'],
    source_note: 'Official STIHL UK AWIN programme; not relevant for the NL/DE parts coverage.'
  })
});

// ADCELL published CSV fields (English + German headers, incl. common variants).
export const SUPPLIER_ADAPTER_CAPABILITIES = Object.freeze({
  amazon: Object.freeze({ adapter: 'VerifiedOfferRegistry + MeasuredOfferImporter', status: 'ACTIVE_FOR_VERIFIED_ASIN_AND_SEARCH_FALLBACK', feed_required: false, authorized: true, activations_allowed_via: 'EXISTING_TWO_GATE_AND_EVIDENCE_RULES' }),
  ebay: Object.freeze({ adapter: 'EbayBrowseApiClient + EbayActiveOfferStore', status: 'ACTIVE_FOR_VERIFIED_LISTINGS', feed_required: false, authorized: true, activations_allowed_via: 'EXISTING_TWO_GATE_AND_EVIDENCE_RULES' }),
  bol: Object.freeze({ adapter: 'SupplierFeedAdapter (generic CSV) + future authorized API adapter', status: 'NEEDS_AUTHORIZATION', site_id: 1573864, account_status: 'NIEUW', api_access_confirmed: false, feed_access_confirmed: false, authorized: false, activations_allowed_via: 'EXISTING_TWO_GATE_AND_EVIDENCE_RULES' }),
  simon_profi_technik_awin: Object.freeze({ adapter: 'SupplierFeedAdapter (generic CSV)', status: 'NEEDS_AUTHORIZATION', program_id: 113884, network: 'AWIN', feed_available: null, authorized: false, activations_allowed_via: 'EXISTING_TWO_GATE_AND_EVIDENCE_RULES' }),
  stihl_official_affiliate: Object.freeze({ adapter: 'SupplierFeedAdapter (generic CSV/XML)', status: 'NEEDS_AUTHORIZATION', network: null, program_id: null, application_status: 'PENDING_OWNER_PROGRAM_DATA', feed_available: null, authorized: false, activations_allowed_via: 'EXISTING_TWO_GATE_AND_EVIDENCE_RULES' }),
  manomano_de: Object.freeze({ adapter: 'SupplierFeedAdapter (generic CSV/XML)', status: 'NEEDS_AUTHORIZATION', network: null, program_id: null, application_status: 'PENDING_OWNER_PROGRAM_DATA', market: 'DE', feed_available: null, authorized: false, activations_allowed_via: 'EXISTING_TWO_GATE_AND_EVIDENCE_RULES' }),
  future_authorized_supplier: Object.freeze({ adapter: 'SupplierFeedAdapter (generic CSV columns + explicit program entry)', status: 'EXTENSIBLE_BY_DESIGN', authorized: false, requirements: ['ACTIVE_AUTHORIZED_PROGRAM', 'OWNER_CONSENT', 'AUTHORIZED_FEED_URL', 'SHIPPING_EVIDENCE_PER_MARKET', 'EXISTING_TWO_GATE_AND_EVIDENCE_RULES'] })
});

const HEADER_ALIASES = Object.freeze({
  deeplink: ['product deeplink', 'produkt deeplink', 'produkt-deeplink', 'deeplink', 'product_deeplink', 'product url', 'produkt url'],
  title: ['product title', 'produkt-titel', 'produkttitel', 'title', 'product name', 'produktname', 'produkt name', 'bezeichnung'],
  description: ['product description', 'produktbeschreibung', 'description'],
  description_long: ['product description long', 'produktbeschreibung lang', 'description_long'],
  manufacturer: ['manufacturer', 'hersteller'],
  gross_price: ['gross price', 'bruttopreis', 'price'],
  net_price: ['net price', 'nettopreis'],
  currency: ['currency', 'währung', 'waehrung'],
  ean: ['ean', 'european article number', 'europäische artikelnummer', 'gtin', 'gtin13', 'gtin-13', 'barcode', 'strichcode'],
  aan: ['aan', 'supplier article number', 'anbieter artikelnummer', 'anbieter-artikelnummer'],
  han: ['han', 'manufacturer article number', 'herstellerartikelnummer', 'hersteller-artikelnummer', 'oem part number', 'oem-part-number', 'oem artikelnummer', 'stihl part number', 'stihl artikelnummer', 'manufacturer part number', 'mpn'],
  replacement_part_numbers: ['replacement part numbers', 'replacement part number', 'replacement numbers', 'ersatzteilnummern', 'ersatzteil nummern', 'ersatz artikelnummern', 'vorgänger artikelnummern', 'vorgaenger artikelnummern'],
  marketplace: ['marketplace', 'marketplace id', 'marketplace_id', 'marktplatz'],
  delivery_country: ['delivery country', 'lieferland', 'versandland', 'shipping country', 'shipping_country', 'delivery_country'],
  affiliate_link: ['affiliate link', 'affiliate deeplink', 'affiliate-link', 'affiliate_link', 'tracking url', 'tracking link', 'provisionslink'],
  image_url: ['product image url', 'produktbild-url', 'image url'],
  thumbnail_url: ['thumbnail url', 'vorschaubild-url'],
  category: ['product category', 'produktkategorie', 'category'],
  category_id: ['product category id', 'produktkategorie-id'],
  availability: ['availability', 'verfügbarkeit', 'verfuegbarkeit'],
  delivery_time: ['delivery time', 'lieferzeit'],
  shipping_cost_general: ['shipping costs general', 'versandkosten allgemein']
});

function normaliseHeader(value) {
  return String(value || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function detectDelimiter(text) {
  const firstLine = String(text || '').split(/\r?\n/, 1)[0] || '';
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch] += 1;
  }
  return counts[';'] > counts[','] ? ';' : (counts['\t'] > counts[','] ? '\t' : ',');
}

/**
 * RFC 4180-style CSV parser (handles quoted fields, escaped quotes and
 * newlines inside quotes). No external dependency.
 *
 * @param {string} text
 * @param {string|null} [delimiter]
 * @returns {{ delimiter: string, rows: string[][] }}
 */
export function parseCsv(text, delimiter = null) {
  const source = String(text || '').replace(/^\uFEFF/, '');
  const sep = delimiter || detectDelimiter(source);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === sep) { row.push(field); field = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      continue;
    }
    field += ch;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  }
  return { delimiter: sep, rows };
}

function buildHeaderIndex(headerRow) {
  const aliases = new Map();
  for (const [field, names] of Object.entries(HEADER_ALIASES)) {
    for (const name of names) aliases.set(normaliseHeader(name), field);
  }
  const index = {};
  headerRow.forEach((rawHeader, columnIndex) => {
    const field = aliases.get(normaliseHeader(rawHeader));
    if (field && index[field] === undefined) index[field] = columnIndex;
  });
  return index;
}

/**
 * HTTPS-only validation for a shop product URL supplied by the feed. No URL is
 * ever constructed by the adapter.
 */
export function validateSupplierDeeplink(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return { valid: false, url: null, reason: 'DEEPLINK_MISSING' };
  let parsed;
  try { parsed = new URL(value); } catch { return { valid: false, url: null, reason: 'DEEPLINK_INVALID_URL' }; }
  if (parsed.protocol !== 'https:') return { valid: false, url: null, reason: 'DEEPLINK_NOT_HTTPS' };
  if (parsed.username || parsed.password) return { valid: false, url: null, reason: 'DEEPLINK_HAS_CREDENTIALS' };
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\]|.*\.local)$/i.test(parsed.hostname)) {
    return { valid: false, url: null, reason: 'DEEPLINK_LOCAL_HOST' };
  }
  const hasUtm = [...parsed.searchParams.keys()].some((key) => /^utm_/i.test(key));
  return { valid: true, url: parsed.toString(), reason: hasUtm ? 'DEEPLINK_HAS_UTM_WARNING' : null };
}

function parsePositivePrice(raw) {
  const text = String(raw || '').replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function canonicalStihlPart(raw) {
  const normalized = PartNormalizer.normalizePartNumber(raw);
  if (!normalized || !/^\d{11}$/.test(normalized)) return null;
  return normalized;
}

function normalizeMarketplaceValue(raw) {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (!cleaned) return null;
  return cleaned.replace(/[\s_]+/g, '.').replace(/\.+/g, '.').replace(/^\.|\.$/g, '');
}

function parseReplacementPartNumbers(raw) {
  const source = String(raw || '');
  if (!source.trim()) return [];
  const tokens = source.match(/\d[\d\s-]{9,}\d/g) || [];
  return [...new Set(tokens.map(canonicalStihlPart).filter(Boolean))].slice(0, 20);
}

/**
 * Stable feed-row dedup key. The same program + exact product reference on the
 * same marketplace and delivery country is one candidate, not two offers.
 */
export function buildSupplierDedupKey(record = {}) {
  const program = record.supplier_program_id || record.program_id || 'unknown-program';
  const identity = record.part_number
    ? `part:${canonicalStihlPart(record.part_number) || record.part_number}`
    : (record.ean
      ? `gtin:${String(record.ean).trim()}`
      : `row:${String(record.supplier_deeplink || record.title || '').trim().toLowerCase()}`);
  const marketplace = normalizeMarketplaceValue(record.marketplace || record.marketplace_id) || 'unknown-market';
  const country = String(record.delivery_country || '').trim().toUpperCase() || 'unknown-country';
  return [program, identity, marketplace, country].map(part => String(part).toLowerCase()).join('|');
}

/**
 * De-duplicates supplier feed records without activating anything. The first
 * row wins; duplicates are returned for audit.
 */
export function dedupeSupplierFeedRecords(records) {
  const seen = new Set();
  const unique = [];
  const duplicates = [];
  for (const record of (Array.isArray(records) ? records : [])) {
    if (!record || typeof record !== 'object') continue;
    const key = record.dedup_key || buildSupplierDedupKey(record);
    if (!key) {
      unique.push(record);
      continue;
    }
    if (seen.has(key)) {
      duplicates.push({ dedup_key: key, part_number: record.part_number || null, ean: record.ean || null, title: record.title || null });
      continue;
    }
    seen.add(key);
    unique.push(record);
  }
  return { records: unique, duplicates, duplicate_count: duplicates.length };
}

/**
 * Links authorised feed records to the existing catalog by exact canonical
 * part number only. No compatibility relation is invented: fitment still has
 * to come from the existing catalog/fitment database and the normal gates.
 */
export function linkSupplierRecordsToCatalog(records, catalogPartNumbers) {
  const known = new Set((Array.isArray(catalogPartNumbers) ? catalogPartNumbers : [])
    .map(canonicalStihlPart)
    .filter(Boolean));
  const matched = [];
  const unmatched = [];
  for (const record of (Array.isArray(records) ? records : [])) {
    if (!record || typeof record !== 'object') continue;
    const part = canonicalStihlPart(record.part_number);
    const isMatch = Boolean(part && known.has(part));
    const linked = {
      ...record,
      activation_allowed: false,
      catalog_part_match: isMatch,
      catalog_part_number: isMatch ? part : null,
      compatibility_lookup: isMatch ? 'EXISTING_CATALOG_FITMENT_DATABASE' : 'EXACT_CATALOG_PART_REQUIRED',
      fitment_requires_existing_database: true
    };
    if (isMatch) matched.push(linked);
    else unmatched.push(linked);
  }
  return {
    activation_allowed: false,
    catalog_parts_supplied: known.size,
    matched_count: matched.length,
    unmatched_count: unmatched.length,
    matched_records: matched,
    unmatched_records: unmatched
  };
}

/**
 * Maps an ADCELL-format supplier CSV into candidate records. Required columns
 * follow the published ADCELL CSV specification; a product identifier (EAN,
 * AAN or HAN) must be present on each row.
 *
 * @param {string} csvText
 * @param {{ programId?: string }} [options]
 */
export function parseAdcellCsvFeed(csvText, options = {}) {
  const programId = options.programId || null;
  const { delimiter, rows } = parseCsv(csvText);
  if (rows.length === 0) {
    return {
      ok: false, delimiter, headers: [], mapped_columns: {}, records: [], rejected_rows: [], duplicates: [], duplicate_count: 0,
      errors: ['CSV_EMPTY']
    };
  }
  const headers = rows[0];
  const index = buildHeaderIndex(headers);
  const requiredColumns = [
    'deeplink', 'title', 'description', 'gross_price', 'currency',
    'image_url', 'category', 'availability', 'delivery_time'
  ];
  const missingColumns = requiredColumns.filter((field) => index[field] === undefined);
  const identifierColumnsPresent = ['ean', 'aan', 'han'].some((field) => index[field] !== undefined);
  const errors = [];
  if (missingColumns.length) errors.push(`MISSING_REQUIRED_COLUMNS:${missingColumns.join(',')}`);
  if (!identifierColumnsPresent) errors.push('MISSING_IDENTIFIER_COLUMNS:EAN,AAN,HAN');
  if (errors.length) {
    return {
      ok: false, delimiter, headers, mapped_columns: index, records: [], rejected_rows: [], duplicates: [], duplicate_count: 0,
      errors
    };
  }

  const records = [];
  const rejectedRows = [];
  const cell = (row, field) => {
    const col = index[field];
    return col === undefined ? '' : String(row[col] ?? '').trim();
  };

  rows.slice(1).forEach((row, rowOffset) => {
    const line = rowOffset + 2;
    const reasons = [];
    const deeplink = validateSupplierDeeplink(cell(row, 'deeplink'));
    if (!deeplink.valid) reasons.push(deeplink.reason || 'DEEPLINK_INVALID');
    const title = cell(row, 'title');
    if (!title) reasons.push('TITLE_MISSING');
    const description = cell(row, 'description');
    if (!description) reasons.push('DESCRIPTION_MISSING');
    const grossPrice = parsePositivePrice(cell(row, 'gross_price'));
    if (grossPrice === null) reasons.push('GROSS_PRICE_INVALID');
    const currency = cell(row, 'currency').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) reasons.push('CURRENCY_INVALID');
    const category = cell(row, 'category');
    if (!category) reasons.push('CATEGORY_MISSING');
    const availability = cell(row, 'availability');
    if (!availability) reasons.push('AVAILABILITY_MISSING');
    const deliveryTime = cell(row, 'delivery_time');
    if (!deliveryTime) reasons.push('DELIVERY_TIME_MISSING');
    const imageUrlRaw = cell(row, 'image_url');
    const imageValidation = imageUrlRaw ? validateSupplierDeeplink(imageUrlRaw) : { valid: false, url: null };
    if (!imageValidation.valid) reasons.push('IMAGE_URL_INVALID');

    const eanRaw = cell(row, 'ean');
    const gtinResult = eanRaw ? validateGtin(eanRaw) : { valid: false };
    const aanRaw = cell(row, 'aan');
    const hanRaw = cell(row, 'han');
    const hanPart = canonicalStihlPart(hanRaw);
    const aanPart = canonicalStihlPart(aanRaw);
    const partNumber = hanPart || aanPart || null;
    const partNumberSource = hanPart ? 'HAN' : (aanPart ? 'AAN' : null);
    const replacementPartNumbers = parseReplacementPartNumbers(cell(row, 'replacement_part_numbers'))
      .filter(number => number !== partNumber);
    const marketplace = normalizeMarketplaceValue(cell(row, 'marketplace'));
    const rawDeliveryCountry = cell(row, 'delivery_country').toUpperCase();
    const deliveryCountry = /^[A-Z]{2}$/.test(rawDeliveryCountry) ? rawDeliveryCountry : null;
    const affiliateLinkRaw = cell(row, 'affiliate_link');
    const affiliateLinkValidation = affiliateLinkRaw
      ? validateSupplierDeeplink(affiliateLinkRaw)
      : { valid: false, url: null, reason: 'AFFILIATE_LINK_MISSING' };
    if (!eanRaw && !aanRaw && !hanRaw) reasons.push('PRODUCT_IDENTIFIER_MISSING');

    if (reasons.length) {
      rejectedRows.push({ line, reasons });
      return;
    }

    const warnings = [];
    if (deeplink.reason) warnings.push(deeplink.reason);
    if (eanRaw && !gtinResult.valid) warnings.push('EAN_INVALID_GTIN');
    if (hanRaw && !hanPart) warnings.push('HAN_NOT_CANONICAL_11_DIGIT');
    if (aanRaw && !aanPart) warnings.push('AAN_NOT_CANONICAL_11_DIGIT');
    if (rawDeliveryCountry && !deliveryCountry) warnings.push('DELIVERY_COUNTRY_INVALID');
    if (affiliateLinkRaw && !affiliateLinkValidation.valid) warnings.push('AFFILIATE_LINK_INVALID');

    const record = {
      supplier_program_id: programId,
      record_type: 'SUPPLIER_FEED_CANDIDATE',
      activation_allowed: false,
      status: 'NEEDS_EVIDENCE',
      title,
      description,
      description_long: cell(row, 'description_long'),
      manufacturer: cell(row, 'manufacturer'),
      gross_price: grossPrice,
      currency,
      ean: gtinResult.valid ? gtinResult.normalized : null,
      gtin: gtinResult.valid ? gtinResult.normalized : null,
      ean_valid: Boolean(gtinResult.valid),
      supplier_article_number: aanRaw || null,
      manufacturer_article_number: hanRaw || null,
      oem_part_number: partNumberSource === 'HAN' ? partNumber : null,
      part_number: partNumber,
      part_number_source: partNumberSource,
      replacement_part_numbers: replacementPartNumbers,
      replacement_direction_verified: false,
      part_number_requires_catalog_match: true,
      marketplace,
      delivery_country: deliveryCountry,
      delivery_country_source: deliveryCountry ? 'SUPPLIER_FEED_ASSERTION' : null,
      category,
      availability,
      delivery_time: deliveryTime,
      image_url: imageValidation.valid ? imageValidation.url : null,
      supplier_deeplink: deeplink.url,
      supplier_affiliate_link: affiliateLinkValidation.valid ? affiliateLinkValidation.url : null,
      affiliate_link_authorized_for_activation: false,
      catalog_link_status: 'PENDING_EXACT_CATALOG_MATCH',
      fitment_from_existing_database_required: true,
      tracking_url: null,
      // Delivery is never inferred from a shipping-cost column or shop domain.
      nl_delivery_proven: false,
      de_delivery_proven: false,
      activation_gate: 'TWO_GATE_AND_SHIPPING_EVIDENCE_REQUIRED',
      warnings
    };
    record.dedup_key = buildSupplierDedupKey(record);
    records.push(record);
  });

  const deduped = dedupeSupplierFeedRecords(records);
  return {
    ok: true,
    delimiter,
    headers,
    mapped_columns: index,
    records: deduped.records,
    rejected_rows: rejectedRows,
    duplicates: deduped.duplicates,
    duplicate_count: deduped.duplicate_count,
    errors: []
  };
}

/**
 * Selects at most `limit` (hard cap 100) exact canonical GSC-priority matches.
 * These remain candidates only; nothing is activated or written to a store.
 */
export function selectPriorityPilotCandidates(records, priorityPartNumbers, options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || 100, 1), 100);
  const priority = [];
  const seenPriority = new Set();
  for (const raw of (Array.isArray(priorityPartNumbers) ? priorityPartNumbers : [])) {
    const pn = canonicalStihlPart(raw);
    if (!pn || seenPriority.has(pn)) continue;
    seenPriority.add(pn);
    priority.push(pn);
  }
  const candidatesByPart = new Map();
  for (const record of (Array.isArray(records) ? records : [])) {
    if (!record || record.activation_allowed !== false) continue;
    const pn = canonicalStihlPart(record.part_number);
    if (!pn || !seenPriority.has(pn)) continue;
    if (!candidatesByPart.has(pn)) candidatesByPart.set(pn, []);
    candidatesByPart.get(pn).push({ ...record, pilot_status: 'CANDIDATE_ONLY_NOT_ACTIVE' });
  }
  const selected = [];
  for (const pn of priority) {
    for (const candidate of (candidatesByPart.get(pn) || [])) {
      if (selected.length >= limit) break;
      selected.push(candidate);
    }
    if (selected.length >= limit) break;
  }
  return {
    limit,
    priority_parts_supplied: priority.length,
    matched_priority_parts: [...candidatesByPart.keys()].length,
    selected_count: selected.length,
    activation_allowed: false,
    candidates: selected
  };
}

export class SupplierFeedAdapter {
  constructor(program, options = {}) {
    if (!program || typeof program !== 'object') throw new Error('Supplier program is required');
    this.program = program;
    this.ownerAuthorizationConfirmed = options.ownerAuthorizationConfirmed === true;
    this.authorizedFeedUrl = options.authorizedFeedUrl || null;
    this.deeplinkTemplate = options.deeplinkTemplate || null;
    this.enabled = program.status === SUPPLIER_PROGRAM_STATUS.ACTIVE_AUTHORIZED
      && program.active === true
      && this.ownerAuthorizationConfirmed
      && Boolean(this.authorizedFeedUrl);
  }

  getStatus() {
    return {
      program_id: this.program.id,
      network: this.program.network,
      merchant: this.program.merchant || null,
      status: this.program.status,
      active: this.program.active === true,
      enabled: this.enabled,
      feed_available: this.program.feed_available === true,
      feed_format: this.program.feed_format || null,
      owner_authorization_required: this.program.owner_authorization_required !== false,
      owner_authorization_confirmed: this.ownerAuthorizationConfirmed,
      authorized_feed_configured: Boolean(this.authorizedFeedUrl),
      missing_authorization: Array.isArray(this.program.missing_authorization) ? [...this.program.missing_authorization] : [],
      evidence_gaps: Array.isArray(this.program.evidence_gaps) ? [...this.program.evidence_gaps] : [],
      activation_allowed: false
    };
  }

  /**
   * Normalises CSV only when this adapter is enabled. No network request is
   * made, even when enabled; the caller must supply already authorised bytes.
   */
  normalizeCsv(csvText, options = {}) {
    if (!this.enabled) {
      return { ok: false, records: [], rejected_rows: [], errors: ['SUPPLIER_ADAPTER_DISABLED'], status: this.getStatus() };
    }
    return { ...parseAdcellCsvFeed(csvText, { programId: this.program.id, ...options }), status: this.getStatus() };
  }

  /**
   * Creates a tracking URL only for an ACTIVE_AUTHORIZED program with an
   * explicitly configured template. Never uses a default or guessed template.
   */
  buildTrackedLink(rawProductUrl) {
    if (!this.enabled) return { valid: false, url: null, reason: 'SUPPLIER_ADAPTER_DISABLED' };
    if (!this.deeplinkTemplate || !this.deeplinkTemplate.includes('{url}')) {
      return { valid: false, url: null, reason: 'DEEPLINK_TEMPLATE_NOT_CONFIGURED' };
    }
    const validated = validateSupplierDeeplink(rawProductUrl);
    if (!validated.valid) return { valid: false, url: null, reason: validated.reason };
    const url = this.deeplinkTemplate.replace('{url}', encodeURIComponent(validated.url));
    return { valid: true, url, reason: null };
  }
}

export function getSupplierProgram(programId) {
  return SUPPLIER_PROGRAMS[programId] || null;
}

export function listSupplierPrograms() {
  return Object.values(SUPPLIER_PROGRAMS).map((program) => ({ ...program }));
}

export function createSupplierAdapter(programId, options = {}) {
  const program = getSupplierProgram(programId);
  if (!program) return null;
  return new SupplierFeedAdapter(program, options);
}

/**
 * Technical connection overview for every researched supplier channel.
 * Nothing is activated here; the status names match the Phase 133 contract and
 * the adapter only enables ACTIVE_AUTHORIZED programs with owner consent.
 */
export function buildSupplierConnectionPlan() {
  return listSupplierPrograms().map((program) => ({
    id: program.id,
    merchant: program.merchant,
    network: program.network,
    program_id: program.program_id,
    status: program.status,
    feed_available: program.feed_available === true,
    feed_format: program.feed_format || null,
    owner_authorization_required: program.owner_authorization_required !== false,
    missing_authorization: Array.isArray(program.missing_authorization) ? program.missing_authorization : [],
    evidence_gaps: Array.isArray(program.evidence_gaps) ? program.evidence_gaps : [],
    adapter_ready: program.status === SUPPLIER_PROGRAM_STATUS.ACTIVE_AUTHORIZED && program.active === true,
    activation_allowed: false,
    checked_at: program.checked_at || null,
    source_urls: Array.isArray(program.source_urls) ? program.source_urls : [],
    source_note: program.source_note || null
  }));
}
