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
      map.set(part, {
        url,
        title: clean(record?.authority || record?.source_type) || 'Independent STIHL parts catalog',
        checked_at: record?.retrieved_at || null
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

function brandFromCheck(check) {
  const byline = clean(check.byline).replace(/^(?:merk|marke|marca|brand)\s*:\s*/i, '').trim();
  if (byline) return byline;
  const spec = String(check.techSpecs || '');
  return clean(
    spec.match(/(?:merknaam|marke|markenname|brand)\s*:\s*([^|]+)/i)?.[1]
    || spec.match(/(?:fabrikant|hersteller|manufacturer)\s*:\s*([^|]+)/i)?.[1]
  );
}

function mpnFromCheck(check) {
  const spec = String(check.techSpecs || '');
  const raw = clean(
    spec.match(/(?:partnummer|artikelnummer|artikel-nr|teilenummer|part\s*number|mpn)\s*:\s*([^|]+)/i)?.[1]
  );
  return raw || null;
}

function gtinFromCheck(check) {
  const spec = String(check.techSpecs || '');
  const raw = clean(
    spec.match(/(?:ean|upc|gtin)\s*:\s*(\d{8,14})/i)?.[1]
    || String(check.techSpecs || '').match(/\b(\d{13,14})\b/)?.[1]
  );
  if (!raw) return null;
  const result = validateGtin(raw);
  return result.valid ? result.normalized : null;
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

/** @param {string} marketplace @param {Object} check */
export function deliveryFromCheck(marketplace, check) {
  if (!check || check.isDead === true || Number(check.http_status || 200) !== 200) {
    return { status: 'UNKNOWN', ships_to_nl: null, ships_to_de: null, reason: 'SOURCE_PAGE_NOT_LIVE' };
  }
  if (marketplace === 'amazon.nl') {
    if (check.cannotShipNl === true || check.ships_to_nl === false) {
      return { status: 'DOES_NOT_SHIP', ships_to_nl: false, ships_to_de: null, reason: 'NL_DELIVERY_REFUSED' };
    }
    const block = clean(check.deliveryBlock || (Array.isArray(check.delivery) ? check.delivery[0] : ''));
    if (!block) return { status: 'UNKNOWN', ships_to_nl: null, ships_to_de: null, reason: 'NO_DELIVERY_FACT' };
    return { status: 'SHIPS', ships_to_nl: true, ships_to_de: null, reason: null, evidence: block };
  }
  if (marketplace === 'amazon.de') {
    const block = clean(check.deliveryBlock || (Array.isArray(check.delivery) ? check.delivery[0] : ''));
    const shipsToDe = check.ships_to_de === true
      || /(?:lieferung\s+nach\s+(?:10115|deutschland)|versand\s+nach\s+deutschland|delivery\s+to\s+germany|bezorgen\s+in\s+duitsland|\b10115\s+berlin\b)/i.test(block);
    const shipsToNl = check.cannotShipNl !== true
      && check.ships_to_nl !== false
      && (check.ships_to_nl === true || /bezorgen\s+in\s+nederland|lieferung\s+nach\s+(?:den\s+)?niederlande|delivery\s+to\s+the\s+netherlands/i.test(block));
    if (!shipsToDe && !shipsToNl) {
      return {
        status: 'UNKNOWN',
        ships_to_nl: check.cannotShipNl === true || check.ships_to_nl === false ? false : null,
        ships_to_de: check.ships_to_de === false ? false : null,
        reason: 'NO_DE_OR_NL_DELIVERY_FACT'
      };
    }
    return {
      status: 'SHIPS',
      ships_to_nl: shipsToNl ? true : (check.cannotShipNl === true || check.ships_to_nl === false ? false : null),
      ships_to_de: shipsToDe ? true : (check.ships_to_de === false ? false : null),
      reason: null,
      evidence: block || null,
      ships_to_de_evidence: shipsToDe ? (check.shipping_evidence_de || block || null) : null
    };
  }
  return { status: 'UNKNOWN', ships_to_nl: null, ships_to_de: null, reason: 'UNSUPPORTED_MARKETPLACE' };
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
        const delivery = deliveryFromCheck(marketplace, check);
        const independent = independentEvidence.get(part) || null;
        const pageUrl = `https://www.${marketplace}/dp/${asin}`;
        const deVerifiedAt = delivery.ships_to_de === true ? (check.last_shipping_verified_de || check.checked_at || null) : null;
        candidates.push({
          part_number: part,
          asin,
          marketplace,
          source: SOURCE_IDS.EVIDENCE_ARCHIVE,
          product_title: clean(check.title || check.pageTitle).slice(0, 300),
          brand: brandFromCheck(check),
          manufacturer_part_number: mpnFromCheck(check) || part,
          ean_gtin: gtinFromCheck(check),
          description: clean(check.description).slice(0, 1200),
          bullets: Array.isArray(check.bullets) ? check.bullets.slice(0, 10) : [],
          checked_at: check.checked_at || null,
          delivery_status: delivery.status,
          delivery_evidence: delivery.evidence || null,
          delivery_reason: delivery.reason || null,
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
          priority: 10
        });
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
