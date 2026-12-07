/**
 * Dynamic Sitemap.xml & Robots.txt Generator for STIHLDecoder.nl
 * Phase 34 SEO Integrity & Sitemap Hardening
 */

import { PRIMARY_ORIGIN } from '../config.js';
import {
  getSafeCategorySlug,
  getSafeModelPartsPath,
  getSafeModelPath,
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
import { isDeIndexApproved, getDePublishedModels, getDeModelPath, getDeModelPartsPath } from '../i18n/dePublication.js';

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

export function generateSitemapXml(baseUrl = PRIMARY_ORIGIN, database = {}) {
  const models = database.models || [];
  const intentPages = database.intent_pages || [];
  const guides = database.guides || [];

  const categories = getPublishedCategories();
  const urls = [];

  // 1. Homepage
  urls.push({ loc: `${baseUrl}/`, priority: '1.0', changefreq: 'daily' });

  // 2. Category Hub Landing Pages
  categories.forEach(cat => {
    urls.push({ loc: `${baseUrl}/${cat}/`, priority: '0.9', changefreq: 'weekly' });
  });

  models.forEach(m => {
    if (m.data_status === 'EVIDENCE_STORE_LINKED') {
      return;
    }
    const modelPath = getSafeModelPath(m);
    const partsPath = getSafeModelPartsPath(m);
    const lastmod = m.content_updated_at || m.updated_at || null;
    if (!modelPath) {
      return;
    }
    urls.push({ loc: `${baseUrl}${modelPath}`, priority: '0.8', changefreq: 'weekly', lastmod });
    if (partsPath && PartCatalogResolver.hasPartsForModel(m, database)) {
      urls.push({ loc: `${baseUrl}${partsPath}`, priority: '0.7', changefreq: 'weekly', lastmod });
    }
  });

  // 3b. German pilot pages (Phase DE-1). Only listed once the German content is
  // approved for indexation: the preview stays out of the sitemap so the Dutch
  // URL count is unchanged and no unapproved page is advertised to crawlers.
  if (isDeIndexApproved()) {
    urls.push({ loc: `${baseUrl}/de/`, priority: '0.9', changefreq: 'weekly' });
    urls.push({ loc: `${baseUrl}/de/impressum/`, priority: '0.3', changefreq: 'yearly' });
    urls.push({ loc: `${baseUrl}/de/datenschutz/`, priority: '0.3', changefreq: 'yearly' });
    getDePublishedModels(database).forEach((model) => {
      const deModelPath = getDeModelPath(model);
      const dePartsPath = getDeModelPartsPath(model);
      if (!deModelPath) return;
      urls.push({ loc: `${baseUrl}${deModelPath}`, priority: '0.7', changefreq: 'weekly' });
      if (dePartsPath && PartCatalogResolver.hasPartsForModel(model, database)) {
        urls.push({ loc: `${baseUrl}${dePartsPath}`, priority: '0.6', changefreq: 'weekly' });
      }
    });
  }

  // 4. Comparison Pages
  INDEXABLE_COMPARISONS.forEach(comp => {
    urls.push({ loc: `${baseUrl}/vergelijk/${comp}/`, priority: '0.8', changefreq: 'weekly' });
  });

  // 5. Intent Landing Pages (PUBLISHED only)
  intentPages.forEach(ip => {
    if (!isIntentPublished(ip.slug)) return;
    const lastmod = ip.updated_at || null;
    urls.push({ loc: `${baseUrl}/${ip.slug}/`, priority: '0.8', changefreq: 'monthly', lastmod });
  });

  // 6. Guides (PUBLISHED only)
  guides.forEach(g => {
    if (!isGuidePublished(g.slug)) return;
    const lastmod = g.updated_at || null;
    urls.push({ loc: `${baseUrl}/gidsen/${g.slug}/`, priority: '0.7', changefreq: 'monthly', lastmod });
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
    urls.push({ loc: `${baseUrl}/${slug}/`, priority: '0.6', changefreq: 'monthly' });
  });

  // 8. Parts Hub
  urls.push({ loc: `${baseUrl}${DATABASE_MONITOR_PATH}`, priority: '0.6', changefreq: 'weekly' });
  urls.push({ loc: `${baseUrl}/onderdeelnummer/`, priority: '0.7', changefreq: 'monthly' });

  // 9. Canonical Part Series Hubs
  const seriesCodes = getCanonicalPartSeriesCodes(database);
  seriesCodes.forEach(code => {
    urls.push({ loc: `${baseUrl}/onderdeelnummer/stihl-${code}/`, priority: '0.6', changefreq: 'monthly' });
  });

  // 10. Individual Part Indexation (Explicit Allowlist: 50 Pilot + Phase 56A Expansion)
  const indexableParts = getAllIndexablePartsList();
  indexableParts.forEach(p => {
    urls.push({ loc: `${baseUrl}/onderdeelnummer/${p.part_number}/`, priority: '0.6', changefreq: 'monthly' });
  });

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

function renderRobotsGroup(userAgent) {
  const disallowLines = DISALLOWED_PATHS.map(p => `Disallow: ${p}`).join('\n');
  return `User-agent: ${userAgent}\nAllow: /\n${disallowLines}`;
}

export function generateRobotsTxt(baseUrl = PRIMARY_ORIGIN) {
  const groups = [renderRobotsGroup('*'), ...AI_CRAWLER_USER_AGENTS.map(renderRobotsGroup)];

  return `${groups.join('\n\n')}

# Experimentele aanvulling voor AI-assistenten: ${baseUrl}/llms.txt
Sitemap: ${baseUrl}/sitemap.xml`;
}
