/**
 * scripts/de4_production_verification.mjs
 *
 * Phase DE-4 — production verification for the German surface.
 *
 * DE-3 verified the application in a private test server. This script verifies
 * the deployed site: it fetches the real public pages, checks the German SEO
 * contract, the affiliate parameters of every German buy link, the shipping
 * evidence that a visitor sees, and the Dutch regression baseline.
 *
 * It also compares the served German offer evidence with the repository
 * datastore. When the deployment serves fewer confirmed German shipping proofs
 * than the datastore holds, the persistent production offer store is out of
 * sync; `scripts/de4_datastore_sync.mjs` repairs that store.
 *
 * Usage:
 *   node scripts/de4_production_verification.mjs [--base https://www.stihldecoder.nl]
 *                                               [--json] [--fail-on-blockers]
 *
 * Exit codes:
 *   0 every structural check passed (open launch blockers are reported),
 *   2 a structural check failed,
 *   3 `--fail-on-blockers` and a mandatory launch blocker remains.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getGermanLegalProfile, getGermanLegalBlockers } from '../src/legal/germanLegalProfile.js';
import { DE_PILOT_MODELS, getDePublishedModels, getDeModelPath, getDeModelPartsPath } from '../src/i18n/dePublication.js';
import { auditLiveSitemaps } from './check_live_sitemaps.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de4_production_verification.json');

const args = process.argv.slice(2);
const baseArgIndex = args.indexOf('--base');
const BASE_URL = String(
  baseArgIndex >= 0 ? args[baseArgIndex + 1] : (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl')
).replace(/\/+$/, '');
const failOnBlockers = args.includes('--fail-on-blockers');
const jsonOnly = args.includes('--json');

export const DE_EBAY_MKRID = '707-53477-19255-0';
export const NL_EBAY_MKRID = '1346-53482-19255-0';
export const EPN_CAMPAIGN_ID = '5339245312';
export const DE_AMAZON_TAG = 'srihldecode00-21';
export const NL_AMAZON_TAG = 'srihldecoder2-21';

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

export function decodeEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export function readTag(html, regex) {
  const match = String(html || '').match(regex);
  return match ? decodeEntities(match[1]) : null;
}

export function countMatches(text, regex) {
  const matches = String(text || '').match(regex);
  return matches ? matches.length : 0;
}

export function extractLinks(html) {
  return [...String(html || '').matchAll(/href="([^"]+)"/g)].map(match => decodeEntities(match[1]));
}

export function getCanonical(html) {
  return readTag(html, /<link rel="canonical" href="([^"]+)"/);
}

export function isNoindex(html, headers = {}) {
  const meta = readTag(html, /<meta name="robots" content="([^"]+)"/) || '';
  const header = String(headers['x-robots-tag'] || '');
  return /noindex/i.test(meta) || /noindex/i.test(header);
}

export function countAlternateLinks(html) {
  return countMatches(html, /<link rel="alternate"/g);
}

/**
 * Collect the affiliate links of a rendered German page and classify them by
 * marketplace and by the parameters that must never be mixed.
 *
 * @param {string} html
 */
export function auditGermanAffiliateLinks(html) {
  const links = extractLinks(html).filter(href => /^https:\/\/(www\.)?(ebay\.de|ebay\.nl|amazon\.de|amazon\.nl)\//.test(href));
  const audit = {
    ebayDe: 0,
    ebayNl: 0,
    amazonDe: 0,
    amazonNl: 0,
    wrongEbayerRotation: [],
    wrongCampaign: [],
    wrongAmazonTag: [],
    nlTagLeak: []
  };

  for (const href of links) {
    let url;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    if (url.hostname.endsWith('ebay.de')) {
      audit.ebayDe += 1;
      if (url.searchParams.get('mkrid') !== DE_EBAY_MKRID) audit.wrongEbayerRotation.push(href);
      if (url.searchParams.get('campid') !== EPN_CAMPAIGN_ID) audit.wrongCampaign.push(href);
    } else if (url.hostname.endsWith('ebay.nl')) {
      audit.ebayNl += 1;
    } else if (url.hostname.endsWith('amazon.de')) {
      audit.amazonDe += 1;
      if (url.searchParams.get('tag') !== DE_AMAZON_TAG) audit.wrongAmazonTag.push(href);
    } else if (url.hostname.endsWith('amazon.nl')) {
      audit.amazonNl += 1;
    }
    if (url.hostname.endsWith('ebay.de') && url.toString().includes(`tag=${NL_AMAZON_TAG}`)) {
      audit.nlTagLeak.push(href);
    }
  }

  audit.ok = audit.ebayNl === 0
    && audit.amazonNl === 0
    && audit.wrongEbayerRotation.length === 0
    && audit.wrongCampaign.length === 0
    && audit.wrongAmazonTag.length === 0
    && audit.nlTagLeak.length === 0;

  return audit;
}

export function countConfirmedShippingProofs(html) {
  return countMatches(html, /data-de-shipping-confirmed="/g);
}

export function countDirectOfferGroups(html) {
  return countMatches(html, /data-offer-group="direct"/g);
}

/**
 * Merge repository German shipping evidence into a production offer store.
 *
 * Only adds evidence for offers that the production store already lists, or
 * adds a whole German offer when it is missing. Never deletes, never rewrites
 * prices/URLs and never downgrades an existing confirmation.
 *
 * @param {{offers?: Array<Record<string, unknown>>}} source repository store
 * @param {{offers?: Array<Record<string, unknown>>}} target production store
 */
export function planGermanEvidenceSync(source, target) {
  const sourceOffers = (source.offers || []).filter(offer => offer.ships_to_de === true);
  const targetOffers = target.offers || [];
  const byKey = new Map();
  for (const offer of targetOffers) {
    byKey.set(`${offer.marketplace || ''}|${offer.item_id || ''}`, offer);
  }

  const added = [];
  const patched = [];
  const alreadyConfirmed = [];

  for (const offer of sourceOffers) {
    const key = `${offer.marketplace || ''}|${offer.item_id || ''}`;
    const existing = byKey.get(key);
    if (!existing) {
      added.push(offer);
      continue;
    }
    if (existing.ships_to_de === true) {
      alreadyConfirmed.push(key);
      continue;
    }
    patched.push({
      key,
      fields: {
        ships_to_de: true,
        shipping_status_de: offer.shipping_status_de,
        shipping_evidence_de: offer.shipping_evidence_de,
        last_shipping_verified_de: offer.last_shipping_verified_de,
        de_activation: offer.de_activation
      }
    });
  }

  return {
    sourceConfirmed: sourceOffers.length,
    targetOffers: targetOffers.length,
    targetConfirmed: targetOffers.filter(offer => offer.ships_to_de === true).length,
    added,
    patched,
    alreadyConfirmed: alreadyConfirmed.length,
    changed: added.length + patched.length
  };
}

export function applyGermanEvidenceSync(target, plan) {
  const offers = [...(target.offers || [])];
  const byKey = new Map(offers.map((offer, index) => [`${offer.marketplace || ''}|${offer.item_id || ''}`, index]));

  for (const entry of plan.patched) {
    const index = byKey.get(entry.key);
    if (index === undefined) continue;
    offers[index] = { ...offers[index], ...entry.fields };
  }

  for (const offer of plan.added) {
    offers.push(offer);
  }

  return {
    ...target,
    updated_at: new Date().toISOString(),
    metrics: {
      ...(target.metrics || {}),
      total: offers.length,
      active: offers.filter(offer => offer.status === 'ACTIVE').length,
      ships_to_de: offers.filter(offer => offer.ships_to_de === true).length
    },
    offers
  };
}

async function fetchPage(url, { timeoutMs = 30000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'STIHLDecoder-DE4-Verification/1.0 (+https://www.stihldecoder.nl)' }
    });
    const html = await response.text();
    const headers = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    return { ok: response.ok, status: response.status, url: response.url, html, headers };
  } finally {
    clearTimeout(timer);
  }
}

async function mapLimited(items, limit, worker) {
  const results = [];
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

// Category per pilot model. Kept in this audit because the pilot list carries no
// category; tests/de6_international_seo.test.js asserts that the sitemap lists every
// pilot model, so a model added without a category here fails there first.
/**
 * German paths per published model, taken from the German publication module and
 * the canonical database. A hardcoded slug→category map used to live here and
 * silently produced `/de/<category>/<slug>/` for known slugs and `null` for the
 * rest, so a new batch turned into a request for "www.stihldecoder.nlnull".
 *
 * @param {Object} database
 * @returns {Map<string, {model: string, parts: string}>}
 */
function buildGermanPaths(database) {
  const paths = new Map();
  for (const model of getDePublishedModels(database)) {
    const modelPath = getDeModelPath(model);
    const partsPath = getDeModelPartsPath(model);
    if (modelPath && partsPath) paths.set(model.slug, { model: modelPath, parts: partsPath });
  }
  return paths;
}

async function main() {
  const checks = [];
  const blockers = [];

  function record(id, ok, detail) {
    checks.push({ id, ok: Boolean(ok), detail });
  }

  const ebayStore = readJson('data/affiliate/ebay_offers.json');
  const repoOffers = Array.isArray(ebayStore.offers) ? ebayStore.offers : [];
  const repoDeConfirmed = repoOffers.filter(offer => offer.ships_to_de === true);
  const repoDeParts = new Set(repoDeConfirmed.map(offer => String(offer.part_number || '').replace(/[^0-9]/g, '')).filter(Boolean));

  const legalProfile = getGermanLegalProfile();
  const legalBlockers = getGermanLegalBlockers(legalProfile);

  const surfaces = {
    home: '/de/',
    search: '/de/modelle/',
    decoder: '/de/seriennummer/',
    legalHub: '/de/rechtliches/',
    imprint: '/de/impressum/',
    privacy: '/de/datenschutz/'
  };

  const responses = {};
  for (const [name, pathname] of Object.entries(surfaces)) {
    responses[name] = await fetchPage(`${BASE_URL}${pathname}`);
    record(`production.${name}.status`, responses[name].ok, `HTTP ${responses[name].status} voor ${pathname}`);
  }

  // After the owner opens the German indexation every public surface keeps its
  // own index contract: search results stay noindex, and only pages with a real
  // Dutch twin carry hreflang alternates. Before approval everything is noindex
  // without alternates.
  const deIndexApproved = process.env.DE_INDEX_APPROVED === 'true';
  const surfaceIndexRules = {
    home: { indexable: true, alternatesAtLeast: 2 },
    search: { indexable: false, alternatesAtLeast: 0 },
    decoder: { indexable: true, alternatesAtLeast: 0 },
    // DE-7: no hreflang on the legal hub, because the only Dutch equivalent
    // (/privacy/) answers noindex and a derived /de/privacy does not exist.
    legalHub: { indexable: true, alternatesAtLeast: 0 },
    imprint: { indexable: true, alternatesAtLeast: 0 },
    privacy: { indexable: true, alternatesAtLeast: 0 }
  };
  for (const name of ['home', 'search', 'decoder', 'legalHub', 'imprint', 'privacy']) {
    const response = responses[name];
    if (!response.ok) continue;
    record(`production.${name}.canonical`, getCanonical(response.html) === `${BASE_URL}${surfaces[name]}`,
      `canonical ${getCanonical(response.html)}`);
    const rule = surfaceIndexRules[name] || { indexable: true, alternatesAtLeast: 0 };
    const expectIndexable = deIndexApproved && rule.indexable;
    const pageNoindex = isNoindex(response.html, response.headers);
    record(`production.${name}.index_state`, expectIndexable ? !pageNoindex : pageNoindex,
      expectIndexable
        ? 'Duitse pagina is indexeerbaar na vrijgave'
        : `Duitse pagina is noindex (${deIndexApproved ? 'bewuste SEO-keuze' : 'gate gesloten'})`);
    const alternates = countAlternateLinks(response.html);
    const expectedAlternates = deIndexApproved ? rule.alternatesAtLeast : 0;
    record(`production.${name}.alternates`,
      expectedAlternates === 0 ? alternates === 0 : alternates >= expectedAlternates,
      expectedAlternates === 0
        ? `geen hreflang-alternates verwacht (gevonden: ${alternates})`
        : `${alternates} hreflang-alternates, minimaal ${expectedAlternates} verwacht`);
  }

  const sitemap = await fetchPage(`${BASE_URL}/sitemap.xml`, { timeoutMs: 45000 });
  const germanSitemap = await fetchPage(`${BASE_URL}/de/sitemap.xml`, { timeoutMs: 45000 });
  const sitemapLocCount = countMatches(sitemap.html, /<loc>/g);
  // /sitemap.xml is a sitemap index since DE-6; the German URLs live in /de/sitemap.xml.
  const sitemapDeCount = countMatches(germanSitemap.html, /https:\/\/[^<]*\/de\//g);
  record('production.sitemap.status', sitemap.ok, `HTTP ${sitemap.status}, ${sitemapLocCount} URLs`);
  record('production.sitemap.de_urls',
    deIndexApproved ? sitemapDeCount >= 24 : sitemapDeCount === 0,
    deIndexApproved
      ? `${sitemapDeCount} Duitse URL('s) in de sitemap na vrijgave`
      : `${sitemapDeCount} Duitse URL('s) in de sitemap terwijl de gate gesloten is`);

  const robots = await fetchPage(`${BASE_URL}/robots.txt`);
  record('production.robots.status', robots.ok, `HTTP ${robots.status}`);
  record('production.robots.sitemap', robots.html.includes(`${BASE_URL}/sitemap.xml`), 'robots verwijst naar de sitemap');

  // Wave 8M permanent sitemap reliability healthcheck (GET + HEAD, XML validity, Cache-Control, Googlebot UA)
  const sitemapHealth = await auditLiveSitemaps(BASE_URL, { deIndexApproved });
  for (const sCheck of sitemapHealth.checks) {
    record(`production.${sCheck.id}`, sCheck.ok, sCheck.detail);
  }

  // German pilot pages: render a model page and its parts page for every pilot.
  const germanPaths = buildGermanPaths(readJson('data/stihl_database.json') || {});
  const pilotPages = await mapLimited(DE_PILOT_MODELS, 4, async (entry) => {
    const paths = germanPaths.get(entry.slug) || null;
    if (!paths) {
      return { slug: entry.slug, model: { status: 0, reason: 'GERMAN_PATH_UNKNOWN' }, parts: { status: 0, reason: 'GERMAN_PATH_UNKNOWN' } };
    }
    const modelPathname = paths.model;
    const partsPathname = paths.parts;
    const model = await fetchPage(`${BASE_URL}${modelPathname}`);
    const parts = await fetchPage(`${BASE_URL}${partsPathname}`);
    return {
      slug: entry.slug,
      model: model.ok ? { status: model.status, canonical: getCanonical(model.html), noindex: isNoindex(model.html, model.headers), jsonLd: countMatches(model.html, /application\/ld\+json/g) } : { status: model.status },
      parts: parts.ok ? {
        status: parts.status,
        canonical: getCanonical(parts.html),
        direct: countDirectOfferGroups(parts.html),
        confirmed: countConfirmedShippingProofs(parts.html),
        unconfirmed: countMatches(parts.html, /data-de-shipping-unconfirmed="/g),
        affiliates: auditGermanAffiliateLinks(parts.html)
      } : { status: parts.status }
    };
  });

  const pilotModelFailures = pilotPages.filter(page => page.model.status !== 200 || page.parts.status !== 200);
  record('production.pilot_pages.status', pilotModelFailures.length === 0,
    `${pilotPages.length - pilotModelFailures.length}/${pilotPages.length} pilotmodelpagina's bereikbaar`);

  const canonicalDuplicates = new Set();
  let duplicateCanonical = null;
  for (const page of pilotPages) {
    if (!page.model.canonical) continue;
    if (canonicalDuplicates.has(page.model.canonical)) duplicateCanonical = page.model.canonical;
    canonicalDuplicates.add(page.model.canonical);
  }
  record('production.pilot_pages.unique_canonical', duplicateCanonical === null,
    duplicateCanonical ? `dubbele canonical ${duplicateCanonical}` : 'elke pilotpagina heeft een eigen canonical');

  const servedDirect = pilotPages.reduce((total, page) => total + (page.parts.direct || 0), 0);
  const servedConfirmed = pilotPages.reduce((total, page) => total + (page.parts.confirmed || 0), 0);
  const servedUnconfirmed = pilotPages.reduce((total, page) => total + (page.parts.unconfirmed || 0), 0);
  const affiliateFailures = pilotPages.filter(page => page.parts.affiliates && page.parts.affiliates.ok === false);
  record('production.affiliate.parameters', affiliateFailures.length === 0,
    affiliateFailures.length === 0
      ? 'eBay.de-rotatie, campagne en Amazon.de-tag kloppen op elke pilotpagina'
      : `foutieve affiliateparameters op ${affiliateFailures.map(page => page.slug).join(', ')}`);

  const datastoreInSync = repoDeConfirmed.length === 0 || servedConfirmed > 0;
  record('production.datastore.de_evidence', datastoreInSync,
    `repository: ${repoDeConfirmed.length} bevestigde DE-aanbiedingen; productie toont ${servedConfirmed} bevestigde leveringsregels op ${pilotPages.length} pilotpagina's`);
  if (!datastoreInSync) {
    blockers.push({
      id: 'production.datastore.de_evidence',
      detail: 'De productie-datastore bevat geen Duitse verzendbewijzen; de repository-datastore wel.',
      action: 'Draai op de productiehost: node scripts/de4_datastore_sync.mjs --apply (met AFFILIATE_DATA_DIR/EBAY_OFFER_STORE_PATH naar de persistente schijf).'
    });
  }

  // Dutch regression baseline.
  const nlParts = await fetchPage(`${BASE_URL}/kettingzagen/ms-260/onderdelen/`);
  record('production.nl.parts_page', nlParts.ok, `HTTP ${nlParts.status}`);
  record('production.nl.direct_offers', countDirectOfferGroups(nlParts.html) > 0,
    `${countDirectOfferGroups(nlParts.html)} directe aanbiedingsgroepen op de Nederlandse onderdelenpagina`);
  record('production.nl.affiliate_tags', countMatches(nlParts.html, new RegExp(NL_EBAY_MKRID)) > 0
    && countMatches(nlParts.html, new RegExp(`tag=${NL_AMAZON_TAG}`)) > 0,
  'Nederlandse rotatie en Amazon.nl-tag ongewijzigd');

  const mandatoryLegalBlockers = legalBlockers.filter(blocker => blocker.mandatory);
  const advisoryLegalBlockers = legalBlockers.filter(blocker => !blocker.mandatory);
  if (mandatoryLegalBlockers.length > 0) {
    blockers.push({
      id: 'legal.profile_complete',
      detail: `Ontbrekende verplichte § 5 DDG-gegevens: ${mandatoryLegalBlockers.map(blocker => blocker.env_var).join(', ')}`,
      action: 'Lever de bedrijfsgegevens aan als omgevingsvariabelen; DE_INDEX_APPROVED blijft false tot die compleet zijn.'
    });
  }
  const advisories = advisoryLegalBlockers.length > 0
    ? [{
      id: 'legal.recommended_fields',
      detail: `Aanbevolen maar niet verplicht: ${advisoryLegalBlockers.map(blocker => blocker.env_var).join(', ')}`
    }]
    : [];

  const structuralFailures = checks.filter(check => !check.ok);
  const report = {
    phase: 'DE-4',
    generated_at: new Date().toISOString(),
    base_url: BASE_URL,
    datastore: {
      de_confirmed_offers: repoDeConfirmed.length,
      de_parts_with_direct_link: repoDeParts.size,
      total_offers: repoOffers.length
    },
    production: {
      pilot_models_checked: pilotPages.length,
      confirmed_shipping_proofs_served: servedConfirmed,
      direct_offer_groups_served: servedDirect,
      unconfirmed_search_notices_served: servedUnconfirmed,
      sitemap_urls: sitemapLocCount,
      sitemap_de_urls: sitemapDeCount,
      pilot_pages: pilotPages
    },
    checks,
    blockers,
    advisories,
    summary: {
      checks_total: checks.length,
      checks_passed: checks.length - structuralFailures.length,
      structural_failures: structuralFailures.length,
      open_blockers: blockers.length,
      production_de_evidence_in_sync: datastoreInSync
    }
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`);

  if (!jsonOnly) {
    console.log('===============================================================');
    console.log(`DE-4 PRODUCTIECONTROLE — ${BASE_URL}`);
    console.log('===============================================================');
    for (const check of checks) {
      console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.id} — ${check.detail}`);
    }
    console.log('---------------------------------------------------------------');
    console.log(`Controles: ${report.summary.checks_passed}/${report.summary.checks_total} geslaagd`);
    console.log(`Repository: ${repoDeConfirmed.length} bevestigde DE-aanbiedingen op ${repoDeParts.size} onderdelen`);
    console.log(`Productie: ${servedConfirmed} bevestigde leveringsregels, ${servedDirect} directe aanbiedingsgroepen, ${servedUnconfirmed} onbevestigde zoekmeldingen`);
    for (const blocker of blockers) {
      console.log(`BLOCKER  ${blocker.id} — ${blocker.detail}`);
      console.log(`         ${blocker.action}`);
    }
    console.log(`Rapport: ${path.relative(rootDir, OUT_PATH)}`);
  }

  if (blockers.length > 0 && failOnBlockers) process.exit(3);
  process.exit(structuralFailures.length > 0 ? 2 : 0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  await main();
}
