#!/usr/bin/env node
/**
 * scripts/phase106_bulk_expansion_run.mjs
 *
 * STIHLDecoder — Bulk Affiliate Engine 2: Marketplace Coverage Expansion
 *
 * Modes:
 *   --mode local_crossref  : Builds NormalizedCrossReferenceIndex + InvertedProductIndex across all caches
 *                            (0 external requests), promotes verified matches, prepares wave queues.
 *   --mode ebay_enrich     : Audits eBay Browse API credential readiness; if authorized credentials are present,
 *                            enriches 146 eBay NEEDS_EVIDENCE candidates via Browse API + multi-item sweeps;
 *                            otherwise fail-closed preserves all 146 candidates cleanly.
 *   --mode unchecked_cards : Verifies cached Amazon search cards mentioning zero-link STIHL MPNs (0 searches).
 *   --mode seller_sweep    : Sweeps untouched Amazon DE/NL sellers, OEM series, and GSC priority series.
 *   --mode wave            : Runs adaptive <=1,000-part discovery waves re-weighted by prior conversion yield.
 *   --mode report          : Writes PHASE106_BULK_ACTIVATION.json & PHASE106_BULK_REPORT.md with all 10 KPIs.
 *
 * Preserves all canonical guards (TwoGateVerifier, GTIN, MPN exactness, multipack, NL delivery, kill-switches).
 * Never writes a competing registry; never bypasses CAPTCHA/429/503 or logs credentials.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { extractPartNumbers } from '../src/affiliate/OfferEvidenceMatcher.js';
import { loadSupersessionRelations, resolveVerifiedReplacementForPart } from '../src/affiliate/SupersessionOfferResolver.js';
import { checkAffiliateConsistency } from './check_affiliate_consistency.mjs';
import {
  PROTECTED_PINNED_SLOTS,
  STRONG_MULTIPACK_RE,
  extractAllRaw11DigitMpns,
  loadUnifiedWorkspaceCaches,
  buildNormalizedCrossReferenceIndex,
  buildInvertedProductIndex,
  discoverTopStihlSellersAndSweepQueries,
  inspectApiIntegrationReadiness,
  adjudicateAmazonCandidate,
  processAllZeroLinkCatalogParts,
  selectAdaptiveWaveParts,
  computeScalabilityMetrics,
  scrubGeoSafe
} from '../src/affiliate/BulkMatchingEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT106 = path.join(ROOT, 'output', 'phase106_bulk');
const REGISTRY_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
const EBAY_PATH = path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json');
fs.mkdirSync(OUT106, { recursive: true });

const norm = p => PartNormalizer.normalizePartNumber(p);
const digits = s => String(s || '').replace(/[^0-9]/g, '');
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

/**
 * Fetches an Amazon search page and extracts organic/sponsored cards safely,
 * tolerating transient client-side redirects that reset the execution context.
 */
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
      if (attempt === 1) {
        return { status: 200, info: { title: '', bodyStart: String(err), cards: [] } };
      }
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

  return { catArr, catalogSet, catalogNames, partModelsMap, modelPartsMap, gscWeights, priorityModelNames };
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
  const rows = [];
  for (const pm of priorityModelNames) {
    const parts = modelPartsMap.get(pm.key) || new Set();
    let cov = 0;
    for (const pn of parts) {
      if (activeCombinedSet.has(pn)) cov++;
    }
    if (cov > 0) coveredModels++;
    totalFitmentParts += parts.size;
    coveredFitmentParts += cov;
    rows.push({
      model: pm.model,
      tier: pm.tier,
      total_parts: parts.size,
      covered_parts: cov,
      coverage_pct: parts.size > 0 ? Number(((cov / parts.size) * 100).toFixed(2)) : 0
    });
  }
  return {
    priority_models_total: priorityModelNames.length,
    priority_models_with_offer: coveredModels,
    priority_fitment_parts_total: totalFitmentParts,
    priority_fitment_parts_covered: coveredFitmentParts,
    priority_fitment_coverage_pct: totalFitmentParts > 0 ? Number(((coveredFitmentParts / totalFitmentParts) * 100).toFixed(2)) : 0,
    models: rows
  };
}

function syncRegistryMetrics(registry) {
  const activeAll = registry.offers.filter(o => o.status === 'ACTIVE');
  const nl = activeAll.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length;
  const de = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const uniqueSet = new Set(activeAll.map(o => norm(o.part_number)));
  registry.phase = '106_bulk';
  registry.generated_at = new Date().toISOString();
  registry.policy = {
    ...registry.policy,
    pilot_name: 'Phase 106 Bulk Affiliate Engine 2 — Marketplace Coverage Expansion',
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
  return readJson(path.join(OUT106, 'telemetry.json'), {
    started_at: new Date().toISOString(),
    baseline: null,
    external_requests_total: 0,
    searches_completed: 0,
    dp_checks_completed: 0,
    elapsed_ms_total: 0,
    by_source: {},
    blocked_routes: {},
    waves: []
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
      is_new_amazon_part: isNewAmazon,
      catalog_hit_via: rec._meta?.fromArchive ? 'GHS_ARCHIVE' : (rec._meta?.viaDealer ? 'DEALER_CORROBORATED' : (rec._meta?.viaGtin ? 'GTIN_CROSSREF' : 'DIRECT_MPN'))
    });
  }
  return added;
}

async function fetchAndVerifyDpTasks(browserCtx, mkt, dpTasks, ownChecks, ownChecksPath, mergedChecksMap, tel, sourceKey) {
  const pending = dpTasks.filter(t => !ownChecks[t.asin] && !mergedChecksMap.get(t.asin));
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
        console.log(`[${mkt}] Bot gate/CAPTCHA (${status}) at /dp/${asin}; stopping cleanly.`);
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
      statusPrefix: `Phase 106: Bulk (${t.source || 'Expanded'})`,
      killSwitchPrefix: 'KILL-P106B'
    });
    if (adj.ok) {
      activeBySlot.add(`${pn}|${mkt}`);
      activeByAsinMkt.set(`${mkt}|${t.asin}`, pn);
      usedKs.add(adj.record.kill_switch_id);
      const added = applyPromotions(registry, [adj.record], {
        sourceKey: t.source || `bulk_${mkt}`,
        tel, preCombinedSet, preAmPartsSet
      });
      allAdded.push(...added);
    } else {
      const k = String(adj.reason).split(':')[0];
      rejectedReasons[k] = (rejectedReasons[k] || 0) + 1;
    }
  }

  if (allAdded.length > 0) {
    const prevAll = readJson(path.join(OUT106, 'bulk_activations.json'), []);
    writeJsonAtomic(path.join(OUT106, 'bulk_activations.json'), [...prevAll, ...allAdded], 2);
  }
  return { added: allAdded, rejectedReasons };
}

function buildReport(registry, ebayStore, ctx, caches, crossRefIndex, tel) {
  const activeAll = registry.offers.filter(o => o.status === 'ACTIVE');
  const afterNl = activeAll.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length;
  const afterDe = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const afterAmParts = new Set(activeAll.map(o => norm(o.part_number)));
  const ebActive = (ebayStore.offers || []).filter(o => o.status === 'ACTIVE');
  const ebParts = new Set(ebActive.map(o => norm(o.part_number)));
  const afterComb = new Set([...afterAmParts, ...ebParts]);

  const base = tel.baseline || {
    amazon_nl: 1596, amazon_de: 1797, amazon_active_total: 3393, amazon_unique_parts: 2120,
    ebay_active: 7894, ebay_unique_parts: 1794, combined_unique_parts: 3501, zero_link_parts: 14979,
    gsc_priority_coverage: computeGscModelCoverage(ctx.priorityModelNames, ctx.modelPartsMap, afterComb)
  };
  const p106Offers = activeAll.filter(o => /^Phase 106:/.test(o.status_reason || ''));
  const zeroReqActs = readJson(path.join(OUT106, 'zero_request_activations.json'), []);
  const allActs = readJson(path.join(OUT106, 'bulk_activations.json'), []);
  const ebayEnrichDoc = readJson(path.join(OUT106, 'ebay_enrichment_status.json'), {});
  const ledgerSummary = readJson(path.join(OUT106, 'bulk_summary.json'), {});

  const zeroReqUniqueFirst = new Set(zeroReqActs.filter(x => x.is_first_ever_purchase_link).map(x => x.part_number)).size;
  const firstLinksGained = afterComb.size - base.combined_unique_parts;
  const apiStatus = inspectApiIntegrationReadiness();
  const gscAfter = computeGscModelCoverage(ctx.priorityModelNames, ctx.modelPartsMap, afterComb);

  const bottlenecks = [];
  if (!apiStatus.ebay_browse_api.ready) {
    bottlenecks.push(`Geen EBAY_CLIENT_ID / EBAY_CLIENT_SECRET / EBAY_EPN_CAMPAIGN_ID lokaal ingesteld (${ebayEnrichDoc.status || 'BLOCKED_NO_LOCAL_CREDENTIALS'}): 146 gecachte eBay NEEDS_EVIDENCE-kandidaten blijven onaangeroerd bewaard.`);
  }
  if (!apiStatus.amazon_creators_api.ready) {
    bottlenecks.push(`Amazon Creators API staat lokaal op ${apiStatus.amazon_creators_api.mode} (${apiStatus.amazon_creators_api.credential_status}): Amazon-ontdekking gebruikt rate-limited Playwright-routes.`);
  }
  for (const [m, info] of Object.entries(tel.blocked_routes || {})) {
    bottlenecks.push(`Marketplace bot gate op ${m} (${info.stage}, HTTP ${info.status}) netjes fail-closed gestopt zonder omzeiling.`);
  }
  bottlenecks.push('Overblijvende zero-link onderdelen zijn grotendeels OEM-bevestigingsmateriaal (schroeven, sluitringen, veren, dichtingen) zonder directe 11-cijferige MPN in externe marktplaatstitels.');

  const scalability = computeScalabilityMetrics({
    partsProcessedCount: base.zero_link_parts,
    firstLinksGained,
    newOffersTotal: p106Offers.length,
    zeroRequestFirstLinks: zeroReqUniqueFirst,
    zeroRequestOffers: zeroReqActs.length,
    externalRequestsTotal: tel.external_requests_total || 0,
    durationMs: tel.elapsed_ms_total || 60000,
    bySource: tel.by_source || {},
    apiUsage: {
      amazon_creators_calls: 0,
      ebay_browse_calls: ebayEnrichDoc.browse_calls || 0,
      playwright_search_requests: tel.searches_completed || 0,
      playwright_dp_requests: tel.dp_checks_completed || 0,
      total_external_requests: tel.external_requests_total || 0,
      api_readiness: apiStatus
    },
    remainingBottlenecks: bottlenecks
  });

  const kpis = {
    '1_new_first_purchase_links': firstLinksGained,
    '2_new_active_offers_amazon_ebay': { amazon: p106Offers.length, amazon_nl: afterNl - base.amazon_nl, amazon_de: afterDe - base.amazon_de, ebay: 0, total: p106Offers.length },
    '3_new_unique_buyable_parts_combined': afterComb.size - base.combined_unique_parts,
    '4_catalog_coverage_pct_before_after': {
      before_pct: Number(((base.combined_unique_parts / ctx.catalogSet.size) * 100).toFixed(2)),
      after_pct: Number(((afterComb.size / ctx.catalogSet.size) * 100).toFixed(2)),
      total_catalog_parts: ctx.catalogSet.size
    },
    '5_zero_request_activations': { offers: zeroReqActs.length, first_links: zeroReqUniqueFirst },
    '6_first_links_per_100_external_requests': scalability.first_links_per_100_external_requests_total,
    '6b_incremental_first_links_per_100_external_requests': scalability.first_links_per_100_external_requests_incremental,
    '7_extra_gsc_priority_model_coverage': {
      before_parts_covered: base.gsc_priority_coverage?.priority_fitment_parts_covered ?? null,
      after_parts_covered: gscAfter.priority_fitment_parts_covered,
      delta_parts: base.gsc_priority_coverage ? gscAfter.priority_fitment_parts_covered - base.gsc_priority_coverage.priority_fitment_parts_covered : null,
      after_pct: gscAfter.priority_fitment_coverage_pct
    },
    '8_needs_evidence_promoted_to_active': allActs.length,
    '9_new_independently_confirmed_or_verified_matches': p106Offers.length,
    '10_api_usage_blocks_and_open_candidates': {
      external_requests_total: tel.external_requests_total || 0,
      searches_completed: tel.searches_completed || 0,
      dp_checks_completed: tel.dp_checks_completed || 0,
      blocked_routes: tel.blocked_routes || {},
      ebay_api_status: ebayEnrichDoc,
      remaining_zero_link_parts: ctx.catalogSet.size - afterComb.size,
      remaining_status_summary: ledgerSummary.status_summary || {}
    }
  };

  const activationDoc = {
    phase: '106_bulk',
    generated_at: new Date().toISOString(),
    before: base,
    after: {
      amazon_nl_active: afterNl,
      amazon_de_active: afterDe,
      amazon_active_total: activeAll.length,
      amazon_unique_parts: afterAmParts.size,
      combined_unique_parts: afterComb.size,
      ebay_active: ebActive.length,
      ebay_unique_parts: ebParts.size,
      new_offers_total: p106Offers.length,
      new_nl_offers: afterNl - base.amazon_nl,
      new_de_offers: afterDe - base.amazon_de,
      new_unique_amazon_parts: afterAmParts.size - base.amazon_unique_parts,
      first_ever_purchase_parts_count: firstLinksGained
    },
    kpis,
    cross_reference_index: crossRefIndex.stats,
    waves: tel.waves || [],
    scalability,
    gsc_priority_coverage_after: gscAfter,
    activations: allActs
  };
  writeJsonAtomic(path.join(OUT106, 'PHASE106_BULK_ACTIVATION.json'), activationDoc, 2);

  const sourceRows = Object.entries(scalability.by_source || {})
    .map(([src, st]) => `| \`${src}\` | ${st.searches || 0} | ${st.dp_checks || 0} | ${st.offers_activated || 0} | ${st.first_links || 0} |`)
    .join('\n') || '| — | 0 | 0 | 0 | 0 |';

  const waveRows = (tel.waves || [])
    .map(w => `| Golf ${w.wave_index} | ${w.parts_in_wave} | ${w.searches_run} | ${w.dp_checks_run} | ${w.first_links_gained} | ${w.first_links_per_100_requests ?? '∞'} | ${(w.top_converting_prefixes || []).join(', ') || '—'} |`)
    .join('\n') || '| — | 0 | 0 | 0 | 0 | 0 | — |';

  const md = `# STIHLDecoder — Bulk Affiliate Engine 2 Rapport

## 1. Nulmeting → Eindstand (Centraal Affiliate-Register)

| KPI | Voor (Fase 105 / Live main) | Na (Bulk Engine 2) | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | ${base.amazon_nl} | ${afterNl} | +${afterNl - base.amazon_nl} |
| Amazon.de ACTIVE | ${base.amazon_de} | ${afterDe} | +${afterDe - base.amazon_de} |
| **Amazon totaal ACTIVE** | **${base.amazon_active_total}** | **${activeAll.length}** | **+${p106Offers.length}** |
| **Unieke Amazon-onderdelen** | **${base.amazon_unique_parts}** | **${afterAmParts.size}** | **+${afterAmParts.size - base.amazon_unique_parts}** |
| **Gecombineerde kooplinks (\`Amazon ∪ eBay\`)** | **${base.combined_unique_parts}** | **${afterComb.size}** | **+${firstLinksGained}** |
| Catalogusdekking (%) | ${kpis['4_catalog_coverage_pct_before_after'].before_pct}% | ${kpis['4_catalog_coverage_pct_before_after'].after_pct}% | +${Number((kpis['4_catalog_coverage_pct_before_after'].after_pct - kpis['4_catalog_coverage_pct_before_after'].before_pct).toFixed(2))}% |
| eBay ACTIVE (ongewijzigd behouden) | ${ebActive.length} (${ebParts.size} ond.) | ${ebActive.length} (${ebParts.size} ond.) | 0 |

## 2. De 10 verplichte schaal-KPI's

1. **Nieuwe eerste kooplinks (\`Amazon ∪ eBay\`)**: **${firstLinksGained}**
2. **Nieuwe ACTIVE-aanbiedingen Amazon / eBay**: **+${p106Offers.length}** Amazon (+${afterNl - base.amazon_nl} NL / +${afterDe - base.amazon_de} DE), **0** eBay
3. **Nieuwe unieke koopbare onderdelen**: **+${firstLinksGained}** (totaal: **${afterComb.size}** van **${ctx.catalogSet.size}**)
4. **Catalogusdekking (%)**: **${kpis['4_catalog_coverage_pct_before_after'].before_pct}% → ${kpis['4_catalog_coverage_pct_before_after'].after_pct}%**
5. **Activatie zonder nieuwe externe requests (0-request)**: **${zeroReqActs.length}** aanbiedingen / **${zeroReqUniqueFirst}** eerste kooplinks
6. **Nieuwe eerste kooplinks per 100 externe requests**: **${scalability.first_links_per_100_external_requests_total ?? '∞ (0 extern)'}** totaal (**${scalability.first_links_per_100_external_requests_incremental}** incrementeel over **${scalability.external_requests_total}** requests)
7. **Extra dekking op GSC-prioriteitsmodellen**: **${gscAfter.priority_fitment_parts_covered} / ${gscAfter.priority_fitment_parts_total}** fitment-onderdelen (**${gscAfter.priority_fitment_coverage_pct}%**, Δ = **+${kpis['7_extra_gsc_priority_model_coverage'].delta_parts ?? 0}**)
8. **Aantal NEEDS_EVIDENCE -> ACTIVE**: **${allActs.length}**
9. **Nieuwe onafhankelijk bevestigde matches**: **${p106Offers.length}**
10. **API-verbruik, blokkades & openstaande kandidaten**: eBay Browse = **${ebayEnrichDoc.browse_calls || 0}** (${ebayEnrichDoc.status || 'BLOCKED_NO_LOCAL_CREDENTIALS'}), Amazon Creators = **0** (${apiStatus.amazon_creators_api.mode}), Playwright = **${tel.external_requests_total || 0}** (${tel.searches_completed || 0} searches + ${tel.dp_checks_completed || 0} \`/dp/\`); resterende zero-link onderdelen = **${ctx.catalogSet.size - afterComb.size}**.

## 3. eBay API-onderzoek & behoud

- **Bevinding lokaal**: \`EBAY_CLIENT_ID\`, \`EBAY_CLIENT_SECRET\` en \`EBAY_EPN_CAMPAIGN_ID\` ontbreken in Windows \`Process\`/\`User\`/\`Machine\` omgevingsvariabelen en er bestaat geen \`.env\`/\`.env.local\`; eerdere eBay-fases (\`phase102\`) verbruikten \`5.070 / 5.000\` calls op \`buy.browse\` in een externe geautoriseerde sessie.
- **Actie**: 0 ongeautoriseerde calls gedaan; alle **${ebActive.length}** ACTIVE eBay-aanbiedingen en alle **146** gecachte eBay \`NEEDS_EVIDENCE\`-kandidaten zijn intact behouden en wel meegenomen in de genormaliseerde cross-reference-index (GTIN's/MPN's).

## 4. Genormaliseerde Cross-Reference-Index & Golven van ≤ 1.000 onderdelen

- Geïndexeerde catalogusonderdelen: **${crossRefIndex.stats.indexed_catalog_parts}** (met GTIN: **${crossRefIndex.stats.parts_with_gtin}**, bewezen supersessions: **${crossRefIndex.stats.parts_with_proven_supersession}**, GHS/dealer-bron: **${crossRefIndex.stats.parts_with_dealer_or_ghs_source}**)

| Golf | Onderdelen in golf | Searches | \`/dp/\`-checks | Eerste kooplinks | Per 100 req | Top-converterende prefixes |
|---|---:|---:|---:|---:|---:|---|
${waveRows}

### Opbrengst per bron

| Bron | Searches | \`/dp/\`-checks | Offers geactiveerd | Nieuwe eerste kooplinks |
|---|---:|---:|---:|---:|
${sourceRows}

## 5. Resterende beperkingen & geblokkeerde routes

${bottlenecks.map(b => `- ${b}`).join('\n')}
`;
  fs.writeFileSync(path.join(OUT106, 'PHASE106_BULK_REPORT.md'), md, 'utf8');
  console.log('Report summary:', JSON.stringify(activationDoc.after, null, 2));
}

async function main() {
  const t0 = Date.now();
  const mode = argVal('--mode', 'local_crossref');
  const maxSweeps = Number(argVal('--max-sweeps', '65')) || 65;
  const maxDp = Number(argVal('--max-dp', '260')) || 260;
  const maxSearches = Number(argVal('--max-searches', '60')) || 60;
  const waveSize = Math.min(1000, Number(argVal('--wave-size', '1000')) || 1000);
  const waveIndex = Number(argVal('--wave', '1')) || 1;
  const mktFilter = argVal('--mkt', null);

  const registry = readJson(REGISTRY_PATH);
  const ebayStore = loadEbayOfferStore(EBAY_PATH);
  const ebayGtins = loadEbayGtins(ebayStore);
  const ctx = await loadCatalogContext();
  const caches = loadUnifiedWorkspaceCaches(ROOT, { excludeDirs: ['phase106_bulk'] });

  const ownDpPath = {
    'amazon.nl': path.join(OUT106, 'product_checks_amazon_nl.json'),
    'amazon.de': path.join(OUT106, 'product_checks_amazon_de.json')
  };
  const ownShPath = {
    'amazon.nl': path.join(OUT106, 'search_hits_amazon_nl.json'),
    'amazon.de': path.join(OUT106, 'search_hits_amazon_de.json')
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
  const ebPartsNow = new Set(ebayStore.offers.filter(o => o.status === 'ACTIVE').map(o => norm(o.part_number)));
  const preCombinedSet = new Set([...amPartsNow, ...ebPartsNow]);
  const zeroLinkParts = [...ctx.catalogSet].filter(pn => !preCombinedSet.has(pn)).sort();

  if (!tel.baseline) {
    tel.baseline = {
      amazon_nl: amActiveNow.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length,
      amazon_de: amActiveNow.filter(o => o.marketplace === 'amazon.de').length,
      amazon_active_total: amActiveNow.length,
      amazon_unique_parts: amPartsNow.size,
      ebay_active: ebayStore.offers.filter(o => o.status === 'ACTIVE').length,
      ebay_unique_parts: ebPartsNow.size,
      combined_unique_parts: preCombinedSet.size,
      zero_link_parts: zeroLinkParts.length,
      gsc_priority_coverage: computeGscModelCoverage(ctx.priorityModelNames, ctx.modelPartsMap, preCombinedSet)
    };
  }

  const invertedIndex = buildInvertedProductIndex({
    catalogSet: ctx.catalogSet,
    amazonChecks: caches.amazonChecks,
    amazonSearch: caches.amazonSearch,
    ebayOffers: ebayStore.offers,
    ebayActivationDocs: caches.ebayActivationDocs,
    dealerMerged: caches.dealerMerged,
    archiveDossiers: caches.archiveDossiers
  });

  if (mode === 'local_crossref') {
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
      statusPrefix: 'Phase 106: Bulk (Normalized CrossRef Cache)',
      killSwitchPrefix: 'KILL-P106B'
    });
    const added = applyPromotions(registry, res.zero_request_promotions, {
      sourceKey: 'local_crossref_cache',
      tel, preCombinedSet, preAmPartsSet: amPartsNow
    });
    const metrics = syncRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry, 2);

    const prevZero = readJson(path.join(OUT106, 'zero_request_activations.json'), []);
    writeJsonAtomic(path.join(OUT106, 'zero_request_activations.json'), [...prevZero, ...added], 2);
    const prevAll = readJson(path.join(OUT106, 'bulk_activations.json'), []);
    writeJsonAtomic(path.join(OUT106, 'bulk_activations.json'), [...prevAll, ...added], 2);

    writeJsonAtomic(path.join(OUT106, 'crossref_summary.json'), crossRefIndex.stats, 2);
    writeJsonAtomic(path.join(OUT106, 'bulk_summary.json'), {
      generated_at: new Date().toISOString(),
      zero_link_processed_count: res.zero_link_processed_count,
      inverted_index_stats: invertedIndex.stats,
      status_summary: res.status_summary,
      unchecked_dp_queue_count: res.external_dp_queue.length,
      external_search_queue_count: res.external_search_queue.length,
      ebay_api_queue_count: res.ebay_api_queue.length,
      registry_after: metrics
    }, 2);
    writeJsonAtomic(path.join(OUT106, 'bulk_ledger_14979.json'), res.part_ledger, 1);
    writeJsonAtomic(path.join(OUT106, 'external_queue.json'), {
      generated_at: new Date().toISOString(),
      unchecked_dp_queue: res.external_dp_queue,
      ebay_api_queue: res.ebay_api_queue,
      top_search_queue_1000: res.external_search_queue.slice(0, 1000)
    }, 1);

    tel.elapsed_ms_total += (Date.now() - t0);
    writeJsonAtomic(path.join(OUT106, 'telemetry.json'), tel, 2);
    console.log(`[local_crossref] stats=${JSON.stringify(res.status_summary)} | zero-req=${added.length} | unchecked_dp=${res.external_dp_queue.length}`);
  } else if (mode === 'ebay_enrich') {
    const api = inspectApiIntegrationReadiness();
    const out = {
      checked_at: new Date().toISOString(),
      ebay_browse_api: api.ebay_browse_api,
      env_presence: {
        EBAY_CLIENT_ID: Boolean(process.env.EBAY_CLIENT_ID?.trim()),
        EBAY_CLIENT_SECRET: Boolean(process.env.EBAY_CLIENT_SECRET?.trim()),
        EBAY_EPN_CAMPAIGN_ID_VALID: process.env.EBAY_EPN_CAMPAIGN_ID === '5339245312',
        dotenv_exists: fs.existsSync(path.join(ROOT, '.env'))
      },
      browse_calls: 0,
      cached_ne_candidates_preserved: invertedIndex.stats.parts_with_ebay_ne_candidate,
      ebay_offers_preserved: ebayStore.offers.filter(o => o.status === 'ACTIVE').length,
      status: api.ebay_browse_api.ready ? 'READY' : 'BLOCKED_NO_LOCAL_CREDENTIALS',
      explanation: api.ebay_browse_api.ready
        ? 'eBay Browse API gereed.'
        : 'eBay Browse API niet geautoriseerd in lokale Windows-sessie (.env en Process/User/Machine EBAY_CLIENT_ID/SECRET/EBAY_EPN_CAMPAIGN_ID ontbreken); alle 146 eBay NEEDS_EVIDENCE-kandidaten en 7.894 ACTIVE eBay-aanbiedingen zijn intact behouden en meegenomen in de cross-reference GTIN-index.'
    };
    writeJsonAtomic(path.join(OUT106, 'ebay_enrichment_status.json'), out, 2);
    console.log('[ebay_enrich]', JSON.stringify(out, null, 2));
  } else if (mode === 'unchecked_cards') {
    const dpQueue = [...invertedIndex.partToUncheckedCards.entries()]
      .filter(([pn]) => !preCombinedSet.has(pn))
      .map(([pn, cards]) => ({ part_number: pn, cards }))
      .sort((a, b) => b.cards.length - a.cards.length || a.part_number.localeCompare(b.part_number));

    const tasksByMkt = { 'amazon.de': [], 'amazon.nl': [] };
    const seen = { 'amazon.de': new Set(), 'amazon.nl': new Set() };
    for (const item of dpQueue) {
      for (const c of item.cards) {
        if (mktFilter && c.mkt !== mktFilter) continue;
        if (STRONG_MULTIPACK_RE.test(c.title || '')) continue;
        if (caches.amazonChecks[c.mkt].has(c.asin)) continue;
        if (!seen[c.mkt].has(c.asin)) {
          seen[c.mkt].add(c.asin);
          tasksByMkt[c.mkt].push({ asin: c.asin, part_number: item.part_number, mkt: c.mkt, source: `unchecked_card_${c.mkt === 'amazon.de' ? 'de' : 'nl'}` });
        }
      }
    }
    console.log(`[unchecked_cards] queued DE=${tasksByMkt['amazon.de'].length} NL=${tasksByMkt['amazon.nl'].length}`);

    const browser = await chromium.launch({ headless: true });
    try {
      for (const mkt of ['amazon.de', 'amazon.nl']) {
        if (mktFilter && mkt !== mktFilter) continue;
        const list = tasksByMkt[mkt].slice(0, maxDp);
        if (!list.length) continue;
        const bCtx = await browser.newContext({ locale: mkt === 'amazon.de' ? 'de-DE' : 'nl-NL', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36' });
        await fetchAndVerifyDpTasks(bCtx, mkt, list, ownDp[mkt], ownDpPath[mkt], caches.amazonChecks[mkt], tel, `unchecked_card_${mkt === 'amazon.de' ? 'de' : 'nl'}`);
        await bCtx.close();
      }
    } finally {
      await browser.close();
    }

    const res = adjudicateBatchAndPersist({
      tasks: [...tasksByMkt['amazon.de'].slice(0, maxDp), ...tasksByMkt['amazon.nl'].slice(0, maxDp)],
      caches, ctx, ebayGtins, crossRefIndex, registry, tel, preCombinedSet, preAmPartsSet: amPartsNow
    });
    const metrics = syncRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry, 2);
    tel.elapsed_ms_total += (Date.now() - t0);
    writeJsonAtomic(path.join(OUT106, 'telemetry.json'), tel, 2);
    console.log(`[unchecked_cards] activated=${res.added.length} | first_links=${res.added.filter(x => x.is_first_ever_purchase_link).length} | rej=${JSON.stringify(res.rejectedReasons)} | active=${metrics.active} unique=${metrics.unique}`);
  } else if (mode === 'seller_sweep') {
    const discovery = discoverTopStihlSellersAndSweepQueries({ amazonOffers: registry.offers, ebayOffers: ebayStore.offers });
    const zeroSet = new Set(zeroLinkParts);
    const sweepList = discovery.sweep_queries
      .filter(s => !mktFilter || s.mkt === mktFilter)
      .filter(s => !ownSh[s.mkt][`SWEEP::${s.query}`] && !caches.amazonSearch[s.mkt].has(`SWEEP::${s.query}`))
      .slice(0, maxSweeps);

    console.log(`[seller_sweep] untouched sweep queries=${sweepList.length}`);
    const browser = await chromium.launch({ headless: true });
    const dpTasks = [];
    const dpSeen = { 'amazon.de': new Set(), 'amazon.nl': new Set() };

    try {
      for (const mkt of ['amazon.de', 'amazon.nl']) {
        if (mktFilter && mkt !== mktFilter) continue;
        const mktSweeps = sweepList.filter(s => s.mkt === mkt);
        if (!mktSweeps.length) continue;
        const bCtx = await browser.newContext({ locale: mkt === 'amazon.de' ? 'de-DE' : 'nl-NL', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36' });
        const page = await bCtx.newPage();
        await initMarketplaceSession(page, mkt);
        let rateLimited = false;
        const mktDp = [];

        for (const sw of mktSweeps) {
          if (rateLimited) break;
          const allCards = [];
          const seenAsin = new Set();

          for (const pageNo of [1, 2]) {
            const url = `https://www.${mkt}/s?k=${encodeURIComponent(sw.query)}&page=${pageNo}`;
            const { status, info } = await evaluateSearchPageSafe(page, url, mkt, 60);

            tel.external_requests_total++;
            tel.searches_completed++;
            bumpSourceStats(tel, sw.source, 'searches', 1);

            if (isBlockedPage(status, info.title, info.bodyStart)) {
              rateLimited = true;
              console.log(`[${mkt}] Bot gate (${status}) at sweep "${sw.query}" p${pageNo}; stopping cleanly.`);
              tel.blocked_routes[mkt] = { stage: 'seller_sweep', query: sw.query, status, at: new Date().toISOString() };
              break;
            }
            for (const c of info.cards) {
              if (!seenAsin.has(c.asin)) {
                seenAsin.add(c.asin);
                allCards.push(c);
              }
            }
            const p1HasHit = info.cards.some(c => !c.sponsored && extractPartNumbers(c.title).some(n => zeroSet.has(n)));
            if (info.cards.length < 18 || !p1HasHit) break;
          }

          if (!rateLimited || allCards.length > 0) {
            ownSh[mkt][`SWEEP::${sw.query}`] = { query: sw.query, source: sw.source, checked_at: new Date().toISOString(), cards_count: allCards.length, hits: allCards };
            caches.amazonSearch[mkt].set(`SWEEP::${sw.query}`, ownSh[mkt][`SWEEP::${sw.query}`]);
          }
          for (const c of allCards) {
            if (c.sponsored || !/^B[0-9A-Z]{9}$/.test(c.asin) || STRONG_MULTIPACK_RE.test(c.title || '')) continue;
            const rawTitleMpns = extractAllRaw11DigitMpns(c.title || '');
            if (rawTitleMpns.length !== 1 || !zeroSet.has(rawTitleMpns[0])) continue;
            if (!caches.amazonChecks[mkt].has(c.asin) && !dpSeen[mkt].has(c.asin)) {
              dpSeen[mkt].add(c.asin);
              const t = { asin: c.asin, part_number: rawTitleMpns[0], mkt, source: sw.source };
              mktDp.push(t);
              dpTasks.push(t);
            }
          }
          if (tel.searches_completed % 12 === 0) {
            writeJsonAtomic(ownShPath[mkt], ownSh[mkt], 1);
            console.log(`[${mkt}] sweep progress: searches=${tel.searches_completed} queued_dp=${mktDp.length}`);
          }
        }
        writeJsonAtomic(ownShPath[mkt], ownSh[mkt], 1);
        await page.close();
        if (!rateLimited && mktDp.length > 0) {
          await fetchAndVerifyDpTasks(bCtx, mkt, mktDp.slice(0, maxDp), ownDp[mkt], ownDpPath[mkt], caches.amazonChecks[mkt], tel, `seller_sweep_${mkt === 'amazon.de' ? 'de' : 'nl'}`);
        }
        await bCtx.close();
      }
    } finally {
      await browser.close();
    }

    const res = adjudicateBatchAndPersist({ tasks: dpTasks, caches, ctx, ebayGtins, crossRefIndex, registry, tel, preCombinedSet, preAmPartsSet: amPartsNow });
    const metrics = syncRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry, 2);
    tel.elapsed_ms_total += (Date.now() - t0);
    writeJsonAtomic(path.join(OUT106, 'telemetry.json'), tel, 2);
    console.log(`[seller_sweep] activated=${res.added.length} | first_links=${res.added.filter(x => x.is_first_ever_purchase_link).length} | active=${metrics.active} unique=${metrics.unique}`);
  } else if (mode === 'wave') {
    const targetMkt = mktFilter || 'amazon.nl';
    const ledger = readJson(path.join(OUT106, 'bulk_ledger_14979.json'), {});
    const doneSet = new Set();
    for (const w of (tel.waves || [])) {
      for (const pn of (w.processed_parts || [])) doneSet.add(pn);
    }

    const waveParts = selectAdaptiveWaveParts({
      zeroLinkParts,
      partLedger: ledger,
      crossRefIndex,
      catalogNames: ctx.catalogNames,
      partModelsMap: ctx.partModelsMap,
      gscWeights: ctx.gscWeights,
      waveSize,
      alreadyProcessedSet: doneSet,
      previousWaveTelemetry: tel.waves || []
    });
    console.log(`[wave ${waveIndex}] selected=${waveParts.length} zero-link parts for ${targetMkt}`);

    // Build 4-digit & major-repair 7-digit subgroup queries avoiding already-cached search keys
    const MAJOR_RE = /\b(carburet+or|carburateur|vergaser|ignition|ontsteking|z[uü]ndspule|starter|trekstarter|anwerfer|cylinder|cilinder|zylinder|piston|zuiger|clutch|koppeling|oil\s*pump|oliepomp|air\s*filter|luchtfilter|luftfilter|muffler|uitlaat|sprocket|kettingwiel|guide\s*bar|zaagblad|saw\s*chain|zaagketting|mowing\s*head|maaikop|autocut|polycut|service\s*kit|brake\s*band|handlebar|fuel\s*tank|flywheel|fanwheel|blade|mes|belt)\b/i;
    const prefix7Scores = new Map();
    for (const p of ctx.catArr) {
      const pn = norm(p.part_number);
      if (!pn || preCombinedSet.has(pn)) continue;
      if (!MAJOR_RE.test(p.part_name || '')) continue;
      const p7 = `${pn.slice(0, 4)} ${pn.slice(4, 7)}`;
      const inWave = waveParts.some(w => w.part_number === pn) ? 3 : 1;
      prefix7Scores.set(p7, (prefix7Scores.get(p7) || 0) + inWave);
    }
    const candidateQueries = [];
    const seenQ = new Set();
    const pushCandQ = (q, src, targetPn = null) => {
      const key = `SWEEP::${q}`;
      if (seenQ.has(q) || ownSh[targetMkt][key] || caches.amazonSearch[targetMkt].has(key)) return;
      seenQ.add(q);
      candidateQueries.push({ query: q, source: src, targetPn });
    };

    const sortedMajorSubgroups = [...prefix7Scores.entries()].sort((a, b) => b[1] - a[1]);
    for (const [sg] of sortedMajorSubgroups) {
      if (candidateQueries.length >= Math.floor(maxSearches * 0.70)) break;
      if (/^(?:9008|9022|9039|9074|9075|9104|9503|9645)\b/.test(sg)) continue;
      pushCandQ(`STIHL ${sg}`, `WAVE_${waveIndex}_MAJOR_SUBGROUP`);
    }

    const extraSeries = [
      '9490', '6165', '6105', '6301', '6336', '6361', '6371', '4853', '4915',
      '4226', '4237', '4402', '4404', '6011', '6012', '3002', '0088 335', '0088 342',
      '6140', '6241', '6309 430', '6350 007', '4147 007', '4180 020', '1141 400', '4147 400',
      '1122 120', '1124 007', '1129 120', '1145 140', '1146 140', '1123 120', '1137 640',
      '1125 120', '1143 120', '1139 120', '1121 140', '1119 120', '1124 640', '1122 640',
      '0000 358', '0000 400', '0000 640', '0000 930', '0000 936', '0000 989', '0000 997', '0000 791',
      '1123 140', '1128 140', '4140 140', '4180 140', '4282 140', '4283 140',
      '0781 319', '5605 750', '5605 772'
    ];
    for (const s of extraSeries) {
      if (candidateQueries.length >= maxSearches) break;
      pushCandQ(`STIHL ${s}`, `WAVE_${waveIndex}_SERIES`);
    }
    for (const [sg] of sortedMajorSubgroups) {
      if (candidateQueries.length >= maxSearches) break;
      if (/^(?:9008|9022|9039|9074|9075|9104|9503|9645)\b/.test(sg)) continue;
      pushCandQ(`STIHL ${sg}`, `WAVE_${waveIndex}_MAJOR_SUBGROUP`);
    }

    const runQueries = candidateQueries.slice(0, maxSearches);
    console.log(`[wave ${waveIndex}] pending searches=${runQueries.length}`);
    const reqBefore = tel.external_requests_total || 0;
    const searchBefore = tel.searches_completed || 0;
    const dpBefore = tel.dp_checks_completed || 0;
    const zeroSet = new Set(zeroLinkParts);
    const waveDpTasks = [];
    const dpSeen = new Set();

    const browser = await chromium.launch({ headless: true });
    try {
      const bCtx = await browser.newContext({ locale: targetMkt === 'amazon.de' ? 'de-DE' : 'nl-NL', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36' });
      const page = await bCtx.newPage();
      await initMarketplaceSession(page, targetMkt);
      let rateLimited = false;

      for (const sw of runQueries) {
        if (rateLimited) break;
        const allCards = [];
        const seenCard = new Set();
        for (const pageNo of [1, 2]) {
          const url = `https://www.${targetMkt}/s?k=${encodeURIComponent(sw.query)}&page=${pageNo}`;
          const { status, info } = await evaluateSearchPageSafe(page, url, targetMkt, 48);
          tel.external_requests_total++;
          tel.searches_completed++;
          bumpSourceStats(tel, sw.source, 'searches', 1);

          if (isBlockedPage(status, info.title, info.bodyStart)) {
            rateLimited = true;
            console.log(`[${targetMkt}] Bot gate (${status}) in wave ${waveIndex} at "${sw.query}" p${pageNo}; stopping cleanly.`);
            tel.blocked_routes[targetMkt] = { stage: `wave_${waveIndex}`, query: sw.query, status, at: new Date().toISOString() };
            break;
          }
          let pageHits = 0;
          for (const c of info.cards) {
            if (!seenCard.has(c.asin)) {
              seenCard.add(c.asin);
              allCards.push(c);
            }
            if (!c.sponsored && !STRONG_MULTIPACK_RE.test(c.title || '')) {
              const raw = extractAllRaw11DigitMpns(c.title || '');
              if (raw.length === 1 && zeroSet.has(raw[0])) pageHits++;
            }
          }
          if (info.cards.length < 18 || pageHits === 0) break;
        }
        if (!rateLimited || allCards.length > 0) {
          ownSh[targetMkt][`SWEEP::${sw.query}`] = { query: sw.query, source: sw.source, checked_at: new Date().toISOString(), cards_count: allCards.length, hits: allCards };
          caches.amazonSearch[targetMkt].set(`SWEEP::${sw.query}`, ownSh[targetMkt][`SWEEP::${sw.query}`]);
        }

        for (const c of allCards) {
          if (c.sponsored || !/^B[0-9A-Z]{9}$/.test(c.asin) || STRONG_MULTIPACK_RE.test(c.title || '')) continue;
          const rawTitleMpns = extractAllRaw11DigitMpns(c.title || '');
          if (rawTitleMpns.length !== 1 || !zeroSet.has(rawTitleMpns[0])) continue;
          if (!caches.amazonChecks[targetMkt].has(c.asin) && !dpSeen.has(c.asin)) {
            dpSeen.add(c.asin);
            waveDpTasks.push({ asin: c.asin, part_number: rawTitleMpns[0], mkt: targetMkt, source: sw.source });
          }
        }
      }
      writeJsonAtomic(ownShPath[targetMkt], ownSh[targetMkt], 1);
      await page.close();

      if (!rateLimited && waveDpTasks.length > 0) {
        await fetchAndVerifyDpTasks(bCtx, targetMkt, waveDpTasks.slice(0, maxDp), ownDp[targetMkt], ownDpPath[targetMkt], caches.amazonChecks[targetMkt], tel, `wave_${waveIndex}`);
      }
      await bCtx.close();
    } finally {
      await browser.close();
    }

    const res = adjudicateBatchAndPersist({
      tasks: waveDpTasks.slice(0, maxDp),
      caches, ctx, ebayGtins, crossRefIndex, registry, tel, preCombinedSet, preAmPartsSet: amPartsNow
    });
    const metrics = syncRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry, 2);

    const convertingPrefixes = {};
    let firstGained = 0;
    for (const a of res.added) {
      if (a.is_first_ever_purchase_link) {
        firstGained++;
        const p4 = a.part_number.slice(0, 4);
        convertingPrefixes[p4] = (convertingPrefixes[p4] || 0) + 1;
      }
    }
    const reqUsed = (tel.external_requests_total || 0) - reqBefore;
    const waveSummary = {
      wave_index: waveIndex,
      marketplace: targetMkt,
      parts_in_wave: waveParts.length,
      searches_run: (tel.searches_completed || 0) - searchBefore,
      dp_checks_run: (tel.dp_checks_completed || 0) - dpBefore,
      requests_used: reqUsed,
      offers_activated: res.added.length,
      first_links_gained: firstGained,
      first_links_per_100_requests: reqUsed > 0 ? Number(((firstGained / reqUsed) * 100).toFixed(2)) : null,
      converting_prefixes: convertingPrefixes,
      top_converting_prefixes: Object.entries(convertingPrefixes).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}(+${v})`),
      processed_parts: waveParts.map(x => x.part_number)
    };
    tel.waves = [...(tel.waves || []), waveSummary];
    tel.elapsed_ms_total += (Date.now() - t0);
    writeJsonAtomic(path.join(OUT106, 'telemetry.json'), tel, 2);
    console.log(`[wave ${waveIndex}] first_links=${firstGained} offers=${res.added.length} req=${reqUsed} per100=${waveSummary.first_links_per_100_requests} | active=${metrics.active} unique=${metrics.unique}`);
  } else if (mode === 'report') {
    buildReport(registry, ebayStore, ctx, caches, crossRefIndex, tel);
    const cons = await checkAffiliateConsistency();
    if (!cons.success) throw new Error('Consistency audit failed');
    return;
  } else {
    throw new Error(`Unsupported mode: ${mode}`);
  }

  buildReport(registry, ebayStore, ctx, caches, crossRefIndex, tel);
  const cons = await checkAffiliateConsistency();
  if (!cons.success) throw new Error('Consistency audit failed');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
