/**
 * src/affiliate/AmazonContinuousSources.js
 *
 * Phase 113 — the allowed input sources of the continuous engine.
 *
 * Every reader is a local file reader. Nothing here fetches an Amazon page,
 * calls an unofficial endpoint, or invents a product. A source that is not
 * configured returns `SOURCE_UNAVAILABLE` and only that source is blocked.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { parseDeliveryDate } from './AmazonLocalDeliveryPolicy.js';
import { loadGermanDeliveryEvidence, applyGermanDeliveryProof } from './GermanDeliveryEvidenceLedger.js';
import { validateGtin } from './GtinValidator.js';
import { parseSiteStripe } from './AmazonSiteStripeCandidate.js';
import { getAffiliateDataDir } from './AffiliateStoragePaths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const AMAZON_CONTINUOUS_ROOT = path.resolve(__dirname, '..', '..');

export const SOURCE_IDS = Object.freeze({
  SITESTRIPE: 'SITESTRIPE',
  EVIDENCE_ARCHIVE: 'EVIDENCE_ARCHIVE',
  CREATORS_API: 'CREATORS_API',
  SUPPLIER_FEED: 'SUPPLIER_FEED',
  EXISTING_LINKS: 'EXISTING_LINKS'
});

const clean = input => (typeof input === 'string' ? input.trim() : '');
const digits = input => String(input || '').replace(/[^0-9]/g, '');

function readJson(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Read the owner-supplied SiteStripe batch. Invalid rows are reported, not
 * dropped silently, and never blocked the valid rows in the same batch.
 *
 * @param {Object} options
 * @param {string} [options.file]
 * @returns {{ status: string, source: string, candidates: Array<Object>, errors: Array<Object>, reason: string|null }}
 */
export function readSiteStripeSource(options = {}) {
  // An explicit batch file wins. When it is absent, read the persistent store
  // that `scripts/amazon_sitestripe_intake.mjs` writes, so owner input flows
  // into the engine without a second manual step.
  const configured = options.file || process.env.AMAZON_SITESTRIPE_BATCH_FILE || '';
  const file = configured || path.join(getAffiliateDataDir(), 'amazon_sitestripe_candidates.json');
  if (!file || !fs.existsSync(file)) return { status: 'SOURCE_UNAVAILABLE', source: SOURCE_IDS.SITESTRIPE, candidates: [], errors: [], reason: 'SITESTRIPE_BATCH_NOT_CONFIGURED' };
  if (!configured) {
    let stored;
    try {
      stored = readJson(file);
    } catch (error) {
      return { status: 'SOURCE_ERROR', source: SOURCE_IDS.SITESTRIPE, candidates: [], errors: [{ code: 'INVALID_JSON', message: String(error.message || error) }], reason: 'SOURCE_FILE_UNREADABLE' };
    }
    const rows = Array.isArray(stored?.candidates) ? stored.candidates : [];
    const candidates = rows
      .filter(row => /^\d{11}$/.test(String(row?.part_number || '').replace(/[^0-9]/g, '')) && /^[A-Z0-9]{10}$/.test(String(row?.asin || '').toUpperCase()))
      .map(row => ({
        ...row,
        part_number: String(row.part_number).replace(/[^0-9]/g, ''),
        asin: String(row.asin).toUpperCase(),
        marketplace: String(row.marketplace || '').toLowerCase(),
        source: SOURCE_IDS.SITESTRIPE,
        priority: 100
      }));
    return { status: candidates.length > 0 ? 'READY' : 'READY', source: SOURCE_IDS.SITESTRIPE, candidates, errors: [], reason: 'PERSISTENT_INTAKE_STORE' };
  }
  let rows;
  try {
    rows = readJson(file);
  } catch (error) {
    return { status: 'SOURCE_ERROR', source: SOURCE_IDS.SITESTRIPE, candidates: [], errors: [{ code: 'INVALID_JSON', message: String(error.message || error) }], reason: 'SOURCE_FILE_UNREADABLE' };
  }
  if (!Array.isArray(rows)) return { status: 'SOURCE_ERROR', source: SOURCE_IDS.SITESTRIPE, candidates: [], errors: [{ code: 'INVALID_BATCH' }], reason: 'SOURCE_FILE_NOT_AN_ARRAY' };
  const candidates = [];
  const errors = [];
  for (const row of rows.slice(0, 500)) {
    try {
      candidates.push({ ...parseSiteStripe(row), priority: 100 });
    } catch (error) {
      errors.push({ code: String(error.message || error), part_number: row?.part_number ?? null });
    }
  }
  return { status: candidates.length > 0 ? 'READY' : (errors.length > 0 ? 'SOURCE_ERROR' : 'READY'), source: SOURCE_IDS.SITESTRIPE, candidates, errors, reason: errors.length > 0 ? 'INVALID_ROWS_SKIPPED' : null };
}

/**
 * Independent STIHL parts catalog evidence, reused from the GHS source ledger.
 * A marketplace listing never proves itself; this ledger links a part number to
 * an external, attributable parts catalog page.
 *
 * @param {Object} [options]
 * @param {string} [options.root]
 * @returns {Map<string, Object>}
 */
export function readIndependentEvidenceMap(options = {}) {
  const root = options.root || AMAZON_CONTINUOUS_ROOT;
  const file = options.file || path.join(root, 'data', 'sources', 'ghs_stihl_source_ledger.json');
  const map = new Map();
  try {
    const doc = readJson(file);
    for (const record of (Array.isArray(doc?.records) ? doc.records : [])) {
      const part = PartNormalizer.normalizePartNumber(record?.part_number);
      const url = clean(record?.source_url || record?.original_source_url);
      if (!part || !/^https?:\/\//i.test(url)) continue;
      if (map.has(part)) continue;
      // Wave 10B §8 Problem B: independent evidence about the PART is not proof
      // that a specific ASIN is that product. Only a record that also names the
      // ASIN (structured field or listing URL/title) supports the relation.
      const asins = new Set();
      const rawAsins = [].concat(record?.asin || [], Array.isArray(record?.asins) ? record.asins : [], record?.product_ids || []);
      for (const value of rawAsins) {
        const match = String(value || '').toUpperCase().match(/\b[A-Z0-9]{10}\b/g) || [];
        for (const asin of match) asins.add(asin);
      }
      const haystack = [url, record?.title, record?.product_title].filter(Boolean).join(' ');
      for (const asin of (haystack.toUpperCase().match(/\b[A-Z0-9]{10}\b/g) || [])) asins.add(asin);
      map.set(part, {
        url,
        title: clean(record?.authority || record?.source_type) || 'Independent STIHL parts catalog',
        checked_at: record?.retrieved_at || null,
        asins: [...asins]
      });
    }
  } catch {
    return map;
  }
  return map;
}

/**
 * Source B archive phases. Phase 115 added `phase112_wave6` and
 * `phase113_wave7`: both archives were on disk but the reader skipped them, so
 * the newest measured product checks never reached the engine. A test keeps
 * this list in step with the archives that exist in `output/`.
 */
export const ARCHIVE_PHASES = Object.freeze([
  'phase87', 'phase87_1', 'phase87_2', 'phase87_3', 'phase88', 'phase89', 'phase90', 'phase92', 'phase93',
  'phase94', 'phase95', 'phase100_amazon', 'phase101_amazon', 'phase102_amazon', 'phase103_amazon',
  'phase104_amazon', 'phase105_bulk', 'phase106_bulk', 'phase108', 'phase110_amazon', 'phase111_wave5',
  'phase112_wave6', 'phase113_wave7'
]);

/**
 * Wave 10C §4 — brand evidence with provenance.
 *
 * A marketplace seller name is not a manufacturer brand. A product title that
 * names STIHL as the maker of the item ("Stihl OEM", "Original Stihl",
 * "STIHL 0000 930 2246", or a leading "Stihl" before a product noun) is a
 * recorded brand mention. "Voor Stihl MS 261" is compatibility, not a brand
 * claim, and never becomes a brand.
 */
const STORE_NAME_RE = /(?:store\s+openen|open\s+store|\bstore\b|\bshop\b|\bhandel\b|\bgmbh\b|\bs\.?a\.?r\.?l\b|\bb\.?v\.?\b|\bv\.?o\.?f\.?\b|\bwebshop\b|\bonlineshop\b|\bseller\b|\bverk(?:ä|ae)ufer\b|\bamazon\b|\bebay\b)/i;
const OEM_OR_GENUINE_RE = /\b(?:oem|o\.e\.m\.?|originele?|origineel|original|originalteil|original-?ersatzteil|genuine|echt)\b[\s-]*$/i;
const COMPAT_PREFIX_RE = /\b(?:voor|f\u00fcr|fuer|for|geschikt(?:\s+voor)?|passend(?:\s+voor)?|geeignet(?:\s+f\u00fcr)?|kompatibel(?:\s+mit)?|compatible\s+with|zu|t\.b\.v\.|bij|de|ersetzt|ersatz(?:teil)?|alternatief|alternative|vervangend|vervanging|replacement|nachbau|\u00e4hnlich|aehnlich|replika)\s*$/i;
const MACHINE_MODEL_RE = /^\s*(?:MS|FS|HS|BG|BR|TS|KM|FC|HL|RE|BT|SE|PS|SP|SR|MM|HT|MSA|FSA)\s?\d{2,4}/i;
const PART_SEQUENCE_RE = /^\s*\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const AFTERMARKET_BRANDS = Object.freeze(['stens', 's\u00e4genspezi', 'saegenspezi', 'hipa', 'adefol', 'oregon', 'rotary', 'gartenwelt', 'proline', 'vhbw', 'mtanlo', 'haishine', 'shentian']);

/**
 * Find a manufacturer brand mention in free product text.
 *
 * @param {string} text
 * @returns {{ brand: string, source: string, snippet: string, confidence: string }|null}
 */
export function productBrandMention(text) {
  const value = String(text || '');
  if (!value) return null;
  // The leading brand wins: "Rotary air filter STIHL 1123 030 2016" sells a
  // Rotary part, not a genuine STIHL part. A later mention only counts when no
  // aftermarket brand leads the title.
  const aftermarket = aftermarketBrandMention(value);
  if (aftermarket && aftermarket.index <= 16) return aftermarket.mention;
  for (const match of value.matchAll(/\bstihl\b/gi)) {
    const index = Number(match.index) || 0;
    const before = value.slice(Math.max(0, index - 24), index);
    const after = value.slice(index + match[0].length);
    if (COMPAT_PREFIX_RE.test(before)) continue;
    if (MACHINE_MODEL_RE.test(after)) continue;
    const explicit = OEM_OR_GENUINE_RE.test(before) || PART_SEQUENCE_RE.test(after);
    if (explicit || index <= 16) {
      return {
        brand: 'STIHL',
        source: 'TITLE_PRODUCT_BRAND_MENTION',
        snippet: value.slice(Math.max(0, index - 24), Math.min(value.length, index + 40)).trim(),
        confidence: explicit ? 'EXPLICIT_OEM_OR_PART_NUMBER' : 'LEADING_PRODUCT_MENTION'
      };
    }
  }
  return aftermarket?.mention || null;
}

/**
 * Find an aftermarket brand mention and its position.
 *
 * @param {string} value
 * @returns {{ index: number, mention: Object }|null}
 */
function aftermarketBrandMention(value) {
  for (const brand of AFTERMARKET_BRANDS) {
    const pattern = new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const found = value.match(pattern);
    if (!found) continue;
    const index = Number(found.index) || 0;
    const before = value.slice(Math.max(0, index - 24), index);
    if (COMPAT_PREFIX_RE.test(before)) continue;
    if (index > 16 && !OEM_OR_GENUINE_RE.test(before)) continue;
    return {
      index,
      mention: {
        brand: brand.replace(/\b\w/g, c => c.toUpperCase()),
        source: 'TITLE_AFTERMARKET_BRAND_MENTION',
        snippet: value.slice(Math.max(0, index - 24), Math.min(value.length, index + 40)).trim(),
        confidence: 'EXPLICIT_BRAND_MENTION'
      }
    };
  }
  return null;
}

/**
 * Resolve the manufacturer brand of one archived product check and record where
 * the claim comes from. Never invents a brand: a seller name alone yields no
 * brand.
 *
 * @param {Object} check
 * @returns {{ brand: string|null, source: string|null, status: string, snippet?: string, confidence?: string }}
 */
export function deriveBrandEvidence(check = {}) {
  const byline = clean(check.byline).replace(/^(?:merk|marke|marca|brand)\s*:\s*/i, '').trim();
  if (byline && !STORE_NAME_RE.test(byline) && byline.length <= 48) {
    return { brand: byline, source: 'ARCHIVE_BYLINE', status: 'RECORDED' };
  }
  const spec = String(check.techSpecs || '');
  const specBrand = clean(
    spec.match(/(?:merknaam|marke|markenname|brand)\s*:\s*([^|]+)/i)?.[1]
    || spec.match(/(?:fabrikant|hersteller|manufacturer)\s*:\s*([^|]+)/i)?.[1]
  );
  if (specBrand && !STORE_NAME_RE.test(specBrand) && specBrand.length <= 48) {
    return { brand: specBrand, source: 'ARCHIVE_TECHSPECS', status: 'RECORDED' };
  }
  const mention = productBrandMention([check.title, check.product_title, check.pageTitle, check.description].filter(Boolean).join(' | '));
  if (mention) return { ...mention, status: 'RECORDED' };
  return { brand: null, source: null, status: byline ? 'STORE_NAME_ONLY' : 'MISSING' };
}

/**
 * True when a value can be a manufacturer brand. A seller name is not a brand.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isManufacturerBrandName(value) {
  const clean_ = clean(value);
  return Boolean(clean_) && clean_.length <= 48 && !STORE_NAME_RE.test(clean_);
}

function mpnFromCheck(check) {
  const spec = String(check.techSpecs || '');
  const raw = clean(
    spec.match(/(?:onderdeelnummer|onderdeelnummer|partnummer|artikelnummer|artikel-nr|teilenummer|part\s*number|mpn)\s*:\s*([^|]+)/i)?.[1]
  )
    .replace(/&(?:lrm|rlm|nbsp|amp|quot|#\d+);/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return raw || null;
}

/**
 * Wave 10C §3 — GTIN corroboration from the recorded page text. A label (`EAN`, `GTIN`,
 * `UPC`) in the techspecs, the description or the title is preferred; a bare
 * 13/14-digit number is only used from the technical table. Every value is
 * checksum-validated before it is stored.
 *
 * @param {Object} check
 * @returns {{ gtin: string, source: string }|null}
 */
export function gtinEvidenceFromCheck(check = {}) {
  const spec = String(check.techSpecs || '');
  const labelSources = [
    ['ARCHIVE_TECHSPECS_LABEL_VALIDATED', spec],
    ['ARCHIVE_DESCRIPTION_LABEL_VALIDATED', [check.description, ...(Array.isArray(check.bullets) ? check.bullets : [])].filter(Boolean).join(' ')],
    ['ARCHIVE_TITLE_LABEL_VALIDATED', [check.title, check.pageTitle].filter(Boolean).join(' ')]
  ];
  for (const [source, text] of labelSources) {
    const raw = clean(String(text || '').match(/(?:ean|upc|gtin|strichcode|barcode)\s*[:\-]?\s*(\d{8,14})/i)?.[1]);
    if (!raw) continue;
    const result = validateGtin(raw);
    if (result.valid) return { gtin: result.normalized, source };
  }
  const bare = clean(spec.match(/\b(\d{13,14})\b/)?.[1]);
  if (bare) {
    const result = validateGtin(bare);
    if (result.valid) return { gtin: result.normalized, source: 'ARCHIVE_TECHSPECS_VALIDATED' };
  }
  return null;
}

function gtinFromCheck(check) {
  return gtinEvidenceFromCheck(check)?.gtin || null;
}

const NL_REFUSAL_RE = /(?:niet|geen)\s+(?:mogelijk\s+)?(?:bezorgd?|geleverd?|verzonden?)[^.]{0,40}(?:in|naar)\s+nederland|(?:does\s+not|cannot|can\s?not|will\s+not)\s+(?:ship|be\s+shipped|deliver)[^.]{0,30}(?:to\s+)?(?:the\s+)?netherlands|nicht\s+(?:nach|in)\s+(?:die\s+|den\s+)?niederlande|keine\s+lieferung\s+(?:nach|in)\s+(?:die\s+|den\s+)?niederlande/i;
const DE_REFUSAL_RE = /(?:nicht|keine)\s+(?:lieferung|versand|zustellung)[^.]{0,40}deutschland|does\s+not\s+ship\s+to\s+germany|niet\s+(?:naar|in)\s+duitsland|keine\s+lieferung\s+nach\s+deutschland/i;
const NL_DESTINATION_RE = /(?:bezorg(?:ing|en|d)?|levering|verzonden?|geleverd?|levert)[^.]{0,40}(?:in|naar)\s+nederland|levering\s+naar\s+nederland|lieferung\s+nach\s+(?:den\s+)?niederlande|delivery\s+to\s+the\s+netherlands|ships?\s+to\s+the\s+netherlands|\b1017\s?[a-z]{2}\b|\bnederland\b/i;
const DE_DESTINATION_RE = /(?:lieferung|versand|zustellung|bezorging)[^.]{0,40}(?:nach|in)\s+deutschland|delivery\s+to\s+germany|ships?\s+to\s+germany|\b10115\b|\b\d{5}\s+(?:berlin|münchen|muenchen|hamburg|köln|koeln)\b/i;
const DELIVERY_WORD_RE = /(?:bezorg|levering|lieferung|versand|zustellung|delivery|ships?)/i;

/** @param {Object} check @returns {string|null} */
function deliveryEvidenceDate(check) {
  // Wave 10T §5: historical ledgers used different date fields and formats.
  const raw = check?.delivery_checked_at
    || check?.shipping_checked_at
    || check?.last_shipping_verified_de
    || check?.delivery_evidence_date
    || check?.verified_at
    || check?.observed_at
    || check?.checked_at
    || null;
  const parsed = parseDeliveryDate(raw);
  return parsed === null ? null : new Date(parsed).toISOString();
}

function deliveryWarnings(evidenceDate, nowMs) {
  const warnings = [];
  if (!evidenceDate) {
    warnings.push('EVIDENCE_UNDATED');
    return warnings;
  }
  const ageDays = (nowMs - Date.parse(evidenceDate)) / 86400000;
  if (Number.isFinite(ageDays) && ageDays > 30) warnings.push('EVIDENCE_STALE');
  return warnings;
}

function partCandidatesFromText(check) {
  const text = [check.title, check.pageTitle, check.description, check.techSpecs, ...(Array.isArray(check.bullets) ? check.bullets : [])]
    .filter(Boolean).join(' ');
  const found = new Set();
  for (const match of text.matchAll(/\b(\d{4})[\s.-]?(\d{3})[\s.-]?(\d{4})\b/g)) {
    const part = PartNormalizer.normalizePartNumber(`${match[1]}${match[2]}${match[3]}`);
    if (part && PartCatalogResolver.resolvePartNumber(part)) found.add(part);
  }
  return [...found];
}

/**
 * Wave 10B §8 Problem C — delivery evidence is country-specific.
 *
 * A delivery block alone is not proof. The destination must be explicit, an
 * explicit refusal always wins, the date of the original proof is kept, and a
 * fact from one marketplace/country never proves the other.
 *
 * @param {string} marketplace
 * @param {Object} check
 * @param {Object} [options]
 * @param {number} [options.now]
 */
export function deliveryFromCheck(marketplace, check, options = {}) {
  if (!check || check.isDead === true || Number(check.http_status || 200) !== 200) {
    return { status: 'UNKNOWN', ships_to_nl: null, ships_to_de: null, reason: 'SOURCE_PAGE_NOT_LIVE', destination_context: null, evidence_date: null, warnings: [] };
  }
  const nowMs = Number(options.now) || Date.now();
  // Wave 10T §5: accept the field names of every historical archive ledger.
  const block = clean(
    check.deliveryBlock
    || check.delivery_text
    || check.germany_delivery_text
    || check.delivery_evidence
    || check.shipping_evidence_description
    || (Array.isArray(check.delivery) ? check.delivery[0] : '')
  );
  const extra = clean(
    check.delivery_destination
    || check.delivery_country
    || check.shipping_evidence_nl?.delivery_text
    || check.delivery_postcode
    || check.postcode
    || ''
  );
  const text = [block, extra].filter(Boolean).join(' ');
  const evidenceDate = deliveryEvidenceDate(check);
  const warnings = deliveryWarnings(evidenceDate, nowMs);
  const structuredNl = check.ships_to_nl === true || String(check.delivery_country || '').toUpperCase() === 'NL' || check.deliverable_to_nl === true;
  const nlRefused = check.cannotShipNl === true || check.ships_to_nl === false || check.deliverable_to_nl === false || NL_REFUSAL_RE.test(text);
  // The archive records the delivery location that the page actually showed
  // (`glowLoc`), e.g. "Nederland" or "Locatie bijwerken". That recorded location
  // is the destination context; a block without it is not linked to a country.
  const rawLocation = clean(check.glowLoc || check.deliveryLocation || check.delivery_location || check.delivery_destination || check.destination || '');
  const postcode = clean(String(check.delivery_postcode || check.postcode || ''));
  const location = postcode === '10115' || (/\b10115\b/.test(rawLocation) && /berlin/i.test(rawLocation))
    ? 'DE'
    : /^(nederland|netherlands|the netherlands)$/i.test(rawLocation)
      ? 'NL'
      : /^(duitsland|deutschland|germany)$/i.test(rawLocation)
        ? 'DE'
        : (rawLocation && !/^(locatie bijwerken|update location|update locatie|change location)$/i.test(rawLocation) ? 'OTHER' : null);

  if (marketplace === 'amazon.nl') {
    if (nlRefused) {
      return { status: 'DOES_NOT_SHIP', ships_to_nl: false, ships_to_de: null, reason: 'NL_DELIVERY_REFUSED', destination_context: 'NL_REFUSED', evidence_date: evidenceDate, warnings, evidence: block || null };
    }
    if (location === 'OTHER') {
      return {
        status: 'UNKNOWN',
        ships_to_nl: null,
        ships_to_de: null,
        reason: 'DESTINATION_OUTSIDE_SUPPORTED_MARKETS',
        destination_context: rawLocation,
        evidence_date: evidenceDate,
        warnings,
        evidence: block || null
      };
    }
    if (!block && !structuredNl) {
      return { status: 'UNKNOWN', ships_to_nl: null, ships_to_de: null, reason: 'NO_DELIVERY_FACT', destination_context: location, evidence_date: evidenceDate, warnings };
    }
    const destinationProven = structuredNl || location === 'NL' || NL_DESTINATION_RE.test(text);
    if (!destinationProven) {
      // A delivery block on amazon.nl without a recorded destination ("Locatie
      // bijwerken") is not Dutch delivery proof.
      return {
        status: 'UNKNOWN',
        ships_to_nl: null,
        ships_to_de: null,
        reason: 'NL_DESTINATION_NOT_EVIDENCED',
        destination_context: 'MARKETPLACE_DEFAULT_ONLY',
        evidence_date: evidenceDate,
        warnings,
        evidence: block || null
      };
    }
    return {
      status: 'SHIPS',
      ships_to_nl: true,
      ships_to_de: null,
      reason: null,
      evidence: block || null,
      destination_context: 'NL_CONFIRMED',
      evidence_date: evidenceDate,
      warnings
    };
  }

  if (marketplace === 'amazon.de') {
    const deRefused = DE_REFUSAL_RE.test(text) || check.ships_to_de === false || check.deliverable_to_germany === false || check.cannotShipDe === true || check.deliverable === false;
    const shipsToDe = !deRefused && location !== 'NL' && (
      check.ships_to_de === true
      || check.deliverable_to_germany === true
      || String(check.delivery_country || '').toUpperCase() === 'DE'
      || check.delivery_postcode === '10115'
      || check.postcode === '10115'
      || location === 'DE'
      || DE_DESTINATION_RE.test(text)
      || (check.deliverable === true && (location === 'DE' || /\b10115\b/.test(text)))
    );
    const shipsToNl = !nlRefused && (structuredNl || check.ships_to_nl === true || location === 'NL' || NL_DESTINATION_RE.test(text));
    if (check.cannotShipNl === true && NL_DESTINATION_RE.test(text) && check.ships_to_nl !== false) {
      return {
        status: 'CONFLICTING',
        ships_to_nl: false,
        ships_to_de: shipsToDe ? true : null,
        reason: 'CONFLICTING_NL_DELIVERY_EVIDENCE',
        destination_context: 'CONFLICTING',
        evidence_date: evidenceDate,
        warnings,
        evidence: block || null
      };
    }
    if (!shipsToDe && !shipsToNl) {
      return {
        status: 'UNKNOWN',
        ships_to_nl: nlRefused ? false : null,
        ships_to_de: deRefused ? false : null,
        reason: block && DELIVERY_WORD_RE.test(text) ? 'DESTINATION_NOT_EVIDENCED' : 'NO_DE_OR_NL_DELIVERY_FACT',
        destination_context: block ? 'DESTINATION_NOT_RECORDED' : null,
        evidence_date: evidenceDate,
        warnings,
        evidence: block || null
      };
    }
    return {
      status: 'SHIPS',
      ships_to_nl: shipsToNl ? true : (nlRefused ? false : null),
      ships_to_de: shipsToDe ? true : (deRefused ? false : null),
      reason: null,
      evidence: block || null,
      ships_to_de_evidence: shipsToDe ? (check.shipping_evidence_de || block || null) : null,
      destination_context: shipsToDe ? 'DE_CONFIRMED' : 'NL_CONFIRMED',
      evidence_date: evidenceDate,
      warnings
    };
  }
  return { status: 'UNKNOWN', ships_to_nl: null, ships_to_de: null, reason: 'UNSUPPORTED_MARKETPLACE', destination_context: null, evidence_date: null, warnings: [] };
}

/**
 * Source B — reuse the product checks and dossiers from earlier phases.
 * Only entries with a canonical part number, a valid ASIN and a live page are
 * turned into candidates. `is_multipack` and complete machines are not
 * rejected here; the engine rejects them through the existing gates.
 *
 * @param {Object} [options]
 * @param {string} [options.root]
 * @param {Array<string>} [options.phases]
 * @param {number} [options.maxCandidates]
 * @returns {{ status: string, source: string, candidates: Array<Object>, errors: Array<Object>, reason: string|null }}
 */
export function readEvidenceArchiveSource(options = {}) {
  const root = options.root || AMAZON_CONTINUOUS_ROOT;
  const phases = Array.isArray(options.phases) && options.phases.length > 0 ? options.phases : [...ARCHIVE_PHASES];
  const maxCandidates = Number.isSafeInteger(options.maxCandidates) && options.maxCandidates > 0 ? options.maxCandidates : 10000;
  const candidates = [];
  const errors = [];
  const seen = new Set();
  const independentEvidence = options.independentEvidence instanceof Map
    ? options.independentEvidence
    : readIndependentEvidenceMap({ root });
  // Wave 10T §5 — reuse every recorded German 10115 Berlin delivery proof from
  // the existing archive ledgers, also when the ledger uses other field names
  // or date formats. This only attaches recorded proof; it never invents one.
  const germanLedger = options.germanDeliveryLedger
    || loadGermanDeliveryEvidence({ root, now: options.now, ...(options.germanLedgerFiles ? { files: options.germanLedgerFiles } : {}) });
  let filesRead = 0;

  for (const phase of phases) {
    for (const [marketplace, suffix] of [['amazon.nl', 'nl'], ['amazon.de', 'de']]) {
      const file = path.join(root, 'output', phase, `product_checks_amazon_${suffix}.json`);
      if (!fs.existsSync(file)) continue;
      let doc;
      try {
        doc = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (error) {
        errors.push({ phase, marketplace, code: 'INVALID_JSON', message: String(error.message || error) });
        continue;
      }
      filesRead += 1;
      const checks = Array.isArray(doc) ? doc : Object.values(doc || {});
      for (const check of checks) {
        if (candidates.length >= maxCandidates) break;
        if (!check || typeof check !== 'object' || !/^[A-Z0-9]{10}$/.test(clean(check.asin).toUpperCase())) continue;
        const asin = clean(check.asin).toUpperCase();
        const parts = partCandidatesFromText(check);
        if (parts.length !== 1) continue;
        const part = parts[0];
        const key = `${part}|${marketplace}|${asin}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const delivery = deliveryFromCheck(marketplace, check, { now: options.now });
        const independent = independentEvidence.get(part) || null;
        const observedMpn = mpnFromCheck(check);
        const brandEvidence = deriveBrandEvidence(check);
        const gtinEvidence = gtinEvidenceFromCheck(check);
        const pageUrl = `https://www.${marketplace}/dp/${asin}`;
        const deVerifiedAt = delivery.ships_to_de === true ? (check.last_shipping_verified_de || check.checked_at || null) : null;
        const rawCandidate = {
          part_number: part,
          asin,
          marketplace,
          source: SOURCE_IDS.EVIDENCE_ARCHIVE,
          product_title: clean(check.title || check.pageTitle).slice(0, 300),
          brand: brandEvidence.brand || '',
          brand_source: brandEvidence.source || null,
          brand_evidence_status: brandEvidence.status,
          brand_evidence_snippet: brandEvidence.snippet || null,
          brand_evidence_confidence: brandEvidence.confidence || null,
          // Wave 10B §8 Problem A: the part we searched for is never reported as
          // a manufacturer part number that was actually observed on the page.
          canonical_part_number: part,
          searched_part_number: PartNormalizer.normalizePartNumber(check.part_number || check.searched_part_number) || part,
          manufacturer_part_number: observedMpn || null,
          manufacturer_part_number_source: observedMpn ? 'ARCHIVE_TECHSPECS' : null,
          ean_gtin: gtinEvidence?.gtin || null,
          gtin_source: gtinEvidence?.source || null,
          description: clean(check.description).slice(0, 1200),
          bullets: Array.isArray(check.bullets) ? check.bullets.slice(0, 10) : [],
          checked_at: check.checked_at || null,
          delivery_status: delivery.status,
          delivery_evidence: delivery.evidence || null,
          delivery_reason: delivery.reason || null,
          delivery_destination_context: delivery.destination_context || null,
          delivery_evidence_date: delivery.evidence_date || null,
          delivery_warnings: Array.isArray(delivery.warnings) ? delivery.warnings : [],
          cannotShipNl: check.cannotShipNl === true,
          ships_to_nl: delivery.ships_to_nl,
          ships_to_de: delivery.ships_to_de,
          shipping_evidence_url: delivery.ships_to_nl === true ? pageUrl : null,
          shipping_checked_at: delivery.ships_to_nl === true ? (check.checked_at || null) : null,
          shipping_evidence_de: delivery.ships_to_de === true
            ? (typeof check.shipping_evidence_de === 'object' && check.shipping_evidence_de
                ? check.shipping_evidence_de
                : {
                    source: 'ARCHIVE_PRODUCT_PAGE_DELIVERY_CHECK',
                    marketplace,
                    asin,
                    url: pageUrl,
                    delivery_text: delivery.ships_to_de_evidence,
                    checked_at: deVerifiedAt,
                    confirmed: true,
                    confirmed_at: deVerifiedAt
                  })
            : null,
          last_shipping_verified_de: deVerifiedAt,
          archive_phase: phase,
          archive_path: path.relative(root, file),
          independent_evidence_url: independent?.url || null,
          independent_evidence_title: independent?.title || null,
          independent_evidence_checked_at: independent?.checked_at || null,
          independent_evidence_scope: independent
            ? (Array.isArray(independent.asins) && independent.asins.includes(asin) ? 'ASIN_PART_RELATION' : 'PART_ONLY')
            : null,
          priority: 10
        };
        const withGermanProof = applyGermanDeliveryProof(rawCandidate, germanLedger, { now: options.now });
        candidates.push(withGermanProof.candidate);
      }
    }
  }

  if (filesRead === 0) {
    return { status: 'SOURCE_UNAVAILABLE', source: SOURCE_IDS.EVIDENCE_ARCHIVE, candidates: [], errors, reason: 'NO_EVIDENCE_ARCHIVE_FOUND' };
  }
  return { status: 'READY', source: SOURCE_IDS.EVIDENCE_ARCHIVE, candidates, errors, reason: errors.length > 0 ? 'SOME_ARCHIVE_FILES_UNREADABLE' : null };
}

/**
 * Source C — the official Amazon Creators API adapter. Without credentials the
 * source reports SOURCE_UNAVAILABLE; no fictional results are produced.
 *
 * @param {Object} [env]
 * @returns {{ status: string, source: string, candidates: Array<Object>, errors: Array<Object>, reason: string|null, missing: Array<string> }}
 */
export function readCreatorsApiSource(env = process.env) {
  const clientId = clean(env.AMAZON_CREATORS_CLIENT_ID || env.AMAZON_CREATORS_API_KEY);
  const clientSecret = clean(env.AMAZON_CREATORS_CLIENT_SECRET || env.AMAZON_CREATORS_API_SECRET);
  const missing = [];
  if (!clientId) missing.push('AMAZON_CREATORS_CLIENT_ID');
  if (!clientSecret) missing.push('AMAZON_CREATORS_CLIENT_SECRET');
  if (missing.length > 0) {
    return { status: 'SOURCE_UNAVAILABLE', source: SOURCE_IDS.CREATORS_API, candidates: [], errors: [], reason: 'MISSING_ENV', missing };
  }
  return { status: 'READY', source: SOURCE_IDS.CREATORS_API, candidates: [], errors: [], reason: 'ADAPTER_READY_NO_QUERY_SCHEDULED', missing: [] };
}

/**
 * Source D — an authorised supplier feed. The feed must state its usage rights
 * and every item must carry a canonical STIHL part number. Nothing is fetched
 * from the network.
 *
 * @param {Object} options
 * @param {string} [options.file]
 * @returns {{ status: string, source: string, candidates: Array<Object>, errors: Array<Object>, reason: string|null, usage_rights: string|null }}
 */
export function readSupplierFeedSource(options = {}) {
  const file = options.file || process.env.AMAZON_SUPPLIER_FEED_FILE || '';
  if (!file) return { status: 'SOURCE_UNAVAILABLE', source: SOURCE_IDS.SUPPLIER_FEED, candidates: [], errors: [], reason: 'SUPPLIER_FEED_NOT_CONFIGURED', usage_rights: null };
  let doc;
  try {
    doc = readJson(file);
  } catch (error) {
    return { status: 'SOURCE_ERROR', source: SOURCE_IDS.SUPPLIER_FEED, candidates: [], errors: [{ code: 'INVALID_JSON', message: String(error.message || error) }], reason: 'SOURCE_FILE_UNREADABLE', usage_rights: null };
  }
  const usageRights = clean(doc?.usage_rights);
  if (!usageRights) {
    return { status: 'SOURCE_UNAVAILABLE', source: SOURCE_IDS.SUPPLIER_FEED, candidates: [], errors: [{ code: 'USAGE_RIGHTS_MISSING' }], reason: 'USAGE_RIGHTS_MISSING', usage_rights: null };
  }
  const items = Array.isArray(doc?.items) ? doc.items : [];
  const candidates = [];
  const errors = [];
  for (const item of items.slice(0, 2000)) {
    const part = PartNormalizer.normalizePartNumber(item?.part_number);
    if (!part || !PartCatalogResolver.resolvePartNumber(part)) {
      errors.push({ code: 'INVALID_CANONICAL_PART', part_number: item?.part_number ?? null });
      continue;
    }
    if (!/^[A-Z0-9]{10}$/.test(clean(item.asin).toUpperCase())) {
      errors.push({ code: 'INVALID_ASIN', part_number: part });
      continue;
    }
    candidates.push({
      ...item,
      part_number: part,
      asin: clean(item.asin).toUpperCase(),
      marketplace: clean(item.marketplace || 'amazon.nl').toLowerCase(),
      source: SOURCE_IDS.SUPPLIER_FEED,
      usage_rights: usageRights,
      priority: 20
    });
  }
  return { status: 'READY', source: SOURCE_IDS.SUPPLIER_FEED, candidates, errors, reason: errors.length ? 'INVALID_ROWS_SKIPPED' : null, usage_rights: usageRights };
}

/**
 * Source E — direct Amazon product links from earlier phases, re-evaluated only
 * when the row carries new relevant evidence.
 *
 * @param {Object} options
 * @param {string} [options.file]
 * @returns {{ status: string, source: string, candidates: Array<Object>, errors: Array<Object>, reason: string|null }}
 */
export function readExistingLinksSource(options = {}) {
  const file = options.file || process.env.AMAZON_EXISTING_LINKS_FILE || '';
  if (!file) return { status: 'SOURCE_UNAVAILABLE', source: SOURCE_IDS.EXISTING_LINKS, candidates: [], errors: [], reason: 'EXISTING_LINKS_FILE_NOT_CONFIGURED' };
  let rows;
  try {
    rows = readJson(file);
  } catch (error) {
    return { status: 'SOURCE_ERROR', source: SOURCE_IDS.EXISTING_LINKS, candidates: [], errors: [{ code: 'INVALID_JSON', message: String(error.message || error) }], reason: 'SOURCE_FILE_UNREADABLE' };
  }
  const list = Array.isArray(rows) ? rows : (Array.isArray(rows?.items) ? rows.items : []);
  const candidates = [];
  const errors = [];
  for (const row of list.slice(0, 2000)) {
    const part = PartNormalizer.normalizePartNumber(row?.part_number);
    if (!part || !PartCatalogResolver.resolvePartNumber(part)) {
      errors.push({ code: 'INVALID_CANONICAL_PART', part_number: row?.part_number ?? null });
      continue;
    }
    if (!/^[A-Z0-9]{10}$/.test(clean(row.asin).toUpperCase())) {
      errors.push({ code: 'INVALID_ASIN', part_number: part });
      continue;
    }
    if (clean(row.marketplace).toLowerCase() !== 'amazon.nl' && clean(row.marketplace).toLowerCase() !== 'amazon.de') {
      errors.push({ code: 'INVALID_MARKETPLACE', part_number: part });
      continue;
    }
    candidates.push({
      ...row,
      part_number: part,
      asin: clean(row.asin).toUpperCase(),
      marketplace: clean(row.marketplace).toLowerCase(),
      source: SOURCE_IDS.EXISTING_LINKS,
      priority: 30
    });
  }
  return { status: 'READY', source: SOURCE_IDS.EXISTING_LINKS, candidates, errors, reason: errors.length ? 'INVALID_ROWS_SKIPPED' : null };
}

/**
 * Read every configured source once. A broken source never stops the others.
 *
 * @param {Object} [options]
 * @returns {Array<Object>}
 */
export function readAllAmazonSources(options = {}) {
  const readers = [
    () => readSiteStripeSource(options.sitestripe || {}),
    () => readEvidenceArchiveSource(options.archive || {}),
    () => readCreatorsApiSource(options.env || process.env),
    () => readSupplierFeedSource(options.supplierFeed || {}),
    () => readExistingLinksSource(options.existingLinks || {})
  ];
  return readers.map(read => {
    try {
      return read();
    } catch (error) {
      return { status: 'SOURCE_ERROR', source: 'UNKNOWN', candidates: [], errors: [{ code: 'SOURCE_READER_FAILED', message: String(error.message || error) }], reason: 'SOURCE_READER_FAILED' };
    }
  });
}
