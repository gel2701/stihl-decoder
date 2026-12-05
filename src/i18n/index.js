/**
 * src/i18n/index.js
 *
 * Phase DE-1 — Minimal, dependency-free translation layer.
 *
 * Design rules:
 *  - Flat key namespaces (`nav.home`, `parts.buyTitle`) stay easy to diff.
 *  - A missing key falls back to Dutch, then to the key itself. A German page
 *    never renders an empty label because one translation is missing.
 *  - This module only handles interface copy. Canonical data (part numbers,
 *    serial numbers, measurements, source titles) must never pass through it.
 */

import nlNL from './messages/nl-NL.js';
import deDE from './messages/de-DE.js';
import { DEFAULT_LOCALE, getLocaleConfig, isSupportedLocale } from './locales.js';

export const CATALOGS = Object.freeze({
  'nl-NL': nlNL,
  'de-DE': deDE
});

/**
 * @param {string} locale
 * @returns {Record<string, string>}
 */
export function getMessages(locale) {
  return CATALOGS[locale] || CATALOGS[DEFAULT_LOCALE];
}

/**
 * Lists every key a locale defines (used by the completeness test).
 * @param {string} locale
 * @returns {string[]}
 */
export function listMessageKeys(locale) {
  return Object.keys(getMessages(locale)).sort();
}

/**
 * @param {string} locale
 * @param {string} key
 * @returns {boolean}
 */
export function hasMessage(locale, key) {
  return Object.prototype.hasOwnProperty.call(getMessages(locale), key);
}

/**
 * @param {string} template
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
export function interpolate(template, vars = {}) {
  return String(template).replace(/\{(\w+)\}/g, (match, name) => {
    if (vars && Object.prototype.hasOwnProperty.call(vars, name)) {
      return String(vars[name]);
    }
    return match;
  });
}

/**
 * Translates one key, falling back to Dutch and finally to the key itself.
 *
 * @param {string} locale
 * @param {string} key
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
export function translate(locale, key, vars = {}) {
  const active = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
  const messages = getMessages(active);
  let value = messages[key];
  if (value === undefined) {
    value = CATALOGS[DEFAULT_LOCALE][key];
  }
  if (value === undefined) {
    return key;
  }
  return interpolate(value, vars);
}

/**
 * Creates a bound translator for one locale.
 * @param {string} locale
 * @returns {(key: string, vars?: Record<string, string|number>) => string}
 */
export function createTranslator(locale) {
  const active = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
  return (key, vars) => translate(active, key, vars);
}

/**
 * Escapes text for HTML text/attribute contexts.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * @param {string} locale
 * @returns {'nl'|'de'}
 */
export function getHtmlLang(locale) {
  return getLocaleConfig(locale).htmlLang;
}

export { DEFAULT_LOCALE, getLocaleConfig, isSupportedLocale };
