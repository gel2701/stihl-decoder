#!/usr/bin/env node
/**
 * HANDLEIDINGEN-6 — scale proven maintenance buy routes beyond the original
 * 80 parts.
 *
 * Reuses the existing pipeline only:
 *  - production buyable snapshot to pick missing NL/DE routes;
 *  - canonical STIHL catalog + SQLite proven model fitments;
 *  - official STIHL manual evidence from the published maintenance dataset;
 *  - open NEEDS_EVIDENCE ledger candidates and GSC priority list as ranking;
 *  - EbayBrowseApiClient (explicit marketplace + deliveryCountry per query);
 *  - EbayResumablePartSearch with fresh resumable checkpoints;
 *  - EbayHighVolumeEngine + EbayEvidenceRegistry for identity/shipping proof;
 *  - saveEbayOfferStoreStreaming for the add-only run store.
 *
 * No candidate is published here. Import is a separate, production-first step.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { EbayBrowseApiClient } from '../src/affiliate/EbayBrowseApiClient.js';
import { EbayEvidenceRegistry } from '../src/affiliate/EbayEvidenceRegistry.js';
import { createPartLedger, EbayResumablePartSearch } from '../src/affiliate/EbayPlannedSearch.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';
import { saveEbayOfferStoreStreaming, loadEbayStoreSummary } from '../src/affiliate/EbayOfferStore.js';
import {
  loadProductionDeliveryMarkets,
  loadProductionMarketplaces
} from '../src/affiliate/MeasuredOfferImporter.js';

const CAMPAIGN = '5339245312';
const BASE = 'https://www.stihldecoder.nl';
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const outDir = path.resolve(projectRoot, argValue('out-dir', 'output/handleidingen-6/ebay'));
const reserveCalls = Math.max(0, Number(argValue('reserve', '400')) || 400);
const maxCalls = Math.max(1, Number(argValue('max-calls', '450')) || 450);
const maxParts = Math.max(0, Number(argValue('max-parts', '35')) || 0);
const maxEnrichments = Math.max(0, Math.min(3, Number(argValue('max-enrich', '2')) || 0));
const extraLimit = Math.max(0, Number(argValue('extra-limit', '80')) || 80);
const dryRun = flag('dry-run');
const onlyParts = String(argValue('only', '')).split(',').map(v => v.replace(/[^0-9]/g, '')).filter(Boolean);

if (!process.env.EBAY_ENABLED) process.env.EBAY_ENABLED = 'true';
if (!dryRun && process.env.EBAY_EPN_CAMPAIGN_ID !== CAMPAIGN) {
  console.error('EBAY_EPN_CAMPAIGN_ID must be 5339245312 for publication.');
  process.exit(2);
}

const liveCheckpointDir = path.join(outDir, 'live_checkpoints');
const runStorePath = path.join(outDir, 'run_store_search.json');
const evidencePath = path.join(projectRoot, 'data', 'affiliate', 'ebay_evidence_registry.json');
fs.mkdirSync(liveCheckpointDir, { recursive: true });

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const writeJson = (filePath, value) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const formatted = (part) => `${part.slice(0, 4)} ${part.slice(4, 7)} ${part.slice(7)}`;
const offerCoversMissingMarket = (offer, missingMarkets) => {
  const covers = (market) => {
    if (market === 'de') {
      return offer.ships_to_de === true && offer.shipping_evidence_de?.confirmed === true;
    }
    if (market === 'nl') {
      return offer.ships_to_nl === true && offer.shipping_evidence?.confirmed === true;
    }
    return false;
  };
  return missingMarkets.some(covers);
};

const maintenance = readJson(path.join(projectRoot, 'data', 'maintenance_commerce.json'));
const catalog = readJson(path.join(projectRoot, 'data', 'parts_catalog.json'));
const catalogByPart = new Map((catalog.parts || []).map((p) => [norm(p.part_number), p]));

// Build the complete set of proven maintenance parts and their proven model
// compatibility straight from the published maintenance dataset.
const provenParts = new Map();
for (const [slug, model] of Object.entries(maintenance.models || {})) {
  for (const item of model.items || []) {
    for (const part of item.parts || []) {
      const key = norm(part.part_number);
      if (!key) continue;
      if (!provenParts.has(key)) {
        provenParts.set(key, {
          part_number: key,
          models: new Set(),
          model_names: new Set(),
          nl_names: new Set(),
          de_names: new Set(),
          labels: new Set(),
          official_models: new Map()
        });
      }
      const entry = provenParts.get(key);
      entry.models.add(slug);
      if (model.model_name) entry.model_names.add(model.model_name);
      if (part.part_name) entry.nl_names.add(part.part_name);
      if (part.part_name_de) entry.de_names.add(part.part_name_de);
      for (const label of [part.part_name, part.part_name_de, part.section_name]) if (label) entry.labels.add(label);
      // Official STIHL manual evidence for this exact part-model relation. Only
      // records tied to a document and page in the maintenance dataset qualify.
      if (model.model_name && item.manual?.document_id && item.manual?.page_url && item.manual?.page != null) {
        if (!entry.official_models.has(model.model_name)) {
          entry.official_models.set(model.model_name, {
            model: model.model_name,
            document_id: item.manual.document_id,
            revision: item.manual.revision || null,
            date: item.manual.date || null,
            page: item.manual.page,
            url: item.manual.page_url,
            basis: part.match_basis || null
          });
        }
      }
    }
  }
}

// Canonical maintenance categories. These extend the original 80 H5 parts to
// the full catalog without widening the part identity or bundle rules.
const MAINTENANCE_RULES = [
  {
    type: 'spark_plug',
    label: 'Bougie',
    match: /z(?:ü|u)ndkerze|bougie|spark\s*plug/i,
    exclude: /wrench|spanner|sleutel|tool|boot|stecker|cap|kabel|cable|coil|spule/i
  },
  {
    type: 'air_filter',
    label: 'Luchtfilter',
    match: /luftfilter|luchtfilter|air\s*filter/i,
    exclude: /cover|housing|geh(?:ä|a)use|deksel|filterkap|cap|knob|screw|schroef|bracket|beugel|plate|plaat/i
  },
  {
    type: 'fuel_filter',
    label: 'Zuigkop',
    match: /kraftstofffilter|brandstoffilter|benzinefilter|zuigkop|saugkopf|pick-?up\s*(?:body|filter)|fuel\s*filter/i,
    exclude: /wrench|tool|cap|tankdop|line|schlauch|slang|hose/i
  },
  {
    type: 'guide_bar',
    label: 'Zaagblad',
    match: /guide\s*bar|f(?:ü|u)hrungsschiene|zaagblad|duromatic|rollomatic|chainsaw\s*bar/i,
    exclude: /cover|scabbard|h(?:ü|u)lle|tasche|schutzh|case|bag|guard|sprocket|kettenrad|tandwiel/i
  },
  {
    type: 'saw_chain',
    label: 'Zaagketting',
    match: /s(?:ä|a)gekette|zaagketting|saw\s*chain|picco\s*chain|picco\s*micro.*chain|chainsaw\s*chain/i,
    exclude: /sharp|file|feil|tool|sprocket|kettenrad|tandwiel|storage|case|swivel|measuring|bench|upgrade\s*kit|sharpen|kit|beutel|bag/i
  },
  {
    type: 'cutting_blade',
    label: 'Messenset',
    match: /blade\s*\(set|blade\s*set|messer\s*set|messenset|m(?:ä|a)hmesser|mowing\s*blade/i,
    exclude: /replacement\s*blades|polycut|wear|protect|guard|sharp|case|storage|single\s*blade/i
  },
  {
    type: 'mowing_head',
    label: 'Maaikop',
    match: /mowing\s*head|m(?:ä|a)hkopf|maaikop/i,
    exclude: /spool|line|guard|protect|cap|knob|base|blade|plate|wearing|replacement/i
  }
];

const classifyMaintenance = (catalogPart) => {
  const text = `${catalogPart.part_name || ''} ${catalogPart.part_name_de || ''}`;
  if (/no\s+longer\s+available|no\s+lomger|niet\s+meer\s+leverbaar/i.test(text)) return null;
  // Service kits bundle several single parts; they stay out of this single-part
  // maintenance expansion so the kit/bundle rules are never loosened.
  if (/service\s*kit\s*\d|wartungsset|onderhoudsset/i.test(text)) return null;
  for (const rule of MAINTENANCE_RULES) {
    if (rule.match.test(text) && !rule.exclude.test(text)) return rule;
  }
  return null;
};

const openLedgerByPart = new Map();
const needsLedger = readJson(path.join(projectRoot, 'data', 'affiliate', 'needs_evidence_candidates.json'), { items: {} });
for (const item of Object.values(needsLedger.items || {})) {
  if (String(item.recovery?.status || 'OPEN').toUpperCase() !== 'OPEN') continue;
  const part = norm(item.part_number);
  if (!part) continue;
  openLedgerByPart.set(part, (openLedgerByPart.get(part) || 0) + 1);
}

const gscByPart = new Map();
const gsc = readJson(path.join(projectRoot, 'output', 'phase119', 'gsc_priority.json'), { candidates: [] });
for (const candidate of gsc.candidates || []) {
  const part = norm(candidate.part_number);
  if (part && !gscByPart.has(part)) gscByPart.set(part, candidate.rank ?? 999);
}

const modelNameBySlug = new Map();
for (const [slug, model] of Object.entries(maintenance.models || {})) {
  if (!model.model_name) continue;
  modelNameBySlug.set(slug, model.model_name);
  modelNameBySlug.set(slug.replace(/-/g, '_'), model.model_name);
}
const modelLabel = (id) => {
  const raw = String(id || '');
  const known = modelNameBySlug.get(raw) || modelNameBySlug.get(raw.replace(/_/g, '-'));
  if (known) return known;
  return raw.replace(/^stihl_/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
};

// Proven canonical model fitments from the structured parts database.
const fitmentsByPart = new Map();
try {
  const db = new DatabaseSync(path.join(projectRoot, 'data', 'stihl_database.db'), { readOnly: true });
  const rows = db.prepare('SELECT part_number, canonical_model_id FROM model_part_fitments').all();
  db.close();
  for (const row of rows) {
    const part = norm(row.part_number);
    if (!part) continue;
    if (!fitmentsByPart.has(part)) fitmentsByPart.set(part, new Set());
    fitmentsByPart.get(part).add(String(row.canonical_model_id));
  }
} catch (error) {
  console.error(`[handleidingen-6] fitments unavailable: ${error.message}`);
}

const snapshotResponse = await fetch(`${BASE}/api/database-monitor/buyable-parts.json`, {
  signal: AbortSignal.timeout(30000)
});
if (!snapshotResponse.ok) throw new Error(`buyable snapshot HTTP ${snapshotResponse.status}`);
const snapshot = await snapshotResponse.json();
writeJson(path.join(outDir, 'buyable_before_acquisition.json'), snapshot);
const deliveryMarkets = loadProductionDeliveryMarkets(snapshot);
const marketplacesByPart = loadProductionMarketplaces(snapshot);

// HANDLEIDINGEN-5/6 search hints. The first query of each part is always the
// exact formatted STIHL part number; these hints target the official pack size
// or the proven model + part type without inventing alternative identities.
const BASE_EXTRA_QUERY = {
  '00004007026': ['Stihl ZK C 10 40er Pack', 'Stihl Zündkerze 40x ZK C 10 0000 400 7026'],
  '00004007027': ['Stihl ZK H 10 10er Pack'],
  '00004007028': ['Stihl ZK H 10 40er Pack', 'Stihl Zündkerze 40x ZK H 10 0000 400 7028'],
  '00004007029': ['Stihl ZK C 14 10er Pack'],
  '00004007030': ['Stihl ZK C 14 40er Pack', 'Stihl Zündkerze 40x ZK C 14 0000 400 7030'],
  '48127106062': ['Stihl HSE 71 Messer Set 700 mm', 'Stihl 4812 710 6062 Messer'],
  '36100020039': ['Stihl 61 PMM3 HT 135', 'Stihl 3610 002 0039 Sägekette'],
  '11421404401': ['Stihl MS 462 Luftfilter'],
  '42381404401': ['Stihl TS 420 Luftfilter'],
  '30030006817': ['Stihl Rollomatic E 18 Zoll 3003 000 6817', 'Stihl MS 260 Rollomatic E 18 Zoll']
};

const buildSearchTargets = (missing) => missing.length === 2
  ? [
    { marketplace: 'EBAY_NL', deliveryCountry: 'NL', ledgerKey: 'EBAY_NL:NL' },
    { marketplace: 'EBAY_NL', deliveryCountry: 'DE', ledgerKey: 'EBAY_NL:DE' },
    { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' },
    { marketplace: 'EBAY_DE', deliveryCountry: 'NL', ledgerKey: 'EBAY_DE:NL' }
  ]
  : [
    ...(missing.includes('de') ? [
      { marketplace: 'EBAY_DE', deliveryCountry: 'DE', ledgerKey: 'EBAY_DE:DE' },
      { marketplace: 'EBAY_NL', deliveryCountry: 'DE', ledgerKey: 'EBAY_NL:DE' }
    ] : []),
    ...(missing.includes('nl') ? [
      { marketplace: 'EBAY_NL', deliveryCountry: 'NL', ledgerKey: 'EBAY_NL:NL' },
      { marketplace: 'EBAY_DE', deliveryCountry: 'NL', ledgerKey: 'EBAY_DE:NL' }
    ] : [])
  ];

const makeTarget = ({ part, info, catalogPart, source, maintenanceType, fitmentModels = [] }) => {
  const markets = deliveryMarkets.get(part) || new Set();
  const hasNl = markets.has('nl');
  const hasDe = markets.has('de');
  if (hasNl && hasDe) return null;
  const missing = [!hasNl ? 'nl' : null, !hasDe ? 'de' : null].filter(Boolean);
  const priority = missing.length === 2 ? 1 : 2;
  const modelNames = info.model_names?.length ? [...info.model_names].sort() : fitmentModels.map(modelLabel).sort();
  const topModel = modelNames[0] || modelLabel([...fitmentModels][0] || '');
  const rule = MAINTENANCE_RULES.find(item => item.type === maintenanceType);
  const catalogName = catalogPart?.part_name || catalogPart?.part_name_normalized || info.nl_names?.[0] || '';
  const catalogNameDe = catalogPart?.part_name_de || info.de_names?.[0] || '';
  const extraQueries = source === 'H5_PROVEN'
    ? (BASE_EXTRA_QUERY[part] || [])
    : (topModel && rule ? [`Stihl ${topModel} ${rule.label}`] : []);
  const plan = [formatted(part), ...extraQueries].filter((value, index, all) => value && all.indexOf(value) === index);
  return {
    part_number: part,
    source,
    maintenance_type: maintenanceType || null,
    priority,
    base_part: source === 'H5_PROVEN',
    production_delivery_markets: [...markets].sort(),
    production_marketplaces: [...(marketplacesByPart.get(part) || new Set())].sort(),
    missing_markets: missing,
    fitment_count: fitmentModels.length,
    fitment_models: fitmentModels.slice(0, 80).map(modelLabel),
    model_count: info.models?.size || fitmentModels.length,
    models: info.models ? [...info.models].sort() : fitmentModels.slice(0, 80),
    model_names: modelNames.slice(0, 80),
    gsc_priority_rank: gscByPart.get(part) ?? null,
    open_ledger_candidates: openLedgerByPart.get(part) || 0,
    catalog_name: catalogName,
    catalog_name_de: catalogNameDe,
    official_manual_models: info.official_models ? [...info.official_models.values()] : [],
    search_targets: buildSearchTargets(missing),
    plan
  };
};

const targets = [];
for (const [part, info] of provenParts.entries()) {
  const target = makeTarget({
    part,
    info,
    catalogPart: catalogByPart.get(part),
    source: 'H5_PROVEN',
    maintenanceType: null,
    fitmentModels: [...(fitmentsByPart.get(part) || [])]
  });
  if (target) targets.push(target);
}

const extras = [];
for (const catalogPart of catalog.parts || []) {
  const part = norm(catalogPart.part_number);
  if (!part || provenParts.has(part)) continue;
  const rule = classifyMaintenance(catalogPart);
  if (!rule) continue;
  const fitmentModels = [...(fitmentsByPart.get(part) || [])];
  if (fitmentModels.length === 0) continue;
  const target = makeTarget({
    part,
    info: {},
    catalogPart,
    source: 'CATALOG_MAINTENANCE_SCALE',
    maintenanceType: rule.type,
    fitmentModels
  });
  if (target) extras.push(target);
}

const rankCompare = (a, b) => (
  a.priority - b.priority
  || Number(b.base_part) - Number(a.base_part)
  || b.fitment_count - a.fitment_count
  || (a.gsc_priority_rank ?? 9999) - (b.gsc_priority_rank ?? 9999)
  || b.open_ledger_candidates - a.open_ledger_candidates
  || a.part_number.localeCompare(b.part_number)
);
targets.sort(rankCompare);
extras.sort(rankCompare);
const limitedExtras = extraLimit > 0 ? extras.slice(0, extraLimit) : extras;
const allTargets = [...targets, ...limitedExtras];
const selectedTargets = onlyParts.length > 0
  ? allTargets.filter(t => onlyParts.includes(t.part_number))
  : allTargets;

writeJson(path.join(outDir, 'targets.json'), {
  schema_version: 'handleidingen-6-maintenance-scale-targets-v1',
  generated_at: new Date().toISOString(),
  production_commit: snapshot.commit || null,
  snapshot_generated_at: snapshot.generatedAt || null,
  proven_h5_parts_total: provenParts.size,
  h5_missing_route_parts: targets.length,
  catalog_maintenance_parts_with_fitments: extras.length,
  catalog_extra_targets_selected: limitedExtras.length,
  selected_count: selectedTargets.length,
  target_breakdown: {
    zero_buy: selectedTargets.filter(t => t.priority === 1).length,
    one_market: selectedTargets.filter(t => t.priority === 2).length,
    h5_proven: selectedTargets.filter(t => t.source === 'H5_PROVEN').length,
    catalog_extra: selectedTargets.filter(t => t.source === 'CATALOG_MAINTENANCE_SCALE').length
  },
  targets: selectedTargets
});
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'targets.json')),
  h5_missing: targets.length,
  extras_total: extras.length,
  extras_selected: limitedExtras.length,
  selected: selectedTargets.length,
  top: selectedTargets.slice(0, 20).map(t => ({
    part: t.part_number,
    source: t.source,
    priority: t.priority,
    missing: t.missing_markets,
    type: t.maintenance_type,
    fitments: t.fitment_count,
    gsc: t.gsc_priority_rank,
    open: t.open_ledger_candidates,
    plan: t.plan
  }))
}, null, 2));
if (dryRun || selectedTargets.length === 0) process.exit(0);

const apiClient = new EbayBrowseApiClient();
const preflight = apiClient.preflight();
if (!preflight.ready) {
  console.error('eBay preflight not ready:', JSON.stringify(preflight));
  process.exit(2);
}
const evidenceRegistry = new EbayEvidenceRegistry({ path: evidencePath });
const engine = new EbayHighVolumeEngine({
  apiClient,
  marketplaces: ['EBAY_NL', 'EBAY_DE'],
  vendors: ['ALL'],
  batchDelayMs: 0,
  enrich: true,
  maxEnrichments,
  evidenceRegistry
});

const quotaBefore = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_before_acquisition.json'), quotaBefore);
const quotaRemaining = quotaBefore.search_quota?.remaining ?? null;
const quotaBudget = quotaRemaining == null || quotaBefore.blocked === true ? 0 : Math.max(0, quotaRemaining - reserveCalls);
const callBudget = Math.min(maxCalls, quotaBudget);
const startHttp = { ...apiClient.httpRequests };
const startTime = new Date().toISOString();
const callsUsed = () => ((apiClient.httpRequests.search || 0) - (startHttp.search || 0))
  + ((apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0))
  + ((apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0));

const partResults = [];
let processed = 0;
let resumedCount = 0;
let stopReason = null;
for (const target of selectedTargets) {
  const part = target.part_number;
  const existingPath = path.join(liveCheckpointDir, `${part}.json`);
  const existingCheckpoint = readJson(existingPath);
  if (existingCheckpoint && existingCheckpoint.complete === true) {
    const activeCandidates = (existingCheckpoint.candidates?.active || [])
      .filter((offer) => offerCoversMissingMarket(offer, target.missing_markets || []))
      .map((offer) => ({
        ...offer,
        part_number: part,
        marketplace: offer.marketplace || offer.marketplaceId || null,
        marketplaceId: offer.marketplace || offer.marketplaceId || null,
        decision: 'ACCEPT',
        status: 'ACTIVE',
        source: 'HANDLEIDINGEN6_LIVE_CHECKPOINT'
      }));
    if (activeCandidates.length > 0) {
      saveEbayOfferStoreStreaming(runStorePath, activeCandidates, { campaignId: CAMPAIGN });
    }
    resumedCount += 1;
    partResults.push({
      part_number: part,
      source: target.source,
      priority: target.priority,
      missing_markets: target.missing_markets,
      status: existingCheckpoint.decision || null,
      complete: true,
      resumed: true,
      api_calls: 0,
      active_candidates: activeCandidates,
      review_candidates: (existingCheckpoint.candidates?.review || []).map((offer) => ({
        item_id: offer.item_id,
        marketplace: offer.marketplace || offer.marketplaceId || null,
        title: offer.title || '',
        match_type: offer.match_type || null,
        reason_codes: offer.reason_codes || [],
        evidence_gaps: offer.evidence_gaps || []
      })),
      rejected_count: (existingCheckpoint.candidates?.rejected || []).length,
      errors: []
    });
    continue;
  }
  if (maxParts > 0 && processed >= maxParts) {
    stopReason = 'MAX_PARTS_REACHED';
    partResults.push({ part_number: part, source: target.source, priority: target.priority, status: 'DEFERRED_MAX_PARTS', api_calls: 0 });
    break;
  }
  const estimatedSearchCalls = target.search_targets.length * target.plan.length;
  if (callsUsed() + estimatedSearchCalls > callBudget) {
    stopReason = callBudget <= 0 ? 'QUOTA_RESERVE_REACHED' : 'CALL_CAP_REACHED';
    partResults.push({ part_number: part, source: target.source, priority: target.priority, status: 'DEFERRED_BUDGET', api_calls: 0 });
    break;
  }
  const knownPart = {
    part_number: part,
    description: target.catalog_name,
    category: '',
    models: target.model_names.length ? target.model_names : target.models,
    official_manual_models: (target.official_manual_models || []).map(entry => entry.model),
    official_manual_evidence: target.official_manual_models || []
  };
  // Resume an incomplete checkpoint with its existing query/candidate ledger so
  // already answered queries and collected candidates are not discarded.
  const canResumeLedger = existingCheckpoint && existingCheckpoint.complete !== true
    && (existingCheckpoint.part_number === part || existingCheckpoint.part === part)
    && existingCheckpoint.marketplaces;
  const ledger = canResumeLedger
    ? existingCheckpoint
    : createPartLedger(part, { targets: target.search_targets, plan: target.plan });
  const search = new EbayResumablePartSearch({
    apiClient,
    evidenceRegistry,
    marketplaces: ['EBAY_NL', 'EBAY_DE'],
    searchTargets: target.search_targets,
    evaluateBothMarkets: true,
    enrich: true,
    maxEnrichments,
    engine
  });
  const httpBeforePart = { ...apiClient.httpRequests };
  let result;
  try {
    result = await search.searchPart({
      partNumber: part,
      knownPart,
      ledger,
      mode: 'exact',
      maxQueries: target.plan.length
    });
  } catch (error) {
    partResults.push({ part_number: part, source: target.source, priority: target.priority, status: 'ERROR', error: error.message, api_calls: 0 });
    console.error(`[handleidingen-6] ${part} ERROR ${error.message}`);
    continue;
  }
  const searchCalls = (apiClient.httpRequests.search || 0) - (httpBeforePart.search || 0);
  const getItemCalls = ((apiClient.httpRequests.get_item || 0) - (httpBeforePart.get_item || 0))
    + ((apiClient.httpRequests.get_items || 0) - (httpBeforePart.get_items || 0));
  const totalCalls = searchCalls + getItemCalls;
  const now = new Date().toISOString();
  const updatedCheckpoint = {
    ...ledger,
    ...result.ledger,
    source: target.source,
    maintenance_type: target.maintenance_type,
    priority: target.priority,
    catalog_name: target.catalog_name,
    missing_markets: target.missing_markets,
    models: target.models,
    model_names: target.model_names,
    fitment_count: target.fitment_count,
    gsc_priority_rank: target.gsc_priority_rank,
    open_ledger_candidates: target.open_ledger_candidates,
    status: result.ledger.complete ? 'COMPLETED_LIVE' : 'PARTIAL_LIVE',
    complete: result.ledger.complete === true,
    decision: result.decision || null,
    handleidingen6_live_updated_at: now,
    handleidingen6_live: {
      timestamp: now,
      api_calls_this_attempt: Number(result.summary?.api_calls || 0),
      search_calls: searchCalls,
      get_item_calls: getItemCalls,
      total_calls: totalCalls,
      raw_results: result.summary?.raw_results ?? 0,
      client_passed: result.summary?.client_passed ?? 0,
      client_rejected: result.summary?.client_rejected ?? 0,
      evidence_enriched: result.summary?.evidence_enriched ?? 0,
      evidence_reused: result.summary?.evidence_reused ?? 0,
      errors: result.errors || []
    }
  };
  writeJson(path.join(liveCheckpointDir, `${part}.json`), updatedCheckpoint);
  evidenceRegistry.save();

  const activeCandidates = (updatedCheckpoint.candidates?.active || [])
    .filter((offer) => offerCoversMissingMarket(offer, target.missing_markets || []))
    .map((offer) => ({
      ...offer,
      part_number: part,
      marketplace: offer.marketplace || offer.marketplaceId || null,
      marketplaceId: offer.marketplace || offer.marketplaceId || null,
      decision: 'ACCEPT',
      status: 'ACTIVE',
      source: 'HANDLEIDINGEN6_LIVE_CHECKPOINT'
    }));
  if (activeCandidates.length > 0) {
    saveEbayOfferStoreStreaming(runStorePath, activeCandidates, { campaignId: CAMPAIGN });
  }
  const review = (result.candidates?.review || []).map((offer) => ({
    item_id: offer.item_id,
    marketplace: offer.marketplace || offer.marketplaceId || null,
    title: offer.title || '',
    match_type: offer.match_type || null,
    first_blocking_step: offer.first_blocking_step || null,
    reason_codes: offer.reason_codes || [],
    evidence_gaps: offer.evidence_gaps || [],
    shipping_nl_decision: offer.shipping_nl_decision || null,
    shipping_de_decision: offer.shipping_de_decision || null,
    enrichment: offer.enrichment || null
  }));
  partResults.push({
    part_number: part,
    source: target.source,
    maintenance_type: target.maintenance_type,
    priority: target.priority,
    missing_markets: target.missing_markets,
    status: result.decision || null,
    complete: updatedCheckpoint.complete,
    api_calls: totalCalls,
    search_calls: searchCalls,
    get_item_calls: getItemCalls,
    raw_results: result.summary?.raw_results ?? 0,
    evidence_enriched: result.summary?.evidence_enriched ?? 0,
    evidence_reused: result.summary?.evidence_reused ?? 0,
    active_candidates: activeCandidates,
    review_candidates: review,
    rejected_count: (result.candidates?.rejected || []).length,
    errors: result.errors || []
  });
  processed += 1;
  console.log(`[handleidingen-6] part=${part} source=${target.source} type=${target.maintenance_type || 'base'} priority=${target.priority} missing=${target.missing_markets.join('+')} decision=${result.decision} active=${activeCandidates.length} review=${review.length} rejected=${(result.candidates?.rejected || []).length} calls=${totalCalls} used=${callsUsed()}`);
}

const quotaAfter = await apiClient.getRateLimitQuota();
writeJson(path.join(outDir, 'quota_after_acquisition.json'), quotaAfter);
const runStoreSummary = loadEbayStoreSummary(runStorePath, { includeRows: false });
const output = {
  schema_version: 'handleidingen-6-live-acquisition-v1',
  generated_at: new Date().toISOString(),
  started_at: startTime,
  campaign_id: CAMPAIGN,
  production_snapshot_generated_at: snapshot.generatedAt || null,
  calls_this_invocation: {
    search: (apiClient.httpRequests.search || 0) - (startHttp.search || 0),
    get_item: (apiClient.httpRequests.get_item || 0) - (startHttp.get_item || 0),
    get_items: (apiClient.httpRequests.get_items || 0) - (startHttp.get_items || 0),
    total: callsUsed()
  },
  quota_before: quotaBefore,
  quota_after: quotaAfter,
  reserve_calls: reserveCalls,
  max_calls: maxCalls,
  max_parts: maxParts,
  selected_count: selectedTargets.length,
  parts_processed: processed,
  parts_resumed: resumedCount,
  stopped_reason: stopReason,
  run_store: {
    path: path.relative(projectRoot, runStorePath),
    active_offers: runStoreSummary.active,
    active_parts: runStoreSummary.activeParts.size
  },
  parts: partResults
};
writeJson(path.join(outDir, 'ebay_acquisition.json'), output);
console.log(JSON.stringify({
  out: path.relative(projectRoot, path.join(outDir, 'ebay_acquisition.json')),
  calls_this_invocation: output.calls_this_invocation,
  quota_remaining_before: quotaRemaining,
  quota_remaining_after: quotaAfter.search_quota?.remaining ?? null,
  parts_processed: processed,
  parts_resumed: resumedCount,
  stopped_reason: stopReason,
  run_store: output.run_store,
  decisions: partResults.reduce((acc, row) => {
    const key = row.status || 'UNKNOWN';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {}),
  active_parts: partResults.filter(r => (r.active_candidates || []).length > 0).map(r => ({
    part_number: r.part_number,
    source: r.source,
    active: r.active_candidates.map(o => ({ marketplace: o.marketplace, item_id: o.item_id, title: o.title, match_type: o.match_type, ships_to_nl: o.ships_to_nl, ships_to_de: o.ships_to_de }))
  }))
}, null, 2));
