/**
 * src/affiliate/OfferEvidenceMatcher.js
 *
 * Phase 80 — One canonical product-identity decision for marketplace offers
 * (eBay Browse today; usable by any provider that passes structured evidence).
 *
 * Match taxonomy:
 *  - EXACT_MPN                              listing MPN equals the target part number.
 *  - EXACT_PART_NUMBER_WITH_CORROBORATION   part number appears in the title AND a
 *                                           structured, independent corroboration exists
 *                                           (an item aspect MPN, or an item model-compatibility
 *                                           aspect that intersects the STIHL catalog model
 *                                           relations for that part).
 *  - VERIFIED_REPLACEMENT                   the listing sells a replacement that is already
 *                                           registered as verified for the target part.
 *  - TITLE_ONLY_NEEDS_EVIDENCE              part number appears in the title but no
 *                                           corroboration exists yet.
 *  - CONTRADICTORY_MATCH                    no reference to the target part, or a conflicting
 *                                           part number is present.
 *
 * Fuzzy scoring is available for CANDIDATE DISCOVERY and EVIDENCE-GAP RANKING only.
 * It is never used to approve a product identity: `status` never becomes ACTIVE on
 * a fuzzy signal.
 */

import { validateGtin } from './GtinValidator.js';

export const MATCH_TYPES = Object.freeze({
  EXACT_MPN: 'EXACT_MPN',
  EXACT_PART_NUMBER_WITH_CORROBORATION: 'EXACT_PART_NUMBER_WITH_CORROBORATION',
  VERIFIED_REPLACEMENT: 'VERIFIED_REPLACEMENT',
  TITLE_ONLY_NEEDS_EVIDENCE: 'TITLE_ONLY_NEEDS_EVIDENCE',
  CONTRADICTORY_MATCH: 'CONTRADICTORY_MATCH'
});

export const OFFER_STATUSES = Object.freeze({
  ACTIVE: 'ACTIVE',
  NEEDS_EVIDENCE: 'NEEDS_EVIDENCE',
  REJECTED: 'REJECTED'
});

export const MATCH_BASIS = Object.freeze({
  EXACT_MPN: 'MPN_EXACT',
  EXACT_PART_NUMBER_WITH_CORROBORATION: 'PART_NUMBER_CORROBORATED',
  VERIFIED_REPLACEMENT: 'VERIFIED_REPLACEMENT',
  TITLE_ONLY_NEEDS_EVIDENCE: 'TITLE_ONLY'
});

const ACTIVE_MATCH_TYPES = new Set([
  MATCH_TYPES.EXACT_MPN,
  MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION,
  MATCH_TYPES.VERIFIED_REPLACEMENT
]);

const BUNDLE_TITLE_PATTERN = /\bkit\b|\bset\b|\bbundle\b|\bpack\b|\bcombi\b|\btune-up\b/i;
// Some STIHL parts are themselves sold as a fixed pack/set (for example
// "ZK C 14 (1=set of 10)" or "Blade (Set Of 2)"). A listing that names the
// exact target number and the same official pack size is not a loose bundle.
const OFFICIAL_PACK_PATTERN = /\(\s*1\s*=\s*set\s+(?:of|van)\s+(\d{1,2})\s*\)|\b(?:set\s+(?:of|van)|pack\s+of)\s+(\d{1,2})\b|\b(\d{1,2})\s*stuks\b/i;
const LISTING_PACK_PATTERNS = [
  /\b(?:set\s+(?:of|van)|pack\s+(?:of|van)|box\s+of|doos\s+van)\s+(\d{1,2})\b/gi,
  /\b(\d{1,2})\s*[- ]?(?:er[- ]?pack|er[- ]?set|pack|st[uü]cke?|stueck|stuks|pieces?|pi[eè]ces?|piezas|pezzi|sztuk|szt|pcs|stk)\b/gi,
  /\b(\d{1,2})\s*er\b/gi
];
const MULTI_COMPONENT_BUNDLE_PATTERN = /\b(?:kit|bundle|combi|tune[- ]?up|mit|met|with|inkl|incl|plus)\b|[+&]/i;
const EXTRA_COMPONENT_BUNDLE_PATTERN = /\b(?:bundle|combi|tune[- ]?up|mit|met|with|inkl|incl|plus)\b|[+&]/i;
const PACK_PRODUCT_TYPES = [
  { name: 'spark_plug', pattern: /\b(?:spark\s*plug|bougie|z(?:ü|ue|u)ndkerze|gl(?:ü|ue|u)hkerze|zk\s*[ch]\s*\d{1,2})\b/i },
  { name: 'blade', pattern: /\b(?:cutting\s*blade|blade|messer|messenset|schneidmesser|snijmes|snijmessen)\b/i },
  { name: 'chain', pattern: /\b(?:saw\s*chain|chain|kette|zaagketting|s(?:ä|a)gekette)\b/i },
  { name: 'air_filter', pattern: /\b(?:air\s*filter|luchtfilter|luftfilter)\b/i }
];
// Seller-declared manufacturer part numbers appear under localized aspect names.
// eBay.nl carries French, Italian, Spanish and Polish listings; every localized
// "manufacturer part number" field is the same fact as "Herstellernummer", and
// only an exact part-number match counts. A field name alone proves nothing.
const MPN_ASPECT_PATTERN = /^(?:mpn|manufacturer'?s?\s*part\s*number|manufacturer\s*part\s*(?:no|nr)\.?|hersteller-?nummer|herstellernummer|artikelnummer(?:\s*(?:(?:van|van\s*de)\s*)?fabrikant)?|referenznummer|referenz-?nr\.?|part\s*number|teilenummer|onderdeelnummer(?:\s*(?:(?:van|van\s*de)\s*)?fabrikant)?|num[eé]ro\s*de\s*pi[eè]ce(?:\s*(?:du\s*)?fabricant)?|pi[eè]ce\s*n[°o]|r[eé]f[eé]rence\s*(?:fabricant|constructeur)|codice\s*produttore|numero\s*parte\s*produttore|c[oó]digo\s*(?:de\s*pieza|fabricante)|n[uú]mero\s*de\s*pieza(?:\s*del\s*fabricante)?|numer\s*cz[eę][sś]ci(?:\s*producenta)?|numer\s*katalogowy)$/i;
// "OEM-Vergleichsnummer" states an OEM cross-reference. It is a seller claim of
// equivalence, so it only corroborates when it names the exact target number.
const OEM_REFERENCE_ASPECT_PATTERN = /^(?:oem[\s-]?(?:vergleichsnummern?|nummer|number|ref(?:erence)?|nr\.?)|oem)$/i;
const MODEL_ASPECT_PATTERN = /(modell|model|kompatib|compatib|passt\s*f(?:ü|ue)r|geeignet\s*f(?:ü|ue)r|geschikt\s*voor|fahrzeugmodell|applicable|suitable\s*(?:for|models)|adapted\s*to|adapt[eé]\s*[aà]|adatto\s*a|vglb\.|prodotto\s*compatible|produit\s*compatible|produktkompatibilit)/i;
// Boxed-number fields: eBay emits the label in the listing language.
const GTIN_ASPECT_PATTERN = /^(?:gtin(?:[\s-]?(?:8|12|13|14))?|ean(?:[\s-]?(?:code|nummer|number|upc))?|upc|barcode|bar\s*code|strichcode|code[\s-]?barres|codice\s*a\s*barre|c[oó]digo\s*de\s*barras)$/i;
// eBay fills empty mandatory aspects with a placeholder. Those strings are not
// identifiers: "Non applicable" must never corroborate a GTIN match.
const GTIN_PLACEHOLDER_PATTERN = /^(?:n\/?a|n\.a\.?|none|null|unknown|not\s*applicable|does\s*not\s*apply|non\s*applicable|non\s*sp[eé]cifi[eé](?:e)?|non\s*specificato|nicht\s*zutreffend|keine\s*angabe|no\s*aplicable|nie\s*dotyczy|niet\s*van\s*toepassing|0+|-+)$/i;
// STIHL model families. The numeric core identifies the family even when the
// listing writes a variant suffix ("MS 150 TC") that the catalog stores apart.
const MODEL_FAMILY_PATTERN = /\b(MS|FS|BR|BG|SH|TS|HT|BT|HL|KM|FC|HS|RE|RM|RMA|MB|SP|SE|SR|IMOW|RMI|FSA|BGA|HLA|KMA|MM|FSE|HSA|MSA)\s*-?\s*(\d{2,4})(?!\d)/gi;
// Non-numeric STIHL model families (chain sharpener ranges).
const ALPHA_MODEL_FAMILY_PATTERN = /\b(USG|HOS)\b/gi;
// Catalog names that are themselves an official kit or tool set.
const CATALOG_OFFICIAL_KIT_PATTERN = /\b(?:kit|set\s+of\s+tools|tool\s+set)\b/i;

/**
 * True when an aspect value is a marketplace placeholder, not an identifier.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isGtinPlaceholder(value) {
  return GTIN_PLACEHOLDER_PATTERN.test(String(value || '').trim());
}

/** True when an aspect name states a manufacturer part number. */
export function isMpnAspectName(name) {
  return MPN_ASPECT_PATTERN.test(String(name || '').trim());
}

/** True when an aspect name states an OEM cross-reference number. */
export function isOemReferenceAspectName(name) {
  return OEM_REFERENCE_ASPECT_PATTERN.test(String(name || '').trim());
}

/** True when an aspect name states model compatibility. */
export function isModelAspectName(name) {
  return MODEL_ASPECT_PATTERN.test(String(name || '').trim());
}

/**
 * Canonical GTIN form for comparison: every supported length (8/12/13/14) is
 * padded to 14 digits, so a UPC and its EAN-13 form match. Invalid check digits
 * are rejected: a mistyped number is not evidence.
 *
 * @param {string|number} rawGtin
 * @returns {string|null}
 */
export function normalizeGtin(rawGtin) {
  const str = String(rawGtin ?? '').trim();
  if (!str || isGtinPlaceholder(str)) return null;
  const digits = str.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const check = validateGtin(digits);
  if (!check.valid) return null;
  return digits.padStart(14, '0');
}

/**
 * Family keys ("MS150") named in a model text. A bare 3-4 digit number after a
 * family continues that family ("MS 150 TC / 151 TC" -> ms150, ms151).
 *
 * @param {string} text
 * @returns {string[]}
 */
export function modelFamilyKeys(text) {
  if (typeof text !== 'string') return [];
  const keys = new Set();
  const families = new Set();
  const pattern = new RegExp(MODEL_FAMILY_PATTERN.source, 'gi');
  let m;
  while ((m = pattern.exec(text))) {
    families.add(m[1].toUpperCase());
    keys.add(`${m[1].toUpperCase()}${m[2]}`);
  }
  if (families.size === 1) {
    const family = [...families][0];
    for (const bare of (text.match(/(?<![A-Za-z\d])\d{3,4}(?![\d])/g) || [])) keys.add(`${family}${bare}`);
  }
  const alpha = new RegExp(ALPHA_MODEL_FAMILY_PATTERN.source, 'gi');
  while ((m = alpha.exec(text))) keys.add(m[1].toUpperCase());
  return [...keys];
}

/**
 * Extracts every STIHL-style 11-digit part number (spaced, hyphenated or compact).
 *
 * @param {string} text
 * @returns {string[]}
 */
export function extractPartNumbers(text) {
  if (typeof text !== 'string' || !text) return [];
  const found = new Set();
  // STIHL part numbers appear as 4-3-4 groups. Sellers use spaces, hyphens,
  // dots and slashes between the groups ("1140/020/2950"); a slash form used to
  // fall through to PART_NUMBER_MISMATCH even though the title names the exact
  // target number. Only the grouping characters are extended: the identity
  // decision still needs an exact 11-digit match.
  const formatted = /(?<!\d)(\d{4})[\s\-./]*(\d{3})[\s\-./]*(\d{4})(?!\d)/g;
  let m;
  while ((m = formatted.exec(text))) found.add(`${m[1]}${m[2]}${m[3]}`);
  const compact = /(?<!\d)(\d{11})(?!\d)/g;
  while ((m = compact.exec(text))) found.add(m[1]);
  return [...found];
}

/**
 * @param {string} text
 * @param {string} partNumber canonical 11-digit part number
 * @returns {boolean}
 */
export function containsPartNumber(text, partNumber) {
  const target = String(partNumber || '').replace(/[\s-]/g, '');
  if (!/^\d{11}$/.test(target)) return false;
  return extractPartNumbers(String(text || '')).includes(target);
}

/**
 * Bundle/kit detection shared by the Browse client and the validation engine so
 * both layers apply exactly the same rule.
 *
 * @param {string} title
 * @returns {boolean}
 */
export function isBundleTitle(title) {
  return BUNDLE_TITLE_PATTERN.test(String(title || '').toLowerCase());
}

/**
 * Official pack/set size declared by a catalog part name, or null when the
 * part is not itself sold as a fixed pack/set.
 * @param {string} catalogPartName
 * @returns {number|null}
 */
export function officialPackSize(catalogPartName) {
  const match = String(catalogPartName || '').match(OFFICIAL_PACK_PATTERN);
  if (!match) return null;
  const size = Number(match[1] || match[2] || match[3]);
  return Number.isInteger(size) && size >= 2 && size <= 50 ? size : null;
}

/**
 * Returns the explicit pack quantities stated by a listing title.
 * @param {string} title
 * @returns {number[]}
 */
export function listingPackSizes(title) {
  const text = String(title || '').toLowerCase();
  const sizes = new Set();
  for (const pattern of LISTING_PACK_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text))) {
      const size = Number(match[1]);
      if (Number.isInteger(size) && size >= 2 && size <= 50) sizes.add(size);
    }
  }
  return [...sizes];
}

/**
 * True only when a bundle-like title is the official fixed pack/set of this
 * catalog part: same product type, same explicit pack size, and no additional
 * component. Identity evidence (exact part number / MPN) is still verified
 * separately by evaluateOffer(); this helper only prevents a false
 * BUNDLE_OR_KIT rejection.
 * @param {string} title
 * @param {string} catalogPartName
 * @returns {boolean}
 */
export function isOfficialPackListing(title, catalogPartName) {
  const officialSize = officialPackSize(catalogPartName);
  const catalogName = String(catalogPartName || '');
  const text = String(title || '');
  if (!isBundleTitle(text)) return false;
  const listingSizes = listingPackSizes(text);
  // Some official catalog products are themselves a kit or tool set
  // ("Stihl Pump Piston Kit", "Stihl Set Of Tools"). A listing of that exact
  // product is not a loose multi-component bundle when it names no extra part
  // and no conflicting pack size.
  if (CATALOG_OFFICIAL_KIT_PATTERN.test(catalogName)) {
    if (EXTRA_COMPONENT_BUNDLE_PATTERN.test(text)) return false;
    if (officialSize && (listingSizes.length === 0 || listingSizes.some(size => size !== officialSize))) return false;
    return true;
  }
  if (MULTI_COMPONENT_BUNDLE_PATTERN.test(text)) return false;
  if (!officialSize) return false;
  if (listingSizes.length === 0 || listingSizes.some(size => size !== officialSize)) return false;
  const catalogType = PACK_PRODUCT_TYPES.find(type => type.pattern.test(catalogName));
  if (!catalogType || !catalogType.pattern.test(text)) return false;
  return true;
}

/**
 * Normalizes a Browse aspect list ({ name, value } or localizedAspects) to pairs.
 *
 * @param {Array} aspects
 * @returns {Array<{ name: string, value: string }>}
 */
export function normalizeAspects(aspects) {
  if (!Array.isArray(aspects)) return [];
  const out = [];
  for (const aspect of aspects) {
    if (!aspect || typeof aspect !== 'object') continue;
    const name = typeof aspect.name === 'string' ? aspect.name : (typeof aspect.localizedName === 'string' ? aspect.localizedName : '');
    const value = typeof aspect.value === 'string' ? aspect.value : '';
    if (name && value) out.push({ name: name.trim(), value: value.trim() });
    const values = Array.isArray(aspect.values) ? aspect.values : null;
    if (name && values) {
      for (const v of values) {
        if (typeof v === 'string' && v.trim()) out.push({ name: name.trim(), value: v.trim() });
      }
    }
  }
  return out;
}

/**
 * Normalizes a STIHL model identifier for comparison ("MS 260 C-BE" -> "ms260cbe").
 *
 * @param {string} model
 * @returns {string}
 */
export function normalizeModelToken(model) {
  return String(model || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Extracts model tokens from free text using STIHL-style model families.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function extractModelTokens(text) {
  if (typeof text !== 'string') return [];
  const tokens = new Set();
  const pattern = /\b(?:MS|FS|BR|BG|SH|TS|HT|BT|HL|KM|FC|HS|RE|RM|RMA|MB|SP|SE|SR|IMOW|RMI|FSA|BGA|HLA|KMA|RMA)\s*-?\s*\d{2,4}(?:\s*[A-Z]{1,3}(?:-[A-Z]{1,3})?)?/gi;
  let m;
  while ((m = pattern.exec(text))) tokens.add(normalizeModelToken(m[0]));
  for (const bare of (text.match(/\b\d{3}\b/g) || [])) tokens.add(normalizeModelToken(bare));
  for (const m of (text.match(/\b(?:USG|HOS)\b/gi) || [])) tokens.add(normalizeModelToken(m));
  return [...tokens];
}

/**
 * Corroborates a title-only part number with structured listing evidence.
 * Every returned item links the exact part number to a second, inspectable source.
 *
 * @param {Object} params
 * @param {string} params.targetPart
 * @param {Array} [params.aspects]
 * @param {string[]} [params.catalogModels] STIHL catalog models known to use the part
 * @returns {Array<{ source: string, detail: string, matched: string[] }>}
 */
export function corroborateProductIdentity(params = {}) {
  const targetPart = String(params.targetPart || '').replace(/[\s-]/g, '');
  const aspects = normalizeAspects(params.aspects);
  const catalogModels = new Set((Array.isArray(params.catalogModels) ? params.catalogModels : [])
    .map(normalizeModelToken)
    .filter(Boolean));
  const corroboration = [];

  for (const aspect of aspects) {
    if (MPN_ASPECT_PATTERN.test(aspect.name) && extractPartNumbers(aspect.value).includes(targetPart)) {
      corroboration.push({
        source: 'EBAY_ITEM_ASPECT_MPN',
        detail: `${aspect.name}=${aspect.value}`,
        matched: [targetPart]
      });
    }
    if (OEM_REFERENCE_ASPECT_PATTERN.test(aspect.name) && extractPartNumbers(aspect.value).includes(targetPart)) {
      corroboration.push({
        source: 'EBAY_ITEM_ASPECT_OEM_REFERENCE',
        detail: `${aspect.name}=${aspect.value}`,
        matched: [targetPart]
      });
    }
  }

  if (catalogModels.size > 0) {
    const catalogFamilies = new Set();
    const catalogFamilyNumbers = new Map();
    for (const model of catalogModels) {
      for (const key of modelFamilyKeys(model)) catalogFamilies.add(key);
      // Catalog models arrive normalized ("ms150tc"); parse the family from the
      // token itself so the suffix does not hide the family. USG/HOS have no
      // numeric model number, so their family token is the whole key.
      const token = String(model || '').match(/^(imow|rma|fsa|bga|hla|kma|fse|hsa|msa|ms|fs|br|bg|sh|ts|ht|bt|hl|km|fc|hs|re|rm|mb|sp|se|sr|mm|usg|hos)(\d{2,4})?/i);
      if (token) {
        const family = token[1].toUpperCase();
        catalogFamilies.add(`${family}${token[2] || ''}`);
        if (token[2]) {
          const digits = token[2];
          if (digits.length >= 6) {
            for (let i = 0; i + 3 <= digits.length; i += 3) {
              const number = digits.slice(i, i + 3);
              if (!catalogFamilyNumbers.has(number)) catalogFamilyNumbers.set(number, new Set());
              catalogFamilyNumbers.get(number).add(`${family}${number}`);
            }
          } else {
            if (!catalogFamilyNumbers.has(digits)) catalogFamilyNumbers.set(digits, new Set());
            catalogFamilyNumbers.get(digits).add(`${family}${digits}`);
          }
        }
      }
    }
    for (const aspect of aspects) {
      if (!MODEL_ASPECT_PATTERN.test(aspect.name)) continue;
      const candidates = extractModelTokens(aspect.value);
      const matched = candidates.filter(token => catalogModels.has(token));
      if (matched.length > 0) {
        corroboration.push({
          source: 'EBAY_ITEM_ASPECT_MODEL',
          detail: `${aspect.name}=${aspect.value}`,
          matched: matched.slice(0, 10)
        });
      }
      // Same family, other variant suffix ("MS 150 TC" for catalog "MS 150"):
      // still a declared STIHL model that the catalog ties to this part number.
      if (catalogFamilies.size > 0) {
        const familyMatched = modelFamilyKeys(aspect.value).filter(key => catalogFamilies.has(key));
        if (familyMatched.length > 0) {
          corroboration.push({
            source: 'EBAY_ITEM_ASPECT_MODEL_FAMILY',
            detail: `${aspect.name}=${aspect.value}`,
            matched: familyMatched.slice(0, 10)
          });
        }
      }
      // Sellers often list bare model numbers in the model aspect
      // ("Model=460 441 361 290 270"). Match those numbers only against the
      // known models of this exact part, and never against a measurement.
      if (catalogFamilyNumbers.size > 0) {
        const bare = new Set();
        const bareRe = /(?<![\dA-Za-z])(\d{2,4})(?![\dA-Za-z])(?!\s*(?:mm|cm|cc|ml|cl|kg|g|l|v|ah|w|kw|bar|psi|rpm|m)\b)/gi;
        let bm;
        while ((bm = bareRe.exec(aspect.value))) bare.add(bm[1]);
        const bareMatched = [...bare].filter(number => catalogFamilyNumbers.has(number));
        if (bareMatched.length > 0) {
          const labels = new Set();
          for (const number of bareMatched) {
            for (const label of catalogFamilyNumbers.get(number)) labels.add(label);
          }
          corroboration.push({
            source: 'EBAY_ITEM_ASPECT_MODEL_FAMILY',
            detail: `${aspect.name}=${aspect.value}`,
            matched: [...labels].slice(0, 10)
          });
        }
      }
    }
  }

  const normalizedCatalogGtins = new Set((Array.isArray(params.catalogGtins) ? params.catalogGtins : [])
    .map(normalizeGtin)
    .filter(Boolean));
  if (normalizedCatalogGtins.size > 0) {
    const itemGtins = new Set([
      params.gtin,
      ...(Array.isArray(params.gtins) ? params.gtins : []),
      ...aspects.filter(a => GTIN_ASPECT_PATTERN.test(a.name)).map(a => a.value)
    ].map(normalizeGtin).filter(Boolean));
    const matchedGtins = [...itemGtins].filter(g => normalizedCatalogGtins.has(g));
    if (matchedGtins.length > 0) {
      corroboration.push({
        source: 'EBAY_ITEM_GTIN_CORROBORATED',
        detail: `gtin=${matchedGtins.join(',')}`,
        matched: matchedGtins
      });
    }
  }

  return corroboration;
}

/**
 * Canonical product-identity decision.
 *
 * @param {Object} params
 * @param {string} params.targetPart canonical 11-digit STIHL part number
 * @param {string} [params.title]
 * @param {string} [params.mpn] listing MPN
 * @param {string} [params.gtin]
 * @param {Array} [params.aspects]
 * @param {string} [params.brand]
 * @param {string} [params.manufacturer]
 * @param {string[]} [params.catalogModels]
 * @param {Array<string|{model:string}>} [params.officialManualModels] models proven for this exact part in official STIHL maintenance manuals
 * @param {Array<Object>} [params.officialManualEvidence] document/page reference per official model
 * @param {Array<{part_number:string,replacement_part_number:string,verified:boolean}>} [params.verifiedReplacements]
 * @returns {{ match_type: string, status: string, decision: 'ACCEPT'|'REVIEW'|'REJECT', match_basis: string, reason_codes: string[], corroboration: Array<Object>, evidence_gaps: string[], contradictory_part_numbers: string[] }}
 */
export function classifyOffer(params = {}) {
  const targetPart = String(params.targetPart || '').replace(/[\s-]/g, '');
  const title = String(params.title || '');
  const mpn = String(params.mpn || '');
  const reason_codes = [];
  const evidence_gaps = [];
  const add = code => { if (!reason_codes.includes(code)) reason_codes.push(code); };

  const result = (match_type, corroboration = [], contradictory = []) => {
    const status = ACTIVE_MATCH_TYPES.has(match_type)
      ? OFFER_STATUSES.ACTIVE
      : (match_type === MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE ? OFFER_STATUSES.NEEDS_EVIDENCE : OFFER_STATUSES.REJECTED);
    return {
      match_type,
      status,
      decision: status === OFFER_STATUSES.ACTIVE ? 'ACCEPT' : (status === OFFER_STATUSES.NEEDS_EVIDENCE ? 'REVIEW' : 'REJECT'),
      match_basis: MATCH_BASIS[match_type] || 'UNKNOWN',
      reason_codes,
      corroboration,
      evidence_gaps,
      contradictory_part_numbers: contradictory
    };
  };

  if (!/^\d{11}$/.test(targetPart)) {
    add('MISSING_REQUIRED_DATA');
    evidence_gaps.push('CANONICAL_PART_NUMBER');
    return result(MATCH_TYPES.CONTRADICTORY_MATCH);
  }

  // Verified replacements registered for this target part are not conflicts.
  const replacements = Array.isArray(params.verifiedReplacements) ? params.verifiedReplacements : [];
  const allowedReplacementNumbers = new Set();
  for (const replacement of replacements) {
    if (!replacement || replacement.verified !== true) continue;
    if (String(replacement.part_number || '').replace(/[\s-]/g, '') !== targetPart) continue;
    const replacementPart = String(replacement.replacement_part_number || '').replace(/[\s-]/g, '');
    if (/^\d{11}$/.test(replacementPart)) allowedReplacementNumbers.add(replacementPart);
  }
  const isAllowedReference = number => number === targetPart || allowedReplacementNumbers.has(number);

  // Conflicting part numbers always fail closed, even with an exact MPN.
  const mpnNumbers = extractPartNumbers(mpn);
  const titleNumbers = extractPartNumbers(title);
  const contradictory = [...new Set([...mpnNumbers, ...titleNumbers])].filter(n => !isAllowedReference(n));
  if (mpnNumbers.some(n => !isAllowedReference(n))) add('CONFLICTING_MPN');
  if (titleNumbers.some(n => !isAllowedReference(n))) add('CONFLICTING_TITLE_PART_NUMBER');
  if (contradictory.length > 0) {
    add('CONTRADICTORY_MATCH');
    return result(MATCH_TYPES.CONTRADICTORY_MATCH, [], contradictory);
  }

  // 1. Exact MPN — the strongest identity proof a marketplace can return.
  if (mpnNumbers.includes(targetPart)) {
    return result(MATCH_TYPES.EXACT_MPN, [{ source: 'LISTING_MPN', detail: mpn, matched: [targetPart] }]);
  }

  // 2. Verified replacement registered for this target part.
  for (const replacementPart of allowedReplacementNumbers) {
    if (mpnNumbers.includes(replacementPart) || containsPartNumber(title, replacementPart)) {
      return result(MATCH_TYPES.VERIFIED_REPLACEMENT, [{
        source: 'VERIFIED_REPLACEMENT_REGISTRY',
        detail: `verified replacement ${replacementPart} for ${targetPart}`,
        matched: [replacementPart]
      }]);
    }
  }

  if (!containsPartNumber(title, targetPart)) {
    add('PART_NUMBER_MISMATCH');
    return result(MATCH_TYPES.CONTRADICTORY_MATCH);
  }

  // 3. Title carries the exact part number: look for structured corroboration.
  const corroboration = corroborateProductIdentity({
    targetPart,
    aspects: params.aspects,
    catalogModels: params.catalogModels,
    gtin: params.gtin,
    gtins: params.gtins,
    catalogGtins: params.catalogGtins
  });
  if (corroboration.length > 0) {
    return result(MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION, corroboration);
  }

  // 4. Official STIHL documentation as additional compatibility evidence.
  // The title carries the exact part number (checked above). A model named in
  // the same title only corroborates identity when that exact part is proven
  // for the same model in an official STIHL maintenance manual supplied by the
  // caller. No model match, no corroboration: title-only stays NEEDS_EVIDENCE.
  const officialModels = Array.isArray(params.officialManualModels) ? params.officialManualModels : [];
  if (officialModels.length > 0) {
    const titleModelKeys = new Set(modelFamilyKeys(title));
    const manualEvidence = Array.isArray(params.officialManualEvidence) ? params.officialManualEvidence : [];
    const officialCorroboration = [];
    for (const entry of officialModels) {
      const model = String(typeof entry === 'string' ? entry : (entry?.model || '')).trim();
      if (!model) continue;
      const keys = modelFamilyKeys(model);
      if (!keys.some(key => titleModelKeys.has(key))) continue;
      const evidence = manualEvidence.find(item => item && String(item.model || '').trim() === model);
      // Documentary proof is mandatory: a bare model name is not evidence.
      if (!evidence || !String(evidence.document_id || '').trim()
        || (evidence.page == null && !String(evidence.section || '').trim())) continue;
      const reference = [evidence.document_id, evidence.page != null ? `p.${evidence.page}` : (evidence.section || '')]
        .filter(Boolean).join(' ');
      officialCorroboration.push({
        source: 'OFFICIAL_STIHL_MANUAL_COMPATIBILITY',
        detail: `${model} · ${reference}`,
        matched: [{ model, part_number: targetPart }]
      });
    }
    if (officialCorroboration.length > 0) {
      return result(MATCH_TYPES.EXACT_PART_NUMBER_WITH_CORROBORATION, officialCorroboration);
    }
  }

  evidence_gaps.push('LISTING_MPN', 'MODEL_COMPATIBILITY_CORROBORATION');
  return result(MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE);
}

/**
 * Token-overlap similarity (Fuse.js-style fuzzy pattern) used ONLY to rank
 * candidates and missing evidence. Never used as an approval signal.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number} 0..1
 */
export function fuzzySimilarity(a, b) {
  const tokenize = value => new Set(
    String(value || '')
      .toLowerCase()
      .split(/[^a-z0-9äöüß]+/)
      .filter(token => token.length > 2)
  );
  const left = tokenize(a);
  const right = tokenize(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared++;
  return shared / Math.max(left.size, right.size);
}

/**
 * Returns what evidence is missing for a candidate, given its current decision.
 *
 * @param {{ match_type?: string, shipping_status?: string }} state
 * @returns {string[]}
 */
export function missingEvidenceFor(state = {}) {
  const gaps = [];
  if (state.match_type === MATCH_TYPES.TITLE_ONLY_NEEDS_EVIDENCE) {
    gaps.push('LISTING_MPN', 'MODEL_COMPATIBILITY_CORROBORATION');
  } else if (!state.match_type) {
    gaps.push('PRODUCT_MATCH_DECISION');
  }
  if (state.shipping_status !== 'SHIPS_TO_NL_CONFIRMED') {
    gaps.push('SHIPPING_TO_NL');
  }
  return gaps;
}
