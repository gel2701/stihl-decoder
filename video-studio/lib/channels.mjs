/**
 * Publication channel profiles for the STIHLDecoder Video Studio.
 *
 * One profile per language/market:
 *  - nl: STIHLDecoder.nl (Dutch site, NL market, Dutch voice-over)
 *  - de: STIHLDecoder.nl/de/ (German site, DE market, German voice-over)
 *  - en: STIHLDecoder.nl (English text, NL market)
 *
 * A profile only changes presentation and market choice: language, house
 * style, website references, voice-over language, thumbnail texts and which
 * market link set from the existing Video Commerce Engine is used. Affiliate
 * safety rules, Two-Gate and market eligibility stay in the existing engine.
 */
import { loadBrandProfile } from './brand.mjs';

export const CHANNEL_PROFILES = Object.freeze({
  nl: Object.freeze({
    id: 'nl',
    language: 'nl',
    locale: 'nl-NL',
    name: 'STIHLDecoder.nl',
    site_label: 'STIHLDecoder.nl',
    site_url: 'https://www.stihldecoder.nl',
    site_path: '/',
    market: 'NL',
    voice_lang: 'nl',
    brand_suffix: 'STIHLDecoder.nl',
    thumbnail_kicker: 'STIHL-uitleg',
    info_bar_text: 'STIHLDecoder.nl',
    description_label: 'Meer informatie en onderdelen op STIHLDecoder.nl:'
  }),
  de: Object.freeze({
    id: 'de',
    language: 'de',
    locale: 'de-DE',
    name: 'STIHLDecoder.nl/de/',
    site_label: 'STIHLDecoder.nl/de/',
    site_url: 'https://www.stihldecoder.nl/de/',
    site_path: '/de/',
    market: 'DE',
    voice_lang: 'de',
    brand_suffix: 'STIHLDecoder.nl/de/',
    thumbnail_kicker: 'STIHL-Anleitung',
    info_bar_text: 'STIHLDecoder.nl/de/',
    description_label: 'Mehr Informationen und Teile auf STIHLDecoder.nl/de/:'
  }),
  en: Object.freeze({
    id: 'en',
    language: 'en',
    locale: 'en',
    name: 'STIHLDecoder.nl',
    site_label: 'STIHLDecoder.nl',
    site_url: 'https://www.stihldecoder.nl',
    site_path: '/',
    market: 'NL',
    voice_lang: 'en',
    brand_suffix: 'STIHLDecoder.nl',
    thumbnail_kicker: 'STIHL guide',
    info_bar_text: 'STIHLDecoder.nl',
    description_label: 'More information and parts at STIHLDecoder.nl:'
  })
});

function normalizeLang(lang) {
  const raw = String(lang || 'nl').toLowerCase();
  if (raw.startsWith('de')) return 'de';
  if (raw.startsWith('en')) return 'en';
  return 'nl';
}

/** Return the channel profile for a language (nl/de/en; unknown falls back to nl). */
export function getChannelProfile(lang) {
  return CHANNEL_PROFILES[normalizeLang(lang)];
}

export function channelLanguage(lang) {
  return getChannelProfile(lang).language;
}

/**
 * Brand profile for one channel: the shared STIHLDecoder house style with
 * channel-specific website references, info bar and intro/outro texts.
 * Returns a new object; the base brand is never mutated.
 */
export function channelBrand(lang, baseBrand = loadBrandProfile()) {
  const channel = getChannelProfile(lang);
  const brand = structuredClone(baseBrand || {});
  brand.name = channel.name;
  brand.site_label = channel.site_label;
  brand.site_url = channel.site_url;
  brand.channel = { ...channel };
  brand.info_bar = { ...(brand.info_bar || {}), text: channel.info_bar_text };
  brand.intro = { ...(brand.intro || {}), kicker: channel.site_label };
  brand.outro = { ...(brand.outro || {}) };
  return brand;
}

/**
 * Localise a brand-text value for the channel language. Fallback to nl/en
 * keeps existing brand files working.
 */
export function channelBrandText(brand, section, key, lang) {
  const channel = getChannelProfile(lang);
  const node = brand?.[section]?.[key];
  if (node && typeof node === 'object') {
    return node[channel.language] || node.nl || node.en || '';
  }
  return node || '';
}

export function channelSummary(lang) {
  const channel = getChannelProfile(lang);
  return {
    id: channel.id,
    language: channel.language,
    locale: channel.locale,
    name: channel.name,
    site_label: channel.site_label,
    site_url: channel.site_url,
    site_path: channel.site_path,
    market: channel.market,
    voice_lang: channel.voice_lang,
    brand_suffix: channel.brand_suffix,
    thumbnail_kicker: channel.thumbnail_kicker
  };
}

export function allChannelSummaries() {
  return Object.keys(CHANNEL_PROFILES).map((lang) => channelSummary(lang));
}
