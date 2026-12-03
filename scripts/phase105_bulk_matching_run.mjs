#!/usr/bin/env node
/**
 * scripts/phase105_bulk_matching_run.mjs
 *
 * STIHLDecoder — Scalable Affiliate Bulk Matching Engine Runner
 *
 * Modes:
 *   --mode local_bulk      : Processes all 15,062+ zero-link parts across all cached indexes,
 *                            promotes 0-request proven matches, builds prioritized queues.
 *   --mode unchecked_cards : Verifies /dp/ pages for already-cached Amazon search cards
 *                            mentioning zero-link MPNs in title (0 search calls).
 *   --mode seller_sweep    : Runs scalable multi-card seller & series sweeps on Amazon NL/DE,
 *                            matches via InvertedProductIndex, and verifies candidate /dp/ pages.
 *   --mode report          : Builds PHASE105_BULK_ACTIVATION.json & PHASE105_BULK_MATCHING_REPORT.md.
 *
 * Never relaxes TwoGateVerifier, never bypasses CAPTCHA/429/503, never creates a competing registry.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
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
  loadUnifiedWorkspaceCaches,
  buildInvertedProductIndex,
  discoverTopStihlSellersAndSweepQueries,
  inspectApiIntegrationReadiness,
  adjudicateAmazonCandidate,
  processAllZeroLinkCatalogParts,
  computeScalabilityMetrics,
  scrubGeoSafe
} from '../src/affiliate/BulkMatchingEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT105 = path.join(ROOT, 'output', 'phase105_bulk');
const REGISTRY_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
const EBAY_PATH = path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json');
fs.mkdirSync(OUT105, { recursive: true });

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
  await sleep(marketplace === 'amazon.nl' ? 1200 : 850);
  await page.locator('#sp-cc-accept').click().catch(() => {});
  await sleep(350);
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
  for (const row of (p104b.priority_model_coverage || [])) {
    const k = modelKey(row.model);
    const tierBonus = row.tier === 'P1' ? 450 : (row.tier === 'P2' ? 280 : 160);
    gscWeights.set(k, tierBonus + Number(row.impressions || 0) + Number(row.query_count || 0) * 6);
    if (k === 'ms_200') gscWeights.set('020', gscWeights.get(k));
  }

  const modelNameByFid = new Map();
  for (const m of (stihlDb.models || [])) {
    const c = modelKey(m.slug || m.id);
    const alt = modelKey(m.id);
    modelNameByFid.set(c, m.model_name);
    modelNameByFid.set(alt, m.model_name);
  }

  const db = new Database(path.join(ROOT, 'data/stihl_database.db'), { readonly: true });
  const fitRows = db.prepare('SELECT DISTINCT canonical_model_id, part_number FROM model_part_fitments').all();
  db.close();

  const partModelsMap = new Map();
  const partFitKeysMap = new Map();
  for (const f of fitRows) {
    const pn = norm(f.part_number);
    if (!pn || !catalogSet.has(pn)) continue;
    const mid = modelKey(f.canonical_model_id);
    if (!partFitKeysMap.has(pn)) partFitKeysMap.set(pn, new Set());
    partFitKeysMap.get(pn).add(mid);
    const mName = modelNameByFid.get(mid);
    if (mName) {
      if (!partModelsMap.has(pn)) partModelsMap.set(pn, new Set());
      partModelsMap.get(pn).add(mName);
    }
  }

  // Remap gscWeights for partFitKeysMap lookup inside processAllZeroLink
  return { catalogSet, catalogNames, partModelsMap, partFitKeysMap, gscWeights };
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

function syncRegistryMetrics(registry) {
  const activeAll = registry.offers.filter(o => o.status === 'ACTIVE');
  const nl = activeAll.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length;
  const de = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const uniqueSet = new Set(activeAll.map(o => norm(o.part_number)));
  registry.phase = '105_bulk';
  registry.generated_at = new Date().toISOString();
  registry.policy = {
    ...registry.policy,
    pilot_name: 'Phase 105 Scalable Bulk Matching Engine',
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
  return readJson(path.join(OUT105, 'telemetry.json'), {
    started_at: new Date().toISOString(),
    baseline: null,
    runs: [],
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

    // Supersede SUSPENDED/RESEARCH_REQUIRED on same part+mkt if different ASIN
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
      await sleep(mkt === 'amazon.nl' ? 800 : 600);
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
      await sleep(mkt === 'amazon.nl' ? 850 : 600);
    } catch (err) {
      ownChecks[asin] = { asin, marketplace: mkt, error: String(err).slice(0, 140), checked_at: new Date().toISOString(), listed: false };
    }
  }
  writeJsonAtomic(ownChecksPath, ownChecks, 1);
  await page.close();
  return { processed, rateLimited };
}

function buildReport(registry, ebayStore, ctx, caches, tel) {
  const activeAll = registry.offers.filter(o => o.status === 'ACTIVE');
  const afterNl = activeAll.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length;
  const afterDe = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const afterAmParts = new Set(activeAll.map(o => norm(o.part_number)));
  const ebActive = (ebayStore.offers || []).filter(o => o.status === 'ACTIVE');
  const ebParts = new Set(ebActive.map(o => norm(o.part_number)));
  const afterComb = new Set([...afterAmParts, ...ebParts]);

  const base = tel.baseline || {
    amazon_nl: 1524, amazon_de: 1786, amazon_active_total: 3310, amazon_unique_parts: 2037,
    ebay_active: 7894, ebay_unique_parts: 1794, combined_unique_parts: 3418, zero_link_parts: 15062
  };
  const p105Offers = activeAll.filter(o => /^Phase 105:/.test(o.status_reason || ''));
  const zeroReqActs = readJson(path.join(OUT105, 'zero_request_activations.json'), []);
  const allActs = readJson(path.join(OUT105, 'bulk_activations.json'), []);

  const zeroReqUniqueFirst = new Set(zeroReqActs.filter(x => x.is_first_ever_purchase_link).map(x => x.part_number)).size;
  const firstLinksGained = afterComb.size - base.combined_unique_parts;
  const ledgerSummary = readJson(path.join(OUT105, 'bulk_summary.json'), {});
  const apiStatus = inspectApiIntegrationReadiness();

  const bottlenecks = [];
  if (!apiStatus.ebay_browse_api.ready) {
    bottlenecks.push('Geen EBAY_CLIENT_ID / EBAY_CLIENT_SECRET lokaal ingesteld: eBay Browse API bulk-uitbreiding en aspect-verrijking op 149 gecachte eBay NEEDS_EVIDENCE-kandidaten (eBay.nl / eBay.de) zijn lokaal geblokkeerd.');
  }
  if (!apiStatus.amazon_creators_api.ready) {
    bottlenecks.push('Geen Amazon Creators API credentials (AMAZON_CREATORS_API_KEY / SECRET) actief: ontdekking en verificatie op Amazon verlopen via rate-limited browser-routes i.p.v. officiële batch-API.');
  }
  bottlenecks.push('Exact 1-op-1 MPN-eis & ontbrekende fabrikantnummers in leverancierstitels: veel resterende zero-link onderdelen zijn kleine OEM-bevestigingsdelen of pakkingen zonder gepubliceerd 11-cijferig STIHL-nummer in de marktplaatsspecs.');
  bottlenecks.push('Strikte single-unit & niet-conflicterende MPN-regels: multi-MPN SEO-titels zonder bewezen STIHL supersession-relatie blijven fail-closed geblokkeerd.');

  const scalability = computeScalabilityMetrics({
    partsProcessedCount: base.zero_link_parts,
    firstLinksGained,
    newOffersTotal: p105Offers.length,
    zeroRequestFirstLinks: zeroReqUniqueFirst,
    zeroRequestOffers: zeroReqActs.length,
    externalRequestsTotal: tel.external_requests_total || 0,
    durationMs: tel.elapsed_ms_total || 60000,
    bySource: tel.by_source || {},
    apiUsage: {
      amazon_creators_calls: 0,
      ebay_browse_calls: 0,
      playwright_search_requests: tel.searches_completed || 0,
      playwright_dp_requests: tel.dp_checks_completed || 0,
      total_external_requests: tel.external_requests_total || 0,
      api_readiness: apiStatus
    },
    remainingBottlenecks: bottlenecks
  });

  // Check provenance-reconfirmed STIHL supersessions linking uncovered parts to purchasable replacements
  const supersessionRelations = loadSupersessionRelations();
  const activeReplacementLinks = [];
  for (const r of supersessionRelations) {
    if (r.provenance_status !== 'PROVENANCE_RECONFIRMED' || !r.public_active) continue;
    const f = norm(r.from_part);
    const res = resolveVerifiedReplacementForPart(f, {
      relations: supersessionRelations,
      verifiedRegistry: { offers: registry.offers, getOffers: pn => registry.offers.filter(o => norm(o.part_number) === pn) },
      ebayCachedOffers: caches.ebayMap
    });
    if (res.has_supersession && res.replacement_offers.length > 0 && !afterComb.has(f)) {
      activeReplacementLinks.push({
        from_part: f,
        to_part: res.to_part,
        replacement_offers_count: res.replacement_offers.length,
        source_document: res.source_document
      });
    }
  }

  const activationDoc = {
    phase: '105_bulk',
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
      new_offers_total: p105Offers.length,
      new_nl_offers: afterNl - base.amazon_nl,
      new_de_offers: afterDe - base.amazon_de,
      new_unique_amazon_parts: afterAmParts.size - base.amazon_unique_parts,
      first_ever_purchase_parts_count: firstLinksGained
    },
    zero_request_activations_count: zeroReqActs.length,
    zero_request_first_links_count: zeroReqUniqueFirst,
    bulk_catalog_processing: ledgerSummary,
    supersession_verified_replacements_exposed: activeReplacementLinks,
    scalability,
    blocked_routes: tel.blocked_routes || {},
    activations: allActs
  };
  writeJsonAtomic(path.join(OUT105, 'PHASE105_BULK_ACTIVATION.json'), activationDoc, 2);

  const sourceRows = Object.entries(scalability.by_source || {})
    .map(([src, st]) => `| \`${src}\` | ${st.searches || 0} | ${st.dp_checks || 0} | ${st.offers_activated || 0} | ${st.first_links || 0} |`)
    .join('\n') || '| — | 0 | 0 | 0 | 0 |';

  const md = `# STIHLDecoder — Affiliate Bulk Matching Engine Rapport

## 1. Nulmeting → Eindstand (Centraal Affiliate-Register)

| KPI | Voor (Fase 104) | Na (Bulk Engine) | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | ${base.amazon_nl} | ${afterNl} | +${afterNl - base.amazon_nl} |
| Amazon.de ACTIVE | ${base.amazon_de} | ${afterDe} | +${afterDe - base.amazon_de} |
| **Amazon totaal ACTIVE** | **${base.amazon_active_total}** | **${activeAll.length}** | **+${p105Offers.length}** |
| **Unieke Amazon-onderdelen** | **${base.amazon_unique_parts}** | **${afterAmParts.size}** | **+${afterAmParts.size - base.amazon_unique_parts}** |
| **Gecombineerde kooplinks (\`Amazon ∪ eBay\`)** | **${base.combined_unique_parts}** | **${afterComb.size}** | **+${firstLinksGained}** |
| eBay ACTIVE (ongewijzigd behouden) | ${ebActive.length} (${ebParts.size} ond.) | ${ebActive.length} (${ebParts.size} ond.) | 0 |
| **Activatie zonder nieuwe externe zoekopdracht** | — | **${zeroReqUniqueFirst} unieke eerste kooplinks** (${zeroReqActs.length} offers) | **+${zeroReqActs.length}** |
| **Officiële STIHL-vervangers gekoppeld in UI** | — | **${activeReplacementLinks.length}** bewezen vervangingsrelaties | — |

## 2. Schaalbaarheidsmetrieken & API-verbruik

- **Verwerkte zero-link catalogusonderdelen**: **${scalability.parts_processed}**
- **Nieuwe eerste kooplinks per 1.000 verwerkte onderdelen**: **${scalability.first_links_per_1000_parts}**
- **Nieuwe eerste kooplinks per 100 externe requests (totaal / incrementeel extern)**: **${scalability.first_links_per_100_external_requests_total ?? '∞ (0 extern)'}** / **${scalability.first_links_per_100_external_requests_incremental}**
- **Nieuwe eerste kooplinks per uur verwerking**: **${scalability.first_links_per_hour}** (looptijd: ${scalability.elapsed_minutes} min)
- **Externe requests totaal**: **${scalability.external_requests_total}** (${tel.searches_completed || 0} bulk-searches + ${tel.dp_checks_completed || 0} \`/dp/\`-controles)
- **API-verbruik & beschikbaarheid**: Amazon Creators API calls = **0** (status: \`${apiStatus.amazon_creators_api.mode}\`), eBay Browse API calls = **0** (credentials aanwezig: \`${apiStatus.ebay_browse_api.ready}\`)

### Opbrengst per bron

| Bron | Bulk-searches | \`/dp/\`-checks | Offers geactiveerd | Nieuwe eerste kooplinks |
|---|---:|---:|---:|---:|
${sourceRows}

## 3. Verwerking van alle ${base.zero_link_parts} onderdelen zonder kooplink

\`\`\`json
${JSON.stringify(ledgerSummary.status_summary || {}, null, 2)}
\`\`\`

## 4. Resterende beperkingen die opschaling tegenhouden

${bottlenecks.map(b => `- ${b}`).join('\n')}
`;
  fs.writeFileSync(path.join(OUT105, 'PHASE105_BULK_MATCHING_REPORT.md'), md, 'utf8');
  console.log('Report summary:', JSON.stringify(activationDoc.after, null, 2));
  console.log('Scalability:', JSON.stringify(scalability, null, 2));
}

async function main() {
  const t0 = Date.now();
  const mode = argVal('--mode', 'local_bulk');
  const maxSweeps = Number(argVal('--max-sweeps', '70')) || 70;
  const maxDp = Number(argVal('--max-dp', '300')) || 300;
  const mktFilter = argVal('--mkt', null);

  const registry = readJson(REGISTRY_PATH);
  const ebayStore = loadEbayOfferStore(EBAY_PATH);
  const ebayGtins = loadEbayGtins(ebayStore);
  const ctx = await loadCatalogContext();
  const caches = loadUnifiedWorkspaceCaches(ROOT);

  // Merge Phase 105 own caches so incremental runs resume cleanly
  const ownDpPath = {
    'amazon.nl': path.join(OUT105, 'product_checks_amazon_nl.json'),
    'amazon.de': path.join(OUT105, 'product_checks_amazon_de.json')
  };
  const ownShPath = {
    'amazon.nl': path.join(OUT105, 'search_hits_amazon_nl.json'),
    'amazon.de': path.join(OUT105, 'search_hits_amazon_de.json')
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
  caches.ebayMap = new Map();
  for (const o of ebayStore.offers) {
    if (o.status !== 'ACTIVE') continue;
    const pn = norm(o.part_number);
    if (!caches.ebayMap.has(pn)) caches.ebayMap.set(pn, []);
    caches.ebayMap.get(pn).push(o);
  }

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
      zero_link_parts: zeroLinkParts.length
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

  if (mode === 'local_bulk') {
    const res = processAllZeroLinkCatalogParts({
      zeroLinkParts,
      invertedIndex,
      catalogSet: ctx.catalogSet,
      catalogNames: ctx.catalogNames,
      partModelsMap: ctx.partModelsMap,
      gscWeights: ctx.gscWeights,
      ebayGtins,
      registry,
      approvedBrandsSet: null
    });

    const added = applyPromotions(registry, res.zero_request_promotions, {
      sourceKey: 'local_inverted_dp_cache',
      tel,
      preCombinedSet,
      preAmPartsSet: amPartsNow
    });
    const metrics = syncRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry, 2);

    const prevZero = readJson(path.join(OUT105, 'zero_request_activations.json'), []);
    writeJsonAtomic(path.join(OUT105, 'zero_request_activations.json'), [...prevZero, ...added], 2);
    const prevAll = readJson(path.join(OUT105, 'bulk_activations.json'), []);
    writeJsonAtomic(path.join(OUT105, 'bulk_activations.json'), [...prevAll, ...added], 2);

    writeJsonAtomic(path.join(OUT105, 'bulk_summary.json'), {
      generated_at: new Date().toISOString(),
      zero_link_processed_count: res.zero_link_processed_count,
      inverted_index_stats: invertedIndex.stats,
      status_summary: res.status_summary,
      unchecked_dp_queue_count: res.external_dp_queue.length,
      external_search_queue_count: res.external_search_queue.length,
      ebay_api_queue_count: res.ebay_api_queue.length,
      registry_after: metrics
    }, 2);
    writeJsonAtomic(path.join(OUT105, 'bulk_ledger_15062.json'), res.part_ledger, 1);
    writeJsonAtomic(path.join(OUT105, 'external_queue.json'), {
      generated_at: new Date().toISOString(),
      unchecked_dp_queue: res.external_dp_queue,
      ebay_api_queue: res.ebay_api_queue,
      top_search_queue_1000: res.external_search_queue.slice(0, 1000),
      seller_discovery: discoverTopStihlSellersAndSweepQueries({ amazonOffers: registry.offers, ebayOffers: ebayStore.offers })
    }, 1);

    tel.elapsed_ms_total += (Date.now() - t0);
    writeJsonAtomic(path.join(OUT105, 'telemetry.json'), tel, 2);
    console.log(`[local_bulk] zero-request promoted=${added.length} (${new Set(added.map(a => a.part_number)).size} parts) | active=${metrics.active} unique=${metrics.unique}`);
  } else if (mode === 'unchecked_cards') {
    const extQueue = readJson(path.join(OUT105, 'external_queue.json'), { unchecked_dp_queue: [] });
    const dpQueue = extQueue.unchecked_dp_queue || [];
    const tasksByMkt = { 'amazon.de': [], 'amazon.nl': [] };
    const seen = { 'amazon.de': new Set(), 'amazon.nl': new Set() };
    for (const item of dpQueue) {
      if (!zeroLinkParts.includes(item.part_number)) continue;
      for (const c of (item.cards || [])) {
        if (mktFilter && c.mkt !== mktFilter) continue;
        if (STRONG_MULTIPACK_RE.test(c.title || '')) continue;
        if (!seen[c.mkt].has(c.asin)) {
          seen[c.mkt].add(c.asin);
          tasksByMkt[c.mkt].push({ asin: c.asin, part_number: item.part_number });
        }
      }
    }

    const browser = await chromium.launch({ headless: true });
    try {
      for (const mkt of ['amazon.de', 'amazon.nl']) {
        if (mktFilter && mkt !== mktFilter) continue;
        const list = tasksByMkt[mkt].slice(0, maxDp);
        if (!list.length) continue;
        const bCtx = await browser.newContext({ locale: 'nl-NL', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36' });
        await fetchAndVerifyDpTasks(bCtx, mkt, list, ownDp[mkt], ownDpPath[mkt], caches.amazonChecks[mkt], tel, `unchecked_card_${mkt === 'amazon.de' ? 'de' : 'nl'}`);
        await bCtx.close();
      }
    } finally {
      await browser.close();
    }

    // Re-index & adjudicate newly checked /dp/ pages!
    const activeAfterFetch = registry.offers.filter(o => o.status === 'ACTIVE');
    const activeBySlot = new Set(activeAfterFetch.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));
    const activeByAsinMkt = new Map(activeAfterFetch.map(o => [`${o.marketplace || 'amazon.nl'}|${o.asin}`, norm(o.part_number)]));
    const usedKs = new Set(registry.offers.map(o => o.kill_switch_id).filter(Boolean));
    const newlyPromoted = [];

    for (const mkt of ['amazon.de', 'amazon.nl']) {
      for (const t of tasksByMkt[mkt].slice(0, maxDp)) {
        const pn = t.part_number;
        if (activeBySlot.has(`${pn}|${mkt}`)) continue;
        const ck = caches.amazonChecks[mkt].get(t.asin);
        const adj = adjudicateAmazonCandidate({
          pn, mkt, asin: t.asin, check: ck,
          catalogSet: ctx.catalogSet, catalogNames: ctx.catalogNames, partModelsMap: ctx.partModelsMap,
          ebayGtins, dealerRec: caches.dealerMerged[pn] || null, archiveDossier: caches.archiveDossiers[pn] || null,
          usedKillSwitches: usedKs, activeByAsinMkt, statusPrefix: 'Phase 105: Bulk (Unchecked Card)'
        });
        if (adj.ok) {
          activeBySlot.add(`${pn}|${mkt}`);
          activeByAsinMkt.set(`${mkt}|${t.asin}`, pn);
          usedKs.add(adj.record.kill_switch_id);
          newlyPromoted.push(adj.record);
        }
      }
    }

    const addedNl = applyPromotions(registry, newlyPromoted.filter(r => r.marketplace === 'amazon.nl'), {
      sourceKey: 'unchecked_card_nl',
      tel, preCombinedSet, preAmPartsSet: amPartsNow
    });
    const addedDe = applyPromotions(registry, newlyPromoted.filter(r => r.marketplace === 'amazon.de'), {
      sourceKey: 'unchecked_card_de',
      tel, preCombinedSet, preAmPartsSet: amPartsNow
    });
    const added = [...addedNl, ...addedDe];
    const metrics = syncRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry, 2);
    const prevAll = readJson(path.join(OUT105, 'bulk_activations.json'), []);
    writeJsonAtomic(path.join(OUT105, 'bulk_activations.json'), [...prevAll, ...added], 2);
    tel.elapsed_ms_total += (Date.now() - t0);
    writeJsonAtomic(path.join(OUT105, 'telemetry.json'), tel, 2);
    console.log(`[unchecked_cards] promoted=${added.length} | active=${metrics.active} unique=${metrics.unique}`);
  } else if (mode === 'seller_sweep') {
    const discovery = discoverTopStihlSellersAndSweepQueries({ amazonOffers: registry.offers, ebayOffers: ebayStore.offers });
    const zeroSet = new Set(zeroLinkParts);
    const sweepList = discovery.sweep_queries
      .filter(s => !mktFilter || s.mkt === mktFilter)
      .filter(s => !ownSh[s.mkt][`SWEEP::${s.query}`])
      .slice(0, maxSweeps);

    console.log(`[seller_sweep] pending sweep queries=${sweepList.length}`);
    const browser = await chromium.launch({ headless: true });
    const dpTargets = { 'amazon.de': [], 'amazon.nl': [] };
    const dpSeen = { 'amazon.de': new Set(), 'amazon.nl': new Set() };

    try {
      for (const mkt of ['amazon.de', 'amazon.nl']) {
        const mktSweeps = sweepList.filter(s => s.mkt === mkt);
        if (!mktSweeps.length) continue;
        const bCtx = await browser.newContext({ locale: 'nl-NL', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36' });
        const page = await bCtx.newPage();
        await initMarketplaceSession(page, mkt);
        let rateLimited = false;

        for (const sw of mktSweeps) {
          if (rateLimited) break;
          const allCards = [];
          const seenAsin = new Set();

          for (const pageNo of [1, 2, 3]) {
            const url = `https://www.${mkt}/s?k=${encodeURIComponent(sw.query)}&page=${pageNo}`;
            const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
            await sleep(mkt === 'amazon.nl' ? 900 : 600);
            const status = resp ? resp.status() : 200;
            const info = await page.evaluate(() => ({
              title: document.title || '',
              bodyStart: (document.body.innerText || '').slice(0, 750),
              cards: [...document.querySelectorAll('div[data-component-type="s-search-result"]')].slice(0, 60).map(card => {
                const text = (card.innerText || '').replace(/\s+/g, ' ');
                const href = card.querySelector('a[href*="/dp/"]')?.getAttribute('href') || '';
                const asinFromHref = (href.match(/\/dp\/([A-Z0-9]{10})/) || [])[1] || null;
                return {
                  asin: card.getAttribute('data-asin') || asinFromHref,
                  title: ((card.querySelector('h2')?.innerText) || '').replace(/\s+/g, ' ').slice(0, 220),
                  sponsored: /Gesponsord|Sponsored|Gesponsert/i.test(text)
                };
              }).filter(c => c.asin)
            }));

            tel.external_requests_total++;
            tel.searches_completed++;
            bumpSourceStats(tel, sw.source, 'searches', 1);

            if (isBlockedPage(status, info.title, info.bodyStart)) {
              rateLimited = true;
              console.log(`[${mkt}] Bot gate (${status}) at seller sweep "${sw.query}" p${pageNo}; stopping cleanly.`);
              tel.blocked_routes[mkt] = { stage: 'seller_sweep', query: sw.query, status, at: new Date().toISOString() };
              break;
            }
            for (const c of info.cards) {
              if (!seenAsin.has(c.asin)) {
                seenAsin.add(c.asin);
                allCards.push(c);
              }
            }
            // Only fetch page 2 if page 1 had >= 18 non-sponsored cards and already produced >= 1 zero-link hit
            const p1HasHit = info.cards.some(c => !c.sponsored && extractPartNumbers(c.title).some(n => zeroSet.has(n)));
            if (info.cards.length < 18 || !p1HasHit) break;
          }

          ownSh[mkt][`SWEEP::${sw.query}`] = {
            query: sw.query,
            source: sw.source,
            checked_at: new Date().toISOString(),
            cards_count: allCards.length,
            hits: allCards
          };
          for (const c of allCards) {
            if (c.sponsored || !/^B[0-9A-Z]{9}$/.test(c.asin) || STRONG_MULTIPACK_RE.test(c.title || '')) continue;
            const titleMpns = extractPartNumbers(c.title || '').filter(n => zeroSet.has(n));
            if (titleMpns.length !== 1) continue; // Exact single candidate in title!
            const pn = titleMpns[0];
            if (!caches.amazonChecks[mkt].has(c.asin) && !dpSeen[mkt].has(c.asin)) {
              dpSeen[mkt].add(c.asin);
              dpTargets[mkt].push({ asin: c.asin, part_number: pn, source: sw.source });
            }
          }
          if (tel.searches_completed % 15 === 0) {
            writeJsonAtomic(ownShPath[mkt], ownSh[mkt], 1);
            console.log(`[${mkt}] sweep progress: cards queued dp=${dpTargets[mkt].length}`);
          }
        }
        writeJsonAtomic(ownShPath[mkt], ownSh[mkt], 1);
        await page.close();

        if (!rateLimited && dpTargets[mkt].length > 0) {
          await fetchAndVerifyDpTasks(bCtx, mkt, dpTargets[mkt].slice(0, maxDp), ownDp[mkt], ownDpPath[mkt], caches.amazonChecks[mkt], tel, `seller_sweep_${mkt === 'amazon.de' ? 'de' : 'nl'}`);
        }
        await bCtx.close();
      }
    } finally {
      await browser.close();
    }

    // Adjudicate all queued/checked sweep items!
    const activeNow = registry.offers.filter(o => o.status === 'ACTIVE');
    const activeBySlot = new Set(activeNow.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));
    const activeByAsinMkt = new Map(activeNow.map(o => [`${o.marketplace || 'amazon.nl'}|${o.asin}`, norm(o.part_number)]));
    const usedKs = new Set(registry.offers.map(o => o.kill_switch_id).filter(Boolean));

    for (const mkt of ['amazon.de', 'amazon.nl']) {
      for (const task of dpTargets[mkt].slice(0, maxDp)) {
        const pn = task.part_number;
        if (activeBySlot.has(`${pn}|${mkt}`)) continue;
        const ck = caches.amazonChecks[mkt].get(task.asin);
        if (!ck) continue;
        const adj = adjudicateAmazonCandidate({
          pn, mkt, asin: task.asin, check: ck,
          catalogSet: ctx.catalogSet, catalogNames: ctx.catalogNames, partModelsMap: ctx.partModelsMap,
          ebayGtins, dealerRec: caches.dealerMerged[pn] || null, archiveDossier: caches.archiveDossiers[pn] || null,
          usedKillSwitches: usedKs, activeByAsinMkt, statusPrefix: `Phase 105: Bulk (${task.source})`
        });
        if (adj.ok) {
          activeBySlot.add(`${pn}|${mkt}`);
          activeByAsinMkt.set(`${mkt}|${task.asin}`, pn);
          usedKs.add(adj.record.kill_switch_id);
          const added = applyPromotions(registry, [adj.record], {
            sourceKey: task.source,
            tel, preCombinedSet, preAmPartsSet: amPartsNow
          });
          if (added.length > 0) {
            const prevAll = readJson(path.join(OUT105, 'bulk_activations.json'), []);
            writeJsonAtomic(path.join(OUT105, 'bulk_activations.json'), [...prevAll, ...added], 2);
          }
        }
      }
    }

    const metrics = syncRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry, 2);
    tel.elapsed_ms_total += (Date.now() - t0);
    writeJsonAtomic(path.join(OUT105, 'telemetry.json'), tel, 2);
    console.log(`[seller_sweep] active=${metrics.active} unique=${metrics.unique} | requests=${tel.external_requests_total}`);
  } else if (mode === 'report') {
    buildReport(registry, ebayStore, ctx, caches, tel);
    const cons = await checkAffiliateConsistency();
    if (!cons.success) throw new Error('Consistency audit failed');
    return;
  } else {
    throw new Error(`Unsupported mode: ${mode}`);
  }

  buildReport(registry, ebayStore, ctx, caches, tel);
  const cons = await checkAffiliateConsistency();
  if (!cons.success) throw new Error('Consistency audit failed');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
