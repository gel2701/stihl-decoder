#!/usr/bin/env node
/**
 * HANDLEIDINGEN-5 — reproducible, read-only production measurement.
 *
 * One consistent definition set for before/after reporting:
 *  - ACTIVE offers and unique buyable parts per marketplace come from the
 *    public production buyable snapshot.
 *  - Proven maintenance parts are the 80 unique part numbers in
 *    data/maintenance_commerce.json.
 *  - A part has a buy route for NL/DE when production's delivery_markets_by_part
 *    confirms that delivery country; this matches the production buy buttons.
 *  - Rendered maintenance buttons are counted on every maintenance model page
 *    (130 NL paths and 130 DE paths; DE pages without a published section are
 *    counted as no section, which is the DE publication gate).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const BASE = (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl').replace(/\/$/, '');
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const outPath = path.resolve(rootDir, argValue('out', 'output/handleidingen-5/production_measure.json'));
const concurrency = Math.max(1, Math.min(10, Number(argValue('concurrency', '5')) || 5));

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));
const maintenance = readJson('data/maintenance_commerce.json');
const manualsRegistry = readJson('data/official_manuals_registry.json');
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');

async function fetchText(route) {
  const started = Date.now();
  const res = await fetch(`${BASE}${route}`, {
    signal: AbortSignal.timeout(30000),
    headers: { 'User-Agent': 'STIHLDecoder-readonly-handleidingen5-measure/1.0' }
  });
  const text = await res.text();
  const finalUrl = res.url || '';
  let finalPath = '';
  try {
    finalPath = new URL(finalUrl).pathname;
  } catch { /* keep empty */ }
  return { route, status: res.status, text, final_url: finalUrl, final_path: finalPath, redirected: Boolean(finalPath && finalPath !== route), ms: Date.now() - started };
}

function extractSection(html) {
  return (html.match(/<section[^>]*data-maintenance-parts-section="true"[\s\S]*?<\/section>/) || [''])[0];
}

function analyzeSection(section) {
  if (!section) {
    return {
      section_present: false,
      locale: null,
      items: 0,
      parts: 0,
      direct_parts: 0,
      buttons: 0,
      has_details: false,
      part_numbers: [],
      direct_part_numbers: [],
      market_hosts: []
    };
  }
  const itemKeys = [...new Set([...section.matchAll(/data-maintenance-item="([^"]+)"/g)].map((m) => m[1]))];
  const partNumbers = [...section.matchAll(/data-maintenance-part="(\d+)"/g)].map((m) => m[1]);
  const directPartNumbers = [...section.matchAll(/data-maintenance-part="(\d+)"[^>]*data-direct-offer="true"/g)].map((m) => m[1]);
  const anchors = [...section.matchAll(/<a\b[^>]*rel="sponsored nofollow noopener"[^>]*>/g)].map((m) => m[0]);
  const hosts = new Set();
  for (const tag of anchors) {
    const href = (tag.match(/href="([^"]+)"/) || [])[1] || '';
    try {
      const host = new URL(href.replace(/&amp;/g, '&')).hostname.replace(/^www\./, '').toLowerCase();
      if (host) hosts.add(host);
    } catch { /* ignore malformed href */ }
  }
  return {
    section_present: true,
    locale: (section.match(/data-maintenance-locale="([^"]+)"/) || [])[1] || null,
    items: itemKeys.length,
    parts: partNumbers.length,
    direct_parts: directPartNumbers.length,
    buttons: anchors.length,
    has_details: section.includes('data-maintenance-more="true"'),
    part_numbers: partNumbers,
    direct_part_numbers: directPartNumbers,
    market_hosts: [...hosts].sort()
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

const [versionRes, snapshotRes] = await Promise.all([
  fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(20000) }),
  fetch(`${BASE}/api/database-monitor/buyable-parts.json`, { signal: AbortSignal.timeout(30000) })
]);
if (!versionRes.ok) throw new Error(`version HTTP ${versionRes.status}`);
if (!snapshotRes.ok) throw new Error(`buyable snapshot HTTP ${snapshotRes.status}`);
const version = await versionRes.json();
const snapshot = await snapshotRes.json();

// Proven maintenance part inventory.
const provenParts = new Map();
for (const [slug, model] of Object.entries(maintenance.models || {})) {
  for (const item of model.items || []) {
    for (const part of item.parts || []) {
      const pn = norm(part.part_number);
      if (!pn) continue;
      if (!provenParts.has(pn)) {
        provenParts.set(pn, {
          part_number: pn,
          part_name: part.part_name || part.part_name_de || '',
          part_name_de: part.part_name_de || '',
          models: new Set()
        });
      }
      provenParts.get(pn).models.add(slug);
    }
  }
}
const deliveryByPart = snapshot.delivery_markets_by_part || {};
const marketplacesByPart = snapshot.marketplace_by_part || {};
const buyableParts = new Set((snapshot.buyable_part_numbers || []).map(norm));

const maintenanceParts = [...provenParts.values()].map((entry) => {
  const markets = new Set((deliveryByPart[entry.part_number] || []).map((m) => String(m).toLowerCase()));
  return {
    part_number: entry.part_number,
    part_name: entry.part_name,
    part_name_de: entry.part_name_de,
    model_count: entry.models.size,
    models: [...entry.models].sort(),
    production_delivery_markets: [...markets].sort(),
    production_marketplaces: [...(marketplacesByPart[entry.part_number] || [])].sort(),
    production_buyable: buyableParts.has(entry.part_number),
    nl_active: markets.has('nl'),
    de_active: markets.has('de'),
    any_active: markets.size > 0
  };
});
const provenSummary = {
  total: maintenanceParts.length,
  nl_active: maintenanceParts.filter((p) => p.nl_active).length,
  de_active: maintenanceParts.filter((p) => p.de_active).length,
  any_active: maintenanceParts.filter((p) => p.any_active).length,
  both_active: maintenanceParts.filter((p) => p.nl_active && p.de_active).length,
  nl_only: maintenanceParts.filter((p) => p.nl_active && !p.de_active).map((p) => p.part_number),
  de_only: maintenanceParts.filter((p) => !p.nl_active && p.de_active).map((p) => p.part_number),
  no_buy_route: maintenanceParts.filter((p) => !p.any_active).map((p) => p.part_number)
};

// Rendered model pages: every NL path and every DE path for the maintenance models.
const modelRows = Object.entries(maintenance.models || {}).map(([slug, model]) => {
  const page = manualsRegistry.model_pages?.[slug];
  const nlPath = page?.page_url || `/stihl/${slug}/`;
  return {
    slug,
    model_name: model.model_name,
    category_slug: model.category_slug,
    nl_path: nlPath,
    de_path: `/de${nlPath}`
  };
});

const pages = await mapLimit(modelRows, concurrency, async (row) => {
  const [nlRes, deRes] = await Promise.all([fetchText(row.nl_path), fetchText(row.de_path)]);
  const nlAnalysis = analyzeSection(extractSection(nlRes.text));
  const deAnalysis = analyzeSection(extractSection(deRes.text));
  // A non-published DE URL can redirect to the NL page; that is not a German
  // maintenance section. Require HTTP 200, the matching locale and the right path.
  const nlEffective = nlRes.status === 200 && ['nl', 'nl-NL'].includes(nlAnalysis.locale) && !nlRes.final_path.startsWith('/de/');
  const deEffective = deRes.status === 200 && ['de', 'de-DE'].includes(deAnalysis.locale) && deRes.final_path.startsWith('/de/');
  const gate = (analysis, effective) => (effective ? analysis : {
    ...analyzeSection(''),
    locale: analysis.locale,
    raw_section_found: analysis.section_present
  });
  return {
    ...row,
    nl: {
      http_status: nlRes.status,
      final_path: nlRes.final_path,
      redirected: nlRes.redirected,
      ...gate(nlAnalysis, nlEffective)
    },
    de: {
      http_status: deRes.status,
      final_path: deRes.final_path,
      redirected: deRes.redirected,
      ...gate(deAnalysis, deEffective)
    }
  };
});

function summarizeLanguage(lang) {
  const withSection = pages.filter((p) => p[lang].section_present);
  const withButtons = withSection.filter((p) => p[lang].buttons > 0);
  const uniqueParts = new Set(withSection.flatMap((p) => p[lang].part_numbers));
  const uniqueDirectParts = new Set(withSection.flatMap((p) => p[lang].direct_part_numbers));
  const hosts = new Set(withSection.flatMap((p) => p[lang].market_hosts));
  const perModel = pages.map((p) => ({
    slug: p.slug,
    model_name: p.model_name,
    section_present: p[lang].section_present,
    parts: p[lang].parts,
    direct_parts: p[lang].direct_parts,
    buttons: p[lang].buttons,
    has_details: p[lang].has_details
  }));
  return {
    language: lang === 'nl' ? 'NL' : 'DE',
    model_paths_checked: pages.length,
    http_200: pages.filter((p) => p[lang].http_status === 200).length,
    models_with_section: withSection.length,
    redirected_to_other_locale: pages.filter((p) => p[lang].redirected).length,
    locales_seen: [...new Set(withSection.map((p) => p[lang].locale).filter(Boolean))].sort(),
    models_with_buy_button: withButtons.length,
    total_buy_buttons: withSection.reduce((sum, p) => sum + p[lang].buttons, 0),
    total_part_rows: withSection.reduce((sum, p) => sum + p[lang].parts, 0),
    total_direct_part_rows: withSection.reduce((sum, p) => sum + p[lang].direct_parts, 0),
    unique_parts_rendered: uniqueParts.size,
    unique_parts_with_direct_offer: uniqueDirectParts.size,
    direct_parts: [...uniqueDirectParts].sort(),
    market_hosts: [...hosts].sort(),
    per_model: perModel
  };
}

const nlSummary = summarizeLanguage('nl');
const deSummary = summarizeLanguage('de');
const unionDirectParts = new Set([...nlSummary.direct_parts, ...deSummary.direct_parts]);
const maintenanceWithRenderedButton = maintenanceParts.filter((p) => unionDirectParts.has(p.part_number)).length;

const output = {
  schema_version: 'handleidingen-5-production-measure-v1',
  measured_at: new Date().toISOString(),
  base_url: BASE,
  production: {
    commit: version.commit || null,
    deployed_at: version.deployed_at || null,
    environment: version.environment || null
  },
  definitions: {
    active_offer: 'Production buyable snapshot active_offers_total/amazon/ebay counts; one marketplace listing is one ACTIVE offer.',
    unique_buyable_part: 'Canonical STIHL part number with at least one production delivery market (NL and/or DE).',
    proven_maintenance_part: 'Unique part number in data/maintenance_commerce.json (published proven model-part rows).',
    maintenance_part_with_active_offer: 'Proven maintenance part with a production delivery market (NL and/or DE).',
    rendered_buy_button: 'Anchor with rel="sponsored nofollow noopener" inside the production maintenance section data-maintenance-parts-section="true".',
    rendered_direct_part: 'Unique data-maintenance-part row with data-direct-offer="true" inside the production maintenance section.',
    model_scope: 'All 130 maintenance models; NL path and /de path both checked, DE pages without a section are counted as no section.'
  },
  marketplace_active_offers: {
    total: Number(snapshot.active_offers_total ?? NaN),
    amazon: Number(snapshot.amazon_active_offers_count ?? NaN),
    ebay: Number(snapshot.ebay_active_offers_count ?? NaN),
    amazon_active_parts: Number(snapshot.amazon_active_parts_count ?? NaN),
    ebay_active_parts: Number(snapshot.ebay_active_parts_count ?? NaN),
    market_breakdown: snapshot.market_breakdown || null
  },
  buyable_parts: {
    unique_parts_count: Number(snapshot.unique_parts_count ?? NaN),
    nl_unique_parts_count: Number(snapshot.nl_unique_parts_count ?? NaN),
    de_unique_parts_count: Number(snapshot.de_unique_parts_count ?? NaN),
    both_markets_parts_count: Number(snapshot.both_markets_parts_count ?? NaN),
    nl_only_parts_count: Number(snapshot.nl_only_parts_count ?? NaN),
    de_only_parts_count: Number(snapshot.de_only_parts_count ?? NaN)
  },
  maintenance_proven_parts: {
    summary: provenSummary,
    parts: maintenanceParts
  },
  rendered_sections: {
    nl: nlSummary,
    de: deSummary,
    union_unique_direct_parts: unionDirectParts.size,
    union_direct_parts: [...unionDirectParts].sort(),
    proven_maintenance_parts_with_rendered_button: maintenanceWithRenderedButton,
    union_direct_parts_in_proven_80: [...unionDirectParts].filter((pn) => provenParts.has(norm(pn))).length
  }
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify({
  out: path.relative(rootDir, outPath),
  production: output.production,
  marketplace_active_offers: output.marketplace_active_offers,
  buyable_parts: output.buyable_parts,
  proven_maintenance: provenSummary,
  rendered: {
    nl: {
      models_with_section: nlSummary.models_with_section,
      models_with_buy_button: nlSummary.models_with_buy_button,
      total_buy_buttons: nlSummary.total_buy_buttons,
      unique_parts_with_direct_offer: nlSummary.unique_parts_with_direct_offer,
      market_hosts: nlSummary.market_hosts
    },
    de: {
      models_with_section: deSummary.models_with_section,
      models_with_buy_button: deSummary.models_with_buy_button,
      total_buy_buttons: deSummary.total_buy_buttons,
      unique_parts_with_direct_offer: deSummary.unique_parts_with_direct_offer,
      market_hosts: deSummary.market_hosts
    },
    union_unique_direct_parts: unionDirectParts.size,
    proven_maintenance_parts_with_rendered_button: maintenanceWithRenderedButton
  }
}, null, 2));
