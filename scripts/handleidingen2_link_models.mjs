/**
 * Fase HANDLEIDINGEN-2: safely link official STIHL manual records that still
 * had no model page to existing canonical model pages.
 *
 * Only formatting/generation codes that do not change the model are accepted:
 *  - a 4-digit STIHL series code that matches the canonical model series (or
 *    where the official title names exactly the canonical model);
 *  - the generation-zero suffix ".0" on a model line that has no other
 *    generation in the source CSV.
 * Variant suffixes (C-BE, C-E, T, R, ...), other generations (.1, .2, ...)
 * and fuzzy/alias matches are never linked. No new model pages are published.
 *
 * Reads: data/official_manuals_registry.json, data/stihl_database.json
 * Writes: data/official_manuals_registry.json, src/data/officialManualsRegistry.js,
 *         data/official_manual_model_links_report.json
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const REGISTRY_PATH = path.join(ROOT, 'data/official_manuals_registry.json');
const DB_PATH = path.join(ROOT, 'data/stihl_database.json');
const OUT_REGISTRY_JS = path.join(ROOT, 'src/data/officialManualsRegistry.js');
const OUT_REPORT = path.join(ROOT, 'data/official_manual_model_links_report.json');

const normName = (value) => String(value || '').toUpperCase().replace(/^STIHL\s+/, '').replace(/\s+/g, ' ').trim();
const keyOf = (value) => normName(value).replace(/[^A-Z0-9]+/g, '');

const registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
const dbByKey = new Map((db.models || []).map((model) => [keyOf(model.model_name), model]));

const CATEGORY_RULES = [
  { csv: /^Kettingzagen/i, db: /kettingzaag/i },
  { csv: /^Bosmaaiers/i, db: /bosmaaier|trimmer|kantenmaaier/i },
  { csv: /^Heggensnoeiers/i, db: /heggenschaar|hoogsnoeier|snoeizaag/i },
  { csv: /^Bladblazers/i, db: /bladblazer|bladzuiger/i },
  { csv: /^Afkortzagen/i, db: /doorslijper|betonzaag/i },
  { csv: /^Grondboren/i, db: /grondboor/i }
];

function categoryCompatible(csvCategory, dbCategory) {
  return CATEGORY_RULES.some((rule) => rule.csv.test(csvCategory) && rule.db.test(dbCategory || ''));
}

function titleBase(title) {
  return String(title || '').replace(/^STIHL\s+/i, '').trim();
}

// Index of generation suffixes per model base in the source CSV.
const generationIndex = new Map();
for (const machine of Object.values(registry.machines)) {
  const match = String(machine.model_name).match(/^([A-Za-z]+\s*\d+)\.(\d+)(\s.*)?$/);
  if (!match) continue;
  const baseKey = keyOf(`${match[1]}${match[3] || ''}`);
  if (!generationIndex.has(baseKey)) generationIndex.set(baseKey, new Set());
  generationIndex.get(baseKey).add(match[2]);
}

function classifyMachine(machine) {
  const raw = String(machine.model_name).replace(/^STIHL\s+/i, '').trim();
  const links = machine.links || [];
  const titles = links.map((link) => titleBase(link.title));

  // Rule 1: series code in parentheses or as trailing 4-digit token.
  let stripped = raw.replace(/\s*\((\d{4})\)\s*$/, ' $1').trim();
  let seriesCode = null;
  const parenSeries = raw.match(/^(.*\S)\s*\((\d{4})\)$/);
  if (parenSeries) {
    stripped = parenSeries[1].trim();
    seriesCode = parenSeries[2];
  } else {
    const plainSeries = stripped.match(/^(.*\S)\s+(\d{4})$/);
    if (plainSeries) {
      const candidate = dbByKey.get(keyOf(plainSeries[1]));
      if (candidate) {
        stripped = plainSeries[1].trim();
        seriesCode = plainSeries[2];
      }
    }
  }
  if (seriesCode) {
    const candidate = dbByKey.get(keyOf(stripped));
    if (!candidate) return { status: 'excluded', reason: 'NO_CANONICAL_MODEL', detail: `Geen canoniek model voor "${stripped}".` };
    if (!categoryCompatible(machine.csv_category, candidate.category)) {
      return { status: 'excluded', reason: 'CATEGORY_MISMATCH', detail: `${machine.csv_category} hoort niet bij ${candidate.category}.` };
    }
    const dbSeries = String(candidate.series_code || '');
    if (dbSeries && dbSeries !== seriesCode) {
      return { status: 'excluded', reason: 'GENERATION_MISMATCH', detail: `Seriecode ${seriesCode} wijkt af van database-serie ${dbSeries} voor ${candidate.model_name}.` };
    }
    const titleMatchesModel = titles.some((title) => keyOf(title) === keyOf(candidate.model_name));
    if (!dbSeries && !titleMatchesModel) {
      return { status: 'excluded', reason: 'SERIES_UNPROVEN', detail: 'Seriecode kan niet aan het canonieke model worden bevestigd.' };
    }
    return {
      status: 'safe',
      rule: dbSeries ? 'SERIES_CODE_MATCH' : 'SERIES_CODE_TITLE_MATCH',
      canonical: candidate,
      evidence: `Seriecode ${seriesCode}; officiële titel "${titles[0] || ''}".`
    };
  }

  // Rule 2: generation-zero suffix ".0" only when no other generation exists.
  const genMatch = raw.match(/^([A-Za-z]+\s*\d+)\.(\d+)(\s.*)?$/);
  if (genMatch) {
    if (genMatch[2] !== '0') {
      return { status: 'excluded', reason: 'GENERATION_MISMATCH', detail: `Andere generatie .${genMatch[2]} wordt niet aan de basispagina gekoppeld.` };
    }
    const baseName = `${genMatch[1]}${genMatch[3] || ''}`.replace(/\.\d+$/, '');
    const baseKey = keyOf(baseName);
    const generations = generationIndex.get(baseKey) || new Set();
    if (generations.size > 1) {
      return { status: 'excluded', reason: 'GENERATION_MISMATCH', detail: `Meerdere generaties in CSV (${[...generations].sort().join(', ')}); niet gekoppeld.` };
    }
    const candidate = dbByKey.get(baseKey);
    if (!candidate) return { status: 'excluded', reason: 'NO_CANONICAL_MODEL', detail: `Geen canoniek model voor "${baseName}".` };
    if (!categoryCompatible(machine.csv_category, candidate.category)) {
      return { status: 'excluded', reason: 'CATEGORY_MISMATCH', detail: `${machine.csv_category} hoort niet bij ${candidate.category}.` };
    }
    const baseNumber = (genMatch[1].match(/\d+$/) || [''])[0];
    const titleMentionsBase = titles.some((title) => {
      const titleKey = keyOf(title);
      return titleKey === baseKey
        || titleKey.includes(keyOf(genMatch[1]))
        || (baseNumber && new RegExp(`(?:^|[^0-9])${baseNumber}\\.0(?![0-9])`).test(title));
    });
    if (!titleMentionsBase) {
      return { status: 'excluded', reason: 'TITLE_MISMATCH', detail: 'Officiële titel noemt het canonieke model niet.' };
    }
    return {
      status: 'safe',
      rule: 'GENERATION_ZERO',
      canonical: candidate,
      evidence: `Basismodel ${candidate.model_name}; generatie .0 zonder andere generatie in CSV; titel "${titles[0] || ''}".`
    };
  }

  // No safe formatting-only match. Classify for the report.
  const isKnownType = (db.models || []).some((model) => categoryCompatible(machine.csv_category, model.category));
  if (!isKnownType) return { status: 'excluded', reason: 'TYPE_NOT_IN_MODEL_DATABASE', detail: `Categorie "${machine.csv_category}" bestaat niet in de canonieke modeldatabase.` };
  const baseNote = raw.replace(/\.\d+/g, '').replace(/\s+\([^)]*\)/g, '').replace(/\s+\d{4}$/g, '').trim();
  const baseCandidate = (db.models || []).find((model) => keyOf(baseNote) === keyOf(model.model_name) || keyOf(model.model_name).startsWith(keyOf(baseNote).slice(0, 6)));
  if (baseCandidate) {
    return { status: 'excluded', reason: 'VARIANT_OR_GENERATION_DIFFERENCE', detail: `Mogelijke basis ${baseCandidate.model_name}, maar "${machine.model_name}" is een andere uitvoering of generatie.` };
  }
  return { status: 'excluded', reason: 'NO_SAFE_CANONICAL_MATCH', detail: 'Geen exact canoniek model met dezelfde modelnaam gevonden.' };
}

const linkedAt = new Date().toISOString();
const added = [];
const excludedByReason = {};
const excluded = [];
const updatedMachines = {};

for (const [machineId, machine] of Object.entries(registry.machines)) {
  if (!machine.registry_only) continue;
  const result = classifyMachine(machine);
  if (result.status !== 'safe') {
    excludedByReason[result.reason] = (excludedByReason[result.reason] || 0) + 1;
    excluded.push({ machine_id: machineId, model_name: machine.model_name, category: machine.csv_category, reason: result.reason, detail: result.detail });
    continue;
  }
  const canonical = result.canonical;
  const slug = canonical.slug;
  if (!registry.model_pages[slug]) {
    registry.model_pages[slug] = {
      canonical_model_id: canonical.id || null,
      canonical_model_slug: slug,
      canonical_model_name: canonical.model_name,
      category_slug: canonical.category_slug || machine.category_slug || '',
      page_url: canonical.page_url || (canonical.category_slug ? `/${canonical.category_slug}/${slug}/` : null),
      source_machine_names: [],
      link_matches: [],
      links: []
    };
  }
  const page = registry.model_pages[slug];
  if (!page.link_matches) page.link_matches = [];
  page.link_matches.push({
    source_machine_name: machine.model_name,
    rule: result.rule,
    evidence: result.evidence,
    added_in_phase: 'HANDLEIDINGEN-2',
    added_at: linkedAt
  });
  for (const link of machine.links || []) {
    const key = `${link.language}|${link.url}`;
    if (!(page.links || []).some((existing) => `${existing.language}|${existing.url}` === key)) {
      page.links.push({
        ...link,
        source_model_name: machine.model_name,
        linked_in_phase: 'HANDLEIDINGEN-2'
      });
    }
  }
  page.links.sort((a, b) => String(a.language).localeCompare(String(b.language)) || String(a.url).localeCompare(String(b.url)));
  if (!(page.source_machine_names || []).includes(machine.model_name)) page.source_machine_names.push(machine.model_name);
  updatedMachines[machineId] = {
    ...machine,
    canonical_model_id: canonical.id || null,
    canonical_model_slug: slug,
    canonical_model_name: canonical.model_name,
    page_exists: true,
    page_url: canonical.page_url || (canonical.category_slug ? `/${canonical.category_slug}/${slug}/` : null),
    registry_only: false,
    linked_in_phase: 'HANDLEIDINGEN-2',
    link_rule: result.rule,
    link_evidence: result.evidence
  };
  added.push({
    machine_id: machineId,
    source_machine_name: machine.model_name,
    csv_category: machine.csv_category,
    canonical_model_slug: slug,
    canonical_model_name: canonical.model_name,
    rule: result.rule,
    evidence: result.evidence,
    links_added: (machine.links || []).length
  });
}

for (const [machineId, machine] of Object.entries(updatedMachines)) registry.machines[machineId] = machine;

registry.registry_only_machines = Object.values(registry.machines).filter((machine) => machine.registry_only);
registry.counts = {
  ...registry.counts,
  canonical_models_matched: Object.values(registry.machines).filter((machine) => machine.canonical_model_slug).length,
  unique_canonical_model_pages: Object.keys(registry.model_pages || {}).length,
  registry_only_machines: registry.registry_only_machines.length,
  phase2_links_added: added.length,
  phase1_canonical_models_matched: 237,
  phase1_registry_only_machines: 525
};
registry.generated_at = linkedAt;

const allPhase2Added = [];
for (const [slug, page] of Object.entries(registry.model_pages || {})) {
  for (const match of page.link_matches || []) {
    if (match.added_in_phase !== 'HANDLEIDINGEN-2') continue;
    const machine = Object.values(registry.machines).find((item) => item.model_name === match.source_machine_name && item.linked_in_phase === 'HANDLEIDINGEN-2') || null;
    allPhase2Added.push({
      machine_id: machine?.machine_id || null,
      source_machine_name: match.source_machine_name,
      csv_category: machine?.csv_category || null,
      canonical_model_slug: slug,
      canonical_model_name: page.canonical_model_name,
      rule: match.rule,
      evidence: match.evidence,
      links_added: (machine?.links || []).length
    });
  }
}
allPhase2Added.sort((a, b) => a.source_machine_name.localeCompare(b.source_machine_name));
registry.counts.phase2_links_added = allPhase2Added.length;
const remainingExcluded = [];
const remainingReasons = {};
for (const machine of Object.values(registry.machines).filter((item) => item.registry_only)) {
  const classification = classifyMachine(machine);
  const reason = classification.reason || 'NO_SAFE_CANONICAL_MATCH';
  remainingReasons[reason] = (remainingReasons[reason] || 0) + 1;
  remainingExcluded.push({ machine_id: machine.machine_id, model_name: machine.model_name, category: machine.csv_category, reason, detail: classification.detail || '' });
}

const report = {
  schema: 'official-stihl-manual-model-links-report-v1',
  generated_at: linkedAt,
  policy: 'Alleen bewijsbare formatterings- en generatie-0-koppelingen aan bestaande canonieke modelpagina\'s. Geen variant- of generatie-aliassen, geen nieuwe pagina\'s.',
  phase1_linked_models: 237,
  phase1_registry_only_machines: 525,
  linked_in_phase2: allPhase2Added.length,
  canonical_models_after_phase2: registry.counts.canonical_models_matched,
  registry_only_after_phase2: registry.counts.registry_only_machines,
  new_pages_published: 0,
  new_pages_decision: 'Geen nieuwe modelpagina\'s gepubliceerd: voor de resterende machines ontbreekt een voldoende technisch gedocumenteerde unieke pagina of betreft het varianten/typen buiten de canonieke modeldatabase (dunne pagina\'s zijn niet toegestaan).',
  added: allPhase2Added,
  excluded_total: remainingExcluded.length,
  excluded_by_reason: remainingReasons,
  excluded: remainingExcluded
};

fs.writeFileSync(REGISTRY_PATH, `${JSON.stringify(registry, null, 2)}\n`);
fs.writeFileSync(OUT_REPORT, `${JSON.stringify(report, null, 2)}\n`);
const js = `/**\n * Auto-generated official STIHL manuals registry (browser-safe pure data).\n * Source: STIHL_HANDLEIDINGEN.csv (Fase HANDLEIDINGEN-1; koppelingen bijgewerkt in HANDLEIDINGEN-2).\n * Generated by scripts/import_official_stihl_manuals.mjs + scripts/handleidingen2_link_models.mjs\n */\nexport const OFFICIAL_MANUALS_REGISTRY = ${JSON.stringify(registry)};\n\nexport default OFFICIAL_MANUALS_REGISTRY;\n`;
fs.writeFileSync(OUT_REGISTRY_JS, js);

console.log(JSON.stringify({
  added_total_phase2: allPhase2Added.length,
  added_this_run: added.length,
  canonical_models_after: registry.counts.canonical_models_matched,
  registry_only_after: registry.counts.registry_only_machines,
  excluded_by_reason: remainingReasons,
  added_models: allPhase2Added.map((item) => `${item.source_machine_name} -> ${item.canonical_model_name} (${item.rule})`)
}, null, 2));
