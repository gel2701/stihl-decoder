/**
 * Centralized SEO Meta Tag Builder for STIHLDecoder.nl
 */

export const DEFAULT_OG_IMAGE = 'https://www.stihldecoder.nl/og-image.png';
export const DEFAULT_OG_IMAGE_ALT = 'STIHLDecoder.nl — serienummer- en onderdeelcheck';

/**
 * Renders hreflang alternates for pages that exist in more than one language.
 * `alternates` is a locale-to-path map; paths are resolved against the primary
 * origin. Nothing is emitted when no alternates are supplied, so pages without
 * a published twin keep their head clean.
 *
 * @param {Record<string, string>|null} alternates
 * @param {string} canonicalUrl
 * @returns {string}
 */
export function renderAlternateHreflang(alternates, canonicalUrl) {
  if (!alternates || typeof alternates !== 'object') return '';
  const entries = Object.entries(alternates).filter(([, href]) => typeof href === 'string' && href);
  if (entries.length === 0) return '';
  const base = 'https://www.stihldecoder.nl';
  const lines = entries.map(([hreflang, href]) => {
    const absolute = href.startsWith('http') ? href : `${base}${href.startsWith('/') ? href : `/${href}`}`;
    return `    <link rel="alternate" hreflang="${hreflang}" href="${absolute}">`;
  });
  const xDefault = alternates['nl-NL'] || canonicalUrl;
  const absoluteDefault = xDefault.startsWith('http') ? xDefault : `${base}${xDefault.startsWith('/') ? xDefault : `/${xDefault}`}`;
  lines.push(`    <link rel="alternate" hreflang="x-default" href="${absoluteDefault}">`);
  return lines.join('\n');
}

export function renderSeoMeta({
  title,
  description,
  canonicalUrl,
  ogType = 'website',
  jsonLdData,
  robotsContent = 'index, follow',
  alternates = null,
  ogLocale = 'nl_NL',
  siteName = 'STIHLDecoder.nl',
  ogImage = DEFAULT_OG_IMAGE,
  ogImageAlt = DEFAULT_OG_IMAGE_ALT
}) {
  const defaultTitle = 'STIHL Serienummer & Bouwjaar Decoder | STIHLDecoder';
  const defaultDesc = 'Controleer het serienummer van uw STIHL machine en bekijk de zichtbare bronstatus van modeldata, zonder ongefundeerde model- of bouwjaarclaims.';

  const metaTitle = title || defaultTitle;
  const metaDesc = description || defaultDesc;
  const canonical = canonicalUrl || 'https://www.stihldecoder.nl/';
  const jsonLdBlocks = (Array.isArray(jsonLdData) ? jsonLdData : [jsonLdData])
    .filter((data) => data !== null && data !== undefined)
    .map((data) => {
      const serialized = data?.['@type'] === 'Dataset'
        ? JSON.stringify(data)
        : JSON.stringify(data, null, 2);
      return `<script type="application/ld+json">${serialized}</script>`;
    })
    .join('\n    ');

  return `
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <meta name="color-scheme" content="dark">
    <meta name="theme-color" content="#121824">
    <title>${metaTitle}</title>
    <meta name="description" content="${metaDesc}">
    <link rel="canonical" href="${canonical}">
    ${renderAlternateHreflang(alternates, canonical)}
    <meta name="robots" content="${robotsContent}">

    <!-- Favicon & Web App Branding Assets -->
    <link rel="icon" type="image/x-icon" href="/favicon.ico">
    <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
    <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png">
    <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png">
    <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png">
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
    <link rel="manifest" href="/site.webmanifest">

    <!-- Open Graph Tags -->
    <meta property="og:title" content="${metaTitle}">
    <meta property="og:description" content="${metaDesc}">
    <meta property="og:url" content="${canonical}">
    <meta property="og:type" content="${ogType}">
    <meta property="og:locale" content="${ogLocale}">
    <meta property="og:site_name" content="${siteName}">
    <meta property="og:image" content="${ogImage}">
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:alt" content="${ogImageAlt}">

    <!-- Twitter Card Tags -->
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${metaTitle}">
    <meta name="twitter:description" content="${metaDesc}">
    <meta name="twitter:image" content="${ogImage}">
    <meta name="twitter:image:alt" content="${ogImageAlt}">

    ${jsonLdBlocks}
  `;
}
