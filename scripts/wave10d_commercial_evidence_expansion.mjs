#!/usr/bin/env node
/**
 * scripts/wave10d_commercial_evidence_expansion.mjs
 *
 * Wave 10D — commercial evidence expansion over the allowed sources.
 *
 * What it does:
 *  1. Reads the evidence archive (every allowed product check), the eBay store
 *     and the live production snapshot.
 *  2. Groups the archived ASINs per canonical part, so a rejected ASIN never
 *     hides a second, usable ASIN for the same STIHL part.
 *  3. Reports a commercial priority worklist in the owner's order: no buy link,
 *     eBay without Amazon, NL without DE, GSC priority models, maintenance,
 *     repair and service kits.
 *  4. Checks the 234 measured GTINs for identity conflicts and cross-market
 *     matches.
 *  5. Writes a candidate evidence package for the agent that owns the central
 *     matching policy (Fase 116). Nothing is activated here and no matching rule
 *     is changed.
 *
 * Usage:
 *   node scripts/wave10d_commercial_evidence_expansion.mjs
 *   node scripts/wave10d_commercial_evidence_expansion.mjs --no-fetch
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';

import { readEvidenceArchiveSource } from '../src/affiliate/AmazonContinuousSources.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import {
  buildCandidateDeliveryPackage,
  classifyCommercialPriority,
  detectGtinConflicts,
  evidenceFields,
  groupAlternativeAsins,
  normalizeMarketKey
} from '../src/affiliate/AmazonEvidenceExpansion.js';

const args = new Set(process.argv.slice(2));
const noFetch = args.has('--no-fetch');
const outDir = path.join(projectRoot, 'output', 'wave10d');
fs.mkdirSync(outDir, { recursive: true });

const BUYABLE_URL = 'https://www.stihldecoder.nl/api/database-monitor/buyable-parts.json';
const compact = value => String(value ?? '').replace(/[^0-9]/g, '');

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function fetchJson(url, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Production buy links per canonical part, per marketplace. */
async function loadProduction() {
  if (noFetch) return { available: false, reason: 'FETCH_DISABLED', byPart: new Map(), counts: {} };
  try {
    const payload = await fetchJson(BUYABLE_URL);
    const byPart = new Map();
    const source = payload?.marketplace_by_part && typeof payload.marketplace_by_part === 'object'
      ? payload.marketplace_by_part
      : {};
    for (const [rawPart, markets] of Object.entries(source)) {
      const part = compact(rawPart);
      if (!/^\d{11}$/.test(part)) continue;
      const keys = new Set();
      for (const market of (Array.isArray(markets) ? markets : [])) {
        const raw = String(market || '').toLowerCase();
        if (normalizeMarketKey(raw)) keys.add(raw);
      }
      byPart.set(part, keys);
    }
    return {
      available: byPart.size > 0,
      reason: byPart.size > 0 ? null : 'EMPTY_SNAPSHOT',
      generated_at: payload?.generated_at || null,
      byPart,
      counts: {
        unique_parts: payload?.unique_parts_count ?? byPart.size,
        ebay_active_offers: payload?.ebay_active_offers_count ?? null,
        amazon_active_offers: payload?.amazon_active_offers_count ?? null
      }
    };
  } catch (error) {
    return { available: false, reason: String(error.message || error), byPart: new Map(), counts: {} };
  }
}

/** eBay store coverage per canonical part. */
function loadEbayStore() {
  const doc = readJson(path.join(projectRoot, 'data', 'affiliate', 'ebay_offers.json'), {});
  const byPart = new Map();
  let active = 0;
  for (const offer of (Array.isArray(doc?.offers) ? doc.offers : [])) {
    if (offer?.status !== 'ACTIVE') continue;
    const part = compact(offer.part_number);
    if (!/^\d{11}$/.test(part)) continue;
    const key = normalizeMarketKey(offer.marketplace);
    if (!key) continue;
    active += 1;
    if (!byPart.has(part)) byPart.set(part, new Set());
    byPart.get(part).add(key);
  }
  return { byPart, active_offers: active, updated_at: doc?.updated_at || null };
}

/** Diagram sections and models per part, from the sharded fitment files. */
async function loadFitmentContext(partsOfInterest, priorityModelIds) {
  const index = readJson(path.join(projectRoot, 'data', 'model_part_fitments.json'), {});
  const shardFiles = Array.isArray(index?.shard_files) ? index.shard_files : [];
  const sections = new Map();
  const models = new Map();
  const modelPartCounts = new Map();
  let lines = 0;
  for (const shard of shardFiles) {
    const file = path.join(projectRoot, 'data', shard.replace(/^data\//, ''));
    if (!fs.existsSync(file)) continue;
    const reader = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()) });
    for await (const line of reader) {
      if (!line) continue;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      lines += 1;
      const part = compact(row.part_number);
      if (!/^\d{11}$/.test(part)) continue;
      const model = String(row.canonical_model_id || '');
      if (model && priorityModelIds.has(model)) modelPartCounts.set(model, (modelPartCounts.get(model) || new Set()).add(part));
      if (!partsOfInterest.has(part)) continue;
      if (row.section_name) {
        if (!sections.has(part)) sections.set(part, new Set());
        sections.get(part).add(String(row.section_name));
      }
      if (model && priorityModelIds.has(model)) {
        if (!models.has(part)) models.set(part, new Set());
        models.get(part).add(model);
      }
    }
  }
  return { sections, models, modelPartCounts, lines, shards: shardFiles.length };
}

function count(list) {
  const out = {};
  for (const value of list) {
    if (value === null || value === undefined) continue;
    out[value] = (out[value] || 0) + 1;
  }
  return out;
}

async function main() {
  const registry = new VerifiedOfferRegistry({
    productionActivationAllowed: false,
    registryPath: path.join(projectRoot, 'data', 'affiliate', 'verified_amazon_registry.json')
  });
  registry.loadFromFile();
  const env = {
    AMAZON_ASSOCIATE_TAG_NL: process.env.AMAZON_ASSOCIATE_TAG_NL || 'srihldecoder2-21',
    AMAZON_ASSOCIATE_TAG_DE: process.env.AMAZON_ASSOCIATE_TAG_DE || 'srihldecode00-21',
    AMAZON_DIRECT_ASIN_ENABLED: 'true'
  };
  const now = Date.now();

  const source = readEvidenceArchiveSource({ maxCandidates: 20000 });
  const archive = source.candidates.filter(candidate => /^[A-Z0-9]{10}$/.test(String(candidate.asin || '')));
  const production = await loadProduction();
  const ebay = loadEbayStore();

  const priorityModelReport = readJson(path.join(projectRoot, 'output', 'phase81', 'PHASE81_PRIORITY_MODELS.json'), {});
  const priorityModels = Array.isArray(priorityModelReport?.models) ? priorityModelReport.models : [];
  const priorityModelIds = new Set(priorityModels.map(model => model.fitment_id || String(model.canonical_model_id || '').replace(/^stihl_/, '')).filter(Boolean));
  const priorityModelNameById = new Map(priorityModels.map(model => [
    model.fitment_id || String(model.canonical_model_id || '').replace(/^stihl_/, ''),
    model.model_name || model.canonical_model_id
  ]));

  const partsOfInterest = new Set(archive.map(candidate => candidate.part_number));
  const fitments = await loadFitmentContext(partsOfInterest, priorityModelIds);

  const evaluated = archive.map(candidate => {
    const evaluation = evaluateAmazonCandidate({ candidate, registry, env, now });
    return {
      ...candidate,
      status: evaluation.status,
      reasons: evaluation.reasons || [],
      fields: evidenceFields(candidate)
    };
  });

  const statusCounts = count(evaluated.map(row => row.status));
  const reasonCounts = {};
  for (const row of evaluated) {
    for (const reason of row.reasons) {
      const code = String(reason).split(':')[0];
      reasonCounts[code] = (reasonCounts[code] || 0) + 1;
    }
  }

  const alternatives = groupAlternativeAsins(evaluated);
  const alternativesByPartMarket = new Map();
  for (const group of alternatives.groups) {
    alternativesByPartMarket.set(`${group.part_number}|${group.marketplace}`, group.alternative_asins.concat(group.rejected_asins));
  }

  const gtin = detectGtinConflicts(evaluated.map(row => ({
    part_number: row.part_number,
    asin: row.asin,
    marketplace: row.marketplace,
    gtin: row.ean_gtin
  })));

  // ASIN-relation-only blockers: everything else already passes.
  const asinRelationReasons = new Set(['INDEPENDENT_ASIN_RELATION_UNSUPPORTED', 'INDEPENDENT_ASIN_CORROBORATION_MISSING']);
  const nearCandidates = evaluated.filter(row =>
    row.status === 'NEEDS_EVIDENCE'
    && row.reasons.length > 0
    && row.reasons.every(reason => asinRelationReasons.has(String(reason).split(':')[0]))
  );
  const nearReasonSplit = count(nearCandidates.map(row => String(row.reasons[0] || '').split(':')[0]));
  const gtinRows = evaluated.filter(row => /^\d{8,14}$/.test(compact(row.ean_gtin))).length;

  // Per-part commercial priority.
  const partRows = new Map();
  for (const row of evaluated) {
    if (!partRows.has(row.part_number)) {
      const produced = production.available ? [...(production.byPart.get(row.part_number) || [])] : [];
      // The snapshot names the engine per marketplace (`amazon.nl`, `ebay.de`).
      // Keep that distinction: eBay coverage is not Amazon coverage.
      const amazonMarkets = produced.filter(market => market.startsWith('amazon'));
      const ebayMarkets = new Set([
        ...(ebay.byPart.get(row.part_number) || []),
        ...produced.filter(market => market.startsWith('ebay'))
      ]);
      const classification = classifyCommercialPriority({
        partNumber: row.part_number,
        productionMarkets: produced,
        ebayMarkets: [...ebayMarkets],
        amazonMarkets,
        gscPriorityModels: [...(fitments.models.get(row.part_number) || [])],
        sections: [...(fitments.sections.get(row.part_number) || [])],
        productionAvailable: production.available
      });
      partRows.set(row.part_number, classification);
    }
  }

  const priorityCounts = {};
  for (const classification of partRows.values()) {
    if (classification.primary_priority === null) continue;
    const key = `${classification.primary_priority}. ${classification.primary_label}`;
    priorityCounts[key] = (priorityCounts[key] || 0) + 1;
  }
  const partsByPriority = {};
  for (const [part, classification] of partRows) {
    for (const tag of classification.priorities) {
      const key = String(tag.priority);
      if (!partsByPriority[key]) partsByPriority[key] = [];
      partsByPriority[key].push(part);
    }
  }

  // Alternative ASINs that no owner release and no registry row carries yet.
  const releaseAsins = new Set();
  for (const releaseName of ['113d', '115a']) {
    const release = readJson(path.join(projectRoot, 'data', 'affiliate', `amazon_owner_release_${releaseName}.json`), {});
    for (const candidate of (Array.isArray(release?.candidates) ? release.candidates : [])) {
      if (candidate?.asin) releaseAsins.add(String(candidate.asin).toUpperCase());
    }
  }
  const archivedAsins = new Set(evaluated.map(row => String(row.asin).toUpperCase()));
  const unlistedAlternativeAsins = [];
  for (const group of alternatives.groups) {
    for (const asin of group.alternative_asins) {
      if (releaseAsins.has(asin)) continue;
      const row = group.asins.find(entry => entry.asin === asin);
      unlistedAlternativeAsins.push({
        part_number: group.part_number,
        marketplace: group.marketplace,
        asin,
        status: row?.status || 'UNKNOWN'
      });
    }
  }

  // The package leads with the candidates that carry the newest evidence: an
  // alternative ASIN for the same part, then the rows that only wait for the
  // ASIN relation. Nothing is dropped silently; the cap is reported.
  const deliveryOrder = evaluated
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const score = entry => {
        const key = `${compact(entry.row.part_number)}|${normalizeMarketKey(entry.row.marketplace)}`;
        const alternative = (alternativesByPartMarket.get(key) || []).some(asin => asin !== entry.row.asin) ? 2 : 0;
        const near = nearCandidates.includes(entry.row) ? 1 : 0;
        return alternative + near;
      };
      return score(b) - score(a) || a.index - b.index;
    })
    .map(entry => entry.row);
  const deliveryPackage = buildCandidateDeliveryPackage({
    rows: deliveryOrder.map(row => ({
      ...row,
      product_title: row.product_title ? String(row.product_title).slice(0, 200) : null,
      manufacturer_part_number_source: row.manufacturer_part_number_source || null
    })),
    alternativesByPartMarket,
    // The package is a review document, not a data dump: the 400 rows with the
    // strongest evidence (an alternative ASIN, then the ASIN-relation-only
    // rows) keep it readable in review and small enough for the repository.
    maxRows: 400
  });
  deliveryPackage.rows_available = evaluated.filter(row => row.status !== 'REJECTED').length;
  deliveryPackage.rows_capped = deliveryPackage.rows_available > deliveryPackage.candidates.length;

  const fieldFilled = {};
  const fieldMissing = {};
  for (const row of evaluated) {
    for (const name of row.fields.filled) fieldFilled[name] = (fieldFilled[name] || 0) + 1;
    for (const name of row.fields.missing) fieldMissing[name] = (fieldMissing[name] || 0) + 1;
  }

  const gscModelCoverage = [...fitments.modelPartCounts.entries()]
    .map(([model, parts]) => ({
      model_id: model,
      model_name: priorityModelNameById.get(model) || model,
      catalog_parts: parts.size,
      covered_by_archive: [...parts].filter(part => partsOfInterest.has(part)).length
    }))
    .sort((a, b) => b.covered_by_archive - a.covered_by_archive);

  const summary = {
    schema_version: 'wave10d-commercial-evidence-expansion-v1',
    phase: 'WAVE10D',
    generated_at: new Date().toISOString(),
    archive: {
      status: source.status,
      rows: archive.length,
      unique_parts: partsOfInterest.size,
      unique_asins: archivedAsins.size
    },
    production: {
      available: production.available,
      reason: production.reason || null,
      generated_at: production.generated_at || null,
      counts: production.counts
    },
    ebay_store: { active_offers: ebay.active_offers, updated_at: ebay.updated_at },
    statuses: statusCounts,
    top_reasons: Object.entries(reasonCounts).sort((a, b) => b[1] - a[1]).slice(0, 15),
    evidence_fields: { filled: fieldFilled, missing: fieldMissing },
    near_candidates: {
      asin_relation_only: nearCandidates.length,
      parts: new Set(nearCandidates.map(row => row.part_number)).size,
      reason_split: nearReasonSplit
    },
    alternative_asins: {
      parts_with_multiple_asins: alternatives.parts_with_multiple_asins,
      parts_with_rejected_and_alternative: alternatives.parts_with_rejected_and_alternative,
      alternative_asins_not_in_owner_releases: unlistedAlternativeAsins.length,
      samples: alternatives.groups.slice(0, 25),
      unlisted_samples: unlistedAlternativeAsins.slice(0, 50)
    },
    gtin: { ...gtin, rows_with_gtin: gtinRows },
    commercial_priorities: {
      parts_classified: partRows.size,
      primary_counts: priorityCounts,
      part_samples: Object.fromEntries(Object.entries(partsByPriority).map(([key, parts]) => [key, parts.slice(0, 25)])),
      gsc_priority_models: gscModelCoverage.slice(0, 25)
    },
    fitments: { shards: fitments.shards, lines: fitments.lines },
    delivery_package: {
      file: 'output/wave10d/wave10d_candidate_delivery.json',
      candidates: deliveryPackage.candidates.length,
      note: deliveryPackage.note
    }
  };

  fs.writeFileSync(path.join(outDir, 'wave10d_commercial_evidence_expansion.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(outDir, 'wave10d_candidate_delivery.json'), `${JSON.stringify(deliveryPackage, null, 2)}\n`, 'utf8');

  const lines = [
    '# Wave 10D — commerciële bewijsuitbreiding (gemeten)',
    '',
    `Gemeten: ${summary.generated_at}`,
    '',
    '| Meetpunt | Waarde |',
    '| --- | ---: |',
    `| Archiefrijen | ${summary.archive.rows} |`,
    `| Unieke onderdelen | ${summary.archive.unique_parts} |`,
    `| Unieke ASIN's | ${summary.archive.unique_asins} |`,
    `| Productiesnapshot beschikbaar | ${summary.production.available ? 'ja' : `nee (${summary.production.reason})`} |`,
    `| eBay ACTIVE in de repo | ${summary.ebay_store.active_offers} |`,
    `| Kandidaten die alleen op ASIN-relatie wachten | ${summary.near_candidates.asin_relation_only} |`,
    `| Onderdelen met meer dan één ASIN | ${summary.alternative_asins.parts_with_multiple_asins} |`,
    `| Onderdelen met een afgewezen én een alternatief ASIN | ${summary.alternative_asins.parts_with_rejected_and_alternative} |`,
    `| Alternatieve ASIN's buiten de eigenaarreleases | ${summary.alternative_asins.alternative_asins_not_in_owner_releases} |`,
    `| Uitlevering in de pakketselectie | ${summary.delivery_package.candidates} van ${deliveryPackage.rows_available} |`,
    `| Rijen met een gevalideerde GTIN | ${summary.gtin.rows_with_gtin} |`,
    `| Unieke GTIN's | ${summary.gtin.gtins} |`,
    `| GTIN's op meer dan één onderdeel | ${summary.gtin.conflicting_gtins} |`,
    `| GTIN's die NL en DE verbinden | ${summary.gtin.cross_marketplace_gtins} |`,
    '',
    '## Bewijsvelden',
    '',
    '| Veld | Aanwezig | Ontbreekt |',
    '| --- | ---: | ---: |',
    ...Object.keys(fieldFilled).sort().map(name => `| ${name} | ${fieldFilled[name]} | ${fieldMissing[name] || 0} |`),
    '',
    '## Commerciële prioriteit (per onderdeel)',
    '',
    '| Prioriteit | Onderdelen |',
    '| --- | ---: |',
    ...Object.entries(priorityCounts).sort((a, b) => Number(a[0]) - Number(b[0])).map(([label, value]) => `| ${label} | ${value} |`),
    '',
    '## Status',
    '',
    ...Object.entries(statusCounts).map(([status, value]) => `- ${status}: ${value}`),
    ''
  ];
  fs.writeFileSync(path.join(outDir, 'wave10d_commercial_evidence_expansion.md'), `${lines.join('\n')}\n`, 'utf8');

  console.log(JSON.stringify({
    archive: summary.archive,
    production: summary.production,
    statuses: summary.statuses,
    near_candidates: summary.near_candidates,
    alternative_asins: {
      parts_with_multiple_asins: summary.alternative_asins.parts_with_multiple_asins,
      parts_with_rejected_and_alternative: summary.alternative_asins.parts_with_rejected_and_alternative,
      unlisted: summary.alternative_asins.alternative_asins_not_in_owner_releases
    },
    gtin: { gtins: summary.gtin.gtins, conflicting: summary.gtin.conflicting_gtins, cross: summary.gtin.cross_marketplace_gtins },
    priorities: priorityCounts,
    delivery_candidates: summary.delivery_package.candidates
  }, null, 2));
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exit(1);
});
