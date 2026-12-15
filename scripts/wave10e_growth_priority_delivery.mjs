#!/usr/bin/env node
/**
 * scripts/wave10e_growth_priority_delivery.mjs
 *
 * Wave 10E §3/§4/§5 — measures where the next *first* buy option is and hands
 * the matching evidence rows to the Amazon owner in the existing delivery
 * format.
 *
 * What it does:
 *  1. reads the live production coverage (`marketplace_by_part` = the combined
 *     Amazon + eBay coverage per part);
 *  2. joins it with the existing Wave 10D evidence rows (no re-extraction);
 *  3. ranks per the owner order: no buy option, no German buy option, eBay
 *     without Amazon, GSC models, maintenance, repair, service kits;
 *  4. writes the measurement plus a capped delivery file for Agent 1.
 *
 * What it never does: activate an offer, change a matching rule, call eBay or
 * Amazon, or invent evidence. Every row keeps the evidence state of Wave 10D.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import {
  evaluateGrowthOpportunity,
  firstBuyEfficiency,
  rankFirstBuyQueue,
  rankGrowthOpportunities
} from '../src/affiliate/GrowthPriority.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDirArg = process.argv.find(arg => arg.startsWith('--out-dir='));
const OUT_DIR = outDirArg ? path.resolve(ROOT, outDirArg.slice('--out-dir='.length)) : path.join(ROOT, 'output', 'wave10e');
const OUT_SLUG = path.basename(OUT_DIR);
const PHASE = (process.argv.find(arg => arg.startsWith('--phase='))?.slice('--phase='.length)) || OUT_SLUG.toUpperCase();
const previousMeasurement = OUT_SLUG === 'wave10e' ? null : readJson('output/wave10e/wave10e_growth_priorities.json', null);
const COVERAGE_URL = 'https://www.stihldecoder.nl/api/database-monitor/coverage.json';
const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const MAX_DELIVERY_ROWS = 400;

const noLive = process.argv.includes('--no-live');

function readJson(relativePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchJson(url, timeoutMs = 15000) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const coverage = noLive ? null : await fetchJson(COVERAGE_URL);
const buyable = noLive ? null : await fetchJson(BUYABLE_URL);

const evidenceExpansion = readJson('output/wave10d/wave10d_commercial_evidence_expansion.json', {});
const delivery = readJson('output/wave10d/wave10d_candidate_delivery.json', { candidates: [] });
const knowledge = readJson('output/wave8i/wave10d_knowledge_verification.json', {});
const knowledgeSupplemental = readJson('data/knowledge_bank_supplemental.json', {});
const dailyReport = readJson('output/dual-market/DUAL_MARKET_REPORT.json', {});

const marketplaceByPart = buyable?.marketplace_by_part && typeof buyable.marketplace_by_part === 'object'
  ? buyable.marketplace_by_part
  : {};

const partsByMarketLabel = {};
let noDeBuyOption = 0;
let noNlBuyOption = 0;
let ebayWithoutAmazon = 0;
let amazonWithoutEbay = 0;
let bothProviders = 0;
let nlOnly = 0;
let deOnly = 0;

for (const [, rawMarkets] of Object.entries(marketplaceByPart)) {
  const markets = Array.isArray(rawMarkets) ? rawMarkets : [];
  const opportunity = evaluateGrowthOpportunity({ partNumber: '00000000000', marketplaces: markets });
  const key = opportunity.coverage.markets.join('+') || 'NONE';
  partsByMarketLabel[key] = (partsByMarketLabel[key] || 0) + 1;
  if (!opportunity.has_de_buy_option) noDeBuyOption += 1;
  if (!opportunity.has_nl_buy_option) noNlBuyOption += 1;
  if (opportunity.has_ebay && !opportunity.has_amazon) ebayWithoutAmazon += 1;
  if (opportunity.has_amazon && !opportunity.has_ebay) amazonWithoutEbay += 1;
  if (opportunity.has_amazon && opportunity.has_ebay) bothProviders += 1;
  if (opportunity.has_nl_buy_option && !opportunity.has_de_buy_option) nlOnly += 1;
  if (opportunity.has_de_buy_option && !opportunity.has_nl_buy_option) deOnly += 1;
}

// Join the existing Wave 10D evidence rows with the live coverage per part.
const opportunities = [];
for (const candidate of (delivery.candidates || [])) {
  const markets = Array.isArray(marketplaceByPart[candidate.part_number]) ? marketplaceByPart[candidate.part_number] : [];
  const opportunity = evaluateGrowthOpportunity({
    partNumber: candidate.part_number,
    marketplaces: markets,
    productionAvailable: buyable !== null
  });
  opportunities.push({
    ...candidate,
    primary_priority: opportunity.primary_priority,
    primary_label: opportunity.primary_label,
    priorities: opportunity.priorities,
    growth_coverage: opportunity.coverage,
    growth_flags: {
      has_any_buy_option: opportunity.has_any_buy_option,
      has_de_buy_option: opportunity.has_de_buy_option,
      has_nl_buy_option: opportunity.has_nl_buy_option,
      has_amazon: opportunity.has_amazon,
      has_ebay: opportunity.has_ebay
    },
    has_any_buy_option: opportunity.has_any_buy_option,
    has_de_buy_option: opportunity.has_de_buy_option,
    has_nl_buy_option: opportunity.has_nl_buy_option,
    has_amazon: opportunity.has_amazon,
    has_ebay: opportunity.has_ebay
  });
}

const ranked = rankGrowthOpportunities(opportunities, { limit: MAX_DELIVERY_ROWS });

const catalogParts = Number(coverage?.catalog_parts ?? 0);
const buyableParts = Number(buyable?.unique_parts_count ?? coverage?.combined?.country_union_unique_parts ?? 0);
const catalogWithoutBuyOption = catalogParts > 0 ? Math.max(0, catalogParts - buyableParts) : null;

const gscModels = Array.isArray(coverage?.gsc_priority_coverage?.models) ? coverage.gsc_priority_coverage.models : [];
const gscGap = gscModels
  .map(model => ({
    model: model.model,
    tier: model.tier,
    parts: Number(model.parts || 0),
    buyable_parts: Number(model.buyable_parts || 0),
    gap_parts: Math.max(0, Number(model.parts || 0) - Number(model.buyable_parts || 0))
  }))
  .sort((a, b) => b.gap_parts - a.gap_parts);

const efficiency = firstBuyEfficiency({
  apiCalls: dailyReport?.execution?.api_calls ?? 0,
  firstDeBuyableParts: dailyReport?.execution?.first_de_buyable_parts_added ?? 0,
  firstNlBuyableParts: dailyReport?.execution?.first_nl_buyable_parts_added ?? 0
});

// Query order for the next eBay run: catalog parts where one call can create a
// first buy option. Fitments supply the diagram section and the model, so the
// owner order (no buy link, no DE, GSC model, maintenance, repair, service kit)
// is applied to the real catalog instead of a sample.
const catalogDoc = readJson('data/parts_catalog.json', { parts: [] });
const catalogPartsList = Array.isArray(catalogDoc.parts) ? catalogDoc.parts : [];
const fitmentIndexDoc = readJson('data/model_part_fitments.json', { shards: [] });
const gscModelIds = new Set(gscModels.map(model => String(model.model || '').replace(/\s+/g, '').toUpperCase()));
const partMeta = new Map();

for (const shard of (Array.isArray(fitmentIndexDoc.shards) ? fitmentIndexDoc.shards : [])) {
  const filePath = path.join(ROOT, 'data', String(shard.file_path || ''));
  if (!shard.file_path || !fs.existsSync(filePath)) continue;
  const text = zlib.gunzipSync(fs.readFileSync(filePath)).toString('utf8');
  for (const line of text.split('\n')) {
    if (!line) continue;
    let fitment;
    try {
      fitment = JSON.parse(line);
    } catch {
      continue;
    }
    const part = String(fitment.part_number || '');
    if (!/^\d{11}$/.test(part)) continue;
    if (!partMeta.has(part)) partMeta.set(part, { models: new Set(), sections: new Set() });
    const entry = partMeta.get(part);
    const modelId = String(fitment.canonical_model_id || '').replace(/_/g, '').toUpperCase();
    if (modelId && gscModelIds.has(modelId)) entry.models.add(modelId);
    if (fitment.section_name) entry.sections.add(String(fitment.section_name));
  }
}

const queueRows = catalogPartsList.map(part => {
  const partNumber = String(part.part_number || '');
  const meta = partMeta.get(partNumber);
  return {
    part_number: partNumber,
    part_name: part.part_name_normalized || part.part_name || null,
    markets: Array.isArray(marketplaceByPart[partNumber]) ? marketplaceByPart[partNumber] : [],
    gsc_models: meta ? [...meta.models].sort() : [],
    sections: meta ? [...meta.sections] : []
  };
});

const firstBuyQueue = rankFirstBuyQueue(queueRows, { limit: 1500 });

const supplementalFitments = Number(knowledgeSupplemental.supplemental_documentary_fitments_count ?? 0);
const outsideCatalogParts = Array.isArray(knowledgeSupplemental.outside_catalog_documentary_parts)
  ? knowledgeSupplemental.outside_catalog_documentary_parts.length
  : Number(knowledgeSupplemental.outside_catalog_documentary_count ?? 0);

const measurement = {
  schema_version: `${OUT_SLUG}-growth-priority-v1`,
  phase: PHASE,
  generated_at: new Date().toISOString(),
  measured_not_activated: true,
  note: 'Coverage measurement and evidence delivery only. No matching rule, TwoGateVerifier, activation or offer was changed.',
  sources: {
    coverage_url: noLive ? null : COVERAGE_URL,
    buyable_url: noLive ? null : BUYABLE_URL,
    coverage_generated_at: coverage?.generated_at ?? null,
    evidence_expansion_generated_at: evidenceExpansion?.generated_at ?? null,
    delivery_package_candidates: (delivery.candidates || []).length,
    daily_report_generated_at: dailyReport?.generated_at ?? null
  },
  production: {
    catalog_parts: catalogParts || null,
    unique_buyable_parts: buyableParts || null,
    amazon_active_offers: Number(coverage?.amazon?.active_offers ?? 0) || null,
    amazon_marketplaces: coverage?.amazon?.marketplaces ?? null,
    amazon_overlay_offers: Number(coverage?.amazon?.overlay_offers ?? 0) || null,
    ebay_active_offers: Number(coverage?.ebay?.store_active_offers ?? 0) || null,
    ebay_marketplaces: coverage?.ebay?.marketplaces ?? null,
    nl_unique_parts: Number(coverage?.markets?.nl?.unique_parts ?? 0) || null,
    de_unique_parts: Number(coverage?.markets?.de?.unique_parts ?? 0) || null,
    targets: coverage?.targets ?? null
  },
  first_buy_gaps: {
    catalog_parts_without_any_direct_buy_option: catalogWithoutBuyOption,
    buyable_parts_without_de_buy_option: noDeBuyOption,
    buyable_parts_without_nl_buy_option: noNlBuyOption,
    ebay_without_amazon: ebayWithoutAmazon,
    amazon_without_ebay: amazonWithoutEbay,
    both_providers: bothProviders,
    nl_only_parts: nlOnly,
    de_only_parts: deOnly,
    market_label_counts: partsByMarketLabel
  },
  gsc_model_gaps: {
    models_measured: gscModels.length,
    total_gap_parts: gscGap.reduce((sum, row) => sum + row.gap_parts, 0),
    top_gaps: gscGap.slice(0, 10)
  },
  delivery: {
    file: `output/${OUT_SLUG}/${OUT_SLUG}_candidate_delivery.json`,
    ...ranked.summary
  },
  first_buy_queue: {
    file: `output/${OUT_SLUG}/${OUT_SLUG}_first_buy_part_queue.json`,
    ...firstBuyQueue.summary,
    catalog_parts_with_fitment_sections: partMeta.size,
    note: 'Query order for the next eBay run. Every part listed has no direct buy link or no German buy link.'
  },
  evidence_state_reused: {
    source: 'output/wave10d/wave10d_candidate_delivery.json',
    reextracted: false,
    note: 'The Wave 10D evidence rows are reused unchanged; only the coverage join and the ranking are new.'
  },
  knowledge_bank_use: {
    verification: {
      status: knowledge?.knowledge_bank?.status ?? null,
      manifest_files: knowledge?.knowledge_bank?.manifest_files ?? null,
      evidence_records: knowledge?.knowledge_bank?.evidence_records ?? null,
      oem_numbers: knowledge?.knowledge_bank?.oem_numbers ?? null,
      models: knowledge?.knowledge_bank?.models ?? null,
      gtins: knowledge?.knowledge_bank?.gtins ?? null
    },
    supplemental_documentary_fitments: supplementalFitments,
    supplemental_outside_catalog_parts: outsideCatalogParts,
    verification_run: knowledge?.run?.id ?? null,
    extracted_again: false,
    ebay_api_calls: 0
  },
  yield: {
    ...efficiency,
    level: 'REPOSITORY_REPORT',
    note: 'Eerste kooplinks en calls zoals de dagrun ze in de repository rapporteert. Dit is niet hetzelfde als nieuw zichtbaar in productie.'
  },
  result_levels: {
    repository_report: {
      source: 'output/dual-market/DUAL_MARKET_REPORT.json',
      generated_at: dailyReport?.generated_at ?? null,
      api_calls: dailyReport?.execution?.api_calls ?? null,
      first_de_buyable_parts_added: dailyReport?.execution?.first_de_buyable_parts_added ?? null,
      first_nl_buyable_parts_added: dailyReport?.execution?.first_nl_buyable_parts_added ?? null,
      new_active_offers: dailyReport?.ebay_before?.total != null && dailyReport?.ebay_after?.total != null
        ? Math.max(0, Number(dailyReport.ebay_after.total) - Number(dailyReport.ebay_before.total))
        : null,
      note: 'Repositoryresultaat van de laatste dagrun; telt pas als nieuwe koopmogelijkheid nadat de publicatie live staat.'
    },
    live_production: {
      measured_at: coverage?.generated_at ?? null,
      unique_buyable_parts: buyableParts || null,
      nl_unique_parts: Number(coverage?.markets?.nl?.unique_parts ?? 0) || null,
      de_unique_parts: Number(coverage?.markets?.de?.unique_parts ?? 0) || null,
      ebay_active_offers: Number(coverage?.ebay?.store_active_offers ?? 0) || null,
      amazon_active_offers: Number(coverage?.amazon?.active_offers ?? 0) || null,
      previous_measurement_at: previousMeasurement?.generated_at ?? null,
      previous_unique_buyable_parts: previousMeasurement?.production?.unique_buyable_parts ?? null,
      previous_nl_unique_parts: previousMeasurement?.production?.nl_unique_parts ?? null,
      previous_de_unique_parts: previousMeasurement?.production?.de_unique_parts ?? null,
      delta_unique_buyable_parts: previousMeasurement?.production?.unique_buyable_parts != null && buyableParts
        ? buyableParts - Number(previousMeasurement.production.unique_buyable_parts)
        : null,
      delta_nl_unique_parts: previousMeasurement?.production?.nl_unique_parts != null && Number(coverage?.markets?.nl?.unique_parts ?? 0)
        ? Number(coverage.markets.nl.unique_parts) - Number(previousMeasurement.production.nl_unique_parts)
        : null,
      delta_de_unique_parts: previousMeasurement?.production?.de_unique_parts != null && Number(coverage?.markets?.de?.unique_parts ?? 0)
        ? Number(coverage.markets.de.unique_parts) - Number(previousMeasurement.production.de_unique_parts)
        : null,
      note: 'Werkelijk live: alleen unieke onderdelen die de productie-API nu als koopbaar meldt. Een daling of stijging kan ook van een andere engine (bijvoorbeeld Amazon) komen.'
    }
  }
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, `${OUT_SLUG}_growth_priorities.json`), `${JSON.stringify(measurement, null, 2)}\n`, 'utf8');
fs.writeFileSync(path.join(OUT_DIR, `${OUT_SLUG}_candidate_delivery.json`), `${JSON.stringify({
  schema_version: 'amazon-candidate-evidence-package-v2',
  phase: PHASE,
  generated_at: measurement.generated_at,
  measured_not_activated: true,
  note: 'Same evidence rows as Wave 10D, ranked by the combined Amazon + eBay coverage. Evidence was not re-extracted and nothing is activated.',
  rows_available: ranked.summary.rows_available,
  rows_capped: ranked.summary.rows_capped,
  coverage_join: 'marketplace_by_part from /api/database-monitor/buyable-parts.json',
  candidates: ranked.rows
}, null, 2)}\n`, 'utf8');

fs.writeFileSync(path.join(OUT_DIR, `${OUT_SLUG}_first_buy_part_queue.json`), `${JSON.stringify({
  schema_version: `${OUT_SLUG}-first-buy-queue-v1`,
  phase: PHASE,
  generated_at: measurement.generated_at,
  note: 'Ordered query list for the next eBay run. Measured, not activated.',
  summary: firstBuyQueue.summary,
  queue: firstBuyQueue.queue
}, null, 2)}\n`, 'utf8');

const md = [
  `# ${PHASE} — eerste koopmogelijkheden en bewijslevering`,
  '',
  `Gemeten: ${measurement.generated_at}`,
  '',
  '## Dekking per marktplaatscombinatie',
  '',
  '| Markten met een kooplink | Onderdelen |',
  '|---|---:|',
  ...Object.entries(partsByMarketLabel).sort((a, b) => b[1] - a[1]).map(([label, count]) => `| \`${label}\` | ${count} |`),
  '',
  '## Eerste-koopgaten',
  '',
  '| Gat | Onderdelen |',
  '|---|---:|',
  `| Catalogusonderdelen zonder enige directe kooplink | ${catalogWithoutBuyOption ?? 'n/a'} |`,
  `| Koopbare onderdelen zonder Duitse kooplink | ${noDeBuyOption} |`,
  `| Koopbare onderdelen zonder Nederlandse kooplink | ${noNlBuyOption} |`,
  `| eBay zonder Amazon | ${ebayWithoutAmazon} |`,
  `| Amazon zonder eBay | ${amazonWithoutEbay} |`,
  `| Beide providers | ${bothProviders} |`,
  '',
  '## GSC-modellen met de grootste kloof',
  '',
  '| Model | Tier | Onderdelen | Met kooplink | Gat |',
  '|---|---|---:|---:|---:|',
  ...gscGap.slice(0, 10).map(row => `| ${row.model} | ${row.tier} | ${row.parts} | ${row.buyable_parts} | ${row.gap_parts} |`),
  '',
  '## Opbrengst per API-call (laatste dagrun)',
  '',
  `- Nieuwe eerste kooplinks: **${efficiency.first_buy_links}** (DE ${efficiency.first_de_buy_links}, NL ${efficiency.first_nl_buy_links})`,
  `- API-calls: **${efficiency.api_calls}**`,
  `- Calls per eerste kooplink: **${efficiency.calls_per_first_buy_link ?? 'n/a'}**`,
  `- Eerste kooplinks per 1.000 calls: **${efficiency.first_buy_links_per_1000_calls ?? 'n/a'}**`,
  '- Niveau: repositoryrapport van de dagrun, niet hetzelfde als nieuw zichtbaar in productie.',
  '',
  '## Repositoryresultaat naast werkelijk live',
  '',
  `- Repositoryresultaat (dagrunrapport, ${dailyReport?.generated_at ?? 'n/a'}): **${efficiency.first_buy_links}** eerste kooplinks bij **${efficiency.api_calls}** calls`,
  `- Werkelijk live (productie-API, ${coverage?.generated_at ?? 'n/a'}): **${buyableParts || 'n/a'}** unieke koopbare onderdelen; NL **${measurement.result_levels.live_production.nl_unique_parts ?? 'n/a'}**, DE **${measurement.result_levels.live_production.de_unique_parts ?? 'n/a'}**`,
  `- Verschil sinds de vorige meting (${previousMeasurement?.generated_at ?? 'n/a'}): uniek ${measurement.result_levels.live_production.delta_unique_buyable_parts ?? 'n/a'}, NL ${measurement.result_levels.live_production.delta_nl_unique_parts ?? 'n/a'}, DE ${measurement.result_levels.live_production.delta_de_unique_parts ?? 'n/a'}`,
  '',
  '## Eerstvolgende querylijst voor eBay',
  '',
  '| Kenmerk | Onderdelen |',
  '|---|---:|',
  `| In de wachtrij | ${firstBuyQueue.summary.parts_queued} |`,
  `| Geen enkele kooplink | ${firstBuyQueue.summary.no_direct_buy_link} |`,
  `| Wel NL, geen DE | ${firstBuyQueue.summary.nl_without_de} |`,
  `| GSC-prioriteitsmodel | ${firstBuyQueue.summary.with_gsc_model} |`,
  `| Onderhoudsonderdeel | ${firstBuyQueue.summary.maintenance_parts} |`,
  `| Reparatieonderdeel | ${firstBuyQueue.summary.repair_parts} |`,
  `| Servicekit | ${firstBuyQueue.summary.service_kits} |`,
  '',
  '## Bewijslevering aan Agent 1',
  '',
  `- Rijen beschikbaar: **${ranked.summary.rows_available}**, geleverd: **${ranked.summary.delivered}**, niet geleverd: **${ranked.summary.rows_capped}**`,
  `- Zonder enige kooplink: **${ranked.summary.no_buy_option_any_market}**`,
  `- Zonder Duitse kooplink: **${ranked.summary.no_de_buy_option}**`,
  `- eBay zonder Amazon: **${ranked.summary.ebay_without_amazon}**`,
  '',
  'Bewijs is niet opnieuw geëxtraheerd: de Wave 10D-rijen zijn ongewijzigd hergebruikt.',
  '',
  '## Kennisbank',
  '',
  `- Verificatierun: ${measurement.knowledge_bank_use.verification_run ?? 'n/a'}`,
  `- Status: ${measurement.knowledge_bank_use.verification.status ?? 'n/a'} · OEM-nummers: ${measurement.knowledge_bank_use.verification.oem_numbers ?? 'n/a'} · modelrelaties: ${measurement.knowledge_bank_use.verification.models ?? 'n/a'} · GTIN's: ${measurement.knowledge_bank_use.verification.gtins ?? 'n/a'}`,
  `- Documentaire fitments in de kennisbank: ${supplementalFitments} · onderdelen buiten de catalogus: ${outsideCatalogParts}`,
  '- Geen nieuwe extractie en geen eBay-calls in deze meting.',
  ''
].join('\n');
fs.writeFileSync(path.join(OUT_DIR, `${OUT_SLUG}_growth_priorities.md`), md, 'utf8');

console.log(JSON.stringify({
  first_buy_gaps: measurement.first_buy_gaps,
  delivery: measurement.delivery,
  yield: efficiency,
  gsc_top_gap: gscGap.slice(0, 3)
}, null, 2));
