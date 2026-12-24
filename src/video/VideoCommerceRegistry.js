/**
 * Central STIHLDecoder Video Commerce Registry.
 *
 * One registry for every instruction video: the existing video metadata in
 * InstructionVideo.js is the single source for YouTube identity and copy, and
 * this module adds the commercial metadata. Products are linked by their
 * canonical product identity (the 11-digit STIHL part number), never only by an
 * ASIN or an eBay listing ID. The same product identity is reused everywhere,
 * so no second product list and no second affiliate engine is created.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { INSTRUCTION_VIDEOS, getInstructionVideo } from '../components/InstructionVideo.js';
import { MAINTENANCE_ACCESSORIES, findMaintenanceAccessory } from '../maintenance/AccessoryCatalog.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PARTS_CATALOG_PATH = path.join(ROOT_DIR, 'data', 'parts_catalog.json');

export const VIDEO_COMMERCE_SCHEMA_VERSION = 1;
export const VIDEO_COMMERCE_VERIFIED_ON = '2026-12-24';
export const MAX_PRIMARY_PRODUCTS = 5;

/**
 * Topic rules resolve products from the existing part index. Each rule is
 * narrow: a part name must match the include pattern and not the exclude
 * pattern. The resolver only surfaces a rule-derived part when the existing
 * affiliate engine has an active, verified, deliverable offer for it.
 */
export const VIDEO_TOPIC_PRODUCT_RULES = Object.freeze({
  'saw-chain': Object.freeze({
    maintenanceAction: 'chain-selection',
    label: { nl: 'Zaagketting en aandrijving', de: 'Sägekette und Antrieb' },
    include: /\bsägekette\b|\bsaegekette\b|\bsaw chains?\b|\bchain\b.*\bteeth\b|guide bar|\bführungsschiene\b|kettenrad|chain sprocket|chain pitch/i,
    exclude: /scabbard|cover|catcher|oil|file|sharpening|tensioner|brake|bar nut|chain guard|storage case|case for|bag|trouser|helmet|gauge|brace|spring/i,
    commercialPriority: 60
  }),
  'service-kit': Object.freeze({
    maintenanceAction: 'service-kit',
    label: { nl: 'Onderhoudsset', de: 'Wartungsset' },
    include: /service kit \d+\s*\(/i,
    exclude: /tank|cap|handle|bar|chain/i,
    commercialPriority: 90
  }),
  'air-filter': Object.freeze({
    maintenanceAction: 'air-filter',
    label: { nl: 'Luchtfilter', de: 'Luftfilter' },
    include: /air filter|luftfilter/i,
    exclude: /housing|cover|brush|knob|screw|cage/i,
    commercialPriority: 85
  }),
  'spark-plug': Object.freeze({
    maintenanceAction: 'spark-plug',
    label: { nl: 'Bougie', de: 'Zündkerze' },
    include: /spark plug|zündkerze|zuendkerze/i,
    exclude: /boot|pack of|set of|cap|wire|connector/i,
    commercialPriority: 80
  }),
  'fuel-filter': Object.freeze({
    maintenanceAction: 'fuel-filter',
    label: { nl: 'Brandstoffilter', de: 'Kraftstofffilter' },
    include: /fuel filter|kraftstofffilter|fuel pickup/i,
    exclude: /housing|tank cap/i,
    commercialPriority: 75
  })
});

/**
 * Commercial profile per video key. `productRefs` are explicit,
 * owner-approved product identities; `topicRules` resolve from the existing
 * part index. A video with neither gets no forced commercial links.
 */
export const VIDEO_COMMERCE_PROFILES = Object.freeze({
  'serial-location-ms391-ms311': Object.freeze({
    videoKey: 'serial-location-ms391-ms311',
    youtubeId: 'vzwNEZ-K9QE',
    topic: 'machine-identification',
    maintenanceAction: null,
    machineCategories: Object.freeze([]),
    models: Object.freeze(['ms-391', 'ms-311']),
    variants: Object.freeze([]),
    oemPartNumbers: Object.freeze([]),
    maintenanceProducts: Object.freeze([]),
    accessories: Object.freeze([]),
    requiredTools: Object.freeze([]),
    consumables: Object.freeze([]),
    compatibilityEvidence: Object.freeze([]),
    productRefs: Object.freeze([]),
    topicRules: Object.freeze([]),
    markets: Object.freeze(['NL', 'DE']),
    lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: 'Geen inhoudelijk relevant product: de video toont alleen de serienummerlocatie.'
  }),
  'chain-selection-stihl': Object.freeze({
    videoKey: 'chain-selection-stihl',
    youtubeId: '2sI8UYaj0Bk',
    topic: 'saw-chain',
    maintenanceAction: 'chain-selection',
    machineCategories: Object.freeze(['kettingzagen', 'accu-kettingzagen']),
    models: Object.freeze([]),
    variants: Object.freeze([]),
    oemPartNumbers: Object.freeze([]),
    maintenanceProducts: Object.freeze([]),
    accessories: Object.freeze([]),
    requiredTools: Object.freeze(['Kettingsleutel of draaiwerk voor de zaagbladmoer']),
    consumables: Object.freeze(['Zaagkettingolie']),
    compatibilityEvidence: Object.freeze([
      'Onderdeelnamen en model-fitments uit de bestaande onderdelenindex (data/parts_catalog.json en data/model_part_fitments.json).',
      'Actieve koopbaarheid uit de bestaande Amazon- en eBay-aanbodregisters.'
    ]),
    productRefs: Object.freeze([]),
    topicRules: Object.freeze(['saw-chain']),
    markets: Object.freeze(['NL', 'DE']),
    lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: 'Zaagketting- en aandrijfproducten worden geselecteerd via bestaande naam- en fitmentdata; alleen bewezen actieve aanbiedingen worden getoond.'
  }),
  'start-causes-stihl': Object.freeze({
    videoKey: 'start-causes-stihl',
    youtubeId: 'x_5tzX4gI0g',
    topic: 'start-problems',
    maintenanceAction: 'troubleshooting',
    machineCategories: Object.freeze(['kettingzagen']),
    models: Object.freeze([]),
    variants: Object.freeze([]),
    oemPartNumbers: Object.freeze([]),
    maintenanceProducts: Object.freeze([]),
    accessories: Object.freeze([]),
    requiredTools: Object.freeze(['Bougiesleutel', 'Kruiskopschroevendraaier']),
    consumables: Object.freeze(['Bougie', 'Luchtfilter', 'Brandstoffilter']),
    compatibilityEvidence: Object.freeze([
      'Onderdeelnamen voor luchtfilter, bougie en brandstoffilter uit de bestaande onderdelenindex.',
      'Actieve koopbaarheid uit de bestaande Amazon- en eBay-aanbodregisters.'
    ]),
    productRefs: Object.freeze([]),
    topicRules: Object.freeze(['service-kit', 'air-filter', 'spark-plug', 'fuel-filter']),
    markets: Object.freeze(['NL', 'DE']),
    lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: 'Alleen onderdelen die direct aansluiten op de genoemde oorzaken en bewezen actief leverbaar zijn.'
  }),
  'cold-warm-start-stihl': Object.freeze({
    videoKey: 'cold-warm-start-stihl',
    youtubeId: 'izA9L2ynIGw',
    topic: 'starting-procedure',
    maintenanceAction: null,
    machineCategories: Object.freeze(['kettingzagen']),
    models: Object.freeze([]),
    variants: Object.freeze([]),
    oemPartNumbers: Object.freeze([]),
    maintenanceProducts: Object.freeze([]),
    accessories: Object.freeze([]),
    requiredTools: Object.freeze([]),
    consumables: Object.freeze([]),
    compatibilityEvidence: Object.freeze([]),
    productRefs: Object.freeze([]),
    topicRules: Object.freeze([]),
    markets: Object.freeze(['NL', 'DE']),
    lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: 'Startprocedure zonder specifiek vervangingsonderdeel; geen productkoppeling geforceerd.'
  }),
  // Commercial pilot profile for the cleaning/maintenance video. The video is
  // not in the published YouTube registry yet, so youtubeId stays null and the
  // profile is never presented as a published video.
  'cleaning-maintenance-care-clean-kit': Object.freeze({
    videoKey: 'cleaning-maintenance-care-clean-kit',
    youtubeId: null,
    videoRegistered: false,
    topic: 'cleaning-maintenance',
    maintenanceAction: 'cleaning',
    machineCategories: Object.freeze(['kettingzagen']),
    models: Object.freeze([]),
    variants: Object.freeze([]),
    oemPartNumbers: Object.freeze(['07825168607', '07825168004', '00008819400']),
    maintenanceProducts: Object.freeze(['07825168607', '07825168004', '00008819400']),
    accessories: Object.freeze([]),
    requiredTools: Object.freeze(['Zachte borstel (meegeleverd in de Care & Clean Kit)']),
    consumables: Object.freeze(['VarioClean Eco 500 ml', 'VarioClean 500 ml']),
    compatibilityEvidence: Object.freeze([
      'STIHL NL/DE fabrikantpagina per artikelnummer (zie data/maintenance_accessories.json).',
      'Onafhankelijk GTIN-bewijs per nieuw artikel in data/maintenance_accessories.json.',
      'Bestaande canonieke kooproute voor 00008819400 via de centrale affiliate-engine.'
    ]),
    productRefs: Object.freeze([
      Object.freeze({ partNumber: '07825168607', role: 'maintenance-product', priority: 100, source: 'maintenance-accessories-catalog' }),
      Object.freeze({ partNumber: '07825168004', role: 'maintenance-product', priority: 90, source: 'maintenance-accessories-catalog' }),
      Object.freeze({ partNumber: '00008819400', role: 'maintenance-product', priority: 80, source: 'canonical-parts' })
    ]),
    topicRules: Object.freeze([]),
    markets: Object.freeze(['NL', 'DE']),
    lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: 'Care & Clean Kit MS Plus en VarioClean Eco zijn nog NEEDS_EVIDENCE; alleen VarioClean 00008819400 heeft een bestaande bewezen kooplink.'
  })
});

let partsCatalogCache = null;

function loadPartsCatalog() {
  if (partsCatalogCache) return partsCatalogCache;
  const raw = JSON.parse(fs.readFileSync(PARTS_CATALOG_PATH, 'utf8'));
  partsCatalogCache = Array.isArray(raw) ? raw : (raw.parts || []);
  return partsCatalogCache;
}

export function formatPartNumber(partNumber) {
  const clean = String(partNumber || '').replace(/\D/g, '');
  if (clean.length !== 11) return String(partNumber || '');
  return `${clean.slice(0, 4)} ${clean.slice(4, 7)} ${clean.slice(7)}`;
}

/**
 * Merge the existing video registry with the commercial profile. YouTube
 * identity always comes from InstructionVideo.js; a profile can never override
 * a verified YouTube ID or URL.
 */
export function getVideoCommerceEntry(videoKey) {
  const profile = VIDEO_COMMERCE_PROFILES[videoKey];
  if (!profile) return null;
  const video = getInstructionVideo(videoKey);
  const youtubeId = video?.youtubeId || profile.youtubeId || null;
  const youtubeUrl = video?.canonicalWatchUrl || (youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : null);
  return {
    video_key: videoKey,
    youtube_id: youtubeId,
    youtube_url: youtubeUrl,
    registered: Boolean(video),
    title: video ? video.title : {
      nl: 'Kettingzaag schoonmaken met Care & Clean Kit MS Plus',
      de: 'Motorsäge reinigen mit dem Care & Clean Kit MS Plus'
    },
    language: video?.inLanguage || 'nl-NL',
    translations: video ? ['nl', 'de'] : ['nl', 'de'],
    topic: profile.topic,
    maintenance_action: profile.maintenanceAction,
    machine_categories: [...profile.machineCategories],
    models: [...profile.models],
    variants: [...profile.variants],
    oem_part_numbers: [...profile.oemPartNumbers],
    maintenance_products: [...profile.maintenanceProducts],
    accessories: [...profile.accessories],
    required_tools: [...profile.requiredTools],
    consumables: [...profile.consumables],
    compatibility_evidence: [...profile.compatibilityEvidence],
    product_refs: profile.productRefs.map((ref) => ({ ...ref })),
    topic_rules: [...profile.topicRules],
    markets: [...profile.markets],
    last_commercial_verification_date: profile.lastCommercialVerificationDate,
    commercial_note: profile.commercialNote || null
  };
}

/**
 * All registered videos first (in registry order), followed by commercial
 * profiles whose video is not published yet.
 */
export function listVideoCommerceEntries() {
  const registeredKeys = Object.keys(INSTRUCTION_VIDEOS);
  const extraKeys = Object.keys(VIDEO_COMMERCE_PROFILES).filter((key) => !registeredKeys.includes(key));
  return [...registeredKeys, ...extraKeys]
    .map((key) => getVideoCommerceEntry(key))
    .filter(Boolean);
}

export function listRegisteredVideoCommerceEntries() {
  return listVideoCommerceEntries().filter((entry) => entry.registered);
}

/**
 * Product identity for a part number or a maintenance accessory. Reuses the
 * existing catalog records; never duplicates a product under another identity.
 */
export function resolveProductIdentity(partNumber) {
  const normalized = String(partNumber || '').replace(/\D/g, '');
  if (normalized.length !== 11) return null;
  const accessory = findMaintenanceAccessory(normalized);
  if (accessory) {
    return {
      product_id: `stihl:${normalized}`,
      part_number: normalized,
      part_number_display: formatPartNumber(normalized),
      name: accessory.name,
      name_de: accessory.name,
      description_nl: accessory.nl,
      description_de: accessory.de,
      source: accessory.canonicalPart ? 'canonical-parts' : 'maintenance-accessories-catalog',
      canonical_part: accessory.canonicalPart === true,
      brand: accessory.brand || 'STIHL',
      package_type: accessory.packageType || null,
      affiliate_admission: accessory.affiliateAdmission,
      catalog_landing_nl: accessory.canonicalPart ? `/onderdeelnummer/${normalized}/` : `/onderhoud-accessoires/?q=${normalized}`,
      catalog_landing_de: accessory.canonicalPart ? `/de/ersatzteil/${normalized}/` : `/de/pflege-zubehoer/?q=${normalized}`,
      evidence_refs: [
        accessory.sourceNl,
        accessory.sourceDe,
        accessory.gtinEvidence?.source,
        accessory.gtinEvidence?.additional_source
      ].filter(Boolean),
      last_verified: accessory.gtinEvidence?.observed_on || VIDEO_COMMERCE_VERIFIED_ON
    };
  }
  const catalog = loadPartsCatalog();
  const part = catalog.find((entry) => entry.part_number === normalized);
  if (!part) return null;
  return {
    product_id: `stihl:${normalized}`,
    part_number: normalized,
    part_number_display: part.part_number_display || formatPartNumber(normalized),
    name: part.part_name || part.part_name_normalized || `STIHL ${normalized}`,
    name_de: part.part_name_de || part.part_name || `STIHL ${normalized}`,
    description_nl: part.part_name || '',
    description_de: part.part_name_de || part.part_name || '',
    source: 'canonical-parts',
    canonical_part: true,
    brand: 'STIHL',
    package_type: null,
    affiliate_admission: 'CENTRAL_REGISTRY',
    catalog_landing_nl: `/onderdeelnummer/${normalized}/`,
    catalog_landing_de: `/de/ersatzteil/${normalized}/`,
    evidence_refs: [`https://www.stihldecoder.nl/onderdeelnummer/${normalized}/`, 'data/parts_catalog.json'],
    last_verified: VIDEO_COMMERCE_VERIFIED_ON
  };
}

/**
 * Parts from the existing catalog that match a topic rule. Deterministic and
 * capped by the caller; this function does not know about offers.
 */
export function findTopicRuleParts(topicRuleId, { limit = 80 } = {}) {
  const rule = VIDEO_TOPIC_PRODUCT_RULES[topicRuleId];
  if (!rule) return [];
  const matches = [];
  for (const part of loadPartsCatalog()) {
    const text = `${part.part_name || ''} ${part.part_name_de || ''}`;
    if (!rule.include.test(text)) continue;
    if (rule.exclude && rule.exclude.test(text)) continue;
    matches.push({
      part_number: part.part_number,
      rule: topicRuleId,
      commercial_priority: rule.commercialPriority
    });
    if (matches.length >= limit) break;
  }
  return matches;
}
