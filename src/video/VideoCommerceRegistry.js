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

import { INSTRUCTION_VIDEOS, getInstructionVideo, validateUploadDateTime, validateVideoObjectMetadata } from '../components/InstructionVideo.js';
import { MAINTENANCE_ACCESSORIES, findMaintenanceAccessory } from '../maintenance/AccessoryCatalog.js';
import {
  getVideoProfileStorePath,
  loadCustomVideoProfiles,
  saveCustomVideoProfile
} from './VideoProfileStore.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PARTS_CATALOG_PATH = path.join(ROOT_DIR, 'data', 'parts_catalog.json');

export const VIDEO_COMMERCE_SCHEMA_VERSION = 1;
export const VIDEO_COMMERCE_VERIFIED_ON = '2026-12-25';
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
    label: { nl: 'Zaagketting', de: 'Sägekette' },
    // Only real saw chains. Sprockets, covers and sharpening tools belong to
    // another topic and must never dominate a chain-selection video.
    include: /saw chains?|chainsaw chain|picco micro|\bpm3\b|chain\s+\d\/\d|\d+"?\s*[-–]\s*chain\b|ketten\s+\d\/\d|sägekette\b/i,
    exclude: /scabbard|cover|catcher|oil|file|sharpening|tensioner|brake|bar nut|chain guard|storage case|case for|bag|trouser|helmet|gauge|brace|spring|sprocket|kettenrad|kettenraddeckel|roller|sprocket cover|housing|wrench|tool|guide bar/i,
    commercialPriority: 95
  }),
  'guide-bar': Object.freeze({
    maintenanceAction: 'chain-selection',
    label: { nl: 'Zaagblad', de: 'Führungsschiene' },
    include: /guide bar|führungsschiene|schwert/i,
    exclude: /cover|scabbard|nut|tool|case|bag|sprocket|kettenrad|kettenraddeckel|scabbard|chain|catcher|storage/i,
    commercialPriority: 70
  }),
  'service-kit': Object.freeze({
    maintenanceAction: 'service-kit',
    label: { nl: 'Onderhoudsset', de: 'Wartungsset' },
    include: /service kit \d+\s*\(/i,
    exclude: /tank|cap|handle|bar|chain|no longer available|no lomger available/i,
    commercialPriority: 80
  }),
  'air-filter': Object.freeze({
    maintenanceAction: 'air-filter',
    label: { nl: 'Luchtfilter', de: 'Luftfilter' },
    include: /air filter|luftfilter/i,
    exclude: /housing|cover|brush|knob|screw|cage|assembly|base|set for|no longer available|no lomger available/i,
    commercialPriority: 90
  }),
  'spark-plug': Object.freeze({
    maintenanceAction: 'spark-plug',
    label: { nl: 'Bougie', de: 'Zündkerze' },
    include: /spark plug|zündkerze|zuendkerze/i,
    exclude: /boot|pack of|set of|pack\b|cap|wire|connector|wrench|spanner|no longer available|no lomger available/i,
    commercialPriority: 95
  }),
  'fuel-filter': Object.freeze({
    maintenanceAction: 'fuel-filter',
    label: { nl: 'Brandstoffilter', de: 'Kraftstofffilter' },
    include: /fuel filter|kraftstofffilter|fuel pickup/i,
    exclude: /housing|tank cap|no longer available|no lomger available/i,
    commercialPriority: 85
  }),
  'mowing-line': Object.freeze({
    maintenanceAction: 'line-replacement',
    label: { nl: 'Maaidraad', de: 'Mähfaden' },
    include: /mowing line|trimmer line|strimmer line|mähfaden|schneidfaden|rundfaden/i,
    exclude: /spool|head|cap|base|cover|plate|no longer available|no lomger available/i,
    commercialPriority: 95
  }),
  'mowing-head': Object.freeze({
    maintenanceAction: 'line-replacement',
    label: { nl: 'Maaikop', de: 'Mähkopf' },
    include: /trimcut|autocut|mowing head|mähkopf/i,
    exclude: /spool|cap|base|cover|plate|guard|no longer available|no lomger available/i,
    commercialPriority: 70
  })
});

/**
 * Commercial profile per video key. `productRefs` are explicit,
 * owner-approved product identities; `topicRules` resolve from the existing
 * part index. A video with neither gets no forced commercial links.
 *
 * `youtubeId` is only set for IDs confirmed through the public YouTube oEmbed
 * endpoint on the central channel (see InstructionVideo.js). Videos without a
 * confirmed ID keep `youtubeId: null` and are reported as open.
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
    commercialNote: 'Geen inhoudelijk relevant product: de video toont alleen de serienummerlocatie en is een Short.'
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
    topicRules: Object.freeze(['saw-chain', 'guide-bar']),
    markets: Object.freeze(['NL', 'DE']),
    lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: 'Zaagkettingen hebben voorrang; passende zaagbladen volgen daarna. Tandwielen horen niet bij dit onderwerp en worden niet geselecteerd.'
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
    topicRules: Object.freeze(['spark-plug', 'air-filter', 'fuel-filter', 'service-kit']),
    markets: Object.freeze(['NL', 'DE']),
    lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: 'Per oorzaak wordt een relevant product gekozen: bougies, luchtfilters, brandstoffilters en passende onderhoudssets. Alleen bewezen actieve aanbiedingen worden getoond.'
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
  'cleaning-maintenance-care-clean-kit': Object.freeze({
    videoKey: 'cleaning-maintenance-care-clean-kit',
    youtubeId: 'CO6mNhjLfIM',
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
    topicRules: Object.freeze(['service-kit']),
    markets: Object.freeze(['NL', 'DE']),
    lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: 'Reinigingsproducten en passende onderhoudssets; Care & Clean Kit MS Plus en VarioClean Eco blijven NEEDS_EVIDENCE tot alle bestaande gates zijn geslaagd.'
  }),
  'mowing-line-trimcut-31-2': Object.freeze({
    videoKey: 'mowing-line-trimcut-31-2',
    youtubeId: 'pFIZ9W1XIb4',
    topic: 'mowing-line',
    maintenanceAction: 'line-replacement',
    machineCategories: Object.freeze(['bosmaaiers']),
    models: Object.freeze(['trimcut-31-2']),
    variants: Object.freeze([]),
    oemPartNumbers: Object.freeze([]),
    maintenanceProducts: Object.freeze([]),
    accessories: Object.freeze([]),
    requiredTools: Object.freeze([]),
    consumables: Object.freeze(['Maaidraad 2,4 mm / 2,7 mm voor TrimCut 31-2']),
    compatibilityEvidence: Object.freeze([
      'Bewezen fitments uit de bestaande fitmentindex (bijvoorbeeld MOWING HEAD TRIMCUT 31 2).',
      'Actieve koopbaarheid uit de bestaande Amazon- en eBay-aanbodregisters.'
    ]),
    productRefs: Object.freeze([]),
    topicRules: Object.freeze(['mowing-line', 'mowing-head']),
    fitmentModelPattern: 'MOWING HEAD TRIMCUT 31 2',
    fitmentFilterRules: Object.freeze(['mowing-line']),
    markets: Object.freeze(['NL', 'DE']),
    lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: 'Alleen maaidraad met bewezen fitment voor TrimCut 31-2 en relevante TrimCut-maaikoppen; geen universele pasvormclaim.'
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
 * All profiles: built-in central profiles plus admin-added profiles stored on
 * the persistent disk. A stored profile never overrides a built-in key or a
 * confirmed YouTube ID from InstructionVideo.js.
 */
export function getAllVideoCommerceProfiles() {
  const profiles = { ...VIDEO_COMMERCE_PROFILES };
  let custom = [];
  try {
    custom = loadCustomVideoProfiles();
  } catch {
    custom = [];
  }
  for (const profile of custom) {
    if (!profile || !profile.videoKey || profiles[profile.videoKey]) continue;
    profiles[profile.videoKey] = profile;
  }
  return profiles;
}

function normalizeProfile(profile) {
  return {
    videoKey: profile.videoKey,
    youtubeId: profile.youtubeId || null,
    topic: profile.topic || 'general',
    maintenanceAction: profile.maintenanceAction || null,
    machineCategories: [...(profile.machineCategories || [])],
    models: [...(profile.models || [])],
    variants: [...(profile.variants || [])],
    oemPartNumbers: [...(profile.oemPartNumbers || [])],
    maintenanceProducts: [...(profile.maintenanceProducts || [])],
    accessories: [...(profile.accessories || [])],
    requiredTools: [...(profile.requiredTools || [])],
    consumables: [...(profile.consumables || [])],
    compatibilityEvidence: [...(profile.compatibilityEvidence || [])],
    productRefs: (profile.productRefs || []).map((ref) => ({ ...ref })),
    topicRules: [...(profile.topicRules || [])],
    fitmentModelPattern: profile.fitmentModelPattern || null,
    fitmentFilterRules: [...(profile.fitmentFilterRules || [])],
    markets: [...(profile.markets || ['NL', 'DE'])],
    lastCommercialVerificationDate: profile.lastCommercialVerificationDate || VIDEO_COMMERCE_VERIFIED_ON,
    commercialNote: profile.commercialNote || null,
    customTitle: profile.title || null,
    customDescription: profile.description || null,
    customLanguages: Array.isArray(profile.languages) ? profile.languages : null,
    customMetadata: profile.verifiedMetadata || null,
    publicationMetadata: profile.publicationMetadata || null,
    uploadDate: profile.uploadDate || profile.publicationMetadata?.published_at || null
  };
}

/**
 * Merge the existing video registry with the commercial profile. YouTube
 * identity always comes from InstructionVideo.js; a profile can never override
 * a verified YouTube ID or URL.
 */
export function getVideoCommerceEntry(videoKey) {
  const allProfiles = getAllVideoCommerceProfiles();
  const rawProfile = allProfiles[videoKey];
  if (!rawProfile) return null;
  const profile = normalizeProfile(rawProfile);
  const video = getInstructionVideo(videoKey);
  const youtubeId = video?.youtubeId || profile.youtubeId || null;
  const youtubeUrl = video?.canonicalWatchUrl || (youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : null);
  const isShort = Boolean(video?.watchUrl && /\/shorts\//.test(video.watchUrl)) || Boolean(rawProfile.isShort);
  const customTitle = profile.customTitle;
  const fallbackTitle = {
    nl: 'Kettingzaag schoonmaken met Care & Clean Kit MS Plus',
    de: 'Motorsäge reinigen mit dem Care & Clean Kit MS Plus'
  };
  const title = video ? video.title : (customTitle || fallbackTitle);
  const languages = video ? ['nl', 'de'] : (profile.customLanguages || ['nl', 'de']);
  // One publication timestamp feeds every NL/DE VideoObject. Validation is
  // reused from InstructionVideo.js so an incomplete schema is never emitted.
  const uploadDate = video?.uploadDate || profile.publicationMetadata?.published_at || profile.uploadDate || null;
  const videoObjectCandidate = {
    youtubeId,
    youtubeTitle: video?.youtubeTitle || customTitle?.nl || customTitle?.de || (typeof customTitle === 'string' ? customTitle : null),
    thumbnailUrl: video?.thumbnailUrl || (youtubeId ? `https://i.ytimg.com/vi/${youtubeId}/maxresdefault.jpg` : null),
    embedUrl: video?.embedUrl || (youtubeId ? `https://www.youtube-nocookie.com/embed/${youtubeId}` : null),
    uploadDate
  };
  const videoObjectValidation = validateVideoObjectMetadata(videoObjectCandidate);
  const publicationMetadata = profile.publicationMetadata
    ? { ...profile.publicationMetadata }
    : (video?.uploadDate ? {
        status: videoObjectValidation.upload_date_status,
        published_at: uploadDate,
        source: video.verifiedMetadataSource || null,
        verified_at: null,
        error: null
      } : null);
  return {
    video_key: videoKey,
    youtube_id: youtubeId,
    youtube_url: youtubeUrl,
    registered: Boolean(video) || Boolean(youtubeId),
    custom: !VIDEO_COMMERCE_PROFILES[videoKey],
    is_short: isShort,
    title,
    description: video ? (video.description || null) : (profile.customDescription || null),
    language: video?.inLanguage || 'nl-NL',
    translations: languages,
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
    fitment_model_pattern: profile.fitmentModelPattern,
    fitment_filter_rules: [...profile.fitmentFilterRules],
    markets: [...profile.markets],
    last_commercial_verification_date: profile.lastCommercialVerificationDate,
    commercial_note: profile.commercialNote || null,
    verified_metadata: profile.customMetadata || (video?.verifiedMetadataSource ? { source: video.verifiedMetadataSource } : null),
    upload_date: uploadDate,
    upload_date_status: videoObjectValidation.upload_date_status,
    video_object_valid: videoObjectValidation.valid,
    video_object_errors: videoObjectValidation.errors,
    publication_metadata: publicationMetadata
  };
}

/**
 * All registered videos first (in registry order), followed by commercial
 * profiles whose video is not published yet.
 */
export function listVideoCommerceEntries() {
  const registeredKeys = Object.keys(INSTRUCTION_VIDEOS);
  const allKeys = Object.keys(getAllVideoCommerceProfiles());
  const extraKeys = allKeys.filter((key) => !registeredKeys.includes(key));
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
export function findTopicRuleParts(topicRuleId, { limit = 200 } = {}) {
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

const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

/**
 * Validate admin input for a new central video profile. Only confirmed YouTube
 * IDs are accepted; product identities must already exist in the central
 * catalog or maintenance accessory catalog.
 */
export function validateVideoProfileInput(input = {}) {
  const errors = [];
  const videoKey = String(input.video_key || input.videoKey || '').trim().toLowerCase();
  const youtubeId = String(input.youtube_id || input.youtubeId || '').trim();
  const topic = String(input.topic || '').trim().toLowerCase();
  const maintenanceAction = input.maintenance_action || input.maintenanceAction || null;
  const title = {
    nl: String(input.title?.nl || input.title || '').trim().slice(0, 160),
    de: String(input.title?.de || input.title || '').trim().slice(0, 160)
  };
  const languages = [...new Set((Array.isArray(input.languages) ? input.languages : ['nl', 'de'])
    .map((lang) => String(lang).toLowerCase()))].filter((lang) => lang === 'nl' || lang === 'de');
  const models = [...new Set((Array.isArray(input.models) ? input.models : [])
    .map((model) => String(model).trim().toLowerCase()).filter((model) => SLUG_PATTERN.test(model)))];
  const machineCategories = [...new Set((Array.isArray(input.machine_categories) ? input.machine_categories : [])
    .map((category) => String(category).trim().toLowerCase()).filter((category) => SLUG_PATTERN.test(category)))];
  const rawProducts = Array.isArray(input.product_refs)
    ? input.product_refs
    : (Array.isArray(input.products) ? input.products : []);
  const productRefs = [];
  for (const rawRef of rawProducts.slice(0, MAX_PRIMARY_PRODUCTS)) {
    const partNumber = String(typeof rawRef === 'string' ? rawRef : (rawRef?.partNumber || rawRef?.part_number || '')).replace(/\D/g, '');
    if (!/^\d{11}$/.test(partNumber)) {
      errors.push(`Ongeldig artikelnummer: ${partNumber || '(leeg)'}`);
      continue;
    }
    if (!resolveProductIdentity(partNumber)) {
      errors.push(`Artikelnummer ${partNumber} bestaat niet in de bestaande catalogus.`);
      continue;
    }
    productRefs.push({
      partNumber,
      role: rawRef?.role || 'primary',
      priority: Number.isFinite(Number(rawRef?.priority)) ? Number(rawRef.priority) : (100 - productRefs.length * 10),
      source: rawRef?.source || 'admin-video-registry'
    });
  }
  const validTopicRules = (Array.isArray(input.topic_rules) ? input.topic_rules : [])
    .filter((rule) => Object.prototype.hasOwnProperty.call(VIDEO_TOPIC_PRODUCT_RULES, rule));
  const description = input.description && typeof input.description === 'object'
    ? {
        nl: String(input.description.nl || '').trim().slice(0, 4000),
        de: String(input.description.de || '').trim().slice(0, 4000)
      }
    : {
        nl: String(input.description_nl || input.description || '').trim().slice(0, 4000),
        de: String(input.description_de || input.description || '').trim().slice(0, 4000)
      };
  const suppliedUploadDate = input.upload_date ?? input.uploadDate ?? input.publication_metadata?.published_at ?? null;
  const uploadValidation = suppliedUploadDate !== null && suppliedUploadDate !== undefined
    ? validateUploadDateTime(suppliedUploadDate)
    : null;
  if (suppliedUploadDate !== null && suppliedUploadDate !== undefined && !uploadValidation.valid) {
    errors.push(`upload_date is ongeldig: ${uploadValidation.message}`);
  }
  if (!SLUG_PATTERN.test(videoKey)) errors.push('video_key moet een geldige slug zijn (a-z, 0-9, koppeltekens).');
  if (!YOUTUBE_ID_PATTERN.test(youtubeId)) errors.push('youtube_id moet een bevestigd 11-tekens YouTube-ID zijn.');
  if (!SLUG_PATTERN.test(topic)) errors.push('topic is verplicht.');
  if (!title.nl && !title.de) errors.push('Een Nederlandse of Duitse titel is verplicht.');
  if (languages.length === 0) errors.push('Minimaal één taal (nl of de) is verplicht.');
  if (productRefs.length === 0 && validTopicRules.length === 0) errors.push('Koppel minstens één relevant product of onderwerpregel.');
  if (errors.length > 0) return { valid: false, errors };

  return {
    valid: true,
    errors: [],
    profile: {
      videoKey,
      youtubeId,
      topic,
      maintenanceAction: maintenanceAction ? String(maintenanceAction).trim().toLowerCase() : null,
      machineCategories,
      models,
      variants: [],
      oemPartNumbers: productRefs.map((ref) => ref.partNumber),
      maintenanceProducts: [],
      accessories: [],
      requiredTools: [],
      consumables: [],
      compatibilityEvidence: ['Beheerder heeft dit profiel toegevoegd via de centrale registry met bestaande artikelidentiteiten.'],
      productRefs,
      topicRules: validTopicRules,
      fitmentModelPattern: input.fitment_model_pattern ? String(input.fitment_model_pattern).slice(0, 120) : null,
      fitmentFilterRules: validTopicRules,
      markets: ['NL', 'DE'],
      lastCommercialVerificationDate: VIDEO_COMMERCE_VERIFIED_ON,
      commercialNote: 'Aangemaakt via beveiligd beheer; producten verschijnen alleen bij een bewezen ACTIVE aanbieding.',
      title,
      description,
      languages,
      verifiedMetadata: {
        source: String(input.youtube_verified_source || 'YouTube oEmbed (beheercontrole)'),
        verified_on: VIDEO_COMMERCE_VERIFIED_ON
      },
      uploadDate: uploadValidation?.valid ? uploadValidation.normalized : null,
      publicationMetadata: uploadValidation?.valid ? {
        status: 'VALID',
        published_at: uploadValidation.normalized,
        source: String(input.publication_source || input.youtube_verified_source || 'YouTube metadata (beheercontrole)'),
        verified_at: new Date().toISOString(),
        error: null
      } : null
    }
  };
}

export function registerCustomVideoProfile(profile) {
  const storePath = getVideoProfileStorePath();
  saveCustomVideoProfile(profile, storePath);
  return getVideoCommerceEntry(profile.videoKey);
}
