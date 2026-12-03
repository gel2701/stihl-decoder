#!/usr/bin/env node
/**
 * scripts/build_phase103_amazon_report.mjs
 *
 * Aggregates all Amazon Phase 103 baseline metrics, Priority A (274/318 zero-link
 * NEEDS_EVIDENCE recovery) vs Priority B (250+ additional GSC candidates) yields,
 * strict first-purchase link separation, GSC priority model gains, and ledger summary into:
 *   - output/phase103_amazon/PHASE103_ACTIVATION.json
 *   - output/phase103_amazon/PHASE103_AMAZON_REPORT.md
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
const OUT103 = path.join(ROOT, 'output', 'phase103_amazon');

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
  const baseline = readJson('output/phase103_amazon/PHASE103_BASELINE.json');
  const queueDoc = readJson('output/phase103_amazon/queue.json');
  const dossiersDoc = readJson('output/phase103_amazon/evidence_dossiers_274.json');
  const ledgerDoc = readOpt('output/phase103_amazon/evidence_ledger.json', { blocked_routes: {}, parts: {} });
  const reg = readJson('data/affiliate/verified_amazon_registry.json');
  const eb = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const catalogDoc = readJson('data/parts_catalog.json');
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const catalogNames = new Map(catalog.map(p => [norm(p.part_number), p.part_name || '']));
  const catalogSet = new Set(catalog.map(p => norm(p.part_number)).filter(Boolean));
  const stihlDb = readJson('data/stihl_database.json');
  const gsc104 = readOpt('data/gsc/phase104_keyword_baseline.json', { priority_models: {} });
  const p104b = readOpt('reports/phase104b_gsc_analysis.json', { priority_model_coverage: [] });
  const p104c = readOpt('reports/phase104c_affiliate_coverage.json', { priority_models: [] });
  const p81 = readOpt('output/phase81/PHASE81_PRIORITY_MODELS.json', {});

  const activeAll = reg.offers.filter(o => o.status === 'ACTIVE');
  const p103Offers = activeAll.filter(o => /^Phase 103:/.test(o.status_reason || ''));
  const pre103Offers = activeAll.filter(o => !/^Phase 103:/.test(o.status_reason || ''));

  const preNl = pre103Offers.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const preDe = pre103Offers.filter(o => o.marketplace === 'amazon.de').length;
  const preAmParts = new Set(pre103Offers.map(o => norm(o.part_number)));

  const afterNl = activeAll.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const afterDe = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const afterAmParts = new Set(activeAll.map(o => norm(o.part_number)));

  const ebActive = (eb.offers || []).filter(o => o.status === 'ACTIVE');
  const ebParts = new Set(ebActive.map(o => norm(o.part_number)));
  const preCombined = new Set([...preAmParts, ...ebParts]);
  const afterCombined = new Set([...afterAmParts, ...ebParts]);

  // Strict separation: first-ever purchase links vs already-eBay/secondary Amazon
  const firstEverNewParts = new Set();
  const ebayOnlyExpandedParts = new Set();
  const secondaryMarketplaceParts = new Set();
  for (const o of p103Offers) {
    const pn = norm(o.part_number);
    if (!preAmParts.has(pn)) {
      if (ebParts.has(pn)) ebayOnlyExpandedParts.add(pn);
      else firstEverNewParts.add(pn);
    } else {
      secondaryMarketplaceParts.add(pn);
    }
  }

  // Track provenance split: Priority A (274/318 zero-link NEEDS_EVIDENCE) vs Priority B (250+ GSC)
  const prioAPartSet = new Set((dossiersDoc.dossiers || []).map(d => norm(d.part_number)));
  const prioBPartSet = new Set((queueDoc.priority_b_gsc || []).map(x => norm(x.part_number)));
  const prioBReserveSet = new Set((queueDoc.priority_b_reserve || []).map(x => norm(x.part_number)));

  const prioAOfferParts = new Set();
  const prioBOfferParts = new Set();
  const prioBReserveOfferParts = new Set();
  const otherNeRecoveredParts = new Set();

  const p102B = readOpt('output/phase102_amazon/batches/batch_search_group_a_reserve_0_200_amazon.de.json', { needs_evidence: [] });
  const preNeSlotSet = new Set((p102B.needs_evidence || []).map(x => `${norm(x.part_number)}|${x.mkt}`));
  const preNePartSet = new Set((p102B.needs_evidence || []).map(x => norm(x.part_number)));

  const recoveredNeSlots = new Set();
  const recoveredNeParts = new Set();
  for (const o of p103Offers) {
    const pn = norm(o.part_number);
    const mkt = o.marketplace || 'amazon.nl';
    if (prioAPartSet.has(pn)) prioAOfferParts.add(pn);
    else if (prioBPartSet.has(pn)) prioBOfferParts.add(pn);
    else if (prioBReserveSet.has(pn)) prioBReserveOfferParts.add(pn);
    else if (preNePartSet.has(pn)) otherNeRecoveredParts.add(pn);

    if (preNeSlotSet.has(`${pn}|${mkt}`) || prioAPartSet.has(pn) || preNePartSet.has(pn)) {
      recoveredNeSlots.add(`${pn}|${mkt}`);
      recoveredNeParts.add(pn);
    }
  }

  const batchFiles = fs.readdirSync(path.join(OUT103, 'batches')).filter(f => f.endsWith('.json'));
  batchFiles.sort((a, b) => fs.statSync(path.join(OUT103, 'batches', b)).mtimeMs - fs.statSync(path.join(OUT103, 'batches', a)).mtimeMs);
  const latestBatch = batchFiles.length ? readOpt(`output/phase103_amazon/batches/${batchFiles[0]}`, {}) : {};

  const amSlotSet = new Set(activeAll.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));
  const remainingNeSlots = new Set();
  const remainingZeroLinkNeParts = new Set();
  const blockerCounts = {};
  for (const x of (latestBatch.needs_evidence || [])) {
    const pn = norm(x.part_number);
    const key = `${pn}|${x.mkt}`;
    if (amSlotSet.has(key)) continue;
    remainingNeSlots.add(key);
    if (!afterCombined.has(pn)) remainingZeroLinkNeParts.add(pn);
    const r = x.reason || 'NEEDS_EVIDENCE';
    blockerCounts[r] = (blockerCounts[r] || 0) + 1;
  }

  const ckNl = readOpt('output/phase103_amazon/product_checks_amazon_nl.json', {});
  const ckDe = readOpt('output/phase103_amazon/product_checks_amazon_de.json', {});
  const shNl = readOpt('output/phase103_amazon/search_hits_amazon_nl.json', {});
  const shDe = readOpt('output/phase103_amazon/search_hits_amazon_de.json', {});

  const withGtinCorrob = p103Offers.filter(o => o.ean_gtin && (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_EAN_GTIN_CORROBORATION')).length;
  const withDealerOrArchive = p103Offers.filter(o => (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_DEALER_CATALOG' || s.type === 'LOCAL_ARCHIVE_DEALER_LEDGER')).length;

  // Model & GSC priority coverage deltas
  const db = new Database(path.join(ROOT, 'data/stihl_database.db'), { readonly: true });
  const fitRows = db.prepare('SELECT DISTINCT canonical_model_id, part_number, source_id FROM model_part_fitments').all();
  db.close();

  const gscIds = new Set();
  for (const tier of ['P1', 'P2', 'P3']) {
    for (const m of (gsc104.priority_models?.[tier] || [])) gscIds.add(modelKey(m));
  }
  for (const row of (p104b.priority_model_coverage || [])) gscIds.add(modelKey(row.model));
  for (const row of (p104c.priority_models || [])) gscIds.add(modelKey(row.model));
  for (const item of (p81.models || p81.priority_models || [])) {
    const k = modelKey(item?.canonical_model_id || item?.id || item?.model_name);
    if (k) gscIds.add(k);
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

  let afterModelsAll = 0, afterModelsNg = 0, afterCombModelsAll = 0;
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
    if (afterAmCnt > 0) afterModelsAll++;
    if ([...sNg].some(p => afterAmParts.has(p))) afterModelsNg++;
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
    phase: '103_amazon',
    generated_at: new Date().toISOString(),
    consistency_success: Boolean(cons.success),
    before: {
      amazon_nl_active: preNl,
      amazon_de_active: preDe,
      amazon_active_total: pre103Offers.length,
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
      new_offers_total: p103Offers.length,
      new_nl_offers: afterNl - preNl,
      new_de_offers: afterDe - preDe,
      new_unique_amazon_parts: afterAmParts.size - preAmParts.size,
      ebay_only_expanded_count: ebayOnlyExpandedParts.size,
      secondary_marketplace_added_count: secondaryMarketplaceParts.size,
      needs_evidence_to_active: recoveredNeSlots.size,
      needs_evidence_unique_parts_recovered: recoveredNeParts.size,
      priority_a_274_activated_parts: prioAOfferParts.size,
      priority_b_250_activated_parts: prioBOfferParts.size,
      priority_b_reserve_activated_parts: prioBReserveOfferParts.size,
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
    blocked_routes: ledgerDoc.blocked_routes || {},
    first_ever_purchase_parts: [...firstEverNewParts].sort(),
    priority_a_activated_parts: [...prioAOfferParts].sort(),
    priority_b_activated_parts: [...prioBOfferParts].sort(),
    priority_b_reserve_activated_parts: [...prioBReserveOfferParts].sort(),
    ebay_only_now_amazon_parts: [...ebayOnlyExpandedParts].sort(),
    secondary_marketplace_parts: [...secondaryMarketplaceParts].sort(),
    new_offers: p103Offers.map(o => {
      const pn = norm(o.part_number);
      let sourceBucket = 'OTHER_NEEDS_EVIDENCE_RECOVERY';
      if (prioAPartSet.has(pn)) sourceBucket = 'PRIORITY_A_274_ZERO_LINK';
      else if (prioBPartSet.has(pn)) sourceBucket = 'PRIORITY_B_250_GSC';
      else if (prioBReserveSet.has(pn)) sourceBucket = 'PRIORITY_B_RESERVE_GSC';
      return {
        part_number: pn,
        part_name: catalogNames.get(pn) || o.part_name,
        asin: o.asin,
        marketplace: o.marketplace || 'amazon.nl',
        affiliate_tag: o.affiliate_tag,
        brand: o.brand,
        classification: o.oem_brand_classification,
        ean_gtin: o.ean_gtin || null,
        is_first_ever_purchase_link: firstEverNewParts.has(pn),
        had_ebay_before: ebParts.has(pn),
        source_bucket: sourceBucket,
        two_gate_passed: o.gate_1_technical?.passed === true && o.gate_2_product?.passed === true,
        shipping_to_nl_status: o.shipping_to_nl_status,
        direct_affiliate_url: o.direct_affiliate_url
      };
    }),
    gsc_priority_models_gained: gscGains,
    top_model_gains: modelGains.slice(0, 30),
    top_blockers: Object.entries(blockerCounts).sort((a, b) => b[1] - a[1]).slice(0, 15)
  };

  writeJsonAtomic(path.join(OUT103, 'PHASE103_ACTIVATION.json'), activationDoc);

  const md = `# STIHLDecoder — Amazon Fase 103 Eindrapport: Evidence-to-Activation & First Buy Links

## KPI-overzicht

| KPI | Voor | Na | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | ${preNl} | ${afterNl} | +${afterNl - preNl} |
| Amazon.de ACTIVE | ${preDe} | ${afterDe} | +${afterDe - preDe} |
| **Amazon totaal ACTIVE** | **${pre103Offers.length}** | **${activeAll.length}** | **+${p103Offers.length}** |
| **Unieke Amazon-onderdelen** | **${preAmParts.size}** | **${afterAmParts.size}** | **+${afterAmParts.size - preAmParts.size}** |
| **Eerste kooplinks Amazon + eBay** | **${preCombined.size}** | **${afterCombined.size}** | **+${firstEverNewParts.size}** |
| \`NEEDS_EVIDENCE\` → \`ACTIVE\` (slots / unieke onderdelen) | — | ${recoveredNeSlots.size} / ${recoveredNeParts.size} | +${recoveredNeSlots.size} |
| Extra GSC-modeldekking | — | ${gscGains.length} (${gscGains.filter(g => g.first_purchase_delta > 0).length} met nieuwe eerste kooplink) | +${gscGains.length} |
| Onafhankelijk bewijs aangevuld | — | ${Object.keys(ckNl).length + Object.keys(ckDe).length} live /dp/-checks (${withDealerOrArchive} GHS/dealer, ${withGtinCorrob} GTIN) | +${Object.keys(ckNl).length + Object.keys(ckDe).length} |
| Open herstelbare kandidaten | — | ${remainingNeSlots.size} slots (${remainingZeroLinkNeParts.size} zero-link) | — |
| eBay ACTIVE (ongewijzigd behouden) | ${ebActive.length} (${ebParts.size} ond.) | ${ebActive.length} (${ebParts.size} ond.) | 0 |

## Opbrengst splitsing: Prioriteit A vs Prioriteit B & Eerste Kooplinks vs Alternatieven

- **Nieuwe eerste directe kooplinks (\`Amazon ∪ eBay\`)**: **${firstEverNewParts.size}** onderdelen
- **Extra Amazon-optie op reeds op eBay koopbare onderdelen**: **${ebayOnlyExpandedParts.size}** onderdelen
- **2e Amazon-marktplaats op reeds Amazon-gedekt onderdeel**: **${secondaryMarketplaceParts.size}** onderdelen
- **Opbrengst Prioriteit A (274/318 zero-link \`NEEDS_EVIDENCE\`-dossiers)**: **${prioAOfferParts.size}** unieke onderdelen geactiveerd
- **Opbrengst Prioriteit B (250 aanvullende GSC-kandidaten)**: **${prioBOfferParts.size}** unieke onderdelen geactiveerd
- **Opbrengst Prioriteit B Reserve (extra GSC-kandidaten)**: **${prioBReserveOfferParts.size}** unieke onderdelen geactiveerd

## Extra dekking per GSC-prioriteitsmodel

${gscGains.map(g => `- \`${g.model_name}\`: Amazon **${g.amazon_parts_before} → ${g.amazon_parts_after}** (+${g.amazon_delta}), Gecombineerd koopbaar **${g.combined_parts_before} → ${g.combined_parts_after}** (+${g.first_purchase_delta} eerste kooplink${g.first_purchase_delta === 1 ? '' : 's'})`).join('\n')}
`;
  fs.writeFileSync(path.join(OUT103, 'PHASE103_AMAZON_REPORT.md'), md, 'utf8');
  console.log('Phase 103 Summary:', JSON.stringify(activationDoc.after, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
