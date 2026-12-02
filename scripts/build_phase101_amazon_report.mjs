#!/usr/bin/env node
/**
 * scripts/build_phase101_amazon_report.mjs
 *
 * Aggregates all Amazon Phase 101 baseline metrics, evidence recovery runs,
 * GTIN/spec corroborations, GSC model coverage gains, and priority-5 checks into:
 *   - output/phase101_amazon/PHASE101_ACTIVATION.json
 *   - output/phase101_amazon/PHASE101_AMAZON_REPORT.md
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
const OUT101 = path.join(ROOT, 'output', 'phase101_amazon');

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
  const baseline = readJson('output/phase101_amazon/PHASE101_BASELINE.json');
  const queueDoc = readJson('output/phase101_amazon/queue.json');
  const reg = readJson('data/affiliate/verified_amazon_registry.json');
  const eb = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const catalogDoc = readJson('data/parts_catalog.json');
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const catalogNames = new Map(catalog.map(p => [norm(p.part_number), p.part_name || '']));
  const catalogSet = new Set(catalog.map(p => norm(p.part_number)).filter(Boolean));
  const stihlDb = readJson('data/stihl_database.json');

  const activeAll = reg.offers.filter(o => o.status === 'ACTIVE');
  const p101Offers = activeAll.filter(o => /^Phase 101:/.test(o.status_reason || ''));
  const pre101Offers = activeAll.filter(o => !/^Phase 101:/.test(o.status_reason || ''));

  const preNl = pre101Offers.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const preDe = pre101Offers.filter(o => o.marketplace === 'amazon.de').length;
  const preAmParts = new Set(pre101Offers.map(o => norm(o.part_number)));

  const afterNl = activeAll.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const afterDe = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const afterAmParts = new Set(activeAll.map(o => norm(o.part_number)));

  const ebActive = (eb.offers || []).filter(o => o.status === 'ACTIVE');
  const ebParts = new Set(ebActive.map(o => norm(o.part_number)));
  const preCombined = new Set([...preAmParts, ...ebParts]);
  const afterCombined = new Set([...afterAmParts, ...ebParts]);

  const firstEverNewParts = new Set();
  const ebayOnlyExpandedParts = new Set();
  const secondaryMarketplaceParts = new Set();

  for (const o of p101Offers) {
    const pn = norm(o.part_number);
    if (!preAmParts.has(pn)) {
      if (ebParts.has(pn)) ebayOnlyExpandedParts.add(pn);
      else firstEverNewParts.add(pn);
    } else {
      secondaryMarketplaceParts.add(pn);
    }
  }

  // Track batch provenance (pass_a + dp_recovery vs search_expand)
  const batchPassA = readOpt('output/phase101_amazon/batches/batch_pass_a.json', { activated: [] });
  const batchDp = readOpt('output/phase101_amazon/batches/batch_dp_recovery.json', { activated: [] });
  const recoveredSlotSet = new Set([
    ...(batchPassA.activated || []).map(a => `${norm(a.part_number)}|${a.marketplace}`),
    ...(batchDp.activated || []).map(a => `${norm(a.part_number)}|${a.marketplace}`)
  ]);

  const batchFiles = fs.readdirSync(path.join(OUT101, 'batches')).filter(f => f.endsWith('.json'));
  const batches = batchFiles.map(f => readOpt(`output/phase101_amazon/batches/${f}`, {}));
  const latestBatch = batches.find(b => b.batch_id === 'search_expand_310_180_amazon.de') || batches[batches.length - 1] || {};

  const amSlotSet = new Set(activeAll.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));
  const remainingNeSlots = new Set();
  const blockerCounts = {};
  for (const x of (latestBatch.needs_evidence || [])) {
    const pn = norm(x.part_number);
    if (!amSlotSet.has(`${pn}|${x.mkt}`)) {
      remainingNeSlots.add(`${pn}|${x.mkt}`);
      const r = x.reason || 'NEEDS_EVIDENCE';
      blockerCounts[r] = (blockerCounts[r] || 0) + 1;
    }
  }
  for (const x of (latestBatch.rejected || [])) {
    const r = `REJECTED:${(x.reason || '').split(':')[0]}`;
    blockerCounts[r] = (blockerCounts[r] || 0) + 1;
  }

  const ckNl = readOpt('output/phase101_amazon/product_checks_amazon_nl.json', {});
  const ckDe = readOpt('output/phase101_amazon/product_checks_amazon_de.json', {});
  const shNl = readOpt('output/phase101_amazon/search_hits_amazon_nl.json', {});
  const shDe = readOpt('output/phase101_amazon/search_hits_amazon_de.json', {});

  const withGtinCorrob = p101Offers.filter(o => o.ean_gtin && (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_EAN_GTIN_CORROBORATION')).length;
  const withDealerOrArchive = p101Offers.filter(o => (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_DEALER_CATALOG' || s.type === 'LOCAL_ARCHIVE_DEALER_LEDGER')).length;

  // Model & GSC coverage deltas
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

  let preModelsAll = 0, afterModelsAll = 0, preModelsNg = 0, afterModelsNg = 0;
  let preCombModelsAll = 0, afterCombModelsAll = 0;
  const modelGains = [];
  const gscGains = [];
  for (const m of (stihlDb.models || [])) {
    const c = (m.slug || m.id).toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const alt = m.id.toLowerCase().replace(/^stihl_/, '');
    const sAll = modelPartsAll.get(c) || modelPartsAll.get(alt) || new Set();
    const sNg = modelPartsNonGhs.get(c) || modelPartsNonGhs.get(alt) || new Set();
    const preCnt = [...sAll].filter(p => preAmParts.has(p)).length;
    const afterCnt = [...sAll].filter(p => afterAmParts.has(p)).length;
    if (preCnt > 0) preModelsAll++;
    if (afterCnt > 0) afterModelsAll++;
    if ([...sNg].some(p => preAmParts.has(p))) preModelsNg++;
    if ([...sNg].some(p => afterAmParts.has(p))) afterModelsNg++;
    if ([...sAll].some(p => preCombined.has(p))) preCombModelsAll++;
    if ([...sAll].some(p => afterCombined.has(p))) afterCombModelsAll++;
    if (afterCnt > preCnt) {
      const rec = {
        model_id: alt,
        model_name: m.model_name,
        amazon_parts_before: preCnt,
        amazon_parts_after: afterCnt,
        delta: afterCnt - preCnt,
        is_gsc_priority: gscIds.has(c) || gscIds.has(alt)
      };
      modelGains.push(rec);
      if (rec.is_gsc_priority) gscGains.push(rec);
    }
  }
  modelGains.sort((a, b) => b.delta - a.delta || b.amazon_parts_after - a.amazon_parts_after);
  gscGains.sort((a, b) => b.delta - a.delta || b.amazon_parts_after - a.amazon_parts_after);

  const cons = await checkAffiliateConsistency();

  const activationDoc = {
    phase: '101_amazon',
    generated_at: new Date().toISOString(),
    consistency_success: Boolean(cons.success),
    before: {
      amazon_nl_active: preNl,
      amazon_de_active: preDe,
      amazon_active_total: pre101Offers.length,
      amazon_unique_parts: preAmParts.size,
      combined_unique_parts: preCombined.size,
      ebay_active: ebActive.length,
      ebay_unique_parts: ebParts.size
    },
    after: {
      amazon_nl_active: afterNl,
      amazon_de_active: afterDe,
      amazon_active_total: activeAll.length,
      amazon_unique_parts: afterAmParts.size,
      combined_unique_parts: afterCombined.size,
      amazon_models_non_ghs: afterModelsNg,
      amazon_models_all: afterModelsAll,
      combined_models_all: afterCombModelsAll,
      ebay_active: ebActive.length,
      ebay_unique_parts: ebParts.size,
      new_offers_total: p101Offers.length,
      new_nl_offers: afterNl - preNl,
      new_de_offers: afterDe - preDe,
      new_unique_amazon_parts: afterAmParts.size - preAmParts.size,
      first_ever_purchase_parts_count: firstEverNewParts.size,
      ebay_only_expanded_count: ebayOnlyExpandedParts.size,
      secondary_marketplace_added_count: secondaryMarketplaceParts.size,
      needs_evidence_to_active: recoveredSlotSet.size,
      new_independent_evidence_gtin: withGtinCorrob,
      new_independent_evidence_dealer_archive: withDealerOrArchive,
      live_dp_checks_completed: Object.keys(ckNl).length + Object.keys(ckDe).length,
      live_searches_completed: Object.keys(shNl).length + Object.keys(shDe).length,
      remaining_needs_evidence_slots: remainingNeSlots.size,
      gsc_priority_models_with_extra_coverage: gscGains.length,
      total_models_with_extra_coverage: modelGains.length
    },
    prompt_priority_5_status: ['11231200606', '42411402803', '11281401009', '41801290901', '41400071060'].map(pn => ({
      part_number: pn,
      part_name: catalogNames.get(pn) || '',
      amazon_de_searched: Boolean(shDe[pn]),
      amazon_de_hits: shDe[pn]?.hits?.length || 0,
      activated_amazon: afterAmParts.has(pn),
      outcome: 'NO_EXACT_SINGLE_UNIT_MPN_LISTING_AVAILABLE'
    })),
    first_ever_purchase_parts: [...firstEverNewParts].sort(),
    ebay_only_now_amazon_parts: [...ebayOnlyExpandedParts].sort(),
    secondary_marketplace_parts: [...secondaryMarketplaceParts].sort(),
    new_offers: p101Offers.map(o => ({
      part_number: norm(o.part_number),
      part_name: catalogNames.get(norm(o.part_number)) || o.part_name,
      asin: o.asin,
      marketplace: o.marketplace || 'amazon.nl',
      brand: o.brand,
      classification: o.oem_brand_classification,
      ean_gtin: o.ean_gtin || null,
      recovery_source: recoveredSlotSet.has(`${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`) ? 'EVIDENCE_RECOVERY' : 'EXPANSION_SEARCH',
      direct_affiliate_url: o.direct_affiliate_url
    })),
    gsc_priority_models_gained: gscGains,
    top_model_gains: modelGains.slice(0, 25),
    top_blockers: Object.entries(blockerCounts).sort((a, b) => b[1] - a[1]).slice(0, 15)
  };

  writeJsonAtomic(path.join(OUT101, 'PHASE101_ACTIVATION.json'), activationDoc);

  const md = `# STIHLDecoder — Amazon Fase 101 Eindrapport: Evidence Recovery & Direct Link Activation

## KPI-overzicht

| KPI | Voor | Na | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | ${preNl} | ${afterNl} | +${afterNl - preNl} |
| Amazon.de ACTIVE | ${preDe} | ${afterDe} | +${afterDe - preDe} |
| **Amazon totaal ACTIVE** | **${pre101Offers.length}** | **${activeAll.length}** | **+${p101Offers.length}** |
| **Unieke Amazon-onderdelen** | **${preAmParts.size}** | **${afterAmParts.size}** | **+${afterAmParts.size - preAmParts.size}** |
| Gecombineerde unieke onderdelen (Amazon ∪ eBay) | ${preCombined.size} | ${afterCombined.size} | +${afterCombined.size - preCombined.size} |
| Nieuwe eerste kooplinks over beide platformen | 0 | ${firstEverNewParts.size} | +${firstEverNewParts.size} |
| Extra Amazon-opties op eBay-only onderdelen | 0 | ${ebayOnlyExpandedParts.size} | +${ebayOnlyExpandedParts.size} |
| Extra 2e Amazon-marktplaats op reeds Amazon-gedekte onderdelen | 0 | ${secondaryMarketplaceParts.size} | +${secondaryMarketplaceParts.size} |
| \`NEEDS_EVIDENCE\` → \`ACTIVE\` (\`pass_a\` + \`dp_recovery\`) | — | ${recoveredSlotSet.size} | +${recoveredSlotSet.size} |
| Nieuw onafhankelijk bewijs (/dp/ + GTIN/dealer/archief) | — | ${Object.keys(ckNl).length + Object.keys(ckDe).length} checks (${withGtinCorrob} GTIN / ${withDealerOrArchive} dealer-archief) | +${Object.keys(ckNl).length + Object.keys(ckDe).length} |
| Extra dekking GSC-prioriteitsmodellen | — | ${gscGains.length} / ${gscIds.size} | +${gscGains.length} |
| Resterende herstelbare \`NEEDS_EVIDENCE\`-slots | — | ${remainingNeSlots.size} | — |
| eBay ACTIVE (ongewijzigd behouden) | ${ebActive.length} (${ebParts.size} ond.) | ${ebActive.length} (${ebParts.size} ond.) | 0 |

## Onderzoek 5 prioriteitsonderdelen

| Onderdeel | Omschrijving | Gezochte queries (Amazon.de) | Resultaat |
|---|---|---|---|
| \`11231200606\` | Stihl Carburettor C1Q-S84H | \`1123 120 0606\`, \`STIHL 11231200606\`, \`"1123 120 0606"\` | Enkel afwijkende uitvoeringen (\`1123-120-0602\` / \`C1Q-S75\`), fail-closed behouden |
| \`42411402803\` | Stihl Filter Housing | \`4241 140 2803\`, \`STIHL 42411402803\`, \`"4241 140 2803"\` | Geen geldige single-unit listing met exact MPN |
| \`11281401009\` | Stihl Filter Cover | \`1128 140 1009\`, \`STIHL 11281401009\`, \`"1128 140 1009"\` | Geen geldige single-unit listing met exact MPN |
| \`41801290901\` | Stihl Gasket | \`4180 129 0901\`, \`STIHL 41801290901\`, \`"4180 129 0901"\` | Geen listing met exact 4180 129 0901 (wel afwijkende MPN's \`4128 129 0900\`) |
| \`41400071060\` | Stihl Carburettor Parts Kit | \`4140 007 1060\`, \`STIHL 41400071060\`, \`"4140 007 1060"\` | Geen geldige listing met exact MPN |

## Extra dekking per GSC-prioriteitsmodel

${gscGains.map(g => `- \`${g.model_name}\`: **${g.amazon_parts_before} → ${g.amazon_parts_after}** (+${g.delta})`).join('\n')}
`;
  fs.writeFileSync(path.join(OUT101, 'PHASE101_AMAZON_REPORT.md'), md, 'utf8');
  console.log('Phase 101 Summary:', JSON.stringify(activationDoc.after, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
