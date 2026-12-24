/**
 * Dynamic Sitemap.xml & Robots.txt Generator for STIHLDecoder.nl
 * Phase 34 SEO Integrity & Sitemap Hardening
 * Phase DE-6 — split Dutch/German sitemaps behind one sitemap index.
 */

import { PRIMARY_ORIGIN } from '../config.js';
import {
  getSafeCategorySlug,
  getSafeModelPartsPath,
  getSafeModelPath,
  getSafeModelSlug,
  INDEXABLE_COMPARISONS,
  isGuidePublished,
  isIntentPublished,
  getPublishedCategories,
  getCanonicalPartSeriesCodes
} from '../publicationRules.js';
import { PartCatalogResolver } from '../parts/PartCatalogResolver.js';
import { getAllIndexablePartsList } from '../seo/PartIndexationRegistry.js';
import { getPartIndexationPilotList } from '../seo/PartIndexationPilot.js';
import { AUTHORITY_PAGES } from './AuthorityPagesTemplate.js';
import { DATABASE_MONITOR_PATH } from '../config.js';
import { isDeIndexApproved, getDeIndexableModels, getDeModelPath, getDeModelPartsPath, getDePartPath, APPROVED_LINKED_INDEXABLE_SLUGS } from '../i18n/dePublication.js';
import { getDeIndexablePartNumbers } from './de/dePartIndexation.js';
import { getAllRepairAuthorityEntries } from '../repair/RepairAuthorityCatalog.js';
import { DE_START_GUIDE_PATH } from '../content/guides/de/startGuide.js';

// AI-crawlers die expliciet bevestigd mogen crawlen. De privéroutes blijven
// ook voor deze groepen geblokkeerd, zodat een expliciete allow geen
// /admin/, /api/ of /intern/ openbaar maakt.
const AI_CRAWLER_USER_AGENTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-User',
  'PerplexityBot',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'Bingbot'
];

const DISALLOWED_PATHS = ['/admin/', '/api/', '/intern/'];

export const SITEMAP_PATHS = Object.freeze({
  index: '/sitemap.xml',
  dutch: '/sitemap-nl.xml',
  german: '/de/sitemap.xml'
});

/**
 * Phase DE-7 — Dutch model pages that are live, indexable and self-canonical but
 * whose canonical record is `EVIDENCE_STORE_LINKED`, so the catalog-wide skip in
 * `buildSitemapEntries` hid them from the Dutch sitemap.
 *
 * The list stays explicit on purpose. A linked record is not automatically a
 * page worth advertising: only pages verified to answer HTTP 200, to carry
 * `index, follow`, to canonicalise to themselves and to list a documented parts
 * catalog belong here. That keeps the sitemap a curated set instead of a dump of
 * every linked record.
 */
export const NL_SITEMAP_EXTRA_MODEL_SLUGS = APPROVED_LINKED_INDEXABLE_SLUGS;

const NL_SITEMAP_EXTRA_MODEL_SLUG_SET = new Set(NL_SITEMAP_EXTRA_MODEL_SLUGS);

export function collectSitemapDiagnostics(database = {}) {
  const models = database.models || [];
  const categoryMissingModels = [];

  for (const model of models) {
    if (!getSafeCategorySlug(model)) {
      categoryMissingModels.push({
        slug: model.slug || model.id?.replace(/_/g, '-') || null,
        model_name: model.model_name || null,
        reason: 'CATEGORY_MISSING'
      });
    }
  }

  return {
    categoryMissingModels
  };
}

/**
 * Builds every sitemap-ready URL once, tagged with the language whose sitemap
 * it belongs to. One collection keeps the Dutch and German sitemaps from ever
 * drifting apart: both are views on the same source of truth.
 *
 * @param {string} baseUrl
 * @param {Object} database
 * @returns {Array<{loc: string, priority: string, changefreq: string, lastmod?: string, scope: 'nl'|'de'}>}
 */
function buildSitemapEntries(baseUrl = PRIMARY_ORIGIN, database = {}) {
  const models = database.models || [];
  const intentPages = database.intent_pages || [];
  const guides = database.guides || [];

  const categories = getPublishedCategories();
  const entries = [];

  /**
   * @param {Object} entry
   * @param {'nl'|'de'} [scope]
   */
  const add = (entry, scope = 'nl') => {
    entries.push({ ...entry, scope });
  };

  // 1. Homepage
  add({ loc: `${baseUrl}/`, priority: '1.0', changefreq: 'daily' });

  // 2. Category Hub Landing Pages
  categories.forEach(cat => {
    add({ loc: `${baseUrl}/${cat}/`, priority: '0.9', changefreq: 'weekly' });
  });

  models.forEach(m => {
    // A linked record normally stays out of the sitemap; the four DE-7 pages are
    // the verified exception (see NL_SITEMAP_EXTRA_MODEL_SLUGS).
    if (m.data_status === 'EVIDENCE_STORE_LINKED' && !NL_SITEMAP_EXTRA_MODEL_SLUG_SET.has(getSafeModelSlug(m))) {
      return;
    }
    const modelPath = getSafeModelPath(m);
    const partsPath = getSafeModelPartsPath(m);
    const lastmod = m.content_updated_at || m.updated_at || null;
    if (!modelPath) {
      return;
    }
    add({ loc: `${baseUrl}${modelPath}`, priority: '0.8', changefreq: 'weekly', lastmod });
    if (partsPath && PartCatalogResolver.hasPartsForModel(m, database)) {
      add({ loc: `${baseUrl}${partsPath}`, priority: '0.7', changefreq: 'weekly', lastmod });
    }
  });

  // 3b. German pages (Phase DE-1, DE-6). Only listed once the German content is
  // approved for indexation: while the gate is closed these URLs answer
  // `noindex` and must not be advertised to crawlers.
  if (isDeIndexApproved()) {
    add({ loc: `${baseUrl}/de/`, priority: '0.9', changefreq: 'weekly' }, 'de');
    add({ loc: `${baseUrl}/de/stoerungen/`, priority: '0.8', changefreq: 'weekly' }, 'de');
    add({ loc: `${baseUrl}/de/impressum/`, priority: '0.3', changefreq: 'yearly' }, 'de');
    add({ loc: `${baseUrl}/de/datenschutz/`, priority: '0.3', changefreq: 'yearly' }, 'de');
    getDeIndexableModels(database).forEach((model) => {
      const deModelPath = getDeModelPath(model);
      const dePartsPath = getDeModelPartsPath(model);
      if (!deModelPath) return;
      add({ loc: `${baseUrl}${deModelPath}`, priority: '0.7', changefreq: 'weekly' }, 'de');
      if (dePartsPath && PartCatalogResolver.hasPartsForModel(model, database)) {
        add({ loc: `${baseUrl}${dePartsPath}`, priority: '0.6', changefreq: 'weekly' }, 'de');
      }
    });
    // Wave 8M (§3): Individual German part pages passing quality & DE buy gates.
    getDeIndexablePartNumbers(database).forEach((partNumber) => {
      const dePartPath = getDePartPath(partNumber);
      if (dePartPath) {
        add({ loc: `${baseUrl}${dePartPath}`, priority: '0.5', changefreq: 'monthly' }, 'de');
      }
    });
    getAllRepairAuthorityEntries().forEach((entry) => {
      add({ loc: `${baseUrl}${entry.dePath}`, priority: '0.75', changefreq: 'monthly' }, 'de');
    });
    add({ loc: `${baseUrl}${DE_START_GUIDE_PATH}`, priority: '0.8', changefreq: 'monthly', lastmod: '2026-12-24' }, 'de');
  }

  // Central NL Repair Symptom Finder (Wave 9B) & 15 High-Intent Repair Authority Pages (Wave 9C)
  add({ loc: `${baseUrl}/storingen/`, priority: '0.8', changefreq: 'weekly' });
  getAllRepairAuthorityEntries().forEach((entry) => {
    add({ loc: `${baseUrl}${entry.nlPath}`, priority: '0.75', changefreq: 'monthly' });
  });

  // 4. Comparison Pages
  INDEXABLE_COMPARISONS.forEach(comp => {
    add({ loc: `${baseUrl}/vergelijk/${comp}/`, priority: '0.8', changefreq: 'weekly' });
  });

  // 5. Intent Landing Pages (PUBLISHED only)
  intentPages.forEach(ip => {
    if (!isIntentPublished(ip.slug)) return;
    const lastmod = ip.updated_at || null;
    add({ loc: `${baseUrl}/${ip.slug}/`, priority: '0.8', changefreq: 'monthly', lastmod });
  });

  // 6. Guides (PUBLISHED only)
  guides.forEach(g => {
    if (!isGuidePublished(g.slug)) return;
    const lastmod = g.updated_at || null;
    add({ loc: `${baseUrl}/gidsen/${g.slug}/`, priority: '0.7', changefreq: 'monthly', lastmod });
  });

  // 7. Authority & Trust Pages (Over, Contact, Methodologie, Bronnen, Auteur,
  //    Onafhankelijkheid, Affiliate-transparantie, Correcties).
  //    Redactionele pagina's zonder betrouwbare wijzigingsdatum: bewust geen
  //    lastmod, zodat er geen datum wordt verzonnen.
  const authorityPages = Array.isArray(AUTHORITY_PAGES) ? AUTHORITY_PAGES : [];
  const seenAuthoritySlugs = new Set();
  authorityPages.forEach(page => {
    const rawSlug = typeof page?.slug === 'string' ? page.slug : '';
    const slug = rawSlug.replace(/^\/+|\/+$/g, '');
    if (!slug || seenAuthoritySlugs.has(slug)) return;
    seenAuthoritySlugs.add(slug);
    add({ loc: `${baseUrl}/${slug}/`, priority: '0.6', changefreq: 'monthly' });
  });

  // 8. Parts Hub
  add({ loc: `${baseUrl}${DATABASE_MONITOR_PATH}`, priority: '0.6', changefreq: 'weekly' });
  add({ loc: `${baseUrl}/onderdeelnummer/`, priority: '0.7', changefreq: 'monthly' });

  // 9. Canonical Part Series Hubs
  const seriesCodes = getCanonicalPartSeriesCodes(database);
  seriesCodes.forEach(code => {
    add({ loc: `${baseUrl}/onderdeelnummer/stihl-${code}/`, priority: '0.6', changefreq: 'monthly' });
  });

  // 10. Individual Part Indexation (Explicit Allowlist: 50 Pilot + Phase 56A Expansion)
  const indexableParts = getAllIndexablePartsList();
  indexableParts.forEach(p => {
    add({ loc: `${baseUrl}/onderdeelnummer/${p.part_number}/`, priority: '0.6', changefreq: 'monthly' });
  });

  return entries;
}

/**
 * Renders one `<urlset>` document.
 * @param {Array<Object>} urls
 * @returns {string}
 */
function renderUrlset(urls = []) {
  // Build XML string with lastmod support only when authentic timestamp exists
  const urlXml = urls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>${u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : ''}
  </url>`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlXml}
</urlset>`;
}

/**
 * The complete sitemap as a single urlset. Kept for callers and audits that
 * inspect the whole indexable surface at once; the public `/sitemap.xml` is the
 * sitemap index below.
 *
 * @param {string} [baseUrl]
 * @param {Object} [database]
 * @returns {string}
 */
export function generateSitemapXml(baseUrl = PRIMARY_ORIGIN, database = {}) {
  return renderUrlset(buildSitemapEntries(baseUrl, database));
}

/**
 * Dutch-only sitemap: every Dutch URL without the German translation set.
 * @param {string} [baseUrl]
 * @param {Object} [database]
 * @returns {string}
 */
export function generateNlSitemapXml(baseUrl = PRIMARY_ORIGIN, database = {}) {
  return renderUrlset(buildSitemapEntries(baseUrl, database).filter(entry => entry.scope !== 'de'));
}

/**
 * German-only sitemap. Empty (but valid) while the German indexation gate is
 * closed, so the sitemap can never advertise a noindex page.
 *
 * @param {string} [baseUrl]
 * @param {Object} [database]
 * @returns {string}
 */
export function generateDeSitemapXml(baseUrl = PRIMARY_ORIGIN, database = {}) {
  if (!isDeIndexApproved()) return renderUrlset([]);
  const base = String(baseUrl || PRIMARY_ORIGIN).replace(/\/+$/, '');
  return renderUrlset(
    buildSitemapEntries(base, database)
      .filter(entry => entry.scope === 'de')
      // The German sitemap only ever lists URLs below /de/.
      .filter(entry => entry.loc === `${base}/de/` || entry.loc.startsWith(`${base}/de/`))
  );
}

/**
 * Sitemap index at `/sitemap.xml`: one entry per language sitemap.
 *
 * @param {string} [baseUrl]
 * @param {Object} [database]
 * @returns {string}
 */
export function generateSitemapIndexXml(baseUrl = PRIMARY_ORIGIN, database = {}) {
  const base = String(baseUrl || PRIMARY_ORIGIN).replace(/\/+$/, '');
  const sitemaps = [`${base}${SITEMAP_PATHS.dutch}`];
  // An empty German sitemap is valid, but referencing it while the German pages
  // are noindex would only invite a "no URLs" warning. It is listed as soon as
  // the pages may be indexed.
  if (isDeIndexApproved() && generateDeSitemapXml(base, database).includes('<loc>')) {
    sitemaps.push(`${base}${SITEMAP_PATHS.german}`);
  }
  const sitemapXml = sitemaps.map(loc => `  <sitemap>\n    <loc>${loc}</loc>\n  </sitemap>`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapXml}
</sitemapindex>`;
}

function renderRobotsGroup(userAgent) {
  const disallowLines = DISALLOWED_PATHS.map(p => `Disallow: ${p}`).join('\n');
  return `User-agent: ${userAgent}\nAllow: /\n${disallowLines}`;
}

export function generateRobotsTxt(baseUrl = PRIMARY_ORIGIN) {
  const groups = [renderRobotsGroup('*'), ...AI_CRAWLER_USER_AGENTS.map(renderRobotsGroup)];
  const sitemapLines = [`Sitemap: ${baseUrl}${SITEMAP_PATHS.index}`];
  if (isDeIndexApproved()) {
    sitemapLines.push(`Sitemap: ${baseUrl}${SITEMAP_PATHS.german}`);
  }

  return `${groups.join('\n\n')}

# Experimentele aanvulling voor AI-assistenten: ${baseUrl}/llms.txt
${sitemapLines.join('\n')}`;
}
