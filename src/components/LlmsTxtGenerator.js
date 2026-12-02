/**
 * llms.txt generator for STIHLDecoder.nl
 *
 * Phase 103 — experimental supplement to sitemap.xml. The emerging llms.txt
 * convention gives AI crawlers a short, curated map of a site instead of a raw
 * URL list. Everything here is derived from published data via the existing
 * publication rules, so the file cannot advertise unpublished pages.
 */

import { PRIMARY_ORIGIN, DATABASE_MONITOR_PATH } from '../config.js';
import {
  getPublishedCategories,
  INDEXABLE_COMPARISONS,
  isGuidePublished,
  isIntentPublished
} from '../publicationRules.js';
import { AUTHORITY_PAGES } from './AuthorityPagesTemplate.js';

const MAX_MODEL_LINKS = 24;

function absolute(baseUrl, path) {
  return `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

function categoryLabel(slug) {
  return String(slug || '')
    .split('-')
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Builds the llms.txt body.
 * @param {object} database canonical database (models / guides / intent_pages)
 * @param {string} [baseUrl]
 * @returns {string} plain-text markdown
 */
export function generateLlmsTxt(database = {}, baseUrl = PRIMARY_ORIGIN) {
  const models = Array.isArray(database.models) ? database.models : [];
  const guides = (Array.isArray(database.guides) ? database.guides : []).filter(g => isGuidePublished(g.slug));
  const intents = (Array.isArray(database.intent_pages) ? database.intent_pages : []).filter(ip => isIntentPublished(ip.slug));

  // Prefer models that carry a published primary source status; they are the
  // pages the site itself treats as best-evidenced. Never invent an ordering.
  const ranked = models
    .filter(m => m && m.model_name && m.category_slug && m.data_status !== 'EVIDENCE_STORE_LINKED')
    .sort((a, b) => {
      const rank = m => (m.data_status === 'EVIDENCE_STORE_LINKED' ? 0 : (m.provenance?.verification_status === 'PRIMARY_SOURCE_LINKED' ? 2 : 1));
      const diff = rank(b) - rank(a);
      if (diff !== 0) return diff;
      return String(a.model_name).localeCompare(String(b.model_name), 'nl');
    })
    .slice(0, MAX_MODEL_LINKS);

  const lines = [];
  lines.push('# STIHLDecoder.nl');
  lines.push('');
  lines.push('> Onafhankelijke technische naslag voor STIHL serienummers, onderdeelnummers en modeldata.');
  lines.push('> Bronstatus wordt per model zichtbaar gemaakt; de site claimt geen officiële STIHL-affiliatie en geen gegarandeerde pasvorm.');
  lines.push('');

  lines.push('## Kernpagina\'s');
  lines.push('');
  lines.push(`- [Serienummer decoder](${baseUrl}/): serienummer- en typeplaatjecontrole met bronstatus`);
  lines.push(`- [Onderdeelnummers](${baseUrl}/onderdeelnummer/): 11-cijferige onderdeelnummers en serieprefixen`);
  lines.push(`- [Onderzoeksmethodologie](${absolute(baseUrl, '/methodologie/')}): hoe bronnen worden gewogen en wat "bevestigde compatibiliteit" betekent`);
  lines.push(`- [Bronnenoverzicht](${absolute(baseUrl, '/bronnen/')}): gebruikte broncategorieën en de zichtbare statuslabels`);
  lines.push(`- [Database Monitor](${absolute(baseUrl, DATABASE_MONITOR_PATH)}): actuele dekking van de database in aantallen en de datum van de laatste gegevensupdate`);
  lines.push(`- [Auteursprofiel](${absolute(baseUrl, '/auteur/')}): wie de technische inhoud beheert`);
  lines.push('');

  const categories = getPublishedCategories();
  if (categories.length > 0) {
    lines.push('## Machinecategorieën');
    lines.push('');
    for (const slug of categories) {
      lines.push(`- [${categoryLabel(slug)}](${absolute(baseUrl, `/${slug}/`)})`);
    }
    lines.push('');
  }

  if (guides.length > 0) {
    lines.push('## Kennisbank');
    lines.push('');
    for (const guide of guides) {
      const title = guide.title || guide.slug;
      const description = guide.metaDescription || guide.description;
      lines.push(description
        ? `- [${title}](${absolute(baseUrl, `/gidsen/${guide.slug}/`)}): ${description}`
        : `- [${title}](${absolute(baseUrl, `/gidsen/${guide.slug}/`)})`);
    }
    lines.push('');
  }

  if (intents.length > 0) {
    lines.push('## Technische gidsen en intentiepagina\'s');
    lines.push('');
    for (const intent of intents) {
      lines.push(`- [${intent.title || intent.slug}](${absolute(baseUrl, `/${intent.slug}/`)})`);
    }
    lines.push('');
  }

  if (ranked.length > 0) {
    lines.push('## Modellen met zichtbare bronstatus');
    lines.push('');
    for (const model of ranked) {
      const path = `/${model.category_slug}/${model.slug || String(model.id || '').replace(/_/g, '-')}/`;
      const status = model.provenance?.verification_status || model.data_status || 'bronstatus onbekend';
      lines.push(`- [STIHL ${model.model_name}](${absolute(baseUrl, path)}): ${status}`);
    }
    lines.push('');
  }

  if (INDEXABLE_COMPARISONS.length > 0) {
    lines.push('## Vergelijkingen');
    lines.push('');
    for (const comparison of INDEXABLE_COMPARISONS) {
      lines.push(`- [Vergelijking ${comparison}](${absolute(baseUrl, `/vergelijk/${comparison}/`)})`);
    }
    lines.push('');
  }

  lines.push('## Over de site');
  lines.push('');
  for (const page of AUTHORITY_PAGES) {
    lines.push(`- [${page.navLabel || page.title}](${absolute(baseUrl, `/${page.slug}/`)})`);
  }
  lines.push(`- [Privacy- en cookiebeleid](${absolute(baseUrl, '/privacy/')})`);
  lines.push('');

  lines.push('## Toelichting');
  lines.push('');
  lines.push('Dit bestand is een experimentele aanvulling op sitemap.xml en bevat alleen gepubliceerde pagina\'s.');
  lines.push(`De volledige URL-lijst staat in ${baseUrl}/sitemap.xml.`);
  lines.push('Prijzen, voorraad en beoordelingen staan bij de betreffende verkoper en worden hier niet weergegeven.');
  lines.push('');

  return lines.join('\n');
}
