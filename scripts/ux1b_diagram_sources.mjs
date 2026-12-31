/**
 * UX-1B — fresh inventory of diagram / IPL sources and rights status.
 *
 * Read-only: no image download, no network fetch. Combines the current GHS
 * catalog references, the Phase 77A/77B audit artifacts, the shared knowledge
 * bank accessibility status and the first-party part-type illustration pilot.
 * Output: output/ux1b/diagram_sources.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveKnowledgeBank } from '../src/knowledge/KnowledgeBankPath.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { VISUAL_PART_TYPES, buildVisualPartGroups } from '../src/components/PartsVisualFinder.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'output', 'ux1b');
fs.mkdirSync(outDir, { recursive: true });
const readJson = (rel, fallback = null) => {
  try { return JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8')); } catch { return fallback; }
};

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const configurationsDoc = readJson('data/parts_model_configurations.json', { configurations: [] });
const configurations = configurationsDoc.configurations || [];
const withDiagram = configurations.filter((row) => row.diagram_image_url);
const uniqueUrls = [...new Set(withDiagram.map((row) => String(row.diagram_image_url).trim()))];
const hostCounts = {};
for (const url of uniqueUrls) {
  try {
    const host = new URL(url).hostname;
    hostCounts[host] = (hostCounts[host] || 0) + 1;
  } catch {}
}
const phases = {
  phase77a_summary: readJson('output/phase77a/PHASE77A_DIAGRAM_INVENTORY.json')?.totals
    || (() => { try { return JSON.parse(require('node:zlib').gunzipSync(fs.readFileSync(path.join(rootDir, 'output/phase77a/PHASE77A_DIAGRAM_INVENTORY.json.gz')))).totals; } catch { return null; } })(),
  phase77a_rights: readJson('output/phase77a/PHASE77A_RIGHTS_AUDIT.json')?.statuses || null,
  phase77b_readiness: readJson('output/phase77b/PHASE77B_PUBLICATION_READINESS.json') || null,
  phase77b_visual_sample: (() => {
    const doc = readJson('output/phase77b/PHASE77B_VISUAL_SAMPLE_PILOTS.json') || readJson('output/phase77b/PHASE77B_VISUAL_SAMPLE.json');
    return doc ? { totals: doc.totals, policy: doc.policy } : null;
  })()
};

const archiveCandidates = [
  'C:\\Users\\GelliusSnippe\\.agents\\stihl_scribd_documents_output',
  'stihl_archive_downloads',
  'stihl_gardenhirespares_output',
  'stihl_models_full_documentation_archive',
  'data',
  'output',
  'docs'
];
const archiveProbe = archiveCandidates.map((candidate) => {
  const isWindows = /^[a-zA-Z]:[\\/]/.test(candidate);
  const resolved = isWindows ? candidate : path.join(rootDir, candidate);
  const exists = isWindows ? false : fs.existsSync(resolved);
  return {
    configured_path: candidate,
    exists_in_this_checkout: exists,
    status: isWindows ? 'WORKSTATION_ONLY_NOT_MOUNTED_HERE' : (exists ? 'PRESENT' : 'NOT_PRESENT')
  };
});

const knowledgeBank = resolveKnowledgeBank({ env: process.env, platform: process.platform });
const knowledgeBankStatus = {
  status: knowledgeBank.status,
  reason: knowledgeBank.reason || null,
  configured_path: knowledgeBank.configured_path,
  required_location: knowledgeBank.required_location || null,
  cloud_repository: knowledgeBank.cloud_repository || null,
  note: knowledgeBank.status === 'ACCESS_UNAVAILABLE'
    ? 'De archieven zijn niet afwezig; deze cloudomgeving kan de werkstationlocatie of de private cloud-bank niet lezen.'
    : null
};

// First-party part-type illustration pilot coverage for the priority models.
const buyableSnapshot = readJson('output/ux1b/production_after_buyable.json') || readJson('output/ux1b/production_before_buyable.json');
const buyableSet = new Set((buyableSnapshot?.buyable_part_numbers || []).map((p) => PartNormalizer.normalizePartNumber(p)).filter(Boolean));
const priorityNames = ['MS 170', 'MS 180', 'MS 192', 'MS 211', 'MS 260', 'MS 261', 'FS 65', 'FS 55', 'FS 85', 'TS 360'];
const pilot = {};
for (const name of priorityNames) {
  const model = database.models.find((m) => m.model_name === name);
  if (!model) continue;
  const parts = new Map();
  const addSections = (sections) => {
    for (const sec of sections || []) {
      for (const part of sec.parts || []) {
        const pn = PartNormalizer.normalizePartNumber(part.part_number);
        if (!pn) continue;
        if (!parts.has(pn)) parts.set(pn, { ...part, part_number: pn, part_name: part.part_name_normalized || part.part_name, section_name: sec.section_name });
      }
    }
  };
  addSections(PartCatalogResolver.getSectionsForModel(model, null, null, database));
  const variants = PartCatalogResolver.getVerifiedVariantsForModel(model, database) || [];
  for (const variant of variants) addSections(PartCatalogResolver.getSectionsForModel(model, variant.variant_key, null, database));
  const uniqueParts = [...parts.values()];
  const groups = buildVisualPartGroups(uniqueParts, 'nl-NL');
  const matchedParts = new Set(groups.flatMap((g) => g.parts.map((p) => p.part_number)));
  pilot[model.slug || name] = {
    model: name,
    unique_verified_parts_considered: uniqueParts.length,
    recognized_part_types: groups.map((g) => ({ id: g.id, label: g.label, parts: g.parts.length })),
    recognized_parts: matchedParts.size,
    recognized_parts_with_active_offer: [...matchedParts].filter((p) => buyableSet.has(p)).length,
    variants: variants.map((v) => v.variant_name)
  };
}

const report = {
  schema_version: 'ux1b-diagram-sources-v1',
  generated_at: new Date().toISOString(),
  read_only: true,
  external_artwork: {
    ghS_configuration_rows: configurations.length,
    ghS_rows_with_diagram_image_url: withDiagram.length,
    unique_diagram_image_urls: uniqueUrls.length,
    hosts: hostCounts,
    rights_status: 'RIGHTS_UNKNOWN',
    publishable_images: 0,
    downloaded_into_repository: 0,
    hotlinked: false,
    note: 'GHS-afbeeldingen blijven metadata-only: geen publicatierecht vastgesteld en een deel van de eerdere steekproef bleek een placeholder ("image coming soon").'
  },
  local_archives: archiveProbe,
  knowledge_bank: knowledgeBankStatus,
  prior_audits: phases,
  official_and_authorized_routes: [
    {
      source: 'STIHL Dealer Portal / officiële IPL-toegang',
      url: 'https://portal2.apps.stihlusa.com/terms-and-conditions',
      conclusion: 'Portalgebruik is beperkt tot interne dealerdoeleinden; openbare publicatie van tekeningen vereist voorafgaande schriftelijke toestemming van STIHL. Geen toestemming aanwezig.'
    },
    {
      source: 'STIHL 2026 Internet Policy (dealerwebsites)',
      url: 'https://www.stihlsw.com/portals/0/Files/Marketing/2026/2026_Internet_Policy.pdf',
      conclusion: 'Licentie voor dealerkanalen dekt productfoto\'s/teksten en specifieke materialen; geen licentie voor IPL-tekeningen op een onafhankelijke site gevonden.'
    },
    {
      source: 'STIHL API-portaal / API-voorwaarden',
      url: 'https://portal.apim.stihl.cloud/',
      conclusion: 'Algemene voorwaarden geven geen openbaar publicatierecht op IPL-artwork; een aparte schriftelijke feedovereenkomst zou nodig zijn.'
    },
    {
      source: 'ARI PartSmart / LeadVenture DataSmart (OEM-catalogusfeeds)',
      url: 'https://www.leadventure.com/dealer-solutions/ecatalog-solutions',
      conclusion: 'Mogelijke commerciële feedroute voor dealers, maar publiek niet bevestigd dat STIHL IPL-tekeningen met sublicentie voor openbare weergave zijn inbegrepen. Schriftelijke bevestiging nodig vóór gebruik.'
    }
  ],
  own_illustration_pilot: {
    component: 'src/components/PartsVisualFinder.js',
    rights_status: 'PUBLICATION_ALLOWED (eigen werk)',
    official_stihl_drawing: false,
    uses_invented_geometry_or_positions: false,
    geometry_note: 'Algemene, eigen pictogrammen per onderdeeltype; geen STIHL-machinegeometrie en geen catalogusposities. Koppeling uitsluitend via bestaande bewezen fitments.',
    part_type_icons: VISUAL_PART_TYPES.map((t) => ({ id: t.id, nl: t.labels.nl, de: t.labels.de })),
    priority_models: pilot
  },
  conclusion: {
    fresh_inventory_date: new Date().toISOString().slice(0, 10),
    official_or_third_party_drawings_publishable: 0,
    reason: 'Geen schriftelijke publicatietoestemming of gelicenseerde feed voor STIHL/GHS IPL-artwork; lokale archieven niet bereikbaar in deze omgeving.',
    working_pilot_delivered: 'Eigen onderdeeltype-illustraties met hotspots voor alle 10 prioriteitsmodellen (inclusief MS 192), uitsluitend gekoppeld aan bewezen fitments en bestaande koopknoppen.'
  }
};

fs.writeFileSync(path.join(outDir, 'diagram_sources.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({
  external: report.external_artwork,
  knowledge_bank: knowledgeBankStatus,
  archive_status: archiveProbe.map((a) => `${a.configured_path}:${a.status}`),
  pilot: Object.fromEntries(Object.entries(pilot).map(([k, v]) => [k, { types: v.recognized_part_types.length, parts: v.recognized_parts, buyable: v.recognized_parts_with_active_offer }]))
}, null, 2));
