#!/usr/bin/env node
/**
 * scripts/phase131_seo_indexation_audit.mjs
 *
 * Phase 131 — read-only audit of the Phase 130 new buyable part pages that
 * stayed `noindex, follow`. Applies the exact existing Wave 7 / H1-H7 gates
 * (no gate or cohort ceiling is relaxed). Also reports Phase 131 new parts.
 * Opens only own-site sitemaps; never opens an affiliate link.
 */

import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

import { projectRoot } from '../src/affiliate/AffiliateStoragePaths.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { PartNameNormalizer } from '../src/parts/PartNameNormalizer.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { MAX_WAVE7_COHORT_SIZE } from '../src/seo/PartIndexationRegistry.js';

const BASE = 'https://www.stihldecoder.nl';
const outDir = path.join(projectRoot, 'output', 'phase131');
const readJson = (rel, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(path.join(projectRoot, rel), 'utf8')); } catch { return fallback; }
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const normPn = (value) => PartNormalizer.normalizePartNumber(value);

const NON_NL_RE = /\b(?:screw|nut|bolt|washer|plate|cover|housing|holder|bracket|lever|shaft|pin|bushing|bush|sleeve|spring|seal|gasket|hose|pipe|cable|wire|switch|handle|guard|shield|plug|cap|tank|valve|pump|gear|wheel|roller|bearing|clutch|brake|bar|chain|blade|head|line|spool|clamp|hook|arm|rod|support|spacer|collar|insert|guide|rail|body|box|case|knob|grip|button|coil|fan|impeller|baffle|deflector|duct|tube|nozzle|jet|needle|float|bowl|throttle|choke(?!-as\b)|primer|bulb|boot|damper|buffer|mount|strap|harness|belt|pulley|sprocket|hub|flange|axle|tire|tyre|seat|chute|catcher|bag|auger|bit|tool|wrench|spanner|key|gauge|tester|manual|instruction|terminal|fuse|relay|battery|charger|engine|cylinder|piston|crankcase|crankshaft|flywheel|ignition|carburetor|carburettor|muffler|exhaust|starter|manifold|schraube|mutter|scheibe|deckel|gehäuse|halter|hebel|welle|stift|buchse|hülse|feder|dichtung|schlauch|schalter|griff|schutz|stecker|stopfen|ventil|pumpe|rad|kupplung|bremse|schiene|kette|messer|kopf|faden|satz|klemme|haken|stange|stütze|kasten|düse|nadel|vergaser|auspuff|zylinder|kolben|kurbelwelle|anwerfer|zündspule|zündkerze|assembly|assy)\b/i;
const GENERIC_HARDWARE_REGEX = /^(?:[a-z\-]+\s+){0,3}(?:screws?|bolts?|nuts?|washers?|rivets?|pins?|circlips?|e-clips?|snap rings?|o-rings?|grommets?|caps?|sleeves?|balls?|keys?|plugs?|clips?|clamps?|spacers?|bushings?|retaining rings?)\b|^kraagschroef$/i;
const HISTORICAL_NON_INDEXABLE_CONTROLS = new Set(['11210071001', '11270201216', '90223410980', '92143200700', '00000071043', '11171229000', '42411226600', '11280201250']);

const fetchText = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'STIHLDecoder-Phase131-SEO-Audit/1.0 (read-only)' } });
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
    return {
      part_number: part,
      catalog_name: p?.part_name || null,
      clean_name: cleanName,
      name_quality: nameQuality,
      published_model_count: fitByPart.get(part)?.pub?.size || 0,
      total_model_count: fitByPart.get(part)?.all?.size || 0,
      in_wave7: wave7Set.has(part),
      gates,
      failed_gates: failed,
      all_content_gates_pass: failed.filter((g) => g !== 'COHORT_CAPACITY_AVAILABLE').length === 0,
      indexable_in_sitemap: nlParts.has(part) || deParts.has(part)
    };
  };

  const phase130Rows = phase130NewParts.map(auditPart);
  const phase131Rows = phase131NewParts.map(auditPart);
  const tally = (rows) => {
    const failedGateCounts = {};
    const contentPassCapacityBlocked = [];
    const noPublishedModel = [];
    const generic = [];
    const unresolvedName = [];
    const nonNl = [];
    const notInCatalog = [];
    const inWave7 = [];
    for (const row of rows) {
      for (const gate of row.failed_gates) failedGateCounts[gate] = (failedGateCounts[gate] || 0) + 1;
      if (!row.gates.PUBLISHED_MODEL_FITMENT) noPublishedModel.push(row.part_number);
      if (!row.gates.NOT_GENERIC_HARDWARE_OR_CONTROL) generic.push(row.part_number);
      if (!row.gates.NAME_RESOLVED_AND_ENCODING_OK) unresolvedName.push(row.part_number);
      if (!row.gates.PURE_DUTCH_NON_NL_CLEAN) nonNl.push(row.part_number);
      if (!row.gates.IN_CATALOG) notInCatalog.push(row.part_number);
      if (row.in_wave7) inWave7.push(row.part_number);
      if (row.all_content_gates_pass && !row.gates.COHORT_CAPACITY_AVAILABLE) contentPassCapacityBlocked.push(row.part_number);
    }
    return {
      total: rows.length,
      in_nl_sitemap: rows.filter((r) => nlParts.has(r.part_number)).length,
      in_de_sitemap: rows.filter((r) => deParts.has(r.part_number)).length,
      in_neither_sitemap: rows.filter((r) => !nlParts.has(r.part_number) && !deParts.has(r.part_number)).length,
      failed_gate_counts: failedGateCounts,
      content_gates_all_pass_but_capacity_blocked: contentPassCapacityBlocked.length,
      content_gates_all_pass_but_capacity_blocked_parts: contentPassCapacityBlocked,
      missing_published_model_fitment: noPublishedModel.length,
      missing_published_model_fitment_parts: noPublishedModel,
      generic_hardware_or_control: generic.length,
      unresolved_or_fallback_name: unresolvedName.length,
      non_dutch_clean_name: nonNl.length,
      not_in_catalog: notInCatalog.length,
      already_in_wave7: inWave7.length,
      rows
    };
  };

  const output = {
    schema_version: 'phase131-seo-indexation-audit-v1',
    phase: '131',
    generated_at: new Date().toISOString(),
    affiliate_links_opened: false,
    gates_relaxed: false,
    sitemap_read_only: {
      nl: { status: nlSitemap.status, unique_parts: nlParts.size },
      de: { status: deSitemap.status, unique_parts: deParts.size }
    },
    wave7_cohort: {
      enabled_total: enabledWave7.length,
      max_cohort_size: MAX_WAVE7_COHORT_SIZE,
      capacity_remaining: capacity
    },
    phase130_new_buyable_parts: tally(phase130Rows),
    phase131_new_buyable_parts: tally(phase131Rows)
  };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'seo_indexation_audit.json'), JSON.stringify(output, null, 2) + '\n', 'utf8');
  const brief = (t) => ({
    total: t.total,
    in_nl_sitemap: t.in_nl_sitemap,
    in_de_sitemap: t.in_de_sitemap,
    in_neither_sitemap: t.in_neither_sitemap,
    failed_gate_counts: t.failed_gate_counts,
    content_pass_capacity_blocked: t.content_gates_all_pass_but_capacity_blocked
  });
  console.log(JSON.stringify({
    out: 'output/phase131/seo_indexation_audit.json',
    gates_relaxed: false,
    wave7_cohort: output.wave7_cohort,
    phase130_new_buyable_parts: brief(output.phase130_new_buyable_parts),
    phase131_new_buyable_parts: brief(output.phase131_new_buyable_parts)
  }, null, 2));
}

main().catch((error) => { console.error(error); process.exit(1); });
