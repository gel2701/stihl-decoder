/**
 * scripts/de3_launch_readiness.mjs
 *
 * Phase DE-3 — automated publication check for the German (DE) surface.
 *
 * It starts the real application on a private port and inspects the rendered
 * responses, so routing, canonical URLs, robots headers, affiliate parameters
 * and the shipping wording are checked exactly as a crawler or visitor sees them.
 *
 * Checks:
 *  - production inventory (DE/NL active offers, DE parts, pilot models),
 *  - German legal pages complete (Impressum § 5 DDG, Datenschutzerklärung),
 *  - German SEO (title/description length, canonical, single h1, JSON-LD, robots),
 *  - hreflang only points at indexable twins,
 *  - affiliate links carry the right market parameters,
 *  - German shipping proof present and never overstated,
 *  - Dutch functionality intact,
 *  - search/decoder result URLs are not indexable,
 *  - no unintended duplicate canonical pages.
 *
 * Exit code:
 *  - 0 when every structural check passes (open launch blockers are reported),
 *  - 2 when a structural check fails,
 *  - 3 when `--require-launch` is set and a mandatory launch blocker remains
 *    (missing § 5 DDG data or DE_INDEX_APPROVED without a clean gate).
 *
 * Usage: node scripts/de3_launch_readiness.mjs [--require-launch] [--no-http]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

import { getGermanLegalProfile, getGermanLegalBlockers } from '../src/legal/germanLegalProfile.js';
import { DE_PILOT_MODELS, getDePublishedModels, getDeIndexableModels } from '../src/i18n/dePublication.js';
import { auditOffersByMarket } from '../src/affiliate/MarketContext.js';
import {
  DEFAULT_REFRESH_WARNING_DAYS,
  isEvidenceRefreshDue,
  summarizeGermanEvidence
} from '../src/affiliate/DeEvidenceRefresh.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const OUT_PATH = path.join(rootDir, 'data', 'affiliate', 'de3_launch_readiness.json');

const requireLaunch = process.argv.includes('--require-launch');
const httpMode = !process.argv.includes('--no-http');
const baseArg = process.argv.find((arg) => arg.startsWith('--base='))?.split('=')[1]
  || (process.argv.indexOf('--base') >= 0 ? process.argv[process.argv.indexOf('--base') + 1] : null);
const remoteBase = baseArg ? baseArg.replace(/\/$/, '') : null;

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

const ebayStore = readJson('data/affiliate/ebay_offers.json');
const amazonRegistry = readJson('data/affiliate/verified_amazon_registry.json');
const modelsDb = readJson('data/stihl_database.json');

const ebayOffers = Array.isArray(ebayStore.offers) ? ebayStore.offers : [];
const activeEbay = ebayOffers.filter(offer => offer.is_direct !== false);
const deActive = activeEbay.filter(offer => offer.ships_to_de === true);
const deParts = new Set(deActive.map(offer => String(offer.part_number || '').replace(/[^0-9]/g, '')).filter(Boolean));
const amazonActive = (amazonRegistry.offers || []).filter(offer => offer.status === 'ACTIVE');

// Same accounting as scripts/de1_market_report.mjs: the German and Dutch
// confirmed sets are evaluated over the combined ACTIVE Amazon + eBay offers.
const marketAudit = auditOffersByMarket([...amazonActive, ...activeEbay]);

const checks = [];

function record(id, ok, detail, extra = {}) {
  checks.push({ id, ok: Boolean(ok), detail, ...extra });
}

function countMatches(html, regex) {
  const matches = String(html || '').match(regex);
  return matches ? matches.length : 0;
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
  return match ? decodeEntities(match[1]) : null;
}

function parseJsonLd(html) {
  const blocks = [...String(html || '').matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const parsed = [];
  for (const block of blocks) {
    try {
      parsed.push(JSON.parse(block[1]));
    } catch {
      return { ok: false, count: blocks.length, data: parsed };
    }
  }
  return { ok: true, count: blocks.length, data: parsed };
}

function parseLinks(html) {
  return [...String(html || '').matchAll(/<a\b([^>]*)>/g)].map((match) => {
    const attrs = match[1] || '';
    const get = (name) => {
      const attr = attrs.match(new RegExp(`${name}="([^"]*)"`));
      return attr ? decodeEntities(attr[1]) : null;
    };
    return {
      href: get('href'),
      rel: get('rel') || '',
      target: get('target') || '',
      raw: attrs
    };
  }).filter(link => Boolean(link.href));
}

/**
 * @param {string} url
 * @param {{redirect?: 'follow'|'manual'}} [options]
 */
async function fetchPage(url, options = {}) {
  const response = await fetch(url, { redirect: options.redirect || 'follow' });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    url: response.url
  };
}

async function startServer() {
  const port = 3127;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: rootDir,
    env: {
      ...process.env,
      PORT: String(port),
      EBAY_ENABLED: 'true',
      NODE_ENV: 'test',
      // Keep the check read-only: the committed stores are the source, the
      // SQLite database is a throwaway file and never the repo copy.
      AFFILIATE_DATA_DIR: path.join(rootDir, 'data'),
      DATABASE_PATH: path.join(os.tmpdir(), `de3_readiness_${process.pid}.sqlite`)
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  child.stdout.on('data', chunk => { log += chunk.toString(); });
  child.stderr.on('data', chunk => { log += chunk.toString(); });

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`server exited with ${child.exitCode}\n${log.slice(-2000)}`);
    }
    try {
      const response = await fetch(`${base}/de/`, { redirect: 'follow' });
      if (response.ok) return { child, base };
    } catch {
      // not listening yet
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  child.kill('SIGTERM');
  throw new Error(`server did not become ready\n${log.slice(-2000)}`);
}

const dePublishedModels = getDePublishedModels(modelsDb);
const deIndexableModels = getDeIndexableModels(modelsDb);
const inventory = {
  ebay_records: ebayOffers.length,
  active_total: amazonActive.length + activeEbay.length,
  active_nl: marketAudit.NL.confirmed,
  active_de: marketAudit.DE.confirmed,
  ebay_active_de: deActive.length,
  ebay_de_parts: deParts.size,
  amazon_records: (amazonRegistry.offers || []).length,
  amazon_active: amazonActive.length,
  pilot_models: DE_PILOT_MODELS.length,
  published_models: dePublishedModels.length,
  indexable_models: deIndexableModels.length
};

record('inventory.de_active_min', inventory.active_de >= 2031,
  `DE ACTIVE = ${inventory.active_de} (verwacht ≥ 2.031)`);
record('inventory.de_parts_min', inventory.ebay_de_parts >= 908,
  `Unieke onderdelen met DE-link = ${inventory.ebay_de_parts} (verwacht ≥ 908)`);
record('inventory.nl_active_min', inventory.active_nl >= 11328,
  `NL ACTIVE = ${inventory.active_nl} (verwacht ≥ 11.328)`);
record('inventory.pilot_models',
  inventory.pilot_models === 147 && inventory.published_models >= 500 && inventory.indexable_models >= 480,
  `DE gepubliceerde modellen = ${inventory.published_models}, indexeerbaar = ${inventory.indexable_models} (historische pilot = ${inventory.pilot_models})`);

// DE-4C: the German buy links exist only while their delivery proof is fresh.
// This makes the 30-day cliff visible before it removes the links from the site.
const evidenceSummary = summarizeGermanEvidence(ebayOffers, { windowDays: DEFAULT_REFRESH_WARNING_DAYS });
record('evidence.de_fresh', evidenceSummary.total > 0 && evidenceSummary.usable === evidenceSummary.total,
  `${evidenceSummary.usable}/${evidenceSummary.total} Duitse bewijzen geldig · ${evidenceSummary.expired} verlopen · ${evidenceSummary.invalid} onvolledig`,
  { evidence: evidenceSummary });
record('evidence.de_refresh_runway',
  evidenceSummary.runway_days !== null && evidenceSummary.runway_days >= DEFAULT_REFRESH_WARNING_DAYS && evidenceSummary.usable > 0,
  evidenceSummary.next_expiry
    ? `Eerste bewijs verloopt ${evidenceSummary.next_expiry.slice(0, 10)} (nog ${evidenceSummary.runway_days} dagen; waarschuwing onder ${DEFAULT_REFRESH_WARNING_DAYS})`
    : 'Geen bruikbaar Duits bewijs gevonden',
  { evidence: evidenceSummary });

const legalProfile = getGermanLegalProfile();
const legalBlockers = getGermanLegalBlockers(legalProfile);
// A missing operator datum is an open launch blocker, not a defect in the
// implementation: it is reported separately and only blocks --require-launch.
record('legal.profile_complete', legalProfile.ready,
  legalProfile.ready
    ? 'Alle verplichte § 5 DDG-gegevens zijn aanwezig.'
    : `Ontbrekende verplichte gegevens: ${legalBlockers.filter(b => b.mandatory).map(b => b.env_var).join(', ')}`,
  { blockers: legalBlockers, launchBlockerOnly: true });

let reportBase = 'http://127.0.0.1:3127';
let server = null;

try {
  if (httpMode) {
    if (remoteBase) {
      reportBase = remoteBase;
    } else {
      server = await startServer();
      reportBase = server.base;
    }

    const home = await fetchPage(`${reportBase}/de/`);
    const model = await fetchPage(`${reportBase}/de/kettingzagen/ms-261/`);
    const parts = await fetchPage(`${reportBase}/de/kettingzagen/ms-261/ersatzteile/`);
    const part = await fetchPage(`${reportBase}/de/ersatzteil/11231412200/`);
    const legalHub = await fetchPage(`${reportBase}/de/rechtliches/`);
    const imprint = await fetchPage(`${reportBase}/de/impressum/`);
    const privacy = await fetchPage(`${reportBase}/de/datenschutz/`);
    const searchBare = await fetchPage(`${reportBase}/de/modelle/`);
    const searchQuery = await fetchPage(`${reportBase}/de/modelle/?q=MS+261`);
    const decoderBare = await fetchPage(`${reportBase}/de/seriennummer/`);
    const decoderQuery = await fetchPage(`${reportBase}/de/seriennummer/?nr=1130123456`);
    const notFound = await fetchPage(`${reportBase}/de/kettingzagen/onbekend-model/`);
    const nlModel = await fetchPage(`${reportBase}/kettingzagen/ms-261/`);
    const nlHome = await fetchPage(`${reportBase}/`);
    const sitemap = await fetchPage(`${reportBase}/sitemap.xml`);
    const deSitemap = await fetchPage(`${reportBase}/de/sitemap.xml`);
    const redirectImprint = await fetchPage(`${reportBase}/de/impressum`, { redirect: 'manual' });
    const redirectLegal = await fetchPage(`${reportBase}/de/rechtliches`, { redirect: 'manual' });

    const pages = { home, model, parts, part, legalHub, imprint, privacy, searchBare, searchQuery, decoderBare, decoderQuery, notFound };

    // 1. Legal pages
    const imprintText = imprint.text;
    record('legal.imprint_http', imprint.status === 200, `GET /de/impressum/ = ${imprint.status}`);
    record('legal.imprint_required_sections',
      imprintText.includes('§ 5 DDG') && imprintText.includes('Anschrift') && imprintText.includes('E-Mail') && imprintText.includes('§ 18 Abs. 2 MStV'),
      'Impressum bevat Anbieterkennzeichnung, Anschrift, Kontakt en verantwoordelijke persoon.');
    record('legal.privacy_http', privacy.status === 200, `GET /de/datenschutz/ = ${privacy.status}`);
    record('legal.privacy_required_sections',
      ['DSGVO', 'Google Analytics', 'Microsoft Clarity', 'Affiliate', 'stihl_cookie_consent', 'Art. 15'].every(token => privacy.text.includes(token)),
      'Datenschutz noemt DSGVO-grondslagen, GA4, Clarity, affiliate-links, lokale opslag en rechten.');
    record('legal.hub_links',
      legalHub.text.includes('/de/impressum/') && legalHub.text.includes('/de/datenschutz/'),
      'Rechtliches-hub linkt naar Impressum en Datenschutz.');
    record('legal.no_invented_address',
      !/Musterstra(ss|ß)e|Beispielstra(ss|ß)e|12345 Musterstadt/i.test(imprintText + privacy.text),
      'Geen voorbeeldadres in de juridische pagina\'s.');

    // 2. SEO per page. Once the owner opens the German indexation the same
    // contract is checked against the launched state instead of the preview.
    const deIndexApproved = process.env.DE_INDEX_APPROVED === 'true';
    const expectedDeRobots = deIndexApproved ? 'index, follow' : 'noindex, follow';
    const seoPages = [
      ['home', '/de/', home],
      ['model', '/de/kettingzagen/ms-261/', model],
      ['parts', '/de/kettingzagen/ms-261/ersatzteile/', parts]
    ];
    for (const [name, expectedPath, page] of seoPages) {
      const title = readTag(page.text, /<title>([\s\S]*?)<\/title>/);
      const description = readTag(page.text, /<meta name="description" content="([^"]*)"/);
      const canonical = readTag(page.text, /<link rel="canonical" href="([^"]*)"/);
      const robots = readTag(page.text, /<meta name="robots" content="([^"]*)"/);
      const h1Count = countMatches(page.text, /<h1[\s>]/g);
      const jsonLd = parseJsonLd(page.text);
      record(`seo.${name}.title`, Boolean(title) && title.length >= 15 && title.length <= 75,
        `Titel (${title ? title.length : 0} tekens): ${title || 'ontbreekt'}`);
      record(`seo.${name}.description`, Boolean(description) && description.length >= 70 && description.length <= 180,
        `Description (${description ? description.length : 0} tekens).`);
      record(`seo.${name}.canonical`, canonical === `https://www.stihldecoder.nl${expectedPath}`,
        `Canonical = ${canonical || 'ontbreekt'}`);
      record(`seo.${name}.robots`, robots === expectedDeRobots,
        `Meta robots = ${robots || 'ontbreekt'} (verwacht: ${expectedDeRobots}; DE_INDEX_APPROVED=${deIndexApproved})`);
      record(`seo.${name}.h1`, h1Count === 1, `Aantal h1 = ${h1Count}`);
      record(`seo.${name}.jsonld`, jsonLd.ok && jsonLd.count >= 1, `JSON-LD blokken = ${jsonLd.count}`);
      record(`seo.${name}.http`, page.status === 200, `HTTP ${page.status}`);
    }

    const deHeaderRobots = String(home.headers.get('x-robots-tag') || '');
    record('seo.de_header_robots',
      deIndexApproved ? !deHeaderRobots.includes('noindex') : deHeaderRobots.includes('noindex'),
      `X-Robots-Tag = ${deHeaderRobots || 'ontbreekt'} (DE_INDEX_APPROVED=${deIndexApproved})`);
    record('seo.search_noindex',
      readTag(searchQuery.text, /<meta name="robots" content="([^"]*)"/) === 'noindex, follow',
      'Zoekresultaten blijven noindex.');
    record('seo.decoder_query_noindex',
      readTag(decoderQuery.text, /<meta name="robots" content="([^"]*)"/) === 'noindex, follow',
      'Decoderuitkomsten blijven noindex.');
    record('seo.decoder_bare_robots',
      readTag(decoderBare.text, /<meta name="robots" content="([^"]*)"/) === expectedDeRobots,
      deIndexApproved
        ? 'Het lege decoderformulier is indexeerbaar na vrijgave.'
        : 'Ook het lege decoderformulier blijft noindex tot vrijgave.');

    // 3. hreflang reciprocity while DE is not approved
    // Only <link rel="alternate" hreflang> counts as a search-engine alternate;
    // the visible language-switch anchor is navigation, not hreflang metadata.
    const alternateRegex = /<link rel="alternate" hreflang="de-DE"/g;
    const deAlternates = countMatches(model.text, alternateRegex) + countMatches(nlModel.text, alternateRegex);
    record('seo.hreflang_gate', process.env.DE_INDEX_APPROVED === 'true' ? deAlternates > 0 : deAlternates === 0,
      process.env.DE_INDEX_APPROVED === 'true'
        ? `hreflang de-DE aanwezig = ${deAlternates}`
        : `Geen hreflang naar noindex DE-pagina's (gevonden: ${deAlternates}).`);

    // 4. Canonical uniqueness across rendered German pages
    const canonicalOf = page => readTag(page.text, /<link rel="canonical" href="([^"]*)"/);
    const uniquePages = { home, model, parts, part, legalHub, imprint, privacy, searchBare, decoderBare, notFound };
    const canonicalValues = Object.values(uniquePages).map(canonicalOf).filter(Boolean);
    record('duplicates.canonical_unique', new Set(canonicalValues).size === canonicalValues.length,
      `Unieke canonicals: ${new Set(canonicalValues).size}/${canonicalValues.length}`);
    record('duplicates.query_canonicalizes',
      canonicalOf(searchQuery) === canonicalOf(searchBare) && canonicalOf(decoderQuery) === canonicalOf(decoderBare),
      `Zoekquery → ${canonicalOf(searchQuery)} · decoderquery → ${canonicalOf(decoderQuery)}`);
    record('duplicates.redirect_imprint', redirectImprint.status === 301 && String(redirectImprint.headers.get('location') || '').endsWith('/de/impressum/'),
      `GET /de/impressum = ${redirectImprint.status}`);
    record('duplicates.redirect_legal', redirectLegal.status === 301 && String(redirectLegal.headers.get('location') || '').endsWith('/de/rechtliches/'),
      `GET /de/rechtliches = ${redirectLegal.status}`);
    record('duplicates.404', notFound.status === 404 &&
      readTag(notFound.text, /<meta name="robots" content="([^"]*)"/) === 'noindex, follow',
      `Onbekend model = HTTP ${notFound.status}, noindex.`);

    // 5. Affiliate link integrity on a real parts page with direct German offers
    const links = parseLinks(parts.text);
    const ebayDe = links.filter(link => /^https:\/\/www\.ebay\.de\//.test(link.href || ''));
    const amazonDe = links.filter(link => /^https:\/\/www\.amazon\.de\//.test(link.href || ''));
    const badEbay = ebayDe.filter((link) => {
      const url = new URL(link.href);
      return url.searchParams.get('mkrid') !== '707-53477-19255-0' ||
        url.searchParams.get('campid') !== '5339245312' ||
        !link.rel.includes('sponsored') || !link.rel.includes('nofollow') || !link.rel.includes('noopener') ||
        link.target !== '_blank';
    });
    const badAmazon = amazonDe.filter((link) => {
      const url = new URL(link.href);
      const tag = url.searchParams.get('tag');
      return !tag || !tag.endsWith('-21') || !link.rel.includes('sponsored') || link.target !== '_blank';
    });
    const hasLocalEbayCreds = Boolean(process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET && process.env.EBAY_EPN_CAMPAIGN_ID);
    const ebayRenderedExpected = Boolean(remoteBase || hasLocalEbayCreds);
    record('affiliate.ebay_de_links', ebayRenderedExpected ? ebayDe.length >= 30 : true,
      ebayRenderedExpected
        ? `Directe eBay.de-links op MS 261 = ${ebayDe.length}`
        : `Lokale shell mist EBAY-credentials (directe eBay.de-links niet gerenderd; Amazon.de=${amazonDe.length})`);
    record('affiliate.ebay_de_parameters', badEbay.length === 0, `Foutieve eBay.de-links = ${badEbay.length}`);
    record('affiliate.amazon_de_parameters', badAmazon.length === 0, `Foutieve Amazon.de-links = ${badAmazon.length}`);
    record('affiliate.rel_all', links.filter(link => /ebay\.(de|nl)|amazon\.(de|nl)/.test(link.href || ''))
      .every(link => link.rel.includes('sponsored') && link.rel.includes('nofollow')),
      'Alle marktplaatslinks hebben rel="sponsored nofollow".');

    // 6. Shipping proof never overstated
    const directButtons = countMatches(parts.text, /data-offer-group="direct"/g);
    const confirmedBlocks = countMatches(parts.text, /data-de-shipping-confirmed="/g);
    const unconfirmedSearch = countMatches(parts.text, /data-de-shipping-unconfirmed="/g);
    const confirmedSummary = parts.text.includes('Lieferung nach Deutschland bestätigt');
    record('shipping.summary_present', confirmedSummary && confirmedBlocks > 0,
      `Bevestigde verzendregels = ${confirmedBlocks}, zoekonly-meldingen = ${unconfirmedSearch}`);
    record('shipping.direct_groups_marked', directButtons >= confirmedBlocks,
      `Directe groepen = ${directButtons}, bevestigde blokken = ${confirmedBlocks}`);
    record('shipping.no_unproven_as_confirmed',
      !/data-de-shipping-unconfirmed="\d+"[\s\S]{0,200}data-offer-group="direct"/.test(parts.text),
      'Onbevestigde zoeklinks staan niet in de directe koopgroep.');

    // 7. Dutch functionality intact
    record('nl.home_http', nlHome.status === 200, `GET / = ${nlHome.status}`);
    record('nl.model_http', nlModel.status === 200 && nlModel.text.includes('STIHL MS 261'), `GET /kettingzagen/ms-261/ = ${nlModel.status}`);
    const nlParts = await fetchPage(`${reportBase}/kettingzagen/ms-261/onderdelen/`);
    record('nl.affiliate_present', /ebay\.nl|amazon\.nl/.test(nlParts.text),
      `NL-onderdelenpagina bevat NL-marktplaatslinks (HTTP ${nlParts.status}).`);
    const deSitemapUrls = countMatches(deSitemap.text, /<loc>[^<]*\/de\//g);
    const sitemapListsDe = sitemap.text.includes('/de/sitemap.xml') || countMatches(sitemap.text, /<loc>[^<]*\/de\//g) > 0;
    const deCacheControl = String(deSitemap.headers.get('cache-control') || '');
    const deHead = await fetch(`${reportBase}/de/sitemap.xml`, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }
    });
    record('seo.sitemap_de_gate',
      deIndexApproved ? (sitemapListsDe && deSitemapUrls >= 480) : (!sitemapListsDe && deSitemapUrls === 0),
      `Aantal /de/-URL's in /de/sitemap.xml = ${deSitemapUrls} (DE_INDEX_APPROVED=${deIndexApproved})`);
    record('seo.sitemap_de_reliability',
      deSitemap.status === 200 && deHead.status === 200 &&
      String(deSitemap.headers.get('content-type') || '').includes('application/xml') &&
      /public/i.test(deCacheControl) && /max-age=\d+/i.test(deCacheControl),
      `GET=${deSitemap.status}, HEAD=${deHead.status}, CT=${deSitemap.headers.get('content-type')}, CC=${deCacheControl || 'ontbreekt'}`);
  } else {
    record('http.skipped', true, 'HTTP-controle overgeslagen met --no-http.');
  }
} catch (error) {
  record('runtime.error', false, String(error && error.message ? error.message : error));
} finally {
  if (server?.child && server.child.exitCode === null) {
    server.child.kill('SIGTERM');
    await new Promise(resolve => setTimeout(resolve, 300));
    if (server.child.exitCode === null) server.child.kill('SIGKILL');
  }
}

const failures = checks.filter(check => !check.ok && !check.launchBlockerOnly);
const openBlockers = checks.filter(check => !check.ok && check.launchBlockerOnly);
const mandatoryBlockers = legalBlockers.filter(blocker => blocker.mandatory);
const launchBlocked = mandatoryBlockers.length > 0 || failures.length > 0;

const report = {
  phase: 'DE-3',
  generated_at: new Date().toISOString(),
  de_index_approved: process.env.DE_INDEX_APPROVED === 'true',
  inventory,
  legal: {
    ready: legalProfile.ready,
    blockers: legalBlockers,
    operator_name: legalProfile.operatorName,
    site: legalProfile.origin
  },
  evidence: {
    ...evidenceSummary,
    refresh_due: isEvidenceRefreshDue(evidenceSummary),
    automatic_refresh: (() => {
      const reportPath = path.join(rootDir, 'data', 'affiliate', 'de4c_refresh_report.json');
      if (!fs.existsSync(reportPath)) return { status: 'NOT_RUN' };
      try {
        const last = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        return {
          last_run: last.generated_at || null,
          last_mode: last.mode || null,
          last_status: last.status || null,
          next_expiry_after_run: last.evidence_after?.next_expiry || null
        };
      } catch {
        return { status: 'UNREADABLE' };
      }
    })()
  },
  checks,
  summary: {
    total: checks.length,
    passed: checks.filter(check => check.ok).length,
    failed: failures.length,
    open_blockers: openBlockers.length,
    launch_blocked: launchBlocked
  },
  remaining_launch_blockers: [
    ...mandatoryBlockers.map(blocker => `Ontbrekend verplicht gegeven: ${blocker.label_de} (${blocker.env_var})`),
    ...openBlockers
      .filter(blocker => blocker.id !== 'legal.profile_complete')
      .map(blocker => `Openstaande lanceerblokkade: ${blocker.id} — ${blocker.detail}`),
    ...(failures.length > 0 ? failures.map(failure => `Mislukte controle: ${failure.id} — ${failure.detail}`) : []),
    ...(process.env.DE_INDEX_APPROVED !== 'true'
      ? ['DE_INDEX_APPROVED staat op false: Duitse pagina\'s blijven noindex tot de inhoudelijke en juridische vrijgave.']
      : [])
  ]
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log('DE-3 launch readiness');
console.log('=====================');
console.log(`Inventaris: DE ${inventory.active_de} actief / ${inventory.ebay_de_parts} onderdelen · NL ${inventory.active_nl} actief · totaal ${inventory.active_total} · ${inventory.pilot_models} pilotmodellen`);
console.log(`Controles: ${report.summary.passed}/${report.summary.total} geslaagd`);
for (const check of checks) {
  console.log(`  ${check.ok ? 'PASS' : 'FAIL'}  ${check.id} — ${check.detail}`);
}
if (report.remaining_launch_blockers.length > 0) {
  console.log('\nResterende lanceerblokkades:');
  for (const blocker of report.remaining_launch_blockers) console.log(`  - ${blocker}`);
}
console.log(`\nRapport: ${path.relative(rootDir, OUT_PATH)}`);

if (failures.length > 0) process.exit(2);
if (requireLaunch && launchBlocked) process.exit(3);
