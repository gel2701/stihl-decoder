#!/usr/bin/env node
/**
 * scripts/build_phase104_amazon_report.mjs
 *
 * Aggregates all Amazon Phase 104 baseline KPIs, GSC-nieuw vs GSC-reserve vs
 * evidence-recovery yields, strict first-purchase link separation, per-strategy &
 * per-category conversion metrics, and GSC priority model gains into:
 *   - output/phase104_amazon/PHASE104_ACTIVATION.json
 *   - output/phase104_amazon/PHASE104_AMAZON_REPORT.md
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
const OUT104 = path.join(ROOT, 'output', 'phase104_amazon');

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

function formatRate(num, den) {
  if (!den) return '0.0%';
  return `${((num / den) * 100).toFixed(1)}%`;
}

async function main() {
  const baseline = readJson('output/phase104_amazon/PHASE104_BASELINE.json');
  const queueDoc = readJson('output/phase104_amazon/queue.json');
  const ledgerDoc = readOpt('output/phase104_amazon/evidence_ledger.json', { blocked_routes: {}, strategy_metrics: {}, category_metrics: {}, parts: {} });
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
  const p104Offers = activeAll.filter(o => /^Phase 104:/.test(o.status_reason || ''));
  const pre104Offers = activeAll.filter(o => !/^Phase 104:/.test(o.status_reason || ''));

  const preNl = pre104Offers.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const preDe = pre104Offers.filter(o => o.marketplace === 'amazon.de').length;
  const preAmParts = new Set(pre104Offers.map(o => norm(o.part_number)));

  const afterNl = activeAll.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const afterDe = activeAll.filter(o => o.marketplace === 'amazon.de').length;
  const afterAmParts = new Set(activeAll.map(o => norm(o.part_number)));

  const ebActive = (eb.offers || []).filter(o => o.status === 'ACTIVE');
  const ebParts = new Set(ebActive.map(o => norm(o.part_number)));
  const preCombined = new Set([...preAmParts, ...ebParts]);
  const afterCombined = new Set([...afterAmParts, ...ebParts]);

  // Strict separation: first-ever purchase links vs already-eBay / secondary Amazon
  const firstEverNewParts = new Set();
  const ebayOnlyExpandedParts = new Set();
  const secondaryMarketplaceParts = new Set();
  for (const o of p104Offers) {
    const pn = norm(o.part_number);
    if (!preAmParts.has(pn)) {
      if (ebParts.has(pn)) ebayOnlyExpandedParts.add(pn);
      else firstEverNewParts.add(pn);
    } else {
      secondaryMarketplaceParts.add(pn);
    }
  }

  // Provenance buckets: GSC-nieuw (Priority A), GSC-reserve (Priority A Reserve), Evidence-recovery (Priority B)
  const gscNewSet = new Set((queueDoc.priority_a_gsc_new || []).map(x => norm(x.part_number)));
  const gscReserveSet = new Set((queueDoc.priority_a_reserve || []).map(x => norm(x.part_number)));
  const recoverySet = new Set((queueDoc.priority_b_recovery || []).map(x => norm(x.part_number)));
  const prioBMetaByPart = new Map((queueDoc.priority_b_recovery || []).map(x => [norm(x.part_number), x]));
  const prioAMetaByPart = new Map([
    ...(queueDoc.priority_a_gsc_new || []),
    ...(queueDoc.priority_a_reserve || [])
  ].map(x => [norm(x.part_number), x]));

  const gscNewOfferParts = new Set();
  const gscReserveOfferParts = new Set();
  const recoveryOfferParts = new Set();
  const gscNewFirstParts = new Set();
  const gscReserveFirstParts = new Set();
  const recoveryFirstParts = new Set();

  for (const o of p104Offers) {
    const pn = norm(o.part_number);
    const isFirst = firstEverNewParts.has(pn);
    if (gscNewSet.has(pn)) {
      gscNewOfferParts.add(pn);
      if (isFirst) gscNewFirstParts.add(pn);
    } else if (gscReserveSet.has(pn)) {
      gscReserveOfferParts.add(pn);
      if (isFirst) gscReserveFirstParts.add(pn);
    } else if (recoverySet.has(pn)) {
      recoveryOfferParts.add(pn);
      if (isFirst) recoveryFirstParts.add(pn);
    }
  }

  // Blocker & open NEEDS_EVIDENCE rollup across Phase 104 batches
  const batchFiles = fs.readdirSync(path.join(OUT104, 'batches')).filter(f => f.endsWith('.json'))
    .sort((a, b) => fs.statSync(path.join(OUT104, 'batches', b)).mtimeMs - fs.statSync(path.join(OUT104, 'batches', a)).mtimeMs);
  const amSlotSet = new Set(activeAll.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));

  const p104NeBySlot = new Map();
  const blockerCounts = {};
  for (const bf of batchFiles) {
    const bDoc = readOpt(`output/phase104_amazon/batches/${bf}`, {});
    for (const x of (bDoc.needs_evidence || [])) {
      const pn = norm(x.part_number);
      const key = `${pn}|${x.mkt}`;
      if (!pn || amSlotSet.has(key) || p104NeBySlot.has(key)) continue;
      p104NeBySlot.set(key, x);
      const r = x.reason || 'NEEDS_EVIDENCE';
      blockerCounts[r] = (blockerCounts[r] || 0) + 1;
    }
    for (const x of (bDoc.rejected || [])) {
      const r = x.reason || 'REJECTED';
      blockerCounts[r] = (blockerCounts[r] || 0) + 1;
    }
  }

  const ckNl = readOpt('output/phase104_amazon/product_checks_amazon_nl.json', {});
  const ckDe = readOpt('output/phase104_amazon/product_checks_amazon_de.json', {});
  const shNl = readOpt('output/phase104_amazon/search_hits_amazon_nl.json', {});
  const shDe = readOpt('output/phase104_amazon/search_hits_amazon_de.json', {});

  const withGtinCorrob = p104Offers.filter(o => o.ean_gtin && (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_EAN_GTIN_CORROBORATION')).length;
  const withDealerOrArchive = p104Offers.filter(o => (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_DEALER_CATALOG' || s.type === 'LOCAL_ARCHIVE_DEALER_LEDGER')).length;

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
  gscIds.add('020'); // MS 200 / 020 T model fitment id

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

  // Per-strategy & per-category metrics
  const strategyTable = Object.entries(ledgerDoc.strategy_metrics || {}).map(([strategy, st]) => ({
    strategy,
    searches: st.searches || 0,
    hits_with_mpn: st.hits_with_mpn || 0,
    dp_checks: st.dp_checks || 0,
    activated_offers: st.activated_offers || 0,
    mpn_hit_rate: formatRate(st.hits_with_mpn || 0, st.searches || 0),
    dp_to_active_rate: formatRate(st.activated_offers || 0, st.dp_checks || 0)
  })).sort((a, b) => b.activated_offers - a.activated_offers || b.hits_with_mpn - a.hits_with_mpn);

  const categoryTable = Object.entries(ledgerDoc.category_metrics || {}).map(([category, st]) => ({
    category,
    searches: st.searches || 0,
    hits_with_mpn: st.hits_with_mpn || 0,
    dp_checks: st.dp_checks || 0,
    activated_offers: st.activated_offers || 0,
    mpn_hit_rate: formatRate(st.hits_with_mpn || 0, st.searches || 0),
    activation_per_searched_part_approx: formatRate(st.activated_offers || 0, Math.max(st.dp_checks || 0, 1))
  })).sort((a, b) => b.activated_offers - a.activated_offers || b.hits_with_mpn - a.hits_with_mpn);

  const ledgerOpenNe = Object.values(ledgerDoc.parts || {}).filter(x => x.status !== 'ACTIVE' && x.group === 'DEFERRED_NEEDS_EVIDENCE').length;
  const remainingNeTotal = baseline.needs_evidence_backlog.phase103_reported_open_slots - recoveryOfferParts.size;

  const cons = await checkAffiliateConsistency();

  const activationDoc = {
    phase: '104_amazon',
    generated_at: new Date().toISOString(),
    consistency_success: Boolean(cons.success),
    before: {
      amazon_nl_active: preNl,
      amazon_de_active: preDe,
      amazon_active_total: pre104Offers.length,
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
      new_offers_total: p104Offers.length,
      new_nl_offers: afterNl - preNl,
      new_de_offers: afterDe - preDe,
      new_unique_amazon_parts: afterAmParts.size - preAmParts.size,
      ebay_only_expanded_count: ebayOnlyExpandedParts.size,
      secondary_marketplace_added_count: secondaryMarketplaceParts.size,
      gsc_nieuw_activated_parts: gscNewOfferParts.size,
      gsc_nieuw_first_purchase_parts: gscNewFirstParts.size,
      gsc_reserve_activated_parts: gscReserveOfferParts.size,
      gsc_reserve_first_purchase_parts: gscReserveFirstParts.size,
      evidence_recovery_activated_parts: recoveryOfferParts.size,
      evidence_recovery_first_purchase_parts: recoveryFirstParts.size,
      new_independent_evidence_gtin: withGtinCorrob,
      new_independent_evidence_dealer_archive: withDealerOrArchive,
      live_dp_checks_completed: Object.keys(ckNl).length + Object.keys(ckDe).length,
      live_searches_completed: Object.keys(shNl).length + Object.keys(shDe).length,
      deferred_ne_parts_kept_in_ledger: ledgerOpenNe,
      remaining_needs_evidence_slots_est: remainingNeTotal,
      gsc_priority_models_with_extra_coverage: gscGains.length,
      gsc_priority_models_with_first_purchase: gscGains.filter(g => g.first_purchase_delta > 0).length,
      total_models_with_extra_coverage: modelGains.length
    },
    blocked_routes: ledgerDoc.blocked_routes || {},
    first_ever_purchase_parts: [...firstEverNewParts].sort(),
    gsc_nieuw_activated_parts: [...gscNewOfferParts].sort(),
    gsc_reserve_activated_parts: [...gscReserveOfferParts].sort(),
    evidence_recovery_activated_parts: [...recoveryOfferParts].sort(),
    ebay_only_now_amazon_parts: [...ebayOnlyExpandedParts].sort(),
    secondary_marketplace_parts: [...secondaryMarketplaceParts].sort(),
    strategy_conversion: strategyTable,
    category_conversion: categoryTable,
    new_offers: p104Offers.map(o => {
      const pn = norm(o.part_number);
      let sourceBucket = 'OTHER';
      if (gscNewSet.has(pn)) sourceBucket = 'GSC_NIEUW_400';
      else if (gscReserveSet.has(pn)) sourceBucket = 'GSC_RESERVE_200';
      else if (recoverySet.has(pn)) sourceBucket = 'EVIDENCE_RECOVERY_100';
      const qMeta = prioAMetaByPart.get(pn) || prioBMetaByPart.get(pn) || {};
      const lPart = ledgerDoc.parts?.[pn] || {};
      return {
        part_number: pn,
        part_name: catalogNames.get(pn) || o.part_name,
        component_type: qMeta.component_type || lPart.component_type || 'UNKNOWN',
        winning_strategy: lPart.winning_strategy || null,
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
    top_model_gains: modelGains.slice(0, 35),
    top_blockers: Object.entries(blockerCounts).sort((a, b) => b[1] - a[1]).slice(0, 15)
  };

  writeJsonAtomic(path.join(OUT104, 'PHASE104_ACTIVATION.json'), activationDoc);

  const md = `# STIHLDecoder — Amazon Fase 104 Eindrapport: GSC-First Direct Buy Expansion

## KPI-overzicht (Nulmeting → Eindstand)

| KPI | Voor | Na | Verschil |
|---|---:|---:|---:|
| Amazon.nl ACTIVE | ${preNl} | ${afterNl} | +${afterNl - preNl} |
| Amazon.de ACTIVE | ${preDe} | ${afterDe} | +${afterDe - preDe} |
| **Amazon totaal ACTIVE** | **${pre104Offers.length}** | **${activeAll.length}** | **+${p104Offers.length}** |
| **Unieke Amazon-onderdelen** | **${preAmParts.size}** | **${afterAmParts.size}** | **+${afterAmParts.size - preAmParts.size}** |
| **Gecombineerde kooplinks (Amazon ∪ eBay)** | **${preCombined.size}** | **${afterCombined.size}** | **+${firstEverNewParts.size}** |
| eBay ACTIVE (ongewijzigd behouden) | ${ebActive.length} (${ebParts.size} ond.) | ${ebActive.length} (${ebParts.size} ond.) | 0 |
| Extra GSC-prioriteitsmodellen met betere dekking | — | ${gscGains.length} (${gscGains.filter(g => g.first_purchase_delta > 0).length} met nieuwe eerste kooplink) | +${gscGains.length} |
| Live \`/dp/\`-controles & zoekopdrachten | — | ${Object.keys(ckNl).length + Object.keys(ckDe).length} \`/dp/\` (${withDealerOrArchive} GHS/dealer, ${withGtinCorrob} GTIN) / ${Object.keys(shNl).length + Object.keys(shDe).length} searches | — |

## Opbrengst per herkomstgroep & strikte eerste-kooplinkscheiding

- **Nieuwe eerste directe kooplinks (\`Amazon ∪ eBay\`)**: **${firstEverNewParts.size}** onderdelen
- **Extra Amazon-optie op al via eBay koopbaar onderdeel**: **${ebayOnlyExpandedParts.size}** onderdelen
- **Extra 2e Amazon-marktplaats op reeds Amazon-gedekt onderdeel**: **${secondaryMarketplaceParts.size}** onderdelen
- **GSC-nieuw (Prioriteit A — 400 zero-link GSC-onderdelen)**: **${gscNewOfferParts.size}** unieke onderdelen geactiveerd (**${gscNewFirstParts.size}** eerste kooplink)
- **GSC-reserve (Prioriteit A Reserve — 200 zero-link GSC-onderdelen)**: **${gscReserveOfferParts.size}** unieke onderdelen geactiveerd (**${gscReserveFirstParts.size}** eerste kooplink)
- **Evidence-recovery (Prioriteit B — max 100 gerichte \`NEEDS_EVIDENCE\`)**: **${recoveryOfferParts.size}** unieke onderdelen geactiveerd (**${recoveryFirstParts.size}** eerste kooplink)

## Succespercentage per zoekstrategie

| Zoekstrategie | Searches | Hits met exact MPN | \`/dp/\`-checks | Geactiveerde offers | MPN-hitratio | \`/dp/\` → ACTIVE |
|---|---:|---:|---:|---:|---:|---:|
${strategyTable.map(s => `| \`${s.strategy}\` | ${s.searches} | ${s.hits_with_mpn} | ${s.dp_checks} | ${s.activated_offers} | ${s.mpn_hit_rate} | ${s.dp_to_active_rate} |`).join('\n')}

## Succespercentage per onderdeelcategorie

| Categorie | Searches | Hits met exact MPN | \`/dp/\`-checks | Geactiveerde offers | MPN-hitratio |
|---|---:|---:|---:|---:|---:|
${categoryTable.map(c => `| \`${c.category}\` | ${c.searches} | ${c.hits_with_mpn} | ${c.dp_checks} | ${c.activated_offers} | ${c.mpn_hit_rate} |`).join('\n')}

## Extra dekking per GSC-prioriteitsmodel

${gscGains.map(g => `- \`${g.model_name}\`: Amazon **${g.amazon_parts_before} → ${g.amazon_parts_after}** (+${g.amazon_delta}), Gecombineerd koopbaar **${g.combined_parts_before} → ${g.combined_parts_after}** (+${g.first_purchase_delta} eerste kooplink${g.first_purchase_delta === 1 ? '' : 's'})`).join('\n') || '- Geen extra GSC-modeldekking.'}

## Nieuw geactiveerde aanbiedingen (${p104Offers.length})

${activationDoc.new_offers.map(o => `- \`${o.part_number}\` (${o.part_name}) — \`${o.marketplace}\` ASIN \`${o.asin}\` (${o.brand}, ${o.classification}, bucket=\`${o.source_bucket}\`, first_link=${o.is_first_ever_purchase_link})`).join('\n') || '- Geen.'}
`;
  fs.writeFileSync(path.join(OUT104, 'PHASE104_AMAZON_REPORT.md'), md, 'utf8');
  console.log('Phase 104 Summary:', JSON.stringify(activationDoc.after, null, 2));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
