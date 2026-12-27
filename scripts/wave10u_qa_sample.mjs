#!/usr/bin/env node
/**
 * Wave 10U §6 — risk-based QA sample of the 4,448 Wave 10T Amazon offers.
 *
 * Read-only analysis of the committed Wave 10T release candidates. Builds a
 * deterministic stratified sample (original STIHL, aftermarket, service kits,
 * multipacks, description-only matches, zero/first-DE/first-Amazon/priority
 * offers) and records objective checks. It does not suspend anything itself;
 * only concrete proven errors would be handled individually.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { titleMentionsPart, physicalProductTypeNamed } from '../src/affiliate/AmazonMatchingPolicy.js';
import { evaluateAmazonCandidate } from '../src/affiliate/AmazonContinuousEngine.js';
import { VerifiedOfferRegistry } from '../src/affiliate/VerifiedOfferRegistry.js';
import { CONFLICT_PARTS, CONFLICT_ASINS, normalizePart, buildEngineEnv, exclusionForCandidate } from './wave10u_first_buy_coverage.mjs';

const norm = value => String(value || '').toLowerCase();
const sha = value => crypto.createHash('sha1').update(String(value)).digest('hex');

function partNumbersIn(text) {
  const found = new Set();
  const re = /\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length === 11) found.add(digits);
  }
  return [...found];
}

const SERVICE_KIT_RE = /\b(?:service\s*kit|onderhouds?(?:set|kit)|wartungs?(?:set|kit)|tune[\s-]?up|repair\s*kit|reparatieset|revisieset|reparatursatz|dichtsatz|dichtungssatz|gasket\s*(?:kit|set)|pakkingset|membraanset|membransatz|filter\s*kit|filter\s*set|filterset)\b/i;
const MULTIPACK_RE = /\b(?:(?:pack|set|box|doos)\s+(?:of|van)\s+[2-9]|(?:[2-9]|1\d)\s*(?:x|pack|pk|pcs|pieces|st[uü]ck|stks|stuks|er[- ]?pack)|(?:[2-9])\s*x\s+(?:\d|[a-zäöü])|paar|pair|doppelpack|twinpack|2-teilig|zweiteilig)\b/i;
const ORIGINAL_RE = /\b(?:original|origineel|originele|originalteil|genuine|oem\s+original|original\s+stihl|stihl\s+original)\b/i;

function classifyStrata(row) {
  const title = String(row.product_title || '');
  const desc = String(row.description || '');
  const bullets = Array.isArray(row.bullets) ? row.bullets.join(' | ') : String(row.bullets || '');
  const all = `${title} | ${desc} | ${bullets}`;
  const titleHasPart = titleMentionsPart(title, row.part_number);
  const descHasPart = titleMentionsPart(desc, row.part_number);
  const bulletsHasPart = titleMentionsPart(bullets, row.part_number);
  const source = titleHasPart ? 'TITLE' : (descHasPart ? 'DESCRIPTION' : (bulletsHasPart ? 'BULLETS' : 'NONE'));
  const brand = String(row.brand || '').trim();
  const genuineBrand = /^(?:stihl|stihl\s+ag)$/i.test(brand);
  const original = genuineBrand || ORIGINAL_RE.test(title);
  const serviceKit = SERVICE_KIT_RE.test(title) || SERVICE_KIT_RE.test(desc);
  const multipack = MULTIPACK_RE.test(title) || MULTIPACK_RE.test(desc);
  const otherParts = [...new Set([...partNumbersIn(title), ...partNumbersIn(desc), ...partNumbersIn(bullets)])].filter(p => p !== normalizePart(row.part_number));
  return {
    titleHasPart,
    descHasPart,
    bulletsHasPart,
    source,
    brand,
    genuineBrand,
    original,
    aftermarket: !original,
    serviceKit,
    multipack,
    descriptionOnly: !titleHasPart && (descHasPart || bulletsHasPart),
    otherParts,
    productTypeNamed: physicalProductTypeNamed(title) || physicalProductTypeNamed(desc) || physicalProductTypeNamed(bullets)
  };
}

function main() {
  const dir = path.join(projectRoot, 'data/affiliate');
  const rows = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!/^amazon_owner_release_wave10t\d+\.json$/.test(name)) continue;
    const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    for (const c of doc.candidates || []) rows.push({ ...c, release_file: name });
  }
  const catalog = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data/parts_catalog.json'), 'utf8'));
  const catMap = new Map((Array.isArray(catalog) ? catalog : catalog.parts).map(p => [normalizePart(p.part_number), p]));
  const env = buildEngineEnv(process.env);
  const registry = new VerifiedOfferRegistry({ productionActivationAllowed: true, registryPath: path.join(projectRoot, 'data/affiliate/verified_amazon_registry.json') });
  try { registry.loadFromFile(); } catch { /* dedupe only */ }

  const enriched = rows.map(row => {
    const strata = classifyStrata(row);
    const cat = catMap.get(normalizePart(row.part_number));
    const catName = String(cat?.part_name || '');
    const conflict = exclusionForCandidate(row, new Set());
    const evaluation = evaluateAmazonCandidate({ candidate: row, registry, env, now: Date.now() });
    const flags = [];
    if (strata.source === 'NONE') flags.push('PART_NUMBER_NOT_FOUND');
    if (!strata.productTypeNamed) flags.push('PRODUCT_TYPE_NOT_NAMED');
    if (strata.serviceKit && !/kit|set|satz|service|onderhoud|repair|reparat|dichtung|gasket/i.test(catName)) flags.push('SERVICE_KIT_LISTING_VS_SINGLE_PART');
    if (strata.multipack) flags.push('MULTIPACK_LISTING');
    if (strata.otherParts.length > 0) flags.push(`OTHER_PART_NUMBERS:${strata.otherParts.length}`);
    if (conflict.blocked) flags.push(`CONFLICT:${conflict.reason.slice(0, 40)}`);
    if (evaluation.status !== 'READY_FOR_ACTIVATION') flags.push(`ENGINE:${evaluation.status}`);
    if (strata.descriptionOnly) flags.push('DESCRIPTION_ONLY');
    let risk = 0;
    if (row.wave10t_category === 'FIRST_BUY_LINK') risk += 100;
    if (strata.descriptionOnly) risk += 80;
    if (row.wave10t_category === 'FIRST_DE_BUY') risk += 70;
    if (strata.multipack) risk += 60;
    if (strata.serviceKit) risk += 55;
    if (row.wave10t_category === 'FIRST_AMAZON_LINK') risk += 50;
    if (row.wave10t_category === 'PRIORITY_PART') risk += 40;
    if (strata.aftermarket) risk += 20;
    if (flags.some(f => f.startsWith('ENGINE:') || f.startsWith('CONFLICT:') || f === 'PART_NUMBER_NOT_FOUND' || f.startsWith('OTHER_PART_NUMBERS') || f === 'SERVICE_KIT_LISTING_VS_SINGLE_PART')) risk += 25;
    return {
      ...row,
      part_name: catName || null,
      strata,
      flags,
      risk_score: risk,
      engine_status: evaluation.status,
      engine_reasons: evaluation.reasons || [],
      hash: sha(`${row.part_number}|${row.marketplace}|${row.asin}`)
    };
  });

  const byRisk = [...enriched].sort((a, b) => b.risk_score - a.risk_score || a.hash.localeCompare(b.hash));
  const quotas = [
    ['all_first_buy', r => r.wave10t_category === 'FIRST_BUY_LINK', 100],
    ['description_only', r => r.strata.descriptionOnly, 30],
    ['first_de', r => r.wave10t_category === 'FIRST_DE_BUY', 20],
    ['first_amazon_link', r => r.wave10t_category === 'FIRST_AMAZON_LINK', 15],
    ['priority_part', r => r.wave10t_category === 'PRIORITY_PART', 15],
    ['service_kits', r => r.strata.serviceKit, 25],
    ['multipacks', r => r.strata.multipack, 25],
    ['aftermarket', r => r.strata.aftermarket && !r.strata.serviceKit && !r.strata.multipack && !r.strata.descriptionOnly, 25],
    ['original_stihl', r => r.strata.original && !r.strata.serviceKit && !r.strata.multipack && !r.strata.descriptionOnly, 25],
    ['flagged_other_part_numbers', r => r.strata.otherParts.length > 0, 25]
  ];
  const sampleMap = new Map();
  const sampleGroups = {};
  for (const [name, predicate, limit] of quotas) {
    const picked = byRisk.filter(predicate).slice(0, limit);
    sampleGroups[name] = picked.length;
    for (const row of picked) {
      if (!sampleMap.has(`${row.part_number}|${row.marketplace}|${row.asin}`)) {
        sampleMap.set(`${row.part_number}|${row.marketplace}|${row.asin}`, { ...row, qa_strata: [name] });
      } else {
        sampleMap.get(`${row.part_number}|${row.marketplace}|${row.asin}`).qa_strata.push(name);
      }
    }
  }
  const sample = [...sampleMap.values()].sort((a, b) => b.risk_score - a.risk_score || a.hash.localeCompare(b.hash));

  const strataCounts = {
    total: enriched.length,
    original_stihl: enriched.filter(r => r.strata.original).length,
    aftermarket: enriched.filter(r => r.strata.aftermarket).length,
    service_kit_listing: enriched.filter(r => r.strata.serviceKit).length,
    multipack_listing: enriched.filter(r => r.strata.multipack).length,
    description_only: enriched.filter(r => r.strata.descriptionOnly).length,
    part_in_title: enriched.filter(r => r.strata.source === 'TITLE').length,
    part_only_in_description_or_bullets: enriched.filter(r => r.strata.descriptionOnly).length,
    part_not_found: enriched.filter(r => r.strata.source === 'NONE').length,
    other_catalog_part_numbers: enriched.filter(r => r.strata.otherParts.length > 0).length,
    engine_not_ready_now: enriched.filter(r => r.engine_status !== 'READY_FOR_ACTIVATION').length,
    conflict_parts_in_release: enriched.filter(r => r.flags.some(f => f.startsWith('CONFLICT'))).length,
    marketplace: enriched.reduce((acc, r) => { acc[r.marketplace] = (acc[r.marketplace] || 0) + 1; return acc; }, {}),
    categories: enriched.reduce((acc, r) => { acc[r.wave10t_category] = (acc[r.wave10t_category] || 0) + 1; return acc; }, {})
  };
  const flagCounts = {};
  for (const r of enriched) for (const f of r.flags) {
    const key = f.split(':')[0];
    flagCounts[key] = (flagCounts[key] || 0) + 1;
  }
  const sampleFlagCounts = {};
  for (const r of sample) for (const f of r.flags) {
    const key = f.split(':')[0];
    sampleFlagCounts[key] = (sampleFlagCounts[key] || 0) + 1;
  }

  const out = {
    schema_version: 'wave10u-wave10t-qa-sample-v1',
    generated_at: new Date().toISOString(),
    population: rows.length,
    strata_counts: strataCounts,
    population_flag_counts: flagCounts,
    sample_size: sample.length,
    sample_group_counts: sampleGroups,
    sample_flag_counts: sampleFlagCounts,
    sample: sample.map(r => ({
      part_number: r.part_number,
      part_name: r.part_name,
      marketplace: r.marketplace,
      asin: r.asin,
      wave10t_category: r.wave10t_category,
      release_file: r.release_file,
      brand: r.strata.brand,
      original: r.strata.original,
      aftermarket: r.strata.aftermarket,
      service_kit: r.strata.serviceKit,
      multipack: r.strata.multipack,
      part_number_source: r.strata.source,
      other_part_numbers: r.strata.otherParts,
      product_type_named: r.strata.productTypeNamed,
      engine_status: r.engine_status,
      engine_reasons: r.engine_reasons,
      flags: r.flags,
      qa_strata: r.qa_strata,
      risk_score: r.risk_score,
      title: String(r.product_title || '').slice(0, 300),
      description_snippet: String(r.description || '').slice(0, 300)
    }))
  };
  const qaDir = path.join(projectRoot, 'output/wave10u/qa');
  fs.mkdirSync(qaDir, { recursive: true });
  fs.writeFileSync(path.join(qaDir, 'qa_sample.json'), JSON.stringify(out, null, 2) + '\n');

  // Wave 10U §6 — manual adjudication of the risk-based sample. Only concrete,
  // proven errors are listed; there is no batch or part-level suspension.
  const suspensionsDoc = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data/affiliate/amazon_qa_suspended_offers.json'), 'utf8'));
  const suspended = suspensionsDoc.suspended_offers || [];
  const suspendedKeys = new Set(suspended.map(r => `${r.part_number}|${r.marketplace}|${r.asin}`));
  const findings = {
    schema_version: 'wave10u-wave10t-qa-findings-v1',
    generated_at: new Date().toISOString(),
    scope: 'Wave 10T Amazon offers activated in waves wave10t1..297',
    population: out.population,
    sample_size: out.sample_size,
    sample_group_counts: out.sample_group_counts,
    strata_counts: out.strata_counts,
    population_flag_counts: out.population_flag_counts,
    sample_flag_counts: out.sample_flag_counts,
    sample_offers_with_a_flag: out.sample.filter(s => s.flags.length > 0).length,
    sample_offers_flagged_in_suspended_set: out.sample.filter(s => suspendedKeys.has(`${s.part_number}|${s.marketplace}|${s.asin}`)).length,
    concrete_error_count: suspended.length,
    concrete_error_part_count: new Set(suspended.map(r => r.part_number)).size,
    concrete_errors: suspended.map(r => ({ ...r, sampled: suspendedKeys.has(`${r.part_number}|${r.marketplace}|${r.asin}`) })),
    collective_suspension: false,
    policy: 'Existing Two-Gate and matching policy unchanged; only individual proven errors suspended.',
    limitations: [
      'Sample covers 137 offers (6 FIRST_BUY_LINK, 20 FIRST_DE_BUY, 15 FIRST_AMAZON_LINK, 15 PRIORITY_PART, 25 service kits, 25 multipacks, 25 aftermarket, 25 original, 30 description-only, 25 other-part-number rows; overlaps deduplicated).',
      'Heuristic flags (multipack regex, other part numbers) are review prompts, not verdicts; a flag alone is not an error.',
      'Multipacks and composite kits that contain the exact target part remain allowed under the existing policy and were not suspended.',
      'Findings are limited to the sample and concrete evidence; no full re-audit of all 4,448 offers was done.'
    ]
  };
  fs.writeFileSync(path.join(qaDir, 'qa_findings.json'), JSON.stringify(findings, null, 2) + '\n');
  console.log(JSON.stringify({
    population: out.population,
    strata_counts: out.strata_counts,
    population_flag_counts: out.population_flag_counts,
    sample_size: out.sample_size,
    sample_group_counts: out.sample_group_counts,
    sample_flag_counts: out.sample_flag_counts
  }, null, 2));
  console.log('\n=== sample flagged rows ===');
  for (const s of out.sample.filter(x => x.flags.length || !x.original)) {
    console.log(`${s.part_number} ${s.marketplace} ${s.asin} | ${s.wave10t_category} | ${s.brand || 'NO BRAND'} | ${s.part_name} | [${s.flags.join(', ')}] | ${s.title.slice(0, 150)}`);
  }
}

main();
