#!/usr/bin/env node
/**
 * scripts/de13_alternative_evidence.mjs
 *
 * Phase DE-13 — independent Two-Gate evidence search for the 209 alternative
 * ASINs of DE-11.
 *
 * AGENTS.md rules 3 and 4 require an independent, non-marketplace source that
 * links the exact ASIN to the manufacturer, the MPN and the physical product. A
 * marketplace title is a seller claim, not proof. This script searches the
 * committed knowledge bank (document registries, ingested sources, cross-corpus
 * field candidates and the parts catalog) for the exact ASIN.
 *
 * Nothing is activated here. A candidate with no independent source stays
 * NEEDS_EVIDENCE; a candidate whose source names the ASIN and the MPN is
 * reported for the existing Two-Gate verifier instead of being self-certified.
 *
 * Output: data/affiliate/de13_alternative_status.json
 *
 * Usage:
 *   node scripts/de13_alternative_evidence.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// DE-12 already triaged the 209 candidates of DE-11 one by one; its own row list
// is the input here so both phases speak about the same set of ASINs.
const ALT_PATH = path.join(rootDir, 'data', 'affiliate', 'de12_alternative_status.json');
const REGISTRY_PATH = path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json');
const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de13_alternative_status.json');

// Marketplace stores and their own derived ledgers are not independent sources.
const MARKETPLACE_FILES = new Set([
  'data/affiliate/verified_amazon_registry.json',
  'data/affiliate/amazon_part_offers.json',
  'data/affiliate/ebay_offers.json',
  'data/affiliate/de10_evidence_raw.json',
  'data/affiliate/de13_evidence_raw.json',
  'data/affiliate/amazon_de1_evidence_raw.json'
]);

const normalize = value => String(value || '').replace(/[^0-9]/g, '');
const partNumbersIn = text => new Set(
  [...String(text || '').matchAll(/(\d{4})[\s.\-–]?(\d{3})[\s.\-–]?(\d{4})/g)]
    .map(match => `${match[1]}${match[2]}${match[3]}`)
);

function listJsonFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listJsonFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.json')) files.push(full);
  }
  return files;
}

const alternatives = (JSON.parse(fs.readFileSync(ALT_PATH, 'utf8')).rows || [])
  .filter(row => row && row.asin);
const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
const registryAsins = new Map((registry.offers || []).map(offer => [String(offer.asin).toUpperCase(), offer]));

// One pass over the knowledge bank: which files mention which ASIN, and which
// part numbers sit next to it.
const corpusFiles = listJsonFiles(path.join(rootDir, 'data'))
  .map(file => path.relative(rootDir, file))
  .filter(relative => !MARKETPLACE_FILES.has(relative) && !relative.startsWith('data/affiliate/de1'))
  .filter(relative => !relative.startsWith('data/affiliate/de2') && !relative.startsWith('data/affiliate/de3'))
  .filter(relative => !relative.startsWith('data/affiliate/de4'));

const mentions = new Map();
for (const relative of corpusFiles) {
  let text;
  try {
    text = fs.readFileSync(path.join(rootDir, relative), 'utf8');
  } catch {
    continue;
  }
  for (const alternative of alternatives) {
    const asin = String(alternative.asin).toUpperCase();
    if (!text.includes(asin)) continue;
    const index = text.indexOf(asin);
    if (!mentions.has(asin)) mentions.set(asin, []);
    mentions.get(asin).push({ file: relative, part_numbers: [...partNumbersIn(text.slice(Math.max(0, index - 400), index + 400))] });
  }
}

const rows = [];
for (const alternative of alternatives) {
  const asin = String(alternative.asin).toUpperCase();
  const part = normalize(alternative.part_number || '');
  const existing = registryAsins.get(asin);
  const found = mentions.get(asin) || [];
  const matching = found.filter(entry => part && entry.part_numbers.includes(part));

  let decision;
  let resultingStatus;
  let reason;
  if (alternative.already_in_registry === true || existing) {
    decision = 'ALREADY_ADJUDICATED';
    resultingStatus = existing?.status || alternative.registry_status || 'NEEDS_EVIDENCE';
    reason = 'The ASIN is already in the registry and keeps its own adjudication.';
  } else if (matching.length > 0) {
    decision = 'NEEDS_TWO_GATE_VERIFICATION';
    resultingStatus = 'ASIN_IDENTITY_UNVERIFIED';
    reason = 'An independent document names this ASIN and the part number; the existing Two-Gate verifier must confirm manufacturer, MPN and product before activation.';
  } else {
    decision = 'NEEDS_EVIDENCE';
    resultingStatus = 'ASIN_IDENTITY_UNVERIFIED';
    reason = found.length > 0
      ? 'The ASIN appears in a document, but not together with the part number.'
      : 'No independent, non-marketplace source names this ASIN.';
  }

  rows.push({
    asin,
    part_number: part || null,
    title: alternative.title || null,
    decision,
    resulting_status: resultingStatus,
    reason,
    independent_sources: matching.map(entry => entry.file),
    mentions_without_part: found.filter(entry => !matching.includes(entry)).map(entry => entry.file),
    activated: false
  });
}

const counts = rows.reduce((acc, row) => {
  acc[row.decision] = (acc[row.decision] || 0) + 1;
  return acc;
}, {});

const report = {
  phase: 'DE-13',
  generated_at: new Date().toISOString(),
  policy: {
    two_gate_required: true,
    self_certification: false,
    marketplace_title_is_proof: false,
    independent_sources_searched: corpusFiles.length,
    source: 'data/**/*.json except the marketplace stores and their evidence ledgers'
  },
  counts: {
    alternatives: rows.length,
    already_adjudicated: counts.ALREADY_ADJUDICATED || 0,
    needs_evidence: counts.NEEDS_EVIDENCE || 0,
    needs_two_gate_verification: counts.NEEDS_TWO_GATE_VERIFICATION || 0,
    activated_by_this_phase: 0
  },
  rows
};

fs.writeFileSync(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`);

console.log(`Alternatives: ${rows.length}`);
console.log(`  already adjudicated: ${report.counts.already_adjudicated}`);
console.log(`  independent source found: ${report.counts.needs_two_gate_verification}`);
console.log(`  still NEEDS_EVIDENCE: ${report.counts.needs_evidence}`);
console.log(`  activated: 0`);
console.log(`Independent files searched: ${corpusFiles.length}`);
console.log(`Written: ${path.relative(rootDir, OUT_PATH)}`);
