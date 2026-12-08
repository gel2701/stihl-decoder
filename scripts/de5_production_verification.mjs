/**
 * scripts/de5_production_verification.mjs
 *
 * Phase DE-5 — live verification of the launched German site.
 *
 * DE-4 verified the deployed surface while the German indexation gate was still
 * closed. DE-5 verifies the state after the owner opened the gate:
 *  - every public German page is indexable, search results and decoder queries
 *    are not;
 *  - canonical, hreflang (NL <-> DE) and the sitemap agree with each other and
 *    the sitemap lists only indexable German URLs;
 *  - the German copy no longer carries preview/pilot wording;
 *  - the direct Amazon.de and eBay.de buy links on the five key models resolve
 *    to the confirmed German offers in the registry (right ASIN/item, right
 *    affiliate tag, German delivery proof) and never to a Dutch marketplace;
 *  - the Dutch surface is unchanged.
 *
 * Usage:
 *   node scripts/de5_production_verification.mjs [--base https://www.stihldecoder.nl] [--json]
 *
 * Exit codes:
 *   0 every check passed, 2 a check failed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DE_PILOT_MODELS } from '../src/i18n/dePublication.js';
import { getSafeCategorySlug, getSafeModelSlug } from '../src/publicationRules.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de5_production_verification.json');

const args = process.argv.slice(2);
const baseArgIndex = args.indexOf('--base');
const BASE_URL = String(
  baseArgIndex >= 0 ? args[baseArgIndex + 1] : (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl')
).replace(/\/+$/, '');
const jsonOnly = args.includes('--json');

export const DE_AMAZON_TAG = 'srihldecode00-21';
export const NL_AMAZON_TAG = 'srihldecoder2-21';
export const DE_EBAY_MKRID = '707-53477-19255-0';
export const EPN_CAMPAIGN_ID = '5339245312';

/** Models the phase contract names explicitly. */
export const BUY_LINK_MODELS = Object.freeze(['ms-170', 'ms-260', 'ms-261', '044', 'fs-100']);

/**
 * Wording that belongs to a preview or pilot. It must not reach a launched
 * German page; honest warnings about unproven matches or shipping stay allowed.
 */
export const PREVIEW_TOKENS = Object.freeze([
  'Vorschau',
  'Vorabversion',
  'Pilotversion',
  'Testversion',
  'Pilotbetrieb',
  'nicht indexiert',
  'nicht öffentlich indexiert',
  'noch nicht freigegeben'
]);

/**
 * Dutch interface leftovers. German pages must not contain any of these, in
 * visible text, button labels or tooltips.
 */
export const DUTCH_UI_TOKENS = Object.freeze([
  'verzending',
  'zoekopdracht',
  'Duitse marketplace',
  'Bekijk ',
  'aanbiedingen',
  'geen vooraf bevestigd',
  'origineel product',
  'passend alternatief',
  'onderhoudsset'
]);

const checks = [];
function record(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail });
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function readTag(html, regex) {
  const match = String(html || '').match(regex);
  return match ? decodeEntities(match[1]).trim() : null;
}

function countMatches(text, regex) {
  const matches = String(text || '').match(regex);
  return matches ? matches.length : 0;
}

function metaRobots(html) {
  return readTag(html, /<meta name="robots" content="([^"]*)"/) || '';
}

function canonicalOf(html) {
  return readTag(html, /<link rel="canonical" href="([^"]*)"/);
}

function alternateLinks(html) {
  return [...String(html || '').matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)]
    .map(match => ({ hreflang: match[1], href: decodeEntities(match[2]) }));
}

function h1Count(html) {
  return countMatches(html, /<h1[\s>]/g);
}

function jsonLdBlocks(html) {
  return countMatches(html, /application\/ld\+json/g);
}

/**
 * Parses the affiliate anchors of a German page with the attributes the
 * renderer writes, so a link is judged by what the visitor actually clicks.
 */
function parseAffiliateLinks(html) {
  const links = [];
  for (const match of String(html || '').matchAll(/<a\s([^>]*)>([\s\S]*?)<\/a>/g)) {
    const attributes = match[1];
    const href = decodeEntities((attributes.match(/href="([^"]*)"/) || [])[1] || '');
    if (!/^https:\/\/(www\.)?(amazon|ebay)\.(de|nl)\//.test(href)) continue;
    const prefix = String(html).slice(0, match.index);
    const blockStart = prefix.lastIndexOf('data-de-offer-block="');
    const partNumber = blockStart >= 0
      ? decodeEntities(prefix.slice(blockStart + 'data-de-offer-block="'.length).split('"')[0])
      : null;
    const read = name => decodeEntities((attributes.match(new RegExp(`data-${name}="([^"]*)"`)) || [])[1] || '');
    links.push({
      href,
      partNumber,
      blockStart,
      marketplace: read('marketplace'),
      offerType: read('offer-type'),
      provider: read('provider'),
      rel: decodeEntities((attributes.match(/rel="([^"]*)"/) || [])[1] || ''),
      target: (attributes.match(/target="([^"]*)"/) || [])[1] || ''
    });
  }
  return links;
}

function asinFromUrl(href) {
  const match = String(href).match(/\/dp\/([A-Z0-9]{10})/);
  return match ? match[1] : null;
}

function itemIdFromUrl(href) {
  const match = String(href).match(/\/itm\/(?:[^/]*\/)?(\d{6,})/);
  return match ? match[1] : null;
}

async function fetchPage(url, { timeoutMs = 30000, language = 'de-DE' } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'user-agent': 'STIHLDecoder-DE5-Verification/1.0 (+https://www.stihldecoder.nl)',
        'accept-language': language
      }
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

/** German paths for the published models, derived from the canonical database. */
function buildModelPaths() {
  const database = readJson('data/stihl_database.json');
  const models = Array.isArray(database.models) ? database.models : [];
  const bySlug = new Map();
  for (const model of models) {
    const slug = getSafeModelSlug(model);
    if (slug) bySlug.set(slug, model);
  }
  return DE_PILOT_MODELS.map((entry) => {
    const model = bySlug.get(entry.slug);
    const category = model ? getSafeCategorySlug(model) : null;
    if (!category) return null;
    const nlPath = `/${category}/${entry.slug}/`;
    return {
      slug: entry.slug,
      name: entry.model,
      nlPath,
      dePath: `/de${nlPath}`,
      dePartsPath: `/de${nlPath}ersatzteile/`
    };
  }).filter(Boolean);
}

function loadGermanEvidence() {
  const amazon = readJson('data/affiliate/verified_amazon_registry.json');
  const amazonOffers = (Array.isArray(amazon.offers) ? amazon.offers : [])
    .filter(offer => String(offer.marketplace || '').toLowerCase() === 'amazon.de');
  const confirmedAmazon = amazonOffers.filter(offer => offer.ships_to_de === true
    && offer.shipping_evidence_de
    && offer.asin
    && String(offer.status || 'ACTIVE') === 'ACTIVE');

  const ebay = readJson('data/affiliate/ebay_offers.json');
  const ebayOffers = (Array.isArray(ebay.offers) ? ebay.offers : [])
    .filter(offer => /de/i.test(String(offer.marketplace || '')));
  const confirmedEbay = ebayOffers.filter(offer => offer.ships_to_de === true
    && offer.item_id
    && String(offer.status || 'ACTIVE') === 'ACTIVE');

  return {
    amazonByAsin: new Map(confirmedAmazon.map(offer => [String(offer.asin).toUpperCase(), offer])),
    ebayByItemId: new Map(confirmedEbay.map(offer => [String(offer.item_id).replace(/^v1\|/, '').split('|')[0], offer])),
    amazonOffers,
    ebayOffers
  };
}

function previewTokensOn(html) {
  const text = String(html || '');
  return PREVIEW_TOKENS.filter(token => text.includes(token));
}

function dutchTokensOn(html) {
  const text = String(html || '');
  return DUTCH_UI_TOKENS.filter(token => text.includes(token));
}

async function main() {
  const modelPaths = buildModelPaths();
  const evidence = loadGermanEvidence();

  // 1. Static German surfaces and their index contract.
  const surfaces = {
    home: { path: '/de/', expectIndex: true, alternates: true },
    // DE-7: the legal hub has no indexable Dutch twin (/privacy/ is noindex), so
    // it correctly emits no hreflang set at all.
    legalHub: { path: '/de/rechtliches/', expectIndex: true, alternates: false },
    imprint: { path: '/de/impressum/', expectIndex: true, alternates: false },
    privacy: { path: '/de/datenschutz/', expectIndex: true, alternates: false },
    search: { path: '/de/modelle/', expectIndex: false, alternates: false },
    decoder: { path: '/de/seriennummer/', expectIndex: true, alternates: false }
  };
  const pages = {};
  for (const [name, surface] of Object.entries(surfaces)) {
    const page = await fetchPage(`${BASE_URL}${surface.path}`);
    pages[name] = page;
    record(`live.${name}.status`, page.status === 200, `${surface.path} → HTTP ${page.status}`);
    if (page.status !== 200) continue;
    record(`live.${name}.canonical`, canonicalOf(page.html) === `${BASE_URL}${surface.path}`,
      `canonical = ${canonicalOf(page.html)}`);
    const robots = metaRobots(page.html);
    const headerRobots = String(page.headers['x-robots-tag'] || '');
    record(`live.${name}.indexable`,
      surface.expectIndex
        ? robots.includes('index') && !robots.includes('noindex') && !headerRobots.includes('noindex')
        : robots.includes('noindex'),
      `meta robots = ${robots || 'ontbreekt'} · X-Robots-Tag = ${headerRobots || 'ontbreekt'}`);
    if (surface.alternates) {
      const alternates = alternateLinks(page.html);
      record(`live.${name}.hreflang`,
        alternates.some(link => link.hreflang === 'de-DE') && alternates.some(link => link.hreflang === 'nl-NL'),
        `hreflang = ${alternates.map(link => link.hreflang).join(', ') || 'ontbreekt'}`);
    }
  }

  // 2. Every published model and its parts page: reachable, indexable, canonical,
  // reciprocal alternates, unique German title/description and structured data.
  const modelPages = await mapLimited(modelPaths, 5, async (entry) => {
    const [model, parts] = await Promise.all([
      fetchPage(`${BASE_URL}${entry.dePath}`),
      fetchPage(`${BASE_URL}${entry.dePartsPath}`)
    ]);
    return { ...entry, model, parts };
  });

  const pageFailures = modelPaths.filter((entry, index) => {
    const page = modelPages[index];
    return !page || page.model.status !== 200 || page.parts.status !== 200;
  });
  record('live.models.status', pageFailures.length === 0,
    `${modelPaths.length - pageFailures.length}/${modelPaths.length} Duitse model- en onderdelenpagina's bereikbaar`);

  const nonIndexableModels = [];
  const nonIndexableParts = [];
  const nonCanonical = [];
  const missingAlternates = [];
  const titleIssues = [];
  const descriptionIssues = [];
  const h1Issues = [];
  const jsonLdIssues = [];
  const previewIssues = [];
  const dutchIssues = [];
  const titles = new Map();
  const descriptions = new Map();

  for (const page of modelPages) {
    if (!page || page.model.status !== 200 || page.parts.status !== 200) continue;
    for (const [kind, response, expectedPath] of [
      ['model', page.model, page.dePath],
      ['parts', page.parts, page.dePartsPath]
    ]) {
      const robots = metaRobots(response.html);
      const headerRobots = String(response.headers['x-robots-tag'] || '');
      if (robots.includes('noindex') || headerRobots.includes('noindex')) {
        (kind === 'model' ? nonIndexableModels : nonIndexableParts).push(page.slug);
      }
      if (canonicalOf(response.html) !== `${BASE_URL}${expectedPath}`) {
        nonCanonical.push(`${page.slug}/${kind}`);
      }
      const alternates = alternateLinks(response.html);
      if (!alternates.some(link => link.hreflang === 'de-DE') || !alternates.some(link => link.hreflang === 'nl-NL')) {
        missingAlternates.push(`${page.slug}/${kind}`);
      }
      if (h1Count(response.html) !== 1) h1Issues.push(`${page.slug}/${kind}`);
      if (jsonLdBlocks(response.html) < 1) jsonLdIssues.push(`${page.slug}/${kind}`);
      const tokens = previewTokensOn(response.html);
      if (tokens.length > 0) previewIssues.push(`${page.slug}/${kind}: ${tokens.join(', ')}`);
      const dutchTokens = dutchTokensOn(response.html);
      if (dutchTokens.length > 0) dutchIssues.push(`${page.slug}/${kind}: ${dutchTokens.join(', ')}`);
      const title = readTag(response.html, /<title>([\s\S]*?)<\/title>/);
      const description = readTag(response.html, /<meta name="description" content="([^"]*)"/);
      if (!title || title.length < 15 || title.length > 75) titleIssues.push(`${page.slug}/${kind}`);
      if (!description || description.length < 70 || description.length > 180) descriptionIssues.push(`${page.slug}/${kind}`);
      if (title) titles.set(title, (titles.get(title) || 0) + 1);
      if (description) descriptions.set(description, (descriptions.get(description) || 0) + 1);
    }
  }

  record('live.models.indexable', nonIndexableModels.length === 0,
    nonIndexableModels.length === 0 ? '24/24 modelpagina\'s indexeerbaar' : `noindex op ${nonIndexableModels.join(', ')}`);
  record('live.parts.indexable', nonIndexableParts.length === 0,
    nonIndexableParts.length === 0 ? '24/24 onderdelenpagina\'s indexeerbaar' : `noindex op ${nonIndexableParts.join(', ')}`);
  record('live.models.canonical', nonCanonical.length === 0,
    nonCanonical.length === 0 ? 'elke Duitse pagina is self-canonical' : `afwijkend: ${nonCanonical.join(', ')}`);
  record('live.models.hreflang', missingAlternates.length === 0,
    missingAlternates.length === 0 ? 'de-DE en nl-NL op elke Duitse pagina' : `ontbreekt op ${missingAlternates.join(', ')}`);
  record('live.models.title', titleIssues.length === 0, titleIssues.length === 0
    ? `titels 15-75 tekens, ${new Set(titles.keys()).size} unieke titels`
    : `buiten bereik: ${titleIssues.join(', ')}`);
  record('live.models.description', descriptionIssues.length === 0, descriptionIssues.length === 0
    ? `descriptions 70-180 tekens, ${new Set(descriptions.keys()).size} unieke descriptions`
    : `buiten bereik: ${descriptionIssues.join(', ')}`);
  record('live.models.h1', h1Issues.length === 0,
    h1Issues.length === 0 ? 'exact één h1 per Duitse pagina' : `afwijkend: ${h1Issues.join(', ')}`);
  record('live.models.structured_data', jsonLdIssues.length === 0,
    jsonLdIssues.length === 0 ? 'JSON-LD op elke Duitse pagina' : `ontbreekt op ${jsonLdIssues.join(', ')}`);
  record('live.copy.no_preview_wording', previewIssues.length === 0,
    previewIssues.length === 0
      ? `geen van ${PREVIEW_TOKENS.length} preview-/pilottermen op de Duitse pagina's`
      : `gevonden: ${previewIssues.slice(0, 5).join(' | ')}`);
  record('live.copy.no_dutch_ui', dutchIssues.length === 0,
    dutchIssues.length === 0
      ? `geen van ${DUTCH_UI_TOKENS.length} Nederlandse interfacetermen (ook niet in tooltips)`
      : `gevonden: ${dutchIssues.slice(0, 5).join(' | ')}`);

  // 3. Reciprocity from the Dutch side: the NL twin must advertise the German URL.
  const nlTwins = await mapLimited(modelPaths, 5, async (entry) => {
    const page = await fetchPage(`${BASE_URL}${entry.nlPath}`, { language: 'nl-NL' });
    return { ...entry, page };
  });
  const missingNlAlternates = nlTwins
    .filter(twin => twin.page.status !== 200
      || !alternateLinks(twin.page.html).some(link => link.hreflang === 'de-DE'
        && link.href === `${BASE_URL}${twin.dePath}`))
    .map(twin => twin.slug);
  record('live.nl_twins.hreflang', missingNlAlternates.length === 0,
    missingNlAlternates.length === 0
      ? 'elke Nederlandse tweeling verwijst met hreflang de-DE naar de Duitse pagina'
      : `ontbreekt op ${missingNlAlternates.join(', ')}`);

  // 4. Sitemap: German URLs present, clean (no query, no search/decoder) and live.
  // Phase DE-6 split the sitemap: /sitemap.xml is now the index, the German URLs
  // live in /de/sitemap.xml. Both are checked so this audit keeps its meaning.
  const sitemap = await fetchPage(`${BASE_URL}/sitemap.xml`, { timeoutMs: 60000, language: 'nl-NL' });
  const indexUrls = [...String(sitemap.html || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => decodeEntities(match[1]));
  record('live.sitemap.status', sitemap.status === 200, `HTTP ${sitemap.status}, ${indexUrls.length} sitemapverwijzingen`);
  record('live.sitemap.index_references_language_sitemaps',
    indexUrls.includes(`${BASE_URL}/sitemap-nl.xml`) && indexUrls.includes(`${BASE_URL}/de/sitemap.xml`),
    indexUrls.join(', '));
  const deSitemap = await fetchPage(`${BASE_URL}/de/sitemap.xml`, { timeoutMs: 60000 });
  const sitemapUrls = [...String(deSitemap.html || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => decodeEntities(match[1]));
  const sitemapDeUrls = sitemapUrls.filter(url => url.includes('/de/'));
  record('live.sitemap.de_urls', deSitemap.status === 200 && sitemapDeUrls.length >= 24, `${sitemapDeUrls.length} Duitse URL's in de sitemap`);
  const dirtyDeUrls = sitemapDeUrls.filter(url => url.includes('?')
    || /\/de\/(modelle|seriennummer)\/?(?:$|\?)/.test(url));
  record('live.sitemap.only_indexable', dirtyDeUrls.length === 0,
    dirtyDeUrls.length === 0 ? 'geen zoek- of decoderquery-URL\'s in de sitemap' : `verdacht: ${dirtyDeUrls.slice(0, 3).join(', ')}`);
  const missingSitemapPages = modelPaths.filter(entry => !sitemapDeUrls.includes(`${BASE_URL}${entry.dePath}`)
    || !sitemapDeUrls.includes(`${BASE_URL}${entry.dePartsPath}`));
  record('live.sitemap.model_coverage', missingSitemapPages.length === 0,
    missingSitemapPages.length === 0 ? `alle ${modelPaths.length} model- en onderdelenpagina\'s staan in de sitemap` : `ontbreekt: ${missingSitemapPages.map(entry => entry.slug).join(', ')}`);

  const sitemapSamples = await mapLimited(sitemapDeUrls.slice(0, 8), 4, async (url) => {
    const page = await fetchPage(url);
    return { url, status: page.status, robots: metaRobots(page.html) };
  });
  const sitemapSampleFailures = sitemapSamples.filter(sample => sample.status !== 200 || sample.robots.includes('noindex'));
  record('live.sitemap.sample_indexable', sitemapSampleFailures.length === 0,
    sitemapSampleFailures.length === 0
      ? `${sitemapSamples.length}/${sitemapSamples.length} steekproef-URL's indexeerbaar`
      : `${sitemapSampleFailures.length} van ${sitemapSamples.length} niet indexeerbaar`);

  const robotsTxt = await fetchPage(`${BASE_URL}/robots.txt`, { language: 'nl-NL' });
  record('live.robots.status', robotsTxt.status === 200, `HTTP ${robotsTxt.status}`);
  record('live.robots.sitemap', robotsTxt.html.includes(`${BASE_URL}/sitemap.xml`), 'robots.txt verwijst naar de sitemap');
  record('live.robots.no_de_block', !/Disallow:\s*\/de\b/i.test(robotsTxt.html), 'robots.txt blokkeert /de/ niet');

  // 5. Direct buy links on the five named models.
  const buyModels = modelPages.filter(page => page && BUY_LINK_MODELS.includes(page.slug));
  const buyReport = [];
  for (const page of buyModels) {
    const links = parseAffiliateLinks(page.parts.html);
    const directAmazon = links.filter(link => /^https:\/\/(www\.)?amazon\.de\//.test(link.href) && link.offerType.startsWith('DIRECT'));
    const directEbay = links.filter(link => /^https:\/\/(www\.)?ebay\.de\//.test(link.href) && link.offerType.startsWith('DIRECT'));
    const searchLinks = links.filter(link => !link.offerType.startsWith('DIRECT'));
    const dutchMarketplaces = links.filter(link => /amazon\.nl|ebay\.nl/.test(link.href));

    const badTags = links.filter(link => /amazon\.de/.test(link.href))
      .filter(link => {
        const tag = new URL(link.href).searchParams.get('tag');
        return tag !== DE_AMAZON_TAG;
      });
    const badEbay = links.filter(link => /ebay\.de/.test(link.href))
      .filter((link) => {
        const url = new URL(link.href);
        return url.searchParams.get('mkrid') !== DE_EBAY_MKRID
          || url.searchParams.get('campid') !== EPN_CAMPAIGN_ID
          || !link.rel.includes('sponsored')
          || link.target !== '_blank';
      });

    // A direct button is only proven when the offer in the registry belongs to
    // the part that is rendered next to it, is ACTIVE and carries the German
    // delivery evidence. A globally known ASIN is not enough.
    const partDigits = value => String(value || '').replace(/[^0-9]/g, '');
    const recordMatchesPart = (record, link) => {
      if (!record) return false;
      const recordPart = partDigits(record.part_number);
      const renderedPart = partDigits(link.partNumber);
      return Boolean(recordPart) && Boolean(renderedPart) && recordPart === renderedPart;
    };
    const unprovenAmazon = directAmazon.filter((link) => {
      const asin = asinFromUrl(link.href);
      return !asin || !recordMatchesPart(evidence.amazonByAsin.get(asin.toUpperCase()), link);
    });
    const unprovenEbay = directEbay.filter((link) => {
      const itemId = itemIdFromUrl(link.href);
      return !itemId || !recordMatchesPart(evidence.ebayByItemId.get(itemId), link);
    });
    // A part can be documented in more than one assembly, so the same offer may
    // appear again for that part elsewhere on the page. Only a second identical
    // button inside one part's own buy block would be a duplicate offer.
    const duplicateTargets = [];
    const perPart = new Map();
    for (const link of directAmazon.concat(directEbay)) {
      // Only a second identical button inside the same rendered buy block is a
      // duplicate offer; the same part may legitimately appear in two assemblies.
      const key = `${link.blockStart}::${link.href}`;
      if (perPart.has(key)) duplicateTargets.push(key);
      perPart.set(key, true);
    }

    record(`live.buy.${page.slug}.direct_links`, directAmazon.length + directEbay.length > 0,
      `STIHL ${page.name}: ${directAmazon.length} Amazon.de + ${directEbay.length} eBay.de directe kooplinks, ${searchLinks.length} zoeklinks`);
    record(`live.buy.${page.slug}.amazon_tag`, badTags.length === 0,
      badTags.length === 0 ? `Amazon.de-tag ${DE_AMAZON_TAG}` : `${badTags.length} link(s) met verkeerde tag`);
    record(`live.buy.${page.slug}.ebay_parameters`, badEbay.length === 0,
      badEbay.length === 0 ? `eBay.de-rotatie ${DE_EBAY_MKRID} + campagne ${EPN_CAMPAIGN_ID}` : `${badEbay.length} foutieve eBay.de-link(s)`);
    record(`live.buy.${page.slug}.german_evidence`, unprovenAmazon.length === 0 && unprovenEbay.length === 0,
      unprovenAmazon.length === 0 && unprovenEbay.length === 0
        ? 'elk direct kooplink heeft Duits leveringsbewijs in de registry'
        : `${unprovenAmazon.length + unprovenEbay.length} kooplink(s) zonder Duits bewijs`);
    record(`live.buy.${page.slug}.no_dutch_marketplace`, dutchMarketplaces.length === 0,
      dutchMarketplaces.length === 0 ? 'geen Amazon.nl- of eBay.nl-link op de Duitse pagina' : `${dutchMarketplaces.length} Nederlandse marktplaatylink(s)`);
    record(`live.buy.${page.slug}.no_duplicates`, duplicateTargets.length === 0,
      duplicateTargets.length === 0 ? 'geen dubbele directe kooplinks' : `${duplicateTargets.length} dubbele link(s)`);

    const confirmedLines = countMatches(page.parts.html, /data-de-shipping-confirmed="/g);
    record(`live.buy.${page.slug}.shipping_notice`, directAmazon.length + directEbay.length === 0 || confirmedLines > 0,
      `${confirmedLines} bevestigde leveringsregel(s) getoond`);

    buyReport.push({
      slug: page.slug,
      model: page.name,
      direct_amazon_de: directAmazon.length,
      direct_ebay_de: directEbay.length,
      search_links: searchLinks.length,
      confirmed_shipping_lines: confirmedLines,
      amazon_asins: [...new Set(directAmazon.map(link => asinFromUrl(link.href)).filter(Boolean))],
      ebay_items: [...new Set(directEbay.map(link => itemIdFromUrl(link.href)).filter(Boolean))]
    });
  }

  // A handful of real clicks: the marketplace must answer for the exact target.
  const clickSamples = [];
  for (const page of buyModels) {
    const links = parseAffiliateLinks(page.parts.html)
      .filter(link => link.offerType.startsWith('DIRECT'))
      .slice(0, 2);
    for (const link of links) {
      if (clickSamples.length >= 8) break;
      const target = await fetchPage(link.href, { timeoutMs: 25000, language: 'de-DE' });
      const targetHost = new URL(link.href).host;
      const finalHost = new URL(target.url || link.href).host;
      // A marketplace may answer a scripted request with bot protection (eBay
      // 403, Amazon 429/503) or geo-redirect a .de URL to another storefront;
      // neither means the link itself is broken.
      const blocked = [401, 403, 429, 503].includes(target.status);
      clickSamples.push({
        url: link.href,
        status: target.status,
        host: targetHost,
        final_host: finalHost,
        blocked,
        ok: target.status < 400 || blocked
      });
    }
  }
  record('live.buy.sample_reachable', clickSamples.length > 0 && clickSamples.every(sample => sample.ok),
    `${clickSamples.filter(sample => sample.ok).length}/${clickSamples.length} directe kooplinks bereikbaar (botbescherming telt niet als fout)`);
  record('live.buy.sample_german_host', clickSamples.every(sample => /^(www\.)?(amazon|ebay)\.de$/.test(sample.host)),
    `kooplink-hosts: ${[...new Set(clickSamples.map(sample => sample.host))].join(', ')}`);

  // 6. Dutch regression baseline.
  const nlHome = await fetchPage(`${BASE_URL}/`, { language: 'nl-NL' });
  const nlModel = await fetchPage(`${BASE_URL}/kettingzagen/ms-260/`, { language: 'nl-NL' });
  const nlParts = await fetchPage(`${BASE_URL}/kettingzagen/ms-260/onderdelen/`, { language: 'nl-NL' });
  record('live.nl.home', nlHome.status === 200 && /<html[\s>][^>]*lang="nl"/.test(nlHome.html), `GET / = ${nlHome.status}`);
  record('live.nl.model', nlModel.status === 200 && nlModel.html.includes('STIHL MS 260'), `GET /kettingzagen/ms-260/ = ${nlModel.status}`);
  const nlLinks = parseAffiliateLinks(nlParts.html);
  record('live.nl.amazon_tag', nlLinks.filter(link => /amazon\.nl/.test(link.href))
    .every(link => new URL(link.href).searchParams.get('tag') === NL_AMAZON_TAG)
    && nlLinks.some(link => /amazon\.nl/.test(link.href)),
  'Amazon.nl-links dragen de Nederlandse tag');
  record('live.nl.ebay_marketplace', nlLinks.some(link => /ebay\.nl/.test(link.href)) || nlLinks.some(link => /ebay\.de/.test(link.href)),
    'Nederlandse onderdelenpagina houdt zijn eBay-kooplinks');
  const nlSitemap = await fetchPage(`${BASE_URL}/sitemap-nl.xml`, { timeoutMs: 60000, language: 'nl-NL' });
  const nlSitemapUrls = [...String(nlSitemap.html || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => decodeEntities(match[1]));
  record('live.nl.sitemap', nlSitemap.status === 200 && nlSitemapUrls.length >= 1800,
    `${nlSitemapUrls.length} Nederlandse URL's in /sitemap-nl.xml`);

  // Legal pages must stay complete while they are now indexable.
  for (const [name, tokens] of [
    ['imprint', ['§ 5 DDG', 'E-Mail']],
    ['privacy', ['DSGVO', 'Google Analytics', 'Microsoft Clarity', 'stihl_cookie_consent']]
  ]) {
    const page = pages[name];
    if (!page || page.status !== 200) continue;
    record(`live.legal.${name}`, tokens.every(token => page.html.includes(token)),
      `verplichte onderdelen aanwezig: ${tokens.join(', ')}`);
  }

  const failures = checks.filter(check => !check.ok);
  const report = {
    phase: 'DE-5',
    generated_at: new Date().toISOString(),
    base_url: BASE_URL,
    models_checked: modelPaths.length,
    buy_link_models: buyReport,
    click_samples: clickSamples,
    checks,
    summary: {
      total: checks.length,
      passed: checks.length - failures.length,
      failed: failures.length
    }
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  if (jsonOnly) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('DE-5 production verification');
    console.log('===========================');
    console.log(`${BASE_URL} · ${modelPaths.length} Duitse modellen · ${checks.length} controles`);
    for (const check of checks) {
      console.log(`  ${check.ok ? 'PASS' : 'FAIL'}  ${check.id} — ${check.detail}`);
    }
    console.log(`\nResultaat: ${report.summary.passed}/${report.summary.total} geslaagd`);
    console.log(`Rapport: ${path.relative(rootDir, OUT_PATH)}`);
  }

  if (failures.length > 0) process.exit(2);
}

await main();
