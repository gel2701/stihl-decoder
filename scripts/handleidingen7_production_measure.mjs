#!/usr/bin/env node
/**
 * HANDLEIDINGEN-7 — reproducible production verification.
 *
 *  - baseline/after buyable snapshot comparison without loss of ACTIVE offers;
 *  - all 39 original H6 fitments individually on NL and DE exact deep links;
 *  - canonical part pages for every affected part;
 *  - at least 20 other relevant models on NL/DE (maintenance, selector, SEO);
 *  - machine passport API checks and the exact Amazon Creators API blockage;
 *  - local visibility analysis (variant/configuration-only parts and the
 *    cross-border maintenance offers that became visible).
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { validateMarketAffiliateUrl } from '../src/affiliate/MarketContext.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const BASE = (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl').replace(/\/$/, '');
const CAMPAIGN = '5339245312';
if (!process.env.EBAY_EPN_CAMPAIGN_ID) process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  const eq = args.find(a => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const outPath = path.resolve(rootDir, argValue('out', 'output/handleidingen-7/production_after.json'));
const beforePath = argValue('before', 'output/handleidingen-7/production_before.json');
const skipHtml = flag('no-html');
const concurrency = Math.max(1, Math.min(8, Number(argValue('concurrency', '5')) || 5));

const readJson = (filePath, fallback = null) => {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
};
const norm = (value) => String(value || '').replace(/[^0-9]/g, '');
const decodeHref = (value) => value
  .replace(/&amp;/g, '&')
  .replace(/&#38;/g, '&')
  .replace(/&#x26;/gi, '&');
const attrValue = (tag, name) => {
  const re = new RegExp(`(?:^|\\s)${name}=["']([^"']*)["']`);
  return (tag.match(re) || [])[1] || '';
};
const has44 = (tag) => /min-h-\[44px\]/.test(attrValue(tag, 'class'));

async function fetchText(route) {
  const res = await fetch(`${BASE}${route}`, {
    signal: AbortSignal.timeout(30000),
    headers: { 'User-Agent': 'STIHLDecoder-readonly-handleidingen7-measure/1.0' }
  });
  return { route, status: res.status, text: await res.text() };
}
async function fetchJson(route) {
  const res = await fetch(`${BASE}${route}`, {
    signal: AbortSignal.timeout(30000),
    headers: { 'User-Agent': 'STIHLDecoder-readonly-handleidingen7-measure/1.0' }
  });
  let body = null;
  try { body = await res.json(); } catch { /* keep null */ }
  return { route, status: res.status, body };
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

function directLinksForPart(html, part) {
  const partAttr = new RegExp(`data-part-number=["']${part}["']`);
  const links = [];
  for (const match of html.matchAll(/<a\b[^>]*>/g)) {
    const tag = match[0];
    if (!partAttr.test(tag)) continue;
    const href = decodeHref((tag.match(/href=["']([^"']+)["']/) || [])[1] || '');
    const offerType = (tag.match(/data-offer-type=["']([^"']+)["']/) || [])[1] || '';
    const rel = (tag.match(/rel=["']([^"']+)["']/) || [])[1] || '';
    if (offerType === 'SEARCH_LINK' || !/sponsored nofollow noopener/.test(rel)) continue;
    let host = '';
    let marketplace = (tag.match(/data-marketplace=["']([^"']+)["']/) || [])[1] || '';
    try { host = new URL(href).hostname.replace(/^www\./, '').toLowerCase(); } catch { /* ignore */ }
    if (!marketplace) marketplace = host;
    links.push({
      href,
      host,
      marketplace,
      offer_type: offerType,
      min_height_44: has44(tag),
      valid_nl: validateMarketAffiliateUrl(href, 'NL').valid,
      valid_de: validateMarketAffiliateUrl(href, 'DE').valid
    });
  }
  return links;
}

function deArticle(html, part) {
  const articles = [...html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/g)].map(m => m[0]);
  const article = articles.find(a => new RegExp(`data-de-part=["']${part}["']`).test(a));
  if (!article) return { present: false, direct: false, links: [] };
  return {
    present: true,
    direct: /data-de-has-direct-offer=["']true["']/.test(article),
    links: directLinksForPart(article, part)
  };
}

function selectorInfo(html, lang) {
  if (lang === 'de') {
    const selector = (html.match(/<section\b[^>]*data-de-variant-selector="true"[\s\S]*?<\/section>/) || [''])[0];
    const tabs = [...selector.matchAll(/<a\b[^>]*data-de-(?:base|config|variant)-tab[^>]*>/g)].map(m => m[0]);
    return {
      present: Boolean(selector),
      tabs: tabs.length,
      all_tabs_44: tabs.length > 0 && tabs.every(tag => /min-h-\[44px\]/.test(tag))
    };
  }
  const headingIdx = html.indexOf('Beschikbare Uitvoeringen & Configuraties');
  const chunk = headingIdx >= 0 ? html.slice(headingIdx, headingIdx + 5000) : '';
  const tabArea = (chunk.match(/<div class="flex flex-wrap[^"]*">[\s\S]*?<\/div>/) || [''])[0];
  const tabs = [...tabArea.matchAll(/<a\b[^>]*href="\?[^"]*"[^>]*>/g)].map(m => m[0]);
  return {
    present: tabs.length > 0,
    tabs: tabs.length,
    all_tabs_44: tabs.length > 0 && tabs.every(tag => has44(tag))
  };
}

function seoInfo(html) {
  return {
    title: /<title>[^<]+<\/title>/.test(html),
    canonical: /<link rel="canonical" href="https?:\/\/[^"]+"/.test(html),
    description: /<meta name="description" content="[^"]+"/.test(html),
    jsonld: /<script type="application\/ld\+json">/.test(html),
    hreflang_nl: /hreflang="nl-NL"/.test(html),
    hreflang_de: /hreflang="de-DE"/.test(html)
  };
}
const seoOk = (seo) => seo.title && seo.canonical && seo.description && seo.jsonld;

function summarizeSnapshot(snapshot) {
  return {
    active_offers: Number(snapshot.active_offers_total ?? NaN),
    amazon: Number(snapshot.amazon_active_offers_count ?? NaN),
    ebay: Number(snapshot.ebay_active_offers_count ?? NaN),
    unique_buyable_parts: Number(snapshot.unique_parts_count ?? NaN),
    nl_unique_parts: Number(snapshot.nl_unique_parts_count ?? NaN),
    de_unique_parts: Number(snapshot.de_unique_parts_count ?? NaN),
    both_markets_parts: Number(snapshot.both_markets_parts_count ?? NaN),
    nl_only_parts: Number(snapshot.nl_only_parts_count ?? NaN),
    de_only_parts: Number(snapshot.de_only_parts_count ?? NaN),
    generated_at: snapshot.generatedAt || null,
    snapshot_state: {
      buyable_part_numbers: snapshot.buyable_part_numbers || [],
      delivery_markets_by_part: snapshot.delivery_markets_by_part || {},
      marketplace_by_part: snapshot.marketplace_by_part || {}
    }
  };
}

const version = (await fetchJson('/api/version')).body || {};
const snapshotRes = await fetchJson('/api/database-monitor/buyable-parts.json');
if (snapshotRes.status !== 200 || !snapshotRes.body) throw new Error(`buyable snapshot HTTP ${snapshotRes.status}`);
const snapshot = snapshotRes.body;
const summary = summarizeSnapshot(snapshot);
const beforeDoc = beforePath ? readJson(path.resolve(rootDir, beforePath)) : null;

const db = new DatabaseSync(path.join(rootDir, 'data/stihl_database.db'), { readOnly: true });
const modelRows = db.prepare('SELECT id, slug, model_name, category_slug FROM models').all();
const modelBySlug = new Map(modelRows.map(m => [String(m.slug).toLowerCase(), m]));
const modelByCanonical = new Map();
for (const m of modelRows) {
  const suffix = String(m.id).replace(/^stihl_/, '').replace(/_/g, '-').toLowerCase();
  modelByCanonical.set(suffix, m);
  modelByCanonical.set(String(m.slug).toLowerCase(), m);
}
const fitmentsByPart = new Map();
for (const row of db.prepare('SELECT DISTINCT part_number, canonical_model_id FROM model_part_fitments').all()) {
  const p = norm(row.part_number);
  if (!p) continue;
  if (!fitmentsByPart.has(p)) fitmentsByPart.set(p, new Set());
  fitmentsByPart.get(p).add(row.canonical_model_id);
}
db.close();

const visibilityInventory = readJson(path.join(rootDir, 'output/handleidingen-7/visibility_inventory.json'));
const onlyVariantConfig = new Set([
  ...(visibilityInventory?.onlyVar || []),
  ...(visibilityInventory?.onlyCfg || [])
].map(norm));
const deliveryMarkets = summary.snapshot_state.delivery_markets_by_part || {};
const variantConfigStats = {
  only_variant_or_config_parts: onlyVariantConfig.size,
  only_variant_parts: (visibilityInventory?.onlyVar || []).length,
  only_config_parts: (visibilityInventory?.onlyCfg || []).length,
  nl_parts: 0,
  de_parts: 0,
  both_parts: 0,
  de_models: new Set(),
  nl_models: new Set(),
  local_ebay_offers: 0,
  local_ebay_nl_offers: 0,
  local_ebay_de_offers: 0
};
const localEbayArchive = readJson(path.join(rootDir, 'data/affiliate/ebay_offers.json'), { offers: [] });
const localOffersByPart = new Map();
for (const offer of localEbayArchive.offers || []) {
  if (String(offer.status || '').toUpperCase() !== 'ACTIVE') continue;
  const p = norm(offer.part_number);
  if (!onlyVariantConfig.has(p)) continue;
  if (!localOffersByPart.has(p)) localOffersByPart.set(p, []);
  localOffersByPart.get(p).push(offer);
}
for (const part of onlyVariantConfig) {
  const markets = (deliveryMarkets[part] || []).map(m => String(m).toLowerCase());
  const hasNl = markets.includes('nl');
  const hasDe = markets.includes('de');
  if (hasNl) variantConfigStats.nl_parts++;
  if (hasDe) variantConfigStats.de_parts++;
  if (hasNl && hasDe) variantConfigStats.both_parts++;
  for (const offer of localOffersByPart.get(part) || []) {
    variantConfigStats.local_ebay_offers++;
    if (offer.ships_to_nl === true) variantConfigStats.local_ebay_nl_offers++;
    if (offer.ships_to_de === true) variantConfigStats.local_ebay_de_offers++;
  }
  for (const mid of fitmentsByPart.get(part) || []) {
    const key = String(mid).replace(/_/g, '-').replace(/^stihl-/, '').toLowerCase();
    const m = modelByCanonical.get(key);
    if (!m) continue;
    if (hasNl) variantConfigStats.nl_models.add(m.slug);
    if (hasDe) variantConfigStats.de_models.add(m.slug);
  }
}
variantConfigStats.de_models = variantConfigStats.de_models.size;
variantConfigStats.nl_models = variantConfigStats.nl_models.size;

const H6_PAIRS = [
  ['00003503521', 'fr-131'], ['00003503521', 'fr-410'], ['00003503521', 'fr-460'], ['00003503521', 'fs-461'],
  ['00003503521', 'fs-491'], ['00003503521', 'fs-510'], ['00003503521', 'fs-560'], ['00003503521', 'fs-561'],
  ['00003503521', 'km-111'],
  ['11066403801', '015'], ['11066403801', '020'], ['11066403801', '032'], ['11066403801', '041'],
  ['11066403801', '045'], ['11066403801', '075'], ['11066403801', '076'],
  ['11251201617', '036'], ['11251201617', 'ms-360'],
  ['11371201601', 'ms-192'], ['11371201602', 'ms-192'], ['11371201605', 'ms-193'], ['11371201605', 'ms-194'],
  ['11371201606', 'ms-193'], ['11371410902', 'ms-193'], ['11371410902', 'ms-194'], ['11371410904', 'ms-193'],
  ['11461404400', 'ms-150'], ['11461404400', 'ms-151'], ['11461404402', 'ms-150'], ['11461404402', 'ms-151'],
  ['30030029421', 'ms-440'], ['30030029421', 'ms-461'], ['30030029421', 'ms-462'],
  ['30060001513', 'gs-461'], ['41481404400', 'fs-510'],
  ['42377106050', 'hs-81'], ['42377106050', 'hsa-94'],
  ['42377106055', 'hs-86'], ['42377106055', 'hs-87']
];

async function localDeepQuery(model, part) {
  const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
  const dbDoc = readJson(path.join(rootDir, 'data/stihl_database.json'));
  dbDoc.public_evidence = readJson(path.join(rootDir, 'data/public_evidence_facts.json'));
  dbDoc.verified_specifications = readJson(path.join(rootDir, 'data/verified_technical_specifications_registry.json'));
  const localModel = (dbDoc.models || []).find(m => String(m.slug || m.id || '').toLowerCase() === String(model.slug).toLowerCase());
  if (!localModel) return null;
  const hasPart = (sections) => (sections || []).some(s => (s.parts || []).some(p => norm(p.part_number) === part));
  for (const config of PartCatalogResolver.getConfigurationsForModel(localModel, dbDoc) || []) {
    if (hasPart(PartCatalogResolver.getSectionsForModel(localModel, null, config.configuration_key, dbDoc))) {
      return `?config=${encodeURIComponent(config.configuration_key)}`;
    }
  }
  for (const variant of PartCatalogResolver.getVerifiedVariantsForModel(localModel, dbDoc) || []) {
    if (hasPart(PartCatalogResolver.getSectionsForModel(localModel, variant.variant_key, null, dbDoc))) {
      return `?variant=${encodeURIComponent(variant.variant_key)}`;
    }
  }
  return null;
}

const comparison = beforeDoc?.snapshot_state ? (() => {
  const beforeState = beforeDoc.snapshot_state;
  const beforeBuyable = new Set(beforeState.buyable_part_numbers || []);
  const afterBuyable = new Set(summary.snapshot_state.buyable_part_numbers || []);
  const lostBuyable = [...beforeBuyable].filter(p => !afterBuyable.has(p));
  const lostDelivery = [];
  const lostMarketplace = [];
  for (const [part, markets] of Object.entries(beforeState.delivery_markets_by_part || {})) {
    const now = new Set((summary.snapshot_state.delivery_markets_by_part?.[part] || []).map(m => String(m).toLowerCase()));
    for (const market of markets.map(m => String(m).toLowerCase())) if (!now.has(market)) lostDelivery.push(`${part}:${market}`);
  }
  for (const [part, markets] of Object.entries(beforeState.marketplace_by_part || {})) {
    const now = new Set((summary.snapshot_state.marketplace_by_part?.[part] || []).map(m => String(m).toLowerCase()));
    for (const market of markets.map(m => String(m).toLowerCase())) if (!now.has(market)) lostMarketplace.push(`${part}:${market}`);
  }
  return {
    before_production: { commit: beforeDoc.production?.commit || null, measured_at: beforeDoc.measured_at || null },
    after_production: { commit: version.commit || null, deployed_at: version.deployed_at || null },
    totals_delta: Object.fromEntries(Object.keys(summary).filter(k => typeof summary[k] === 'number')
      .map(key => [key, summary[key] - beforeDoc.totals[key]])),
    lost_buyable_parts: lostBuyable,
    lost_delivery_markets: lostDelivery,
    lost_marketplaces: lostMarketplace
  };
})() : null;

const output = {
  schema_version: 'handleidingen-7-production-measure-v1',
  measured_at: new Date().toISOString(),
  base_url: BASE,
  production: {
    commit: version.commit || null,
    deployed_at: version.deployed_at || null,
    environment: version.environment || null,
    database: version.database || null
  },
  totals: {
    active_offers: summary.active_offers,
    amazon: summary.amazon,
    ebay: summary.ebay,
    unique_buyable_parts: summary.unique_buyable_parts,
    nl_unique_parts: summary.nl_unique_parts,
    de_unique_parts: summary.de_unique_parts,
    both_markets_parts: summary.both_markets_parts,
    nl_only_parts: summary.nl_only_parts,
    de_only_parts: summary.de_only_parts
  },
  snapshot_generated_at: summary.generated_at,
  snapshot_state: summary.snapshot_state,
  comparison,
  variant_config_visibility: variantConfigStats,
  creators_api_blockage: {
    required_env: ['AMAZON_CREATORS_CLIENT_ID', 'AMAZON_CREATORS_CLIENT_SECRET', 'AMAZON_CREATORS_CREDENTIAL_VERSION', 'AMAZON_CREATORS_PARTNER_TAG_DE'],
    missing: ['AMAZON_CREATORS_CLIENT_ID', 'AMAZON_CREATORS_CLIENT_SECRET', 'AMAZON_CREATORS_CREDENTIAL_VERSION', 'AMAZON_CREATORS_PARTNER_TAG_DE']
      .filter(name => !process.env[name]),
    candidates_preserved: true,
    new_amazon_activations: 0
  }
};

if (!skipHtml) {
  const pageCache = new Map();
  const getPage = async (route) => {
    if (!pageCache.has(route)) pageCache.set(route, await fetchText(route));
    return pageCache.get(route);
  };

  // 1. All 39 original H6 fitments individually on both NL and DE deep links.
  const fitmentChecks = [];
  for (const [part, slug] of H6_PAIRS) {
    const model = modelBySlug.get(slug.toLowerCase());
    if (!model) {
      fitmentChecks.push({ part_number: part, model_slug: slug, error: 'MODEL_NOT_FOUND' });
      continue;
    }
    const query = await localDeepQuery(model, part);
    const markets = (deliveryMarkets[part] || []).map(m => String(m).toLowerCase());
    const routes = {
      nl: `/${model.category_slug}/${model.slug}/onderdelen/${query || ''}`,
      de: `/de/${model.category_slug}/${model.slug}/ersatzteile/${query || ''}`
    };
    const nlPage = await getPage(routes.nl);
    const dePage = await getPage(routes.de);
    const nlPresent = nlPage.status === 200 && nlPage.text.includes(`/onderdeelnummer/${part}/`);
    const nlLinks = nlPresent ? directLinksForPart(nlPage.text, part) : [];
    const deState = dePage.status === 200 ? deArticle(dePage.text, part) : { present: false, direct: false, links: [] };
    const deSel = dePage.status === 200 ? selectorInfo(dePage.text, 'de') : { present: false, tabs: 0, all_tabs_44: false };
    const nlSel = nlPage.status === 200 ? selectorInfo(nlPage.text, 'nl') : { present: false, tabs: 0, all_tabs_44: false };
    const nlLinksValid = nlLinks.filter(l => l.valid_nl || l.valid_de);
    const deLinksValid = deState.links.filter(l => l.valid_de);
    const expectNl = markets.includes('nl');
    const expectDe = markets.includes('de');
    const checks = {
      query: query || null,
      nl_route: routes.nl,
      de_route: routes.de,
      nl_status: nlPage.status,
      de_status: dePage.status,
      part_present_nl: nlPresent,
      part_present_de: deState.present,
      nl_direct_links: nlLinks,
      de_direct_links: deState.links,
      nl_expected_direct: expectNl,
      de_expected_direct: expectDe,
      nl_direct_ok: !expectNl || nlLinksValid.length > 0,
      de_direct_ok: !expectDe || deLinksValid.length > 0,
      nl_selector: nlSel,
      de_selector: deSel,
      all_links_44: [...nlLinks, ...deState.links].every(l => l.min_height_44),
      all_nl_links_valid: nlLinks.every(l => l.valid_nl || l.valid_de),
      all_de_links_valid: deState.links.every(l => l.valid_de),
      seo_nl: nlPage.status === 200 ? seoInfo(nlPage.text) : null,
      seo_de: dePage.status === 200 ? seoInfo(dePage.text) : null
    };
    checks.passed = Boolean(query) && nlPage.status === 200 && dePage.status === 200
      && nlPresent && deState.present && checks.nl_direct_ok && checks.de_direct_ok
      && checks.all_nl_links_valid && checks.all_de_links_valid && checks.all_links_44
      && (deSel.tabs === 0 || deSel.all_tabs_44) && (nlSel.tabs === 0 || nlSel.all_tabs_44)
      && seoOk(checks.seo_nl || {}) && seoOk(checks.seo_de || {});
    fitmentChecks.push({ part_number: part, model_slug: slug, model_name: model.model_name, markets, ...checks });
  }

  // 2. Canonical part pages for every unique affected part.
  const uniqueParts = [...new Set(H6_PAIRS.map(([part]) => part))].sort();
  const partPageChecks = [];
  for (const part of uniqueParts) {
    const markets = (deliveryMarkets[part] || []).map(m => String(m).toLowerCase());
    const nl = await getPage(`/onderdeelnummer/${part}/`);
    const de = await getPage(`/de/ersatzteil/${part}/`);
    const nlLinks = nl.status === 200 ? directLinksForPart(nl.text, part) : [];
    const deLinks = de.status === 200 ? directLinksForPart(de.text, part) : [];
    const nlValid = nlLinks.filter(l => l.valid_nl || l.valid_de);
    const deValid = deLinks.filter(l => l.valid_de);
    const expectNl = markets.includes('nl');
    const expectDe = markets.includes('de');
    const checks = {
      part_number: part,
      markets,
      nl: { status: nl.status, links: nlLinks, seo: nl.status === 200 ? seoInfo(nl.text) : null, canonical: /<link rel="canonical" href="https?:\/\/[^"]+\/onderdeelnummer\//.test(nl.text) },
      de: { status: de.status, links: deLinks, seo: de.status === 200 ? seoInfo(de.text) : null, canonical: /<link rel="canonical" href="https?:\/\/[^"]+\/de\/ersatzteil\//.test(de.text) },
      nl_direct_ok: !expectNl || nlValid.length > 0,
      de_direct_ok: !expectDe || deValid.length > 0,
      all_links_valid: nlLinks.every(l => l.valid_nl || l.valid_de) && deLinks.every(l => l.valid_de),
      all_links_44: [...nlLinks, ...deLinks].every(l => l.min_height_44)
    };
    checks.passed = checks.nl.status === 200 && checks.de.status === 200
      && checks.nl_direct_ok && checks.de_direct_ok && checks.all_links_valid && checks.all_links_44
      && checks.nl.canonical && checks.de.canonical
      && seoOk(checks.nl.seo || {}) && seoOk(checks.de.seo || {});
    partPageChecks.push(checks);
  }

  // 3. At least 20 other relevant models: NL/DE routes, maintenance, selectors, SEO, affiliate validity.
  const otherModelSlugs = [
    'ms-170', 'ms-180', 'ms-211', 'ms-230', 'ms-250', 'ms-251', 'ms-260', 'ms-261', 'ms-271', 'ms-291',
    'ms-311', 'ms-341', 'ms-361', 'ms-391', 'ms-440', 'ms-461', 'ms-462', 'ms-650', 'ms-660', 'ms-881',
    'fs-55', 'fs-131', 'fs-240', 'fs-450', 'hs-45', 'hs-82-r', 'hta-135', 'ts-420', 'bg-86', 'sr-420'
  ];
  const otherModelChecks = [];
  for (const slug of otherModelSlugs) {
    const model = modelBySlug.get(slug);
    if (!model) {
      otherModelChecks.push({ model_slug: slug, error: 'MODEL_NOT_FOUND' });
      continue;
    }
    const nlRoute = `/${model.category_slug}/${model.slug}/onderdelen/`;
    const deRoute = `/de/${model.category_slug}/${model.slug}/ersatzteile/`;
    const nlModelRoute = `/${model.category_slug}/${model.slug}/`;
    const deModelRoute = `/de/${model.category_slug}/${model.slug}/`;
    const nl = await getPage(nlRoute);
    const de = await getPage(deRoute);
    const nlModel = await getPage(nlModelRoute);
    const deModel = await getPage(deModelRoute);
    const nlMaintenance = (nlModel.text.match(/<section[^>]*data-maintenance-parts-section="true"[\s\S]*?<\/section>/) || [''])[0];
    const deMaintenance = (deModel.text.match(/<section[^>]*data-maintenance-parts-section="true"[\s\S]*?<\/section>/) || [''])[0];
    const nlButtons = [...nlMaintenance.matchAll(/<a\b[^>]*rel="sponsored nofollow noopener"[^>]*>/g)].map(m => {
      const tag = m[0];
      const href = decodeHref((tag.match(/href=["']([^"']+)["']/) || [])[1] || '');
      return {
        href,
        valid_nl: validateMarketAffiliateUrl(href, 'NL').valid,
        valid_de: validateMarketAffiliateUrl(href, 'DE').valid,
        min_height_44: has44(tag)
      };
    });
    const deButtons = [...deMaintenance.matchAll(/<a\b[^>]*rel="sponsored nofollow noopener"[^>]*>/g)].map(m => {
      const tag = m[0];
      const href = decodeHref((tag.match(/href=["']([^"']+)["']/) || [])[1] || '');
      return {
        href,
        valid_de: validateMarketAffiliateUrl(href, 'DE').valid,
        min_height_44: has44(tag)
      };
    });
    const nlSel = nl.status === 200 ? selectorInfo(nl.text, 'nl') : { present: false, tabs: 0, all_tabs_44: false };
    const deSel = de.status === 200 ? selectorInfo(de.text, 'de') : { present: false, tabs: 0, all_tabs_44: false };
    const nlSeo = nl.status === 200 ? seoInfo(nl.text) : null;
    const deSeo = de.status === 200 ? seoInfo(de.text) : null;
    const nlMaintPresent = nlMaintenance.includes('data-maintenance-parts-section="true"');
    const deMaintPresent = deMaintenance.includes('data-maintenance-parts-section="true"');
    const maintConditionalOk = (!nlMaintPresent && !deMaintPresent)
      || (nlMaintPresent && deMaintPresent && nlButtons.length >= 1
        && nlButtons.every(b => b.valid_nl || b.valid_de) && deButtons.every(b => b.valid_de)
        && nlButtons.every(b => b.min_height_44) && deButtons.every(b => b.min_height_44));
    const check = {
      model_slug: slug,
      model_name: model.model_name,
      nl_route: nlRoute,
      de_route: deRoute,
      nl_model_route: nlModelRoute,
      de_model_route: deModelRoute,
      nl_status: nl.status,
      de_status: de.status,
      nl_model_status: nlModel.status,
      de_model_status: deModel.status,
      nl_maintenance_present: nlMaintPresent,
      de_maintenance_present: deMaintPresent,
      nl_direct_buttons: nlButtons.length,
      de_direct_buttons: deButtons.length,
      nl_buttons_valid: nlButtons.every(b => b.valid_nl || b.valid_de),
      de_buttons_valid: deButtons.every(b => b.valid_de),
      nl_buttons_44: nlButtons.every(b => b.min_height_44),
      de_buttons_44: deButtons.every(b => b.min_height_44),
      nl_selector: nlSel,
      de_selector: deSel,
      nl_no_dutch_in_de: !/amazon\.nl|ebay\.nl/.test(de.text) && !/amazon\.nl|ebay\.nl/.test(deModel.text),
      seo_nl: nlSeo,
      seo_de: deSeo,
      seo_model_nl: nlModel.status === 200 ? seoInfo(nlModel.text) : null,
      seo_model_de: deModel.status === 200 ? seoInfo(deModel.text) : null
    };
    check.passed = nl.status === 200 && de.status === 200 && nlModel.status === 200 && deModel.status === 200
      && maintConditionalOk
      && (nlSel.tabs === 0 || nlSel.all_tabs_44) && (deSel.tabs === 0 || deSel.all_tabs_44)
      && check.nl_no_dutch_in_de && seoOk(nlSeo || {}) && seoOk(deSeo || {})
      && seoOk(check.seo_model_nl || {}) && seoOk(check.seo_model_de || {});
    if (slug === 'ms-260') {
      const section = nlMaintenance;
      const start = section.indexOf('data-maintenance-part="30030006817"');
      const block = start >= 0 ? section.slice(start, section.indexOf('data-maintenance-part=', start + 20) > 0 ? section.indexOf('data-maintenance-part=', start + 20) : start + 6000) : '';
      check.ms260_30030006817 = {
        present: start >= 0,
        direct: /data-direct-offer="true"/.test(block),
        nl_cross_border_amazon_de: /https:\/\/amazon\.de\/dp\/B07M6Y35WX\?tag=srihldecode00-21/.test(decodeHref(block)),
        min_height_44: /class="[^"]*min-h-\[44px\][^"]*"/.test(block)
      };
      check.passed = check.passed && check.ms260_30030006817.present && check.ms260_30030006817.direct
        && check.ms260_30030006817.nl_cross_border_amazon_de && check.ms260_30030006817.min_height_44;
    }
    otherModelChecks.push(check);
  }

  // 4. Machine passport API checks (NL/DE) including the MS 260 guide bar.
  const passportChecks = [];
  for (const slug of ['ms-260', 'ms-170', 'hs-86', 'fr-131', 'ms-462']) {
    for (const market of ['NL', 'DE']) {
      const res = await fetchJson(`/api/passport/model-intelligence?slug=${encodeURIComponent(slug)}&market=${market}`);
      const body = res.body || {};
      const maintenance = body.maintenance || {};
      const items = Array.isArray(maintenance.items) ? maintenance.items : [];
      const offers = items.flatMap(i => (i.parts || []).flatMap(p => p.offers || []));
      const check = {
        model_slug: slug,
        market,
        status: res.status,
        success: body.success === true,
        maintenance_available: maintenance.available === true,
        maintenance_items: items.length,
        offer_count: offers.length,
        offers_valid: offers.every(o => o && o.type && !/SEARCH/.test(o.type)
          && (validateMarketAffiliateUrl(o.url, market).valid || (market === 'NL' && validateMarketAffiliateUrl(o.url, 'DE').valid)))
      };
      if (slug === 'ms-260' && market === 'NL') {
        const guide = items.find(i => (i.parts || []).some(p => norm(p.part_number) === '30030006817'));
        const part = guide?.parts?.find(p => norm(p.part_number) === '30030006817');
        check.guide_bar_30030006817 = {
          present: Boolean(part),
          direct_offer: Boolean(part?.offers?.some(o => /amazon\.de\/dp\/B07M6Y35WX\?tag=srihldecode00-21/.test(o.url || '')))
        };
      }
      check.passed = check.status === 200 && check.success
        && (check.maintenance_available ? check.offers_valid : check.offer_count === 0)
        && (!check.guide_bar_30030006817 || (check.guide_bar_30030006817.present && check.guide_bar_30030006817.direct_offer));
      passportChecks.push(check);
    }
  }

  output.verification = {
    h6_fitments: {
      total: fitmentChecks.length,
      passed: fitmentChecks.filter(c => c.passed).length,
      failed: fitmentChecks.filter(c => !c.passed),
      checks: fitmentChecks
    },
    part_pages: {
      total: partPageChecks.length,
      passed: partPageChecks.filter(c => c.passed).length,
      failed: partPageChecks.filter(c => !c.passed),
      checks: partPageChecks
    },
    other_models: {
      total: otherModelChecks.length,
      passed: otherModelChecks.filter(c => c.passed).length,
      failed: otherModelChecks.filter(c => !c.passed),
      checks: otherModelChecks
    },
    passports: {
      total: passportChecks.length,
      passed: passportChecks.filter(c => c.passed).length,
      failed: passportChecks.filter(c => !c.passed),
      checks: passportChecks
    }
  };
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify({
  out: path.relative(rootDir, outPath),
  production: output.production,
  totals: output.totals,
  comparison: comparison ? {
    totals_delta: comparison.totals_delta,
    lost_buyable_parts: comparison.lost_buyable_parts.length,
    lost_delivery_markets: comparison.lost_delivery_markets.length,
    lost_marketplaces: comparison.lost_marketplaces.length
  } : null,
  variant_config_visibility: output.variant_config_visibility,
  verification: output.verification ? Object.fromEntries(Object.entries(output.verification).map(([k, v]) => [k, { total: v.total, passed: v.passed, failed: v.failed.length }])) : null
}, null, 2));
if (comparison && (comparison.lost_buyable_parts.length || comparison.lost_delivery_markets.length || comparison.lost_marketplaces.length)) process.exitCode = 1;
if (output.verification) {
  const failed = Object.values(output.verification).some(v => v.failed.length > 0);
  if (failed) process.exitCode = 1;
}
