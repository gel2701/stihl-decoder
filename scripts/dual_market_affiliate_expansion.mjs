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
import { buildQueueRankMap, sortByFirstBuyRank } from '../src/affiliate/GrowthPriority.js';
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
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { extractPartNumbers } from '../src/affiliate/OfferEvidenceMatcher.js';
import { buildProductIdentityIndex, lookupIdentity, verifiedReplacementRows } from '../src/affiliate/ProductIdentityIndex.js';
import { resolveKnowledgeBank } from '../src/knowledge/KnowledgeBankPath.js';
import { buildKnowledgeEvidenceIndex, loadDerivedEvidence } from '../src/knowledge/SharedKnowledgeBank.js';
import { allocateDailyWorkflowBudget, DEFAULT_SAFETY_QUOTA_RESERVE } from '../src/affiliate/WorkflowCoordinator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const STORE_PATH = process.env.EBAY_OFFER_STORE_PATH || getEbayOfferStorePath();
const AMAZON_PATH = path.join(ROOT_DIR, 'data/affiliate/verified_amazon_registry.json');
const CATALOG_PATH = path.join(ROOT_DIR, 'data/parts_catalog.json');
const SUPERSESSIONS_PATH = path.join(ROOT_DIR, 'data/parts_supersessions.json');
const FITMENTS_PATH = path.join(ROOT_DIR, 'data/model_part_fitments.json');
const REPORT_DIR = path.join(ROOT_DIR, 'output/dual-market');
const REPORT_PATH = path.join(REPORT_DIR, 'DUAL_MARKET_REPORT.json');
const COVERAGE_PATH = path.join(REPORT_DIR, 'coverage.json');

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
  const maxDeGapParts = readNumArg('--max-de-gap-parts', 350);
  const maxEnrichments = readNumArg('--max-enrichments', 120);
  const quotaReserve = readNumArg('--quota-reserve', DEFAULT_SAFETY_QUOTA_RESERVE);
  const now = Date.now();
  const campaignId = getEbayCampaignId();

  const fitmentsDoc = readJsonSafe(FITMENTS_PATH, { fitments: [] });
  const fitmentRows = Array.isArray(fitmentsDoc?.fitments) ? fitmentsDoc.fitments : [];
  const priorityParts = collectGscPriorityPartNumbers(fitmentRows);
  const catalogDoc = readJsonSafe(CATALOG_PATH, { parts: [] });
  const catalogParts = new Map();
  for (const part of (catalogDoc?.parts || [])) {
    const pn = PartNormalizer.normalizePartNumber(part?.part_number);
    if (pn) catalogParts.set(pn, part);
  }
  const modelsByPart = new Map();
  for (const row of fitmentRows) {
    const pn = PartNormalizer.normalizePartNumber(row?.part_number);
    if (!pn) continue;
    if (!modelsByPart.has(pn)) modelsByPart.set(pn, new Set());
    if (row.model_name || row.canonical_model_id) modelsByPart.get(pn).add(row.model_name || row.canonical_model_id);
  }

  const coverage = readJsonSafe(COVERAGE_PATH, {
    schema_version: 'dual-market-coverage-v1',
    covered_de_parts: {},
    covered_nl_parts: {},
    covered_seller_pages: {}
  });
  if (!coverage.covered_de_parts) coverage.covered_de_parts = {};
  if (!coverage.covered_nl_parts) coverage.covered_nl_parts = {};
  if (!coverage.covered_seller_pages) coverage.covered_seller_pages = {};

  const store = loadEbayOfferStore(STORE_PATH);
  const offers = store.offers;
  const amazonOffers = readJsonSafe(AMAZON_PATH, { offers: [] })?.offers || [];
  const supersessions = readJsonSafe(SUPERSESSIONS_PATH, { relations: [] })?.relations || [];
  const bankAccess = resolveKnowledgeBank();
  let knowledgeBankEvidence = null;
  if (bankAccess.status === 'READY') {
    const derived = loadDerivedEvidence(bankAccess.path);
    if (derived.ok) knowledgeBankEvidence = buildKnowledgeEvidenceIndex(derived.records);
  }
  const identityIndex = buildProductIdentityIndex({
    catalogParts: catalogDoc?.parts || [],
    storeOffers: offers,
    amazonOffers,
    supersessions,
    modelsByPart: new Map([...modelsByPart.entries()].map(([k, v]) => [k, [...v]])),
    knowledgeBankEvidence
  });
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
      de_gap_seller_first_links_added: 0,
      de_gap_direct_first_links_added: 0,
      de_gap_enrichments: 0,
      first_de_buyable_parts_added: 0,
      first_nl_buyable_parts_added: 0,
      calls_per_first_de_link: null,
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

  const engineDe = new EbayHighVolumeEngine({ apiClient: clientDe });
  const amazonNlConfirmedParts = new Set(
    amazonOffers
      .filter(o => o && o.status === 'ACTIVE' && (evaluateMarketShipping(o, 'NL').confirmed || o.ships_to_nl === true))
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );
  const amazonDeConfirmedParts = new Set(
    amazonOffers
      .filter(o => o && o.status === 'ACTIVE' && String(o.marketplace || '').toLowerCase() === 'amazon.de' && isOfferConfirmedInMarket(o, 'DE'))
      .map(o => PartNormalizer.normalizePartNumber(o.part_number))
      .filter(Boolean)
  );

  const autoBudget = hasFlag('--auto-budget');
  const quotaBefore = await clientDe.getRateLimitQuota();
  report.execution.quota_before = quotaBefore.search_quota || null;
  const remaining = quotaBefore.search_quota?.remaining ?? null;
  const budgetPlan = allocateDailyWorkflowBudget({
    remainingQuota: remaining == null ? budgetCap : remaining,
    limit: quotaBefore.search_quota?.limit ?? 5000,
    safetyReserve: quotaReserve,
    requestedCap: autoBudget ? budgetCap : budgetCap
  });
  report.execution.budget_plan = budgetPlan;
  const effectiveBudget = remaining == null ? budgetCap : budgetPlan.total_budget;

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

  const evaluateAndActivateDeCandidate = (item, pn, baseEvidence, verifiedAt, sourceTag) => {
    if (!item?.item_id || !item?.affiliate_url || !pn || !catalogParts.has(pn)) return { activated: false, decision: 'SKIP' };
    if (!validateMarketAffiliateUrl(item.affiliate_url, 'DE').valid) return { activated: false, decision: 'INVALID_URL' };
    const logistics = extractShippingCostForCountry(item.shipping_options, 'DE');
    if (logistics.explicitlyExcluded) return { activated: false, decision: 'EXCLUDED' };
    const deKey = ebayOfferKey(item.item_id, 'EBAY_DE', pn);
    const existing = offerByKey.get(deKey);
    if (existing && existing.status === 'ACTIVE' && evaluateMarketShipping(existing, 'DE').confirmed) {
      return { activated: false, decision: 'ALREADY_ACTIVE' };
    }

    const meta = catalogParts.get(pn);
    const facts = lookupIdentity(identityIndex, pn);
    const classification = engineDe.classifyPart(pn, [{
      part_number: pn,
      description: meta.part_name_normalized || meta.part_name || '',
      category: meta.category || '',
      models: facts.models.length > 0 ? facts.models : [...(modelsByPart.get(pn) || [])],
      gtins: facts.gtins
    }]);
    const itemEvidence = { ...baseEvidence, item_id: item.item_id, delivery_postcode: DE_REFERENCE_ZIP };
    const prepared = {
      ...item,
      itemId: item.item_id,
      marketplace: 'EBAY_DE',
      marketplaceId: 'EBAY_DE',
      itemAffiliateWebUrl: item.itemAffiliateWebUrl || item.affiliate_url,
      shipping_cost_de: item.shipping_cost ?? logistics.cost ?? null,
      verified_replacements: verifiedReplacementRows(facts.replacements, pn)
    };
    const verdict = engineDe.evaluateOffer(prepared, pn, classification, {
      market: 'DE',
      browseDeliveryEvidenceDe: itemEvidence
    });
    if (verdict.decision !== 'ACCEPT' || !verdict.offer) {
      return { activated: false, decision: verdict.decision, verdict, prepared, classification };
    }

    const record = {
      ...verdict.offer,
      part_number: pn,
      marketplace: 'EBAY_DE',
      marketplaceId: 'EBAY_DE',
      source: sourceTag,
      checked_at: verifiedAt
    };
    modified.set(deKey, record);
    offerByKey.set(deKey, record);
    const wasFirstDe = !dePartsBefore.has(pn) && !amazonDeConfirmedParts.has(pn);
    dePartsBefore.add(pn);
    if (wasFirstDe) report.execution.first_de_buyable_parts_added += 1;
    return { activated: true, wasFirstDe, decision: 'ACCEPT' };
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
        if (!item?.affiliate_url || !validateMarketAffiliateUrl(item.affiliate_url, 'DE').valid) continue;
        const nlMatches = nlByItemId.get(item.item_id);
        if (!nlMatches) {
          // Prioritize NL-only / DE-missing first links discovered inside the same 200-item seller sweep
          const numbers = new Set([
            ...extractPartNumbers(item.mpn || ''),
            ...extractPartNumbers(item.title || '')
          ].filter(n => /^\d{11}$/.test(n)));
          if (numbers.size !== 1) continue;
          const pn = [...numbers][0];
          if (dePartsBefore.has(pn) || amazonDeConfirmedParts.has(pn)) continue;
          const act = evaluateAndActivateDeCandidate(item, pn, baseEvidence, verifiedAt, 'DUAL_MARKET_SELLER_DE_GAP');
          if (act.activated && act.wasFirstDe) report.execution.de_gap_seller_first_links_added += 1;
          continue;
        }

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

  // Phase 2D: Target remaining NL-only gap parts (missing DE link) on EBAY_DE (deliveryCountry:DE, zip 10115)
  const deGapSet = new Set();
  for (const pn of nlPartsBefore) {
    if (!dePartsBefore.has(pn) && !amazonDeConfirmedParts.has(pn) && !coverage.covered_de_parts[pn]) {
      deGapSet.add(pn);
    }
  }
  for (const pn of amazonNlConfirmedParts) {
    if (!dePartsBefore.has(pn) && !amazonDeConfirmedParts.has(pn) && !coverage.covered_de_parts[pn]) {
      deGapSet.add(pn);
    }
  }
  // Wave 10E §3: ask the measured first-buy queue first. The queue only
  // reorders this list; it never adds a part and never relaxes a gate.
  let firstBuyRank = new Map();
  let firstBuyQueueMatched = 0;
  try {
    const queueCandidates = [
      path.resolve('output/wave10f/wave10f_first_buy_part_queue.json'),
      path.resolve('output/wave10e/wave10e_first_buy_part_queue.json')
    ];
    const firstBuyQueuePath = queueCandidates.find(candidate => fs.existsSync(candidate));
    if (firstBuyQueuePath) {
      const firstBuyQueueDoc = JSON.parse(fs.readFileSync(firstBuyQueuePath, 'utf8'));
      firstBuyRank = buildQueueRankMap(firstBuyQueueDoc.queue || []);
      firstBuyQueueMatched = [...deGapSet].filter(pn => firstBuyRank.has(pn)).length;
      report.execution.first_buy_queue_file = path.relative(path.resolve('.'), firstBuyQueuePath);
    }
  } catch {
    firstBuyRank = new Map();
  }
  const deGapQueue = sortByFirstBuyRank(deGapSet, {
    rankMap: firstBuyRank,
    priorityParts,
    modelCounts: modelsByPart
  });
  report.execution.first_buy_queue_parts_matched = firstBuyQueueMatched;
  report.execution.first_buy_queue_ranked_parts = firstBuyRank.size;

  let enrichmentsUsed = 0;
  for (const pn of deGapQueue.slice(0, maxDeGapParts)) {
    if (calls >= effectiveBudget || rateLimited) break;
    if (dePartsBefore.has(pn) || amazonDeConfirmedParts.has(pn)) continue;
    const res = await clientDe.searchPartSummariesForDelivery({
      partNumber: pn,
      country: 'DE',
      marketplace: 'EBAY_DE',
      seller: 'ALL',
      limit: 25
    });
    calls += 1;
    report.execution.api_calls += 1;
    report.execution.part_queries += 1;
    if (!res.success) {
      if (res.rate_limited) rateLimited = true;
      continue;
    }
    const verifiedAt = new Date().toISOString();
    coverage.covered_de_parts[pn] = verifiedAt;
    const baseEvidence = buildDeBrowseDeliveryEvidence({
      marketplace: 'EBAY_DE',
      filter: res.filter,
      httpStatus: res.http_status,
      applied: true,
      itemCount: res.total,
      query: res.query,
      endUserContext: res.end_user_context
    });
    let foundDirectForPart = false;
    for (const item of res.items) {
      const act = evaluateAndActivateDeCandidate(item, pn, baseEvidence, verifiedAt, 'DUAL_MARKET_DE_GAP_QUERY');
      if (act.activated) {
        if (act.wasFirstDe) report.execution.de_gap_direct_first_links_added += 1;
        foundDirectForPart = true;
        break;
      }
      if (!foundDirectForPart
        && act.decision === 'REVIEW'
        && (act.verdict?.evidence_gaps || []).includes('LISTING_MPN')
        && enrichmentsUsed < maxEnrichments
        && calls < effectiveBudget) {
        enrichmentsUsed += 1;
        calls += 1;
        report.execution.api_calls += 1;
        report.execution.de_gap_enrichments += 1;
        const detail = await clientDe.getItem(item.item_id, {
          marketplace: 'EBAY_DE',
          deliveryCountry: 'DE',
          fieldgroupsProduct: true
        });
        if (detail.success && detail.item) {
          const actEnriched = evaluateAndActivateDeCandidate(
            { ...item, item_detail: detail.item },
            pn,
            baseEvidence,
            verifiedAt,
            'DUAL_MARKET_DE_GAP_ENRICHED'
          );
          if (actEnriched.activated) {
            if (actEnriched.wasFirstDe) report.execution.de_gap_direct_first_links_added += 1;
            foundDirectForPart = true;
            break;
          }
        }
      }
    }
    if (modified.size >= 150) flushChanges();
  }
  flushChanges();

  report.execution.rate_limited = rateLimited;
  report.execution.calls_per_first_de_link = report.execution.first_de_buyable_parts_added > 0
    ? Number((report.execution.api_calls / report.execution.first_de_buyable_parts_added).toFixed(2))
    : null;
  const quotaAfter = await clientDe.getRateLimitQuota();
  report.execution.quota_after = quotaAfter.search_quota || null;

  const afterStore = loadEbayOfferStore(STORE_PATH);
  report.ebay_after = auditOffersByMarket(afterStore.offers.filter(o => o.status === 'ACTIVE'));

  const telDe = typeof clientDe.getTelemetrySnapshot === 'function' ? clientDe.getTelemetrySnapshot() : {};
  const telNl = typeof clientNl.getTelemetrySnapshot === 'function' ? clientNl.getTelemetrySnapshot() : {};
  const searchCalls = (telDe.search_calls || 0) + (telNl.search_calls || 0);
  const getItemCalls = (telDe.get_item_calls || 0) + (telNl.get_item_calls || 0);
  const getItemsCalls = (telDe.get_items_calls || 0) + (telNl.get_items_calls || 0);
  const oauthCalls = (telDe.oauth_calls || 0) + (telNl.oauth_calls || 0);
  const rateLimitCalls = (telDe.rate_limit_calls || 0) + (telNl.rate_limit_calls || 0);
  const cacheHits = (telDe.total_cache_hits || 0) + (telNl.total_cache_hits || 0);
  const totalHttpRequests = (telDe.total_http_requests || 0) + (telNl.total_http_requests || 0);
  const totalNewFirstLinks = (report.execution.first_de_buyable_parts_added || 0) + (report.execution.first_nl_buyable_parts_added || 0);
  report.execution.api_telemetry = {
    search_calls: searchCalls,
    get_item_calls: getItemCalls,
    get_items_calls: getItemsCalls,
    oauth_calls: oauthCalls,
    rate_limit_calls: rateLimitCalls,
    cache_hits: cacheHits,
    total_http_requests: totalHttpRequests,
    browse_quota_calls: searchCalls + getItemCalls + getItemsCalls,
    new_buyable_parts_total: totalNewFirstLinks,
    new_buyable_parts_per_call: (searchCalls + getItemCalls + getItemsCalls) > 0
      ? Number((totalNewFirstLinks / (searchCalls + getItemCalls + getItemsCalls)).toFixed(4))
      : null
  };

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  if (!dryRun) {
    coverage.updated_at = new Date().toISOString();
    fs.writeFileSync(COVERAGE_PATH, `${JSON.stringify(coverage, null, 2)}\n`);
  }
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
