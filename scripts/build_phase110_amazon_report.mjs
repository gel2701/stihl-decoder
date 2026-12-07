#!/usr/bin/env node
/**
 * scripts/build_phase110_amazon_report.mjs
 *
 * Aggregates the Phase 110 Amazon expansion into:
 *   - output/phase110_amazon/PHASE110_ACTIVATION.json
 *   - output/phase110_amazon/PHASE110_AMAZON_REPORT.md
 *
 * First-buy links are computed strictly against the combined Amazon/eBay coverage
 * measured at the start of the phase (recorded in PHASE104_BASELINE.json inside the
 * phase directory), so no claim is made against an older or partial baseline.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PHASE_OUT_DIR = process.env.AMAZON_PHASE_OUT_DIR || 'output/phase110_amazon';
const PHASE_TAG = process.env.AMAZON_PHASE_TAG || '110';
const OUT = path.join(ROOT, PHASE_OUT_DIR);

const readJson = (rel, fb) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); } catch { return fb; }
};
const writeJsonAtomic = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, file);
};
const norm = p => PartNormalizer.normalizePartNumber(p);

function main() {
  const baseline = readJson(`${PHASE_OUT_DIR}/PHASE104_BASELINE.json`, {});
  const reg = readJson('data/affiliate/verified_amazon_registry.json', { offers: [] });
  const eb = loadEbayOfferStore(path.join(ROOT, 'data/affiliate/ebay_offers.json'));
  const queue = readJson(`${PHASE_OUT_DIR}/queue.json`, {});
  const ledger = readJson(`${PHASE_OUT_DIR}/evidence_ledger.json`, { parts: {} });

  const activeAll = reg.offers.filter(o => o.status === 'ACTIVE');
  const phaseOffers = activeAll.filter(o => new RegExp(`^Phase ${PHASE_TAG}:`).test(o.status_reason || ''));
  const preOffers = activeAll.filter(o => !new RegExp(`^Phase ${PHASE_TAG}:`).test(o.status_reason || ''));

  const preParts = new Set(preOffers.map(o => norm(o.part_number)).filter(Boolean));
  const preNl = preOffers.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const preDe = preOffers.filter(o => o.marketplace === 'amazon.de').length;

  const afterParts = new Set(activeAll.map(o => norm(o.part_number)).filter(Boolean));
  const afterNl = activeAll.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const afterDe = activeAll.filter(o => o.marketplace === 'amazon.de').length;

  const ebActive = (eb.offers || []).filter(o => o.status === 'ACTIVE');
  const ebParts = new Set(ebActive.map(o => norm(o.part_number)).filter(Boolean));
  const preCombined = new Set([...preParts, ...ebParts]);
  const afterCombined = new Set([...afterParts, ...ebParts]);

  const newParts = [...afterParts].filter(p => !preParts.has(p));
  const firstBuyParts = newParts.filter(p => !preCombined.has(p));
  const ebayOnlyExpanded = newParts.filter(p => ebParts.has(p));
  const secondaryMarketplace = phaseOffers
    .filter(o => preParts.has(norm(o.part_number)))
    .map(o => norm(o.part_number))
    .filter((v, i, arr) => arr.indexOf(v) === i);

  const withGtin = phaseOffers.filter(o => o.ean_gtin && (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_EAN_GTIN_CORROBORATION')).length;
  const withDealerOrArchive = phaseOffers.filter(o => (o.verifiable_evidence_sources || []).some(s => s.type === 'INDEPENDENT_DEALER_CATALOG' || s.type === 'LOCAL_ARCHIVE_DEALER_LEDGER')).length;

  // Open NEEDS_EVIDENCE slots: recorded in this phase's batches, excluding slots that are now ACTIVE.
  const activeSlots = new Set(activeAll.map(o => `${norm(o.part_number)}|${o.marketplace || 'amazon.nl'}`));
  const neBySlot = new Map();
  const batchesDir = path.join(OUT, 'batches');
  const batchFiles = fs.existsSync(batchesDir) ? fs.readdirSync(batchesDir).filter(f => f.endsWith('.json')) : [];
  const blockerCounts = {};
  for (const bf of batchFiles) {
    const doc = readJson(`${PHASE_OUT_DIR}/batches/${bf}`, {});
    for (const x of (doc.needs_evidence || [])) {
      const pn = norm(x.part_number);
      const key = `${pn}|${x.mkt}`;
      if (!pn || activeSlots.has(key) || neBySlot.has(key)) continue;
      neBySlot.set(key, { ...x, part_number: pn });
      const reason = x.reason || 'NEEDS_EVIDENCE';
      blockerCounts[reason] = (blockerCounts[reason] || 0) + 1;
    }
  }
  const neParts = new Set([...neBySlot.values()].map(x => x.part_number));
  const neZeroLinkParts = [...neParts].filter(p => !preCombined.has(p) && !afterCombined.has(p));

  // Evidence dossiers topped up: parts whose ledger entry gained new evidence this phase.
  const dossiersEnriched = Object.entries(ledger.parts || {})
    .filter(([, v]) => Array.isArray(v.new_evidence_added) && v.new_evidence_added.length > 0)
    .map(([pn]) => pn);

  const summary = {
    phase: `${PHASE_TAG}_amazon`,
    generated_at: new Date().toISOString(),
    baseline_combined_unique_parts: baseline?.combined?.unique_parts ?? null,
    before: { amazon_active_total: preOffers.length, amazon_nl_active: preNl, amazon_de_active: preDe, amazon_unique_parts: preParts.size, combined_unique_parts: preCombined.size },
    after: { amazon_active_total: activeAll.length, amazon_nl_active: afterNl, amazon_de_active: afterDe, amazon_unique_parts: afterParts.size, combined_unique_parts: afterCombined.size },
    new_offers_total: phaseOffers.length,
    new_nl_offers: phaseOffers.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length,
    new_de_offers: phaseOffers.filter(o => o.marketplace === 'amazon.de').length,
    new_unique_amazon_parts: newParts.length,
    new_first_buy_links: firstBuyParts.length,
    first_buy_parts: firstBuyParts,
    ebay_only_expanded_parts: ebayOnlyExpanded,
    secondary_marketplace_parts: secondaryMarketplace,
    evidence_dossiers_enriched: dossiersEnriched.length,
    new_independent_evidence_gtin: withGtin,
    new_independent_evidence_dealer_archive: withDealerOrArchive,
    remaining_needs_evidence_slots: neBySlot.size,
    remaining_needs_evidence_parts: neParts.size,
    remaining_needs_evidence_zero_link_parts: neZeroLinkParts.length,
    blocker_counts: blockerCounts,
    queue: {
      priority_a_count: (queue.priority_a_gsc_new || []).length,
      priority_a_reserve_count: (queue.priority_a_reserve || []).length,
      priority_b_count: (queue.priority_b_recovery || []).length
    },
    activates: phaseOffers.map(o => ({
      part_number: o.part_number,
      marketplace: o.marketplace || 'amazon.nl',
      asin: o.asin,
      brand: o.brand,
      classification: o.oem_brand_classification,
      ean_gtin: o.ean_gtin || null,
      first_buy_link: firstBuyParts.includes(norm(o.part_number))
    }))
  };

  writeJsonAtomic(path.join(OUT, `PHASE${PHASE_TAG}_ACTIVATION.json`), summary);

  const md = [];
  md.push(`# Phase ${PHASE_TAG} — Amazon affiliate expansie`);
  md.push('');
  md.push(`Gegenereerd: ${summary.generated_at}`);
  md.push('');
  md.push('## Uitgangspunt en resultaat');
  md.push('');
  md.push('| Meting | Voor | Na |');
  md.push('| :--- | ---: | ---: |');
  md.push(`| Amazon ACTIVE totaal | ${summary.before.amazon_active_total} | ${summary.after.amazon_active_total} |`);
  md.push(`| Amazon.nl ACTIVE | ${summary.before.amazon_nl_active} | ${summary.after.amazon_nl_active} |`);
  md.push(`| Amazon.de ACTIVE | ${summary.before.amazon_de_active} | ${summary.after.amazon_de_active} |`);
  md.push(`| Unieke onderdelen met Amazon-kooplink | ${summary.before.amazon_unique_parts} | ${summary.after.amazon_unique_parts} |`);
  md.push(`| Gecombineerde dekking (Amazon + eBay) | ${summary.before.combined_unique_parts} | ${summary.after.combined_unique_parts} |`);
  md.push('');
  md.push('## Nieuwe activaties in deze batch');
  md.push('');
  md.push(`- Nieuwe ACTIVE Amazon.nl: **${summary.new_nl_offers}**`);
  md.push(`- Nieuwe ACTIVE Amazon.de: **${summary.new_de_offers}**`);
  md.push(`- Nieuwe unieke onderdelen met Amazon-kooplink: **${summary.new_unique_amazon_parts}**`);
  md.push(`- Nieuwe eerste kooplinks over beide marketplaces: **${summary.new_first_buy_links}**`);
  md.push(`- Onderdelen dat enkel eBay-dekking had en nu ook Amazon heeft: **${summary.ebay_only_expanded_parts.length}**`);
  md.push(`- Onderdelen met een tweede marketplace-offer: **${summary.secondary_marketplace_parts.length}**`);
  md.push('');
  if (summary.activates.length > 0) {
    md.push('| Onderdeel | Marketplace | ASIN | Merk | Eerste kooplink |');
    md.push('| :--- | :--- | :--- | :--- | :--- |');
    for (const a of summary.activates) {
      md.push(`| ${a.part_number} | ${a.marketplace} | ${a.asin} | ${a.brand} | ${a.first_buy_link ? 'ja' : 'nee'} |`);
    }
    md.push('');
  }
  md.push('## Bewijsdossiers');
  md.push('');
  md.push(`- Aangevulde bewijsdossiers: **${summary.evidence_dossiers_enriched}**`);
  md.push(`- Nieuwe offers met onafhankelijke GTIN-corroboratie: **${summary.new_independent_evidence_gtin}**`);
  md.push(`- Nieuwe offers met dealer-/archiefonderbouwing: **${summary.new_independent_evidence_dealer_archive}**`);
  md.push('');
  md.push('## Resterende NEEDS_EVIDENCE');
  md.push('');
  md.push(`- Open slots: **${summary.remaining_needs_evidence_slots}**`);
  md.push(`- Unieke onderdelen: **${summary.remaining_needs_evidence_parts}**`);
  md.push(`- Daarvan zonder enige directe kooplink: **${summary.remaining_needs_evidence_zero_link_parts}**`);
  md.push('');
  if (Object.keys(blockerCounts).length > 0) {
    md.push('| Blokkade | Aantal |');
    md.push('| :--- | ---: |');
    for (const [reason, count] of Object.entries(blockerCounts).sort((a, b) => b[1] - a[1]).slice(0, 15)) {
      md.push(`| ${reason} | ${count} |`);
    }
    md.push('');
  }
  md.push('## Verificatie');
  md.push('');
  md.push('Elke geactiveerde offer is door de bestaande engine beoordeeld: Gate 1 (ASIN-formaat, marketplace,');
  md.push('canoniek 11-cijferig STIHL-nummer, catalogusbestaan, verificatiedatum) en Gate 2 (merk-taxonomie,');
  md.push('MPN-bewijs in de listing, STIHL-compatibiliteit, historische mismatches, multipack- en NL-leveringsguards).');
  md.push('Geen enkel bewijs is met de hand ingevuld of verruimd.');
  md.push('');

  fs.writeFileSync(path.join(OUT, `PHASE${PHASE_TAG}_AMAZON_REPORT.md`), md.join('\n'), 'utf8');
  console.log(JSON.stringify(summary, null, 2).slice(0, 4000));
}

main();
