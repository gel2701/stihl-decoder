#!/usr/bin/env node
/**
 * scripts/dual_market_affiliate_expansion.mjs
 *
 * STIHLDecoder — Dual Market Affiliate Expansion (NL + DE)
 *
 * Expands existing proven ACTIVE eBay and Amazon offers across both the Dutch
 * (NL, postcode 1017AB) and German (DE, postcode 10115) markets without
 * duplicating verified product identity or wasting API quota:
 *
 *  1. Reuses stored shipping regions, seller cross-market presence, and existing
 *     fresh evidence first (`planDualMarketEbayExpansion`).
 *  2. Sweeps international dual-market sellers (136+ sellers active on both
 *     EBAY_NL and EBAY_DE) at 200 items/call with `deliveryCountry:DE` and
 *     postcode 10115 to verify DE shipping, shipping cost, and eBay.de EPN links
 *     for already-proven NL items in bulk.
 *  3. Verifies remaining EBAY_DE offers still missing `ships_to_de` (1 call per
 *     part number, GSC priority first), plus EBAY_DE-only items for NL (`1017AB`).
 *  4. Audits Amazon NL & DE coverage strictly within marketplace & Two-Gate rules
 *     (no unverified cross-marketplace ASIN copying).
 *
 * Usage:
 *   node scripts/dual_market_affiliate_expansion.mjs [--dry-run] [--live] [--budget=1500] [--max-sellers=60] [--max-parts=400]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EbayBrowseApiClient,
  NL_REFERENCE_ZIP,
  DE_REFERENCE_ZIP
} from '../src/affiliate/EbayBrowseApiClient.js';
import {
  ebayOfferKey,
  loadEbayOfferStore,
  saveEbayOfferStore
} from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  buildDeBrowseDeliveryEvidence,
  evaluateDeActivation,
  isDeEvidenceFresh,
  DE_SHIPPING_STATUS
} from '../src/affiliate/DeMarketActivation.js';
import {
  buildBrowseDeliveryEvidence,
  SHIPPING_STATUS
} from '../src/affiliate/EbayShippingEvidence.js';
import {
  applyDualMarketShipping,
  buildCountryShippingUpdate,
  buildCrossMarketEbayOffer,
  collectGscPriorityPartNumbers,
  extractShippingCostForCountry,
  planDualMarketEbayExpansion
} from '../src/affiliate/DualMarketShipping.js';
import {
  auditOffersByMarket,
  evaluateMarketShipping,
  getEbayCampaignId,
  validateMarketAffiliateUrl
} from '../src/affiliate/MarketContext.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { isOfferConfirmedInMarket } from '../src/affiliate/VerifiedOfferRegistry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const STORE_PATH = process.env.EBAY_OFFER_STORE_PATH || getEbayOfferStorePath();
const AMAZON_PATH = path.join(ROOT_DIR, 'data/affiliate/verified_amazon_registry.json');
const FITMENTS_PATH = path.join(ROOT_DIR, 'data/model_part_fitments.json');
const REPORT_DIR = path.join(ROOT_DIR, 'output/dual-market');
const REPORT_PATH = path.join(REPORT_DIR, 'DUAL_MARKET_REPORT.json');

function hasFlag(flag) {
  return process.argv.slice(2).includes(flag);
}

function readNumArg(prefix, fallback) {
  const hit = process.argv.slice(2).find(a => a.startsWith(`${prefix}=`));
  if (!hit) return fallback;
  const val = Number(hit.slice(prefix.length + 1));
  return Number.isFinite(val) && val >= 0 ? val : fallback;
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function auditAmazonDualCoverage(amazonPath = AMAZON_PATH) {
  const reg = readJsonSafe(amazonPath, { offers: [] });
  const offers = Array.isArray(reg?.offers) ? reg.offers : [];
  const active = offers.filter(o => o && o.status === 'ACTIVE');
  const nlParts = new Set();
  const deParts = new Set();
  const nlAsins = new Map();
  const deAsins = new Map();
  let nlConfirmedCount = 0;
  let deConfirmedCount = 0;
  let amazonDeMissingDeCheck = 0;

  for (const offer of active) {
    const pn = PartNormalizer.normalizePartNumber(offer.part_number);
    const mkt = String(offer.marketplace || '').toLowerCase();
    const asin = String(offer.asin || '').trim().toUpperCase();
    const nlOk = evaluateMarketShipping(offer, 'NL').confirmed || offer.ships_to_nl === true;
    const deOk = mkt === 'amazon.de' && isOfferConfirmedInMarket(offer, 'DE');
    if (nlOk) {
      nlConfirmedCount += 1;
      if (pn) nlParts.add(pn);
      if (asin) nlAsins.set(asin, offer);
    }
    if (deOk) {
      deConfirmedCount += 1;
      if (pn) deParts.add(pn);
      if (asin) deAsins.set(asin, offer);
    } else if (mkt === 'amazon.de') {
      amazonDeMissingDeCheck += 1;
    }
  }

  let sharedAsinConfirmedBoth = 0;
  for (const asin of nlAsins.keys()) {
    if (deAsins.has(asin)) sharedAsinConfirmedBoth += 1;
  }
  const bothParts = [...nlParts].filter(pn => deParts.has(pn)).length;

  return {
    active_offers: active.length,
    nl_confirmed_offers: nlConfirmedCount,
    de_confirmed_offers: deConfirmedCount,
    nl_unique_parts: nlParts.size,
    de_unique_parts: deParts.size,
    both_unique_parts: bothParts,
    shared_asin_confirmed_both: sharedAsinConfirmedBoth,
    amazon_de_missing_de_delivery_check: amazonDeMissingDeCheck,
    policy_note: 'Amazon ASINs are never auto-copied across marketplaces without independent product identity + 10115/1017AB delivery proof.'
  };
}

async function main() {
  const dryRun = hasFlag('--dry-run');
  const live = hasFlag('--live');
  const budgetCap = readNumArg('--budget', 1400);
  const maxSellers = readNumArg('--max-sellers', 80);
  const maxSellerPages = readNumArg('--max-seller-pages', 8);
  const maxParts = readNumArg('--max-parts', 350);
  const quotaReserve = readNumArg('--quota-reserve', 200);
  const now = Date.now();
  const campaignId = getEbayCampaignId();

  const fitmentsDoc = readJsonSafe(FITMENTS_PATH, { fitments: [] });
  const priorityParts = collectGscPriorityPartNumbers(Array.isArray(fitmentsDoc?.fitments) ? fitmentsDoc.fitments : []);

  const store = loadEbayOfferStore(STORE_PATH);
  const offers = store.offers;
  const offerByKey = new Map();
  const nlByItemId = new Map();
  const deByItemId = new Map();

  for (const offer of offers) {
    if (!offer || typeof offer !== 'object') continue;
    offerByKey.set(ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number), offer);
    if (offer.status === 'ACTIVE' && offer.decision === 'ACCEPT') {
      const mkt = String(offer.marketplace || '').toUpperCase();
      if (mkt === 'EBAY_NL') {
        if (!nlByItemId.has(offer.item_id)) nlByItemId.set(offer.item_id, []);
        nlByItemId.get(offer.item_id).push(offer);
      } else if (mkt === 'EBAY_DE') {
        if (!deByItemId.has(offer.item_id)) deByItemId.set(offer.item_id, []);
        deByItemId.get(offer.item_id).push(offer);
      }
    }
  }

  const ebayAuditBefore = auditOffersByMarket(offers.filter(o => o.status === 'ACTIVE'));
  const amazonAudit = auditAmazonDualCoverage();
  const plan = planDualMarketEbayExpansion(offers, { now, priorityParts });

  const report = {
    schema_version: 'dual-market-expansion-v1',
    generated_at: new Date(now).toISOString(),
    mode: live ? (dryRun ? 'LIVE_DRY_RUN' : 'LIVE') : 'PLAN_AND_AUDIT_ONLY',
    postcodes: { NL: NL_REFERENCE_ZIP, DE: DE_REFERENCE_ZIP },
    ebay_before: ebayAuditBefore,
    amazon_audit: amazonAudit,
    plan_totals: plan.totals,
    execution: {
      api_calls: 0,
      seller_sweeps: 0,
      part_queries: 0,
      nl_part_queries: 0,
      quota_before: null,
      quota_after: null,
      rate_limited: false,
      ebay_nl_confirmed_to_de_new: 0,
      ebay_de_direct_confirmed_to_de_new: 0,
      ebay_de_projected_offers_added: 0,
      ebay_de_confirmed_to_nl_new: 0,
      first_de_buyable_parts_added: 0,
      first_nl_buyable_parts_added: 0,
      saved_offers_total: 0
    }
  };

  if (!live) {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const clientDe = new EbayBrowseApiClient({
    marketplaceId: 'EBAY_DE',
    deliveryCountry: 'DE',
    contextualZipDe: DE_REFERENCE_ZIP
  });
  const clientNl = new EbayBrowseApiClient({
    marketplaceId: 'EBAY_NL',
    deliveryCountry: 'NL',
    contextualZip: NL_REFERENCE_ZIP
  });

  const preflight = clientDe.preflight();
  if (!preflight.ready) {
    report.execution.error = `EBAY_NOT_READY:${(preflight.missing || []).join(',')}`;
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
    console.error(JSON.stringify(report, null, 2));
    process.exit(2);
  }

  const quotaBefore = await clientDe.getRateLimitQuota();
  report.execution.quota_before = quotaBefore.search_quota || null;
  const remaining = quotaBefore.search_quota?.remaining ?? null;
  const effectiveBudget = remaining == null ? budgetCap : Math.min(budgetCap, Math.max(0, remaining - quotaReserve));

  const dePartsBefore = new Set(
    offers
      .filter(o => o.status === 'ACTIVE' && evaluateMarketShipping(o, 'DE').confirmed && validateMarketAffiliateUrl(o.affiliate_url_de || o.affiliate_url || o.itemAffiliateWebUrl, 'DE').valid)
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );
  const nlPartsBefore = new Set(
    offers
      .filter(o => o.status === 'ACTIVE' && evaluateMarketShipping(o, 'NL').confirmed)
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );

  const modified = new Map();
  let calls = 0;
  let rateLimited = false;

  const flushChanges = () => {
    if (dryRun || modified.size === 0) return 0;
    const res = saveEbayOfferStore(STORE_PATH, [...modified.values()], { campaignId });
    report.execution.saved_offers_total += res.written;
    for (const row of modified.values()) {
      offerByKey.set(ebayOfferKey(row.item_id, row.marketplace, row.part_number), row);
    }
    modified.clear();
    return res.written;
  };

  // Phase 2A: Bulk seller sweeps on EBAY_DE (deliveryCountry:DE, zip 10115) for sellers
  // already having proven NL offers in store. Zero identity re-check required.
  const targetSellers = plan.prioritized_nl_sellers_for_de.slice(0, maxSellers);
  for (const sellerGroup of targetSellers) {
    if (calls >= effectiveBudget || rateLimited) break;
    const seller = sellerGroup.seller;
    for (let page = 0; page < maxSellerPages; page += 1) {
      if (calls >= effectiveBudget || rateLimited) break;
      const offset = page * 200;
      const res = await clientDe.searchPartSummariesForDelivery({
        query: 'STIHL',
        country: 'DE',
        marketplace: 'EBAY_DE',
        seller,
        limit: 200,
        offset
      });
      calls += 1;
      report.execution.api_calls += 1;
      report.execution.seller_sweeps += 1;
      if (!res.success) {
        if (res.rate_limited) rateLimited = true;
        break;
      }

      const verifiedAt = new Date().toISOString();
      const baseEvidence = buildDeBrowseDeliveryEvidence({
        marketplace: 'EBAY_DE',
        filter: res.filter,
        httpStatus: res.http_status,
        applied: true,
        itemCount: res.total,
        query: res.query,
        endUserContext: res.end_user_context
      });

      for (const item of res.items) {
        const nlMatches = nlByItemId.get(item.item_id);
        if (!nlMatches || !item.affiliate_url) continue;
        if (!validateMarketAffiliateUrl(item.affiliate_url, 'DE').valid) continue;

        const logistics = extractShippingCostForCountry(item.shipping_options, 'DE');
        if (logistics.explicitlyExcluded) continue;

        const dePatch = buildCountryShippingUpdate({
          country: 'DE',
          marketplace: 'EBAY_DE',
          confirmed: true,
          status: DE_SHIPPING_STATUS.CONFIRMED,
          shippingCost: item.shipping_cost ?? logistics.cost,
          destinations: logistics.destinations.length ? logistics.destinations : ['DE'],
          evidence: { ...baseEvidence, item_id: item.item_id, delivery_postcode: DE_REFERENCE_ZIP },
          verifiedAt,
          affiliateUrl: item.affiliate_url
        });

        for (const sourceOffer of nlMatches) {
          const updatedSource = applyDualMarketShipping(sourceOffer, { dePatch });
          const srcKey = ebayOfferKey(sourceOffer.item_id, sourceOffer.marketplace, sourceOffer.part_number);
          modified.set(srcKey, updatedSource);
          if (!evaluateMarketShipping(sourceOffer, 'DE').confirmed) {
            report.execution.ebay_nl_confirmed_to_de_new += 1;
          }

          const deKey = ebayOfferKey(sourceOffer.item_id, 'EBAY_DE', sourceOffer.part_number);
          if (!offerByKey.has(deKey) || !evaluateMarketShipping(offerByKey.get(deKey), 'DE').confirmed) {
            const projected = buildCrossMarketEbayOffer(updatedSource, {
              targetMarketplace: 'EBAY_DE',
              affiliateUrl: item.affiliate_url,
              targetShippingPatch: dePatch,
              campaignId
            });
            if (projected) {
              if (!offerByKey.has(deKey)) report.execution.ebay_de_projected_offers_added += 1;
              modified.set(deKey, projected);
              offerByKey.set(deKey, projected);
              const pn = PartNormalizer.normalizePartNumber(projected.part_number);
              if (pn && !dePartsBefore.has(pn)) {
                dePartsBefore.add(pn);
                report.execution.first_de_buyable_parts_added += 1;
              }
            }
          }
        }
      }

      if ((res.raw_count ?? res.items.length) < 200) break;
    }
    if (modified.size >= 150) flushChanges();
  }
  flushChanges();

  // Phase 2B: Verify remaining EBAY_DE offers that still lack DE confirmation (1 call / part)
  const deDirectByPart = new Map();
  for (const item of plan.direct_ebay_de_queue) {
    if (!deDirectByPart.has(item.part_number)) deDirectByPart.set(item.part_number, []);
    deDirectByPart.get(item.part_number).push(item.offer);
  }
  const directPartsList = [...deDirectByPart.entries()].slice(0, maxParts);
  for (const [partNumber, partOffers] of directPartsList) {
    if (calls >= effectiveBudget || rateLimited) break;
    const pendingOffers = partOffers.filter(o => {
      const k = ebayOfferKey(o.item_id, o.marketplace, o.part_number);
      const latest = offerByKey.get(k) || o;
      return !isDeEvidenceFresh(latest.shipping_evidence_de, now) || latest.ships_to_de !== true;
    });
    if (pendingOffers.length === 0) continue;

    const res = await clientDe.searchPartSummariesForDelivery({
      partNumber,
      country: 'DE',
      marketplace: 'EBAY_DE',
      seller: 'ALL',
      limit: 100
    });
    calls += 1;
    report.execution.api_calls += 1;
    report.execution.part_queries += 1;
    if (!res.success) {
      if (res.rate_limited) rateLimited = true;
      continue;
    }
    const itemsById = new Map(res.items.map(i => [i.item_id, i]));
    const returnedIds = new Set(itemsById.keys());
    const evidence = buildDeBrowseDeliveryEvidence({
      marketplace: 'EBAY_DE',
      filter: res.filter,
      httpStatus: res.http_status,
      applied: true,
      itemCount: res.total,
      query: res.query,
      endUserContext: res.end_user_context
    });
    const verifiedAt = new Date().toISOString();

    for (const offer of pendingOffers) {
      const evalRes = evaluateDeActivation(offer, { returnedItemIds: returnedIds, evidence });
      const k = ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number);
      if (evalRes.activatable) {
        const hit = itemsById.get(offer.item_id);
        const logistics = extractShippingCostForCountry(hit?.shipping_options, 'DE');
        const patch = buildCountryShippingUpdate({
          country: 'DE',
          marketplace: 'EBAY_DE',
          confirmed: true,
          status: DE_SHIPPING_STATUS.CONFIRMED,
          shippingCost: hit?.shipping_cost ?? logistics.cost,
          destinations: logistics.destinations.length ? logistics.destinations : ['DE'],
          evidence: { ...evidence, item_id: offer.item_id, delivery_postcode: DE_REFERENCE_ZIP },
          verifiedAt,
          affiliateUrl: hit?.affiliate_url || offer.affiliate_url
        });
        const updated = applyDualMarketShipping(offer, { dePatch: patch });
        modified.set(k, updated);
        report.execution.ebay_de_direct_confirmed_to_de_new += 1;
        if (!dePartsBefore.has(partNumber)) {
          dePartsBefore.add(partNumber);
          report.execution.first_de_buyable_parts_added += 1;
        }
      } else {
        const stamped = {
          ...offer,
          de_activation: {
            ...(offer.de_activation || {}),
            status: evalRes.status,
            reason: evalRes.reason,
            activatable: false,
            last_attempt_at: verifiedAt,
            attempts: Math.max(0, Number(offer.de_activation?.attempts) || 0) + 1,
            batch: 'dual-market-expansion'
          }
        };
        modified.set(k, stamped);
      }
    }
    if (modified.size >= 150) flushChanges();
  }
  flushChanges();

  // Phase 2C: Reverse check — any DE-only part missing NL confirmation (`deliveryCountry:NL`, zip 1017AB)
  for (const gap of plan.nl_gap_parts.slice(0, maxParts)) {
    if (calls >= effectiveBudget || rateLimited) break;
    const res = await clientNl.searchPartSummariesForDelivery({
      partNumber: gap.part_number,
      country: 'NL',
      marketplace: 'EBAY_NL',
      seller: 'ALL',
      limit: 100
    });
    calls += 1;
    report.execution.api_calls += 1;
    report.execution.nl_part_queries += 1;
    if (!res.success) {
      if (res.rate_limited) rateLimited = true;
      continue;
    }
    const itemsById = new Map(res.items.map(i => [i.item_id, i]));
    const nlEvidence = buildBrowseDeliveryEvidence({
      marketplaceId: 'EBAY_NL',
      filter: res.filter,
      httpStatus: 200,
      applied: true,
      itemCount: res.total,
      queries: [res.query],
      endUserContext: res.end_user_context
    });
    const verifiedAt = new Date().toISOString();

    for (const offer of gap.offers) {
      const hit = itemsById.get(offer.item_id);
      if (!hit) continue;
      const logistics = extractShippingCostForCountry(hit.shipping_options, 'NL');
      if (logistics.explicitlyExcluded) continue;
      const nlPatch = buildCountryShippingUpdate({
        country: 'NL',
        marketplace: offer.marketplace,
        confirmed: true,
        status: SHIPPING_STATUS.CONFIRMED,
        shippingCost: hit.shipping_cost ?? logistics.cost,
        destinations: logistics.destinations.length ? logistics.destinations : ['NL'],
        evidence: nlEvidence,
        verifiedAt,
        affiliateUrl: hit.affiliate_url || null
      });
      const updated = applyDualMarketShipping(offer, { nlPatch });
      modified.set(ebayOfferKey(offer.item_id, offer.marketplace, offer.part_number), updated);
      report.execution.ebay_de_confirmed_to_nl_new += 1;
      if (!nlPartsBefore.has(gap.part_number)) {
        nlPartsBefore.add(gap.part_number);
        report.execution.first_nl_buyable_parts_added += 1;
      }
    }
  }
  flushChanges();

  report.execution.rate_limited = rateLimited;
  const quotaAfter = await clientDe.getRateLimitQuota();
  report.execution.quota_after = quotaAfter.search_quota || null;

  const afterStore = loadEbayOfferStore(STORE_PATH);
  report.ebay_after = auditOffersByMarket(afterStore.offers.filter(o => o.status === 'ACTIVE'));

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
