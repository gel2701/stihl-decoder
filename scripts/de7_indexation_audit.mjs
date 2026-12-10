#!/usr/bin/env node
/**
 * scripts/de7_indexation_audit.mjs
 *
 * Phase DE-7 — German indexation audit and reproducible SEO baseline.
 *
 * It answers two questions separately and never mixes them:
 *   1. Is every URL in `/de/sitemap.xml` technically indexable?
 *      (HTTP 200 without redirect, `index, follow`, self-referencing canonical,
 *       reciprocal hreflang, one H1, valid structured data, working internal
 *       links, no soft 404, no duplicate canonical.)
 *   2. What does Google actually do with those URLs?
 *      Only live Search Console data can answer that. Without an authorized GSC
 *      integration the report says NOT_CONFIGURED and lists the manual steps;
 *      it never turns an offline proxy into a measured impression or click.
 *
 * Outputs:
 *   data/affiliate/de7_indexation_audit.json   technical result per URL
 *   reports/de7_de_seo_baseline.json           baseline (live + offline, tagged)
 *
 * Usage:
 *   node scripts/de7_indexation_audit.mjs [--base https://www.stihldecoder.nl] [--json]
 *
 * Exit codes:
 *   0 every technical check passed, 2 a check failed.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDePublishedModels, getDeModelPath, getDeModelPartsPath } from '../src/i18n/dePublication.js';
import { generateNlSitemapXml } from '../src/components/SitemapGenerator.js';
import { getSearchConsoleConfigState, fetchSitemaps, fetchSearchAnalytics, GSC_STATUSES } from '../src/seo/SearchConsoleClient.js';
import { PartCatalogResolver } from '../src/parts/PartCatalogResolver.js';
import { loadGermanDirectOfferIndex } from './de6_catalog_inventory.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const AUDIT_OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de7_indexation_audit.json');
const BASELINE_OUT_PATH = path.join(rootDir, 'reports', 'de7_de_seo_baseline.json');

const args = process.argv.slice(2);
const baseArgIndex = args.indexOf('--base');
const BASE_URL = String(
  baseArgIndex >= 0 ? args[baseArgIndex + 1] : (process.env.PRODUCTION_BASE_URL || 'https://www.stihldecoder.nl')
).replace(/\/+$/, '');
const jsonOnly = args.includes('--json');

// The Dutch surface grows with every revenue wave (1.876 after DE-7, 4.333
// after wave 7). The audit therefore compares the live Dutch sitemap with the
// one the deployed code builds, instead of pinning a total that goes stale.

const checks = [];
function record(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail: detail === undefined ? null : detail });
}

function locs(xml) {
  return [...String(xml || '').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
}

function headOf(html) {
  return (String(html || '').match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
}

function titleOf(html) {
  return (headOf(html).match(/<title>([^<]*)<\/title>/) || [])[1] || null;
}

function descriptionOf(html) {
  return (headOf(html).match(/<meta name="description" content="([^"]*)"/) || [])[1] || null;
}

function robotsOf(html) {
  return (headOf(html).match(/<meta name="robots" content="([^"]*)"/) || [])[1] || '';
}

function canonicalOf(html) {
  return (headOf(html).match(/<link rel="canonical" href="([^"]*)"/) || [])[1] || null;
}

function alternatesOf(html) {
  return [...headOf(html).matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)]
    .map(match => ({ hreflang: match[1], href: match[2] }));
}

function jsonLdOf(html) {
  return [...String(html || '').matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(match => match[1]);
}

function h1Of(html) {
  const h1s = [...String(html || '').matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map(match => match[1]);
  return { count: h1s.length, text: h1s[0] ? h1s[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : null };
}

function internalLinksOf(html) {
  return [...new Set(
    [...String(html || '').matchAll(/href="(\/[^"#?]*)"/g)].map(match => match[1])
  )].filter(href => !href.startsWith('/admin/') && !href.startsWith('/api/') && !href.startsWith('/intern/'));
}

function wordCountOf(html) {
  const text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.split(' ').length : 0;
}

function isIndexable(html) {
  return /(^|,\s*)index(\s*,|$)/.test(robotsOf(html));
}

async function fetchPage(url, { language = 'de-DE' } = {}) {
  const response = await fetch(url, {
    redirect: 'manual',
    headers: {
      'User-Agent': 'STIHLDecoder-DE7-IndexationAudit/1.0 (+https://www.stihldecoder.nl)',
      'Accept-Language': language,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });
  return { status: response.status, location: response.headers.get('location'), html: await response.text() };
}

/** Small concurrency pool so the live checks stay polite and fast. */
async function mapPool(items, limit, worker) {
  const results = [];
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * The Dutch twin of a German URL, or null when the page intentionally has none.
 * @param {string} url
 * @returns {string|null}
 */
function dutchTwinOf(url) {
  const pathname = new URL(url).pathname;
  if (pathname === '/de/') return `${BASE_URL}/`;
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'de' || parts.length !== 3 && parts.length !== 4) return null;
  const [, category, slug, tail] = parts;
  if (parts.length === 3) return `${BASE_URL}/${category}/${slug}/`;
  if (tail === 'ersatzteile') return `${BASE_URL}/${category}/${slug}/onderdelen/`;
  return null;
}

function readDatabase() {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
}

/**
 * Offline part coverage per German model. Facts only: parts that the catalog
 * lists and parts whose offer registry entry proves German delivery.
 */
function buildModelCoverage(models, database) {
  const { amazon, ebay } = loadGermanDirectOfferIndex();
  const normalize = value => String(value || '').replace(/[^0-9]/g, '');
  return models.map((model) => {
    const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
    const partNumbers = new Set();
    for (const section of sections) {
      for (const part of (section.parts || [])) {
        const partNumber = normalize(part?.part_number);
        if (partNumber) partNumbers.add(partNumber);
      }
    }
    let amazonParts = 0;
    let ebayParts = 0;
    let buyableParts = 0;
    for (const partNumber of partNumbers) {
      const hasAmazon = amazon.has(partNumber);
      const hasEbay = ebay.has(partNumber);
      if (hasAmazon) amazonParts += 1;
      if (hasEbay) ebayParts += 1;
      if (hasAmazon || hasEbay) buyableParts += 1;
    }
    return {
      slug: model.slug,
      model: model.model_name,
      category_slug: model.category_slug,
      data_status: model.data_status || null,
      sections: sections.length,
      parts: partNumbers.size,
      amazon_de_parts: amazonParts,
      ebay_de_parts: ebayParts,
      buyable_parts: buyableParts,
      de_path: getDeModelPath(model),
      de_parts_path: getDeModelPartsPath(model)
    };
  });
}

/**
 * Candidates for the next German batch. Ranked on commercial potential (parts
 * with a confirmed German direct offer) because search demand cannot be measured
 * without Search Console. The ranking is therefore a proxy, not demand data, and
 * is labelled as such in the report.
 */
function buildCandidates(database, publishedCoverage) {
  const published = new Set(publishedCoverage.map(row => row.slug));
  const rows = [];
  const normalize = value => String(value || '').replace(/[^0-9]/g, '');
  const { amazon, ebay } = loadGermanDirectOfferIndex();

  for (const model of (database.models || [])) {
    if (!model || !model.slug || !model.category_slug) continue;
    if (model.data_status === 'EVIDENCE_STORE_LINKED') continue;
    if (published.has(model.slug)) continue;
    const sections = PartCatalogResolver.getSectionsForModel(model, null, null, database);
    const partNumbers = new Set();
    for (const section of sections) {
      for (const part of (section.parts || [])) {
        const partNumber = normalize(part?.part_number);
        if (partNumber) partNumbers.add(partNumber);
      }
    }
    if (partNumbers.size === 0) continue;
    let buyable = 0;
    for (const partNumber of partNumbers) {
      if (amazon.has(partNumber) || ebay.has(partNumber)) buyable += 1;
    }
    rows.push({
      slug: model.slug,
      model: model.model_name,
      category_slug: model.category_slug,
      data_status: model.data_status || null,
      parts: partNumbers.size,
      buyable_parts: buyable,
      nl_path: `/${model.category_slug}/${model.slug}/`
    });
  }

  return rows
    .sort((a, b) => (b.buyable_parts - a.buyable_parts) || (b.parts - a.parts) || a.slug.localeCompare(b.slug))
    .slice(0, 10);
}

async function collectGscSection(startDate, endDate) {
  const config = getSearchConsoleConfigState();
  if (config.status !== GSC_STATUSES.CONFIGURED) {
    return {
      status: config.status,
      provenance: null,
      site_url: null,
      missing: config.missing,
      note: 'No authorized Search Console access in this environment. Indexation status, impressions, clicks and queries are NOT measured and are not estimated.',
      manual_steps: [
        'Open Search Console and confirm both properties exist: sc-domain:stihldecoder.nl (domain property) and https://www.stihldecoder.nl/de/ (URL-prefix property).',
        'Submit https://www.stihldecoder.nl/sitemap.xml on the domain property (it is the sitemap index).',
        'Submit https://www.stihldecoder.nl/de/sitemap.xml on the URL-prefix property https://www.stihldecoder.nl/de/ or on the domain property.',
        'Grant the automation read access: mint an OAuth token with scope https://www.googleapis.com/auth/webmasters.readonly and save it as project secret GSC_ACCESS_TOKEN, plus GSC_SITE_URL=sc-domain:stihldecoder.nl.',
        'Re-run node scripts/de7_indexation_audit.mjs to turn the baseline GSC block into measured data.'
      ],
      sitemaps: [],
      rows: []
    };
  }

  const [sitemapResult, pageResult] = await Promise.all([
    fetchSitemaps(),
    fetchSearchAnalytics({ startDate, endDate, dimensions: ['page'], rowLimit: 500 })
  ]);
  const deRows = (pageResult.rows || []).filter(row => String(row.page || '').includes('/de/'));
  return {
    status: sitemapResult.status === GSC_STATUSES.OK && pageResult.status === GSC_STATUSES.OK ? GSC_STATUSES.OK : 'PARTIAL',
    provenance: pageResult.provenance || sitemapResult.provenance || null,
    site_url: config.site_url,
    window: { start_date: startDate, end_date: endDate },
    sitemaps: sitemapResult.sitemaps || [],
    rows: deRows
  };
}

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

async function main() {
  const database = readDatabase();
  const models = getDePublishedModels(database);

  // --------------------------------------------------------------- sitemaps
  const [indexResponse, nlResponse, deResponse] = await Promise.all([
    fetchPage(`${BASE_URL}/sitemap.xml`, { language: 'nl-NL' }),
    fetchPage(`${BASE_URL}/sitemap-nl.xml`, { language: 'nl-NL' }),
    fetchPage(`${BASE_URL}/de/sitemap.xml`)
  ]);

  const indexLocs = locs(indexResponse.html);
  const nlLocs = locs(nlResponse.html);
  const deLocs = locs(deResponse.html);

  record('sitemap.index.status', indexResponse.status === 200, indexResponse.status);
  record('sitemap.index.is_index', /<sitemapindex\b/.test(indexResponse.html) && !/<urlset\b/.test(indexResponse.html), indexLocs);
  record('sitemap.index.entries', indexLocs.length === 2
    && indexLocs.includes(`${BASE_URL}/sitemap-nl.xml`)
    && indexLocs.includes(`${BASE_URL}/de/sitemap.xml`), indexLocs);

  record('sitemap.nl.status', nlResponse.status === 200, nlResponse.status);
  const expectedNlLocs = locs(generateNlSitemapXml(BASE_URL, database));
  record('sitemap.nl.matches_deployed_code',
    expectedNlLocs.length === nlLocs.length && expectedNlLocs.every(url => nlLocs.includes(url)),
    { live: nlLocs.length, expected: expectedNlLocs.length, missing: expectedNlLocs.filter(url => !nlLocs.includes(url)).slice(0, 5) });
  record('sitemap.nl.no_german_urls', nlLocs.every(url => !url.startsWith(`${BASE_URL}/de/`)), nlLocs.filter(url => url.startsWith(`${BASE_URL}/de/`)).length);
  record('sitemap.nl.no_duplicates', new Set(nlLocs).size === nlLocs.length, nlLocs.length - new Set(nlLocs).size);

  record('sitemap.de.status', deResponse.status === 200, deResponse.status);
  record('sitemap.de.count', deLocs.length === 3 + models.length * 2, deLocs.length);
  record('sitemap.de.only_german_urls', deLocs.every(url => url.startsWith(`${BASE_URL}/de/`)), deLocs.filter(url => !url.startsWith(`${BASE_URL}/de/`)).length);
  record('sitemap.de.no_duplicates', new Set(deLocs).size === deLocs.length, deLocs.length - new Set(deLocs).size);
  record('sitemap.no_cross_language_overlap', deLocs.every(url => !nlLocs.includes(url)), deLocs.filter(url => nlLocs.includes(url)));

  const missingGerman = [];
  for (const model of models) {
    if (!deLocs.includes(`${BASE_URL}${getDeModelPath(model)}`)) missingGerman.push(getDeModelPath(model));
    if (!deLocs.includes(`${BASE_URL}${getDeModelPartsPath(model)}`)) missingGerman.push(getDeModelPartsPath(model));
  }
  record('sitemap.de.covers_published_models', missingGerman.length === 0, missingGerman.slice(0, 5));

  const restoredDutch = ['044', '046', 'ms-440', 'ms-461'];
  const missingDutch = restoredDutch.filter(slug => !nlLocs.includes(`${BASE_URL}/kettingzagen/${slug}/`)
    || !nlLocs.includes(`${BASE_URL}/kettingzagen/${slug}/onderdelen/`));
  record('sitemap.nl.restored_models', missingDutch.length === 0, missingDutch);

  // -------------------------------------------------- every German sitemap URL
  const pages = await mapPool(deLocs, 6, async (url) => {
    const response = await fetchPage(url);
    const html = response.html;
    return {
      url,
      status: response.status,
      location: response.location,
      html,
      title: titleOf(html),
      description: descriptionOf(html),
      robots: robotsOf(html),
      canonical: canonicalOf(html),
      alternates: alternatesOf(html),
      h1: h1Of(html),
      jsonLd: jsonLdOf(html),
      words: wordCountOf(html),
      internal_links: internalLinksOf(html)
    };
  });

  const redirecting = pages.filter(page => page.status !== 200 || page.location);
  record('de.pages.no_redirect', redirecting.length === 0, redirecting.slice(0, 5).map(page => [page.url, page.status, page.location]));

  const notIndexable = pages.filter(page => !isIndexable(page.html));
  record('de.pages.indexable', notIndexable.length === 0, notIndexable.slice(0, 5).map(page => [page.url, page.robots]));

  const badCanonical = pages.filter(page => page.canonical !== page.url);
  record('de.pages.self_canonical', badCanonical.length === 0, badCanonical.slice(0, 5).map(page => [page.url, page.canonical]));

  const canonicalTargets = pages.map(page => page.canonical);
  record('de.pages.canonical_unique', new Set(canonicalTargets).size === canonicalTargets.length, canonicalTargets.length - new Set(canonicalTargets).size);

  const softNotFound = pages.filter(page => (page.h1.count !== 1)
    || !page.h1.text
    || /nicht gefunden|404/i.test(page.h1.text)
    || page.words < 200);
  record('de.pages.no_soft_404', softNotFound.length === 0, softNotFound.slice(0, 5).map(page => [page.url, page.h1.count, page.words]));

  const badJsonLd = [];
  for (const page of pages) {
    if (page.jsonLd.length === 0) {
      badJsonLd.push([page.url, 'missing']);
      continue;
    }
    for (const block of page.jsonLd) {
      let parsed;
      try {
        parsed = JSON.parse(block);
      } catch {
        badJsonLd.push([page.url, 'invalid JSON']);
        continue;
      }
      const graph = Array.isArray(parsed['@graph']) ? parsed['@graph'] : [];
      const webpage = graph.find(node => node['@type'] === 'WebPage');
      if (!webpage) badJsonLd.push([page.url, 'no WebPage']);
      else {
        if (webpage.inLanguage !== 'de-DE') badJsonLd.push([page.url, `inLanguage ${webpage.inLanguage}`]);
        if (webpage.url !== page.url) badJsonLd.push([page.url, `WebPage.url ${webpage.url}`]);
      }
      if (!graph.some(node => node['@type'] === 'BreadcrumbList')) badJsonLd.push([page.url, 'no BreadcrumbList']);
      const breadcrumb = graph.find(node => node['@type'] === 'BreadcrumbList');
      for (const item of (breadcrumb?.itemListElement || [])) {
        if (!String(item.item || '').startsWith(`${BASE_URL}/de/`) && !String(item.item || '').startsWith(`${BASE_URL}/`)) {
          badJsonLd.push([page.url, `breadcrumb outside site: ${item.item}`]);
        }
      }
    }
  }
  record('de.structured_data.valid', badJsonLd.length === 0, badJsonLd.slice(0, 5));

  // ------------------------------------------------------------------ hreflang
  const hreflangProblems = [];
  for (const page of pages) {
    const twin = dutchTwinOf(page.url);
    const byLang = Object.fromEntries(page.alternates.map(link => [link.hreflang, link.href]));
    if (!twin) {
      // A page without a Dutch twin must not advertise one.
      const foreign = page.alternates.filter(link => link.href !== page.url);
      if (foreign.length > 0) hreflangProblems.push([page.url, 'unexpected alternates', foreign]);
      continue;
    }
    if (byLang['de-DE'] !== page.url) hreflangProblems.push([page.url, 'de-DE', byLang['de-DE']]);
    if (byLang['nl-NL'] !== twin) hreflangProblems.push([page.url, 'nl-NL', byLang['nl-NL']]);
    if (byLang['x-default'] !== twin) hreflangProblems.push([page.url, 'x-default', byLang['x-default']]);
  }
  record('de.hreflang.reciprocal', hreflangProblems.length === 0, hreflangProblems.slice(0, 8));

  // Supporting German pages are linked from every page but deliberately absent
  // from the sitemap (search page: noindex; legal hub: no Dutch twin). Their
  // alternate set must still be valid, otherwise the wrong URLs get advertised.
  const SUPPORTING_PATHS = ['/de/modelle/', '/de/rechtliches/', '/de/seriennummer/'];
  const supporting = await mapPool(SUPPORTING_PATHS, 3, async (pathname) => {
    const url = `${BASE_URL}${pathname}`;
    const response = await fetchPage(url);
    return { url, status: response.status, html: response.html, alternates: alternatesOf(response.html) };
  });
  record('de.supporting.reachable', supporting.every(page => page.status === 200), supporting.filter(page => page.status !== 200).map(page => [page.url, page.status]));
  const supportingAlternates = [];
  for (const page of supporting) {
    for (const link of page.alternates) {
      if (link.href !== page.url) supportingAlternates.push([page.url, link.hreflang, link.href]);
    }
  }
  record('de.supporting.no_foreign_alternates', supportingAlternates.length === 0, supportingAlternates);

  const twinUrls = [...new Set(pages.map(page => dutchTwinOf(page.url)).filter(Boolean))];
  const twinResults = await mapPool(twinUrls, 6, async (url) => ({ url, ...(await fetchPage(url, { language: 'nl-NL' })) }));
  const brokenTwins = twinResults.filter(result => result.status !== 200 || !isIndexable(result.html));
  record('de.hreflang.twins_indexable', brokenTwins.length === 0, brokenTwins.slice(0, 5).map(result => [result.url, result.status, robotsOf(result.html)]));

  const twinBackLinks = twinResults.filter((result) => {
    // A Dutch parts page points at the German "/ersatzteile/" page, not at a
    // literal translation of its own "/onderdelen/" segment.
    const expected = result.url
      .replace(/\/onderdelen\/$/, '/ersatzteile/')
      .replace(`${BASE_URL}/`, `${BASE_URL}/de/`);
    return !alternatesOf(result.html).some(link => link.hreflang === 'de-DE' && link.href === expected);
  });
  record('de.hreflang.dutch_twins_point_back', twinBackLinks.length === 0, twinBackLinks.slice(0, 5).map(result => result.url));

  // ------------------------------------------------------------- metadata
  const titles = pages.map(page => page.title);
  const descriptions = pages.map(page => page.description);
  record('de.titles.unique', new Set(titles).size === titles.length, titles.length - new Set(titles).size);
  record('de.descriptions.unique', new Set(descriptions).size === descriptions.length, descriptions.length - new Set(descriptions).size);
  record('de.titles.present', titles.every(title => Boolean(title) && title.length > 10), titles.filter(title => !title || title.length <= 10));
  record('de.descriptions.present', descriptions.every(value => Boolean(value) && value.length > 40), descriptions.filter(value => !value || value.length <= 40));
  const overlongDescriptions = pages.filter(page => (page.description || '').length > 160);
  record('de.descriptions.length', overlongDescriptions.length === 0, overlongDescriptions.slice(0, 5).map(page => [page.url, (page.description || '').length]));

  // ---------------------------------------------------- internal link health
  // Every navigation link on a German page is checked. Individual part detail
  // links are sampled: one parts page already links to hundreds of them and a
  // full crawl would not add a new failure mode. The sample is deterministic
  // (sorted) so two runs check the same set.
  const PART_LINK_SAMPLE = 60;
  const allInternal = [...new Set(pages.flatMap(page => page.internal_links))].sort();
  const partDetailLinks = allInternal.filter(href => /^\/de\/ersatzteil\/\d+\/$/.test(href));
  const navigationLinks = allInternal.filter(href => !/^\/de\/ersatzteil\/\d+\/$/.test(href));
  const checkedLinks = [...navigationLinks, ...partDetailLinks.slice(0, PART_LINK_SAMPLE)];

  const linkResults = await mapPool(checkedLinks, 8, async (href) => {
    const url = `${BASE_URL}${href}`;
    const response = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'STIHLDecoder-DE7-IndexationAudit/1.0' } });
    return { href, status: response.status, finalUrl: response.url };
  });
  const brokenLinks = linkResults.filter(result => result.status !== 200);
  record('de.internal_links.resolve', brokenLinks.length === 0, brokenLinks.slice(0, 8).map(result => [result.href, result.status]));

  // ------------------------------------------------ affiliate integrity live
  const sampleParts = pages.find(page => /\/de\/kettingzagen\/ms-170\/ersatzteile\/$/.test(page.url));
  record('de.affiliate.amazon_tag', Boolean(sampleParts) && sampleParts.html.includes('tag=srihldecode00-21'));
  record('de.affiliate.no_dutch_tag', Boolean(sampleParts) && !sampleParts.html.includes('tag=srihldecoder2-21'));

  // -------------------------------------------------------------- GSC block
  const today = new Date();
  const endDate = ymd(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 3)));
  const startDate = ymd(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 30)));
  const gsc = await collectGscSection(startDate, endDate);

  // ---------------------------------------------------------------- baseline
  const coverage = buildModelCoverage(models, database);
  const coverageByPath = new Map(coverage.map(row => [`${BASE_URL}${row.de_path}`, row]));
  const coverageByPartsPath = new Map(coverage.map(row => [`${BASE_URL}${row.de_parts_path}`, row]));

  const baselinePages = pages.map((page) => {
    const modelRow = coverageByPath.get(page.url) || coverageByPartsPath.get(page.url) || null;
    return {
      url: page.url,
      kind: coverageByPath.has(page.url) ? 'model' : (coverageByPartsPath.has(page.url) ? 'parts' : 'site'),
      http_status: page.status,
      indexable: isIndexable(page.html),
      canonical_self: page.canonical === page.url,
      title: page.title,
      title_length: page.title ? page.title.length : 0,
      description_length: page.description ? page.description.length : 0,
      h1: page.h1.text,
      words: page.words,
      internal_links: page.internal_links.length,
      model_parts: modelRow ? modelRow.parts : null,
      model_buyable_parts: modelRow ? modelRow.buyable_parts : null
    };
  });

  const candidates = buildCandidates(database, coverage);

  const failed = checks.filter(check => !check.ok);
  const deIndexable = pages.filter(page => page.status === 200 && isIndexable(page.html) && page.canonical === page.url).length;

  const audit = {
    phase: 'DE-7',
    base_url: BASE_URL,
    generated_at: new Date().toISOString(),
    summary: {
      total_checks: checks.length,
      passed: checks.length - failed.length,
      failed: failed.length,
      de_sitemap_urls: deLocs.length,
      de_technically_indexable: deIndexable,
      nl_sitemap_urls: nlLocs.length,
      de_models: models.length,
      internal_links_checked: checkedLinks.length
    },
    checks,
    supporting_pages: supporting.map(page => ({ url: page.url, http_status: page.status, alternates: page.alternates })),
    pages: baselinePages
  };

  const baseline = {
    phase: 'DE-7',
    base_url: BASE_URL,
    generated_at: new Date().toISOString(),
    method: {
      technical: 'LIVE_HTTP_CRAWL',
      catalog: 'OFFLINE_ANALYSIS',
      search_console: gsc.provenance || 'NOT_MEASURED'
    },
    indexing: {
      in_german_sitemap: deLocs.length,
      technically_indexable: deIndexable,
      actually_indexed_by_google: gsc.status === GSC_STATUSES.OK ? 'MEASURED_IN_GSC_SECTION' : 'NOT_MEASURED',
      note: 'A URL in the sitemap that answers 200 with `index, follow` and a self-canonical is technically indexable. It is not proof of indexation; only Search Console can show that.'
    },
    search_console: gsc,
    german_pages: baselinePages,
    german_models: coverage,
    next_model_candidates: {
      ranking_basis: 'Confirmed German direct offers (Amazon.de or eBay.de with proven delivery) per model, then documented part count. Search demand is NOT measured without Search Console, so this is a commercial proxy, not query data.',
      provenance: 'OFFLINE_ANALYSIS',
      candidates
    }
  };

  fs.mkdirSync(path.dirname(AUDIT_OUT_PATH), { recursive: true });
  fs.writeFileSync(AUDIT_OUT_PATH, `${JSON.stringify(audit, null, 2)}\n`);
  fs.mkdirSync(path.dirname(BASELINE_OUT_PATH), { recursive: true });
  fs.writeFileSync(BASELINE_OUT_PATH, `${JSON.stringify(baseline, null, 2)}\n`);

  if (jsonOnly) {
    console.log(JSON.stringify({ audit: audit.summary, gsc_status: gsc.status }, null, 2));
  } else {
    for (const check of checks) {
      console.log(`${check.ok ? '✅' : '❌'} ${check.id}${check.ok ? '' : ` ${JSON.stringify(check.detail)}`}`);
    }
    console.log('');
    console.log(`DE-7 indexation audit: ${audit.summary.passed}/${audit.summary.total_checks} passed`);
    console.log(`German sitemap URLs: ${audit.summary.de_sitemap_urls} (technically indexable: ${audit.summary.de_technically_indexable})`);
    console.log(`Dutch sitemap URLs: ${audit.summary.nl_sitemap_urls}`);
    console.log(`Internal links checked: ${audit.summary.internal_links_checked}`);
    console.log(`Search Console: ${gsc.status}${gsc.provenance ? ` (${gsc.provenance})` : ''} — indexation and query data are not measured`);
    console.log(`Written: ${path.relative(rootDir, AUDIT_OUT_PATH)}`);
    console.log(`Written: ${path.relative(rootDir, BASELINE_OUT_PATH)}`);
  }

  if (failed.length > 0) process.exit(2);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
