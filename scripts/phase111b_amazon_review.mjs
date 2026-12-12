import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AmazonCandidateMatcher } from '../src/affiliate/AmazonCandidateMatcher.js';
import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const archived = read('output/phase111_amazon/archived_candidates.json');
const catalog = new Map(read('data/parts_catalog.json').parts.map(part => [part.part_number, part]));
const registry = read('data/affiliate/verified_amazon_registry.json').offers;
const active = new Set(registry.filter(o => o.status === 'ACTIVE').map(o => `${o.part_number}|${o.marketplace}|${o.asin}`));
const checks = new Map();
for (const dir of fs.readdirSync(path.join(root, 'output')).filter(name => /^phase/i.test(name)).sort()) {
  for (const [market, tag] of [['amazon.nl', 'nl'], ['amazon.de', 'de']]) {
    const file = `output/${dir}/product_checks_amazon_${tag}.json`;
    if (!fs.existsSync(path.join(root, file))) continue;
    for (const [asin, check] of Object.entries(read(file))) {
      if (!check || typeof check !== 'object') continue;
      const key = `${market}|${asin}`;
      const previous = checks.get(key);
      if (!previous || Date.parse(check.checked_at || '') > Date.parse(previous.checked_at || '')) checks.set(key, { ...check, source_file: file });
    }
  }
}
const candidates = archived.candidates.map(candidate => {
  const key = `${candidate.part_number}|${candidate.marketplace}|${candidate.asin}`;
  if (active.has(key)) return { ...candidate, decision: 'ALREADY_ACTIVE', activation_decision: 'ALREADY_ACTIVE', technical_match: null, activation_blockers: [] };
  const check = checks.get(`${candidate.marketplace}|${candidate.asin}`);
  const listing = check || { asin: candidate.asin, marketplace: candidate.marketplace, title: candidate.product_titles[0] || '' };
  const technical = AmazonCandidateMatcher.evaluateExactPartNumberListing(candidate, listing, {
    catalogPartMap: catalog,
    catalogPartName: catalog.get(candidate.part_number)?.part_name || ''
  });
  const record = registry.find(o => o.part_number === candidate.part_number && o.marketplace === candidate.marketplace && o.asin === candidate.asin);
  const verified = record ? TwoGateVerifier.verifyOffer(record, { catalogPartMap: catalog }) : null;
  const blockers = [];
  if (!technical.technical_match) blockers.push(...technical.reasons);
  if (!verified?.passed) blockers.push('TWO_GATE_INDEPENDENT_ASIN_IDENTITY_REQUIRED');
  if (!record) blockers.push('PRODUCTION_OFFER_AUTHORIZATION_REQUIRED');
  if (candidate.marketplace === 'amazon.de' && !record?.shipping_evidence_url && !record?.delivery_de_evidence_url) blockers.push('MARKETPLACE_DELIVERY_REQUIRED');
  return {
    ...candidate,
    verification_method: technical.verification_method,
    matched_part_number: technical.matched_part_number,
    technical_match: technical.technical_match,
    match_type: technical.match_type,
    offered_brand: technical.brand,
    oem_aftermarket: technical.taxonomy,
    product_check_source: check?.source_file || null,
    product_check_date: check?.checked_at || null,
    product_check_title: check?.title || null,
    product_check_description: check?.description || null,
    technical_reasons: technical.reasons,
    activation_blockers: [...new Set(blockers)],
    decision: technical.technical_match ? 'TECHNICAL_MATCH_ACCEPTED' : 'NEEDS_EVIDENCE',
    activation_decision: 'NEEDS_EVIDENCE'
  };
});
const summary = {
  reviewed: candidates.length,
  title_matches: archived.counts.exact_title_matches,
  technical_matches: candidates.filter(c => c.technical_match === true).length,
  type_conflicts: candidates.filter(c => c.technical_reasons?.some(r => r.startsWith('COMPONENT_TYPE_MISMATCH'))).length,
  blocked: candidates.filter(c => c.decision === 'TECHNICAL_MATCH_ACCEPTED').length,
  needs_evidence: candidates.filter(c => c.decision === 'NEEDS_EVIDENCE' || c.activation_decision === 'NEEDS_EVIDENCE').length,
  already_active: candidates.filter(c => c.decision === 'ALREADY_ACTIVE').length,
  new_active: 0
};
const destination = path.join(root, 'output/phase111c_amazon/candidates.json');
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.writeFileSync(destination, JSON.stringify({ summary, candidates }, null, 2) + '\n');
console.log(JSON.stringify(summary));
