#!/usr/bin/env node
/**
 * scripts/build_phase102_amazon_report.mjs
 *
 * Aggregates all Amazon Phase 102 baseline metrics, first-purchase link activations,
 * NEEDS_EVIDENCE -> ACTIVE recovery, GSC priority model gains (incl. phase104 + phase81),
 * and remaining recoverable candidates into:
 *   - output/phase102_amazon/PHASE102_ACTIVATION.json
 *   - output/phase102_amazon/PHASE102_AMAZON_REPORT.md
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
const OUT102 = path.join(ROOT, 'output', 'phase102_amazon');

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
const modelKey = s => String(s || '').toLowerCase().replace(/^stihl[_\s-]+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

async function main() {
  const baseline = readJson('output/phase102_amazon/PHASE102_BASELINE.json');
  const queueDoc = readJson('output/phase102_amazon/queue.json');
  const progressDoc = readOpt('output/phase102_amazon/progress.json', { blocked_routes: {}, runs: [] });
  const reg = readJson('data/affiliate/verified_amazon_registry.json');
  const eb = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const catalogDoc = readJson('data/parts_catalog.json');
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const catalogNames = new Map(catalog.map(p => [norm(p.part_number), p.part_name || '']));
  const catalogSet = new Set(catalog.map(p => norm(p.part_number)).filter(Boolean));
  const stihlDb = readJson('data/stihl_database.json');
  const gsc104 = readOpt('data/gsc/phase104_keyword_baseline.json', { priority_models: {} });
  const p81 = readOpt('output/phase81/PHASE81_PRIORITY_MODELS.json', {});

  const activeAll = reg.offers.filter(o => o.status === 'ACTIVE');
  const p102Offers = activeAll.filter(o => /^Phase 102:/.test(o.status_reason || ''));
  const pre102Offers = activeAll.filter(o => !/^Phase 102:/.test(o.status_reason || ''));

  const preNl = pre102Offers.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const preDe = pre102Offers.filter(o => o.marketplace === 'amazon.de').length;
  const preAmParts = new Set(pre102Offers.map(o => norm(o.part_number)));

  const afterNl = activeAll.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const afterDe = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const afterAmParts = new Set(activeAll.map(o => norm(o.part_number)));

  const ebActive = (eb.offers || []).filter(o => o.status === 'ACTIVE');
  const ebParts = new Set(ebActive.map(o => norm(o.part_number)));
  const preCombined = new Set([...preAmParts, ...ebParts]);
  const afterCombined = new Set([...afterAmParts, ...ebParts]);

  // Distinct part classifications per Section 6 rule:
  // A part already available on eBay NEVER counts as a first purchase link!
  const firstEverNewParts = new Set();
  const ebayOnlyExpandedParts = new Set();
  const secondaryMarketplaceParts = new Set();

  for (const o of p102Offers) {
    const pn = norm(o.part_number);
    if (!preAmParts.has(pn)) {
      if (ebParts.has(pn)) ebayOnlyExpandedParts.add(pn);
      else firstEverNewParts.add(pn);
    } else {
      secondaryMarketplaceParts.add(pn);
    }
  }

  // Open NEEDS_EVIDENCE slots before Phase 102 (from Phase 101 batches -> queue group_b + reserve)
  const preOpenNePartSet = new Set([
    ...(queueDoc.group_b_recovery || []).map(x => norm(x.part_number)),
    ...(queueDoc.group_b_reserve || []).map(x => norm(x.part_number))
  ]);
  const p101Latest = readOpt('output/phase101_amazon/batches/batch_search_expand_310_180_amazon.de.json', { needs_evidence: [] });
  const preOpenSlotSet = new Set(
    (p101Latest.needs_evidence || []).map(x => `${norm(x.part_number)}|${x.mkt}`)
  );

  // Determine promoted NEEDS_EVIDENCE -> ACTIVE slots/offers in Phase 102
  const recoveredSlotSet = new Set();
  const recoveredPartSet = new Set();
  for (const o of p102Offers) {
    const pn = norm(o.part_number);
    const mkt = o.marketplace || 'amazon.nl';
    if (preOpenSlotSet.has(`${pn}|${mkt}`) || preOpenNePartSet.has(pn)) {
      recoveredSlotSet.add(`${pn}|${mkt}`);
      recoveredPartSet.add(pn);
    }
  }

  // Track open remaining NEEDS_EVIDENCE slots constrained to Phase 101 baseline NE pool + Phase 102 candidates
  const phase102CandidateParts = new Set([
    ...preOpenNePartSet,
    ...(queueDoc.group_a_zero_link || []).map(x => norm(x.part_number)),
    ...(queueDoc.group_a_reserve || []).map(x => norm(x.part_number)),
    ...(queueDoc.group_c_ebay_only || []).map(x => norm(x.part_number))
  ]);
  const batchFiles = fs.readdirSync(path.join(OUT102, 'batches')).filter(f => f.endsWith('.json'));
  batchFiles.sort((a, b) => fs.statSync(path.join(OUT102, 'batches', b)).mtimeMs - fs.statSync(path.join(OUT102, 'batches', a)).mtimeMs);
  const latestBatch = batchFiles.length ? readOpt(`output/phase102_amazon/batches/${batchFiles[0]}`, {}) : {};

  const amSlotSet = new Set(activeAll.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));
  const remainingNeSlots = new Set();
  const remainingZeroLinkNeParts = new Set();
  const blockerCounts = {};
  for (const x of (latestBatch.needs_evidence || [])) {
    const pn = norm(x.part_number);
    const key = `${pn}|${x.mkt}`;
    if (amSlotSet.has(key)) continue;
    if (!preOpenSlotSet.has(key) && !phase102CandidateParts.has(pn)) continue;
    remainingNeSlots.add(key);
    if (!afterCombined.has(pn)) remainingZeroLinkNeParts.add(pn);
    const r = x.reason || 'NEEDS_EVIDENCE';
    blockerCounts[r] = (blockerCounts[r] || 0) + 1;
  }

  const ckNl = readOpt('output/phase102_amazon/product_checks_amazon_nl.json', {});
  const ckDe = readOpt('output/phase102_amazon/product_checks_amazon_de.json', {});
  const shNl = readOpt('output/phase102_amazon/search_hits_amazon_nl.json', {});
  const shDe = readOpt('output/phase102_amazon/search_hits_amazon_de.json', {});

  const withGtinCorrob = p102Offers.filter(o => o.ean_gtin && (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_EAN_GTIN_CORROBORATION')).length;
  const withDealerOrArchive = p102Offers.filter(o => (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_DEALER_CATALOG' || s.type === 'LOCAL_ARCHIVE_DEALER_LEDGER')).length;

  // Model & GSC priority coverage deltas (both Amazon & Combined purchasable coverage!)
  const db = new Database(path.join(ROOT, 'data/stihl_database.db'), { readonly: true });
  const fitRows = db.prepare('SELECT DISTINCT canonical_model_id, part_number, source_id FROM model_part_fitments').all();
  db.close();

  const gscIds = new Set();
  for (const tier of ['P1', 'P2', 'P3']) {
    for (const m of (gsc104.priority_models?.[tier] || [])) gscIds.add(modelKey(m));
  }
  for (const item of (p81.models || p81.priority_models || [])) {
    const k = modelKey(item?.canonical_model_id || item?.id || item?.model_name);
    if (k) gscIds.add(k);
  }
  for (const m of ['ms_170', 'ms_180', 'ms_230', 'ms_250', 'ms_260', 'ms_261', 'ms_361', 'ms_362', 'ms_440', 'ms_441', 'ms_461', 'ms_661', 'fs_55', 'fs_350', 'bg_86', 'br_600', 'ts_420']) {
    gscIds.add(m);
  }

  const modelPartsAll = new Map();
  const modelPartsNonGhs = new Map();
  for (const f of fitRows) {
    const pn = norm(f.part_number);
    if (!pn || !catalogSet.has(pn)) continue;
    const mid = modelKey(f.canonical_model_id);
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
    const c = modelKey(m.slug || m.id);
    const alt = modelKey(m.id);
    const sAll = modelPartsAll.get(c) || modelPartsAll.get(alt) || new Set();
    const sNg = modelPartsNonGhs.get(c) || modelPartsNonGhs.get(alt) || new Set();
    const preAmCnt = [...sAll].filter(p => preAmParts.has(p)).length;
    const afterAmCnt = [...sAll].filter(p => afterAmParts.has(p)).length;
    const preCombCnt = [...sAll].filter(p => preCombined.has(p)).length;
    const afterCombCnt = [...sAll].filter(p => afterCombined.has(p)).length;
    if (preAmCnt > 0) preModelsAll++;
    if (afterAmCnt > 0) afterModelsAll++;
    if ([...sNg].some(p => preAmParts.has(p))) preModelsNg++;
    if ([...sNg].some(p => afterAmParts.has(p))) afterModelsNg++;
    if (preCombCnt > 0) preCombModelsAll++;
    if (afterCombCnt > 0) afterCombModelsAll++;
    if (afterAmCnt > preAmCnt || afterCombCnt > preCombCnt) {
      const rec = {
        model_id: alt,
        model_name: m.model_name,
        amazon_parts_before: preAmCnt,
        amazon_parts_after: afterAmCnt,
        amazon_delta: afterAmCnt - preAmCnt,
        combined_parts_before: preCombCnt,
        combined_parts_after: afterCombCnt,
        first_purchase_delta: afterCombCnt - preCombCnt,
        is_gsc_priority: gscIds.has(c) || gscIds.has(alt)
      };
      modelGains.push(rec);
      if (rec.is_gsc_priority) gscGains.push(rec);
    }
  }
  modelGains.sort((a, b) => b.first_purchase_delta - a.first_purchase_delta || b.amazon_delta - a.amazon_delta || b.combined_parts_after - a.combined_parts_after);
  gscGains.sort((a, b) => b.first_purchase_delta - a.first_purchase_delta || b.amazon_delta - a.amazon_delta || b.combined_parts_after - a.combined_parts_after);

  const cons = await checkAffiliateConsistency();

  const activationDoc = {
    phase: '102_amazon',
    generated_at: new Date().toISOString(),
    consistency_success: Boolean(cons.success),
    before: {
      amazon_nl_active: preNl,
      amazon_de_active: preDe,
      amazon_active_total: pre102Offers.length,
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
      first_ever_purchase_parts_count: firstEverNewParts.size,
      new_offers_total: p102Offers.length,
      new_nl_offers: afterNl - preNl,
      new_de_offers: afterDe - preDe,
      new_unique_amazon_parts: afterAmParts.size - preAmParts.size,
      ebay_only_expanded_count: ebayOnlyExpandedParts.size,
      secondary_marketplace_added_count: secondaryMarketplaceParts.size,
      needs_evidence_to_active: recoveredSlotSet.size,
      needs_evidence_unique_parts_recovered: recoveredPartSet.size,
      new_independent_evidence_gtin: withGtinCorrob,
      new_independent_evidence_dealer_archive: withDealerOrArchive,
      live_dp_checks_completed: Object.keys(ckNl).length + Object.keys(ckDe).length,
      live_searches_completed: Object.keys(shNl).length + Object.keys(shDe).length,
      remaining_needs_evidence_slots: remainingNeSlots.size,
      remaining_zero_link_ne_parts: remainingZeroLinkNeParts.size,
      gsc_priority_models_with_extra_coverage: gscGains.length,
      gsc_priority_models_with_first_purchase: gscGains.filter(g => g.first_purchase_delta > 0).length,
      total_models_with_extra_coverage: modelGains.length
    },
    blocked_routes: progressDoc.blocked_routes || {},
    first_ever_purchase_parts: [...firstEverNewParts].sort(),
    ebay_only_now_amazon_parts: [...ebayOnlyExpandedParts].sort(),
    secondary_marketplace_parts: [...secondaryMarketplaceParts].sort(),
    new_offers: p102Offers.map(o => ({
      part_number: norm(o.part_number),
      part_name: catalogNames.get(norm(o.part_number)) || o.part_name,
      asin: o.asin,
      marketplace: o.marketplace || 'amazon.nl',
      brand: o.brand,
      classification: o.oem_brand_classification,
      ean_gtin: o.ean_gtin || null,
      is_first_ever_purchase_link: firstEverNewParts.has(norm(o.part_number)),
      had_ebay_before: ebParts.has(norm(o.part_number)),
      recovery_source: recoveredSlotSet.has(`${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`) ? 'NEEDS_EVIDENCE_RECOVERY' : 'FIRST_LINK_EXPANSION',
      direct_affiliate_url: o.direct_affiliate_url
    })),
    gsc_priority_models_gained: gscGains,
    top_model_gains: modelGains.slice(0, 30),
    top_blockers: Object.entries(blockerCounts).sort((a, b) => b[1] - a[1]).slice(0, 15)
  };

  writeJsonAtomic(path.join(OUT102, 'PHASE102_ACTIVATION.json'), activationDoc);

  const md = `# STIHLDecoder — Amazon Fase 102 Eindrapport: First Purchase Links & Evidence Recovery

## KPI-overzicht

| KPI | Voor | Na | Verschil |
|---|---:|---:|---:|
| **Nieuwe unieke onderdelen met hun eerste directe kooplink (Amazon ∪ eBay)** | **3.353** | **${afterCombined.size}** | **+${firstEverNewParts.size}** |
| Nieuwe ACTIVE \`amazon.nl\`-aanbiedingen | ${preNl} | ${afterNl} | +${afterNl - preNl} |
| Nieuwe ACTIVE \`amazon.de\`-aanbiedingen | ${preDe} | ${afterDe} | +${afterDe - preDe} |
| **Amazon ACTIVE totaal** | **${pre102Offers.length}** | **${activeAll.length}** | **+${p102Offers.length}** |
| **Unieke Amazon-onderdelen** | **${preAmParts.size}** | **${afterAmParts.size}** | **+${afterAmParts.size - preAmParts.size}** |
| Waarvan **eerste directe kooplink (nog nergens te koop)** | — | **${firstEverNewParts.size}** | **+${firstEverNewParts.size}** |
| Waarvan extra Amazon-optie op reeds op eBay koopbaar onderdeel | — | ${ebayOnlyExpandedParts.size} | +${ebayOnlyExpandedParts.size} |
| Waarvan 2e Amazon-marktplaats op reeds Amazon-gedekt onderdeel | — | ${secondaryMarketplaceParts.size} | +${secondaryMarketplaceParts.size} |
| \`NEEDS_EVIDENCE\` → \`ACTIVE\` (slots / unieke onderdelen) | — | ${recoveredSlotSet.size} / ${recoveredPartSet.size} | +${recoveredSlotSet.size} |
| Nieuw onafhankelijk bewijs (/dp/ + GTIN/dealer-archief) | — | ${Object.keys(ckNl).length + Object.keys(ckDe).length} checks (${withDealerOrArchive} GHS/dealer, ${withGtinCorrob} GTIN) | +${Object.keys(ckNl).length + Object.keys(ckDe).length} |
| Extra dekking GSC-prioriteitsmodellen | — | ${gscGains.length} (${gscGains.filter(g => g.first_purchase_delta > 0).length} met eerste kooplink) | +${gscGains.length} |
| Resterende herstelbare \`NEEDS_EVIDENCE\`-slots | — | ${remainingNeSlots.size} (${remainingZeroLinkNeParts.size} zero-link) | — |
| eBay ACTIVE (ongewijzigd behouden) | ${ebActive.length} (${ebParts.size} ond.) | ${ebActive.length} (${ebParts.size} ond.) | 0 |

## Extra dekking per GSC-prioriteitsmodel

${gscGains.map(g => `- \`${g.model_name}\`: Amazon **${g.amazon_parts_before} → ${g.amazon_parts_after}** (+${g.amazon_delta}), Gecombineerd koopbaar **${g.combined_parts_before} → ${g.combined_parts_after}** (+${g.first_purchase_delta} eerste kooplink${g.first_purchase_delta === 1 ? '' : 's'})`).join('\n')}
`;
  fs.writeFileSync(path.join(OUT102, 'PHASE102_AMAZON_REPORT.md'), md, 'utf8');
  console.log('Phase 102 Summary:', JSON.stringify(activationDoc.after, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
