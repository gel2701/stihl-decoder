/**
 * scripts/de4c_evidence_audit.mjs
 *
 * Phase DE-4C — read-only audit of the committed German delivery evidence.
 *
 * It answers, without touching anything:
 *   - are there duplicate records, or one listing claimed for several parts?
 *   - is every part number and every piece of shipping evidence consistent?
 *   - do all German buy links carry the German marketplace parameters?
 *   - how much evidence is usable, expiring or expired, and until when?
 *   - does the runtime store differ from the committed one?
 *
 * Usage:
 *   node scripts/de4c_evidence_audit.mjs [--json] [--store=path]
 *
 * Exit codes: 0 no violation, 2 a violation (duplicates, broken evidence chain,
 * mixed marketplace parameters).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DE_EVIDENCE_MAX_AGE_MS } from '../src/affiliate/DeMarketActivation.js';
import {
  DEFAULT_REFRESH_WARNING_DAYS,
  classifyGermanEvidence,
  germanEvidenceOffers,
  summarizeGermanEvidence,
  toPartKey
} from '../src/affiliate/DeEvidenceRefresh.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

export const AUDIT_REPORT_PATH = path.join(rootDir, 'data', 'affiliate', 'de4c_evidence_audit.json');
export const DE_MKRID = '707-53477-19255-0';
export const NL_MKRID = '1346-53482-19255-0';
export const EPN_CAMPAIGN_ID = '5339245312';

function readJsonIfPresent(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * @param {string} rawUrl
 * @returns {{ ok: boolean, reason: string|null }}
 */
export function auditGermanAffiliateUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') return { ok: false, reason: 'MISSING_AFFILIATE_URL' };
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'AFFILIATE_URL_UNPARSABLE' };
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'AFFILIATE_URL_NOT_HTTPS' };
  if (!/(^|\.)ebay\.de$/i.test(url.hostname)) return { ok: false, reason: 'AFFILIATE_HOST_NOT_EBAY_DE' };
  const mkrid = url.searchParams.get('mkrid');
  const campid = url.searchParams.get('campid');
  if (mkrid === NL_MKRID) return { ok: false, reason: 'NL_ROTATION_IN_DE_LINK' };
  if (mkrid !== DE_MKRID) return { ok: false, reason: 'WRONG_EBAY_ROTATION' };
  if (campid !== EPN_CAMPAIGN_ID) return { ok: false, reason: 'WRONG_EPN_CAMPAIGN' };
  if (url.toString().includes('srihldecoder2-21')) return { ok: false, reason: 'NL_TAG_IN_DE_LINK' };
  return { ok: true, reason: null };
}

/**
 * @param {{ offers?: Array<Object> }} doc committed offer store
 * @param {{ now?: number, maxAgeMs?: number, windowDays?: number, runtimeDoc?: Object|null, runtimePath?: string|null }} [options]
 */
export function auditGermanEvidenceStore(doc, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? DE_EVIDENCE_MAX_AGE_MS;
  const windowDays = options.windowDays ?? DEFAULT_REFRESH_WARNING_DAYS;
  const records = germanEvidenceOffers(doc && doc.offers);
  const violations = [];
  const warnings = [];

  const byItemPart = new Map();
  const byItemParts = new Map();

  for (const offer of records) {
    const itemId = String(offer.item_id || '');
    const part = toPartKey(offer.part_number);
    const key = `${itemId}|${part}`;
    byItemPart.set(key, (byItemPart.get(key) || 0) + 1);
    if (!byItemParts.has(itemId)) byItemParts.set(itemId, new Set());
    byItemParts.get(itemId).add(part);

    if (!/^\d{11}$/.test(part)) {
      violations.push({ code: 'INVALID_PART_NUMBER', item_id: itemId, part_number: offer.part_number ?? null });
    }
    if (offer.shipping_status_de !== 'SHIPS_TO_DE_CONFIRMED') {
      violations.push({ code: 'SHIPPING_STATUS_NOT_CONFIRMED', item_id: itemId, part_number: part, value: offer.shipping_status_de ?? null });
    }
    const evidenceAt = Date.parse((offer.shipping_evidence_de && offer.shipping_evidence_de.confirmed_at) || '');
    const verifiedAt = Date.parse(offer.last_shipping_verified_de || '');
    if (!Number.isFinite(evidenceAt) || !Number.isFinite(verifiedAt) || Math.abs(evidenceAt - verifiedAt) > 60 * 1000) {
      violations.push({ code: 'EVIDENCE_TIMESTAMPS_DISAGREE', item_id: itemId, part_number: part });
    }
    const affiliate = auditGermanAffiliateUrl(offer.affiliate_url || offer.itemAffiliateWebUrl);
    if (!affiliate.ok) {
      violations.push({ code: affiliate.reason, item_id: itemId, part_number: part });
    }
    if (offer.decision && offer.decision !== 'ACCEPT') {
      violations.push({ code: 'PRODUCT_MATCH_NOT_ACCEPTED', item_id: itemId, part_number: part, value: offer.decision });
    }
  }

  for (const [key, count] of byItemPart) {
    if (count > 1) {
      const [itemId, part] = key.split('|');
      violations.push({ code: 'DUPLICATE_ITEM_PART', item_id: itemId, part_number: part, count });
    }
  }

  const multiPartItems = [...byItemParts.entries()].filter(([, parts]) => parts.size > 1);
  for (const [itemId, parts] of multiPartItems.slice(0, 50)) {
    warnings.push({ code: 'ITEM_CLAIMED_FOR_MULTIPLE_PARTS', item_id: itemId, part_numbers: [...parts] });
  }

  const summary = summarizeGermanEvidence(records, { now, maxAgeMs, windowDays });

  for (const offer of records) {
    if (classifyGermanEvidence(offer, now, maxAgeMs) === 'EXPIRED') {
      warnings.push({
        code: 'EXPIRED_EVIDENCE',
        item_id: String(offer.item_id || ''),
        part_number: toPartKey(offer.part_number),
        confirmed_at: (offer.shipping_evidence_de && offer.shipping_evidence_de.confirmed_at) || null
      });
    }
  }

  const runtimePath = options.runtimePath === undefined ? getEbayOfferStorePath() : options.runtimePath;
  const runtimeDoc = options.runtimeDoc === undefined ? (runtimePath ? readJsonIfPresent(runtimePath) : null) : options.runtimeDoc;
  let runtime = null;
  if (runtimePath) {
    const runtimeRecords = runtimeDoc ? germanEvidenceOffers(runtimeDoc.offers) : [];
    runtime = {
      path: runtimePath,
      exists: Boolean(runtimeDoc),
      de_confirmed_offers: runtimeRecords.length,
      same_as_committed: Boolean(runtimeDoc) && path.resolve(runtimePath) === path.resolve(path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json')),
      fallback_required: Boolean(runtimeDoc) && runtimeRecords.length === 0 && records.length > 0
    };
  }

  const expiredWarnings = warnings.filter(warning => warning.code === 'EXPIRED_EVIDENCE');

  return {
    phase: 'DE-4C',
    generated_at: new Date(now).toISOString(),
    committed_store: {
      path: path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json'),
      offers_total: Array.isArray(doc && doc.offers) ? doc.offers.length : 0,
      de_confirmed_records: records.length
    },
    evidence: summary,
    freshness: {
      usable: summary.usable,
      expiring_within_window: summary.expiring,
      expired: summary.expired,
      invalid: summary.invalid,
      next_expiry: summary.next_expiry,
      last_expiry: summary.last_expiry,
      runway_days: summary.runway_days,
      window_days: windowDays
    },
    duplicates: {
      item_part: violations.filter(v => v.code === 'DUPLICATE_ITEM_PART'),
      item_claimed_for_multiple_parts: multiPartItems.length
    },
    runtime,
    violations,
    warnings: warnings.slice(0, 200),
    warning_counts: {
      expired_evidence: expiredWarnings.length,
      item_claimed_for_multiple_parts: multiPartItems.length,
      other: warnings.length - expiredWarnings.length - multiPartItems.length
    },
    status: violations.length === 0 ? 'OK' : 'VIOLATIONS',
    exit_code: violations.length === 0 ? 0 : 2
  };
}

function main() {
  const args = process.argv.slice(2);
  const jsonOnly = args.includes('--json');
  const storeArg = args.find(arg => arg.startsWith('--store='));
  const storePath = storeArg ? path.resolve(storeArg.slice('--store='.length)) : path.join(rootDir, 'data', 'affiliate', 'ebay_offers.json');

  let report;
  try {
    const doc = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    report = auditGermanEvidenceStore(doc);
  } catch (error) {
    console.error(`DE-4C evidence audit: ${error.message}`);
    process.exit(2);
  }

  fs.mkdirSync(path.dirname(AUDIT_REPORT_PATH), { recursive: true });
  fs.writeFileSync(AUDIT_REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);

  if (jsonOnly) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.exit_code);
  }

  console.log('===============================================================');
  console.log('DE-4C AUDIT DUITSE BEWIJZEN');
  console.log('===============================================================');
  console.log(`Status:        ${report.status}`);
  console.log(`Records:       ${report.committed_store.de_confirmed_records} Duitse bevestigingen · ${report.evidence.unique_items} unieke listings · ${report.evidence.unique_parts} onderdelen`);
  console.log(`Bewijs:        ${report.evidence.usable} bruikbaar, ${report.evidence.expiring} verloopt binnen ${report.evidence.window_days} dagen, ${report.evidence.expired} verlopen, ${report.evidence.invalid} onvolledig`);
  console.log(`Looptijd:      nog ${report.evidence.runway_days === null ? 'n.v.t.' : `${report.evidence.runway_days} dagen`} tot ${report.evidence.next_expiry || 'n.v.t.'} (laatste ${report.evidence.last_expiry || 'n.v.t.'})`);
  console.log(`Dubbele:       ${report.duplicates.item_part.length} dubbele item/onderdeel-combinaties · ${report.duplicates.item_claimed_for_multiple_parts} listings op meerdere onderdelen`);
  if (report.runtime) {
    console.log(`Runtime-store: ${report.runtime.exists ? `${report.runtime.de_confirmed_offers} bevestigde DE-aanbiedingen${report.runtime.fallback_required ? ' (fallback nodig)' : ''}` : 'niet aanwezig'} (${report.runtime.path})`);
  }
  console.log(`Overtredingen: ${report.violations.length}`);
  for (const violation of report.violations.slice(0, 20)) {
    console.log(`  FAIL ${violation.code} — ${violation.item_id || '?'} / ${violation.part_number || '?'}`);
  }
  console.log(`Waarschuwingen: ${report.warnings.length}`);
  console.log(`Rapport:       ${path.relative(rootDir, AUDIT_REPORT_PATH)}`);
  process.exit(report.exit_code);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
