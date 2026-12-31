/**
 * YouTube description generator for video commerce.
 *
 * Builds copy-ready Dutch, German and combined descriptions. Only verified,
 * ACTIVE and market-eligible offers from the resolver appear as affiliate
 * links; every other product gets a durable link to the existing STIHLDecoder
 * part or maintenance page. The Amazon tag and eBay campaign come from the
 * existing offer URLs and MarketContext; nothing is hardcoded or changed.
 */

import {
  AFFILIATE_DISCLOSURE_TEXT,
  AFFILIATE_DISCLOSURE_TEXT_DE,
  AMAZON_ASSOCIATES_DISCLOSURE_NL,
  AMAZON_ASSOCIATES_DISCLOSURE_DE
} from '../affiliate/AffiliateDisclosure.js';
import { withAffiliateAttribution, getMarketplaceDisplayName } from '../affiliate/Attribution.js';

export const YOUTUBE_SITE_ORIGIN = 'https://www.stihldecoder.nl';
export const YOUTUBE_TITLE_MAX_LENGTH = 100;
export const YOUTUBE_UTM_SOURCE = 'youtube';
export const YOUTUBE_UTM_MEDIUM = 'video_description';
export const YOUTUBE_UTM_CAMPAIGN = 'video_commerce';

const TOPIC_MAINTENANCE_COPY = Object.freeze({
  'chain-selection': {
    nl: 'In de video zie je hoe je kettingsteek, groefbreedte (aandrijfschakel), aantal aandrijfschakels en zaagbladlengte afstemt op jouw machine. Controleer altijd de handleiding en specificaties van je eigen STIHL-model: voorbeeldmaten zijn niet universeel passend.',
    de: 'Im Video siehst du, wie du Kettenteilung, Nutbreite (Treibgliedstärke), Anzahl der Treibglieder und Führungsschienenlänge auf deine Maschine abstimmst. Prüfe immer die Anleitung und Spezifikationen deiner eigenen STIHL-Maschine; Beispielmaße gelten nicht universell.'
  },
  troubleshooting: {
    nl: 'De video noemt zes veelvoorkomende oorzaken van startproblemen: brandstof, luchtfilter, bougie, uitlaat, compressie en brandstoftoevoer. Gebruik de diagnosehulp en de handleiding van jouw model voor een veilige controle.',
    de: 'Das Video nennt sechs häufige Ursachen für Startprobleme: Kraftstoff, Luftfilter, Zündkerze, Auspuff, Kompression und Kraftstoffzufuhr. Nutze die Diagnosehilfe und die Anleitung deines Modells für die sichere Prüfung.'
  },
  cleaning: {
    nl: 'De video laat zien hoe je een STIHL kettingzaag reinigt met de Care & Clean Kit MS Plus en VarioClean. Gebruik reinigingsmiddelen volgens de gebruiksaanwijzing; de Care & Clean Kit bevat VarioClean Eco, een borstel en een waszakje voor het HD2-luchtfilter.',
    de: 'Das Video zeigt, wie du eine STIHL Motorsäge mit dem Care & Clean Kit MS Plus und VarioClean reinigst. Verwende Reinigungsmittel gemäß Anleitung; das Care & Clean Kit enthält VarioClean Eco, eine Bürste und einen Waschbeutel für den HD2-Luftfilter.'
  },
  'line-replacement': {
    nl: 'In de video zie je stap voor stap hoe je de maaidraad vervangt bij een STIHL bosmaaier met een TrimCut 31-2 maaikop. Gebruik maaidraad met de juiste diameter en lengte voor jouw maaikop en controleer de handleiding van jouw machine; niet elke maaidraad is universeel passend.',
    de: 'Im Video siehst du Schritt für Schritt, wie du den Mähfaden an einem STIHL Freischneider mit TrimCut 31-2 Mähkopf wechselst. Verwende Mähfaden mit dem richtigen Durchmesser und der richtigen Länge für deinen Mähkopf und prüfe die Anleitung deiner Maschine; nicht jeder Mähfaden ist universell geeignet.'
  },
  'machine-identification': {
    nl: 'In de video zie je waar het serienummer bij de STIHL MS 391 en MS 311 zit. Voor andere modellen kan de locatie verschillen.',
    de: 'Im Video siehst du, wo sich die Seriennummer bei der STIHL MS 391 und MS 311 befindet. Bei anderen Modellen kann die Position abweichen.'
  },
  'starting-procedure': {
    nl: 'De video laat de koude en warme startprocedure zien. De juiste stand van choke, startknop en decompressieklep verschilt per STIHL-model en generatie.',
    de: 'Das Video zeigt den Kalt- und Warmstartvorgang. Die richtige Stellung von Choke, Stoppschalter und Dekompressionsventil unterscheidet sich je nach STIHL-Modell und Generation.'
  }
});

const TOPIC_HASHTAGS = Object.freeze({
  'saw-chain': ['#STIHL', '#Kettingzaag', '#Zaagketting', '#Sägekette', '#Motorsäge', '#STIHLDecoder'],
  troubleshooting: ['#STIHL', '#Kettingzaag', '#Startproblemen', '#Motorsäge', '#Reparatur', '#STIHLDecoder'],
  cleaning: ['#STIHL', '#Kettingzaag', '#Onderhoud', '#Motorsäge', '#Pflege', '#STIHLDecoder'],
  'mowing-line': ['#STIHL', '#Bosmaaier', '#Maaidraad', '#TrimCut', '#Motorsäge', '#STIHLDecoder'],
  'machine-identification': ['#STIHL', '#Serienummer', '#MS391', '#MS311', '#Seriennummer', '#STIHLDecoder'],
  'starting-procedure': ['#STIHL', '#Kettingzaag', '#Starten', '#Motorsäge', '#Startvorgang', '#STIHLDecoder']
});

const TOPIC_RELATED_LINKS = Object.freeze({
  'saw-chain': {
    nl: [{ label: 'Onderdelenzoeker: zaagketting en zaaguitrusting', path: '/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen' }],
    de: [{ label: 'Ersatzteilsuche: Sägeketten', path: '/de/modelle/' }]
  },
  troubleshooting: {
    nl: [{ label: 'Diagnosehulp: kettingzaag start niet', path: '/gidsen/stihl-kettingzaag-start-niet/' }],
    de: [{ label: 'Diagnosehilfe: Motorsäge springt nicht an', path: '/de/ratgeber/stihl-motorsaege-springt-nicht-an/' }]
  },
  cleaning: {
    nl: [{ label: 'Onderhoud & accessoires', path: '/onderhoud-accessoires/' }],
    de: [{ label: 'Pflege & Zubehör', path: '/de/pflege-zubehoer/' }]
  },
  'mowing-line': {
    nl: [{ label: 'Onderdelenzoeker: maaidraad en bosmaaiers', path: '/onderdelen/?q=maaidraad' }],
    de: [{ label: 'Ersatzteilsuche: Mähfaden', path: '/de/modelle/' }]
  },
  'machine-identification': {
    nl: [{ label: 'Serienummer zoeken', path: '/#decoder' }, { label: 'Serienummer-locaties per model', path: '/gidsen/serienummer-locaties/' }],
    de: [{ label: 'Seriennummer suchen', path: '/de/seriennummer/' }]
  },
  'starting-procedure': {
    nl: [{ label: 'Diagnosehulp: kettingzaag start niet', path: '/gidsen/stihl-kettingzaag-start-niet/' }],
    de: [{ label: 'Diagnosehilfe: Motorsäge springt nicht an', path: '/de/ratgeber/stihl-motorsaege-springt-nicht-an/' }]
  }
});

function normalizeMarket(market) {
  return String(market || 'NL').toUpperCase() === 'DE' ? 'DE' : 'NL';
}

function normalizeLocale(locale) {
  const raw = String(locale || 'nl').toLowerCase();
  if (raw === 'combined' || raw === 'nl+de') return 'combined';
  if (raw.startsWith('de')) return 'de';
  return 'nl';
}

/**
 * Adds consistent UTM parameters for traffic coming from YouTube.
 */
export function withYoutubeUtm(rawUrl, videoKey, { market = 'NL', locale = 'nl', content = 'description' } = {}) {
  try {
    const url = new URL(rawUrl, YOUTUBE_SITE_ORIGIN);
    url.searchParams.set('utm_source', YOUTUBE_UTM_SOURCE);
    url.searchParams.set('utm_medium', YOUTUBE_UTM_MEDIUM);
    url.searchParams.set('utm_campaign', YOUTUBE_UTM_CAMPAIGN);
    url.searchParams.set('utm_content', String(videoKey || 'video').slice(0, 80));
    url.searchParams.set('utm_term', `${normalizeMarket(market).toLowerCase()}-${normalizeLocale(locale)}-${content}`);
    if (locale === 'de' || market === 'DE') url.searchParams.set('lang', 'de');
    return url.toString();
  } catch {
    return rawUrl;
  }
}

/**
 * Affiliate attribution context for video links: uses the existing sub-ID
 * mechanism, does not alter the associate tag or the EPN campaign ID.
 */
export function buildVideoAffiliateUrl(offer, { videoKey, market, partNumber, locale }) {
  const provider = String(offer.provider || (String(offer.marketplace || '').startsWith('ebay') ? 'ebay' : 'amazon')).toLowerCase();
  const placement = `video-${String(videoKey || 'clip')}`.slice(0, 20).replace(/[^a-z0-9-]/gi, '-');
  return withAffiliateAttribution(offer.url, {
    provider,
    marketplace: offer.marketplace,
    pageType: 'video',
    partNumber,
    placement,
    market: normalizeMarket(market),
    locale: normalizeLocale(locale) === 'de' ? 'de-DE' : 'nl-NL',
    linkType: 'DIRECT_OFFER'
  });
}

function truncateTitleAtWord(text, max) {
  const value = String(text || '').trim();
  if (value.length <= max) return value;
  const slice = value.slice(0, Math.max(1, max - 1));
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > Math.floor(max * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[\s/|,–-]+$/, '')}…`;
}

/**
 * YouTube accepts at most 100 characters per title. Return the first candidate
 * that fits; otherwise cut the preferred candidate at a word boundary.
 */
export function fitYouTubeTitle(candidates, { maxLength = YOUTUBE_TITLE_MAX_LENGTH } = {}) {
  const list = (Array.isArray(candidates) ? candidates : [candidates])
    .map((candidate) => String(candidate || '').trim())
    .filter(Boolean);
  const fitting = list.find((candidate) => candidate.length <= maxLength);
  if (fitting) return fitting;
  return truncateTitleAtWord(list[0] || '', maxLength);
}

export function hashDescription(text) {
  const value = String(text || '');
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function productDisplayName(product, locale) {
  return locale === 'de' ? (product.name_de || product.name) : product.name;
}

function renderProductForMarket(product, { videoKey, market, locale }) {
  const de = locale === 'de';
  const name = productDisplayName(product, de ? 'de' : 'nl');
  const lines = [`• ${name} (${product.part_number_display})`];
  const marketEntry = product.markets?.[market];
  const offers = Array.isArray(marketEntry?.active_offers) ? marketEntry.active_offers : [];
  if (offers.length > 0) {
    for (const offer of offers.slice(0, 2)) {
      const url = buildVideoAffiliateUrl(offer, { videoKey, market, partNumber: product.part_number, locale: de ? 'de' : 'nl' });
      const display = getMarketplaceDisplayName(offer.marketplace) || offer.marketplace;
      lines.push(`  ${de ? 'Kaufen bei' : 'Bekijk op'} ${display}${de ? ' (Affiliate-Link)' : ' (affiliatelink)'}: ${url}`);
    }
  } else {
    lines.push(`  ${de ? 'Kaufmöglichkeit: noch nicht bestätigt (kein aktiver Kauf-Link)' : 'Koopmogelijkheid: nog niet bevestigd (geen actieve kooplink)'}`);
  }
  if (marketEntry?.durable_link_path) {
    lines.push(`  ${de ? 'Produktseite mit aktuellen Angeboten' : 'Productpagina met actuele aanbiedingen'}: ${withYoutubeUtm(`${YOUTUBE_SITE_ORIGIN}${marketEntry.durable_link_path}`, videoKey, { market, locale, content: `product-${product.part_number}` })}`);
  }
  if (product.compatibility) {
    lines.push(`  ${de ? 'Kompatibilität' : 'Compatibiliteit'}: ${product.compatibility}`);
  }
  return lines.join('\n');
}

function renderMarketSection(resolved, { market, locale, variant = 'single' }) {
  const de = locale === 'de';
  const maintenance = TOPIC_MAINTENANCE_COPY[resolved.video.maintenance_action] || null;
  const title = resolved.video.title?.[locale] || resolved.video.title?.nl || resolved.video_key;
  const intro = maintenance ? maintenance[locale] : (de
    ? 'Instructievideo von STIHLDecoder.'
    : 'Instructievideo van STIHLDecoder.');
  const products = Array.isArray(resolved.primary_products) ? resolved.primary_products : [];
  const lines = [];
  lines.push(de ? `▶ Titel: ${title}` : `▶ Titel: ${title}`);
  lines.push('');
  lines.push(intro);
  lines.push('');
  if (products.length > 0) {
    lines.push(de ? '🔧 Producten en artikelnummers uit de video:' : '🔧 Producten en artikelnummers uit de video:');
    lines.push(de
      ? 'Let op: een specifiek onderdeel is niet universeel passend. Controleer altijd jouw STIHL-model, uitvoering en bouwjaar.'
      : 'Let op: een specifiek onderdeel is niet universeel passend. Controleer altijd jouw STIHL-model, uitvoering en bouwjaar.');
    for (const product of products) {
      lines.push(renderProductForMarket(product, { videoKey: resolved.video_key, market, locale }));
    }
    lines.push('');
  } else {
    lines.push(de
      ? 'In dieser Anleitung sind keine spezifisch passenden Ersatzteile genannt; daher enthält die Beschreibung keine Produktlinks.'
      : 'Bij deze instructie horen geen specifieke vervangingsonderdelen; daarom bevat deze beschrijving geen productlinks.');
    lines.push('');
  }
  const related = TOPIC_RELATED_LINKS[resolved.video.topic]?.[locale] || [];
  if (related.length > 0) {
    lines.push(de ? '📄 Nützliche Seiten auf STIHLDecoder.nl:' : '📄 Nuttige pagina’s op STIHLDecoder.nl:');
    for (const link of related) {
      lines.push(`• ${link.label}: ${withYoutubeUtm(`${YOUTUBE_SITE_ORIGIN}${link.path}`, resolved.video_key, { market, locale, content: 'related' })}`);
    }
    lines.push('');
  }
  lines.push(de
    ? `🌐 Website: ${withYoutubeUtm(`${YOUTUBE_SITE_ORIGIN}/de/`, resolved.video_key, { market, locale, content: 'home' })}`
    : `🌐 Website: ${withYoutubeUtm(`${YOUTUBE_SITE_ORIGIN}/`, resolved.video_key, { market, locale, content: 'home' })}`);
  const hasAffiliateLinks = products.some((product) => (product.markets?.[market]?.active_offers || []).length > 0);
  if (hasAffiliateLinks) {
    lines.push('');
    lines.push(de
      ? `Transparantie: ${AMAZON_ASSOCIATES_DISCLOSURE_DE} ${AFFILIATE_DISCLOSURE_TEXT_DE}`
      : `Transparantie: ${AMAZON_ASSOCIATES_DISCLOSURE_NL} ${AFFILIATE_DISCLOSURE_TEXT}`);
  }
  if (variant === 'single') {
    lines.push('');
    lines.push((TOPIC_HASHTAGS[resolved.video.topic] || ['#STIHL', '#STIHLDecoder']).join(' '));
  }
  return { text: lines.join('\n'), hasAffiliateLinks };
}

function buildPinnedComment(resolved, { market, locale }) {
  const de = locale === 'de';
  const products = resolved.primary_products || [];
  const direct = products.flatMap((product) => product.markets?.[market]?.active_offers || []);
  const siteLink = withYoutubeUtm(`${YOUTUBE_SITE_ORIGIN}${market === 'DE' ? '/de/' : '/'}`, resolved.video_key, { market, locale, content: 'pinned-comment' });
  const lines = [];
  if (de) {
    lines.push(`Frage zur Maschine? Finde passende Teile und Anleitungen auf STIHLDecoder.nl: ${siteLink}`);
    lines.push('Nenne in den Kommentaren dein STIHL-Modell und das gewünschte Teilenummer, dann helfen wir dir weiter.');
    if (direct.length > 0) lines.push('Hinweis: Die Beschreibung enthält Affiliate-Links zu bestätigten Angeboten.');
  } else {
    lines.push(`Vraag over je machine? Vind passende onderdelen en uitleg op STIHLDecoder.nl: ${siteLink}`);
    lines.push('Noem in de reacties je STIHL-model en het gezochte artikelnummer, dan helpen we je verder.');
    if (direct.length > 0) lines.push('Let op: de beschrijving bevat affiliatelinks naar bevestigde aanbiedingen.');
  }
  return lines.join('\n');
}

/**
 * Generates copy-ready YouTube descriptions for a resolved video.
 * locale: 'nl' | 'de' | 'combined'
 */
export function generateYouTubeDescriptions(resolved, { locale = 'nl' } = {}) {
  if (!resolved || !resolved.video) return null;
  const mode = normalizeLocale(locale);
  const titleBase = (lang) => resolved.video.title?.[lang] || resolved.video.title?.nl || resolved.video_key;
  const nlSection = renderMarketSection(resolved, { market: 'NL', locale: 'nl', variant: mode === 'combined' ? 'part' : 'single' });
  const deSection = renderMarketSection(resolved, { market: 'DE', locale: 'de', variant: mode === 'combined' ? 'part' : 'single' });
  const hashtags = TOPIC_HASHTAGS[resolved.video.topic] || ['#STIHL', '#STIHLDecoder'];
  let title;
  let description;
  let pinnedComment;
  if (mode === 'de') {
    title = fitYouTubeTitle([`${titleBase('de')} | STIHLDecoder`, titleBase('de')]);
    description = deSection.text;
    pinnedComment = buildPinnedComment(resolved, { market: 'DE', locale: 'de' });
  } else if (mode === 'combined') {
    title = fitYouTubeTitle([
      `${titleBase('nl')} / ${titleBase('de')} | STIHLDecoder`,
      `${titleBase('nl')} / ${titleBase('de')}`
    ]);
    description = [
      '════════════════════════════',
      'NEDERLANDS (NL)',
      '════════════════════════════',
      nlSection.text,
      '',
      '════════════════════════════',
      'DEUTSCH (DE)',
      '════════════════════════════',
      deSection.text,
      '',
      hashtags.join(' ')
    ].join('\n');
    pinnedComment = [
      buildPinnedComment(resolved, { market: 'NL', locale: 'nl' }),
      '',
      buildPinnedComment(resolved, { market: 'DE', locale: 'de' })
    ].join('\n');
  } else {
    title = fitYouTubeTitle([`${titleBase('nl')} | STIHLDecoder`, titleBase('nl')]);
    description = nlSection.text;
    pinnedComment = buildPinnedComment(resolved, { market: 'NL', locale: 'nl' });
  }
  const combinedHasAffiliate = nlSection.hasAffiliateLinks || deSection.hasAffiliateLinks;
  const isShort = resolved.video?.is_short === true || /\/shorts\//.test(String(resolved.video?.youtube_url || ''));
  return {
    video_key: resolved.video_key,
    youtube_id: resolved.youtube_id,
    locale: mode,
    title,
    title_length: title.length,
    title_max_length: YOUTUBE_TITLE_MAX_LENGTH,
    title_within_limit: title.length <= YOUTUBE_TITLE_MAX_LENGTH,
    description,
    pinned_comment: pinnedComment,
    hashtags,
    has_affiliate_links: combinedHasAffiliate,
    link_clickable: !isShort,
    platform_note: isShort
      ? 'Short: externe links in de beschrijving en reacties zijn niet klikbaar op YouTube. De vastgezette reactie en duurzame link staan als tekst klaar.'
      : 'Lange video: klikbare beschrijving vereist toegang tot YouTube advanced features.',
    description_hash: hashDescription(`${title}\n${description}`),
    generated_at: new Date().toISOString()
  };
}
