/**
 * src/i18n/locales.js
 *
 * Phase DE-1 — Locale registry for STIHLDecoder.
 *
 * One application, one parts database, two public languages:
 *  - nl-NL lives at the site root and keeps every existing URL.
 *  - de-DE lives under the /de/ prefix (the Dutch routes are never moved).
 *
 * The locale is also the market boundary: a German page always resolves
 * offers against the German delivery market (see src/affiliate/MarketContext.js).
 * Language and market are intentionally separate concepts: a future Austrian
 * page could reuse de-DE copy while evaluating a different delivery country.
 */

export const SUPPORTED_LOCALES = Object.freeze(['nl-NL', 'de-DE']);
export const DEFAULT_LOCALE = 'nl-NL';

export const LOCALE_CONFIG = Object.freeze({
  'nl-NL': Object.freeze({
    code: 'nl-NL',
    htmlLang: 'nl',
    ogLocale: 'nl_NL',
    hreflang: 'nl-NL',
    pathPrefix: '',
    market: 'NL',
    label: 'Nederlands',
    nativeLabel: 'Nederlands'
  }),
  'de-DE': Object.freeze({
    code: 'de-DE',
    htmlLang: 'de',
    ogLocale: 'de_DE',
    hreflang: 'de-DE',
    pathPrefix: '/de',
    market: 'DE',
    label: 'Deutsch',
    nativeLabel: 'Deutsch'
  })
});

export const DE_PREFIX = LOCALE_CONFIG['de-DE'].pathPrefix;

/**
 * @param {string} locale
 * @returns {typeof LOCALE_CONFIG['nl-NL']}
 */
export function getLocaleConfig(locale) {
  return LOCALE_CONFIG[locale] || LOCALE_CONFIG[DEFAULT_LOCALE];
}

/**
 * Resolves the locale from a request path. Anything under /de/ is German.
 * @param {string} pathname
 * @returns {'nl-NL'|'de-DE'}
 */
export function localeFromPath(pathname = '/') {
  const path = String(pathname || '/');
  if (path === DE_PREFIX || path.startsWith(`${DE_PREFIX}/`)) {
    return 'de-DE';
  }
  return DEFAULT_LOCALE;
}

/**
 * Removes the /de prefix, returning the market-neutral path used by the data layer.
 * `/de/kettingzagen/ms-170/` -> `/kettingzagen/ms-170/`
 * @param {string} pathname
 * @returns {string}
 */
export function stripLocalePrefix(pathname = '/') {
  const path = String(pathname || '/');
  if (path === DE_PREFIX || path === `${DE_PREFIX}/`) return '/';
  if (path.startsWith(`${DE_PREFIX}/`)) return path.slice(DE_PREFIX.length);
  return path;
}

/**
 * Prefixes a canonical Dutch path for the given locale.
 * @param {string} pathname
 * @param {string} locale
 * @returns {string}
 */
export function localizePath(pathname = '/', locale = DEFAULT_LOCALE) {
  const neutral = stripLocalePrefix(pathname);
  if (locale === DEFAULT_LOCALE) return neutral;
  const prefix = getLocaleConfig(locale).pathPrefix;
  return neutral === '/' ? `${prefix}/` : `${prefix}${neutral}`;
}

/**
 * Builds the hreflang alternate map for a path that exists in both languages.
 * Only call this for pages that really exist in German (the published pilot set).
 *
 * @param {string} neutralPath canonical Dutch path, e.g. `/kettingzagen/ms-170/`
 * @returns {Record<string, string>|null}
 */
export function buildAlternatePaths(neutralPath) {
  const path = stripLocalePrefix(neutralPath);
  if (!path || path === '/') {
    return { 'nl-NL': '/', 'de-DE': '/de/' };
  }
  return {
    'nl-NL': path,
    'de-DE': `${DE_PREFIX}${path}`
  };
}

/**
 * Validates that a locale is supported.
 * @param {string} locale
 * @returns {boolean}
 */
export function isSupportedLocale(locale) {
  return SUPPORTED_LOCALES.includes(locale);
}
