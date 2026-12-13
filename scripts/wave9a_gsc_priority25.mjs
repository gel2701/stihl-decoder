/**
 * scripts/wave9a_gsc_priority25.mjs
 *
 * Wave 9A — GSC Intelligence & Top 25 Commercial Priority Landing Pages
 *
 * Analyseert uitsluitend werkelijk beschikbare GSC-exports en eigenaar-rapportages:
 * - data/gsc/gsc_export_2026-11-02_2026-11-29.json
 * - data/gsc/phase104_keyword_baseline.json
 * - src/seo/OwnerGscReports.js
 * - live/repo commerciële dekking (NL + DE)
 *
 * Verzin geen zoekvolumes, geen ontbrekende land-/apparaatsplitsingen en geen
 * indexatieaantallen buiten expliciete bronnen.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildKeywordMapping,
  buildWeeklyDigest,
  getQueryOpportunities,
  loadKeywordBaseline,
  SEARCH_INTENTS
} from '../src/seo/KeywordIntelligence.js';
import { getSearchConsoleConfigState } from '../src/seo/SearchConsoleClient.js';
import { getLatestOwnerGscReport } from '../src/seo/OwnerGscReports.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { collectBuyablePartsSnapshot } from '../src/databaseMonitor.js';
import { getDeModelPath, getDeModelPartsPath, isDeIndexableModel } from '../src/i18n/dePublication.js';
import { getSafeModelPath, getSafeModelPartsPath, getSafeModelSlug } from '../src/publicationRules.js';
import { VERIFIED_TECH_SPECS_REGISTRY } from '../src/data/verifiedTechSpecsRegistry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function main() {
  const db = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
  const gscConfig = getSearchConsoleConfigState(process.env);
  const syncReportPath = path.join(rootDir, 'reports', 'phase104c_gsc_sync.json');
  const syncReport = fs.existsSync(syncReportPath) ? JSON.parse(fs.readFileSync(syncReportPath, 'utf8')) : null;
  const ownerReport = getLatestOwnerGscReport();

  const baseline = loadKeywordBaseline();
  const mapping = buildKeywordMapping(baseline);
  const digest = buildWeeklyDigest(mapping);
  const opportunities = getQueryOpportunities(mapping);
  const buyableSnapshot = collectBuyablePartsSnapshot();
  const buyableSet = new Set(buyableSnapshot.buyable_part_numbers || []);
  const marketByPart = buyableSnapshot.marketplace_by_part || {};

  // Groepeer gemeten GSC-rijen per bestaande canonieke target_url
  const byTarget = new Map();
  for (const row of mapping.rows) {
    if (!row.target_url) continue;
    const baseTarget = row.target_url.split('?')[0];
    if (!byTarget.has(baseTarget)) {
      byTarget.set(baseTarget, {
        target_url: baseTarget,
        queries: [],
        impressions: 0,
        clicks: 0,
        weighted_pos_sum: 0,
        intents: new Set(),
        models: new Set(),
        part_numbers: new Set(),
        commercial_high_queries: 0,
        pos_4_20_queries: 0
      });
    }
    const entry = byTarget.get(baseTarget);
    entry.queries.push(row);
    entry.impressions += row.impressions || 0;
    entry.clicks += row.clicks || 0;
    if (Number.isFinite(row.average_position) && Number.isFinite(row.impressions)) {
      entry.weighted_pos_sum += row.average_position * row.impressions;
    }
    if (row.target_intent) entry.intents.add(row.target_intent);
    if (row.canonical_model) entry.models.add(row.canonical_model);
    if (row.part_number) entry.part_numbers.add(row.part_number);
    if (row.commercial_relevance === 'HIGH') entry.commercial_high_queries += 1;
    if (Number.isFinite(row.average_position) && row.average_position >= 4 && row.average_position <= 20) {
      entry.pos_4_20_queries += 1;
    }
  }

  const modelsByPath = new Map();
  const modelsByPartsPath = new Map();
  for (const m of (db.models || [])) {
    const mp = getSafeModelPath(m);
    const pp = getSafeModelPartsPath(m);
    if (mp) modelsByPath.set(mp, m);
    if (pp) modelsByPartsPath.set(pp, m);
  }

  const candidates = [];
  for (const [targetUrl, agg] of byTarget.entries()) {
    const avgPos = agg.impressions > 0 ? Number((agg.weighted_pos_sum / agg.impressions).toFixed(2)) : null;
    const ctr = agg.impressions > 0 ? Number((agg.clicks / agg.impressions).toFixed(4)) : null;

    let pageType = 'other';
    let model = null;
    if (targetUrl === '/') pageType = 'decoder_home';
    else if (targetUrl === '/onderdeelnummer/') pageType = 'parts_hub';
    else if (/^\/onderdeelnummer\/stihl-\d+\/$/.test(targetUrl)) pageType = 'parts_series_hub';
    else if (/^\/onderdeelnummer\/\d{11}\/$/.test(targetUrl)) pageType = 'part_detail';
    else if (targetUrl === '/onderdelen/') pageType = 'parts_search';
    else if (modelsByPartsPath.has(targetUrl)) {
      pageType = 'model_parts';
      model = modelsByPartsPath.get(targetUrl);
    } else if (modelsByPath.has(targetUrl)) {
      pageType = 'model';
      model = modelsByPath.get(targetUrl);
    } else if (/^\/[a-z-]+\/$/.test(targetUrl)) {
      pageType = 'category_hub';
    }

    // Bepaal commerciële geschiktheid op basis van echte voorraad aan actieve koopknoppen
    let nlBuyableParts = 0;
    let deBuyableParts = 0;
    let totalCatalogParts = 0;
    let hasRepairIntel = false;
    let deTwinUrl = null;
    let deIndexable = false;

    if (model) {
      const slug = getSafeModelSlug(model);
      const secs = PartCatalogResolver.getSectionsForModel(model, null, null, db);
      const pns = new Set();
      for (const s of secs) {
        for (const p of (s.parts || [])) {
          if (p.part_number) pns.add(p.part_number);
        }
      }
      totalCatalogParts = pns.size;
      for (const pn of pns) {
        if (buyableSet.has(pn)) {
          const mps = marketByPart[pn] || [];
          if (mps.some(mp => mp.endsWith('.nl') || mp === 'amazon.de')) nlBuyableParts += 1;
          if (mps.some(mp => mp.endsWith('.de'))) deBuyableParts += 1;
        }
      }
      hasRepairIntel = Boolean(VERIFIED_TECH_SPECS_REGISTRY[slug]?.repair_intelligence);
      deIndexable = isDeIndexableModel(model);
      deTwinUrl = pageType === 'model_parts' ? getDeModelPartsPath(model) : getDeModelPath(model);
    } else if (pageType === 'part_detail') {
      const pn = targetUrl.replace(/\D/g, '');
      totalCatalogParts = 1;
      const mps = marketByPart[pn] || [];
      nlBuyableParts = mps.some(mp => mp.endsWith('.nl') || mp === 'amazon.de') ? 1 : 0;
      deBuyableParts = mps.some(mp => mp.endsWith('.de')) ? 1 : 0;
      deTwinUrl = `/de/ersatzteil/${pn}/`;
      deIndexable = deBuyableParts > 0;
    } else if (pageType === 'decoder_home') {
      deTwinUrl = '/de/';
      deIndexable = true;
    }

    // Commerciële prioriteitsscore: uitsluitend gebaseerd op gemeten GSC-vertoningen,
    // posities 4-20 kansen, commerciële intentie en werkelijk aanwezige directe koopopties.
    const posBoost = (avgPos !== null && avgPos >= 4 && avgPos <= 20) ? 1.5 : 1.0;
    const intentBoost = agg.commercial_high_queries > 0 ? 1.8 : (pageType === 'model' && nlBuyableParts > 0 ? 1.35 : 1.0);
    const buyableFactor = (nlBuyableParts > 0 || pageType === 'parts_hub' || pageType === 'parts_search' || pageType === 'decoder_home') ? 1.0 : 0.25;
    const score = Number((agg.impressions * posBoost * intentBoost * buyableFactor + (agg.pos_4_20_queries * 5)).toFixed(2));

    candidates.push({
      target_url: targetUrl,
      de_twin_url: deTwinUrl,
      de_indexable: deIndexable,
      page_type: pageType,
      model_name: model ? model.model_name : null,
      impressions: agg.impressions,
      clicks: agg.clicks,
      ctr,
      average_position: avgPos,
      query_count: agg.queries.length,
      pos_4_20_queries: agg.pos_4_20_queries,
      commercial_high_queries: agg.commercial_high_queries,
      intents: [...agg.intents],
      total_catalog_parts: totalCatalogParts,
      nl_buyable_parts: nlBuyableParts,
      de_buyable_parts: deBuyableParts,
      has_repair_intel: hasRepairIntel,
      priority_score: score,
      top_queries: [...agg.queries]
        .sort((a, b) => (b.impressions || 0) - (a.impressions || 0))
        .slice(0, 5)
        .map(q => ({ query: q.query, impressions: q.impressions, clicks: q.clicks, position: q.average_position, intent: q.target_intent }))
    });
  }

  // Filter uit: niet-commerciële of niet-bestaande pagina's, maar behoud top 25 met hoogste commerciële kans
  const priority25 = candidates
    .filter(c => c.page_type !== 'other')
    .sort((a, b) => b.priority_score - a.priority_score || b.impressions - a.impressions)
    .slice(0, 25);

  const report = {
    schema_version: 'wave9a-gsc-priority25-v1',
    generated_at: new Date().toISOString(),
    gsc_authorization: {
      live_api_configured: gscConfig.status === 'CONFIGURED',
      live_api_status: syncReport?.status || gscConfig.status,
      reason: syncReport?.reason || 'Geen GSC API-credentials (GSC_ACCESS_TOKEN / GSC_SERVICE_ACCOUNT_JSON / OAuth refresh token) aanwezig in omgeving.',
      owner_interface_report_date: ownerReport?.collected_on || null,
      owner_reported_indexed_de_urls: ownerReport?.url_states?.filter(u => u.google_status === 'INDEXED').map(u => u.path) || []
    },
    available_export: {
      file: 'data/gsc/gsc_export_2026-11-02_2026-11-29.json',
      property: baseline.property,
      period: { start: baseline.measurement?.start, end: baseline.measurement?.end },
      property_totals: {
        impressions: baseline.measurement?.impressions ?? null,
        clicks: baseline.measurement?.clicks ?? null,
        ctr: baseline.measurement?.ctr ?? null,
        average_position: baseline.measurement?.average_position ?? null
      },
      visible_queries: baseline.measurement?.unique_queries_visible ?? 0,
      visible_query_impressions: baseline.measurement?.visible_query_impressions ?? 0,
      visible_query_clicks: baseline.measurement?.visible_query_clicks ?? 0
    },
    unavailable_without_live_gsc: [
      'Aparte 7-daagse, 28-daagse en 90-daagse API-vergelijkingen (alleen 28-daagse export 2026-11-02 t/m 2026-11-29 aanwezig)',
      'Landen-splitsing Nederland (NLD) vs Duitsland (DEU) op zoekwoord- en paginaniveau',
      'Apparaten-splitsing (Mobiel vs Desktop vs Tablet)',
      'Werkelijk vertoonde URL per zoekopdracht (voor exacte query/page-kannibalisatie)'
    ],
    opportunities_summary: {
      positions_4_20_count: opportunities.positions_4_20.length,
      positions_11_20_count: opportunities.positions_11_20.length,
      high_impressions_low_ctr_count: opportunities.high_impressions_low_ctr.length,
      without_landing_page_count: opportunities.without_landing_page.length,
      top_positions_4_20: opportunities.positions_4_20.slice(0, 20),
      top_high_impressions_low_ctr: opportunities.high_impressions_low_ctr.slice(0, 20),
      cannibalization: digest.cannibalization
    },
    priority_25_commercial_landing_pages: priority25
  };

  const outPath = path.join(rootDir, 'reports', 'wave9a_gsc_priority25.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(`✅ Wave 9A GSC Priority 25 written to ${path.relative(rootDir, outPath)}`);
  console.log(`   Live GSC API: ${report.gsc_authorization.live_api_status}`);
  console.log(`   Positions 4-20 queries: ${report.opportunities_summary.positions_4_20_count}`);
  console.log('   Top 25 Commercial Priority Landing Pages:');
  priority25.forEach((p, idx) => {
    console.log(`   ${String(idx + 1).padStart(2, ' ')}. ${p.target_url} [${p.page_type}] | impr=${p.impressions} clicks=${p.clicks} pos=${p.average_position} nl_buy=${p.nl_buyable_parts} de_buy=${p.de_buyable_parts}`);
  });
}

main();
