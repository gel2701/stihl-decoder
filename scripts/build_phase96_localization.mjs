#!/usr/bin/env node
/**
 * scripts/build_phase96_localization.mjs
 *
 * Wave 6 Priority Hotfix / Phase 96 Recovery:
 *   1. Audits & populates `part_name_normalized` (clean Dutch technical display names)
 *      across all 18,480 canonical parts in `data/parts_catalog.json` while keeping raw
 *      `part_name` untouched for provenance and multilingual EN/DE/NL search matching.
 *   2. Adds `part_name_de` where German glossary terminology applies (keeping /de/ separate).
 *   3. Updates `clean_name` in `data/seo/part_indexation_*.json` cohorts.
 *   4. Verifies EN/DE/NL multilingual search parity via PartCatalogResolver.
 *   5. Writes unknown remaining technical terms into `data/parts_translation_backlog.json`
 *      and full localization metrics into `output/phase96/PHASE96_LOCALIZATION.json`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNameNormalizer } from '../src/parts/PartNameNormalizer.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function writeJsonAtomic(relPath, data) {
  const fullPath = path.join(rootDir, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  const tmp = `${fullPath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, fullPath);
}

const catalogPath = path.join(rootDir, 'data', 'parts_catalog.json');
const catalogDoc = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
const partsMap = new Map();

let rawUntouched = true;
let alreadyTranslatedBefore = 0;
let cleanBeforeCount = 0;

// Inspect the previous state cleanly with exact same criteria as after-backlog
const prevCatalogNl = catalogDoc.parts.map(p => ({
  part_number: p.part_number,
  part_name: p.part_name_normalized || p.part_name
}));
const prevNonNlCheck = /\b(?:screw|nut|bolt|washer|plate|cover|housing|holder|bracket|lever|shaft|pin|bushing|bush|sleeve|spring|seal|gasket|hose|pipe|cable|wire|switch|handle|guard|shield|plug|cap|tank|valve|pump|gear|wheel|roller|bearing|clutch|brake|bar|chain|blade|head|line|spool|clamp|hook|arm|rod|support|spacer|collar|insert|guide|rail|body|box|case|knob|grip|button|coil|fan|impeller|baffle|deflector|duct|tube|nozzle|jet|needle|float|bowl|throttle|choke(?!-as\b)|primer|bulb|boot|damper|buffer|mount|strap|harness|belt|pulley|sprocket|hub|flange|axle|tire|tyre|seat|chute|catcher|bag|auger|bit|tool|wrench|spanner|key|gauge|tester|manual|instruction|terminal|fuse|relay|battery|charger|engine|cylinder|piston|crankcase|crankshaft|flywheel|ignition|carburetor|carburettor|muffler|exhaust|starter|manifold|schraube|mutter|scheibe|deckel|gehäuse|halter|hebel|welle|stift|buchse|hülse|feder|dichtung|schlauch|schalter|griff|schutz|stecker|stopfen|ventil|pumpe|rad|kupplung|bremse|schiene|kette|messer|kopf|faden|satz|klemme|haken|stange|stütze|kasten|düse|nadel|vergaser|auspuff|zylinder|kolben|kurbelwelle|anwerfer|zündspule|zündkerze|assembly|assy)\b/i;
for (const p of prevCatalogNl) {
  if (!String(p.part_name || '').includes('\uFFFD') && !prevNonNlCheck.test(String(p.part_name || ''))) {
    cleanBeforeCount++;
  }
}
let newlyTranslatedCount = 0;
let nonIdempotent = 0;
let unresolvedEncoding = 0;
let totalDutchNormalized = 0;
let unchangedBeforeAfter = 0;

for (const p of catalogDoc.parts) {
  const beforeRaw = p.part_name;
  const hadPreviousNl = Boolean(p.part_name_normalized && p.part_name_normalized !== beforeRaw);
  if (hadPreviousNl) alreadyTranslatedBefore++;

  const n1 = PartNameNormalizer.normalizeDisplayName(beforeRaw, p.part_number);
  const n2 = PartNameNormalizer.normalizeDisplayName(n1, p.part_number);
  if (n1 !== n2) nonIdempotent++;
  if (PartNameNormalizer.assessQuality(beforeRaw, p.part_number) === 'ENCODING_UNRESOLVED') {
    unresolvedEncoding++;
  } else if (n1 !== beforeRaw) {
    totalDutchNormalized++;
    if (!hadPreviousNl && p.part_name_normalized !== n1) newlyTranslatedCount++;
  } else {
    unchangedBeforeAfter++;
  }

  if (p.part_name_normalized !== n1) {
    p.part_name_normalized = n1;
  }
  const deName = PartNameNormalizer.normalizeGermanDisplayName(beforeRaw, p.part_number);
  if (deName && deName !== beforeRaw) {
    p.part_name_de = deName;
  }
  if (p.part_name !== beforeRaw) rawUntouched = false;
  partsMap.set(p.part_number, p);
}

writeJsonAtomic('data/parts_catalog.json', catalogDoc);

// 2. Update SEO cohorts
const seoFiles = [
  'data/seo/part_indexation_pilot.json',
  'data/seo/part_indexation_expansion_56a.json',
  'data/seo/part_indexation_wave2_56d.json',
  'data/seo/part_indexation_wave3_56g.json',
  'data/seo/part_indexation_wave4_56i.json'
];
const seoSummary = {};
for (const rel of seoFiles) {
  const full = path.join(rootDir, rel);
  if (!fs.existsSync(full)) continue;
  const doc = JSON.parse(fs.readFileSync(full, 'utf8'));
  const list = Array.isArray(doc.parts) ? doc.parts : (Array.isArray(doc) ? doc : []);
  let updated = 0;
  for (const entry of list) {
    const rawPart = partsMap.get(entry.part_number);
    const sourceText = rawPart?.part_name || entry.clean_name || '';
    const nlName = PartNameNormalizer.normalizeDisplayName(sourceText, entry.part_number);
    if (nlName && nlName !== entry.clean_name && PartNameNormalizer.assessQuality(sourceText, entry.part_number) !== 'ENCODING_UNRESOLVED') {
      entry.clean_name = nlName;
      updated++;
    }
  }
  if (updated > 0) writeJsonAtomic(rel, doc);
  seoSummary[rel] = { total: list.length, updated };
}

// 3. Measure remaining unknown technical terms backlog
const backlog = PartNameNormalizer.collectTranslationBacklog(catalogDoc.parts);
writeJsonAtomic('data/parts_translation_backlog.json', backlog);

// 4. Test EN/DE/NL search parity
const parityTriplets = [
  { label: 'Carburateur', nl: 'carburateur', en: 'carburetor', de: 'vergaser' },
  { label: 'Ontstekingsspoel', nl: 'ontstekingsspoel', en: 'ignition coil', de: 'zündspule' },
  { label: 'Repeteerstarter', nl: 'repeteerstarter', en: 'recoil starter', de: 'anwerfer' },
  { label: 'Koppelingstrommel', nl: 'koppelingstrommel', en: 'clutch drum', de: 'kupplungstrommel' },
  { label: 'Krukas', nl: 'krukas', en: 'crankshaft', de: 'kurbelwelle' },
  { label: 'Oliepomp', nl: 'oliepomp', en: 'oil pump', de: 'ölpumpe' },
  { label: 'Brandstoffilter', nl: 'brandstoffilter', en: 'fuel filter', de: 'kraftstofffilter' },
  { label: 'Zuigerset', nl: 'zuigerset', en: 'piston kit', de: 'kolbensatz' },
  { label: 'Luchtfilter', nl: 'luchtfilter', en: 'air filter', de: 'luftfilter' },
  { label: 'Vliegwiel', nl: 'vliegwiel', en: 'flywheel', de: 'polrad' },
  { label: 'Wormwiel', nl: 'wormwiel', en: 'worm gear', de: 'schnecke' },
  { label: 'Inlaatspruitstuk', nl: 'inlaatspruitstuk', en: 'intake manifold', de: 'ansaugstutzen' },
  { label: 'Bougie', nl: 'bougie', en: 'spark plug', de: 'zündkerze' },
  { label: 'Keerring', nl: 'keerring', en: 'oil seal', de: 'wellendichtring' },
  { label: 'Drijfstang', nl: 'drijfstang', en: 'connecting rod', de: 'pleuel' }
];
const parityResults = parityTriplets.map(t => {
  const rNl = PartCatalogResolver.searchParts(t.nl, 10).map(x => x.part_number);
  const rEn = PartCatalogResolver.searchParts(t.en, 10).map(x => x.part_number);
  const rDe = PartCatalogResolver.searchParts(t.de, 10).map(x => x.part_number);
  const overlapNlEn = rNl.filter(id => rEn.includes(id)).length;
  const overlapNlDe = rNl.filter(id => rDe.includes(id)).length;
  return { ...t, nl_count: rNl.length, en_count: rEn.length, de_count: rDe.length, overlap_nl_en: overlapNlEn, overlap_nl_de: overlapNlDe };
});

const report = {
  schema_version: 'wave6-localization-v1',
  generated_at: new Date().toISOString(),
  total_parts: catalogDoc.parts.length,
  already_translated_before: alreadyTranslatedBefore,
  newly_translated_count: newlyTranslatedCount,
  dutch_normalized_count: totalDutchNormalized,
  before_coverage_pct: Number(((alreadyTranslatedBefore / catalogDoc.parts.length) * 100).toFixed(2)),
  after_normalized_pct: Number(((totalDutchNormalized / catalogDoc.parts.length) * 100).toFixed(2)),
  clean_before_count: cleanBeforeCount,
  before_clean_dutch_terminology_pct: Number(((cleanBeforeCount / catalogDoc.parts.length) * 100).toFixed(2)),
  clean_dutch_terminology_pct: backlog.dutch_coverage_pct,
  remaining_untranslated_parts: backlog.remaining_untranslated_parts,
  distinct_remaining_terms: backlog.distinct_terms_count,
  unresolved_encoding_count: unresolvedEncoding,
  non_idempotent_count: nonIdempotent,
  raw_part_names_untouched: rawUntouched,
  seo_cohorts: seoSummary,
  parity_checks: parityResults
};

writeJsonAtomic('output/phase96/PHASE96_LOCALIZATION.json', report);
console.log(JSON.stringify({
  total_parts: report.total_parts,
  already_translated_before: report.already_translated_before,
  newly_translated_count: report.newly_translated_count,
  dutch_normalized_count: report.dutch_normalized_count,
  before_coverage_pct: report.before_coverage_pct,
  clean_dutch_terminology_pct: report.clean_dutch_terminology_pct,
  remaining_untranslated_parts: report.remaining_untranslated_parts,
  distinct_remaining_terms: report.distinct_remaining_terms,
  non_idempotent_count: report.non_idempotent_count,
  raw_part_names_untouched: report.raw_part_names_untouched,
  parity_all_nonzero: parityResults.every(p => p.nl_count > 0 && p.overlap_nl_en > 0 && p.overlap_nl_de > 0)
}, null, 2));
