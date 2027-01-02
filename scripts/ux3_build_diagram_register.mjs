/**
 * UX-3 — Build the diagram source & rights register (read-only research output).
 *
 * What it does:
 *  - Probes the verified external source pages for the UX-3 priority models
 *    and the current GSC priority models.
 *  - Parses the source page position table (position + OEM number) and verifies
 *    those positions against our own canonical catalog positions.
 *  - Records rights status, publication status and permission status per source.
 *  - Never downloads, copies or hotlinks a third-party drawing image.
 *
 * Output:
 *  - data/diagram_rights_register.json
 *  - output/ux3/source_verification.json
 *
 * Usage: node scripts/ux3_build_diagram_register.mjs
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'output', 'ux3');
fs.mkdirSync(outDir, { recursive: true });

const TODAY = new Date().toISOString();
const USER_AGENT = 'STIHLDecoder-Research/1.0 (+https://www.stihldecoder.nl; diagram source verification)';
const CONCURRENCY = Number(process.env.UX3_FETCH_CONCURRENCY || 8);

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));

const SOURCES = {
  keizers: {
    id: 'keizers',
    name: 'Keizers.nu',
    base_url: 'https://keizers.nu',
    country: 'NL',
    type: 'OFFICIAL_STIHL_DEALER_WEBSHOP',
    rights_holder: 'ANDREAS STIHL AG & Co. KG (tekening); Keizers.nu (webpagina)',
    publication_status: 'RIGHTS_UNKNOWN',
    reuse_decision: 'EXTERNAL_REFERENCE_ONLY',
    permission_status: 'NOT_REQUESTED',
    licence: null,
    terms_url: 'https://keizers.nu/policies/terms-of-service',
    terms_note: 'Geen expliciete licentie voor hergebruik/publicatie van tekeningen gevonden. De STIHL-tekening staat achter het zakelijke account; de assemblepagina toont positienummers en onderdeelnummers.',
    next_step: 'Schriftelijke toestemming of licentie vragen voor het tonen van de tekening op stihldecoder.nl.'
  },
  vankats: {
    id: 'vankats',
    name: 'Van Kats Machines',
    base_url: 'https://www.vankats.nl',
    country: 'NL',
    type: 'OFFICIAL_STIHL_DEALER_WEBSHOP',
    rights_holder: 'ANDREAS STIHL AG & Co. KG (tekening); Van Kats Machines (webpagina)',
    publication_status: 'PUBLICATION_RESTRICTED',
    reuse_decision: 'EXTERNAL_REFERENCE_ONLY',
    permission_status: 'NOT_REQUESTED',
    licence: null,
    terms_url: 'https://www.vankats.nl/mod/Upload01/_Files/Algemene-voorwaarden-VanKat.pdf',
    terms_note: 'Algemene voorwaarden (Koninklijke Metaalunie) artikel 3: auteursrecht op tekeningen/afbeeldingen; kopiëren of tonen aan derden zonder schriftelijke toestemming niet toegestaan.',
    next_step: 'Schriftelijke toestemming vragen voor verwijzing of licentie voor publicatie.'
  },
  diyspareparts: {
    id: 'diyspareparts',
    name: 'DIY Spare Parts (Vision Spares Ltd)',
    base_url: 'https://www.diyspareparts.com',
    country: 'UK',
    type: 'PARTS_RETAILER',
    rights_holder: 'ANDREAS STIHL AG & Co. KG (tekening); Vision Spares Ltd (webpagina)',
    publication_status: 'PUBLICATION_RESTRICTED',
    reuse_decision: 'EXTERNAL_REFERENCE_ONLY',
    permission_status: 'NOT_REQUESTED',
    licence: null,
    terms_url: 'https://www.diyspareparts.com/terms',
    terms_note: 'Terms and Conditions (18 mei 2026) artikel 2: alle IE-rechten blijven bij Vision Spares of rechthebbenden; productafbeeldingen van derden met toestemming van fabrikanten/leveranciers. Geen publicatielicentie.',
    next_step: 'Toestemming vragen aan Vision Spares Ltd (enquiries@diyspareparts.com); ARI PartStream-resellerroute (Vision Spares was eerder PartStream-partner) onderzoeken.'
  },
  lsengineers: {
    id: 'lsengineers',
    name: 'L&S Engineers',
    base_url: 'https://www.lsengineers.co.uk',
    country: 'UK',
    type: 'PARTS_RETAILER',
    rights_holder: 'ANDREAS STIHL AG & Co. KG (tekening); L&S Engineers (webpagina)',
    publication_status: 'PUBLICATION_RESTRICTED',
    reuse_decision: 'EXTERNAL_REFERENCE_ONLY',
    permission_status: 'NOT_REQUESTED',
    licence: null,
    terms_url: 'https://www.lsengineers.co.uk/terms-and-conditions',
    terms_note: 'Terms & Conditions clausule 11: geen gebruik, reproductie of distributie van inhoud zonder schriftelijke toestemming. Volledige STIHL-tekeningen alleen voor trade-accounts.',
    next_step: 'Schriftelijke toestemming of licentie vragen; trade-account biedt alleen download voor eigen gebruik.'
  },
  motoruf: {
    id: 'motoruf',
    name: 'Motoruf',
    base_url: 'https://www.motoruf.de',
    country: 'DE',
    type: 'STIHL_SERVICE_PARTNER',
    rights_holder: 'ANDREAS STIHL AG & Co. KG (tekening); Motoruf (webpagina)',
    publication_status: 'PUBLICATION_RESTRICTED',
    reuse_decision: 'EXTERNAL_REFERENCE_ONLY',
    permission_status: 'NOT_REQUESTED',
    licence: null,
    terms_url: 'https://www.motoruf.de/n/impressum.html',
    terms_note: 'Impressum: eigen publicaties auteursrechtelijk beschermd; reproductie of gebruik in andere elektronische/gedrukte publicaties zonder uitdrukkelijke toestemming verboden. MS 260-assemblepagina toont geen ingesloten tekening.',
    next_step: 'Geen directe tekeningbron op MS 260; alleen als aanvullende Duitse verwijzing na toestemming.'
  },
  ghs: {
    id: 'ghs',
    name: 'Garden Hire Spares (GHS)',
    base_url: 'https://www.gardenhirespares.co.uk',
    country: 'UK',
    type: 'PARTS_RETAILER',
    rights_holder: 'ANDREAS STIHL AG & Co. KG (tekening); GHS (webpagina)',
    publication_status: 'RIGHTS_UNKNOWN',
    reuse_decision: 'EXTERNAL_REFERENCE_ONLY_NOT_VERIFIED',
    permission_status: 'NOT_REQUESTED',
    licence: null,
    terms_url: 'https://www.gardenhirespares.co.uk/',
    terms_note: '2.377 metadata-regels met bronpagina-URL bestaan in de catalogus. De bronpagina is vanuit deze omgeving niet te verifiëren (Cloudflare 403). Geen publicatierecht vastgesteld; niets gedownload of gehotlinkt.',
    next_step: 'Toestemming vragen en pagina’s verifiëren vanuit een omgeving met toegang; daarna als externe verwijzing opnemen.'
  },
  stihl_official: {
    id: 'stihl_official',
    name: 'STIHL officiële IPL / Workshop Manager',
    base_url: 'https://www.stihl.co.uk/en/professional/digital-solutions/workshop-manager',
    country: 'DE/UK',
    type: 'OEM_OFFICIAL',
    rights_holder: 'ANDREAS STIHL AG & Co. KG',
    publication_status: 'PUBLICATION_RESTRICTED',
    reuse_decision: 'WRITTEN_PERMISSION_REQUIRED',
    permission_status: 'NOT_REQUESTED',
    licence: null,
    terms_url: 'https://www.stihl.co.uk/en/legal-info/terms-of-use',
    terms_note: 'Workshop Manager is een betaald, gelicenseerd toegangsprogramma voor professionele gebruikers/werkplaatsen; geen embed-API of publicatierecht. STIHL-voorwaarden verbieden commercieel hergebruik zonder licentie.',
    next_step: 'Schriftelijk toestemmingsverzoek indienen bij STIHL (zie docs/UX3_PERMISSION_REQUESTS.md); geen betaalde licentie afsluiten zonder goedkeuring eigenaar.'
  },
  ari_partstream: {
    id: 'ari_partstream',
    name: 'ARI PartStream / DataSmart',
    base_url: 'https://arinet.com/outdoorpower/ecatalogs/partstream-illustrated-parts-lookup/',
    country: 'US/EU',
    type: 'COMMERCIAL_CATALOG_FEED',
    rights_holder: 'OEM / ARI Network Services (per catalogus)',
    publication_status: 'PUBLICATION_RESTRICTED',
    reuse_decision: 'COMMERCIAL_LICENCE_REQUIRED',
    permission_status: 'NOT_REQUESTED',
    licence: null,
    terms_url: 'https://arinet.com/outdoorpower/ecatalogs/datasmart/',
    terms_note: 'PartStream is een dealer-weblookup; DataSmart is een maandelijkse datafeed. Publiek niet bevestigd dat STIHL IPL-tekeningen met sublicentierecht voor openbare weergave zijn inbegrepen. Geen prijzen of licentievoorwaarden publiek.',
    next_step: 'Schriftelijke bevestiging en offerte opvragen; geen betaalde licentie zonder toestemming eigenaar.'
  }
};

// UX-3 phase-1 priority models + current GSC priority models.
const KEIZERS_MODELS = [
  { modelName: 'MS 170', slug: 'ms-170', keizers: 'ms-170', group: 'PRIORITY' },
  { modelName: 'MS 180', slug: 'ms-180', keizers: 'ms-180', group: 'PRIORITY' },
  { modelName: 'MS 211', slug: 'ms-211', keizers: 'ms-211', group: 'PRIORITY' },
  { modelName: 'MS 260', slug: 'ms-260', keizers: 'ms-260', group: 'PRIORITY' },
  { modelName: 'MS 261', slug: 'ms-261', keizers: 'ms-261', group: 'PRIORITY' },
  { modelName: 'FS 55', slug: 'fs-55', keizers: 'fs-55', group: 'PRIORITY' },
  { modelName: 'FS 65', slug: 'fs-65', keizers: 'fs-65', group: 'PRIORITY' },
  { modelName: 'FS 85', slug: 'fs-85', keizers: 'fs-85', group: 'PRIORITY' },
  { modelName: 'MS 210', slug: 'ms-210', keizers: 'ms-210', group: 'GSC_PRIORITY' },
  { modelName: 'MS 440', slug: 'ms-440', keizers: 'ms-440', group: 'GSC_PRIORITY' },
  { modelName: 'MS 362', slug: 'ms-362', keizers: 'ms-362', group: 'GSC_PRIORITY' },
  { modelName: 'BR 600', slug: 'br-600', keizers: 'br-600', group: 'GSC_PRIORITY' },
  { modelName: 'MS 880', slug: 'ms-880', keizers: 'ms-880', group: 'GSC_PRIORITY' }
];

// Verified via browser-style URL read on 2027-01-02 (Cloudflare blocks scripted fetch).
const DIY_MODELS = [
  {
    modelName: 'MS 192',
    slug: 'ms-192',
    group: 'PRIORITY',
    refs: [
      {
        variant_key: 't',
        machine_group: 'MS 192 T — alle onderdeelgroepen',
        source_url: 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t',
        source_groups: [
          ['Air Filter', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/0d303d39-2d10-43eb-9771'],
          ['Chain Sprocket Cover', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/3de3c440-e2ed-494d-a208'],
          ['Cylinder with Piston', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/292abbd2-0305-4205-a48d'],
          ['Carburetor C1Q-S125 BR', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/6387941c-6664-4625-b115'],
          ['Carburetor C1Q-S134', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/3e00a0de-173b-4671-9663'],
          ['Carburetor C1Q-S135', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/bff21bc5-ad92-430a-b1e0'],
          ['Engine Housing', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/4cd9b78c-bf63-497b-a255'],
          ['Handle Housing', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/cf4f3ef7-470a-48c7-ad21'],
          ['Oil Pump', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/02a4e90e-368b-4791-8048'],
          ['Rewind Starter', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/b0f203ab-77d3-4105-9a17'],
          ['Tools', 'https://www.diyspareparts.com/parts/stihl/diagrams/ms192-t/117206f5-b999-4b05-bbe7']
        ]
      },
      {
        variant_key: 'c_e',
        machine_group: 'MS 192 — alle onderdelentekeningen',
        source_url: 'https://www.diyspareparts.com/parts/stihl/machine/ms192/',
        source_groups: []
      }
    ]
  },
  {
    modelName: 'TS 360',
    slug: 'ts-360',
    group: 'PRIORITY',
    refs: [
      {
        variant_key: null,
        machine_group: 'TS 360 — alle onderdeelgroepen',
        source_url: 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360',
        source_groups: [
          ['A-Crankcase', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/743f3886-8724-49cc-9c0c'],
          ['B-Cylinder', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/5b61e293-731f-4d65-853f'],
          ['C-Clutch', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/2e6f1ad0-249e-4673-b582'],
          ['D-Rewind starter (Pawl)', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/9f195cef-c21a-4cbc-8bda'],
          ['E-Carburetor', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/a45257ff-e6c9-4268-9007'],
          ['F-Carburetor HL-327D', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/bb5571d7-e421-4a14-b102'],
          ['G-Filter housing', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/2e171d9f-21d7-49c4-a554'],
          ['H-Handle frame', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/77de3cdc-954a-485d-a5b4'],
          ['J-Support with guard', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/ca093375-91cf-404e-9fea'],
          ['K-Water attachment', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/c30e3ef2-7dc5-433c-91c6'],
          ['L-Cutquik cart', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/ed244f18-3abd-4549-9620'],
          ['M-Stop depth wheel', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/998f4033-17a6-46bf-9f86'],
          ['N-Water tank', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/42275c7f-3889-4222-b755'],
          ['O-Pressurized water tank', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/fb5acad9-5f92-4288-8437'],
          ['P-Tools', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/a6209c0d-7158-43c1-8f30'],
          ['Q-Carburetor LA-S6A', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/602e6858-d2ca-49c3-8fb9'],
          ['R-Support with guard', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/4179b8b4-0176-4db6-b01f'],
          ['S-Water attachment', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/53deba07-a5f3-4767-8240'],
          ['T-Pressurized water tank', 'https://www.diyspareparts.com/parts/stihl/diagrams/ts360/bee216bd-9e8e-439b-ace2']
        ]
      }
    ]
  }
];

function decodeEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

function stripHtml(html) {
  return decodeEntities(String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractKeizersSections(html) {
  const found = new Map();
  const re = /<a[^>]+href=["'](?:(?:https?:\/\/keizers\.nu)?\/pages\/onderdelen\/stihl-\d+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const hrefMatch = m[0].match(/href=["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    let href = hrefMatch[1];
    if (href.startsWith('http')) {
      try { href = new URL(href).pathname; } catch { continue; }
    }
    const label = stripHtml(m[1]);
    if (!label || label.length > 95) continue;
    if (/^(STIHL|Home|Onderdelen|Zakelijk|Bekijk|Inloggen|Terug)/i.test(label)) continue;
    if (!found.has(href)) found.set(href, { path: href, label });
  }
  return [...found.values()];
}

function parseKeizersPositions(html) {
  const text = stripHtml(html);
  const pairs = [];
  const seen = new Set();
  const re = /(\d{1,2})\s*[–-]\s*([0-9]{4}[ -]?[0-9]{3}[ -]?[0-9]{4,5})/g;
  let m;
  while ((m = re.exec(text))) {
    const pos = String(Number(m[1]));
    const partNumber = m[2].replace(/[^0-9]/g, '');
    if (partNumber.length < 10 || partNumber.length > 12) continue;
    const key = `${pos}:${partNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push([pos, partNumber]);
  }
  return pairs;
}

async function fetchText(url) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html,application/xhtml+xml' },
        redirect: 'follow',
        signal: AbortSignal.timeout(25000)
      });
      const text = await res.text();
      if (res.status === 429 || res.status >= 500) {
        if (attempt === 0) { await new Promise((r) => setTimeout(r, 700)); continue; }
      }
      return { status: res.status, ok: res.ok, url: res.url || url, text };
    } catch (error) {
      if (attempt === 0) { await new Promise((r) => setTimeout(r, 500)); continue; }
      return { status: 0, ok: false, url, text: '', error: String(error?.message || error) };
    }
  }
  return { status: 0, ok: false, url, text: '', error: 'FETCH_FAILED' };
}

async function mapPool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const idx = next;
      next += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

function catalogIndexForModel(model) {
  const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database) || [];
  const byPartNumber = new Map();
  for (const section of sections) {
    for (const part of section.parts || []) {
      const pn = PartNormalizer.normalizePartNumber(part.part_number);
      if (!pn) continue;
      const pos = PartNormalizer.isMeaningfulDiagramPosition(part.diagram_position)
        ? PartNormalizer.normalizeDiagramPosition(String(part.diagram_position))
        : null;
      if (!byPartNumber.has(pn)) byPartNumber.set(pn, []);
      byPartNumber.get(pn).push({ pos, section_key: section.section_key || section.section_name, section_name: section.section_name });
    }
  }
  return { sections, byPartNumber };
}

function bindPositionsToCatalog(pairs, byPartNumber) {
  let matchedPositions = 0;
  let matchedParts = 0;
  const sectionCounts = new Map();
  for (const [pos, pn] of pairs) {
    const entries = byPartNumber.get(pn);
    if (!entries) continue;
    const posHit = entries.find((entry) => entry.pos === pos);
    if (posHit) {
      matchedPositions += 1;
      const key = posHit.section_key;
      const current = sectionCounts.get(key) || { count: 0, name: posHit.section_name };
      current.count += 1;
      sectionCounts.set(key, current);
    } else {
      matchedParts += 1;
      const key = entries[0].section_key;
      const current = sectionCounts.get(key) || { count: 0, name: entries[0].section_name };
      current.count += 0.25;
      sectionCounts.set(key, current);
    }
  }
  // matchedParts counts every catalog part hit (position match or part-only match).
  const partHitCount = pairs.filter(([, pn]) => byPartNumber.has(pn)).length;
  let catalogSectionKey = null;
  let catalogSectionName = null;
  let best = 0;
  for (const [key, entry] of sectionCounts.entries()) {
    if (entry.count > best) { best = entry.count; catalogSectionKey = key; catalogSectionName = entry.name; }
  }
  return {
    matched_positions: matchedPositions,
    matched_parts: partHitCount,
    part_hits_without_position_match: Math.max(0, partHitCount - matchedPositions),
    catalog_section_key: catalogSectionKey,
    catalog_section_name: catalogSectionName,
    position_binding: matchedPositions > 0
      ? 'VERIFIED_SOURCE_TO_CATALOG_POSITIONS'
      : (partHitCount > 0 ? 'PART_OVERLAP_ONLY' : 'SOURCE_PAGE_ONLY')
  };
}

const verificationRows = [];
const models = {};

// 1. Keizers models (verified HTTP fetch at build time)
console.log(`Fetching Keizers model pages for ${KEIZERS_MODELS.length} models...`);
const keizersModelResults = await mapPool(KEIZERS_MODELS, 4, async (entry) => {
  const model = database.models.find((m) => m.model_name === entry.modelName);
  const modelUrl = `https://keizers.nu/pages/onderdelen/stihl-${entry.keizers}`;
  const res = await fetchText(modelUrl);
  const title = res.ok ? (res.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').trim() : '';
  const sections = res.ok ? extractKeizersSections(res.text) : [];
  return { entry, model, modelUrl, res, title, sections };
});

const sectionTasks = [];
for (const item of keizersModelResults) {
  const { entry, model, modelUrl, res, title, sections } = item;
  if (!model) { console.warn(`Model missing in DB: ${entry.modelName}`); continue; }
  verificationRows.push({
    source_id: 'keizers',
    url: modelUrl,
    http_status: res.status,
    ok: res.ok,
    checked_at: TODAY,
    page_title: title.slice(0, 120),
    model: entry.modelName,
    kind: 'MODEL_INDEX',
    section_count: sections.length,
    sha256: res.ok ? crypto.createHash('sha256').update(res.text).digest('hex') : null
  });
  if (!res.ok || sections.length === 0) continue;
  models[entry.slug] = {
    canonical_model_id: model.id,
    model_name: entry.modelName,
    source_group: entry.group,
    model_index_urls: { keizers: modelUrl },
    source_refs: [],
    gsc_priority: entry.group === 'GSC_PRIORITY'
  };
  for (const section of sections) {
    sectionTasks.push({ entry, slug: entry.slug, model, modelUrl, section });
  }
}

console.log(`Fetching ${sectionTasks.length} Keizers assembly pages...`);
let doneSections = 0;
const sectionResults = await mapPool(sectionTasks, CONCURRENCY, async (task) => {
  const url = `https://keizers.nu${task.section.path}`;
  const res = await fetchText(url);
  doneSections += 1;
  if (doneSections % 25 === 0) console.log(`  ... ${doneSections}/${sectionTasks.length}`);
  return { ...task, url, res };
});

for (const result of sectionResults) {
  const { entry, slug, model, modelUrl, section, url, res } = result;
  const modelEntry = models[slug];
  if (!modelEntry) continue;
  const text = res.ok ? stripHtml(res.text) : '';
  const pairs = res.ok ? parseKeizersPositions(res.text) : [];
  const hasDrawing = /positienummer in de tekening|Tekening vergroten/i.test(text);
  const { byPartNumber } = catalogIndexForModel(model);
  const binding = bindPositionsToCatalog(pairs, byPartNumber);
  const cleanLabel = section.label.replace(/\s*[⇥→]\s*.*$/u, '').replace(/\s*\([^)]*\)\s*$/, '').trim() || section.label;
  const ref = {
    drawing_id: `keizers:${slug}:${section.path.split('/').pop()}`,
    source_id: 'keizers',
    source_name: SOURCES.keizers.name,
    rights_holder: SOURCES.keizers.rights_holder,
    model_slug: slug,
    model_name: entry.modelName,
    variant_key: null,
    machine_group: cleanLabel,
    machine_group_raw: section.label,
    source_url: url,
    source_model_page_url: modelUrl,
    publication_status: SOURCES.keizers.publication_status,
    permission_status: SOURCES.keizers.permission_status,
    licence: null,
    reuse_decision: SOURCES.keizers.reuse_decision,
    has_drawing_on_source_page: hasDrawing,
    http_status: res.status,
    verification_status: res.ok ? 'VERIFIED_HTTP_200' : `FAILED_HTTP_${res.status}`,
    verified_at: TODAY,
    source_positions: pairs,
    source_position_count: pairs.length,
    source_groups: [],
    ...binding
  };
  modelEntry.source_refs.push(ref);
  verificationRows.push({
    source_id: 'keizers',
    url,
    http_status: res.status,
    ok: res.ok,
    checked_at: TODAY,
    model: entry.modelName,
    kind: 'ASSEMBLY_PAGE',
    machine_group: cleanLabel,
    has_drawing_on_source_page: hasDrawing,
    source_position_count: pairs.length,
    matched_positions: binding.matched_positions,
    matched_parts: binding.matched_parts,
    position_binding: binding.position_binding,
    sha256: res.ok ? crypto.createHash('sha256').update(res.text).digest('hex') : null
  });
}

// 2. Curated verified DIY Spare Parts pages (verified via URL read 2027-01-02)
for (const entry of DIY_MODELS) {
  const model = database.models.find((m) => m.model_name === entry.modelName);
  if (!model) { console.warn(`Model missing in DB: ${entry.modelName}`); continue; }
  if (!models[entry.slug]) {
    models[entry.slug] = {
      canonical_model_id: model.id,
      model_name: entry.modelName,
      source_group: entry.group,
      model_index_urls: {},
      source_refs: [],
      gsc_priority: entry.group === 'GSC_PRIORITY'
    };
  }
  const modelEntry = models[entry.slug];
  const { byPartNumber } = catalogIndexForModel(model);
  for (const refData of entry.refs) {
    const binding = bindPositionsToCatalog([], byPartNumber);
    const ref = {
      drawing_id: `diyspareparts:${entry.slug}:${refData.variant_key || 'base'}`,
      source_id: 'diyspareparts',
      source_name: SOURCES.diyspareparts.name,
      rights_holder: SOURCES.diyspareparts.rights_holder,
      model_slug: entry.slug,
      model_name: entry.modelName,
      variant_key: refData.variant_key,
      machine_group: refData.machine_group,
      machine_group_raw: refData.machine_group,
      source_url: refData.source_url,
      source_model_page_url: refData.source_url,
      publication_status: SOURCES.diyspareparts.publication_status,
      permission_status: SOURCES.diyspareparts.permission_status,
      licence: null,
      reuse_decision: SOURCES.diyspareparts.reuse_decision,
      has_drawing_on_source_page: true,
      http_status: 200,
      verification_status: 'VERIFIED_WEB_READ_2027-01-02',
      verified_at: TODAY,
      source_positions: [],
      source_position_count: 0,
      source_groups: (refData.source_groups || []).map(([label, url]) => ({ label, url })),
      ...binding,
      position_binding: 'SOURCE_PAGE_ONLY'
    };
    modelEntry.source_refs.push(ref);
    verificationRows.push({
      source_id: 'diyspareparts',
      url: refData.source_url,
      http_status: 200,
      ok: true,
      checked_at: TODAY,
      model: entry.modelName,
      kind: 'DIAGRAM_INDEX',
      variant_key: refData.variant_key,
      machine_group: refData.machine_group,
      source_groups: (refData.source_groups || []).length,
      verification_method: 'WEB_PAGE_READ',
      sha256: null
    });
  }
}

// 3. Van Kats MS 260 + MS 170 section anchors (already fetched model page, recorded as secondary NL source)
const vankatsPages = [
  { slug: 'ms-260', modelName: 'MS 260', url: 'https://www.vankats.nl/parts-ms260/ms-260-benzine-kettingzaag-onderdelen.html' },
  { slug: 'ms-170', modelName: 'MS 170', url: 'https://www.vankats.nl/parts-ms170/ms-170-benzine-kettingzaag-onderdelen.html' }
];
for (const page of vankatsPages) {
  if (!models[page.slug]) continue;
  const res = await fetchText(page.url);
  verificationRows.push({
    source_id: 'vankats',
    url: page.url,
    http_status: res.status,
    ok: res.ok,
    checked_at: TODAY,
    model: page.modelName,
    kind: 'MODEL_PAGE',
    sha256: res.ok ? crypto.createHash('sha256').update(res.text).digest('hex') : null
  });
  if (!res.ok) continue;
  const anchors = [];
  const seen = new Set();
  const re = /href=["']#(tekening-[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(res.text))) {
    const label = stripHtml(m[2]);
    if (!label || seen.has(m[1])) continue;
    seen.add(m[1]);
    anchors.push({ anchor: m[1], label });
  }
  if (anchors.length === 0) continue;
  // Group all anchors on the single model page as one verified source reference with group links.
  models[page.slug].source_refs.push({
    drawing_id: `vankats:${page.slug}:0`,
    source_id: 'vankats',
    source_name: SOURCES.vankats.name,
    rights_holder: SOURCES.vankats.rights_holder,
    model_slug: page.slug,
    model_name: page.modelName,
    variant_key: null,
    machine_group: `${page.modelName} — alle onderdeelgroepen`,
    machine_group_raw: `${page.modelName}`,
    source_url: page.url,
    source_model_page_url: page.url,
    publication_status: SOURCES.vankats.publication_status,
    permission_status: SOURCES.vankats.permission_status,
    licence: null,
    reuse_decision: SOURCES.vankats.reuse_decision,
    has_drawing_on_source_page: true,
    http_status: res.status,
    verification_status: 'VERIFIED_HTTP_200',
    verified_at: TODAY,
    source_positions: [],
    source_position_count: 0,
    source_groups: anchors.map((a) => ({ label: a.label, url: `${page.url}#${a.anchor}` })),
    matched_positions: 0,
    matched_parts: 0,
    part_hits_without_position_match: 0,
    catalog_section_key: null,
    catalog_section_name: null,
    position_binding: 'SOURCE_PAGE_ONLY'
  });
}

// 4. Licensed/embeddable drawings. Empty until written permission + local asset exists.
const drawings = [];

const register = {
  schema_version: 'ux3-diagram-rights-register-v1',
  generated_at: TODAY,
  policy: {
    public_artwork_published: 0,
    images_downloaded_into_repository: 0,
    hotlinked_drawings: 0,
    rule: 'Publieke beschikbaarheid is geen publicatietoestemming. Alleen geverifieerde bronpagina’s worden gelinkt. Geen enkele tekening wordt gekopieerd, ingesloten of gehotlinkt. Een tekening wordt pas als afbeelding getoond wanneer publication_status = PUBLICATION_ALLOWED en een vastgelegde toestemming/licentie bestaat.',
    no_invented_geometry: true,
    viewer_position_rule: 'Alleen bewezen catalogusposities en vastgelegde bronposities; geen verzonnen posities of geometrie.'
  },
  sources: SOURCES,
  models,
  drawings
};

fs.writeFileSync(path.join(rootDir, 'data', 'diagram_rights_register.json'), `${JSON.stringify(register, null, 2)}\n`, 'utf8');
fs.writeFileSync(path.join(outDir, 'source_verification.json'), `${JSON.stringify({
  schema_version: 'ux3-source-verification-v1',
  generated_at: TODAY,
  total_pages_checked: verificationRows.length,
  http_ok: verificationRows.filter((r) => r.ok).length,
  by_source: verificationRows.reduce((acc, row) => {
    if (!acc[row.source_id]) acc[row.source_id] = { checked: 0, ok: 0 };
    acc[row.source_id].checked += 1;
    if (row.ok) acc[row.source_id].ok += 1;
    return acc;
  }, {}),
  rows: verificationRows
}, null, 2)}\n`, 'utf8');

const summary = Object.fromEntries(Object.entries(models).map(([slug, entry]) => [slug, {
  refs: entry.source_refs.length,
  verified_refs: entry.source_refs.filter((r) => String(r.verification_status).startsWith('VERIFIED')).length,
  source_positions: entry.source_refs.reduce((n, r) => n + r.source_position_count, 0),
  matched_positions: entry.source_refs.reduce((n, r) => n + r.matched_positions, 0),
  group: entry.source_group
}]));
console.log(JSON.stringify({
  models: Object.keys(models).length,
  pages_checked: verificationRows.length,
  pages_ok: verificationRows.filter((r) => r.ok).length,
  summary
}, null, 2));
