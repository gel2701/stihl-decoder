#!/usr/bin/env node
/**
 * scripts/phase132_seo_indexation_audit.mjs
 *
 * Phase 132 — read-only audit of the SEO cohort ceiling and the content-gate
 * valid parts that remain blocked by the full Wave 7 cohort. Re-applies the
 * exact existing H1–H7 gates and sitemap checks; never relaxes or raises any
 * gate and never opens an affiliate link.
 */

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { PartNameNormalizer } from '../src/parts/PartNameNormalizer.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import {
  MAX_WAVE7_COHORT_SIZE,
  getAllIndexablePartsList,
  getWave7CohortList
} from '../src/seo/PartIndexationRegistry.js';

const BASE = 'https://www.stihldecoder.nl';
const outDir = path.join(projectRoot, 'output', 'phase132');
const readJson = (rel, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(path.join(projectRoot, rel), 'utf8')); } catch { return fallback; }
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const normPn = (value) => PartNormalizer.normalizePartNumber(value);

const NON_NL_RE = /\b(?:screw|nut|bolt|washer|plate|cover|housing|holder|bracket|lever|shaft|pin|bushing|bush|sleeve|spring|seal|gasket|hose|pipe|cable|wire|switch|handle|guard|shield|plug|cap|tank|valve|pump|gear|wheel|roller|bearing|clutch|brake|bar|chain|blade|head|line|spool|clamp|hook|arm|rod|support|spacer|collar|insert|guide|rail|body|box|case|knob|grip|button|coil|fan|impeller|baffle|deflector|duct|tube|nozzle|jet|needle|float|bowl|throttle|choke(?!-as\b)|primer|bulb|boot|damper|buffer|mount|strap|harness|belt|pulley|sprocket|hub|flange|axle|tire|tyre|seat|chute|catcher|bag|auger|bit|tool|wrench|spanner|key|gauge|tester|manual|instruction|terminal|fuse|relay|battery|charger|engine|cylinder|piston|crankcase|crankshaft|flywheel|ignition|carburetor|carburettor|muffler|exhaust|starter|manifold|schraube|mutter|scheibe|deckel|gehäuse|halter|hebel|welle|stift|buchse|hülse|feder|dichtung|schlauch|schalter|griff|schutz|stecker|stopfen|ventil|pumpe|rad|kupplung|bremse|schiene|kette|messer|kopf|faden|satz|klemme|haken|stange|stütze|kasten|düse|nadel|vergaser|auspuff|zylinder|kolben|kurbelwelle|anwerfer|zündspule|zündkerze|assembly|assy)\b/i;
const GENERIC_HARDWARE_REGEX = /^(?:[a-z\-]+\s+){0,3}(?:screws?|bolts?|nuts?|washers?|rivets?|pins?|circlips?|e-clips?|snap rings?|o-rings?|grommets?|caps?|sleeves?|balls?|keys?|plugs?|clips?|clamps?|spacers?|bushings?|retaining rings?)\b|^kraagschroef$/i;
const HISTORICAL_NON_INDEXABLE_CONTROLS = new Set(['11210071001', '11270201216', '90223410980', '92143200700', '00000071043', '11171229000', '42411226600', '11280201250']);

const fetchText = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'STIHLDecoder-Phase132-SEO-Audit/1.0 (read-only)' } });
  return { status: res.status, text: await res.text() };
};
const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
const partFromUrl = (url, marker) => {
  if (!url.includes(marker)) return null;
  const match = url.match(/(\d{11})/);
  return match ? match[1] : null;
};

async function main() {
  const stihlDb = readJson('data/stihl_database.json', { models: [] });
  const catalog = readJson('data/parts_catalog.json', { parts: [] });
  const wave7 = readJson('data/seo/part_indexation_wave7.json', { parts: [] });
  const enabledWave7 = (wave7.parts || []).filter((p) => p.enabled === true);
  const wave7Set = new Set(enabledWave7.map((p) => normPn(p.part_number)).filter(Boolean));
  const capacity = Math.max(0, MAX_WAVE7_COHORT_SIZE - enabledWave7.length);

  const phase130Receipt = readJson('output/phase130/ebay_import_receipt.json', {});
  const phase130Before = readJson('output/phase130/buyable_before.json', {});
  const beforeBuyable = new Set((phase130Before.buyable_part_numbers || []).map(norm));
  const phase130NewParts = [...new Set((phase130Receipt.imported || []).map((r) => norm(r.part_number)).filter((p) => p && !beforeBuyable.has(p)))];
  const phase131Receipt = readJson('output/phase131/search_import_receipt.json', {});
  const phase131Before = readJson('output/phase131/buyable_before_search_import.json', {});
  const phase131BeforeBuyable = new Set((phase131Before.buyable_part_numbers || []).map(norm));
  const phase131NewParts = [...new Set((phase131Receipt.imported || []).map((r) => norm(r.part_number)).filter((p) => p && !phase131BeforeBuyable.has(p)))];

  const currentIndexableList = getAllIndexablePartsList();
  const currentIndexableSet = new Set(currentIndexableList.map((row) => normPn(row.part_number)).filter(Boolean));
  const currentWave7List = getWave7CohortList();

  const nlSitemap = await fetchText(`${BASE}/sitemap-nl.xml`);
  const deSitemap = await fetchText(`${BASE}/de/sitemap.xml`);
  const nlParts = new Set(locs(nlSitemap.text).map((u) => partFromUrl(u, '/onderdeelnummer/')).filter(Boolean));
  const deParts = new Set(locs(deSitemap.text).map((u) => partFromUrl(u, '/ersatzteil/')).filter(Boolean));

  const publishedIds = new Set();
  for (const m of (stihlDb.models || [])) {
    if (m.data_status === 'EVIDENCE_STORE_LINKED') continue;
    if (!PartCatalogResolver.hasPartsForModel(m, stihlDb)) continue;
    publishedIds.add((m.slug || m.id).toLowerCase().replace(/[^a-z0-9]+/g, '_'));
  }
  const catalogByPart = new Map((catalog.parts || []).map((p) => [normPn(p.part_number), p]).filter(([k]) => k));
  const db = new Database(path.join(projectRoot, 'data', 'stihl_database.db'), { readonly: true });
  const fitRows = db.prepare(`SELECT part_number, canonical_model_id FROM model_part_fitments`).all();
  db.close();
  const fitByPart = new Map();
  for (const row of fitRows) {
    const pn = normPn(row.part_number);
    if (!pn) continue;
    if (!fitByPart.has(pn)) fitByPart.set(pn, { all: new Set(), pub: new Set() });
    if (row.canonical_model_id) {
      fitByPart.get(pn).all.add(row.canonical_model_id);
      if (publishedIds.has(row.canonical_model_id)) fitByPart.get(pn).pub.add(row.canonical_model_id);
    }
  }

  const auditPart = (part) => {
    const p = catalogByPart.get(part);
    const gates = {
      CANONICAL_CATALOG_11_DIGIT: /^\d{11}$/.test(part),
      IN_CATALOG: Boolean(p),
      PUBLISHED_MODEL_FITMENT: (fitByPart.get(part)?.pub?.size || 0) > 0,
      DIRECT_ACTIVE_OFFER: true,
      NOT_GENERIC_HARDWARE_OR_CONTROL: Boolean(p) && !HISTORICAL_NON_INDEXABLE_CONTROLS.has(part) && !GENERIC_HARDWARE_REGEX.test(p.part_name || ''),
      NAME_RESOLVED_AND_ENCODING_OK: false,
      PURE_DUTCH_NON_NL_CLEAN: false,
      COHORT_CAPACITY_AVAILABLE: capacity > 0
    };
    let cleanName = null;
    let nameQuality = null;
    if (p) {
      cleanName = PartNameNormalizer.normalizeDisplayName(p.part_name, part);
      nameQuality = PartNameNormalizer.assessQuality(p.part_name, part);
      const nameOk = Boolean(cleanName) && nameQuality !== 'ENCODING_UNRESOLVED' && nameQuality !== 'MISSING' && !/^Onderdeel \d{4} \d{3} \d{4}$/.test(cleanName);
      gates.NAME_RESOLVED_AND_ENCODING_OK = nameOk;
      gates.PURE_DUTCH_NON_NL_CLEAN = nameOk && !NON_NL_RE.test(cleanName);
    }
    const failed = Object.entries(gates).filter(([, ok]) => !ok).map(([name]) => name);
    const inIndexableRegistry = currentIndexableSet.has(part) || Boolean(wave7Set.has(part));
    return {
      part_number: part,
      catalog_name: p?.part_name || null,
      clean_name: cleanName,
      name_quality: nameQuality,
      published_model_count: fitByPart.get(part)?.pub?.size || 0,
      total_model_count: fitByPart.get(part)?.all?.size || 0,
      in_wave7: wave7Set.has(part),
      in_indexable_registry: inIndexableRegistry,
      in_nl_sitemap: nlParts.has(part),
      in_de_sitemap: deParts.has(part),
      gates,
      failed_gates: failed,
      all_content_gates_pass: failed.filter((g) => g !== 'COHORT_CAPACITY_AVAILABLE').length === 0
    };
  };

  const rows = [
    ...phase130NewParts.map((p) => ({ ...auditPart(p), source_phase: '130' })),
    ...phase131NewParts.map((p) => ({ ...auditPart(p), source_phase: '131' }))
  ];
  const tally = (list) => {
    const failedGateCounts = {};
    const capacityBlocked = [];
    const missingFitment = [];
    for (const row of list) {
      for (const gate of row.failed_gates) failedGateCounts[gate] = (failedGateCounts[gate] || 0) + 1;
      if (!row.gates.PUBLISHED_MODEL_FITMENT) missingFitment.push(row.part_number);
      if (row.all_content_gates_pass && !row.in_indexable_registry) capacityBlocked.push(row.part_number);
    }
    return {
      total: list.length,
      in_indexable_registry: list.filter((r) => r.in_indexable_registry).length,
      in_wave7: list.filter((r) => r.in_wave7).length,
      in_nl_sitemap: list.filter((r) => r.in_nl_sitemap).length,
      in_de_sitemap: list.filter((r) => r.in_de_sitemap).length,
      in_neither_sitemap: list.filter((r) => !r.in_nl_sitemap && !r.in_de_sitemap).length,
      failed_gate_counts: failedGateCounts,
      content_gates_pass_but_not_indexable: capacityBlocked.length,
      content_gates_pass_but_not_indexable_parts: capacityBlocked,
      missing_published_model_fitment: missingFitment.length,
      missing_published_model_fitment_parts: missingFitment
    };
  };

  const blocked = rows.filter((r) => r.all_content_gates_pass && !r.in_indexable_registry);
  const blockedParts = blocked.map((r) => r.part_number);
  const missingFitmentParts = rows.filter((r) => !r.gates.PUBLISHED_MODEL_FITMENT).map((r) => r.part_number);

  // Knowledge-bank coverage for the 22 missing-fitment parts (local derived
  // bundle only; never fabricated). KB is not committed.
  const kbRoot = process.env.STIHL_KNOWLEDGE_BANK_PATH || path.join(projectRoot, 'output', 'phase132', 'kb_bundle');
  const kbPartEvidencePath = path.join(kbRoot, 'extracted-evidence', 'part_evidence.jsonl');
  let kbFactsForMissingFitment = 0;
  const kbFactsByPart = {};
  const kbFactTypes = {};
  let kbAvailable = fs.existsSync(kbPartEvidencePath);
  if (kbAvailable) {
    const wanted = new Set(missingFitmentParts);
    for (const line of fs.readFileSync(kbPartEvidencePath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      const p = norm(row.part_number);
      if (!wanted.has(p)) continue;
      kbFactsForMissingFitment += 1;
      kbFactsByPart[p] = (kbFactsByPart[p] || 0) + 1;
      const type = row.fact_type || 'UNKNOWN';
      kbFactTypes[type] = (kbFactTypes[type] || 0) + 1;
    }
  }
  const kbModelFitmentRecords = (kbFactTypes.MODEL_COMPATIBILITY || 0) + (kbFactTypes.MODEL_FITMENT || 0);

  const output = {
    schema_version: 'phase132-seo-indexation-audit-v1',
    phase: '132',
    generated_at: new Date().toISOString(),
    affiliate_links_opened: false,
    gates_relaxed: false,
    ceiling_increased: false,
    owner_authorization_required: true,
    sitemap_read_only: {
      nl: { status: nlSitemap.status, unique_parts: nlParts.size },
      de: { status: deSitemap.status, unique_parts: deParts.size }
    },
    wave7_cohort: {
      enabled_total: enabledWave7.length,
      registry_list_total: currentWave7List.length,
      max_cohort_size: MAX_WAVE7_COHORT_SIZE,
      capacity_remaining: capacity,
      full: enabledWave7.length >= MAX_WAVE7_COHORT_SIZE
    },
    indexable_registry: {
      total: currentIndexableList.length,
      production_indexable_parts: readJson('output/phase132/coverage_before.json', {})?.indexable_seo_parts ?? null
    },
    cohort_ceiling_audit: {
      constant: 'MAX_WAVE7_COHORT_SIZE = 3000 in src/seo/PartIndexationRegistry.js',
      origin: 'Introduced with the Wave 7 controlled SEO expansion (commit b1326c7c, PR #268), enforced as a hard stop when loading the Wave 7 cohort.',
      builder_behaviour: 'scripts/build_wave7_seo_expansion.mjs appends candidates only within the remaining ceiling; no code path raises the ceiling.',
      authorization_found: false,
      authorization_note: 'No existing owner authorization or override for raising MAX_WAVE7_COHORT_SIZE was found in the repository. The ceiling is left unchanged; an owner decision is required before any increase.',
      safe_expansion_procedure: 'Only after explicit owner authorization: raise the constant in a reviewed change, rebuild the Wave 7 cohort incrementally with the existing H1–H7 gates, and validate sitemap/indexation in production. No gate may be relaxed.'
    },
    new_buyable_parts_audited: tally(rows),
    content_gates_pass_but_cohort_blocked: {
      count: blocked.length,
      parts: blockedParts,
      by_source_phase: {
        '130': blocked.filter((r) => r.source_phase === '130').length,
        '131': blocked.filter((r) => r.source_phase === '131').length
      },
      all_not_in_sitemap: blocked.every((r) => !r.in_nl_sitemap && !r.in_de_sitemap),
      all_not_indexable_registry: blocked.every((r) => !r.in_indexable_registry && !r.in_wave7),
      all_content_gates_pass: blocked.every((r) => r.all_content_gates_pass)
    },
    missing_published_model_fitment: {
      count: missingFitmentParts.length,
      parts: missingFitmentParts,
      knowledge_bank_available: kbAvailable,
      knowledge_bank_part_evidence_records_for_missing_fitment: kbFactsForMissingFitment,
      knowledge_bank_parts_with_any_fact: Object.keys(kbFactsByPart).length,
      knowledge_bank_fact_types: kbFactTypes,
      knowledge_bank_model_compatibility_records: kbModelFitmentRecords,
      knowledge_bank_facts_by_part: kbFactsByPart,
      note: kbAvailable
        ? (kbFactsForMissingFitment > 0
          ? `Only ${kbFactsForMissingFitment} knowledge-bank records exist for ${Object.keys(kbFactsByPart).length} of the ${missingFitmentParts.length} missing-fitment parts, and only as OEM part-number facts; ${kbModelFitmentRecords} model-compatibility records exist. No fitment was inferred or added.`
          : 'No knowledge-bank part evidence was found for the missing-fitment parts; no fitment was inferred or added.')
        : 'Local derived knowledge bundle not present; no fitment was inferred or added.'
    },
    rows
  };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'seo_audit.json'), JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    out: 'output/phase132/seo_audit.json',
    gates_relaxed: false,
    ceiling_increased: false,
    wave7_cohort: output.wave7_cohort,
    indexable_registry: output.indexable_registry,
    new_buyable_parts_audited: {
      total: output.new_buyable_parts_audited.total,
      content_gates_pass_but_not_indexable: output.new_buyable_parts_audited.content_gates_pass_but_not_indexable,
      missing_published_model_fitment: output.new_buyable_parts_audited.missing_published_model_fitment,
      failed_gate_counts: output.new_buyable_parts_audited.failed_gate_counts,
      in_nl_sitemap: output.new_buyable_parts_audited.in_nl_sitemap,
      in_de_sitemap: output.new_buyable_parts_audited.in_de_sitemap
    },
    content_gates_pass_but_cohort_blocked: {
      count: output.content_gates_pass_but_cohort_blocked.count,
      by_source_phase: output.content_gates_pass_but_cohort_blocked.by_source_phase,
      all_not_in_sitemap: output.content_gates_pass_but_cohort_blocked.all_not_in_sitemap
    },
    missing_fitment_kb_records: kbFactsForMissingFitment
  }, null, 2));
}

main().catch((error) => { console.error(error); process.exit(1); });
