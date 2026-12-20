#!/usr/bin/env node
/**
 * scripts/phase108_ebay_recovery_run.mjs
 *
 * STIHLDecoder — Fase 108: eBay Production Recovery & High-Yield Affiliate Activation
 *
 * Modes:
 *   --mode diagnose       : Checks local vs Render eBay config, quota telemetry, deduplicates pending
 *                           Phase 100/101/102/107 queues, and analyzes Bulk Engine 1 & 2 route yields.
 *   --mode enrich_146     : Enriches the 146 existing eBay NEEDS_EVIDENCE parts from GHS, dealer, GTIN,
 *                           supersession, and search caches; prepares Render Shell bulk-getItem batch.
 *   --mode live_ebay      : Runs resumable eBay activation on authorized Render/live env via
 *                           EbayBrowseApiClient & EbayResumablePartSearch; fails closed locally.
 *   --mode high_yield     : Runs paused-waste high-yield bulk verification across:
 *                             (A) 17 open NEEDS_EVIDENCE alternatives (Amazon NL/DE)
 *                             (B) 146 eBay NE parts + 40 MS 362 GSC parts exact-title lookup
 *                             (C) Bounded high-yield series/categories (chains/bars/tools/oils/belts)
 *   --mode report         : Computes ALL Section 6 public buyability routes + Section 8 KPIs into
 *                           output/phase108/PHASE108_ACTIVATION.json & PHASE108_REPORT.md.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayLiveRecoveryRunner, loadLightweightEnrichmentMap } from '../src/affiliate/EbayLiveRecoveryRunner.js';
import { ContainerMemoryGuard, MEMORY_GUARD_STATUS } from '../src/affiliate/ContainerMemoryGuard.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { normalizePartNumber } from '../src/seo/KeywordIntelligence.js';
import { checkAffiliateConsistency } from './check_affiliate_consistency.mjs';
import {
  PROTECTED_PINNED_SLOTS,
  STRONG_MULTIPACK_RE,
  extractAllRaw11DigitMpns,
  loadUnifiedWorkspaceCaches,
  buildNormalizedCrossReferenceIndex,
  buildInvertedProductIndex,
  inspectApiIntegrationReadiness,
  adjudicateAmazonCandidate,
  processAllZeroLinkCatalogParts,
  computeScalabilityMetrics,
  scrubGeoSafe
} from '../src/affiliate/BulkMatchingEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT108 = path.join(ROOT, 'output', 'phase108');
const BATCHES_DIR = path.join(OUT108, 'batches');
const REGISTRY_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
const EBAY_PATH = path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json');
fs.mkdirSync(BATCHES_DIR, { recursive: true });

const norm = p => PartNormalizer.normalizePartNumber(p);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const modelKey = s => String(s || '').toLowerCase().replace(/^stihl[_\s-]+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function argVal(flag, def = null) {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}

const readJson = (p, fb = null) => {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fb; }
};
const writeJsonAtomic = (file, value, indent = 2) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, indent).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, file);
};

function isBlockedPage(status, title, body) {
  if (status === 503 || status === 429) return true;
  return /Type the characters you see|Enter the characters you see|Typ de tekens|Geef de tekens|Geben Sie die Zeichen|Robot Check|Automated access|captcha|validateCaptcha|Doorgaan met winkelen|Weiter shoppen|Continue shopping/i.test(`${title} ${String(body || '').slice(0, 750)}`);
}

async function initMarketplaceSession(page, marketplace) {
  await page.goto(`https://www.${marketplace}/`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  await sleep(marketplace === 'amazon.nl' ? 1100 : 850);
  await page.locator('#sp-cc-accept').click().catch(() => {});
  await sleep(300);
}

async function evaluateSearchPageSafe(page, url, mkt, cardLimit = 48) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
    await page.waitForSelector('div[data-component-type="s-search-result"], form[action*=validateCaptcha]', { timeout: 5000 }).catch(() => {});
    await sleep(mkt === 'amazon.nl' ? 850 : 650);
    const status = resp ? resp.status() : 200;
    try {
      const info = await page.evaluate(limit => ({
        title: document.title || '',
        bodyStart: (document.body.innerText || '').slice(0, 750),
        cards: [...document.querySelectorAll('div[data-component-type="s-search-result"]')].slice(0, limit).map(card => {
          const text = (card.innerText || '').replace(/\s+/g, ' ');
          const href = card.querySelector('a[href*="/dp/"]')?.getAttribute('href') || '';
          const asinFromHref = (href.match(/\/dp\/([A-Z0-9]{10})/) || [])[1] || null;
          return {
            asin: card.getAttribute('data-asin') || asinFromHref,
            title: ((card.querySelector('h2')?.innerText) || '').replace(/\s+/g, ' ').slice(0, 220),
            sponsored: /Gesponsord|Sponsored|Gesponsert/i.test(text)
          };
        }).filter(c => c.asin)
      }), cardLimit);
      return { status, info };
    } catch (err) {
      if (attempt === 1) return { status: 200, info: { title: '', bodyStart: String(err), cards: [] } };
      await sleep(750);
    }
  }
  return { status: 200, info: { title: '', bodyStart: '', cards: [] } };
}

async function loadCatalogContext() {
  const catDoc = readJson(path.join(ROOT, 'data/parts_catalog.json'), { parts: [] });
  const catArr = Array.isArray(catDoc) ? catDoc : (catDoc.parts || []);
  const catalogNames = new Map();
  const catalogSet = new Set();
  for (const p of catArr) {
    const pn = norm(p.part_number);
    if (!pn || !/^\d{11}$/.test(pn)) continue;
    catalogSet.add(pn);
    catalogNames.set(pn, p.part_name || '');
  }

  const stihlDb = readJson(path.join(ROOT, 'data/stihl_database.json'), { models: [] });
  const p104b = readJson(path.join(ROOT, 'reports/phase104b_gsc_analysis.json'), { priority_model_coverage: [] });
  const gscWeights = new Map();
  const priorityModelNames = [];
  for (const row of (p104b.priority_model_coverage || [])) {
    const k = modelKey(row.model);
    const tierBonus = row.tier === 'P1' ? 450 : (row.tier === 'P2' ? 280 : 160);
    gscWeights.set(k, tierBonus + Number(row.impressions || 0) + Number(row.query_count || 0) * 6);
    if (k === 'ms_200') gscWeights.set('020', gscWeights.get(k));
    priorityModelNames.push({ model: row.model, key: k, tier: row.tier || 'P2' });
  }

  const modelNameByFid = new Map();
  for (const m of (stihlDb.models || [])) {
    modelNameByFid.set(modelKey(m.slug || m.id), m.model_name);
    modelNameByFid.set(modelKey(m.id), m.model_name);
  }

  const db = new Database(path.join(ROOT, 'data/stihl_database.db'), { readonly: true });
  const fitRows = db.prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments').all();
  db.close();

  const partModelsMap = new Map();
  const modelPartsMap = new Map();
  for (const f of fitRows) {
    const pn = norm(f.part_number);
    if (!pn || !catalogSet.has(pn)) continue;
    const mid = modelKey(f.canonical_model_id);
    if (!modelPartsMap.has(mid)) modelPartsMap.set(mid, new Set());
    modelPartsMap.get(mid).add(pn);
    const mName = modelNameByFid.get(mid);
    if (mName) {
      if (!partModelsMap.has(pn)) partModelsMap.set(pn, new Set());
      partModelsMap.get(pn).add(mName);
    }
  }

  return { catArr, stihlDb, catalogSet, catalogNames, partModelsMap, modelPartsMap, gscWeights, priorityModelNames };
}

function loadEbayGtins(ebayStore) {
  const gtinByPart = new Map();
  for (const o of (ebayStore.offers || [])) {
    if (o.status !== 'ACTIVE') continue;
    const pn = norm(o.part_number);
    const g = String(o.gtin || '').replace(/\D/g, '');
    if (pn && g && validateGtin(g).valid) {
      if (!gtinByPart.has(pn)) gtinByPart.set(pn, new Set());
      gtinByPart.get(pn).add(g);
    }
  }
  return gtinByPart;
}

function computeGscModelCoverage(priorityModelNames, modelPartsMap, activeCombinedSet) {
  let coveredModels = 0;
  let totalFitmentParts = 0;
  let coveredFitmentParts = 0;
  for (const pm of priorityModelNames) {
    const parts = modelPartsMap.get(pm.key) || new Set();
    let cov = 0;
    for (const pn of parts) {
      if (activeCombinedSet.has(pn)) cov++;
    }
    if (cov > 0) coveredModels++;
    totalFitmentParts += parts.size;
    coveredFitmentParts += cov;
  }
  return {
    priority_models_total: priorityModelNames.length,
    priority_models_with_offer: coveredModels,
    priority_fitment_parts_total: totalFitmentParts,
    priority_fitment_parts_covered: coveredFitmentParts,
    priority_fitment_coverage_pct: totalFitmentParts > 0 ? Number(((coveredFitmentParts / totalFitmentParts) * 100).toFixed(2)) : 0
  };
}

/**
 * Reuses exact Phase 107/107B PartCatalogResolver + configuration/variant views
 * to measure public buyability without inventing any model record or fitment.
 */
async function measurePublicBuyabilityRoutes(ctx, registryDoc, ebayStore) {
  const fitDoc = readJson(path.join(ROOT, 'data/model_part_fitments.json'), { shard_files: [] });
  const fitments = [];
  for (const shard of (fitDoc.shard_files || [])) {
    const text = zlib.gunzipSync(fs.readFileSync(path.join(ROOT, 'data', shard))).toString('utf8');
    for (const line of text.split('\n')) {
      if (line.trim()) fitments.push(JSON.parse(line));
    }
  }
  const database = {
    ...ctx.stihlDb,
    parts: ctx.catArr,
    parts_model_configurations: readJson(path.join(ROOT, 'data/parts_model_configurations.json'), { configurations: [] }).configurations,
    model_part_fitments: fitments
  };
  const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
  const activationEnabled = process.env.AMAZON_DIRECT_ASIN_ENABLED !== 'false';
  const amReg = new VerifiedOfferRegistry({ productionActivationAllowed: activationEnabled });
  amReg.importRegistry(registryDoc);

  const activeAm = new Set();
  for (const o of (registryDoc.offers || [])) {
    const pn = normalizePartNumber(o.part_number);
    if (pn && amReg.getActiveOffers(pn).length > 0) activeAm.add(pn);
  }
  const activeEb = new Set(
    (ebayStore.offers || [])
      .filter(o => o.status === 'ACTIVE')
      .map(o => normalizePartNumber(o.part_number))
      .filter(Boolean)
  );
  const activeAll = new Set([...activeAm, ...activeEb]);

  const linkedUnion = new Set();
  const canonicalUnion = new Set();
  const collect = (sections, target) => {
    for (const sec of sections) {
      for (const p of (sec.parts || [])) {
        const pn = normalizePartNumber(p.part_number);
        if (pn) target.add(pn);
      }
    }
  };
  const publicModels = database.models.filter(m => m.category_slug);
  for (const m of publicModels) {
    const configs = PartCatalogResolver.getConfigurationsForModel(m, database);
    let secs = PartCatalogResolver.getSectionsForModel(m, null, null, database);
    if (secs.length === 0 && configs.length > 0) {
      secs = PartCatalogResolver.getSectionsForModel(m, null, configs[0].configuration_key, database);
    }
    collect(secs, canonicalUnion);
    collect(secs, linkedUnion);
    for (const cfg of configs) {
      collect(PartCatalogResolver.getSectionsForModel(m, null, cfg.configuration_key, database), linkedUnion);
    }
    for (const v of PartCatalogResolver.getVerifiedVariantsForModel(m, database)) {
      collect(PartCatalogResolver.getSectionsForModel(m, v.variant_key, null, database), linkedUnion);
    }
  }

  const reachableCanonical = [...activeAll].filter(p => canonicalUnion.has(p));
  const reachableLinked = [...activeAll].filter(p => linkedUnion.has(p));
  const unreachable = [...activeAll].filter(p => !linkedUnion.has(p));
  return {
    active_parts_total: activeAll.size,
    public_parts_canonical: canonicalUnion.size,
    public_parts_including_linked_tabs: linkedUnion.size,
    reachable_canonical_count: reachableCanonical.length,
    reachable_including_linked_tabs_count: reachableLinked.length,
    unreachable_active_parts_count: unreachable.length,
    reachable_set: new Set(reachableLinked),
    unreachable_sample: unreachable.slice(0, 30)
  };
}

function syncRegistryMetrics(registry) {
  const activeAll = registry.offers.filter(o => o.status === 'ACTIVE');
  const nl = activeAll.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length;
  const de = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const uniqueSet = new Set(activeAll.map(o => norm(o.part_number)));
  registry.phase = '108';
  registry.generated_at = new Date().toISOString();
  registry.policy = {
    ...registry.policy,
    pilot_name: 'Phase 108 eBay Recovery & High-Yield Affiliate Activation',
    production_activation_allowed: true,
    pilot_activated_parts: [...uniqueSet].sort(),
    max_active_offers_allowed: null,
    max_active_offers_per_marketplace: { 'amazon.nl': null, 'amazon.de': null }
  };
  registry.metrics = {
    total_registered: registry.offers.length,
    staged: registry.offers.filter(o => o.status === 'STAGED').length,
    verified: registry.offers.filter(o => o.status === 'VERIFIED').length,
    active: activeAll.length,
    active_nl: nl,
    active_de: de,
    active_unique_parts: uniqueSet.size,
    parts_with_amazon_offer: uniqueSet.size,
    suspended: registry.offers.filter(o => o.status === 'SUSPENDED').length,
    research_required: registry.offers.filter(o => o.status === 'RESEARCH_REQUIRED').length
  };
  return { active: activeAll.length, nl, de, unique: uniqueSet.size };
}

function loadOwnTelemetry() {
  return readJson(path.join(OUT108, 'telemetry.json'), {
    started_at: new Date().toISOString(),
    baseline: null,
    external_requests_total: 0,
    searches_completed: 0,
    dp_checks_completed: 0,
    elapsed_ms_total: 0,
    by_source: {},
    blocked_routes: {}
  });
}

function bumpSourceStats(tel, sourceKey, field, delta = 1) {
  if (!tel.by_source[sourceKey]) {
    tel.by_source[sourceKey] = { searches: 0, dp_checks: 0, offers_activated: 0, first_links: 0 };
  }
  tel.by_source[sourceKey][field] = (tel.by_source[sourceKey][field] || 0) + delta;
}

function applyPromotions(registry, records, { sourceKey, tel, preCombinedSet, preAmPartsSet }) {
  const existingBySlot = new Set(registry.offers.filter(o => o.status === 'ACTIVE').map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));
  const existingByAsin = new Map(registry.offers.filter(o => o.status === 'ACTIVE').map(o => [`${o.marketplace || 'amazon.nl'}|${o.asin}`, norm(o.part_number)]));
  const added = [];

  for (const rec of records) {
    const cleanRec = { ...rec };
    delete cleanRec._meta;
    const pn = norm(cleanRec.part_number);
    const mkt = cleanRec.marketplace || 'amazon.nl';
    const slot = `${pn}|${mkt}`;
    const asinKey = `${mkt}|${cleanRec.asin}`;
    if (existingBySlot.has(slot) || PROTECTED_PINNED_SLOTS.has(slot)) continue;
    const owner = existingByAsin.get(asinKey);
    if (owner && owner !== pn) continue;

    const prevIdx = registry.offers.findIndex(o => norm(o.part_number) === pn && (o.marketplace || 'amazon.nl') === mkt && o.asin !== cleanRec.asin && (o.status === 'SUSPENDED' || o.status === 'RESEARCH_REQUIRED'));
    if (prevIdx >= 0) {
      const prev = registry.offers[prevIdx];
      if (prev.status === 'SUSPENDED' && !prev.superseded_by_asin) {
        cleanRec.supersedes_asin = prev.asin;
        prev.superseded_by_asin = cleanRec.asin;
        prev.superseded_at = cleanRec.updated_at;
        prev.updated_at = cleanRec.updated_at;
      }
    }

    const exIdx = registry.offers.findIndex(o => norm(o.part_number) === pn && (o.marketplace || 'amazon.nl') === mkt && o.asin === cleanRec.asin);
    if (exIdx >= 0) registry.offers[exIdx] = cleanRec;
    else registry.offers.push(cleanRec);

    existingBySlot.add(slot);
    existingByAsin.set(asinKey, pn);
    const isFirstEver = !preCombinedSet.has(pn);
    const isNewAmazon = !preAmPartsSet.has(pn);
    preCombinedSet.add(pn);
    preAmPartsSet.add(pn);

    bumpSourceStats(tel, sourceKey, 'offers_activated', 1);
    if (isFirstEver) bumpSourceStats(tel, sourceKey, 'first_links', 1);
    added.push({
      part_number: pn,
      part_name: cleanRec.part_name,
      marketplace: mkt,
      asin: cleanRec.asin,
      brand: cleanRec.brand,
      classification: cleanRec.oem_brand_classification,
      source: sourceKey,
      is_first_ever_purchase_link: isFirstEver,
      is_new_amazon_part: isNewAmazon
    });
  }
  return added;
}

async function fetchAndVerifyDpTasks(browserCtx, mkt, dpTasks, ownChecks, ownChecksPath, mergedChecksMap, tel, sourceKey, { allowRecheck = false } = {}) {
  const pending = dpTasks.filter(t => allowRecheck ? !ownChecks[t.asin] : (!ownChecks[t.asin] && !mergedChecksMap.get(t.asin)));
  console.log(`[${mkt}] /dp/ pending=${pending.length}/${dpTasks.length}`);
  if (pending.length === 0) return { processed: 0, rateLimited: false };

  const page = await browserCtx.newPage();
  await initMarketplaceSession(page, mkt);
  let processed = 0;
  let rateLimited = false;

  for (const task of pending) {
    const asin = task.asin;
    try {
      const resp = await page.goto(`https://www.${mkt}/dp/${asin}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector('#productTitle, #title span, #availability, form[action*=validateCaptcha]', { timeout: 6000 }).catch(() => {});
      await sleep(mkt === 'amazon.nl' ? 850 : 650);
      const status = resp ? resp.status() : 200;
      const data = await page.evaluate(() => {
        const textOf = el => (el ? el.innerText.replace(/\s+/g, ' ').trim() : '');
        const delivTexts = [
          textOf(document.querySelector('#mir-layout-DELIVERY_BLOCK')),
          textOf(document.querySelector('#deliveryBlockMessage')),
          textOf(document.querySelector('#contextualIngressPtLabel_deliveryShortLine'))
        ].filter(Boolean);
        const sellerTexts = [
          textOf(document.querySelector('#merchant-info')),
          textOf(document.querySelector('#sellerProfileTriggerId')),
          textOf(document.querySelector('#fulfillerInfoFeature_feature_div'))
        ].filter(Boolean);
        const bullets = [...document.querySelectorAll('#feature-bullets li')].map(el => el.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean);
        const specRows = [
          ...document.querySelectorAll('#productDetails_techSpec_section_1 tr'),
          ...document.querySelectorAll('#productDetails_techSpec_section_2 tr'),
          ...document.querySelectorAll('#productDetails_detailBullets_sections1 tr'),
          ...document.querySelectorAll('#productOverview_feature_div tr'),
          ...document.querySelectorAll('.prodDetTable tr'),
          ...document.querySelectorAll('#technicalSpecifications_section_1 tr'),
          ...document.querySelectorAll('#detailBullets_feature_div li')
        ].map(el => el.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 55);
        const techSpecs = specRows.join(' | ').slice(0, 2600);
        const descRaw = [textOf(document.querySelector('#productDescription')), textOf(document.querySelector('#aplus'))].filter(Boolean).join(' ');
        const description = [techSpecs, descRaw].filter(Boolean).join(' | ').slice(0, 4200);
        const price = !!(document.querySelector('.a-price .a-offscreen') || document.querySelector('#corePrice_feature_div .a-price'));
        const addCart = !!(document.querySelector('#add-to-cart-button') || document.querySelector('[id*=add-to-cart]'));
        const glowLoc = textOf(document.querySelector('#glow-ingress-line2'));
        return {
          pageTitle: document.title || '',
          bodyHead: (document.body.innerText || '').slice(0, 750),
          title: textOf(document.querySelector('#productTitle') || document.querySelector('#title span') || document.querySelector('h1#title') || document.querySelector('#btAsinTitle')),
          byline: textOf(document.querySelector('#bylineInfo')),
          avail: textOf(document.querySelector('#availability')),
          glowLoc,
          deliveryBlock: delivTexts.join(' | ').slice(0, 350),
          delivery: delivTexts.map(s => s.slice(0, 180)),
          seller: sellerTexts.map(s => s.slice(0, 180)),
          bullets,
          techSpecs,
          description,
          hasPrice: price,
          hasAddCart: addCart,
          cannotShipNl: /kan niet worden bezorgd|cannot be shipped|nicht.*Niederlande.*geliefert|nicht an die ausgewählte/i.test(`${delivTexts.join(' ')} ${textOf(document.querySelector('#availability'))}`)
        };
      });

      tel.external_requests_total++;
      tel.dp_checks_completed++;
      bumpSourceStats(tel, task.source || sourceKey, 'dp_checks', 1);

      if (isBlockedPage(status, data.pageTitle, data.bodyHead)) {
        rateLimited = true;
        console.log(`[${mkt}] Bot gate (${status}) at /dp/${asin}; stopping cleanly.`);
        tel.blocked_routes[mkt] = { stage: 'dp_check', asin, status, at: new Date().toISOString() };
        break;
      }

      const isDead = /Page Not Found|Pagina niet gevonden|Seite wurde nicht gefunden/i.test(data.pageTitle);
      const rec = {
        asin,
        marketplace: mkt,
        http_status: status,
        checked_at: new Date().toISOString(),
        listed: !!data.title && !isDead,
        isDead,
        pageTitle: scrubGeoSafe(data.pageTitle),
        title: scrubGeoSafe(data.title),
        byline: scrubGeoSafe(data.byline),
        avail: scrubGeoSafe(data.avail),
        glowLoc: scrubGeoSafe(data.glowLoc),
        deliveryBlock: scrubGeoSafe(data.deliveryBlock),
        delivery: data.delivery.map(scrubGeoSafe),
        seller: data.seller.map(scrubGeoSafe),
        bullets: data.bullets.map(scrubGeoSafe),
        techSpecs: scrubGeoSafe(data.techSpecs || ''),
        description: scrubGeoSafe(data.description || ''),
        hasPrice: data.hasPrice,
        hasAddCart: data.hasAddCart,
        cannotShipNl: data.cannotShipNl
      };
      ownChecks[asin] = rec;
      mergedChecksMap.set(asin, rec);
      processed++;
      if (processed % 15 === 0) {
        writeJsonAtomic(ownChecksPath, ownChecks, 1);
        console.log(`[${mkt}] /dp/ progress: ${processed}/${pending.length}`);
      }
      await sleep(mkt === 'amazon.nl' ? 850 : 650);
    } catch (err) {
      ownChecks[asin] = { asin, marketplace: mkt, error: String(err).slice(0, 140), checked_at: new Date().toISOString(), listed: false };
    }
  }
  writeJsonAtomic(ownChecksPath, ownChecks, 1);
  await page.close();
  return { processed, rateLimited };
}

function adjudicateBatchAndPersist({ tasks, caches, ctx, ebayGtins, crossRefIndex, registry, tel, preCombinedSet, preAmPartsSet }) {
  const activeAfterFetch = registry.offers.filter(o => o.status === 'ACTIVE');
  const activeBySlot = new Set(activeAfterFetch.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));
  const activeByAsinMkt = new Map(activeAfterFetch.map(o => [`${o.marketplace || 'amazon.nl'}|${o.asin}`, norm(o.part_number)]));
  const usedKs = new Set(registry.offers.map(o => o.kill_switch_id).filter(Boolean));
  const allAdded = [];
  const rejectedReasons = {};

  for (const t of tasks) {
    const pn = t.part_number;
    const mkt = t.mkt;
    if (activeBySlot.has(`${pn}|${mkt}`)) continue;
    const ck = caches.amazonChecks[mkt].get(t.asin);
    if (!ck) continue;
    const adj = adjudicateAmazonCandidate({
      pn, mkt, asin: t.asin, check: ck,
      catalogSet: ctx.catalogSet, catalogNames: ctx.catalogNames, partModelsMap: ctx.partModelsMap,
      ebayGtins, crossRefIndex,
      dealerRec: caches.dealerMerged[pn] || null, archiveDossier: caches.archiveDossiers[pn] || null,
      usedKillSwitches: usedKs, activeByAsinMkt,
      statusPrefix: `Phase 108: High-Yield (${t.source || 'Bulk'})`,
      killSwitchPrefix: 'KILL-P108B'
    });
    if (adj.ok) {
      activeBySlot.add(`${pn}|${mkt}`);
      activeByAsinMkt.set(`${mkt}|${t.asin}`, pn);
      usedKs.add(adj.record.kill_switch_id);
      const added = applyPromotions(registry, [adj.record], {
        sourceKey: t.source || `phase108_${mkt}`,
        tel, preCombinedSet, preAmPartsSet
      });
      allAdded.push(...added);
    } else {
      const k = String(adj.reason).split(':')[0];
      rejectedReasons[k] = (rejectedReasons[k] || 0) + 1;
    }
  }

  if (allAdded.length > 0) {
    const prevAll = readJson(path.join(OUT108, 'phase108_activations.json'), []);
    writeJsonAtomic(path.join(OUT108, 'phase108_activations.json'), [...prevAll, ...allAdded], 2);
  }
  return { added: allAdded, rejectedReasons };
}

function buildDiagnostics(registry, ebayStore, ctx, caches, tel, preCombinedSet) {
  const api = inspectApiIntegrationReadiness();
  const q50 = readJson(path.join(ROOT, 'output/phase107/batches/queue_50.json'), { parts: [] });
  const q102 = readJson(path.join(ROOT, 'output/phase102/PHASE102_QUEUE.json'), { groups: {} });
  const p102Quota = readJson(path.join(ROOT, 'output/phase102/PHASE102_EBAY_QUOTA.json'), null);
  const p107Op = readJson(path.join(ROOT, 'reports/phase107_operational_status.json'), {});
  const p105Act = readJson(path.join(ROOT, 'output/phase105_bulk/PHASE105_BULK_ACTIVATION.json'), {});
  const p106Act = readJson(path.join(ROOT, 'output/phase106_bulk/PHASE106_BULK_ACTIVATION.json'), {});

  // Deduplicate pending batches against current combined active parts
  const q50Pending = (q50.parts || []).filter(x => !preCombinedSet.has(norm(x.part_number)));
  const q59List = q102.groups?.queue_59_resume?.pending_parts || [];
  const q59Pending = q59List.filter(p => !preCombinedSet.has(norm(p)));

  writeJsonAtomic(path.join(BATCHES_DIR, 'queue_50_render.json'), {
    batch_id: 'queue_50_render',
    generated_at: new Date().toISOString(),
    source_batch: 'output/phase107/batches/queue_50.json',
    deduplicated_skipped_count: (q50.parts || []).length - q50Pending.length,
    parts: q50Pending
  }, 2);

  // Summarize Bulk Engine 1 & 2 route efficiencies (to justify paused vs prioritized routes)
  const routeYields = [];
  for (const [label, doc] of [['BulkEngine1_Phase105', p105Act], ['BulkEngine2_Phase106', p106Act]]) {
    for (const [src, st] of Object.entries(doc?.scalability?.by_source || {})) {
      const req = (st.searches || 0) + (st.dp_checks || 0);
      const fl = st.first_links || 0;
      routeYields.push({
        engine: label,
        route: src,
        searches: st.searches || 0,
        dp_checks: st.dp_checks || 0,
        requests: req,
        first_links: fl,
        per_100_req: req > 0 ? Number(((fl / req) * 100).toFixed(2)) : (fl > 0 ? 'INF_ZERO_REQ' : 0),
        decision: req === 0 && fl > 0 ? 'KEEP_0REQ_PRIORITY' : (fl / Math.max(1, req) >= 0.05 ? 'PRIORITIZE' : 'PAUSE_LOW_YIELD')
      });
    }
  }

  const diag = {
    checked_at: new Date().toISOString(),
    local_env: {
      EBAY_CLIENT_ID_present: Boolean(process.env.EBAY_CLIENT_ID?.trim()),
      EBAY_CLIENT_SECRET_present: Boolean(process.env.EBAY_CLIENT_SECRET?.trim()),
      EBAY_EPN_CAMPAIGN_ID_valid: process.env.EBAY_EPN_CAMPAIGN_ID === '5339245312',
      RENDER_API_KEY_present: Boolean(process.env.RENDER_API_KEY?.trim()),
      dotenv_present: fs.existsSync(path.join(ROOT, '.env')),
      local_ebay_ready: api.ebay_browse_api.ready,
      local_blocker: api.ebay_browse_api.ready ? null : 'BLOCKED_NO_LOCAL_CREDENTIALS'
    },
    render_production_evidence: {
      source: 'PHASE107_PUBLIC_COVERAGE_EBAY_ACTIVATION_REPORT.md + reports/phase107_operational_status.json',
      production_oauth: p107Op?.ebay?.production?.production_oauth || 'SUCCESS',
      production_browse_api: p107Op?.ebay?.production?.production_browse_api || 'SUCCESS',
      campaign_id: 5339245312,
      persistent_disk_mount: '/var/data',
      remaining_quota_local_visibility: 'NOT_MEASURED_FROM_WORKSPACE',
      last_recorded_browse_quota_snapshot: p102Quota?.search_quota || null,
      exact_render_shell_commands: [
        'cd /opt/render/project/src && node scripts/phase100_ebay_activation.mjs --input output/phase108/batches/queue_50_render.json --batch-id queue_50_render --out-dir /var/data/phase108 --live',
        'cd /opt/render/project/src && node scripts/phase108_ebay_recovery_run.mjs --mode live_ebay --input output/phase108/batches/ebay_ne_146_render.json --out-dir /var/data/phase108'
      ]
    },
    pending_batches_dedup: {
      phase107_queue_50_total: (q50.parts || []).length,
      phase107_queue_50_still_open: q50Pending.length,
      phase102_queue_59_resume_total: q59List.length,
      phase102_queue_59_resume_still_open: q59Pending.length,
      note: 'Alle 10 onderdelen uit phase102 queue_59_resume hebben inmiddels een directe Amazon-kooplink en worden overgeslagen om eBay API-quotum te sparen.'
    },
    bulk_engine_route_analysis: routeYields
  };
  writeJsonAtomic(path.join(OUT108, 'ebay_production_diagnosis.json'), diag, 2);
  return diag;
}

function enrich146Candidates({ caches, crossRefIndex, ctx, ebayGtins, registry, ebayStore, preCombinedSet }) {
  const p106Led = readJson(path.join(ROOT, 'output/phase106_bulk/bulk_ledger_14979.json'), {});
  const itemsByPart = new Map();
  for (const doc of caches.ebayActivationDocs) {
    for (const ne of (doc.needs_evidence_offers || [])) {
      const pn = norm(ne.part_number);
      if (!pn) continue;
      if (!itemsByPart.has(pn)) itemsByPart.set(pn, []);
      const arr = itemsByPart.get(pn);
      if (!arr.some(x => x.item_id === ne.item_id && x.marketplace === ne.marketplace)) {
        arr.push(ne);
      }
    }
  }

  const enriched = [];
  let ghsBacked = 0, dealerBacked = 0, gtinBacked = 0, shippingConfirmed = 0;
  for (const [pn, row] of Object.entries(p106Led)) {
    if (row.evidence_status !== 'NEEDS_EVIDENCE_EBAY_CACHE') continue;
    if (preCombinedSet.has(pn)) continue;
    const xref = crossRefIndex.byPart.get(pn);
    const neItems = itemsByPart.get(pn) || [];
    const hasGhs = Boolean(xref?.ghs_source_url);
    const hasDealer = Boolean(xref?.dealer_source_url);
    const gtins = [...new Set([...(ebayGtins.get(pn) || []), ...(xref?.gtins || []), ...neItems.map(i => i.gtin).filter(g => g && validateGtin(String(g).replace(/\D/g, '')).valid)])];
    const hasShip = neItems.some(i => i.shipping_to_nl_confirmed || i.shipping_to_nl_status === 'SHIPS_TO_NL_CONFIRMED');
    if (hasGhs) ghsBacked++;
    if (hasDealer) dealerBacked++;
    if (gtins.length > 0) gtinBacked++;
    if (hasShip) shippingConfirmed++;

    const status = hasShip && (gtins.length > 0 || neItems.some(i => i.mpn && norm(i.mpn) === pn))
      ? 'READY_FOR_REVERIFY'
      : 'NEEDS_EVIDENCE';

    enriched.push({
      part_number: pn,
      part_name: ctx.catalogNames.get(pn) || '',
      models: [...(ctx.partModelsMap.get(pn) || [])].slice(0, 8),
      status,
      blocking_gap: hasShip ? 'STRUCTURED_MPN_OR_GTIN' : 'GET_ITEM_ASPECTS_AND_NL_SHIPPING_REQUIRED',
      independent_evidence: {
        ghs_source_url: xref?.ghs_source_url || null,
        dealer_source_url: xref?.dealer_source_url || null,
        validated_gtins: gtins
      },
      ebay_items: neItems.slice(0, 6).map(i => ({
        item_id: i.item_id,
        marketplace: i.marketplace,
        title: i.title || '',
        blocker: i.first_blocking_step || i.match_type || 'TITLE_ONLY_NEEDS_EVIDENCE'
      }))
    });
  }

  const outDoc = {
    generated_at: new Date().toISOString(),
    total_candidates: enriched.length,
    summary: {
      still_zero_link: enriched.length,
      with_ghs_source: ghsBacked,
      with_dealer_source: dealerBacked,
      with_validated_gtin: gtinBacked,
      with_nl_shipping_confirmed: shippingConfirmed,
      promoted_without_api: 0,
      remaining_needs_evidence: enriched.length,
      rejected_conflict: 0
    },
    candidates: enriched
  };
  writeJsonAtomic(path.join(OUT108, 'enriched_ebay_146_candidates.json'), outDoc, 2);
  writeJsonAtomic(path.join(BATCHES_DIR, 'ebay_ne_146_render.json'), {
    batch_id: 'ebay_ne_146_render',
    generated_at: new Date().toISOString(),
    parts: enriched.map(c => ({
      part_number: c.part_number,
      part_name: c.part_name,
      models: c.models,
      candidate_item_ids: c.ebay_items.map(x => ({ item_id: x.item_id, marketplace: x.marketplace }))
    }))
  }, 2);
  return outDoc;
}

async function buildReport(registry, ebayStore, ctx, caches, tel) {
  const activeAll = registry.offers.filter(o => o.status === 'ACTIVE');
  const afterNl = activeAll.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length;
  const afterDe = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const afterAmParts = new Set(activeAll.map(o => norm(o.part_number)));
  const ebActive = (ebayStore.offers || []).filter(o => o.status === 'ACTIVE');
  const ebNl = ebActive.filter(o => o.marketplace === 'EBAY_NL').length;
  const ebDe = ebActive.filter(o => o.marketplace === 'EBAY_DE').length;
  const ebParts = new Set(ebActive.map(o => norm(o.part_number)));
  const afterComb = new Set([...afterAmParts, ...ebParts]);

  const base = tel.baseline || {
    amazon_nl: 1613, amazon_de: 1821, amazon_active_total: 3434, amazon_unique_parts: 2161,
    ebay_active: 7894, ebay_nl: 5619, ebay_de: 2275, ebay_unique_parts: 1794,
    combined_unique_parts: 3542, zero_link_parts: 14938,
    gsc_priority_coverage: computeGscModelCoverage(ctx.priorityModelNames, ctx.modelPartsMap, afterComb)
  };

  const p108AmOffers = activeAll.filter(o => /^Phase 108:/.test(o.status_reason || ''));
  const allActs = readJson(path.join(OUT108, 'phase108_activations.json'), []);
  const diag = readJson(path.join(OUT108, 'ebay_production_diagnosis.json'), {});
  const enrichDoc = readJson(path.join(OUT108, 'enriched_ebay_146_candidates.json'), {});
  const firstLinksGained = afterComb.size - base.combined_unique_parts;
  const gscAfter = computeGscModelCoverage(ctx.priorityModelNames, ctx.modelPartsMap, afterComb);

  // Measure live public buyability routes using exact Phase 107B PartCatalogResolver logic
  const pubAfter = await measurePublicBuyabilityRoutes(ctx, registry, ebayStore);
  const p108PartSet = new Set(p108AmOffers.map(o => norm(o.part_number)));
  let newActiveWithPublicRoute = 0;
  let newActiveWithoutPublicRoute = 0;
  for (const pn of p108PartSet) {
    if (pubAfter.reachable_set.has(pn)) newActiveWithPublicRoute++;
    else newActiveWithoutPublicRoute++;
  }
  const baseReachableRef = base.public_reachable_active_parts ?? (pubAfter.reachable_including_linked_tabs_count - newActiveWithPublicRoute);
  const recoveredExistingRoutes = Math.max(0, (pubAfter.reachable_including_linked_tabs_count - baseReachableRef) - newActiveWithPublicRoute);

  const apiStatus = inspectApiIntegrationReadiness();
  const scalability = computeScalabilityMetrics({
    partsProcessedCount: base.zero_link_parts,
    firstLinksGained,
    newOffersTotal: p108AmOffers.length,
    zeroRequestFirstLinks: allActs.filter(a => a.is_first_ever_purchase_link && /zero_req|cache_recheck/i.test(a.source)).length,
    zeroRequestOffers: allActs.filter(a => /zero_req|cache_recheck/i.test(a.source)).length,
    externalRequestsTotal: tel.external_requests_total || 0,
    durationMs: tel.elapsed_ms_total || 60000,
    bySource: tel.by_source || {},
    apiUsage: {
      ebay_browse_calls: 0,
      amazon_creators_calls: 0,
      playwright_search_requests: tel.searches_completed || 0,
      playwright_dp_requests: tel.dp_checks_completed || 0,
      total_external_requests: tel.external_requests_total || 0,
      api_readiness: apiStatus
    },
    remainingBottlenecks: [
      'eBay Browse API OAuth credentials (EBAY_CLIENT_ID / EBAY_CLIENT_SECRET / EBAY_EPN_CAMPAIGN_ID) & Render Shell / API zijn vanuit deze lokale Windows-omgeving ontoegankelijk (BLOCKED_NO_LOCAL_CREDENTIALS).',
      'De overige 146 eBay NEEDS_EVIDENCE-kandidaten (en 40 GSC ms_362 queue_50-onderdelen zonder directe link elders) staan gededupliceerd klaar in output/phase108/batches/ voor directe uitvoering in Render Shell.'
    ]
  });

  const kpis = {
    '1_new_active_ebay_nl': 0,
    '2_new_active_ebay_de': 0,
    '3_new_active_amazon': { total: p108AmOffers.length, amazon_nl: afterNl - base.amazon_nl, amazon_de: afterDe - base.amazon_de },
    '4_new_first_buy_links_combined': firstLinksGained,
    '5_public_buyability': {
      before_reachable_active: baseReachableRef,
      after_reachable_active: pubAfter.reachable_including_linked_tabs_count,
      new_active_with_public_route: newActiveWithPublicRoute,
      recovered_existing_active_routes: recoveredExistingRoutes,
      new_active_without_public_route: newActiveWithoutPublicRoute,
      unreachable_active_total_after: pubAfter.unreachable_active_parts_count
    },
    '6_needs_evidence_to_active': allActs.length,
    '7_ebay_batches_executed_vs_remaining': {
      executed_batches: 0,
      prepared_deduplicated_batches: ['output/phase108/batches/queue_50_render.json', 'output/phase108/batches/ebay_ne_146_render.json'],
      queue_50_remaining_zero_link: diag?.pending_batches_dedup?.phase107_queue_50_still_open ?? 40,
      phase102_queue_59_deduplicated_already_covered: diag?.pending_batches_dedup?.phase102_queue_59_resume_total ?? 10
    },
    '8_api_quota_and_usage': {
      ebay_browse_api_calls: 0,
      ebay_quota_visibility: 'NOT_MEASURED_FROM_WORKSPACE',
      playwright_requests_used: tel.external_requests_total || 0,
      searches_completed: tel.searches_completed || 0,
      dp_checks_completed: tel.dp_checks_completed || 0
    },
    '9_first_links_per_100_requests': scalability.first_links_per_100_external_requests_total,
    '10_extra_gsc_model_coverage': {
      before: base.gsc_priority_coverage?.priority_fitment_parts_covered ?? null,
      after: gscAfter.priority_fitment_parts_covered,
      delta: base.gsc_priority_coverage ? gscAfter.priority_fitment_parts_covered - base.gsc_priority_coverage.priority_fitment_parts_covered : 0,
      coverage_pct: gscAfter.priority_fitment_coverage_pct
    },
    '11_remaining_blocked_candidates': {
      ebay_needs_evidence_remaining: (enrichDoc?.total_candidates ?? 146) - allActs.filter(a => /ebay_ne_pool/i.test(a.source)).length,
      total_zero_link_remaining: ctx.catalogSet.size - afterComb.size
    }
  };

  const doc = {
    phase: '108',
    generated_at: new Date().toISOString(),
    before: base,
    after: {
      amazon_nl_active: afterNl,
      amazon_de_active: afterDe,
      amazon_active_total: activeAll.length,
      amazon_unique_parts: afterAmParts.size,
      ebay_active_total: ebActive.length,
      ebay_nl_active: ebNl,
      ebay_de_active: ebDe,
      ebay_unique_parts: ebParts.size,
      combined_unique_parts: afterComb.size,
      first_ever_purchase_links_gained: firstLinksGained
    },
    kpis,
    scalability,
    blocked_routes: tel.blocked_routes || {},
    activations: allActs
  };
  writeJsonAtomic(path.join(OUT108, 'PHASE108_ACTIVATION.json'), doc, 2);

  const sourceRows = Object.entries(tel.by_source || {})
    .map(([src, st]) => `| \`${src}\` | ${st.searches || 0} | ${st.dp_checks || 0} | ${st.offers_activated || 0} | ${st.first_links || 0} |`)
    .join('\n') || '| — | 0 | 0 | 0 | 0 |';

  const md = `# STIHLDecoder — Fase 108: eBay Production Recovery & High-Yield Affiliate Activation

## 1. Nulmeting → Eindstand (actuele \`main\`)

| KPI | Voor (Live \`main\` \`871119b\`) | Na (Fase 108) | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | ${base.amazon_nl} | ${afterNl} | +${afterNl - base.amazon_nl} |
| Amazon.de ACTIVE | ${base.amazon_de} | ${afterDe} | +${afterDe - base.amazon_de} |
| **Amazon totaal ACTIVE** | **${base.amazon_active_total}** | **${activeAll.length}** | **+${p108AmOffers.length}** |
| eBay ACTIVE (ongewijzigd behouden) | ${ebActive.length} (${ebNl} NL / ${ebDe} DE) | ${ebActive.length} (${ebNl} NL / ${ebDe} DE) | 0 |
| **Unieke koopbare onderdelen (\`Amazon ∪ eBay\`)** | **${base.combined_unique_parts}** | **${afterComb.size}** | **+${firstLinksGained}** |
| **Publiek bereikbare ACTIVE-onderdelen (incl. Fase 107/107B-tabs)** | **${baseReachableRef}** | **${pubAfter.reachable_including_linked_tabs_count}** | **+${pubAfter.reachable_including_linked_tabs_count - baseReachableRef}** |

## 2. eBay-productieconfiguratie & Render-batches

- **Lokaal vs. Render**: \`EBAY_CLIENT_ID\`, \`EBAY_CLIENT_SECRET\`, \`EBAY_EPN_CAMPAIGN_ID\`, \`RENDER_API_KEY\` en \`RENDER_DEPLOY_HOOK\` ontbreken lokaal in Windows-omgevingsvariabelen, \`.env\` en GitHub Secrets. Productie-OAuth (\`YES\`), Browse-zoekopdrachten en campagne \`5339245312\` zijn door de eigenaar in Fase 107 in Render Shell bevestigd, maar zijn vanuit deze lokale werkruimte niet direct aanroepbaar (\`BLOCKED_NO_LOCAL_CREDENTIALS\`, **0** ongeautoriseerde eBay-verzoeken).
- **Gededupliceerde productiebatches klaar voor Render Shell**:
  1. \`output/phase108/batches/queue_50_render.json\` (**${diag?.pending_batches_dedup?.phase107_queue_50_still_open ?? 40}** nog open \`ms_362\` GSC-onderdelen zonder directe link).
  2. \`output/phase108/batches/ebay_ne_146_render.json\` (**${enrichDoc?.total_candidates ?? 146}** eBay \`NEEDS_EVIDENCE\`-onderdelen vooraf verrijkt met bekende \`item_id\`s, GHS-archieflinks, GTIN's en modellen zodat Render zonder zoekquotumverspilling \`getItem\`-verificatie kan draaien).
  3. \`phase102 queue_59_resume\`: alle **10/10** onderdelen zijn al via Amazon gedekt en uit de actieve eBay-wachtrij ontdubbeld.

## 3. Publieke koopbaarheid (Fase 107 & 107B controle)

- Nieuwe ACTIVE-onderdelen **mét** bewezen publieke kooproute: **${newActiveWithPublicRoute}**
- Bestaande ACTIVE-onderdelen met nieuw herstelde publieke kooproute in deze fase: **${recoveredExistingRoutes}**
- Nieuwe ACTIVE-onderdelen **zonder** publieke route (geen modelrecord/fitment verzonnen): **${newActiveWithoutPublicRoute}**

## 4. De 11 KPI's (Fase 108)

1. Nieuwe ACTIVE \`eBay.nl\`: **0** (geblokkeerd zonder lokale Render/eBay-credentials)
2. Nieuwe ACTIVE \`eBay.de\`: **0** (geblokkeerd zonder lokale Render/eBay-credentials)
3. Nieuwe ACTIVE \`Amazon\`: **+${p108AmOffers.length}** (+${afterNl - base.amazon_nl} NL / +${afterDe - base.amazon_de} DE)
4. Nieuwe eerste kooplinks (\`Amazon ∪ eBay\`): **+${firstLinksGained}**
5. Nieuwe publiek bereikbare koopbare onderdelen: **+${newActiveWithPublicRoute}** (${pubAfter.reachable_including_linked_tabs_count} / ${pubAfter.active_parts_total})
6. \`NEEDS_EVIDENCE → ACTIVE\`: **${allActs.length}**
7. eBay-productiebatches: **0** lokaal uitgevoerd, **2** opgeschoonde Render-batches gereed (\`queue_50_render.json\`, \`ebay_ne_146_render.json\`)
8. API-verbruik & quotum: eBay Browse = **0** (quotum onbekend vanuit lokale werkruimte), Playwright = **${tel.external_requests_total || 0}** (${tel.searches_completed || 0} searches + ${tel.dp_checks_completed || 0} \`/dp/\`)
9. Nieuwe eerste kooplinks per 100 requests: **${scalability.first_links_per_100_external_requests_total ?? 0}**
10. Extra GSC-prioriteitsmodeldekking: **${gscAfter.priority_fitment_parts_covered} / ${gscAfter.priority_fitment_parts_total}** (**${gscAfter.priority_fitment_coverage_pct}%**, Δ = **+${kpis['10_extra_gsc_model_coverage'].delta}**)
11. Resterende geblokkeerde eBay-kandidaten / open catalogus: **${kpis['11_remaining_blocked_candidates'].ebay_needs_evidence_remaining}** / **${kpis['11_remaining_blocked_candidates'].total_zero_link_remaining}**

### Opbrengst per hoogrenderende route

| Bron / Route | Searches | \`/dp/\`-checks | Offers geactiveerd | Nieuwe eerste kooplinks |
|---|---:|---:|---:|---:|
${sourceRows}
`;
  fs.writeFileSync(path.join(OUT108, 'PHASE108_REPORT.md'), md, 'utf8');
  console.log('Phase 108 Report:', JSON.stringify(doc.after, null, 2));
}

async function runLiveEbayMode() {
  const inputRel = argVal('--input', 'output/phase108/batches/ebay_ne_146_render.json');
  const inputPath = path.resolve(ROOT, inputRel);
  const outDir = path.resolve(ROOT, argVal('--out-dir', 'output/phase108'));
  const batchId = argVal('--batch-id', path.basename(inputPath, '.json'));
  const maxPartsArg = argVal('--max-parts', null);
  const timeBudgetMs = Number(argVal('--time-budget-ms', '280000'));
  const memoryBudgetMb = Number(argVal('--memory-budget-mb', '400'));
  const memoryReserveMb = Number(argVal('--memory-reserve-mb', '64'));
  const minAvailableMemoryMb = Number(argVal('--min-available-mb', '96'));
  const containerLimitMb = Number(argVal('--container-limit-mb', '0')) > 0
    ? Number(argVal('--container-limit-mb'))
    : null;
  const memoryGuard = new ContainerMemoryGuard({
    reserveMb: memoryReserveMb,
    minAvailableMb: minAvailableMemoryMb,
    processBudgetMb: memoryBudgetMb,
    containerLimitMb
  });
  const storePath = argVal('--store', null) ? path.resolve(ROOT, argVal('--store')) : undefined;
  const evidencePath = argVal('--evidence', null) ? path.resolve(ROOT, argVal('--evidence')) : undefined;
  const shippingPath = argVal('--shipping-evidence', null) ? path.resolve(ROOT, argVal('--shipping-evidence')) : undefined;
  const dryRun = process.argv.includes('--dry-run');
  const reset = process.argv.includes('--reset');
  const skipQuotaCheck = process.argv.includes('--skip-quota-check');
  const allowSearchFallback = !process.argv.includes('--no-search-fallback');

  process.env.EBAY_ENABLED = 'true';

  // Phase 108D: never spend an OAuth request when the container is already
  // tight; the checkpoint stays intact and the run resumes later.
  const preflightMemory = memoryGuard.check('BEFORE_API_REQUEST');
  if (!preflightMemory.ok) {
    console.error(JSON.stringify({
      status: MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET,
      stage: preflightMemory.stage,
      memory: preflightMemory,
      browse_calls: 0,
      batch_id: batchId
    }, null, 2));
    process.exitCode = 4;
    return;
  }

  const apiClient = new EbayBrowseApiClient({});
  const preflight = apiClient.preflight();
  if (!preflight.ready) {
    console.error(JSON.stringify({
      status: 'BLOCKED_NO_LOCAL_CREDENTIALS',
      activation_blocker: 'EBAY_BROWSE_API_NOT_READY',
      missing: preflight.missing,
      browse_calls: 0
    }, null, 2));
    process.exitCode = 2;
    return;
  }

  const batchDoc = readJson(inputPath, null);
  if (!batchDoc || (!Array.isArray(batchDoc) && !Array.isArray(batchDoc.parts))) {
    throw new Error(`Invalid or missing input batch file: ${inputPath}`);
  }

  const enrichmentMemory = memoryGuard.check('BEFORE_EVIDENCE_ENRICHMENT');
  if (!enrichmentMemory.ok) {
    console.error(JSON.stringify({
      status: MEMORY_GUARD_STATUS.CONTAINER_MEMORY_BUDGET,
      stage: enrichmentMemory.stage,
      memory: enrichmentMemory,
      browse_calls: 0,
      batch_id: batchId
    }, null, 2));
    process.exitCode = 4;
    return;
  }

  const meta = loadLightweightEnrichmentMap({
    enrichmentPath: path.join(OUT108, 'enriched_ebay_146_candidates.json'),
    catalogPath: path.join(ROOT, 'data/parts_catalog.json')
  });

  const runner = new EbayLiveRecoveryRunner({
    apiClient,
    outDir,
    batchId,
    storePath,
    evidencePath,
    shippingEvidencePath: shippingPath,
    maxParts: maxPartsArg ? Number(maxPartsArg) : Infinity,
    timeBudgetMs,
    memoryBudgetMb,
    dryRun,
    reset,
    skipQuotaCheck,
    allowSearchFallback,
    memoryGuard,
    memoryReserveMb,
    minAvailableMemoryMb,
    containerLimitMb
  });

  const report = await runner.run(batchDoc, meta);
  console.log(JSON.stringify({
    phase: report.phase,
    batch_id: report.batch_id,
    complete: report.complete,
    stopped: report.stopped,
    rate_limited: report.rate_limited,
    memory: report.memory,
    memory_stop: report.memory_stop,
    metrics: report.metrics,
    store: report.store,
    quota_before: report.quota_before ? {
      status: report.quota_before.status,
      search_quota: report.quota_before.search_quota,
      blocked: report.quota_before.blocked,
      resume_after: report.quota_before.resume_after
    } : null,
    quota_after: report.quota_after ? {
      status: report.quota_after.status,
      search_quota: report.quota_after.search_quota,
      blocked: report.quota_after.blocked,
      resume_after: report.quota_after.resume_after
    } : null
  }, null, 2));

  if (report.exit_code && report.exit_code !== 0) {
    process.exitCode = report.exit_code;
  }
}

async function main() {
  const t0 = Date.now();
  const mode = argVal('--mode', 'diagnose');
  if (mode === 'live_ebay') {
    await runLiveEbayMode();
    return;
  }
  const maxSearches = Number(argVal('--max-searches', '95')) || 95;
  const maxDp = Number(argVal('--max-dp', '260')) || 260;

  const registry = readJson(REGISTRY_PATH);
  const ebayStore = loadEbayOfferStore(EBAY_PATH);
  const ebayGtins = loadEbayGtins(ebayStore);
  const ctx = await loadCatalogContext();
  const caches = loadUnifiedWorkspaceCaches(ROOT, { excludeDirs: ['phase108'] });

  const ownDpPath = {
    'amazon.nl': path.join(OUT108, 'product_checks_amazon_nl.json'),
    'amazon.de': path.join(OUT108, 'product_checks_amazon_de.json')
  };
  const ownShPath = {
    'amazon.nl': path.join(OUT108, 'search_hits_amazon_nl.json'),
    'amazon.de': path.join(OUT108, 'search_hits_amazon_de.json')
  };
  const ownDp = {
    'amazon.nl': readJson(ownDpPath['amazon.nl'], {}),
    'amazon.de': readJson(ownDpPath['amazon.de'], {})
  };
  const ownSh = {
    'amazon.nl': readJson(ownShPath['amazon.nl'], {}),
    'amazon.de': readJson(ownShPath['amazon.de'], {})
  };
  for (const mkt of ['amazon.nl', 'amazon.de']) {
    for (const [k, v] of Object.entries(ownDp[mkt])) caches.amazonChecks[mkt].set(k, v);
    for (const [k, v] of Object.entries(ownSh[mkt])) caches.amazonSearch[mkt].set(k, v);
  }

  const crossRefIndex = buildNormalizedCrossReferenceIndex({
    catalogParts: ctx.catArr,
    ebayOffers: ebayStore.offers,
    ebayActivationDocs: caches.ebayActivationDocs,
    dealerMerged: caches.dealerMerged,
    archiveDossiers: caches.archiveDossiers,
    officialHarvests: caches.officialHarvests,
    partModelsMap: ctx.partModelsMap
  });

  const tel = loadOwnTelemetry();
  const amActiveNow = registry.offers.filter(o => o.status === 'ACTIVE');
  const amPartsNow = new Set(amActiveNow.map(o => norm(o.part_number)));
  const ebActiveNow = ebayStore.offers.filter(o => o.status === 'ACTIVE');
  const ebPartsNow = new Set(ebActiveNow.map(o => norm(o.part_number)));
  const preCombinedSet = new Set([...amPartsNow, ...ebPartsNow]);
  const zeroLinkParts = [...ctx.catalogSet].filter(pn => !preCombinedSet.has(pn)).sort();

  if (!tel.baseline) {
    const pubBase = await measurePublicBuyabilityRoutes(ctx, registry, ebayStore);
    tel.baseline = {
      amazon_nl: amActiveNow.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length,
      amazon_de: amActiveNow.filter(o => o.marketplace === 'amazon.de').length,
      amazon_active_total: amActiveNow.length,
      amazon_unique_parts: amPartsNow.size,
      ebay_active: ebActiveNow.length,
      ebay_nl: ebActiveNow.filter(o => o.marketplace === 'EBAY_NL').length,
      ebay_de: ebActiveNow.filter(o => o.marketplace === 'EBAY_DE').length,
      ebay_unique_parts: ebPartsNow.size,
      combined_unique_parts: preCombinedSet.size,
      zero_link_parts: zeroLinkParts.length,
      public_reachable_active_parts: pubBase.reachable_including_linked_tabs_count,
      gsc_priority_coverage: computeGscModelCoverage(ctx.priorityModelNames, ctx.modelPartsMap, preCombinedSet)
    };
  }

  if (mode === 'diagnose') {
    const diag = buildDiagnostics(registry, ebayStore, ctx, caches, tel, preCombinedSet);
    const enr = enrich146Candidates({ caches, crossRefIndex, ctx, ebayGtins, registry, ebayStore, preCombinedSet });
    writeJsonAtomic(path.join(OUT108, 'telemetry.json'), tel, 2);
    console.log('[diagnose]', JSON.stringify({
      local_ebay_ready: diag.local_env.local_ebay_ready,
      pending_batches: diag.pending_batches_dedup,
      enriched_146_summary: enr.summary
    }, null, 2));
    return;
  }

  if (mode === 'enrich_146') {
    const enr = enrich146Candidates({ caches, crossRefIndex, ctx, ebayGtins, registry, ebayStore, preCombinedSet });
    console.log('[enrich_146]', JSON.stringify(enr.summary, null, 2));
    return;
  }

  if (mode === 'zero_req_cache') {
    const invertedIndex = buildInvertedProductIndex({
      catalogSet: ctx.catalogSet,
      amazonChecks: caches.amazonChecks,
      amazonSearch: caches.amazonSearch,
      ebayOffers: ebayStore.offers,
      ebayActivationDocs: caches.ebayActivationDocs,
      dealerMerged: caches.dealerMerged,
      archiveDossiers: caches.archiveDossiers
    });
    const res = processAllZeroLinkCatalogParts({
      zeroLinkParts,
      invertedIndex,
      catalogSet: ctx.catalogSet,
      catalogNames: ctx.catalogNames,
      partModelsMap: ctx.partModelsMap,
      gscWeights: ctx.gscWeights,
      ebayGtins,
      crossRefIndex,
      registry,
      statusPrefix: 'Phase 108: High-Yield (Zero-Req Cache Recovery)',
      killSwitchPrefix: 'KILL-P108B'
    });
    const added = applyPromotions(registry, res.zero_request_promotions, {
      sourceKey: 'zero_req_cache_recovery',
      tel, preCombinedSet, preAmPartsSet: amPartsNow
    });
    const metrics = syncRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry, 2);
    if (added.length > 0) {
      const prevAll = readJson(path.join(OUT108, 'phase108_activations.json'), []);
      writeJsonAtomic(path.join(OUT108, 'phase108_activations.json'), [...prevAll, ...added], 2);
    }
    enrich146Candidates({ caches, crossRefIndex, ctx, ebayGtins, registry, ebayStore, preCombinedSet });
    tel.elapsed_ms_total += (Date.now() - t0);
    writeJsonAtomic(path.join(OUT108, 'telemetry.json'), tel, 2);
    console.log(`[zero_req_cache] promoted=${added.length} | active=${metrics.active} unique=${metrics.unique}`);
  } else if (mode === 'high_yield') {
    const p106Led = readJson(path.join(ROOT, 'output/phase106_bulk/bulk_ledger_14979.json'), {});
    const q50 = readJson(path.join(OUT108, 'batches/queue_50_render.json'), readJson(path.join(ROOT, 'output/phase107/batches/queue_50.json'), { parts: [] }));
    const zeroSet = new Set(zeroLinkParts);

    // Track A: recheck OUT_OF_STOCK & alternative marketplace on the 17 NEEDS_EVIDENCE items
    const ne17Tasks = [];
    for (const [pn, row] of Object.entries(p106Led)) {
      if (!zeroSet.has(pn) || row.evidence_status !== 'NEEDS_EVIDENCE') continue;
      for (const ne of (row.needs_evidence || [])) {
        const [mkt, asin] = String(ne.source || '').split(':');
        if (!mkt || !asin) continue;
        if (/OUT_OF_STOCK_OR_NO_BUYBOX|BAD_OR_MISSING_BRAND/.test(ne.reason || '')) {
          ne17Tasks.push({ pn, part_number: pn, mkt, asin, source: 'ne17_recheck' });
          const altMkt = mkt === 'amazon.nl' ? 'amazon.de' : 'amazon.nl';
          ne17Tasks.push({ pn, part_number: pn, mkt: altMkt, asin, source: 'ne17_cross_mkt' });
        }
      }
    }

    // Track B + C: Targeted exact searches ONLY for (1) 146 eBay NE parts, (2) 40 MS 362 queue_50 parts,
    // and (3) Proven highest-converting series / Page 2-3 sweeps (chains, bars, oils, tools, belts)
    const searchPlan = { 'amazon.nl': [], 'amazon.de': [] };
    const seenQ = { 'amazon.nl': new Set(), 'amazon.de': new Set() };
    const addQ = (mkt, q, src, pageList = [1]) => {
      if (seenQ[mkt].has(q)) return;
      const key1 = `SWEEP::${q}`;
      const key2 = `SWEEP_P2::${q}`;
      const has1 = ownSh[mkt][key1] || caches.amazonSearch[mkt].has(key1);
      const has2 = ownSh[mkt][key2] || caches.amazonSearch[mkt].has(key2);
      const todoPages = pageList.filter(p => (p === 1 && !has1) || (p >= 2 && !has2));
      if (!todoPages.length) return;
      seenQ[mkt].add(q);
      searchPlan[mkt].push({ query: q, source: src, pages: todoPages });
    };

    // High-converting proven series & subgroups (chains, bars, oils, tools, belts — Page 1 targeted)
    const highYieldSeries = [
      ['0781 313', 'HY_OILS'], ['0781 319', 'HY_OILS'], ['0781 516', 'HY_OILS'], ['0781 120', 'HY_OILS'],
      ['5605 750', 'HY_FILES'], ['5605 771', 'HY_FILES'], ['5605 772', 'HY_FILES'], ['5605 773', 'HY_FILES'],
      ['0000 881', 'HY_TOOLS'], ['0000 882', 'HY_TOOLS'], ['0000 883', 'HY_TOOLS'], ['0000 884', 'HY_PPE'], ['0000 886', 'HY_TOOLS'],
      ['3610 000', 'HY_CHAINS'], ['3616 000', 'HY_CHAINS'], ['3621 000', 'HY_CHAINS'], ['3623 000', 'HY_CHAINS'],
      ['3636 000', 'HY_CHAINS'], ['3652 000', 'HY_CHAINS'], ['3670 000', 'HY_CHAINS'], ['3686 000', 'HY_CHAINS'],
      ['3003 000', 'HY_BARS'], ['3005 000', 'HY_BARS'],
      ['9490 000', 'HY_BELTS'], ['6105 704', 'HY_BELTS'], ['6165 704', 'HY_BELTS'], ['6336 704', 'HY_BELTS'],
      ['6350 704', 'HY_BELTS'], ['6361 704', 'HY_BELTS'], ['6371 704', 'HY_BELTS']
    ];
    for (const [s, src] of highYieldSeries) {
      addQ('amazon.nl', `STIHL ${s}`, src, [1]);
      addQ('amazon.de', `STIHL ${s}`, src, [1]);
    }

    // Add targeted searches for 40 ms_362 queue_50 + 146 eBay NE parts (prefer repair/assembly)
    const REPAIR_RE = /carburet|vergaser|ignition|coil|ontsteking|starter|cylinder|cilinder|piston|clutch|koppeling|oil|filter|muffler|uitlaat|sprocket|chain|bar|blade|belt|handle|tank|guard|gasket|pakking|spool|line|hose|pump/i;
    const ebNePns = Object.entries(p106Led)
      .filter(([pn, v]) => zeroSet.has(pn) && v.evidence_status === 'NEEDS_EVIDENCE_EBAY_CACHE')
      .map(([pn]) => pn)
      .sort((a, b) => (REPAIR_RE.test(ctx.catalogNames.get(b) || '') ? 1 : 0) - (REPAIR_RE.test(ctx.catalogNames.get(a) || '') ? 1 : 0));

    for (const x of (q50.parts || [])) {
      const pn = norm(x.part_number);
      if (!zeroSet.has(pn)) continue;
      const fmt = `${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)}`;
      addQ('amazon.de', `STIHL ${fmt}`, 'Q50_MS362_GSC', [1]);
      addQ('amazon.nl', `STIHL ${fmt}`, 'Q50_MS362_GSC', [1]);
    }
    for (const pn of ebNePns) {
      const fmt = `${pn.slice(0, 4)} ${pn.slice(4, 7)} ${pn.slice(7)}`;
      addQ('amazon.nl', `STIHL ${fmt}`, 'EBAY_NE_146_POOL', [1]);
      addQ('amazon.de', `STIHL ${fmt}`, 'EBAY_NE_146_POOL', [1]);
    }

    const browser = await chromium.launch({ headless: true });
    const discoveredDpTasks = [...ne17Tasks];
    const dpSeen = {
      'amazon.nl': new Set(ne17Tasks.filter(t => t.mkt === 'amazon.nl').map(t => t.asin)),
      'amazon.de': new Set(ne17Tasks.filter(t => t.mkt === 'amazon.de').map(t => t.asin))
    };

    try {
      for (const mkt of ['amazon.nl', 'amazon.de']) {
        const bCtx = await browser.newContext({ locale: mkt === 'amazon.de' ? 'de-DE' : 'nl-NL', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36' });

        // First recheck the open NE17 items
        const mktNe17 = ne17Tasks.filter(t => t.mkt === mkt);
        if (mktNe17.length) {
          await fetchAndVerifyDpTasks(bCtx, mkt, mktNe17, ownDp[mkt], ownDpPath[mkt], caches.amazonChecks[mkt], tel, `ne17_${mkt}`, { allowRecheck: true });
        }

        // Next execute bounded high-yield search slice
        const mktPlan = searchPlan[mkt].slice(0, maxSearches);
        console.log(`[${mkt}] high_yield planned queries=${mktPlan.length}`);
        const page = await bCtx.newPage();
        await initMarketplaceSession(page, mkt);
        let rateLimited = false;
        const mktDp = [];

        for (const sw of mktPlan) {
          if (rateLimited) break;
          for (const pageNo of sw.pages) {
            const url = `https://www.${mkt}/s?k=${encodeURIComponent(sw.query)}&page=${pageNo}`;
            const { status, info } = await evaluateSearchPageSafe(page, url, mkt, 48);
            tel.external_requests_total++;
            tel.searches_completed++;
            bumpSourceStats(tel, sw.source, 'searches', 1);

            if (isBlockedPage(status, info.title, info.bodyStart)) {
              rateLimited = true;
              console.log(`[${mkt}] Bot gate (${status}) at "${sw.query}" p${pageNo}; stopping cleanly.`);
              tel.blocked_routes[mkt] = { stage: 'high_yield', query: sw.query, status, at: new Date().toISOString() };
              break;
            }
            const storeKey = pageNo === 1 ? `SWEEP::${sw.query}` : `SWEEP_P${pageNo}::${sw.query}`;
            ownSh[mkt][storeKey] = { query: sw.query, page: pageNo, source: sw.source, checked_at: new Date().toISOString(), cards_count: info.cards.length, hits: info.cards };
            caches.amazonSearch[mkt].set(storeKey, ownSh[mkt][storeKey]);

            let pageHits = 0;
            for (const c of info.cards) {
              if (c.sponsored || !/^B[0-9A-Z]{9}$/.test(c.asin) || STRONG_MULTIPACK_RE.test(c.title || '')) continue;
              const rawMpns = extractAllRaw11DigitMpns(c.title || '');
              if (rawMpns.length !== 1 || !zeroSet.has(rawMpns[0])) continue;
              pageHits++;
              if (!caches.amazonChecks[mkt].has(c.asin) && !dpSeen[mkt].has(c.asin)) {
                dpSeen[mkt].add(c.asin);
                const t = { asin: c.asin, part_number: rawMpns[0], mkt, source: sw.source };
                mktDp.push(t);
                discoveredDpTasks.push(t);
              }
            }
            if (tel.searches_completed % 15 === 0) {
              writeJsonAtomic(ownShPath[mkt], ownSh[mkt], 1);
              console.log(`[${mkt}] search progress: total_searches=${tel.searches_completed} queued_dp=${mktDp.length}`);
            }
            if (info.cards.length < 18 || pageHits === 0) break;
          }
        }
        writeJsonAtomic(ownShPath[mkt], ownSh[mkt], 1);
        await page.close();

        if (!rateLimited && mktDp.length > 0) {
          await fetchAndVerifyDpTasks(bCtx, mkt, mktDp.slice(0, maxDp), ownDp[mkt], ownDpPath[mkt], caches.amazonChecks[mkt], tel, `hy_${mkt}`);
        }
        await bCtx.close();
      }
    } finally {
      await browser.close();
    }

    const res = adjudicateBatchAndPersist({ tasks: discoveredDpTasks, caches, ctx, ebayGtins, crossRefIndex, registry, tel, preCombinedSet, preAmPartsSet: amPartsNow });
    const metrics = syncRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry, 2);
    enrich146Candidates({ caches, crossRefIndex, ctx, ebayGtins, registry, ebayStore, preCombinedSet });
    tel.elapsed_ms_total += (Date.now() - t0);
    writeJsonAtomic(path.join(OUT108, 'telemetry.json'), tel, 2);
    console.log(`[high_yield] activated=${res.added.length} | first_links=${res.added.filter(x => x.is_first_ever_purchase_link).length} | rej=${JSON.stringify(res.rejectedReasons)} | active=${metrics.active} unique=${metrics.unique}`);
  } else if (mode === 'report') {
    // Pass directly to report
  } else {
    throw new Error(`Unsupported mode: ${mode}`);
  }

  await buildReport(registry, ebayStore, ctx, caches, tel);
  const cons = await checkAffiliateConsistency();
  if (!cons.success) throw new Error('Consistency audit failed');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
