/**
 * Centralized Schema.org Structured Data Engine for STIHLDecoder.nl
 * Phase 34 SEO Integrity & Structured Data Hardening
 * Phase 103 — Authority & semantic expansion (Organization, Person, ProductModel,
 * CollectionPage/ItemList, ProfilePage, publisher/author bindings).
 */

import { PRIMARY_ORIGIN, SITE_AUTHOR, SITE_CONTENT_REVIEWED } from '../config.js';
import {
  getSerialLocationAnswer,
  getSafeCategorySlug,
  shouldPublishProductSchema,
  isGuidePublished,
  isIntentPublished
} from '../publicationRules.js';
import { normalizePublicEvidenceModelKey } from '../publicEvidence.js';

function buildSafeProductProperties(publicEvidenceFields = {}) {
  const properties = [];
  const addProperty = (name, field, formatter = (value, unit) => unit ? `${value} ${unit}` : `${value}`) => {
    const entry = publicEvidenceFields[field];
    if (!entry || !entry.single_value_eligible || entry.value == null) return;
    properties.push({
      '@type': 'PropertyValue',
      'name': name,
      'value': formatter(entry.value, entry.unit)
    });
  };

  addProperty('Motorinhoud', 'displacement_cc', (value) => `${value} cc`);
  addProperty('Vermogen', 'power_kw', (value) => `${value} kW`);
  addProperty('Cilinderboring', 'bore_mm', (value) => `${value} mm`);
  addProperty('Slag', 'stroke_mm', (value) => `${value} mm`);
  addProperty('Stationair toerental', 'idle_speed_rpm', (value) => `${value} rpm`);
  addProperty('Elektrodenafstand', 'electrode_gap_mm', (value) => `${value} mm`);
  addProperty('Brandstoftank', 'fuel_tank_l', (value) => `${value} l`);
  addProperty('Kettingolietank', 'oil_tank_l', (value) => `${value} l`);
  addProperty('Ontsteking luchtspleet', 'ignition_air_gap_mm', (value) => `${value}`);
  addProperty('Startkoord', 'starter_rope_spec', (value) => `${value}`);
  addProperty('Carburateur', 'carburetor_type', (value) => `${value}`);
  addProperty('Carburateur H-instelling', 'carb_h_setting', (value) => `${value}`);
  addProperty('Carburateur L-instelling', 'carb_l_setting', (value) => `${value}`);
  addProperty('Aandraaimoment vliegwiel', 'torque_flywheel_nm', (value) => `${value} Nm`);
  addProperty('Aandraaimoment koppeling', 'torque_clutch_nm', (value) => `${value} Nm`);

  const sparkPlug = publicEvidenceFields.spark_plug;
  if (sparkPlug?.single_value_eligible && sparkPlug.value) {
    properties.push({
      '@type': 'PropertyValue',
      'name': 'Bougie',
      'value': sparkPlug.value
    });
  }

  return properties;
}

/**
 * Site-wide organization entity. `sameAs` is deliberately omitted: no
 * third-party profile has been verified as owned, and inventing one would be a
 * false entity claim.
 */
function buildOrganizationNode(baseUrl) {
  return {
    '@type': 'Organization',
    '@id': `${baseUrl}/#organization`,
    'name': 'STIHLDecoder.nl',
    'url': `${baseUrl}/`,
    'logo': `${baseUrl}/favicon-192x192.png`,
    'description': 'Onafhankelijke technische naslag voor STIHL serienummers, onderdeelnummers en modeldata met zichtbare bronstatus. Niet verbonden aan of goedgekeurd door STIHL.',
    'disambiguatingDescription': 'STIHLDecoder.nl is een onafhankelijke website zonder officiële band met de STIHL Groep. Merknamen zijn eigendom van hun respectieve eigenaren.',
    'knowsAbout': [
      'STIHL serienummers',
      'STIHL onderdeelnummers',
      'STIHL modelidentificatie',
      'gietklokken op gietstukken',
      'bronverificatie van technische documentatie'
    ]
  };
}

function buildAuthorNode(baseUrl) {
  return {
    '@type': 'Person',
    '@id': `${baseUrl}${SITE_AUTHOR.path}#person`,
    'name': SITE_AUTHOR.name,
    'url': `${baseUrl}${SITE_AUTHOR.path}`,
    'description': `${SITE_AUTHOR.role} bij STIHLDecoder.nl.`,
    'knowsAbout': [
      'STIHL serienummers',
      'STIHL onderdeelnummers',
      'reparatie en verkoop van gemotoriseerde tuinmachines'
    ],
    'worksFor': { '@id': `${baseUrl}/#organization` }
  };
}

function buildWebSiteNode(baseUrl) {
  return {
    '@type': 'WebSite',
    '@id': `${baseUrl}/#website`,
    'url': `${baseUrl}/`,
    'name': 'STIHLDecoder.nl',
    'alternateName': ['STIHL Decoder', 'stihldecoder.nl'],
    'inLanguage': 'nl-NL',
    'publisher': { '@id': `${baseUrl}/#organization` }
    // No SearchAction: the site has no public search-results URL that matches
    // the required ?q={search_term_string} template, so emitting one would be
    // a false capability claim.
  };
}

const AUTHORITY_PAGE_TYPES = Object.freeze({
  over: 'AboutPage',
  contact: 'ContactPage',
  methodologie: 'WebPage',
  bronnen: 'CollectionPage',
  auteur: 'ProfilePage',
  onafhankelijkheid: 'WebPage',
  'affiliate-transparantie': 'WebPage',
  correcties: 'WebPage'
});

export function buildStructuredData({
  pageType,
  model,
  guide,
  intent,
  publicEvidence = null,
  breadcrumbs = [],
  url,
  category = null,
  models = [],
  authoritySlug = null,
  pageTitle = null,
  pageDescription = null,
  dateModified = null,
  faqItems = []
}) {
  const baseUrl = PRIMARY_ORIGIN;
  const canonicalUrl = url || baseUrl;
  const graph = [];

  // 0. Site-wide entities (Organization + WebSite) referenced by @id elsewhere.
  graph.push(buildOrganizationNode(baseUrl));
  graph.push(buildWebSiteNode(baseUrl));

  // 1. BreadcrumbList Schema (Every Page)
  if (breadcrumbs && breadcrumbs.length > 0) {
    graph.push({
      '@type': 'BreadcrumbList',
      'itemListElement': breadcrumbs.map((b, index) => ({
        '@type': 'ListItem',
        'position': index + 1,
        'name': b.name,
        'item': b.url ? (b.url.startsWith('http') ? b.url : `${baseUrl}${b.url}`) : baseUrl
      }))
    });
  }

  // 2. Decoder / tool schema (Homepage & Core Tool Pages)
  if (pageType === 'decoder' || pageType === 'home') {
    graph.push({
      '@type': 'WebApplication',
      'name': 'STIHLDecoder.nl — Serienummer & Machine Decoder',
      'url': `${baseUrl}/`,
      'applicationCategory': 'UtilitiesApplication',
      'operatingSystem': 'All',
      'browserRequirements': 'Requires JavaScript and HTML5 support',
      'description': 'Onafhankelijke online decoder voor serienummercontrole, typeplaatjecontrole en transparante bronstatus van STIHL modeldata.',
      'publisher': { '@id': `${baseUrl}/#organization` },
      'isPartOf': { '@id': `${baseUrl}/#website` }
    });
  }

  // 3. Model Page Schemas
  if (pageType === 'model' && model) {
    const categorySlug = getSafeCategorySlug(model);
    const requestedModelKey = publicEvidence?.modelKey;
    const modelKey = normalizePublicEvidenceModelKey(model.slug || model.id || model.model_name);
    const evidenceBindingMatches = !requestedModelKey
      || normalizePublicEvidenceModelKey(requestedModelKey) === modelKey;
    const publicEvidenceFields = evidenceBindingMatches ? (publicEvidence?.fields || {}) : {};
    const safeProductProperties = buildSafeProductProperties(publicEvidenceFields);
    const modelName = `STIHL ${model.model_name}`;

    // TechArticle: the citable technical explainer for this model.
    graph.push({
      '@type': 'TechArticle',
      'headline': `${modelName} Modeldata, bronstatus & serienummergids`,
      'description': `Bekijk de bekende modeldata van ${modelName} met zichtbare bronstatus en aanwijzingen voor serienummer- en typeplaatjecontrole.`,
      'url': canonicalUrl,
      'inLanguage': 'nl-NL',
      'author': { '@id': `${baseUrl}${SITE_AUTHOR.path}#person` },
      'publisher': { '@id': `${baseUrl}/#organization` },
      'isPartOf': { '@id': `${baseUrl}/#website` },
      'about': { '@type': 'ProductModel', 'name': modelName }
    });

    // ProductModel: the datasheet entity. Carries no price, offer, rating or
    // availability — only evidence-gated technical properties.
    const productModel = {
      '@type': 'ProductModel',
      'name': modelName,
      'category': model.category || 'Tuinmachine',
      'brand': { '@type': 'Brand', 'name': 'STIHL' },
      'manufacturer': { '@type': 'Organization', 'name': 'STIHL' }
    };
    if (model.slug) productModel.url = canonicalUrl;
    if (safeProductProperties.length > 0) {
      productModel.additionalProperty = safeProductProperties;
    }
    graph.push(productModel);

    const productGate = shouldPublishProductSchema(model);
    if (productGate.allowed && safeProductProperties.length > 0) {
      const descParts = [modelName];
      if (publicEvidenceFields.displacement_cc?.single_value_eligible) {
        descParts.push(`met ${publicEvidenceFields.displacement_cc.value} cc motor`);
      } else if (model.battery_system || model.voltage_v) {
        descParts.push('met accu-aandrijving');
      }

      if (publicEvidenceFields.power_kw?.single_value_eligible) {
        descParts.push(`en ${publicEvidenceFields.power_kw.value} kW vermogen`);
      }
      descParts.push('.');

      graph.push({
        '@type': 'Product',
        'name': modelName,
        'category': model.category || 'Tuinmachine',
        'description': descParts.join(' '),
        'brand': { '@type': 'Brand', 'name': 'STIHL' },
        'additionalProperty': safeProductProperties
      });
    }

    const knownPeriod = model.production_years || (model.production_start_year ? `${model.production_start_year} - ${model.production_end_year || 'heden'}` : null) || model.year_introduced || model.production_period || null;
    const faqs = [];
    const seenFaqQuestions = new Set();
    const pushFaq = (question, answer) => {
      const q = String(question || '').trim();
      const a = String(answer || '').trim();
      if (!q || !a || seenFaqQuestions.has(q)) return;
      seenFaqQuestions.add(q);
      faqs.push({
        '@type': 'Question',
        'name': q,
        'acceptedAnswer': {
          '@type': 'Answer',
          'text': a
        }
      });
    };
    if (Array.isArray(faqItems)) {
      for (const item of faqItems) {
        pushFaq(item?.question || item?.name, item?.answer || item?.text);
      }
    }
    if (knownPeriod) {
      pushFaq(
        `Hoe oud is mijn ${modelName}?`,
        `De ${modelName} heeft een bekende productieperiode (${knownPeriod}). Het exacte bouwjaar van uw machine kan worden afgelezen op het fabriekstypeplaatje of via de gietklok (maand-/jaarstempel) op het carter.`
      );
    }
    pushFaq(
      `Waar vind ik het serienummer van de ${modelName}?`,
      getSerialLocationAnswer(categorySlug)
    );

    graph.push({
      '@type': 'FAQPage',
      'mainEntity': faqs
    });
  }

  // 4. Guide / Article Page Schemas (PUBLISHED ONLY)
  if (pageType === 'guide' && guide && isGuidePublished(guide.slug)) {
    const article = {
      '@type': 'TechArticle',
      'headline': guide.title,
      'description': guide.metaDescription || guide.description,
      'url': canonicalUrl,
      'inLanguage': 'nl-NL',
      'author': { '@id': `${baseUrl}${SITE_AUTHOR.path}#person` },
      'publisher': { '@id': `${baseUrl}/#organization` },
      'isPartOf': { '@id': `${baseUrl}/#website` }
    };
    if (dateModified) article.dateModified = dateModified;

    graph.push(article);

    if (guide.faq && Array.isArray(guide.faq) && guide.faq.length > 0) {
      graph.push({
        '@type': 'FAQPage',
        'mainEntity': guide.faq.map(item => ({
          '@type': 'Question',
          'name': item.question,
          'acceptedAnswer': {
            '@type': 'Answer',
            'text': item.answer
          }
        }))
      });
    }
  }

  // 5. Intent Page Schemas (PUBLISHED ONLY)
  if (pageType === 'intent' && intent && isIntentPublished(intent.slug)) {
    graph.push({
      '@type': 'TechArticle',
      'headline': intent.title,
      'description': intent.description,
      'url': canonicalUrl,
      'inLanguage': 'nl-NL',
      'author': { '@id': `${baseUrl}${SITE_AUTHOR.path}#person` },
      'publisher': { '@id': `${baseUrl}/#organization` }
    });
  }

  // 6. Category Hub (CollectionPage + ItemList of the models shown on the page)
  if (pageType === 'category') {
    const categoryName = category?.name || 'STIHL modellen';
    const collection = {
      '@type': 'CollectionPage',
      'name': `${categoryName} — modellenoverzicht`,
      'description': pageDescription || `Overzicht van ${categoryName} met zichtbare bronstatus en serienummeraanwijzingen.`,
      'url': canonicalUrl,
      'inLanguage': 'nl-NL',
      'isPartOf': { '@id': `${baseUrl}/#website` },
      'publisher': { '@id': `${baseUrl}/#organization` }
    };
    if (Array.isArray(models) && models.length > 0) {
      collection.mainEntity = {
        '@type': 'ItemList',
        'numberOfItems': models.length,
        'itemListElement': models.slice(0, 100).map((entry, index) => ({
          '@type': 'ListItem',
          'position': index + 1,
          'name': `STIHL ${entry.model_name || entry.slug}`,
          'url': `${baseUrl}/${entry.category_slug || category?.slug || ''}/${entry.slug || entry.id}/`
        }))
      };
    }
    graph.push(collection);
  }

  // 7. Authority / trust pages (About, Contact, Methodology, Sources, Author, ...)
  if (pageType === 'authority' && authoritySlug) {
    const type = AUTHORITY_PAGE_TYPES[authoritySlug] || 'WebPage';
    const node = {
      '@type': type,
      'name': pageTitle || authoritySlug,
      'description': pageDescription || undefined,
      'url': canonicalUrl,
      'inLanguage': 'nl-NL',
      'isPartOf': { '@id': `${baseUrl}/#website` },
      'publisher': { '@id': `${baseUrl}/#organization` },
      'dateModified': dateModified || SITE_CONTENT_REVIEWED
    };
    if (authoritySlug === 'auteur') {
      node.mainEntity = buildAuthorNode(baseUrl);
    }
    if (authoritySlug === 'over' || authoritySlug === 'onafhankelijkheid') {
      node.about = { '@id': `${baseUrl}/#organization` };
    }
    graph.push(node);
  }

  // 8. Model Parts Page Schemas (Phase 54C)
  if (pageType === 'model-parts') {
    graph.push({
      '@type': 'WebPage',
      'name': intent?.title || `STIHL ${model?.model_name || ''} Onderdelen`,
      'description': intent?.description || '',
      'url': canonicalUrl,
      'inLanguage': 'nl-NL'
    });
  }

  return {
    '@context': 'https://schema.org',
    '@graph': graph
  };
}
