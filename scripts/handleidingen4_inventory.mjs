#!/usr/bin/env node
/**
 * HANDLEIDINGEN-4 — inventory of official manual maintenance coverage.
 *
 * Read-only. Combines:
 *  - data/official_manuals_registry.json (249 model pages, 879 documents)
 *  - data/maintenance_commerce.json (published section coverage)
 *  - data/stihl_database.json + canonical fitments (proven model/part links)
 *  - existing ACTIVE affiliate offers via the normal offer lookup
 *
 * Output: output/handleidingen-4/inventory.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { getPartAffiliateOffers } from '../src/search/IntelligentPartsSearchEngine.js';
import { partitionOffersForMarket, sortOffersForMarket, validateMarketAffiliateUrl } from '../src/affiliate/MarketContext.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));

const registry = readJson('data/official_manuals_registry.json');
const commerce = readJson('data/maintenance_commerce.json');
const database = readJson('data/stihl_database.json');

const isServiceKit = (n) => /onderhoudsset|service\s*kit|wartungsset|teilesatz|reparatieset|reparatursatz/i.test(n || '');

const CLASSIFIERS = [
  { key: 'spark_plug', test: (n) => /bougie|z(?:ü|u)ndkerze|spark\s*plug/i.test(n) && !/kap|stecker|boot|stekker|connector|kabel|schl(?:ü|u)ssel/i.test(n) && !/onderhoudsset|service\s*kit|wartungsset/i.test(n) },
  { key: 'air_filter', test: (n) => /luchtfilter|luftfilter|air\s*filter/i.test(n) && !/onderhoudsset|service\s*kit|wartungsset|deksel|cover|kap\b|voet|housing|schroef|bout|moer|filterplaat|behuizing/i.test(n) },
  { key: 'fuel_filter', test: (n) => /brandstoffilter|brandstofzuigkop|benzinefilter|aanzuigmond|zuigkop|saugkopf|pickup\s*body|fuel\s*filter|fuel\s*pick-?up|filter\s+in\s+fuel\s+tank/i.test(n) && !/onderhoudsset|service\s*kit|wartungsset/i.test(n) },
  { key: 'chain', test: (n) => /zaagketting|s(?:ä|a)gekette|saw\s*chain/i.test(n) && !/slijp|scherp|sharp|vijl|feile|sch(?:ä|a)rf|set\b/i.test(n) && !/onderhoudsset|service\s*kit|wartungsset/i.test(n) },
  { key: 'guide_bar', test: (n) => /zaagblad|f(?:ü|u)hrungsschiene|guide\s*bar|schwert/i.test(n) && !/slijp|scherp|sharp|vijl|feile/i.test(n) && !/onderhoudsset|service\s*kit|wartungsset/i.test(n) },
  { key: 'mowing_head', test: (n) => /autocut|polycut|supercut|trimcut|durocut|fixcut|maaikop|m(?:ä|a)hkopf|mowing\s*head/i.test(n) && !/beschermkap|deflector|guard|beschermer|snijdraad|maaibeschermer/i.test(n) && !/onderhoudsset|service\s*kit|wartungsset/i.test(n) },
  { key: 'cutting_blade', test: (n) => /messenset|schneidmesser|snijmes|snijmessen|messer\b/i.test(n) && !/bescherm|schutz|kap\b|cover|schroef|schraube|moer|mutter|bout|bolt|veer|feder|hebel|handgreep|griff|anschlag|f(?:ü|u)hrung|geleider|m(?:ä|a)hkopf|maaikop/i.test(n) && !/onderhoudsset|service\s*kit|wartungsset/i.test(n) },
  { key: 'hedge_blades', test: (n) => /messenset|schneidmesser|snijmes|snijmessen|messer\b/i.test(n) && !/bescherm|schutz|kap\b|cover|schroef|schraube|moer|mutter|bout|bolt|veer|feder|hebel|handgreep|griff|anschlag|f(?:ü|u)hrung|geleider|m(?:ä|a)hkopf|maaikop/i.test(n) && !/onderhoudsset|service\s*kit|wartungsset/i.test(n) }
];

const offerCache = new Map();
function directOffers(partNumber, partName) {
  const key = `${partNumber}|${partName || ''}`;
  if (offerCache.has(key)) return offerCache.get(key);
  const result = { NL: 0, DE: 0, providers: { NL: 0, DE: 0 } };
  for (const market of ['NL', 'DE']) {
    try {
      const res = getPartAffiliateOffers(partNumber, partName || '', { market });
      const direct = Array.isArray(res?.direct_offers) ? res.direct_offers : [];
      const valid = direct.filter((o) => o && o.url && validateMarketAffiliateUrl(o.url, market).valid);
      const sorted = sortOffersForMarket(partitionOffersForMarket(valid, market).direct_offers, market);
      result[market] = sorted.length;
      result.providers[market] = new Set(sorted.map((o) => o.provider || o.marketplace)).size;
    } catch { /* keep 0 */ }
  }
  offerCache.set(key, result);
  return result;
}

const covered = new Set(Object.keys(commerce.models || {}));
const skipped = new Map((commerce.skipped_models || []).map((s) => [s.slug, s.reason]));

const models = {};
const partOfferTotal = new Map();
const summary = {
  model_pages: 0,
  covered_published: 0,
  skipped_extraction: 0,
  uncovered: 0,
  uncovered_modern: 0,
  uncovered_legacy_only: 0,
  uncovered_with_candidates: 0,
  uncovered_modern_with_candidates: 0,
  uncovered_with_direct_offer: 0,
  uncovered_modern_with_direct_offer: 0,
  candidates_by_bucket: {},
  uncovered_candidates_by_bucket: {},
  uncovered_parts: 0,
  uncovered_parts_with_offer: 0
};

for (const [slug, page] of Object.entries(registry.model_pages || {})) {
  summary.model_pages += 1;
  const model = (database.models || []).find((m) => m.slug === slug);
  const okLinks = (page.links || []).filter((l) => l.link_status === 'OK' && l.url);
  const modernLinks = okLinks.filter((l) => !/legacy/i.test(l.document_id || '') && !/legacy/i.test(l.url));
  const entry = {
    slug,
    model_name: page.canonical_model_name,
    category_slug: page.category_slug,
    status: covered.has(slug) ? 'COVERED' : (skipped.has(slug) ? `SKIPPED:${skipped.get(slug)}` : 'UNCOVERED'),
    modern_document_available: modernLinks.length > 0,
    document_languages: [...new Set(okLinks.map((l) => l.language))],
    candidate_counts: {},
    candidates: []
  };
  if (!model) {
    entry.status = 'NO_CANONICAL_MODEL';
    models[slug] = entry;
    continue;
  }
  const parts = PartCatalogResolver.getPartsForModel(model, null, null, database);
  const seen = new Set();
  for (const p of parts) {
    const name = p.part_name || '';
    if (isServiceKit(name)) continue;
    let bucket = null;
    for (const c of CLASSIFIERS) {
      if (c.test(name)) { bucket = c.key; break; }
    }
    if (!bucket) continue;
    if (bucket === 'hedge_blades' && /heggenscharen/.test(page.category_slug || '')) bucket = 'cutting_blade';
    const id = `${bucket}|${p.part_number}`;
    if (seen.has(id)) continue;
    seen.add(id);
    entry.candidate_counts[bucket] = (entry.candidate_counts[bucket] || 0) + 1;
    entry.candidates.push({
      bucket,
      part_number: p.part_number,
      part_name: name,
      variant_key: p.variant_key || 'base',
      fitment_scope: p.fitment_scope || null
    });
    summary.candidates_by_bucket[bucket] = (summary.candidates_by_bucket[bucket] || 0) + 1;
    if (!partOfferTotal.has(p.part_number)) {
      partOfferTotal.set(p.part_number, directOffers(p.part_number, name));
    }
    if (covered.has(slug)) continue;
    summary.uncovered_candidates_by_bucket[bucket] = (summary.uncovered_candidates_by_bucket[bucket] || 0) + 1;
  }
  models[slug] = entry;
}

for (const [slug, entry] of Object.entries(models)) {
  if (entry.status === 'COVERED') { summary.covered_published += 1; continue; }
  if (entry.status.startsWith('SKIPPED')) summary.skipped_extraction += 1;
  if (entry.status !== 'UNCOVERED') continue;
  summary.uncovered += 1;
  if (entry.modern_document_available) summary.uncovered_modern += 1; else summary.uncovered_legacy_only += 1;
  const candidates = entry.candidates || [];
  const withOffer = candidates.filter((c) => {
    const o = partOfferTotal.get(c.part_number);
    return o && (o.NL > 0 || o.DE > 0);
  });
  entry.candidate_parts = candidates.length;
  entry.candidate_parts_with_offer = withOffer.length;
  if (candidates.length > 0) summary.uncovered_with_candidates += 1;
  if (entry.modern_document_available && candidates.length > 0) summary.uncovered_modern_with_candidates += 1;
  if (withOffer.length > 0) summary.uncovered_with_direct_offer += 1;
  if (entry.modern_document_available && withOffer.length > 0) summary.uncovered_modern_with_direct_offer += 1;
}
const uncoveredParts = new Set();
const uncoveredPartsWithOffer = new Set();
for (const entry of Object.values(models)) {
  if (entry.status !== 'UNCOVERED') continue;
  for (const c of entry.candidates || []) {
    uncoveredParts.add(c.part_number);
    const o = partOfferTotal.get(c.part_number);
    if (o && (o.NL > 0 || o.DE > 0)) uncoveredPartsWithOffer.add(c.part_number);
  }
}
summary.uncovered_parts = uncoveredParts.size;
summary.uncovered_parts_with_offer = uncoveredPartsWithOffer.size;

const partOffers = [...partOfferTotal.entries()].map(([pn, o]) => ({ part_number: pn, ...o }));
const output = {
  schema: 'handleidingen4-inventory-v1',
  generated_at: new Date().toISOString(),
  summary,
  part_offers: partOffers,
  models
};
fs.mkdirSync(path.join(rootDir, 'output/handleidingen-4'), { recursive: true });
fs.writeFileSync(path.join(rootDir, 'output/handleidingen-4/inventory.json'), JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
const list = Object.values(models).filter((m) => m.status === 'UNCOVERED' && m.modern_document_available && (m.candidates || []).length > 0)
  .sort((a, b) => (b.candidate_parts_with_offer - a.candidate_parts_with_offer) || (b.candidate_parts - a.candidate_parts));
console.log('uncovered modern candidates (top 60):');
for (const m of list.slice(0, 60)) {
  console.log(`${m.slug}\t${m.model_name}\t${m.category_slug}\tdocs=${m.document_languages.join('/')}\tparts=${m.candidate_parts}\toffer=${m.candidate_parts_with_offer}\t${JSON.stringify(m.candidate_counts)}`);
}
