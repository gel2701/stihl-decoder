/**
 * Video Commerce bridge.
 *
 * Reuses the existing STIHLDecoder engine — never a second affiliate engine:
 *  - product identity: VideoCommerceRegistry.resolveProductIdentity
 *  - offers: IntelligentPartsSearchEngine.getPartAffiliateOffers + the existing
 *    VideoProductResolver.isOfferEligibleForMarket market gate
 *  - descriptions, UTM links and pinned comments:
 *    YouTubeDescriptionGenerator.generateYouTubeDescriptions /
 *    buildVideoAffiliateUrl / withYoutubeUtm
 *  - publication date and VideoObject validation:
 *    InstructionVideo.validateUploadDateTime / validateVideoObjectMetadata
 *  - dashboard profile validation: VideoCommerceRegistry.validateVideoProfileInput
 *
 * Only ACTIVE, verified, market-eligible offers appear as buy links. Every
 * other product gets a durable link to its existing STIHLDecoder page.
 * Two-Gate, market terms and the Activation-First policy stay unchanged.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT } from './paths.mjs';
import { normalizeText, nowIso, readJson, round } from './util.mjs';
import { loadSettings, getSecret } from './settings.mjs';
import { getProject, updateProject } from './projects.mjs';
import { computeProjectTimeline } from './render.mjs';
import { translateUnit, normalizeSourceLanguage } from './translate.mjs';
import { AMAZON_ASSOCIATES_DISCLOSURE_EN } from '../../src/affiliate/AffiliateDisclosure.js';
import { naturalProjectTitle } from './titles.mjs';
import { selectGscKeywords } from './gsc.mjs';

if (process.env.EBAY_ENABLED === undefined) process.env.EBAY_ENABLED = 'true';

let engine = null;

async function loadEngine() {
  if (engine) return engine;
  const [registry, resolver, search, generator, instruction, disclosure, attribution] = await Promise.all([
    import('../../src/video/VideoCommerceRegistry.js'),
    import('../../src/video/VideoProductResolver.js'),
    import('../../src/search/IntelligentPartsSearchEngine.js'),
    import('../../src/video/YouTubeDescriptionGenerator.js'),
    import('../../src/components/InstructionVideo.js'),
    import('../../src/affiliate/AffiliateDisclosure.js'),
    import('../../src/affiliate/Attribution.js')
  ]);
  let partResolver = null;
  try { partResolver = (await import('../../src/parts/PartCatalogResolver.js')).PartCatalogResolver; } catch { /* optional */ }
  engine = { registry, resolver, search, generator, instruction, disclosure, attribution, partResolver };
  return engine;
}

let partsCache = null;
function loadParts() {
  if (partsCache) return partsCache;
  const raw = readJson(path.join(REPO_ROOT, 'data', 'parts_catalog.json'), null);
  partsCache = Array.isArray(raw) ? raw : (raw?.parts || []);
  return partsCache;
}

export async function onlineCommerceStatus() {
  const settings = loadSettings();
  return {
    dashboard_base_url: settings.dashboardBaseUrl,
    dashboard_admin_key_configured: Boolean(getSecret('DASHBOARD_ADMIN_KEY')),
    youtube_api_key_configured: Boolean(getSecret('YOUTUBE_API_KEY')),
    engine: 'existing-stihldecoder-video-commerce-engine'
  };
}

export async function searchParts(query, { limit = 20 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  if (!q) return [];
  const { registry } = await loadEngine();
  const results = [];
  const seen = new Set();
  for (const part of loadParts()) {
    if (results.length >= limit) break;
    const number = part.part_number;
    if (seen.has(number)) continue;
    const name = `${part.part_name_normalized || ''} ${part.part_name || ''} ${part.part_name_de || ''}`.toLowerCase();
    const match = (digits.length >= 4 && number.includes(digits)) || name.includes(q);
    if (!match) continue;
    seen.add(number);
    const identity = registry.resolveProductIdentity(number);
    results.push({
      part_number: number,
      part_number_display: identity?.part_number_display || part.part_number_display || number,
      name: identity?.name || part.part_name_normalized || part.part_name,
      name_de: identity?.name_de || part.part_name_de || part.part_name,
      source: identity?.source || 'canonical-parts'
    });
  }
  return results;
}

function fitmentFor(partNumber, partResolver) {
  try {
    if (partResolver?.getPartCompatibilitySummary) {
      const summary = partResolver.getPartCompatibilitySummary(partNumber);
      const models = Array.isArray(summary?.compatible_models) ? summary.compatible_models : [];
      const unique = [...new Set(models.map((m) => String(m?.model_name || m?.model_id || '').replace(/_/g, ' ').trim()).filter(Boolean))];
      return { count: unique.length, models: unique.slice(0, 12) };
    }
  } catch { /* ignore */ }
  return { count: 0, models: [] };
}

function publicOffer(offer, market) {
  const rawUrl = offer.url || offer.affiliate_url || offer.itemAffiliateWebUrl;
  return {
    offer_id: offer.item_id || offer.asin || offer.offer_id || rawUrl || 'unknown',
    provider: offer.provider || (String(offer.marketplace || '').startsWith('ebay') ? 'ebay' : 'amazon'),
    marketplace: String(offer.marketplace || '').toLowerCase(),
    url: rawUrl,
    is_direct: true,
    is_verified: true,
    status: 'ACTIVE',
    delivery_market: market,
    title: offer.title || offer.raw_product_title || null,
    brand: offer.brand || null,
    item_price: Number.isFinite(Number(offer.item_price)) ? Number(offer.item_price) : null,
    currency: offer.currency || 'EUR',
    offer_type: offer.offer_type || (offer.provider === 'ebay' ? 'DIRECT_EBAY_ITEM' : 'DIRECT_ASIN'),
    package_class: offer.package_class || null
  };
}

/**
 * Resolve products for a project through the existing catalogs and affiliate
 * engine. Returns primary products in the shape the existing description
 * generator expects.
 */
export async function resolveCommerceProducts(project) {
  const { registry, resolver, search, partResolver } = await loadEngine();
  const refs = Array.isArray(project.products) ? project.products : [];
  const primary = [];
  const missing = [];
  const skipped = [];
  for (const ref of refs.slice(0, 5)) {
    const partNumber = String(ref.part_number || '').replace(/\D/g, '');
    if (!/^\d{11}$/.test(partNumber)) { skipped.push({ part_number: ref.part_number, reason: 'INVALID_PART_NUMBER' }); continue; }
    const identity = registry.resolveProductIdentity(partNumber);
    if (!identity) { skipped.push({ part_number: partNumber, reason: 'NOT_IN_CATALOG' }); continue; }
    const markets = {};
    let hasAnyOffer = false;
    for (const market of ['NL', 'DE']) {
      let resolved = null;
      try {
        resolved = search.getPartAffiliateOffers(identity.part_number, identity.name, { market });
      } catch (error) {
        resolved = null;
      }
      const direct = Array.isArray(resolved?.direct_offers) ? resolved.direct_offers : [];
      const eligible = [];
      const seenIds = new Set();
      let blockedReason = null;
      for (const offer of direct) {
        const check = resolver.isOfferEligibleForMarket(offer, market);
        if (!check.eligible) { if (!blockedReason) blockedReason = check.reason; continue; }
        const pub = publicOffer(offer, market);
        if (seenIds.has(pub.offer_id)) continue;
        seenIds.add(pub.offer_id);
        eligible.push(pub);
      }
      if (eligible.length > 0) hasAnyOffer = true;
      markets[market] = {
        active_offers: eligible,
        offer_status: eligible.length > 0 ? 'ACTIVE' : 'NEEDS_EVIDENCE',
        verification_status: eligible.length > 0 ? 'ACTIVE_VERIFIED' : 'NEEDS_EVIDENCE',
        blocked_reason: eligible.length > 0 ? null : (blockedReason || 'NO_ACTIVE_OFFER'),
        durable_link_path: market === 'DE' ? identity.catalog_landing_de : identity.catalog_landing_nl,
        landing_page: `https://www.stihldecoder.nl${market === 'DE' ? identity.catalog_landing_de : identity.catalog_landing_nl}`
      };
    }
    const fitment = fitmentFor(partNumber, partResolver);
    const compatibility = identity.source === 'maintenance-accessories-catalog'
      ? 'Productinformatie; geen modelspecifieke fitment bewezen in de bestaande index. Controleer jouw machine en uitvoering.'
      : (fitment.count > 0
        ? `Bevestigde compatibiliteit met ${fitment.count} geregistreerd(e) model(len) volgens de bestaande fitmentindex; controleer jouw model en uitvoering.`
        : 'Geen modelspecifieke fitment bewezen in de bestaande index; niet universeel passend.');
    const compatibilityDe = identity.source === 'maintenance-accessories-catalog'
      ? 'Produktinformation; keine modellspezifische Fitment im bestehenden Index belegt. Prüfe deine Maschine und Ausführung.'
      : (fitment.count > 0
        ? `Bestätigte Kompatibilität mit ${fitment.count} registrierten Modell(en) laut bestehendem Fitment-Index; prüfe dein Modell und deine Ausführung.`
        : 'Keine modellspezifische Fitment im bestehenden Index belegt; nicht universell passend.');
    const product = {
      ...identity,
      role: ref.role || 'primary',
      source: ref.source || 'studio-project',
      compatibility,
      compatibility_de: compatibilityDe,
      compatibility_status: fitment.count > 0 ? 'PROVEN_FITMENT' : 'NO_PROVEN_FITMENT',
      compatible_models: fitment.models,
      compatible_models_count: fitment.count,
      markets,
      has_active_offer: hasAnyOffer,
      last_commercial_verification_date: identity.last_verified || null
    };
    if (!hasAnyOffer) {
      missing.push({
        part_number: identity.part_number,
        product_id: identity.product_id,
        product_name: identity.name,
        status: 'NEEDS_EVIDENCE',
        missing_markets: ['NL', 'DE'].filter((m) => markets[m].active_offers.length === 0),
        next_evidence_step: 'De bestaande affiliate-engine en Two-Gate-beoordeling vereisen gedateerd bewijs; geen automatische activatie en geen kooplink in de beschrijving.'
      });
    }
    primary.push(product);
  }
  return { primary_products: primary, additional_products: [], missing_offers: missing, skipped, products: primary };
}

export function chapterLines(steps, { lang = 'nl' } = {}) {
  const introLabel = lang === 'de' ? 'Einleitung' : (lang === 'en' ? 'Introduction' : 'Intro');
  const lines = [`00:00 ${introLabel}`];
  const seen = new Set();
  for (const step of steps) {
    const t = Math.max(0, Math.floor(Number(step.start) || 0));
    if (t < 10) continue; // YouTube requires chapters to start at 0:00 and last at least 10 seconds.
    const stamp = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    const rawTitle = normalizeText(step.text || step.title || '').slice(0, 60);
    const title = rawTitle ? rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1) : '';
    if (!title || seen.has(title)) continue;
    seen.add(title);
    lines.push(`${stamp} ${title}`);
  }
  return lines.length >= 3 ? lines.join('\n') : null;
}

async function projectTitleTranslations(project) {
  const fallback = project.title || 'STIHLDecoder video';
  const settings = loadSettings();
  // Natural content-based titles instead of literal machine translations.
  const isManual = (lang) => project.title_meta?.[lang]?.source === 'manual' && project.titles?.[lang];
  const out = {
    nl: isManual('nl') ? project.titles.nl : naturalProjectTitle(project, 'nl'),
    de: isManual('de') ? project.titles.de : naturalProjectTitle(project, 'de'),
    en: project.titles?.en || null
  };
  if (!out.nl) out.nl = fallback;
  if (!out.de) out.de = out.nl;
  if (!out.en) {
    try {
      const res = await translateUnit(out.nl, 'nl', 'en', { settings, cache: new Map() });
      const translated = res?.text || out.nl;
      out.en = translated.charAt(0).toUpperCase() + translated.slice(1);
    } catch {
      out.en = out.nl;
    }
  }
  return out;
}

/** Localise Dutch template fragments that the existing description generator still emits in German output. */
function localizeGermanDescription(description, products) {
  let text = String(description || '');
  const replacements = [
    ['🔧 Producten en artikelnummers uit de video:', '🔧 Produkte und Artikelnummern aus dem Video:'],
    ['Let op: een specifiek onderdeel is niet universeel passend. Controleer altijd jouw STIHL-model, uitvoering en bouwjaar.', 'Hinweis: Ein bestimmtes Teil passt nicht universell. Prüfe immer dein STIHL-Modell, Ausführung und Baujahr.'],
    ['Compatibiliteit: ', 'Kompatibilität: '],
    ['Productinformatie; geen modelspecifieke fitment bewezen in de bestaande index. Controleer jouw machine en uitvoering.', 'Produktinformation; keine modellspezifische Fitment im bestehenden Index belegt. Prüfe deine Maschine und Ausführung.'],
    ['Geen modelspecifieke fitment bewezen in de bestaande index; niet universeel passend.', 'Keine modellspezifische Fitment im bestehenden Index belegt; nicht universell passend.']
  ];
  for (const product of products || []) {
    if (product.compatibility && product.compatibility_de) {
      replacements.push([product.compatibility, product.compatibility_de]);
    }
  }
  for (const [from, to] of replacements) {
    if (from) text = text.split(from).join(to);
  }
  return text;
}

function buildEnglishDescription(project, resolved, gen, disclosure, titles = {}) {
  const title = titles.en || project.title || 'STIHLDecoder video';
  const products = resolved.primary_products || [];
  const lines = [];
  lines.push(`▶ ${title}`);
  lines.push('');
  lines.push('Independent STIHL instruction video from STIHLDecoder.nl. Always check the manual and specifications of your own machine before maintenance or repairs.');
  lines.push('');
  if (products.length > 0) {
    lines.push('🔧 Products and part numbers in this video:');
    lines.push('Note: a specific part is not universally compatible. Always verify your STIHL model, variant and build year.');
    for (const product of products) {
      const name = product.name;
      lines.push(`• ${name} (${product.part_number_display})`);
      const marketEntry = product.markets?.NL;
      const offers = marketEntry?.active_offers || [];
      for (const offer of offers.slice(0, 2)) {
        const url = gen.buildVideoAffiliateUrl(offer, { videoKey: project.id, market: 'NL', partNumber: product.part_number, locale: 'en' });
        lines.push(`  View on ${offer.marketplace} (affiliate link): ${url}`);
      }
      if (offers.length === 0) lines.push('  Purchase option: not yet confirmed (no active buy link).');
      if (marketEntry?.durable_link_path) {
        lines.push(`  Product page with current offers: ${gen.withYoutubeUtm(`${gen.YOUTUBE_SITE_ORIGIN}${marketEntry.durable_link_path}`, project.id, { market: 'NL', locale: 'en', content: `product-${product.part_number}` })}`);
      }
    }
    lines.push('');
  }
  lines.push(`🌐 Website: ${gen.withYoutubeUtm(`${gen.YOUTUBE_SITE_ORIGIN}/`, project.id, { market: 'NL', locale: 'en', content: 'home' })}`);
  const hasAffiliate = products.some((p) => (p.markets?.NL?.active_offers || []).length > 0);
  if (hasAffiliate) {
    lines.push('');
    lines.push(`Disclosure: ${disclosure.AMAZON_ASSOCIATES_DISCLOSURE_EN || 'As an Amazon Associate I earn from qualifying purchases.'} Affiliate links support STIHLDecoder.nl.`);
  }
  lines.push('');
  lines.push('#STIHL #STIHLDecoder #Instruction #Maintenance');
  return lines.join('\n');
}

function buildExtras(project, resolved, translations, timeline) {
  const steps = translations?.steps?.length
    ? translations.steps.map((s) => ({ ...s, start: timeline.mapSourceToOutput(s.start), end: timeline.mapSourceToOutput(s.end) }))
    : (project.analysis?.steps || []).map((s) => ({ ...s, start: timeline.mapSourceToOutput(s.start), end: timeline.mapSourceToOutput(s.end) }));
  const likedModels = (project.analysis?.models || []).map((m) => m.model);
  return { steps, models: likedModels };
}

/**
 * Build the full commercial kit: titles, descriptions (NL/DE/EN/combined),
 * hashtags, keywords, chapters, pinned comments, verified affiliate links,
 * durable STIHLDecoder links and a VideoObject only with a verified publish
 * timestamp.
 */
export async function generateCommercialKit(project) {
  const gen = (await loadEngine()).generator;
  const disclosure = (await loadEngine()).disclosure;
  const instruction = (await loadEngine()).instruction;
  const resolvedProducts = await resolveCommerceProducts(project);
  let timeline;
  try { timeline = computeProjectTimeline(project); } catch { timeline = null; }
  const titles = await projectTitleTranslations(project);
  const gsc = selectGscKeywords(project);
  const topic = project.analysis?.topic || 'general';
  // Only use the engine's topic-specific maintenance intro when a transcript
  // actually grounds it; otherwise keep the neutral "Instructievideo van STIHLDecoder." intro.
  const hasTranscript = Array.isArray(project.analysis?.transcript) && project.analysis.transcript.length > 0;
  const maintenanceAction = hasTranscript ? (project.analysis?.maintenance_action || null) : null;
  const isShort = Boolean(project.options.formats?.length) && project.options.formats.every((f) => f === 'shorts-9x16' || f === 'reels-9x16');
  const resolved = {
    video_key: project.id,
    youtube_id: project.source?.metadata?.youtube_id || null,
    video: {
      title: titles,
      topic,
      maintenance_action: maintenanceAction,
      youtube_url: project.source?.metadata?.url || null,
      is_short: Boolean(isShort),
      description: null
    },
    primary_products: resolvedProducts.primary_products,
    additional_products: [],
    missing_offers: resolvedProducts.missing_offers
  };

  const locales = {};
  for (const locale of ['nl', 'de', 'combined']) {
    const generated = gen.generateYouTubeDescriptions(resolved, { locale });
    if (generated) locales[locale] = generated;
  }
  // English description via the same generators and verified links.
  locales.en = {
    locale: 'en',
    title: `${titles.en} | STIHLDecoder`,
    description: buildEnglishDescription(project, resolved, gen, disclosure, titles),
    pinned_comment: [
      `Question about your machine? Find parts and guides on STIHLDecoder.nl: ${gen.withYoutubeUtm(`${gen.YOUTUBE_SITE_ORIGIN}/`, project.id, { market: 'NL', locale: 'en', content: 'pinned-comment' })}`,
      'Tell us your STIHL model and the part number you need in the comments.',
      resolvedProducts.primary_products.some((p) => (p.markets?.NL?.active_offers || []).length > 0) ? 'Note: the description contains affiliate links to confirmed offers.' : null
    ].filter(Boolean).join('\n'),
    hashtags: ['#STIHL', '#STIHLDecoder', '#Instruction', '#Maintenance'],
    has_affiliate_links: resolvedProducts.primary_products.some((p) => (p.markets?.NL?.active_offers || []).length > 0),
    link_clickable: true,
    platform_note: 'English version.'
  };
  // The shared engine returns Dutch topic hashtags; translate the known Dutch
  // topic tags for the German variant so a DE description never ends with
  // Dutch hashtags.
  const deTagMap = {
    '#Bosmaaier': '#Freischneider', '#Maaidraad': '#Mähfaden', '#Maaikop': '#Mähkopf',
    '#Kettingzaag': '#Motorsäge', '#Zaagketting': '#Sägekette', '#Onderhoud': '#Wartung',
    '#Bosmaaiers': '#Freischneider', '#Luchtfilter': '#Luftfilter', '#Bougie': '#Zündkerze'
  };
  const mapGermanTags = (text) => Object.entries(deTagMap).reduce((out, [nlTag, deTag]) => out.split(nlTag).join(deTag), String(text || ''));
  if (locales.de) {
    locales.de.description = localizeGermanDescription(mapGermanTags(locales.de.description), resolvedProducts.primary_products);
    if (locales.de.pinned_comment) locales.de.pinned_comment = localizeGermanDescription(mapGermanTags(locales.de.pinned_comment), resolvedProducts.primary_products);
  }
  if (locales.combined) {
    locales.combined.description = localizeGermanDescription(locales.combined.description, resolvedProducts.primary_products);
  }
  locales.nl.title = `${titles.nl} | STIHLDecoder`;
  locales.de.title = `${titles.de} | STIHLDecoder`;
  locales.en.title = `${titles.en} | STIHLDecoder`;

  // Pinned comments and hashtags per single language
  const deTags = [];
  for (const tag of (locales.de.hashtags || ['#STIHL', '#STIHLDecoder'])) {
    const mapped = deTagMap[tag] || tag;
    if (!deTags.includes(mapped)) deTags.push(mapped);
  }
  const hashtagsByLang = {
    nl: locales.nl.hashtags || ['#STIHL', '#STIHLDecoder'],
    de: deTags,
    en: locales.en.hashtags || ['#STIHL', '#STIHLDecoder']
  };
  const pinnedByLang = {
    nl: locales.nl.pinned_comment,
    de: locales.de.pinned_comment,
    en: locales.en.pinned_comment
  };

  // Chapters per language from the mapped steps.
  const chapters = {};
  const keywords = {};
  const localSettings = { ...loadSettings(), translationProvider: 'glossary' };
  for (const lang of ['nl', 'de', 'en']) {
    let translation = project.translations?.[lang] || null;
    if (!translation && lang === 'en' && project.analysis?.steps?.length) {
      const cache = new Map();
      const steps = [];
      for (const step of project.analysis.steps) {
        const tr = await translateUnit(step.text || step.title || '', normalizeSourceLanguage(project.analysis, project), 'en', { settings: localSettings, cache });
        steps.push({ ...step, text: tr.text });
      }
      translation = { steps, subtitles: [] };
    }
    const extras = timeline ? buildExtras(project, resolved, translation, timeline) : { steps: [], models: [] };
    chapters[lang] = chapterLines(extras.steps, { lang });
    const words = new Set();
    for (const model of extras.models) words.add(model.toLowerCase());
    for (const product of resolvedProducts.primary_products) {
      words.add(normalizeText(product.name).toLowerCase());
      if (product.name_de) words.add(normalizeText(product.name_de).toLowerCase());
      words.add(product.part_number_display);
    }
    for (const step of extras.steps) {
      for (const word of String(step.text || '').split(/[^\p{L}\p{N}-]+/u)) {
        if (word.length >= 4) words.add(word.toLowerCase());
      }
    }
    for (const row of gsc.matched || []) {
      const query = String(row.query || '').toLowerCase();
      if (query) words.add(query);
      for (const word of query.split(/[^\p{L}\p{N}-]+/u)) if (word.length >= 3) words.add(word);
    }
    words.add('stihl');
    words.add('stihldecoder');
    keywords[lang] = [...words].slice(0, 40);
  }

  const uploadDate = project.publish?.published_at || null;
  const uploadValidation = uploadDate ? instruction.validateUploadDateTime(uploadDate) : { valid: false, code: 'UPLOAD_DATE_MISSING', message: 'Nog niet gepubliceerd: publicatiedatum niet bevestigd.' };
  const videoObject = uploadValidation.valid && project.publish?.youtube_id
    ? {
        '@context': 'https://schema.org',
        '@type': 'VideoObject',
        name: locales.nl.title,
        description: locales.nl.description,
        thumbnailUrl: [`https://www.stihldecoder.nl/og-image.png`],
        uploadDate: uploadValidation.normalized,
        embedUrl: `https://www.youtube-nocookie.com/embed/${project.publish.youtube_id}`,
        contentUrl: `https://www.youtube.com/watch?v=${project.publish.youtube_id}`,
        inLanguage: 'nl-NL',
        publisher: { '@type': 'Organization', name: 'STIHLDecoder.nl', logo: { '@type': 'ImageObject', url: 'https://www.stihldecoder.nl/favicon-192x192.png' } }
      }
    : null;
  const videoObjectValidation = uploadValidation.valid && project.publish?.youtube_id
    ? instruction.validateVideoObjectMetadata({
        youtubeId: project.publish.youtube_id,
        youtubeTitle: locales.nl.title,
        thumbnailUrl: 'https://www.stihldecoder.nl/og-image.png',
        embedUrl: `https://www.youtube-nocookie.com/embed/${project.publish.youtube_id}`,
        uploadDate: uploadValidation.normalized
      })
    : { valid: false, errors: [{ field: 'uploadDate', code: uploadValidation.code, message: uploadValidation.message }], upload_date_status: uploadValidation.code === 'UPLOAD_DATE_MISSING' ? 'MISSING' : 'INVALID' };

  return {
    generated_at: nowIso(),
    video_key: project.id,
    youtube_id: project.source?.metadata?.youtube_id || project.publish?.youtube_id || null,
    resolved,
    products: resolvedProducts.primary_products,
    missing_offers: resolvedProducts.missing_offers,
    skipped_products: resolvedProducts.skipped,
    titles: {
      nl: { youtube: locales.nl.title, commercial: `${titles.nl} — uitleg & onderdelen | STIHLDecoder.nl` },
      de: { youtube: locales.de.title, commercial: `${titles.de} – Anleitung & Ersatzteile | STIHLDecoder.nl` },
      en: { youtube: locales.en.title, commercial: `${titles.en} — guide & parts | STIHLDecoder.nl` }
    },
    locales,
    pinned_comments: pinnedByLang,
    hashtags: hashtagsByLang,
    keywords,
    chapters,
    upload_date: uploadDate,
    upload_date_status: uploadValidation.valid ? 'VALID' : uploadValidation.code,
    video_object: videoObject,
    video_object_valid: Boolean(videoObjectValidation.valid),
    video_object_errors: videoObjectValidation.errors || [],
    affiliate_summary: summarizeAffiliate(resolvedProducts.primary_products),
    seo: {
      generated_at: nowIso(),
      title_generation: 'content-natural',
      titles: { nl: titles.nl, de: titles.de },
      gsc
    }
  };
}

function summarizeAffiliate(products) {
  const rows = [];
  for (const product of products) {
    for (const market of ['NL', 'DE']) {
      const entry = product.markets?.[market];
      rows.push({
        part_number: product.part_number,
        part_number_display: product.part_number_display,
        name: product.name,
        market,
        offer_status: entry?.offer_status || 'NEEDS_EVIDENCE',
        active_offers: (entry?.active_offers || []).map((o) => ({ marketplace: o.marketplace, provider: o.provider, offer_id: o.offer_id })),
        durable_link: entry?.landing_page || null
      });
    }
  }
  return {
    products_with_active_offer_nl: products.filter((p) => (p.markets?.NL?.active_offers || []).length > 0).length,
    products_with_active_offer_de: products.filter((p) => (p.markets?.DE?.active_offers || []).length > 0).length,
    needs_evidence: products.filter((p) => !p.has_active_offer).map((p) => p.part_number),
    rows
  };
}

/**
 * Payload for registering the video in the existing Video Commerce Dashboard.
 * Validated by the existing central registry validator.
 */
export async function buildRegistrationPayload(project) {
  const { registry } = await loadEngine();
  const kit = await generateCommercialKit(project);
  const titles = await projectTitleTranslations(project);
  const productRefs = (project.products || []).slice(0, 5).map((p, idx) => ({
    partNumber: p.part_number,
    role: p.role || 'primary',
    priority: 100 - idx * 10,
    source: 'video-studio'
  }));
  const input = {
    video_key: project.id,
    youtube_id: project.publish?.youtube_id || project.source?.metadata?.youtube_id || '',
    topic: project.analysis?.topic && /^[a-z0-9][a-z0-9-]{1,63}$/.test(project.analysis.topic) ? project.analysis.topic : 'general',
    maintenance_action: project.analysis?.maintenance_action || null,
    title: { nl: titles.nl, de: titles.de },
    description: { nl: kit.locales.nl.description, de: kit.locales.de.description },
    languages: ['nl', 'de'],
    product_refs: productRefs,
    topic_rules: [],
    upload_date: project.publish?.published_at || undefined,
    youtube_verified_source: 'YouTube Studio (eigenaar bevestigd)' ,
    publication_source: project.publish?.published_at_source || 'YouTube Studio (datum en tijd bevestigd door eigenaar)'
  };
  const validation = registry.validateVideoProfileInput(input);
  return {
    input,
    validation,
    endpoint: '/api/admin/video-commerce/videos',
    method: 'POST',
    note: 'Registratie via het bestaande Video Commerce Dashboard. Geen tweede affiliate-engine en geen automatische activatie.'
  };
}

/**
 * Register the video in the existing Video Commerce Dashboard after the owner
 * published it on YouTube. Requires a verified publish datetime in full ISO
 * 8601 with timezone and a matching YouTube video ID.
 */
export async function registerPublishedVideo(projectId, {
  youtubeUrl = '',
  publishedAt = null,
  confirmedActualPublish = false,
  fetchImpl = fetch,
  dashboardBaseUrl = null
} = {}) {
  const { registry, instruction } = await loadEngine();
  let project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  const settings = loadSettings();

  const youtubeId = extractYouTubeId(youtubeUrl) || project.source?.metadata?.youtube_id || null;
  if (!youtubeId || !/^[A-Za-z0-9_-]{11}$/.test(youtubeId)) throw new Error('Geen geldig YouTube-video-ID. Vul de URL in van de daadwerkelijk gepubliceerde video.');
  if (!confirmedActualPublish) throw new Error('Bevestig dat de video daadwerkelijk op YouTube is gepubliceerd.');
  const dateValidation = instruction.validateUploadDateTime(publishedAt);
  if (!dateValidation.valid) {
    return { ok: false, code: dateValidation.code, message: dateValidation.message, upload_date_status: 'INVALID_OR_MISSING' };
  }

  // Verify with public YouTube metadata that the video exists on YouTube.
  let verify = { verified: false, title: null, author: null, author_url: null, status: 'UNKNOWN' };
  try {
    const res = await fetchImpl(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${youtubeId}`)}&format=json`, { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const body = await res.json();
      verify = { verified: true, title: body.title || null, author: body.author_name || null, author_url: body.author_url || null, status: 'OK' };
    } else {
      verify.status = `HTTP_${res.status}`;
    }
  } catch (error) {
    verify.status = `UNAVAILABLE: ${error.message}`;
  }
  if (!verify.verified) {
    return { ok: false, code: 'YOUTUBE_VERIFICATION_FAILED', message: `De YouTube-publicatie kon niet worden bevestigd (${verify.status}). Registratie niet uitgevoerd.`, verify };
  }

  project = updateProject(projectId, (p) => ({
    ...p,
    publish: {
      ...(p.publish || {}),
      published: true,
      youtube_id: youtubeId,
      youtube_url: `https://www.youtube.com/watch?v=${youtubeId}`,
      published_at: dateValidation.normalized,
      published_at_source: 'YouTube Studio / watchpagina (datum en tijd bevestigd door eigenaar)',
      confirmed_by_owner: true,
      youtube_verify: verify,
      registered_at: null
    }
  }));

  const payload = await buildRegistrationPayload(project);
  if (!payload.validation.valid) {
    return { ok: false, code: 'REGISTRATION_PAYLOAD_INVALID', errors: payload.validation.errors, payload, verify };
  }
  const baseUrl = (dashboardBaseUrl || settings.dashboardBaseUrl || 'https://www.stihldecoder.nl').replace(/\/+$/, '');
  const adminKey = getSecret('DASHBOARD_ADMIN_KEY');
  let dashboard = { attempted: false, ok: false, status: null, message: 'Geen DASHBOARD_ADMIN_KEY geconfigureerd; klaargezet voor handmatige registratie.' };
  if (adminKey) {
    dashboard.attempted = true;
    try {
      const res = await fetchImpl(`${baseUrl}${payload.endpoint}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify(payload.input),
        signal: AbortSignal.timeout(20000)
      });
      const text = await res.text().catch(() => '');
      let body = null;
      try { body = JSON.parse(text); } catch { body = null; }
      dashboard.ok = res.ok;
      dashboard.status = res.status;
      dashboard.message = res.ok
        ? 'Geregistreerd in het bestaande Video Commerce Dashboard.'
        : (body?.error || body?.message || text.slice(0, 200) || `HTTP ${res.status}`);
      if (res.status === 409) dashboard.message = 'Dit video_key bestaat al in het dashboard. Bestaande registratie niet overschreven.';
    } catch (error) {
      dashboard.status = 'NETWORK_ERROR';
      dashboard.message = `Dashboard niet bereikbaar: ${error.message}`;
    }
  }
  const kit = await generateCommercialKit(project);
  const updated = updateProject(projectId, (p) => ({
    ...p,
    publish: {
      ...p.publish,
      registered_at: dashboard.ok ? nowIso() : null,
      registration_payload: payload.input,
      registration_validation: payload.validation,
      dashboard_registration: dashboard,
      video_object: kit.video_object,
      video_object_valid: kit.video_object_valid,
      video_object_errors: kit.video_object_errors
    }
  }));
  return {
    ok: dashboard.ok || !adminKey,
    code: dashboard.ok ? 'REGISTERED' : (adminKey ? 'DASHBOARD_REGISTRATION_FAILED' : 'PAYLOAD_READY_FOR_MANUAL_REGISTRATION'),
    payload_validation: payload.validation,
    dashboard,
    verify,
    publish: updated.publish,
    video_object: kit.video_object,
    video_object_errors: kit.video_object_errors
  };
}

export function extractYouTubeId(input) {
  const raw = String(input || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    if (url.hostname.replace(/^www\./, '') === 'youtu.be') return url.pathname.split('/').filter(Boolean)[0] || null;
    if (/youtube\.com$/.test(url.hostname.replace(/^www\./, ''))) {
      if (url.pathname === '/watch') return url.searchParams.get('v');
      const parts = url.pathname.split('/').filter(Boolean);
      if (['shorts', 'embed', 'live'].includes(parts[0])) return parts[1] || null;
    }
  } catch { /* ignore */ }
  return null;
}

/** VideoObject schema data is exposed only with a verified publish timestamp. */
export function projectVideoObject(project) {
  if (!project?.publish?.published) return null;
  if (!project.publish?.video_object || !project.publish?.video_object_valid) return null;
  return project.publish.video_object;
}
