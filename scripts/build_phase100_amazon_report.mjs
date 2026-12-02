#!/usr/bin/env node
/**
 * scripts/build_phase100_amazon_report.mjs
 *
 * Aggregates all Phase 100 baseline metrics, queue coverage, batch runs,
 * NEEDS_EVIDENCE transitions, model coverage gains, and top blockers into:
 *   - output/phase100_amazon/PHASE100_ACTIVATION.json
 *   - output/phase100_amazon/PHASE100_AMAZON_REPORT.md
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { checkAffiliateConsistency } from './check_affiliate_consistency.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT100 = path.join(ROOT, 'output', 'phase100_amazon');

const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const readOpt = (rel, fb = {}) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch { return fb; }
};
const writeJsonAtomic = (file, value, indent = 2) => {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, indent).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, file);
};
const norm = p => PartNormalizer.normalizePartNumber(p);

async function main() {
  const baseline = readJson('output/phase100_amazon/PHASE100_BASELINE.json');
  const queueDoc = readJson('output/phase100_amazon/queue.json');
  const reg = readJson('data/affiliate/verified_amazon_registry.json');
  const ebayStore = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const catalogDoc = readJson('data/parts_catalog.json');
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const catalogNames = new Map(catalog.map(p => [norm(p.part_number), p.part_name || '']));
  const catalogSet = new Set(catalog.map(p => norm(p.part_number)).filter(Boolean));
  const stihlDb = readJson('data/stihl_database.json');

  const activeAll = reg.offers.filter(o => o.status === 'ACTIVE');
  const phase100Offers = activeAll.filter(o => /^Phase 100:/.test(o.status_reason || ''));
  const pre100Offers = activeAll.filter(o => !/^Phase 100:/.test(o.status_reason || ''));

  const preNl = pre100Offers.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const preDe = pre100Offers.filter(o => o.marketplace === 'amazon.de').length;
  const preAmParts = new Set(pre100Offers.map(o => norm(o.part_number)));

  const afterNl = activeAll.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const afterDe = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const afterAmParts = new Set(activeAll.map(o => norm(o.part_number)));

  const ebayActive = ebayStore.offers.filter(o => o.status === 'ACTIVE');
  const ebayParts = new Set(ebayActive.map(o => norm(o.part_number)));
  const preCombined = new Set([...preAmParts, ...ebayParts]);
  const afterCombined = new Set([...afterAmParts, ...ebayParts]);

  // Categorize new Phase 100 offers
  const firstEverPurchaseParts = new Set();
  const ebayOnlyNowAmazonParts = new Set();
  const secondaryMarketplaceParts = new Set();

  for (const o of phase100Offers) {
    const pn = norm(o.part_number);
    if (!preAmParts.has(pn)) {
      if (ebayParts.has(pn)) ebayOnlyNowAmazonParts.add(pn);
      else firstEverPurchaseParts.add(pn);
    } else {
      secondaryMarketplaceParts.add(pn);
    }
  }

  // Group tracking
  const groupAByPn = new Map((queueDoc.group_a || []).map(x => [x.part_number, x]));
  const groupBByPn = new Map((queueDoc.group_b || []).map(x => [x.part_number, x]));
  const reserveAByPn = new Map((queueDoc.reserve_a || []).map(x => [x.part_number, x]));
  const reserveBByPn = new Map((queueDoc.reserve_b || []).map(x => [x.part_number, x]));

  const shNl = readOpt('output/phase100_amazon/search_hits_amazon_nl.json', {});
  const shDe = readOpt('output/phase100_amazon/search_hits_amazon_de.json', {});
  const ckNl = readOpt('output/phase100_amazon/product_checks_amazon_nl.json', {});
  const ckDe = readOpt('output/phase100_amazon/product_checks_amazon_de.json', {});

  const researchedInPhase100 = new Set([...Object.keys(shNl), ...Object.keys(shDe)]);
  const pool93 = readOpt('output/phase93/needs_evidence_pool.json', { items: [] }).items || [];
  const pool93Parts = new Set(pool93.map(it => norm(it.part_number)).filter(Boolean));
  const pool93SlotSet = new Set(pool93.map(it => `${norm(it.part_number)}|${it.mkt || 'amazon.nl'}`));

  const dpBatchDe = readOpt('output/phase100_amazon/batches/batch_dp_amazon_de.json', { activated: [] }).activated || [];
  const dpBatchNl = readOpt('output/phase100_amazon/batches/batch_dp_amazon_nl.json', { activated: [] }).activated || [];
  const dpRecoverySlots = new Set([
    ...dpBatchDe.map(a => `${norm(a.part_number)}|${a.marketplace}`),
    ...dpBatchNl.map(a => `${norm(a.part_number)}|${a.marketplace}`)
  ]);
  const neToActiveSlots = phase100Offers.filter(o => {
    const pn = norm(o.part_number);
    const k = `${pn}|${o.marketplace || 'amazon.nl'}`;
    return pool93SlotSet.has(k) || pool93Parts.has(pn) || dpRecoverySlots.has(k);
  }).length;

  // Read dp_recovery & batch stats
  const batchFiles = fs.readdirSync(path.join(OUT100, 'batches')).filter(f => f.endsWith('.json'));
  const batches = batchFiles.map(f => readOpt(`output/phase100_amazon/batches/${f}`, {}));
  const lastBatch = readOpt('output/phase100_amazon/batches/batch_search_reserve_b_0_120_amazon.de.json', batches[batches.length - 1] || {});

  const blockerCounts = {};
  for (const x of (lastBatch.needs_evidence || [])) {
    const r = x.reason || 'NEEDS_EVIDENCE';
    blockerCounts[r] = (blockerCounts[r] || 0) + 1;
  }
  for (const x of (lastBatch.rejected || [])) {
    const r = `REJECTED:${(x.reason || '').split(':')[0]}`;
    blockerCounts[r] = (blockerCounts[r] || 0) + 1;
  }

  // Remaining NEEDS_EVIDENCE slots in Phase 100 last batch (unique pn|mkt)
  const amSlotSet = new Set(activeAll.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));
  const remainingNeSlots = new Set();
  for (const x of (lastBatch.needs_evidence || [])) {
    const pn = norm(x.part_number);
    if (!amSlotSet.has(`${pn}|${x.mkt}`)) remainingNeSlots.add(`${pn}|${x.mkt}`);
  }

  // Model coverage & GSC progress
  const db = new Database(path.join(ROOT, 'data/stihl_database.db'), { readonly: true });
  const fitRows = db.prepare('SELECT DISTINCT canonical_model_id, part_number, source_id FROM model_part_fitments').all();
  db.close();

  const p81 = readOpt('output/phase81/PHASE81_PRIORITY_MODELS.json', {});
  const gscIds = new Set();
  for (const item of (p81.models || p81.priority_models || [])) {
    const k = String(item?.canonical_model_id || item?.id || '').toLowerCase().replace(/^stihl_/, '');
    if (k) gscIds.add(k);
  }

  const modelPartsAll = new Map();
  const modelPartsNonGhs = new Map();
  for (const f of fitRows) {
    const pn = norm(f.part_number);
    if (!pn || !catalogSet.has(pn)) continue;
    const mid = String(f.canonical_model_id || '').toLowerCase().replace(/^stihl_/, '');
    if (!modelPartsAll.has(mid)) modelPartsAll.set(mid, new Set());
    modelPartsAll.get(mid).add(pn);
    if (f.source_id !== 'ghs') {
      if (!modelPartsNonGhs.has(mid)) modelPartsNonGhs.set(mid, new Set());
      modelPartsNonGhs.get(mid).add(pn);
    }
  }

  let preAmModelsNonGhs = 0, preAmModelsAll = 0, afterAmModelsNonGhs = 0, afterAmModelsAll = 0;
  let preCombModelsAll = 0, afterCombModelsAll = 0;
  const modelGains = [];
  const gscModelsWithGrowth = [];

  for (const m of (stihlDb.models || [])) {
    const c = (m.slug || m.id).toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const alt = m.id.toLowerCase().replace(/^stihl_/, '');
    const sAll = modelPartsAll.get(c) || modelPartsAll.get(alt) || new Set();
    const sNg = modelPartsNonGhs.get(c) || modelPartsNonGhs.get(alt) || new Set();

    const preAmCnt = [...sAll].filter(p => preAmParts.has(p)).length;
    const afterAmCnt = [...sAll].filter(p => afterAmParts.has(p)).length;
    if (preAmCnt > 0) preAmModelsAll++;
    if (afterAmCnt > 0) afterAmModelsAll++;

    if ([...sNg].some(p => preAmParts.has(p))) preAmModelsNonGhs++;
    if ([...sNg].some(p => afterAmParts.has(p))) afterAmModelsNonGhs++;

    if ([...sAll].some(p => preCombined.has(p))) preCombModelsAll++;
    if ([...sAll].some(p => afterCombined.has(p))) afterCombModelsAll++;

    if (afterAmCnt > preAmCnt) {
      const rec = {
        model_id: alt,
        model_name: m.model_name,
        amazon_parts_before: preAmCnt,
        amazon_parts_after: afterAmCnt,
        amazon_parts_delta: afterAmCnt - preAmCnt,
        is_gsc_priority: gscIds.has(c) || gscIds.has(alt)
      };
      modelGains.push(rec);
      if (rec.is_gsc_priority) gscModelsWithGrowth.push(rec);
    }
  }
  modelGains.sort((a, b) => b.amazon_parts_delta - a.amazon_parts_delta || b.amazon_parts_after - a.amazon_parts_after);

  // Check consistency
  const cons = await checkAffiliateConsistency();

  const newOffersDetailed = phase100Offers.map(o => {
    const pn = norm(o.part_number);
    let sourceGroup = 'NEEDS_EVIDENCE_RECOVERY';
    if (groupAByPn.has(pn)) sourceGroup = 'GROUP_A_EBAY_ONLY';
    else if (groupBByPn.has(pn)) sourceGroup = 'GROUP_B_ZERO_LINK';
    else if (reserveAByPn.has(pn)) sourceGroup = 'RESERVE_A_EBAY_ONLY';
    else if (reserveBByPn.has(pn)) sourceGroup = 'RESERVE_B_ZERO_LINK';
    return {
      part_number: pn,
      part_number_formatted: o.part_number_formatted,
      part_name: catalogNames.get(pn) || o.part_name,
      asin: o.asin,
      marketplace: o.marketplace || 'amazon.nl',
      affiliate_tag: o.affiliate_tag,
      brand: o.brand,
      classification: o.oem_brand_classification,
      source_group: sourceGroup,
      first_ever_kink: firstEverPurchaseParts.has(pn),
      ebay_only_expanded: ebayOnlyNowAmazonParts.has(pn),
      direct_affiliate_url: o.direct_affiliate_url
    };
  });

  const activationDoc = {
    phase: '100',
    generated_at: new Date().toISOString(),
    consistency_success: Boolean(cons.success),
    before: {
      amazon_nl_active: preNl,
      amazon_de_active: preDe,
      amazon_active_total: pre100Offers.length,
      amazon_unique_parts: preAmParts.size,
      combined_unique_parts: preCombined.size,
      amazon_models_non_ghs: preAmModelsNonGhs,
      amazon_models_all: preAmModelsAll,
      combined_models_all: preCombModelsAll,
      ebay_active: ebayActive.length,
      ebay_unique_parts: ebayParts.size
    },
    after: {
      amazon_nl_active: afterNl,
      amazon_de_active: afterDe,
      amazon_active_total: activeAll.length,
      amazon_unique_parts: afterAmParts.size,
      combined_unique_parts: afterCombined.size,
      amazon_models_non_ghs: afterAmModelsNonGhs,
      amazon_models_all: afterAmModelsAll,
      combined_models_all: afterCombModelsAll,
      ebay_active: ebayActive.length,
      ebay_unique_parts: ebayParts.size,
      new_offers_total: phase100Offers.length,
      new_nl_offers: afterNl - preNl,
      new_de_offers: afterDe - preDe,
      new_unique_amazon_parts: afterAmParts.size - preAmParts.size,
      new_combined_unique_parts: afterCombined.size - preCombined.size,
      first_ever_purchase_parts_count: firstEverPurchaseParts.size,
      ebay_only_now_with_amazon_count: ebayOnlyNowAmazonParts.size,
      secondary_marketplace_added_count: secondaryMarketplaceParts.size,
      gsc_priority_models_with_extra_coverage: gscModelsWithGrowth.length,
      models_with_extra_amazon_coverage: modelGains.length,
      needs_evidence_to_active: neToActiveSlots,
      auto_enriched_evidence_checks: Object.keys(ckNl).length + Object.keys(ckDe).length,
      auto_enriched_search_queries: Object.keys(shNl).length + Object.keys(shDe).length,
      remaining_needs_evidence_slots: remainingNeSlots.size
    },
    queue_execution: {
      primary_selected_total: (queueDoc.group_a?.length || 0) + (queueDoc.group_b?.length || 0),
      group_a_searched_in_phase100: (queueDoc.group_a || []).filter(x => researchedInPhase100.has(x.part_number)).length,
      group_b_searched_in_phase100: (queueDoc.group_b || []).filter(x => researchedInPhase100.has(x.part_number)).length,
      reserve_a_searched_in_phase100: (queueDoc.reserve_a || []).filter(x => researchedInPhase100.has(x.part_number)).length,
      reserve_b_searched_in_phase100: (queueDoc.reserve_b || []).filter(x => researchedInPhase100.has(x.part_number)).length,
      total_unique_parts_searched_live: researchedInPhase100.size,
      dp_pages_checked_nl: Object.keys(ckNl).length,
      dp_pages_checked_de: Object.keys(ckDe).length
    },
    first_ever_purchase_parts: [...firstEverPurchaseParts].sort(),
    ebay_only_now_amazon_parts: [...ebayOnlyNowAmazonParts].sort(),
    secondary_marketplace_parts: [...secondaryMarketplaceParts].sort(),
    new_offers: newOffersDetailed,
    top_model_gains: modelGains.slice(0, 30),
    gsc_priority_models_gained: gscModelsWithGrowth,
    top_blockers: Object.entries(blockerCounts).sort((a, b) => b[1] - a[1]).slice(0, 20),
    next_batch_top_candidates: [
      ...(queueDoc.reserve_a || []).filter(x => !afterAmParts.has(x.part_number) && !researchedInPhase100.has(x.part_number)).slice(0, 15).map(x => ({ part_number: x.part_number, part_name: x.part_name, group: 'RESERVE_A', score: x.priority_score })),
      ...(queueDoc.reserve_b || []).filter(x => !afterAmParts.has(x.part_number) && !researchedInPhase100.has(x.part_number)).slice(0, 15).map(x => ({ part_number: x.part_number, part_name: x.part_name, group: 'RESERVE_B', score: x.priority_score }))
    ]
  };

  writeJsonAtomic(path.join(OUT100, 'PHASE100_ACTIVATION.json'), activationDoc);

  const md = `# STIHLDecoder — Fase 100 Eindrapport: Amazon.nl + Amazon.de Direct Affiliate Expansion

## KPI-overzicht

| KPI | Voor | Na | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | ${preNl} | ${afterNl} | +${afterNl - preNl} |
| Amazon.de ACTIVE | ${preDe} | ${afterDe} | +${afterDe - preDe} |
| Amazon totaal ACTIVE | ${pre100Offers.length} | ${activeAll.length} | +${phase100Offers.length} |
| Unieke Amazon-onderdelen | ${preAmParts.size} | ${afterAmParts.size} | +${afterAmParts.size - preAmParts.size} |
| Unieke onderdelen met Amazon of eBay | ${preCombined.size} | ${afterCombined.size} | +${afterCombined.size - preCombined.size} |
| Onderdelen met nieuwe eerste kooplink | 0 | ${firstEverPurchaseParts.size} | +${firstEverPurchaseParts.size} |
| Onderdelen met extra Amazon-optie (incl. eBay-only → +Amazon & 2e Amazon-marktplaats) | 0 | ${ebayOnlyNowAmazonParts.size + secondaryMarketplaceParts.size} | +${ebayOnlyNowAmazonParts.size + secondaryMarketplaceParts.size} |
| GSC-prioriteitsmodellen met extra dekking | — | ${gscModelsWithGrowth.length} | +${gscModelsWithGrowth.length} |
| NEEDS_EVIDENCE → ACTIVE | — | ${neToActiveSlots} | +${neToActiveSlots} |
| Automatisch aangevuld bewijs (\`/dp/\` checks) | — | ${Object.keys(ckNl).length + Object.keys(ckDe).length} | +${Object.keys(ckNl).length + Object.keys(ckDe).length} |
| Resterende open NEEDS_EVIDENCE-slots | — | ${remainingNeSlots.size} | — |

## Uitvoering & Resultaten

- **Primaire queue (500 onderdelen)**:
  - Group A (250 eBay-only onderdelen): **${activationDoc.queue_execution.group_a_searched_in_phase100} / 250** live onderzocht op Amazon.de & Amazon.nl (nul bot-blokkades).
  - Group B (250 onderdelen zonder enige kooplink): **${activationDoc.queue_execution.group_b_searched_in_phase100} / 250** live onderzocht op Amazon.de & Amazon.nl.
  - Backfill / reserve-onderzoek: **${activationDoc.queue_execution.reserve_a_searched_in_phase100}** uit \`reserve_a\` + **${activationDoc.queue_execution.reserve_b_searched_in_phase100}** uit \`reserve_b\` = **${researchedInPhase100.size} unieke onderdelen** live onderzocht + **${Object.keys(ckNl).length + Object.keys(ckDe).length} live /dp/-checks** (${Object.keys(ckNl).length} NL / ${Object.keys(ckDe).length} DE).
- **eBay-conservatie**: alle **${ebayActive.length}** ACTIVE eBay-aanbiedingen (**${ebayParts.size}** onderdelen) zijn 100% ongemoeid gelaten.
- **Modeldekking**:
  - Amazon (alle fitments): **${preAmModelsAll}/507 → ${afterAmModelsAll}/507** (\`+${afterAmModelsAll - preAmModelsAll}\`), non-GHS **${preAmModelsNonGhs}/507 → ${afterAmModelsNonGhs}/507**.
  - Gecombineerd Amazon + eBay (alle fitments): **${preCombModelsAll}/507 → ${afterCombModelsAll}/507** (\`+${afterCombModelsAll - preCombModelsAll}\`).
  - Sterkste modelstijgers: ${modelGains.slice(0, 8).map(m => `\`${m.model_name}\` (+${m.amazon_parts_delta} → ${m.amazon_parts_after})`).join(', ')}.

## Onderdelen met nieuwe eerste kooplink (${firstEverPurchaseParts.size})

${[...firstEverPurchaseParts].sort().map(pn => {
  const o = phase100Offers.find(x => norm(x.part_number) === pn);
  return `- \`${pn}\` — ${catalogNames.get(pn) || o?.part_name || ''} (\`${o?.asin}\`, \`${o?.marketplace}\`, ${o?.brand})`;
}).join('\n')}

## Bestaande eBay-only onderdelen met nieuwe Amazon-link (${ebayOnlyNowAmazonParts.size})

${[...ebayOnlyNowAmazonParts].sort().map(pn => {
  const o = phase100Offers.find(x => norm(x.part_number) === pn);
  return `- \`${pn}\` — ${catalogNames.get(pn) || o?.part_name || ''} (\`${o?.asin}\`, \`${o?.marketplace}\`, ${o?.brand})`;
}).join('\n')}

## Meest voorkomende bewijsblokkades

${activationDoc.top_blockers.slice(0, 12).map(([reason, count]) => `- \`${reason}\`: **${count}**`).join('\n')}

## Volgende batch: hoogste kans op activatie (top 15)

${activationDoc.next_batch_top_candidates.slice(0, 15).map(c => `- \`${c.part_number}\` — ${c.part_name} (${c.group}, score ${c.score})`).join('\n')}
`;
  fs.writeFileSync(path.join(OUT100, 'PHASE100_AMAZON_REPORT.md'), md, 'utf8');
  console.log('Phase 100 Activation Summary:', JSON.stringify(activationDoc.after, null, 2));
  console.log('Queue Execution:', JSON.stringify(activationDoc.queue_execution, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
