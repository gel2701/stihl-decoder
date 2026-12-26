#!/usr/bin/env node
/**
 * HANDLEIDINGEN-5 — reproducible inventory of all proven maintenance parts.
 * Reads stored evidence and the two targeted acquisition receipts; makes no
 * network calls and changes no production data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';

const readJson = (rel, fallback = null) => {
  const file = path.resolve(projectRoot, rel);
  try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; } catch { return fallback; }
};
const writeJson = (rel, value) => {
  const file = path.resolve(projectRoot, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const writeText = (rel, value) => {
  const file = path.resolve(projectRoot, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value, 'utf8');
};
const norm = (v) => String(v || '').replace(/[^0-9]/g, '');

const maintenance = readJson('data/maintenance_commerce.json');
const catalog = readJson('data/parts_catalog.json');
const catalogByPart = new Map((catalog.parts || []).map(p => [norm(p.part_number), p]));
const amazon = readJson('data/affiliate/verified_amazon_registry.json');
const ebay = readJson('data/affiliate/ebay_offers.json');
const needs = readJson('data/affiliate/needs_evidence_candidates.json');
const before = readJson('output/handleidingen-5/production_before.json');
const receipt1 = readJson('output/handleidingen-5/ebay/ebay_import_receipt.json', {});
const receipt2 = readJson('output/handleidingen-5/ebay-round2/ebay_import_receipt.json', {});

// Build proven maintenance parts and model relations.
const parts = new Map();
for (const [slug, model] of Object.entries(maintenance.models || {})) {
  for (const item of model.items || []) {
    for (const row of item.parts || []) {
      const key = norm(row.part_number);
      if (!key) continue;
      if (!parts.has(key)) parts.set(key, {
        part_number: key,
        names: new Set(),
        models: new Set(),
        model_names: new Set(),
        items: new Set(),
        manual_refs: []
      });
      const entry = parts.get(key);
      if (model.model_name) { entry.models.add(slug); entry.model_names.add(model.model_name); }
      if (item.key) entry.items.add(item.key);
      if (row.part_name) entry.names.add(row.part_name);
      if (row.part_name_de) entry.names.add(row.part_name_de);
      if (item.manual?.document_id) entry.manual_refs.push({
        model: model.model_name, slug, document_id: item.manual.document_id,
        page: item.manual.page ?? null, url: item.manual.page_url || null, basis: row.match_basis || null
      });
    }
  }
}

const beforeByPart = new Map((before.maintenance_proven_parts?.parts || []).map(p => [p.part_number, p]));

// Existing stored Amazon evidence.
const amazonByPart = new Map();
for (const offer of amazon.offers || []) {
  const key = norm(offer.part_number);
  if (!parts.has(key)) continue;
  if (!amazonByPart.has(key)) amazonByPart.set(key, []);
  amazonByPart.get(key).push({
    marketplace: offer.marketplace || offer.marketplace_id || null,
    status: offer.status || offer.offer_status || null,
    asin: offer.asin || offer.product_asin || offer.amazon_asin || offer.item_id || null,
    title: offer.title || offer.product_title || null
  });
}

// Existing ACTIVE eBay archive rows (after the two add-only HANDLEIDINGEN-5 imports).
const ebayByPart = new Map();
for (const offer of ebay.offers || []) {
  if ((offer.status || '').toUpperCase() !== 'ACTIVE') continue;
  const key = norm(offer.part_number);
  if (!parts.has(key)) continue;
  if (!ebayByPart.has(key)) ebayByPart.set(key, []);
  ebayByPart.get(key).push({
    marketplace: offer.marketplace || offer.marketplace_id || null,
    item_id: offer.item_id || null,
    title: offer.title || null,
    ships_to_nl: offer.ships_to_nl === true,
    ships_to_de: offer.ships_to_de === true
  });
}

// Stored NEEDS_EVIDENCE candidates (existing ledger).
const needsByPart = new Map();
for (const row of Object.values(needs.items || {})) {
  const key = norm(row.part_number);
  if (!parts.has(key)) continue;
  if (!needsByPart.has(key)) needsByPart.set(key, []);
  needsByPart.get(key).push({
    key: row.key || null,
    marketplace: row.marketplace || null,
    listing_id: row.listing_id || null,
    title: row.title || null,
    blocking_reason: row.blocking_reason || null,
    reason_codes: row.reason_codes || [],
    evidence_missing: row.evidence_missing || []
  });
}

// HANDLEIDINGEN-5 live candidates from completed checkpoints (active + review).
const liveByPart = new Map();
for (const dir of ['output/handleidingen-5/ebay', 'output/handleidingen-5/ebay-round2']) {
  const cpDir = path.resolve(projectRoot, dir, 'live_checkpoints');
  if (!fs.existsSync(cpDir)) continue;
  for (const file of fs.readdirSync(cpDir).filter(f => f.endsWith('.json'))) {
    const part = norm(file.replace('.json', ''));
    if (!parts.has(part)) continue;
    const cp = readJson(path.join(dir, 'live_checkpoints', file), {});
    if (!liveByPart.has(part)) liveByPart.set(part, { active: [], review: [], rejected_count: 0, checkpoints: [] });
    const entry = liveByPart.get(part);
    entry.checkpoints.push({ path: `${dir}/live_checkpoints/${file}`, complete: cp.complete === true, status: cp.status || null });
    for (const offer of cp.candidates?.active || []) entry.active.push({
      marketplace: offer.marketplace || offer.marketplaceId || null,
      item_id: offer.item_id || null,
      title: offer.title || null,
      match_type: offer.match_type || null,
      ships_to_nl: offer.ships_to_nl === true,
      ships_to_de: offer.ships_to_de === true,
      reason_codes: offer.reason_codes || []
    });
    for (const offer of cp.candidates?.review || []) entry.review.push({
      marketplace: offer.marketplace || offer.marketplaceId || null,
      item_id: offer.item_id || null,
      title: offer.title || null,
      match_type: offer.match_type || null,
      first_blocking_step: offer.first_blocking_step || null,
      reason_codes: offer.reason_codes || [],
      evidence_gaps: offer.evidence_gaps || [],
      shipping_de_decision: offer.shipping_de_decision || null,
      shipping_nl_decision: offer.shipping_nl_decision || null
    });
    entry.rejected_count += (cp.candidates?.rejected || []).length;
  }
}

// Offers actually added by the two receipts (add-only).
const addedOffers = [];
const archiveById = new Map((ebay.offers || []).map(o => [o.item_id, o]));
for (const [receipt, round, storeRel] of [
  [receipt1, 1, 'output/handleidingen-5/ebay/run_store_search.json'],
  [receipt2, 2, 'output/handleidingen-5/ebay-round2/run_store_search.json']
]) {
  const store = readJson(storeRel, { offers: [] });
  const storeById = new Map((store.offers || []).map(o => [o.item_id, o]));
  for (const row of receipt.imported || []) {
    const id = row.item_id;
    const archiveOffer = archiveById.get(id) || {};
    const storeOffer = storeById.get(id) || {};
    addedOffers.push({
      round,
      part_number: norm(row.part_number),
      marketplace: row.marketplace,
      item_id: id,
      title: archiveOffer.title || storeOffer.title || null,
      ships_to_nl: (archiveOffer.ships_to_nl ?? storeOffer.ships_to_nl) === true,
      ships_to_de: (archiveOffer.ships_to_de ?? storeOffer.ships_to_de) === true
    });
  }
}
const addedByPart = new Map();
for (const offer of addedOffers) {
  if (!parts.has(offer.part_number)) continue;
  if (!addedByPart.has(offer.part_number)) addedByPart.set(offer.part_number, []);
  addedByPart.get(offer.part_number).push(offer);
}

const rows = [];
for (const [part, info] of [...parts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const b = beforeByPart.get(part) || {};
  const markets = new Set(b.production_delivery_markets || []);
  const added = addedByPart.get(part) || [];
  for (const offer of added) {
    if (offer.ships_to_nl) markets.add('nl');
    if (offer.ships_to_de) markets.add('de');
  }
  const nlActive = markets.has('nl');
  const deActive = markets.has('de');
  const catalogEntry = catalogByPart.get(part);
  rows.push({
    part_number: part,
    name: catalogEntry?.part_name || [...info.names][0] || '',
    name_de: catalogEntry?.part_name_de || [...info.names][1] || '',
    model_count: info.models.size,
    models: [...info.models].sort(),
    model_names: [...info.model_names].sort(),
    maintenance_items: [...info.items],
    official_manual_refs: info.manual_refs,
    production_before: {
      delivery_markets: [...markets].filter(m => (b.production_delivery_markets || []).includes(m)).sort(),
      marketplaces: b.production_marketplaces || [],
      buyable: b.production_buyable === true,
      nl_active: b.nl_active === true,
      de_active: b.de_active === true
    },
    production_after_import_expected: {
      delivery_markets: [...markets].sort(),
      buyable: nlActive || deActive,
      nl_active: nlActive,
      de_active: deActive
    },
    added_by_handleidingen5: added,
    first_time_buyable: b.production_buyable !== true && (nlActive || deActive),
    new_delivery_markets: [...markets].filter(m => !(b.production_delivery_markets || []).includes(m)).sort(),
    existing_active_amazon_evidence: amazonByPart.get(part) || [],
    existing_active_ebay_archive: ebayByPart.get(part) || [],
    stored_needs_evidence: needsByPart.get(part) || [],
    handleidingen5_live: liveByPart.get(part) || { active: [], review: [], rejected_count: 0, checkpoints: [] }
  });
}

const summary = {
  proven_parts: rows.length,
  before: {
    nl_active: rows.filter(r => r.production_before.nl_active).length,
    de_active: rows.filter(r => r.production_before.de_active).length,
    any_active: rows.filter(r => r.production_before.buyable).length,
    both_active: rows.filter(r => r.production_before.nl_active && r.production_before.de_active).length,
    nl_only: rows.filter(r => r.production_before.nl_active && !r.production_before.de_active).map(r => r.part_number),
    de_only: rows.filter(r => !r.production_before.nl_active && r.production_before.de_active).map(r => r.part_number),
    zero_buy: rows.filter(r => !r.production_before.buyable).map(r => r.part_number)
  },
  after_import_expected: {
    nl_active: rows.filter(r => r.production_after_import_expected.nl_active).length,
    de_active: rows.filter(r => r.production_after_import_expected.de_active).length,
    any_active: rows.filter(r => r.production_after_import_expected.buyable).length,
    both_active: rows.filter(r => r.production_after_import_expected.nl_active && r.production_after_import_expected.de_active).length,
    nl_only: rows.filter(r => r.production_after_import_expected.nl_active && !r.production_after_import_expected.de_active).map(r => r.part_number),
    de_only: rows.filter(r => !r.production_after_import_expected.nl_active && r.production_after_import_expected.de_active).map(r => r.part_number),
    zero_buy: rows.filter(r => !r.production_after_import_expected.buyable).map(r => r.part_number)
  },
  added_offers: {
    total: addedOffers.length,
    amazon: addedOffers.filter(o => String(o.marketplace).startsWith('AMAZON')).length,
    ebay: addedOffers.filter(o => String(o.marketplace).startsWith('EBAY')).length,
    nl: addedOffers.filter(o => o.ships_to_nl).length,
    de: addedOffers.filter(o => o.ships_to_de).length,
    parts: [...new Set(addedOffers.map(o => o.part_number))]
  },
  parts_first_time_buyable: rows.filter(r => r.first_time_buyable).map(r => r.part_number),
  parts_gaining_delivery_market: rows.filter(r => r.new_delivery_markets.length > 0).map(r => ({ part_number: r.part_number, markets: r.new_delivery_markets })),
  amazon_records_for_maintenance_parts: rows.reduce((acc, r) => acc + r.existing_active_amazon_evidence.length, 0),
  amazon_non_active_records_for_maintenance_parts: rows.flatMap(r => r.existing_active_amazon_evidence
    .filter(e => e.status !== 'ACTIVE')
    .map(e => ({ part_number: r.part_number, ...e }))),
  stored_needs_evidence_records_for_maintenance_parts: rows.reduce((acc, r) => acc + r.stored_needs_evidence.length, 0),
  stored_needs_evidence_parts_for_maintenance_parts: rows.filter(r => r.stored_needs_evidence.length > 0).map(r => r.part_number),
  handleidingen5_review_candidates: rows.flatMap(r => r.handleidingen5_live.review.map(o => ({ part_number: r.part_number, ...o })))
};

const countReconciliation = {
  note: 'HANDLEIDINGEN-3, HANDLEIDINGEN-4 and the HANDLEIDINGEN-5 baseline count rendered buy buttons in different scopes, so the numbers are not directly comparable.',
  handleidingen3: {
    measured_on: 'live production (read-only) commit c86a4661, 45 published models',
    NL_sections: 45, DE_sections: 45,
    NL_models_with_button: 43, DE_models_with_button: 43,
    NL_buttons: 267, DE_buttons: 179,
    NL_unique_direct_parts: 41, DE_unique_direct_parts: 42
  },
  handleidingen4: {
    measured_on: 'local render with checked-in conservative offer snapshot; 130 NL models and 76 DE models under the then-current DE publication gate',
    NL_sections: 130, DE_sections: 76,
    NL_models_with_button: 107, DE_models_with_button: 72,
    NL_buttons: 301, DE_buttons: 159,
    NL_unique_direct_parts: 49, DE_unique_direct_parts: 43
  },
  handleidingen5_before: {
    measured_on: `live production commit ${before.production?.commit || 'unknown'}, all 130 maintenance model pages in NL and DE`,
    NL_sections: before.rendered_sections?.nl?.models_with_section ?? null,
    DE_sections: before.rendered_sections?.de?.models_with_section ?? null,
    NL_models_with_button: before.rendered_sections?.nl?.models_with_buy_button ?? null,
    DE_models_with_button: before.rendered_sections?.de?.models_with_buy_button ?? null,
    NL_buttons: before.rendered_sections?.nl?.total_buy_buttons ?? null,
    DE_buttons: before.rendered_sections?.de?.total_buy_buttons ?? null,
    NL_unique_direct_parts: before.rendered_sections?.nl?.unique_parts_with_direct_offer ?? null,
    DE_unique_direct_parts: before.rendered_sections?.de?.unique_parts_with_direct_offer ?? null,
    production_active_offers: before.marketplace_active_offers?.total ?? null,
    production_unique_buyable_parts: before.buyable_parts?.unique_parts_count ?? null
  },
  explanation: [
    'H3 was a live over the first 45 published models only: 267 NL and 179 DE buttons.',
    'H4 was a local render over 130 NL models but only 76 DE models, using the conservative checked-in snapshot (57 buyable parts): 301 NL and 159 DE buttons.',
    'The current production baseline renders all 130 NL and 130 DE maintenance sections with live production offers (73 NL / 68 DE proven maintenance parts buyable): 648 NL and 523 DE buttons.',
    'Therefore the lower H4 numbers are not a production regression: model scope, DE publication scope and offer source (checked snapshot vs live production) all differ.'
  ]
};

const output = {
  schema_version: 'handleidingen-5-research-v1',
  generated_at: new Date().toISOString(),
  definitions: {
    production_before: 'Live read-only measurement at the pre-release production commit, before the HANDLEIDINGEN-5 import is deployed.',
    production_after_import_expected: 'Production baseline plus the add-only offers in the two import receipts, filtered by confirmed NL/DE delivery on each offer.',
    existing_active_ebay_archive: 'ACTIVE rows in the committed eBay archive after the two local add-only imports; not yet deployed.',
    existing_active_amazon_evidence: 'All stored verified_amazon_registry records for the exact part, including non-ACTIVE candidate/rejected statuses.',
    handleidingen5_live: 'Targeted Browse API checkpoints for the 12 parts missing a maintenance buy route before import; active rows are validated by Two-Gate, review rows remain NEEDS_EVIDENCE.',
    first_time_buyable: 'Part had no NL or DE delivery market in the production baseline and has one after the add-only import.'
  },
  count_reconciliation: countReconciliation,
  summary,
  parts: rows
};
writeJson('output/handleidingen-5/research.json', output);

const md = [];
md.push('# HANDLEIDINGEN-5 — onderzoek alle 80 bewezen onderhoudsonderdelen');
md.push('');
md.push(`Gegenereerd: ${output.generated_at}`);
md.push('');
md.push(`Totaal bewezen onderhoudsonderdelen: **${summary.proven_parts}**. Vóór: NL ${summary.before.nl_active}, DE ${summary.before.de_active}, geen kooproute ${summary.before.zero_buy.length}. Na add-only import (verwacht vóór deploy): NL ${summary.after_import_expected.nl_active}, DE ${summary.after_import_expected.de_active}, beide ${summary.after_import_expected.both_active}, geen kooproute ${summary.after_import_expected.zero_buy.length}.`);
md.push('');
md.push(`Toegevoegde aanbiedingen: **${summary.added_offers.total}** eBay (${summary.added_offers.de} DE-levering, ${summary.added_offers.nl} NL-levering; Amazon 0). Voor het eerst koopbaar: ${summary.parts_first_time_buyable.join(', ') || 'geen'}. Nieuwe DE-routes: ${summary.parts_gaining_delivery_market.map(x => `${x.part_number} (+${x.markets.join('+')})`).join(', ') || 'geen'}.`);
md.push('');
md.push('| Onderdeel | Naam | Modellen | Vóór markten | Na markten (import) | Toegevoegd |');
md.push('| --- | --- | ---: | --- | --- | --- |');
for (const r of rows) {
  md.push(`| ${r.part_number} | ${String(r.name || '').replace(/\|/g, '/')} | ${r.model_count} | ${(r.production_before.delivery_markets.join(', ') || 'geen')} | ${r.production_after_import_expected.delivery_markets.join(', ') || 'geen'} | ${r.added_by_handleidingen5.map(o => `${o.marketplace} ${o.item_id}`).join('; ') || '—'} |`);
}
md.push('');
md.push('## Blijvende NEEDS_EVIDENCE (nieuwe live review-kandidaten)');
md.push('');
for (const c of summary.handleidingen5_review_candidates) md.push(`- ${c.part_number} — ${c.marketplace} ${c.item_id}: ${c.title} (${c.first_blocking_step || (c.reason_codes || []).join(', ')})`);
md.push('');
md.push('## Bestaande NEEDS_EVIDENCE-ledger voor onderhoudsonderdelen');
md.push('');
md.push(`${summary.stored_needs_evidence_records_for_maintenance_parts} records over ${summary.stored_needs_evidence_parts_for_maintenance_parts.length} onderdelen: ${summary.stored_needs_evidence_parts_for_maintenance_parts.join(', ')}.`);
md.push('');
md.push('## Niet-ACTIVE Amazon-registerrecords voor onderhoudsonderdelen');
md.push('');
for (const e of summary.amazon_non_active_records_for_maintenance_parts) md.push(`- ${e.part_number} — ${e.marketplace || 'onbekend'} ${e.asin || ''}: ${e.status}`);
writeText('output/handleidingen-5/research_all_80_parts.md', md.join('\n') + '\n');

console.log(JSON.stringify({
  out: 'output/handleidingen-5/research.json',
  md: 'output/handleidingen-5/research_all_80_parts.md',
  before: summary.before,
  after_import_expected: summary.after_import_expected,
  added_offers: summary.added_offers,
  first_time_buyable: summary.parts_first_time_buyable,
  new_markets: summary.parts_gaining_delivery_market,
  review_candidates: summary.handleidingen5_review_candidates.length,
  stored_needs_records: summary.stored_needs_evidence_records_for_maintenance_parts,
  amazon_non_active: summary.amazon_non_active_records_for_maintenance_parts.length
}, null, 2));
