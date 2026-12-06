#!/usr/bin/env node
/**
 * scripts/de2b_audit_de_active.mjs
 *
 * Phase DE-2B — independent audit of every German ACTIVE offer.
 *
 * Checks, per offer, four separate facts (never merged into one verdict):
 *   1. Product identity   — ACCEPT + publishable match type + part number
 *                           actually present in MPN/title (or corroborated).
 *   2. Dutch gate         — the pre-existing NL Two-Gate facts are intact.
 *   3. German evidence    — confirmed deliveryCountry:DE proof, tied to this
 *                           item id, fresh, HTTP 200.
 *   4. Affiliate params   — ebay.de URL, committed campaign, DE rotation.
 *
 * Read-only unless --fix is passed; --fix only withdraws a German fact whose
 * evidence is invalid and never touches a valid Dutch activation.
 *
 * Writes data/affiliate/de2b_audit.json.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { isGermanAffiliateUrl, isDeEvidenceFresh } from '../src/affiliate/DeMarketActivation.js';
import { validateEbayAffiliateUrl } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const STORE_PATH = process.env.EBAY_OFFER_STORE_PATH || path.join(rootDir, 'data/affiliate/ebay_offers.json');
const OUT_PATH = path.join(rootDir, 'data/affiliate/de2b_audit.json');
const CAMPAIGN = process.env.EBAY_EPN_CAMPAIGN_ID || '5339245312';
const DE_ROTATION = '707-53477-19255-0';
const PUBLISHABLE = new Set(['EXACT_MPN', 'EXACT_PART_NUMBER_WITH_CORROBORATION', 'VERIFIED_REPLACEMENT']);

const fix = process.argv.includes('--fix');

function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function titleHasPart(title, part) {
  const compact = part.replace(/\s/g, '');
  const formatted = PartNormalizer.formatPartNumber(part);
  const haystack = String(title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return haystack.includes(compact.toLowerCase())
    || haystack.includes(formatted.replace(/[^a-z0-9]/g, '').toLowerCase());
}

const catalog = readJson(path.join(rootDir, 'data/parts_catalog.json'), null);
const catalogParts = new Set(
  (Array.isArray(catalog?.parts) ? catalog.parts : [])
    .map(entry => PartNormalizer.normalizePartNumber(entry?.part_number || entry?.partNumber || entry?.number || ''))
    .filter(Boolean)
);

const store = readJson(STORE_PATH, { offers: [] });
const offers = Array.isArray(store.offers) ? store.offers : [];

const deviations = [];
const checked = [];
let repaired = 0;

for (const offer of offers) {
  if (offer?.ships_to_de !== true) continue;
  const part = PartNormalizer.normalizePartNumber(offer.part_number);
  const title = offer.title || '';
  const mpn = PartNormalizer.normalizePartNumber(offer.mpn || '');
  const evidence = offer.shipping_evidence_de;
  const reasons = [];

  const identityOk = offer.decision === 'ACCEPT'
    && PUBLISHABLE.has(offer.match_type)
    && (mpn === part || titleHasPart(title, part) || (offer.match_type === 'EXACT_PART_NUMBER_WITH_CORROBORATION' && Boolean(offer.match_basis)));
  if (!identityOk) reasons.push('PRODUCT_IDENTITY');

  const catalogOk = catalogParts.size === 0 || catalogParts.has(part);
  if (!catalogOk) reasons.push('PART_NOT_IN_CATALOG');

  const nlGateOk = offer.ships_to_nl === true && offer.shipping_status === 'SHIPS_TO_NL_CONFIRMED';
  if (!nlGateOk) reasons.push('NL_GATE_NOT_INTACT');

  const evidenceOk = Boolean(evidence)
    && evidence.confirmed === true
    && evidence.delivery_country === 'DE'
    && evidence.filter === 'deliveryCountry:DE'
    && evidence.marketplace === 'EBAY_DE'
    && Number(evidence.api_status) === 200
    && evidence.item_id === offer.item_id
    && isDeEvidenceFresh(evidence);
  if (!evidenceOk) reasons.push('DE_EVIDENCE');

  const affiliate = validateEbayAffiliateUrl(offer.affiliate_url || offer.itemAffiliateWebUrl, CAMPAIGN);
  const affiliateOk = affiliate.valid === true
    && isGermanAffiliateUrl(affiliate.url)
    && String(affiliate.url).includes(`mkrid=${DE_ROTATION}`)
    && String(affiliate.url).includes(`campid=${CAMPAIGN}`);
  if (!affiliateOk) reasons.push('AFFILIATE_PARAMS');

  // The same eBay listing may legitimately exist under both marketplace labels
  // (one record per market and affiliate rotation). Only a duplicate inside the
  // German marketplace is a defect.
  const duplicate = offers.some(other => other !== offer
    && String(other.marketplace).toUpperCase() === 'EBAY_DE'
    && other.item_id === offer.item_id
    && PartNormalizer.normalizePartNumber(other.part_number) === part);
  if (duplicate) reasons.push('DUPLICATE_RECORD');

  checked.push({
    item_id: offer.item_id,
    part_number: part,
    identity_ok: identityOk,
    catalog_ok: catalogOk,
    nl_gate_ok: nlGateOk,
    de_evidence_ok: evidenceOk,
    affiliate_ok: affiliateOk,
    both_markets: nlGateOk && evidenceOk
  });

  if (reasons.length) {
    deviations.push({ item_id: offer.item_id, part_number: part, reasons });
    if (fix && reasons.includes('DE_EVIDENCE')) {
      delete offer.shipping_evidence_de;
      delete offer.last_shipping_verified_de;
      offer.ships_to_de = false;
      offer.shipping_status_de = null;
      offer.de_activation = {
        ...(offer.de_activation || {}),
        status: 'SHIPPING_UNKNOWN',
        reason: 'AUDIT_WITHDREW_INVALID_DE_EVIDENCE',
        activatable: false,
        audited_at: new Date().toISOString()
      };
      repaired += 1;
    }
  }
}

if (fix && repaired > 0) {
  store.updated_at = new Date().toISOString();
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, STORE_PATH);
}

  const both = checked.filter(entry => entry.both_markets);
  const sharedListings = offers.filter(offer => offer?.ships_to_de === true).filter(offer => offers.some(other => other !== offer
    && String(other.marketplace).toUpperCase() !== 'EBAY_DE'
    && other.item_id === offer.item_id
    && PartNormalizer.normalizePartNumber(other.part_number) === PartNormalizer.normalizePartNumber(offer.part_number))).length;
const report = {
  schema_version: 1,
  phase: 'DE-2B',
  generated_at: new Date().toISOString(),
  audited: checked.length,
  deviations: deviations.length,
  repaired,
  checks: {
    identity_ok: checked.filter(entry => entry.identity_ok).length,
    catalog_ok: checked.filter(entry => entry.catalog_ok).length,
    nl_gate_ok: checked.filter(entry => entry.nl_gate_ok).length,
    de_evidence_ok: checked.filter(entry => entry.de_evidence_ok).length,
    affiliate_ok: checked.filter(entry => entry.affiliate_ok).length,
    both_markets: both.length,
    both_markets_with_both_evidence: both.filter(entry => entry.nl_gate_ok && entry.de_evidence_ok).length,
    same_listing_under_both_markets: sharedListings
  },
  deviation_details: deviations.slice(0, 50),
  sample: checked.slice(0, 10)
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(report.checks, null, 2));
console.log(`audited=${report.audited} deviations=${report.deviations} repaired=${report.repaired}`);
if (report.deviations > 0) process.exitCode = 1;
