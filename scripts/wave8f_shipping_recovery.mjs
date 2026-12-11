#!/usr/bin/env node
/**
 * scripts/wave8f_shipping_recovery.mjs
 *
 * Wave 8F — controlled shipping-evidence recovery for stored NEEDS_EVIDENCE
 * candidates.
 *
 * Why this exists: every Wave 8E recovery candidate ended on
 * SHIPPING_NOT_CONFIRMED, even for listings the Browse `deliveryCountry:NL`
 * search had returned. Two causes were found:
 *  1. `X-EBAY-C-ENDUSERCTX` carried only `country=NL`. The official Browse guide
 *     requires the zip code when the country uses postal codes; without it eBay
 *     omits `shippingOptions` for calculated shipping.
 *  2. The ledger snapshot dropped the delivery evidence of the search that
 *     found the listing, so the offline re-evaluation saw "unknown".
 *
 * `--mode pilot` measures each strategy on a small set of candidates and costs
 * one call per strategy per candidate. `--mode scale` only uses the strategies
 * that produced evidence, cheapest first: bulk getItems (own quota), then getItem
 * with the NL context, then a targeted `deliveryCountry:NL` search.
 *
 * Rules kept from earlier waves:
 *  - The candidate becomes ACTIVE only when `EbayHighVolumeEngine.evaluateOffer()`
 *    returns ACCEPT; nothing is inferred from a missing shipping container.
 *  - Missing evidence stays NEEDS_EVIDENCE, and REJECTED is reserved for proven
 *    wrong product matches.
 *  - No quota bypass: bulk uses `buy.browse.item.bulk`, which has its own quota.
 *
 * Usage:
 *   EBAY_ENABLED=true node scripts/wave8f_shipping_recovery.mjs --mode pilot --max 25
 *   EBAY_ENABLED=true node scripts/wave8f_shipping_recovery.mjs --mode scale --max 400
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { EbayBrowseApiClient, NL_REFERENCE_ZIP } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { evaluateShippingEvidence } from '../src/affiliate/EbayShippingEvidence.js';
import { corroborateProductIdentity } from '../src/affiliate/OfferEvidenceMatcher.js';
import { ebayOfferKey, loadEbayStoreSummary, saveEbayOfferStoreStreaming } from '../src/affiliate/EbayOfferStore.js';
import { getEbayOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  classifyDelivery,
  loadNeedsEvidenceLedger,
  markRecovered,
  markReviewed,
  openCandidates,
  saveNeedsEvidenceLedger,
  summarizeLedger
} from '../src/affiliate/NeedsEvidenceLedger.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'wave8f');

const arg = (flag, def = null) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
};
const compact = value => String(value || '').replace(/[^0-9]/g, '');
const has = flag => process.argv.includes(flag);

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function loadModels() {
  const Database = require('better-sqlite3');
  const db = new Database(path.join(ROOT, 'data', 'stihl_database.db'), { readonly: true });
  const names = new Map(db.prepare('SELECT id, model_name FROM models').all().map(row => [String(row.id).replace(/^stihl_/, ''), row.model_name]));
  const modelsByPart = new Map();
  for (const row of db.prepare('SELECT canonical_model_id AS model_id, part_number FROM model_part_fitments').all()) {
    const pn = compact(row.part_number);
    const name = names.get(String(row.model_id || '').replace(/^stihl_/, ''));
    if (!name || !/^[A-Z]{2,3}\s?\d/i.test(name)) continue;
    if (!modelsByPart.has(pn)) modelsByPart.set(pn, []);
    const list = modelsByPart.get(pn);
    if (!list.includes(name) && list.length < 12) list.push(name);
  }
  db.close();
  return modelsByPart;
}

function loadCatalog() {
  const doc = readJson(path.join(ROOT, 'data', 'parts_catalog.json'), { parts: [] });
  const parts = new Map();
  for (const part of (Array.isArray(doc) ? doc : (doc.parts || []))) {
    const pn = compact(part.part_number);
    if (!/^\d{11}$/.test(pn)) continue;
    parts.set(pn, {
      part_number: pn,
      description: part.part_name || '',
      name_nl: part.part_name_normalized || '',
      name_de: part.part_name_de || '',
      category: part.category || ''
    });
  }
  return parts;
}

/** The item shape `evaluateOffer()` reads, rebuilt from the ledger snapshot. */
function itemFromSnapshot(record) {
  const raw = record.raw_item || {};
  return {
    item_id: raw.item_id || record.listing_id,
    marketplace: raw.marketplace || record.marketplace,
    title: raw.title || record.title || '',
    mpn: raw.mpn || '',
    brand: raw.brand || '',
    manufacturer: raw.manufacturer || '',
    gtin: raw.gtin || null,
    gtins: Array.isArray(raw.gtins) ? raw.gtins : [],
    price: raw.price && raw.price.value != null ? { value: raw.price.value, currency: raw.price.currency || 'EUR' } : undefined,
    seller: { username: raw.seller_name || '' },
    condition: raw.condition || undefined,
    shipping_options: Array.isArray(raw.shipping_options) ? raw.shipping_options : [],
    shipping_evidence: raw.shipping_evidence && raw.shipping_evidence.confirmed === true
      ? { browse_delivery: raw.shipping_evidence }
      : undefined,
    aspects: Array.isArray(raw.aspects) ? raw.aspects : [],
    itemAffiliateWebUrl: raw.affiliate_url || ''
  };
}

const shippingOf = (options, browse = null) => evaluateShippingEvidence({
  shippingOptions: Array.isArray(options) ? options : [],
  browseDeliveryEvidence: browse && browse.confirmed === true ? browse : null
});

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const mode = arg('--mode', 'pilot');
  const live = mode !== 'offline';
  const publish = !has('--no-publish');
  const batchId = arg('--batch-id', `wave8f_${mode}_${Date.now()}`);
  const maxCandidates = Number(arg('--max', mode === 'pilot' ? '25' : '200'));
  const bulkSize = Math.max(1, Math.min(20, Number(arg('--bulk-size', '20'))));
  const getItemBudgetArg = Number(arg('--max-get-items', mode === 'pilot' ? '60' : '300'));
  const searchBudgetArg = Number(arg('--max-searches', mode === 'pilot' ? '30' : '150'));
  const safetyMargin = Number(arg('--safety-margin', '40'));
  const useBulk = !has('--no-bulk');
  const useSearch = !has('--no-search');
  const marketplaces = arg('--marketplaces', '') ? arg('--marketplaces', '').split(',').map(s => s.trim()).filter(Boolean) : null;

  if (live && process.env.EBAY_ENABLED !== 'true') {
    console.error('EBAY_ENABLED=true is required for a live run.');
    process.exit(2);
  }

  const ledgerPath = process.env.NEEDS_EVIDENCE_LEDGER_PATH || undefined;
  const storePath = getEbayOfferStorePath();
  const ledger = loadNeedsEvidenceLedger(ledgerPath);
  const storeBefore = loadEbayStoreSummary(storePath, { includeRows: true });
  const activeKeys = new Set(storeBefore.activeKeys || []);
  const catalogParts = loadCatalog();
  const modelsByPart = loadModels();

  const client = new EbayBrowseApiClient();
  const controlClient = new EbayBrowseApiClient({ contextualZip: '', referenceZipFallback: false });

  const quota = await client.getRateLimitQuota().catch(() => null);
  const remaining = quota?.search_quota ? Number(quota.search_quota.remaining) : null;
  const getItemBudget = remaining === null
    ? getItemBudgetArg
    : Math.max(0, Math.min(getItemBudgetArg, remaining - safetyMargin));
  const searchBudget = remaining === null
    ? searchBudgetArg
    : Math.max(0, Math.min(searchBudgetArg, Math.max(0, remaining - safetyMargin - getItemBudget)));

  const engine = new EbayHighVolumeEngine({ apiClient: client, marketplaces: ['EBAY_NL', 'EBAY_DE'], batchDelayMs: 0 });
  let candidates = openCandidates(ledger, { includeStale: has('--include-stale'), marketplaces });
  // `--identity-ready` keeps only candidates whose stored evidence already
  // corroborates the part number, so a shipping probe can actually publish.
  // A candidate without identity proof is never probed for shipping alone.
  if (has('--identity-ready')) {
    candidates = candidates.filter(record_ => corroborateProductIdentity({
      targetPart: record_.part_number,
      aspects: record_.raw_item?.aspects || [],
      gtin: record_.raw_item?.gtin,
      gtins: record_.raw_item?.gtins,
      catalogModels: modelsByPart.get(record_.part_number) || []
    }).length > 0);
  }
  // The limit is applied after the filter, otherwise the newest rows would be
  // trimmed before the eligible ones are selected.
  candidates = candidates.slice(0, maxCandidates);

  const result = {
    schema_version: 'wave8f-shipping-recovery-v1',
    batch_id: batchId,
    generated_at: new Date().toISOString(),
    mode,
    context: {
      nl_reference_zip: NL_REFERENCE_ZIP,
      configured_zip: process.env.EBAY_CONTEXTUAL_ZIP || null,
      get_item_header: client.buildEndUserContext('NL'),
      control_header: controlClient.buildEndUserContext('NL'),
      bulk_authorized: null
    },
    quota_before: quota?.search_quota || null,
    bulk_quota_before: quota?.item_bulk_quota || null,
    candidates: candidates.length,
    examined: 0,
    activated: 0,
    blocked: 0,
    rejected: 0,
    calls: { get_item: 0, search: 0, bulk: 0, bulk_items: 0, offline: 0 },
    budgets: { get_item: getItemBudget, search: searchBudget },
    strategies: {},
    evidence_gained: {},
    delivery: { NL_CONFIRMED: 0, DE_CONFIRMED: 0, UNKNOWN: 0, EXPLICITLY_EXCLUDED: 0 },
    blocked_reasons: {},
    activated_details: [],
    pilots: []
  };

  const strategyRow = name => {
    if (!result.strategies[name]) {
      result.strategies[name] = {
        strategy: name,
        candidates: 0,
        nl_confirmed: 0,
        de_confirmed: 0,
        destinations_returned: 0,
        empty_destinations: 0,
        errors: 0,
        calls: 0
      };
    }
    return result.strategies[name];
  };
  const record = (name, evaluated, extra = {}) => {
    const row = strategyRow(name);
    row.candidates += 1;
    if (evaluated?.confirmed_to_nl) row.nl_confirmed += 1;
    const dest = evaluated?.evidence?.destinations || [];
    if (dest.length > 0) row.destinations_returned += 1;
    else row.empty_destinations += 1;
    if (dest.includes('DE')) row.de_confirmed += 1;
    if (extra.error) row.errors += 1;
  };

  const accepted = [];
  const acceptedKeys = new Set();
  const activeParts = new Set();

  async function flush() {
    if (!publish || accepted.length === 0) return;
    const batch = accepted.splice(0, accepted.length);
    const res = saveEbayOfferStoreStreaming(storePath, batch, { campaignId: process.env.EBAY_EPN_CAMPAIGN_ID });
    if (res && res.error) throw new Error(`store write failed: ${res.error}`);
  }

  function mergeShipping(record_, item, shippingOptions, source, extraEvidence = null) {
    const options = Array.isArray(shippingOptions) ? shippingOptions : [];
    if (options.length > 0) {
      record_.raw_item = { ...record_.raw_item, shipping_options: options };
      item.shipping_options = options;
    }
    if (extraEvidence?.confirmed === true) {
      record_.raw_item = { ...record_.raw_item, shipping_evidence: extraEvidence };
      item.shipping_evidence = { browse_delivery: extraEvidence };
    }
    record_.evidence_strategy = source;
    record_.evidence_at = new Date().toISOString();
  }

  // --- Phase 1: bulk item lookup (own quota) --------------------------------
  const bulkByItem = new Map();
  if (live && useBulk && candidates.length > 0) {
    for (let i = 0; i < candidates.length; i += bulkSize) {
      const slice = candidates.slice(i, i + bulkSize);
      const byMarketplace = new Map();
      for (const candidate of slice) {
        const marketplace = candidate.marketplace === 'EBAY_DE' ? 'EBAY_DE' : 'EBAY_NL';
        if (!byMarketplace.has(marketplace)) byMarketplace.set(marketplace, []);
        byMarketplace.get(marketplace).push(candidate);
      }
      for (const [marketplace, group] of byMarketplace) {
        const res = await client.getItems(group.map(c => c.listing_id), { marketplace });
        result.calls.bulk += 1;
        strategyRow('BULK_GET_ITEMS').calls += 1;
        result.context.bulk_authorized = res.bulk_authorized === true ? true : (res.error_code === 'BULK_SCOPE_UNAVAILABLE' ? false : result.context.bulk_authorized);
        if (res.success) {
          result.calls.bulk_items += res.returned;
          for (const entry of res.items) bulkByItem.set(entry.item_id, entry);
        } else {
          strategyRow('BULK_GET_ITEMS').errors += 1;
          result.context.bulk_error = res.error_code || res.errors?.[0] || null;
        }
      }
    }
  }

  for (const record_ of candidates) {
    if (!catalogParts.has(record_.part_number)) {
      markReviewed(ledger, record_.key, { decision: 'REJECT', reason_codes: ['CANONICAL_PART_NUMBER'], note: 'PART_NOT_IN_CATALOG' });
      result.rejected += 1;
      continue;
    }
    const meta = catalogParts.get(record_.part_number);
    const classification = engine.classifyPart(record_.part_number, [{
      part_number: record_.part_number,
      description: meta.description,
      category: meta.category,
      models: modelsByPart.get(record_.part_number) || []
    }]);

    const item = itemFromSnapshot(record_);
    const pilot = { key: record_.key, part_number: record_.part_number, listing_id: record_.listing_id, marketplace: record_.marketplace, strategies: {} };

    // Baseline: what the stored evidence already proves.
    const baseline = shippingOf(item.shipping_options, item.shipping_evidence?.browse_delivery || null);
    pilot.strategies.STORED_EVIDENCE = { status: baseline.status, destinations: baseline.evidence.destinations };
    record('STORED_EVIDENCE', baseline);
    if (baseline.confirmed_to_nl) mergeShipping(record_, item, item.shipping_options, 'STORED_EVIDENCE');

    // Bulk: shipping options from the bulk item lookup, no Browse search spent.
    const bulkEntry = bulkByItem.get(record_.listing_id);
    if (bulkEntry) {
      const bulkShipping = shippingOf(bulkEntry.shipping_options);
      pilot.strategies.BULK_GET_ITEMS = { status: bulkShipping.status, destinations: bulkShipping.evidence.destinations };
      record('BULK_GET_ITEMS', bulkShipping);
      if (bulkShipping.confirmed_to_nl) mergeShipping(record_, item, bulkEntry.shipping_options, 'BULK_GET_ITEMS');
    }

    const needsLiveProbe = live && !item.shipping_evidence?.browse_delivery
      && shippingOf(item.shipping_options).confirmed_to_nl !== true;

    // Control: the historical country-only context. Measured, never published as
    // a pairing with the zip result.
    if (needsLiveProbe && mode === 'pilot' && result.calls.get_item + 1 <= getItemBudget) {
      const control = await controlClient.getItem(record_.listing_id, { marketplace: record_.marketplace, fieldgroupsProduct: false });
      result.calls.get_item += 1;
      strategyRow('GET_ITEM_COUNTRY_ONLY').calls += 1;
      const controlShipping = control.success ? shippingOf(control.item?.shipping_options) : null;
      pilot.strategies.GET_ITEM_COUNTRY_ONLY = controlShipping
        ? { status: controlShipping.status, destinations: controlShipping.evidence.destinations }
        : { error: control.errors?.[0] || 'GET_ITEM_FAILED' };
      if (controlShipping) record('GET_ITEM_COUNTRY_ONLY', controlShipping, { error: !control.success });
      else strategyRow('GET_ITEM_COUNTRY_ONLY').errors += 1;
    }

    // Shipping proof: getItem with the NL context that includes the zip.
    if (needsLiveProbe && result.calls.get_item + 1 <= getItemBudget) {
      const detail = await client.getItem(record_.listing_id, { marketplace: record_.marketplace, fieldgroupsProduct: true });
      result.calls.get_item += 1;
      strategyRow('GET_ITEM_WITH_ZIP').calls += 1;
      if (detail.success && detail.item) {
        const zipShipping = shippingOf(detail.item.shipping_options);
        pilot.strategies.GET_ITEM_WITH_ZIP = { status: zipShipping.status, destinations: zipShipping.evidence.destinations };
        record('GET_ITEM_WITH_ZIP', zipShipping);
        if (zipShipping.confirmed_to_nl) mergeShipping(record_, item, detail.item.shipping_options, 'GET_ITEM_WITH_ZIP');
        else if ((detail.item.shipping_options || []).length > 0) mergeShipping(record_, item, detail.item.shipping_options, 'GET_ITEM_WITH_ZIP');
        record_.raw_item = { ...record_.raw_item, has_item_detail: true };
        item.item_detail = detail.item;
      } else {
        strategyRow('GET_ITEM_WITH_ZIP').errors += 1;
        pilot.strategies.GET_ITEM_WITH_ZIP = { error: detail.errors?.[0] || 'GET_ITEM_FAILED' };
      }
    }

    // Last resort: one targeted `deliveryCountry:NL` search for this part. The
    // listing being returned under that filter is NL delivery evidence.
    const stillNeedsShipping = !item.shipping_evidence?.browse_delivery
      && shippingOf(item.shipping_options).confirmed_to_nl !== true;
    if (live && useSearch && stillNeedsShipping && result.calls.search + 1 <= searchBudget) {
      const search = await client.searchPartSummariesForDelivery({
        partNumber: record_.part_number,
        country: 'NL',
        marketplace: record_.marketplace,
        seller: 'ALL',
        limit: 100
      });
      result.calls.search += 1;
      strategyRow('SEARCH_DELIVERY_NL').calls += 1;
      if (search.success) {
        const match = (search.items || []).find(entry => entry.item_id === record_.listing_id);
        if (match) {
          const evidence = {
            source: 'BROWSE_DELIVERY_COUNTRY_FILTER',
            delivery_country: 'NL',
            filter: search.filter,
            marketplace: search.marketplace,
            api_status: 200,
            confirmed: true,
            confirmed_at: new Date().toISOString(),
            queries: [search.query]
          };
          const searchShipping = shippingOf(match.shipping_options, evidence);
          pilot.strategies.SEARCH_DELIVERY_NL = { status: searchShipping.status, destinations: searchShipping.evidence.destinations, matched: true };
          record('SEARCH_DELIVERY_NL', searchShipping);
          mergeShipping(record_, item, match.shipping_options, 'SEARCH_DELIVERY_NL', evidence);
        } else {
          strategyRow('SEARCH_DELIVERY_NL').errors += 1;
          pilot.strategies.SEARCH_DELIVERY_NL = { matched: false, error: 'LISTING_NOT_IN_DELIVERY_NL_RESULT' };
        }
      } else {
        strategyRow('SEARCH_DELIVERY_NL').errors += 1;
        pilot.strategies.SEARCH_DELIVERY_NL = { error: search.errors?.[0] || 'SEARCH_FAILED' };
      }
    }

    // --- Re-adjudication with the existing engine ---------------------------
    result.examined += 1;
    const verdict = engine.evaluateOffer(item, record_.part_number, classification);
    const delivery = classifyDelivery({
      shipping_options: item.shipping_options,
      shipping_evidence: item.shipping_evidence
    }, record_.marketplace);
    record_.delivery = delivery;
    if (delivery.nl === 'CONFIRMED') result.delivery.NL_CONFIRMED += 1;
    else if (delivery.nl === 'DOES_NOT_SHIP') result.delivery.EXPLICITLY_EXCLUDED += 1;
    else result.delivery.UNKNOWN += 1;
    if (delivery.de === 'CONFIRMED') result.delivery.DE_CONFIRMED += 1;

    if (mode === 'pilot' && result.pilots.length < 40) {
      pilot.decision = verdict.decision;
      pilot.first_blocking_step = verdict.first_blocking_step;
      pilot.delivery = delivery;
      result.pilots.push(pilot);
    }

    if (verdict.decision === 'ACCEPT') {
      const key = ebayOfferKey(item.item_id, record_.marketplace, record_.part_number);
      if (activeKeys.has(key) || acceptedKeys.has(key)) {
        markRecovered(ledger, { part_number: record_.part_number, marketplace: record_.marketplace }, {
          store_key: key,
          note: 'ALREADY_ACTIVE'
        });
        continue;
      }
      accepted.push({
        ...verdict.offer,
        part_number: record_.part_number,
        marketplace: record_.marketplace,
        marketplaceId: record_.marketplace,
        match_type: verdict.match_type,
        decision: 'ACCEPT',
        status: 'ACTIVE',
        evidence: { ...(verdict.offer.evidence || {}), strategy: 'SHIPPING_EVIDENCE_RECOVERY', wave: '8F' },
        first_seen_at: record_.original_evidence_at || new Date().toISOString(),
        recovered_at: new Date().toISOString(),
        recovered_from: 'NEEDS_EVIDENCE_LEDGER',
        source: 'WAVE8F_SHIPPING_RECOVERY'
      });
      acceptedKeys.add(key);
      activeKeys.add(key);
      activeParts.add(record_.part_number);
      if (accepted.length >= 10) await flush();
      markRecovered(ledger, { part_number: record_.part_number, marketplace: record_.marketplace }, {
        store_key: key,
        note: `ACTIVATED_BY_SHIPPING_EVIDENCE:${record_.evidence_strategy || 'STORED_EVIDENCE'}`
      });
      result.activated += 1;
      result.activated_details.push({
        part_number: record_.part_number,
        marketplace: record_.marketplace,
        listing_id: record_.listing_id,
        strategy: record_.evidence_strategy || 'STORED_EVIDENCE',
        delivery
      });
      continue;
    }

    const blocker = verdict.first_blocking_step || verdict.reason_codes?.[0] || 'UNKNOWN';
    result.blocked_reasons[blocker] = (result.blocked_reasons[blocker] || 0) + 1;
    const updated = markReviewed(ledger, record_.key, {
      decision: verdict.decision,
      blocking_reason: blocker,
      reason_codes: verdict.reason_codes || [],
      evidence_missing: verdict.evidence_gaps || record_.evidence_missing
    });
    if (updated?.recovery?.status === 'REJECTED') result.rejected += 1;
    else result.blocked += 1;
    if (result.examined % 25 === 0) saveNeedsEvidenceLedger(ledger, ledgerPath);
  }
  await flush();

  const ledgerAfter = saveNeedsEvidenceLedger(ledger, ledgerPath);
  const storeAfter = loadEbayStoreSummary(storePath);
  const quotaAfter = await client.getRateLimitQuota().catch(() => null);
  const payload = {
    ...result,
    ledger_after: summarizeLedger(ledgerAfter),
    store: { active: storeAfter.active, nl: storeAfter.nl, de: storeAfter.de },
    quota_after: quotaAfter?.search_quota || null,
    bulk_quota_after: quotaAfter?.item_bulk_quota || null,
    // Real HTTP requests, so declared calls and eBay's quota can be compared.
    http: { requests: { ...client.httpRequests }, cache_hits: { ...client.cacheHits } },
    activated_parts: [...activeParts]
  };
  const file = path.join(OUT, `run_${batchId}_${Date.now()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(JSON.stringify({
    file: path.relative(ROOT, file),
    mode,
    candidates: payload.candidates,
    examined: payload.examined,
    activated: payload.activated,
    blocked: payload.blocked,
    calls: payload.calls,
    context: payload.context,
    strategies: payload.strategies,
    delivery: payload.delivery,
    blocked_reasons: payload.blocked_reasons,
    ledger_after: payload.ledger_after,
    quota_after: payload.quota_after
  }, null, 2));
}

main().catch(err => {
  console.error(err.stack || err.message);
  process.exit(1);
});
