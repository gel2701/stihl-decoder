import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { checkHistoricalMismatch } from '../src/affiliate/HistoricalMismatches.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const registry = read('data/affiliate/verified_amazon_registry.json').offers;
const catalog = read('data/parts_catalog.json');
const parts = new Set((Array.isArray(catalog) ? catalog : catalog.parts).map(p => PartNormalizer.normalizePartNumber(p.part_number)));
const indexes = new Map();
const existing = new Map();
for (const offer of registry) {
  const key = `${offer.part_number}|${offer.marketplace}|${offer.asin}`;
  if (!existing.has(key) || offer.status === 'ACTIVE') existing.set(key, offer);
}
for (const [market, tag] of [['amazon.nl', 'nl'], ['amazon.de', 'de']]) {
  const file = `output/phase110_amazon/search_hits_amazon_${tag}.json`;
  for (const [rawPart, search] of Object.entries(read(file))) {
    const part = PartNormalizer.normalizePartNumber(rawPart);
    for (const hit of search.hits) {
      const asin = String(hit.asin || '').toUpperCase();
      const key = `${part}|${market}|${asin}`;
      if (!indexes.has(key)) indexes.set(key, {
        part_number: part, marketplace: market, asin,
        provenance: [], product_titles: [], evidence_missing: [], operation: null, status: null
      });
      const row = indexes.get(key);
      row.provenance.push({ file, part_key: rawPart, checked_at: search.checked_at, matched_query: hit.matched_query, matched_strategy: hit.matched_strategy });
      if (hit.title && !row.product_titles.includes(hit.title)) row.product_titles.push(hit.title);
      if (hit.sponsored) row.sponsored = true;
    }
  }
}
const counts = { raw_hits: 0, unique_triples: indexes.size, exact_title_matches: 0, ACTIVE: 0, ALREADY_ACTIVE: 0, NEEDS_EVIDENCE: 0, REJECTED: 0, conflicting_titles: 0, missing_title_number: 0, sponsored: 0 };
const candidates = [...indexes.values()].sort((a, b) => `${a.part_number}|${a.marketplace}|${a.asin}`.localeCompare(`${b.part_number}|${b.marketplace}|${b.asin}`));
for (const row of candidates) {
  counts.raw_hits += row.provenance.length;
  const prior = existing.get(`${row.part_number}|${row.marketplace}|${row.asin}`);
  const matches = row.product_titles.map(title => [...title.matchAll(/(?<!\d)\d(?:[\s-]*\d){10}(?!\d)/g)].map(m => m[0].replace(/\D/g, '')));
  const conflicting = matches.some(numbers => numbers.some(number => number !== row.part_number));
  const exact = matches.some(numbers => numbers.includes(row.part_number) && numbers.every(number => number === row.part_number));
  const mismatch = checkHistoricalMismatch(row.part_number, row.asin, row.product_titles.join(' '), prior?.ean_gtin || '');
  const gtin = prior?.ean_gtin || prior?.gtin || null;
  const gate1 = TwoGateVerifier.evaluateGate1({ part_number: row.part_number, marketplace: row.marketplace, asin: row.asin }, { catalogPartMap: parts });
  row.title_match = exact && !conflicting;
  if (row.title_match && !row.sponsored) counts.exact_title_matches++;
  row.registry_status = prior?.status || null;
  row.historical_mismatch_id = mismatch.isMismatch ? mismatch.record.id : null;
  row.gtin = gtin ? { value: gtin, valid: validateGtin(gtin).valid } : null;
  row.canonical_part = gate1.checks.part_number_canonical && gate1.checks.catalog_grounded;
  if (prior?.status === 'ACTIVE') {
    row.operation = 'ALREADY_ACTIVE';
    row.status = 'ACTIVE';
  } else if (mismatch.isMismatch) {
    row.operation = 'REJECTED';
    row.status = 'INCORRECT_MATCH_CONFIRMED';
    row.reason = mismatch.record.reason;
  } else {
    row.operation = 'NEEDS_EVIDENCE';
    row.status = conflicting ? 'CONFLICTING_EVIDENCE' : 'ASIN_IDENTITY_UNVERIFIED';
    row.evidence_missing = ['INDEPENDENT_EXACT_ASIN_MPN_PRODUCT_IDENTITY', 'TWO_GATE_VERIFICATION', 'MARKETPLACE_DELIVERY_AND_AUTHORIZATION'];
    if (!row.canonical_part) row.evidence_missing.push('CANONICAL_PART');
    if (!/^[A-Z0-9]{10}$/.test(row.asin)) row.evidence_missing.push('VALID_ASIN');
    if (!exact) row.evidence_missing.push('PART_NUMBER_IN_LISTING');
    if (conflicting) row.evidence_missing.push('RESOLVE_CONFLICTING_TITLE_NUMBER');
    if (!gtin) row.evidence_missing.push('GTIN_IF_AVAILABLE');
    if (row.gtin && !row.gtin.valid) row.evidence_missing.push('VALID_GTIN');
    if (row.sponsored) row.evidence_missing.push('NON_SPONSORED_LISTING');
  }
  counts[row.operation]++;
  if (conflicting) counts.conflicting_titles++;
  if (!exact && !conflicting) counts.missing_title_number++;
  if (row.sponsored) counts.sponsored++;
}
const destination = path.join(root, 'output/phase111_amazon/archived_candidates.json');
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, JSON.stringify({ source: 'phase110 archived search results; no live discovery', counts, candidates }, null, 2) + '\n');
console.log(JSON.stringify(counts));
