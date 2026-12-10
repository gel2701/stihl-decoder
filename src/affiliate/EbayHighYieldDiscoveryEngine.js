/**
 * src/affiliate/EbayHighYieldDiscoveryEngine.js
 *
 * Phase 109 — Scalable Multi-Result & Inverted-Index eBay First-Buy Discovery Engine.
 *
 * Reuses all existing canonical safeguards and storage boundaries:
 *  - EbayBrowseApiClient (searchSweep, searchItems, getItem, getRateLimitQuota)
 *  - EbayHighVolumeEngine.evaluateOffer() + OfferEvidenceMatcher + EbayShippingEvidence
 *  - EbayEvidenceRegistry & EbayShippingEvidenceRegistry (no duplicate getItem calls)
 *  - EbayOfferStore.saveEbayOfferStore() (atomic, preserving all existing ACTIVE offers)
 *  - Safety margin reservation (default 500 Browse calls) + immediate stop on HTTP 429
 */

import fs from 'node:fs';
import path from 'node:path';

import { PartNormalizer } from '../parts/PartNormalizer.js';
import { extractAllRaw11DigitMpns, formatPart, STRONG_MULTIPACK_RE } from './BulkMatchingEngine.js';
import { OFFER_STATUSES, isBundleTitle } from './OfferEvidenceMatcher.js';
import { EbayHighVolumeEngine } from './EbayHighVolumeEngine.js';
import { EbayEvidenceRegistry, classifyGetItemFailure } from './EbayEvidenceRegistry.js';
import { EbayShippingEvidenceRegistry } from './EbayShippingEvidenceRegistry.js';
import { DELIVERY_COUNTRY, SHIPPING_STATUS } from './EbayShippingEvidence.js';
import {
  classifyGetItemAttempt,
  GET_ITEM_DIAGNOSIS_OUTCOMES,
  summarizeGetItemDiagnosis
} from './GetItemWasteDiagnosis.js';
import { planCandidateOrder } from './NeedsEvidencePlanner.js';
import { ebayOfferKey, loadEbayStoreSummary, saveEbayOfferStoreStreaming } from './EbayOfferStore.js';
import {
  getEbayEvidenceRegistryPath,
  getEbayOfferStorePath,
  getEbayShippingEvidencePath
} from './AffiliateStoragePaths.js';
import { validateGtin } from './GtinValidator.js';
import { loadSupersessionRelations } from './SupersessionOfferResolver.js';
import { evaluateInstanceMemory, forceGarbageCollection } from './InstanceMemoryGuard.js';
import {
  appendSweepFailureHistory,
  BROWSE_MAX_LIMIT,
  BROWSE_MAX_OFFSET,
  buildCoverageIndex,
  classifySweepFailure,
  isDefinitiveSweepCompletion,
  isRetryExhausted,
  mergeCoverageIntervals,
  nextSweepAttemptState,
  planCoveragePages,
  readReportedCount,
  SWEEP_FAILURE_CATEGORIES,
  validateBrowsePagination
} from './EbayBrowsePagination.js';
import { classifyPartCategory } from '../search/IntelligentPartsSearchEngine.js';

const norm = p => PartNormalizer.normalizePartNumber(p);
const modelKey = s => String(s || '').toLowerCase().replace(/^stihl[_\s-]+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const RATE_LIMIT_RE = /HTTP 429|Too many requests|rate limit/i;

const GENERIC_SECTION_RE = /^(?:unresolved diagram section|model parts breakdown|extras|other)$/i;

/**
 * Derives verified catalog category exclusively from existing catalog/section metadata.
 * Never fabricates unproven classifications.
 */
export function resolveCatalogCategory({ partName = '', ghsPartName = '', explicitCategory = '', sectionName = '' } = {}) {
  const cleanExplicit = String(explicitCategory || '').trim();
  if (cleanExplicit && cleanExplicit.toLowerCase() !== 'uncategorized') return cleanExplicit;
  const combinedName = `${partName || ''} ${ghsPartName || ''}`.trim();
  if (combinedName) {
    const classified = classifyPartCategory(combinedName);
    if (classified?.id && classified.id !== 'overig') return classified.id;
  }
  const cleanSection = String(sectionName || '').trim();
  if (cleanSection && !GENERIC_SECTION_RE.test(cleanSection)) {
    const secClassified = classifyPartCategory(cleanSection);
    if (secClassified?.id && secClassified.id !== 'overig') return secClassified.id;
  }
  return combinedName ? 'overig' : 'uncategorized';
}

export const REPAIR_WEAR_RE = /\b(carburet+or|carburateur|vergaser|ignition|coil|module|ontsteking|z[uü]ndspule|spark\s*plug|bougie|filter|gasket|pakking|dichtung|seal|oliekeerring|simmerring|starter|recoil|rewind|clutch|koppeling|kupplung|oil\s*pump|oliepomp|[oö]lpumpe|cylinder|cilinder|zylinder|piston|zuiger|kolben|sprocket|kettenrad|muffler|uitlaat|auspuff|chain\s*brake|tensioner|manifold|intake|crankshaft|kurbelwelle|flywheel|hose|slang|schlauch|guide\s*bar|zaagblad|schwert|saw\s*chain|zaagketting|s[aä]gekette|mowing\s*head|maaikop|m[aä]hkopf|autocut|polycut|service\s*kit|bearing|lager|needle\s*cage|membran)\b/i;

export const TOP_EBAY_SELLERS = Object.freeze({
  EBAY_NL: [
    'newgardenstore',
    'qualitytools4sale',
    'robzgarage',
    'hatch4045',
    'die-moped-metzger',
    'daltonsatvs',
    'customchainsawparts',
    'soluzi56',
    'shoresmallenginepartsandaccessories',
    'dandrikop'
  ],
  EBAY_DE: [
    'msg-parts',
    'newgardenstore',
    'die-moped-metzger',
    'daltonsatvs',
    'sawpartsbybechtold',
    'saegenspezi_de'
  ]
});

export const HIGH_YIELD_SWEEP_TERMS = Object.freeze([
  // Top GSC priority never-researched prefixes (MS 201, MS 261, MS 880, MS 200, FS 90, BR 800)
  { query: 'STIHL 1145', family: 'MS_201_1145', priority: 100 },
  { query: 'STIHL 1141', family: 'MS_261_1141', priority: 98 },
  { query: 'STIHL 1124', family: 'MS_880_1124', priority: 95 },
  { query: 'STIHL 1129', family: 'MS_200_1129', priority: 94 },
  { query: 'STIHL 4180', family: 'FS_90_131_4180', priority: 92 },
  { query: 'STIHL 4282', family: 'BR_600_800_4282', priority: 90 },
  { query: 'STIHL 4147', family: 'FS_240_460_4147', priority: 88 },
  { query: 'STIHL 4237', family: 'HS_81_87_4237', priority: 86 },
  { query: 'STIHL 4244', family: 'BR_350_450_4244', priority: 84 },
  { query: 'STIHL 4224', family: 'TS_410_420_4224', priority: 82 },
  { query: 'STIHL 0000', family: 'UNIVERSAL_0000', priority: 80 },
  // Repair & wear keyword sweeps for broad MPN extraction
  { query: 'STIHL Vergaser', family: 'REPAIR_CARB_DE', priority: 78 },
  { query: 'STIHL Zündspule', family: 'REPAIR_IGNITION_DE', priority: 76 },
  { query: 'STIHL Dichtung', family: 'REPAIR_GASKET_DE', priority: 74 },
  { query: 'STIHL Luftfilter', family: 'REPAIR_FILTER_DE', priority: 72 },
  { query: 'STIHL Starter', family: 'REPAIR_STARTER', priority: 70 },
  { query: 'STIHL Kupplung', family: 'REPAIR_CLUTCH_DE', priority: 68 },
  { query: 'STIHL Ölpumpe', family: 'REPAIR_OILPUMP_DE', priority: 66 },
  { query: 'STIHL Zylinder', family: 'REPAIR_CYLINDER_DE', priority: 64 },
  { query: 'STIHL Kettenrad', family: 'REPAIR_SPROCKET_DE', priority: 62 },
  { query: 'STIHL Carburateur', family: 'REPAIR_CARB_NL', priority: 60 }
]);

/**
 * Phase 109B: Proven high-yield sellers prioritized from live ebay_offers.json
 * yield + new cross-marketplace sellers never swept in the original 58 sweeps.
 *
 * `blocks` is the number of 200-result blocks to plan (1 block = offsets
 * 0-199). It is deliberately not an offset list: Phase 109B derived its
 * offsets from the Phase 109 page size of 50 and then requested them with
 * limit=200, producing 63 Browse requests eBay can only answer with HTTP 400.
 */
export const PHASE109B_SELLER_ROUTES = Object.freeze({
  EBAY_NL: [
    { seller: 'daltonsatvs', blocks: 3, priority: 220 },
    { seller: 'die-moped-metzger', blocks: 3, priority: 218 },
    { seller: 'qualitytools4sale', blocks: 4, priority: 216 },
    { seller: 'msg-parts', blocks: 2, priority: 214 },
    { seller: 'newgardenstore', blocks: 3, priority: 185 },
    { seller: 'robzgarage', blocks: 2, priority: 180 },
    { seller: 'hatch4045', blocks: 2, priority: 178 },
    { seller: 'sawpartsbybechtold', blocks: 2, priority: 174 },
    { seller: 'customchainsawparts', blocks: 2, priority: 170 },
    { seller: 'soluzi56', blocks: 2, priority: 168 },
    { seller: 'shoresmallenginepartsandaccessories', blocks: 2, priority: 166 },
    { seller: 'dandrikop', blocks: 2, priority: 164 },
    // Newly promoted proven sellers in ebay_offers.json (not in original 58 sweeps)
    { seller: 'csservicecenter', blocks: 2, priority: 160 },
    { seller: 'dms62', blocks: 2, priority: 158 },
    { seller: 'suncoastcyclesports', blocks: 2, priority: 156 },
    { seller: 'eqsalesmiami', blocks: 2, priority: 154 },
    { seller: 'grocer_3749', blocks: 2, priority: 152 },
    { seller: 'adjusterc152-4', blocks: 2, priority: 150 },
    { seller: 'sawzillaparts', blocks: 2, priority: 148 },
    { seller: 'quality_parts_10906', blocks: 2, priority: 146 },
    { seller: 'kettenfaenger', blocks: 2, priority: 144 },
    { seller: 'hsparts1', blocks: 2, priority: 142 },
    { seller: 'baltic_forest_and_garden', blocks: 1, priority: 140 },
    { seller: 'slick2228', blocks: 1, priority: 138 },
    { seller: 'equipmentdepot305', blocks: 1, priority: 136 },
    { seller: 'patriot_sales.jones_outdoor_services', blocks: 1, priority: 134 },
    { seller: 'heke-2872', blocks: 1, priority: 132 },
    { seller: 'coch-17', blocks: 1, priority: 130 },
    { seller: 'atticstuff39', blocks: 1, priority: 128 },
    { seller: 'tool_master', blocks: 1, priority: 126 },
    { seller: 'nellys_minnesota', blocks: 1, priority: 124 },
    { seller: 'wurknman', blocks: 1, priority: 122 }
  ],
  EBAY_DE: [
    { seller: 'msg-parts', blocks: 3, priority: 215 },
    { seller: 'daltonsatvs', blocks: 3, priority: 213 },
    { seller: 'die-moped-metzger', blocks: 3, priority: 211 },
    { seller: 'qualitytools4sale', blocks: 3, priority: 209 },
    { seller: 'newgardenstore', blocks: 3, priority: 183 },
    { seller: 'sawpartsbybechtold', blocks: 2, priority: 175 },
    { seller: 'saegenspezi_de', blocks: 2, priority: 173 },
    { seller: 'kettenfaenger', blocks: 2, priority: 165 },
    { seller: 'hsparts1', blocks: 2, priority: 162 },
    { seller: 'robzgarage', blocks: 1, priority: 155 },
    { seller: 'hatch4045', blocks: 1, priority: 153 },
    { seller: 'baltic_forest_and_garden', blocks: 1, priority: 141 },
    { seller: 'slick2228', blocks: 1, priority: 139 },
    { seller: 'dandrikop', blocks: 1, priority: 137 }
  ]
});

/**
 * Phase 109B: Paginated follow-ups for high-yield Phase 109 prefixes (those
 * pages were researched with limit=50, hence `follow_up`) plus unsearched
 * high-yield open OEM 4-digit STIHL prefixes.
 */
export const PHASE109B_OEM_SWEEP_TERMS = Object.freeze([
  // Follow-up pagination (offset=50) on Phase 109 high-yield prefixes
  { query: 'STIHL 1145', family: 'MS_201_1145', priority: 112, blocks: 1, follow_up: true },
  { query: 'STIHL 1141', family: 'MS_261_1141', priority: 110, blocks: 1, follow_up: true },
  { query: 'STIHL 1124', family: 'MS_880_1124', priority: 108, blocks: 1, follow_up: true },
  { query: 'STIHL 1129', family: 'MS_200_1129', priority: 106, blocks: 1, follow_up: true },
  { query: 'STIHL 4180', family: 'FS_90_131_4180', priority: 104, blocks: 1, follow_up: true },
  { query: 'STIHL 4282', family: 'BR_600_800_4282', priority: 102, blocks: 1, follow_up: true },
  { query: 'STIHL 4147', family: 'FS_240_460_4147', priority: 100, blocks: 1, follow_up: true },
  { query: 'STIHL 4237', family: 'HS_81_87_4237', priority: 98, blocks: 1, follow_up: true },
  { query: 'STIHL 4244', family: 'BR_350_450_4244', priority: 96, blocks: 1, follow_up: true },
  { query: 'STIHL 4224', family: 'TS_410_420_4224', priority: 94, blocks: 1, follow_up: true },
  { query: 'STIHL 0000', family: 'UNIVERSAL_0000', priority: 92, blocks: 1, follow_up: true },
  // New high-yield open OEM prefixes with zero-link depth
  { query: 'STIHL 1140', family: 'MS_362_1140', priority: 110, blocks: 1 },
  { query: 'STIHL 1143', family: 'MS_231_251_1143', priority: 107, blocks: 1 },
  { query: 'STIHL 1139', family: 'MS_171_211_1139', priority: 105, blocks: 1 },
  { query: 'STIHL 1137', family: 'MS_192_193_1137', priority: 103, blocks: 1 },
  { query: 'STIHL 1123', family: 'MS_210_250_1123', priority: 101, blocks: 1 },
  { query: 'STIHL 1121', family: 'MS_240_260_1121', priority: 99, blocks: 1 },
  { query: 'STIHL 1127', family: 'MS_290_390_1127', priority: 97, blocks: 1 },
  { query: 'STIHL 1128', family: 'MS_440_460_1128', priority: 95, blocks: 1 },
  { query: 'STIHL 1130', family: 'MS_170_180_1130', priority: 93, blocks: 1 },
  { query: 'STIHL 1135', family: 'MS_361_1135', priority: 91, blocks: 1 },
  { query: 'STIHL 1138', family: 'MS_441_1138', priority: 89, blocks: 1 },
  { query: 'STIHL 4140', family: 'FS_38_55_4140', priority: 87, blocks: 1 },
  { query: 'STIHL 4137', family: 'FS_75_85_4137', priority: 85, blocks: 1 },
  { query: 'STIHL 4149', family: 'FS_94_KM94_4149', priority: 83, blocks: 1 },
  { query: 'STIHL 4238', family: 'TS_410_420_BODY_4238', priority: 81, blocks: 1 },
  { query: 'STIHL 4241', family: 'BG_56_86_4241', priority: 79, blocks: 1 },
  { query: 'STIHL 4283', family: 'BR_800_4283', priority: 77, blocks: 1 }
]);

/**
 * Phase 109D — Deepen the sellers that demonstrably produced the most new
 * buy links. Unlike 109B's `blocks`, `maxOffset` is the exclusive upper bound
 * of the result range that may be researched; the coverage-aware planner only
 * adds the pages that are still missing behind the real checkpoints (for
 * example 600, 800 and 1000 after 109B finished [0,600)).
 *
 * `saegenspezi_de` stays a candidate, but at a lower priority than the sellers
 * with a proven higher yield.
 */
export const PHASE109D_SELLER_ROUTES = Object.freeze({
  EBAY_NL: [
    { seller: 'daltonsatvs', maxOffset: 1200, priority: 330 },
    { seller: 'die-moped-metzger', maxOffset: 1200, priority: 328 },
    { seller: 'kettenfaenger', maxOffset: 1200, priority: 326 },
    { seller: 'newgardenstore', maxOffset: 1200, priority: 324 },
    { seller: 'msg-parts', maxOffset: 1000, priority: 322 },
    { seller: 'adjusterc152-4', maxOffset: 1000, priority: 320 },
    { seller: 'robzgarage', maxOffset: 1000, priority: 318 },
    { seller: 'shoresmallenginepartsandaccessories', maxOffset: 1000, priority: 316 },
    { seller: 'suncoastcyclesports', maxOffset: 1000, priority: 314 },
    { seller: 'eqsalesmiami', maxOffset: 1000, priority: 312 },
    { seller: 'grocer_3749', maxOffset: 1000, priority: 310 },
    { seller: 'qualitytools4sale', maxOffset: 1000, priority: 308 },
    { seller: 'saegenspezi_de', maxOffset: 800, priority: 260 }
  ],
  EBAY_DE: [
    { seller: 'daltonsatvs', maxOffset: 1200, priority: 329 },
    { seller: 'die-moped-metzger', maxOffset: 1200, priority: 327 },
    { seller: 'kettenfaenger', maxOffset: 1200, priority: 325 },
    { seller: 'newgardenstore', maxOffset: 1200, priority: 323 },
    { seller: 'msg-parts', maxOffset: 1000, priority: 321 },
    { seller: 'adjusterc152-4', maxOffset: 1000, priority: 319 },
    { seller: 'robzgarage', maxOffset: 1000, priority: 317 },
    { seller: 'shoresmallenginepartsandaccessories', maxOffset: 1000, priority: 315 },
    { seller: 'suncoastcyclesports', maxOffset: 1000, priority: 313 },
    { seller: 'eqsalesmiami', maxOffset: 1000, priority: 311 },
    { seller: 'grocer_3749', maxOffset: 1000, priority: 309 },
    { seller: 'qualitytools4sale', maxOffset: 1000, priority: 307 },
    { seller: 'saegenspezi_de', maxOffset: 800, priority: 259 }
  ]
});

/**
 * Phase 109E — How long a spent alternative-listing search stays valid.
 *
 * Phase 109D re-ran the same 4-8 alternative searches on every consecutive run
 * without new evidence. A candidate's alternative search is therefore recorded
 * in its resolution and only repeated after this window, or immediately when
 * this run actually fetched a new detail for it.
 */
export const EVIDENCE_ALTERNATIVE_SEARCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Normalizes every marketplace spelling older checkpoints may contain
 * ('NL', 'ebay_nl', 'EBAY-NL') to the Browse marketplace id. Without this a
 * stored detail could look like it belongs to another marketplace and be
 * re-fetched on every run.
 *
 * @param {string} [value]
 * @returns {string} EBAY_NL | EBAY_DE | normalized input
 */
export function normalizeMarketplaceId(value) {
  const raw = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!raw) return 'EBAY_NL';
  if (['EBAY_NL', 'NL', 'EBAY_NL_NL', 'WWW_EBAY_NL', 'EBAY_COM_NL'].includes(raw)) return 'EBAY_NL';
  if (['EBAY_DE', 'DE', 'EBAY_DE_DE', 'WWW_EBAY_DE'].includes(raw)) return 'EBAY_DE';
  return raw;
}

/**
 * Phase 109E — Widens the catalogue instead of re-walking it.
 *
 * The 13 proven 109D sellers keep the highest priority, but their `maxOffset`
 * is extended beyond the 109D ceiling; the sellers that already proved yield in
 * 109B and were never deepened get their missing page ranges. `maxOffset` is an
 * exclusive upper bound and the coverage-aware planner only adds pages that no
 * real checkpoint proves, so nothing already covered is researched again.
 */
export const PHASE109E_SELLER_ROUTES = Object.freeze({
  EBAY_NL: [
    { seller: 'daltonsatvs', maxOffset: 2000, priority: 430 },
    { seller: 'die-moped-metzger', maxOffset: 2000, priority: 428 },
    { seller: 'kettenfaenger', maxOffset: 2000, priority: 426 },
    { seller: 'newgardenstore', maxOffset: 2000, priority: 424 },
    { seller: 'msg-parts', maxOffset: 1600, priority: 422 },
    { seller: 'adjusterc152-4', maxOffset: 1600, priority: 420 },
    { seller: 'robzgarage', maxOffset: 1600, priority: 418 },
    { seller: 'shoresmallenginepartsandaccessories', maxOffset: 1600, priority: 416 },
    { seller: 'suncoastcyclesports', maxOffset: 1600, priority: 414 },
    { seller: 'eqsalesmiami', maxOffset: 1600, priority: 412 },
    { seller: 'grocer_3749', maxOffset: 1600, priority: 410 },
    { seller: 'qualitytools4sale', maxOffset: 1600, priority: 408 },
    { seller: 'saegenspezi_de', maxOffset: 1200, priority: 360 },
    // Proven 109B sellers that Phase 109D never deepened.
    { seller: 'hatch4045', maxOffset: 1000, priority: 340 },
    { seller: 'sawpartsbybechtold', maxOffset: 1000, priority: 338 },
    { seller: 'customchainsawparts', maxOffset: 1000, priority: 336 },
    { seller: 'soluzi56', maxOffset: 1000, priority: 334 },
    { seller: 'dandrikop', maxOffset: 1000, priority: 332 },
    { seller: 'csservicecenter', maxOffset: 1000, priority: 330 },
    { seller: 'dms62', maxOffset: 1000, priority: 328 },
    { seller: 'sawzillaparts', maxOffset: 1000, priority: 326 },
    { seller: 'quality_parts_10906', maxOffset: 1000, priority: 324 },
    { seller: 'hsparts1', maxOffset: 1000, priority: 322 }
  ],
  EBAY_DE: [
    { seller: 'daltonsatvs', maxOffset: 2000, priority: 429 },
    { seller: 'die-moped-metzger', maxOffset: 2000, priority: 427 },
    { seller: 'kettenfaenger', maxOffset: 2000, priority: 425 },
    { seller: 'newgardenstore', maxOffset: 2000, priority: 423 },
    { seller: 'msg-parts', maxOffset: 1600, priority: 421 },
    { seller: 'adjusterc152-4', maxOffset: 1600, priority: 419 },
    { seller: 'robzgarage', maxOffset: 1600, priority: 417 },
    { seller: 'shoresmallenginepartsandaccessories', maxOffset: 1600, priority: 415 },
    { seller: 'suncoastcyclesports', maxOffset: 1600, priority: 413 },
    { seller: 'eqsalesmiami', maxOffset: 1600, priority: 411 },
    { seller: 'grocer_3749', maxOffset: 1600, priority: 409 },
    { seller: 'qualitytools4sale', maxOffset: 1600, priority: 407 },
    { seller: 'saegenspezi_de', maxOffset: 1200, priority: 359 },
    { seller: 'hatch4045', maxOffset: 1000, priority: 339 },
    { seller: 'sawpartsbybechtold', maxOffset: 1000, priority: 337 },
    { seller: 'customchainsawparts', maxOffset: 1000, priority: 335 },
    { seller: 'soluzi56', maxOffset: 1000, priority: 333 },
    { seller: 'dandrikop', maxOffset: 1000, priority: 331 },
    { seller: 'csservicecenter', maxOffset: 1000, priority: 329 },
    { seller: 'dms62', maxOffset: 1000, priority: 327 },
    { seller: 'sawzillaparts', maxOffset: 1000, priority: 325 },
    { seller: 'quality_parts_10906', maxOffset: 1000, priority: 323 },
    { seller: 'hsparts1', maxOffset: 1000, priority: 321 }
  ]
});

/**
 * Phase 109E — the proven 109B OEM-prefix sweeps get one more result block in
 * both marketplaces. Coverage-aware: an exhausted or already DONE prefix plans
 * nothing extra.
 */
export const PHASE109E_OEM_SWEEP_TERMS = Object.freeze(
  PHASE109B_OEM_SWEEP_TERMS.map(term => Object.freeze({
    ...term,
    blocks: 2,
    priority: Math.min(300, term.priority + 200),
    phase: '109E'
  }))
);

/**
 * Phase 109F — proven sellers that no earlier seller route ever swept.
 *
 * Phase 109E exhausted the 33 sellers of 109B/109D/109E; production reports
 * zero remaining 109E search pages. These sellers are the ones that already
 * produced ACTIVE links in `ebay_offers.json` while never being swept as a
 * seller route, so their catalogue is proven STIHL stock rather than a guess.
 *
 * `expected_yield_prior` is the observed number of unique buyable parts per
 * Browse page for that seller (proven unique parts / planned pages). The
 * scheduler uses it to prefer the routes with the highest expected new parts
 * per call before any route yield is known; the observed `route_yields` take
 * over as soon as the route has run.
 */
export const PHASE109F_SELLER_ROUTES = Object.freeze({
  EBAY_NL: [
    { seller: 'the-garden-machinery-centre', maxOffset: 400, priority: 392, expected_yield_prior: 10 },
    { seller: 'instockmotorsports', maxOffset: 400, priority: 390, expected_yield_prior: 12 },
    { seller: 'devonoshion', maxOffset: 400, priority: 388, expected_yield_prior: 12 },
    { seller: 'wagners_chainsaw', maxOffset: 400, priority: 386, expected_yield_prior: 11 },
    { seller: '2strokinsaws', maxOffset: 400, priority: 384, expected_yield_prior: 10 },
    { seller: 'mari19892010', maxOffset: 400, priority: 382, expected_yield_prior: 10 },
    { seller: 'land000', maxOffset: 400, priority: 380, expected_yield_prior: 10 },
    { seller: 'outbushman', maxOffset: 400, priority: 378, expected_yield_prior: 9 },
    { seller: 'maxxedpc', maxOffset: 400, priority: 376, expected_yield_prior: 9 },
    { seller: 'whe_hardware', maxOffset: 400, priority: 374, expected_yield_prior: 9 },
    { seller: 'beau1217', maxOffset: 400, priority: 372, expected_yield_prior: 9 },
    { seller: 'lute1207', maxOffset: 400, priority: 370, expected_yield_prior: 8 },
    { seller: 'bcservices13', maxOffset: 400, priority: 368, expected_yield_prior: 8 },
    { seller: 'coolstore98123', maxOffset: 400, priority: 366, expected_yield_prior: 8 },
    { seller: 'mingo120', maxOffset: 400, priority: 364, expected_yield_prior: 8 },
    { seller: 'cycleshack_ms', maxOffset: 400, priority: 362, expected_yield_prior: 7 },
    { seller: 'dhs-equipment', maxOffset: 400, priority: 360, expected_yield_prior: 7 },
    { seller: 'quality.parts.specialist', maxOffset: 400, priority: 358, expected_yield_prior: 7 },
    { seller: 'burnsideparts1996', maxOffset: 400, priority: 356, expected_yield_prior: 7 },
    { seller: '1984rz350', maxOffset: 400, priority: 354, expected_yield_prior: 7 },
    { seller: 'southeastpartswarehouse', maxOffset: 400, priority: 352, expected_yield_prior: 7 },
    { seller: 'qualitygoodsonline0', maxOffset: 400, priority: 350, expected_yield_prior: 7 }
  ],
  EBAY_DE: [
    { seller: 'zenvorparts', maxOffset: 400, priority: 391, expected_yield_prior: 11 },
    { seller: 'garden-hire-spares', maxOffset: 400, priority: 389, expected_yield_prior: 11 },
    { seller: 'the-garden-machinery-centre', maxOffset: 400, priority: 387, expected_yield_prior: 10 },
    { seller: 'simsgardenmachinery', maxOffset: 400, priority: 385, expected_yield_prior: 10 },
    { seller: 'superstoremall', maxOffset: 400, priority: 383, expected_yield_prior: 9 },
    { seller: 'holzundmehr2000', maxOffset: 400, priority: 381, expected_yield_prior: 8 },
    { seller: 'wonderfulhome', maxOffset: 400, priority: 379, expected_yield_prior: 8 },
    { seller: 'gerhardb1965', maxOffset: 400, priority: 377, expected_yield_prior: 7 },
    { seller: 'gasketgenius', maxOffset: 400, priority: 375, expected_yield_prior: 7 },
    { seller: 'lawnmowersparesukltd', maxOffset: 400, priority: 373, expected_yield_prior: 7 },
    { seller: 'fzshopde', maxOffset: 400, priority: 371, expected_yield_prior: 6 },
    { seller: 'bestoneline01', maxOffset: 400, priority: 369, expected_yield_prior: 6 }
  ]
});

/**
 * Phase 109F — OEM prefixes with proven catalogue depth that no earlier phase
 * searched. Every prefix is derived from the compact discovery index (parts
 * without any buy link) and is disjoint from the 109B/109E prefix set, so no
 * already-researched search page is repeated.
 */
export const PHASE109F_OEM_SWEEP_TERMS = Object.freeze([
  { query: 'STIHL 1122', family: 'OEM_1122', blocks: 1, priority: 306 },
  { query: 'STIHL 1144', family: 'OEM_1144', blocks: 1, priority: 304 },
  { query: 'STIHL 4128', family: 'OEM_4128', blocks: 1, priority: 302 },
  { query: 'STIHL 9645', family: 'OEM_9645', blocks: 1, priority: 300 },
  { query: 'STIHL 1125', family: 'OEM_1125', blocks: 1, priority: 298 },
  { query: 'STIHL 9022', family: 'OEM_9022', blocks: 1, priority: 296 },
  { query: 'STIHL 4182', family: 'OEM_4182', blocks: 1, priority: 294 },
  { query: 'STIHL 4148', family: 'OEM_4148', blocks: 1, priority: 292 },
  { query: 'STIHL 4228', family: 'OEM_4228', blocks: 1, priority: 290 },
  { query: 'STIHL 5910', family: 'OEM_5910', blocks: 1, priority: 288 },
  { query: 'STIHL 4134', family: 'OEM_4134', blocks: 1, priority: 286 },
  { query: 'STIHL 4229', family: 'OEM_4229', blocks: 1, priority: 284 },
  { query: 'STIHL 4144', family: 'OEM_4144', blocks: 1, priority: 282 },
  { query: 'STIHL 4223', family: 'OEM_4223', blocks: 1, priority: 280 }
].map(term => Object.freeze({ ...term, phase: '109F' })));

/**
 * Phase 109F — blockers that a confirmed `deliveryCountry:NL` Browse result can
 * resolve on its own. Nothing else is retried by the shipping recovery.
 */
const SHIPPING_BLOCKERS = Object.freeze(new Set(['SHIPPING_NOT_CONFIRMED', 'SHIPPING_TO_NL', 'DOES_NOT_SHIP']));
/** How long a spent NL-delivery search for one candidate stays valid. */
export const SHIPPING_RECOVERY_SEARCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

function readJsonSafe(filePath, fallback = null) {
  try {
    return filePath && fs.existsSync(filePath)
      ? JSON.parse(fs.readFileSync(filePath, 'utf8'))
      : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data, indent = 2) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, indent).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function isRateLimitedError(res) {
  if (!res || res.success) return false;
  if (Number(res.http_status) === 429 || Number(res.rate_limit?.http_status) === 429) return true;
  return Array.isArray(res.errors) && res.errors.some(e => RATE_LIMIT_RE.test(String(e || '')));
}

/**
 * Collects parts that already completed full eBay Browse searches in Phase 96-108
 * so Phase 109 prioritizes unresearched parts and skips exhausted direct lookups.
 */
export function collectResearchedPartSets(rootDir) {
  const researched = new Set();
  const blockedNe142 = new Map(); // part_number -> Set(item_id)

  for (const phase of ['phase96', 'phase97', 'phase98', 'phase99', 'phase100', 'phase101']) {
    const dir = path.join(rootDir, 'output', phase, 'batches');
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.json')) continue;
      const doc = readJsonSafe(path.join(dir, file), null);
      for (const entry of (doc?.per_part || [])) {
        if (!entry || entry.unfinished || entry.error) continue;
        const pn = norm(entry.part_number);
        if (pn) researched.add(pn);
      }
    }
  }

  for (const batchFile of ['queue_50_render.json', 'ebay_ne_146_render.json']) {
    const doc = readJsonSafe(path.join(rootDir, 'output', 'phase108', 'batches', batchFile), null);
    for (const p of (doc?.parts || [])) {
      const pn = norm(p?.part_number);
      if (pn) researched.add(pn);
      if (batchFile === 'ebay_ne_146_render.json' && pn) {
        const s = new Set((p.candidate_item_ids || []).map(x => x.item_id).filter(Boolean));
        blockedNe142.set(pn, s);
      }
    }
  }

  return { researched, blockedNe142 };
}

/**
 * Builds an inverted MPN index covering all zero-link catalog parts plus proven
 * supersessions, GHS OEM records, GTINs, and GSC fitment scores.
 */
export function buildZeroLinkMpnIndex(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const ebayStorePath = options.ebayStorePath || getEbayOfferStorePath();
  const amazonDoc = readJsonSafe(options.amazonRegistryPath || path.join(rootDir, 'data', 'affiliate', 'verified_amazon_registry.json'), { offers: [] });
  const catalogDoc = readJsonSafe(options.catalogPath || path.join(rootDir, 'data', 'parts_catalog.json'), { parts: [] });
  const gscDoc = readJsonSafe(path.join(rootDir, 'reports', 'phase104b_gsc_analysis.json'), { priority_model_coverage: [] });
  const ghsDoc = readJsonSafe(path.join(rootDir, 'data', 'sources', 'ghs_stihl_source_ledger.json'), { records: [] });
  const stihlDbDoc = readJsonSafe(path.join(rootDir, 'data', 'stihl_database.json'), { models: [] });

  const amazonActiveList = (amazonDoc.offers || []).filter(o => o?.status === OFFER_STATUSES.ACTIVE);
  const amazonActiveOffersCount = amazonActiveList.length;
  const amazonParts = new Set(amazonActiveList.map(o => norm(o.part_number)).filter(Boolean));
  const ebaySummary = loadEbayStoreSummary(ebayStorePath, { includeRows: false });
  const ebayParts = new Set(ebaySummary.activeParts);
  const combinedParts = new Set([...amazonParts, ...ebayParts]);

  const { researched, blockedNe142 } = collectResearchedPartSets(rootDir);

  const ghsByPart = new Map();
  for (const r of (ghsDoc.records || [])) {
    const pn = norm(r.part_number || r.mpn);
    if (!pn) continue;
    if (!ghsByPart.has(pn)) {
      ghsByPart.set(pn, {
        ghs_source_url: r.source_url || r.original_source_url || null,
        gtin: r.gtin && validateGtin(String(r.gtin).replace(/\D/g, '')).valid ? String(r.gtin).replace(/\D/g, '') : null
      });
    }
  }

  const gscWeightByModel = new Map();
  for (const row of (gscDoc.priority_model_coverage || [])) {
    const k = String(row.model || '').toLowerCase().replace(/^stihl[_\s-]+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!k) continue;
    const bonus = row.tier === 'P1' ? 500 : (row.tier === 'P2' ? 300 : 150);
    gscWeightByModel.set(k, { tier: row.tier || 'P2', score: bonus + Number(row.impressions || 0) + Number(row.query_count || 0) * 6, model: row.model });
    if (k === 'ms_200') gscWeightByModel.set('020', gscWeightByModel.get(k));
  }

  const modelNameByKey = new Map();
  for (const m of (stihlDbDoc.models || [])) {
    const k1 = String(m.slug || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const k2 = String(m.id || '').toLowerCase().replace(/^stihl_/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (k1) modelNameByKey.set(k1, m.model_name);
    if (k2) modelNameByKey.set(k2, m.model_name);
  }

  const fitmentModelsByPart = options.fitmentModelsByPart || new Map();
  if (!options.fitmentModelsByPart && typeof options.loadFitmentsFromDb === 'function') {
    options.loadFitmentsFromDb(fitmentModelsByPart);
  }

  const secDoc = readJsonSafe(path.join(rootDir, 'data', 'parts_section_enrichment.json'), { enrichments: [] });
  const sectionByPart = new Map();
  for (const enr of (secDoc.enrichments || [])) {
    const pn = norm(enr?.part_number);
    const sName = String(enr?.section_name || '').trim();
    if (pn && sName && !sectionByPart.has(pn)) sectionByPart.set(pn, sName);
  }

  const supRelations = loadSupersessionRelations(path.join(rootDir, 'data', 'parts_supersessions.json'));
  const supByTarget = new Map();
  for (const rel of supRelations) {
    if (!rel?.verified) continue;
    const p = norm(rel.part_number);
    const rep = norm(rel.replacement_part_number);
    if (!p || !rep) continue;
    if (!supByTarget.has(p)) supByTarget.set(p, []);
    supByTarget.get(p).push(rel);
  }

  const catalogList = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const byPart = new Map();
  const byLookupMpn = new Map(); // canonical OR verified replacement MPN -> Set(targetZeroLinkPart)

  const registerLookup = (lookupMpn, targetPn) => {
    if (!lookupMpn || !targetPn) return;
    if (!byLookupMpn.has(lookupMpn)) byLookupMpn.set(lookupMpn, new Set());
    byLookupMpn.get(lookupMpn).add(targetPn);
  };

  for (const row of catalogList) {
    const pn = norm(row?.part_number);
    if (!pn) continue;
    const hasLink = combinedParts.has(pn);
    const hasEbay = ebayParts.has(pn);
    const hasAmazon = amazonParts.has(pn);
    if (hasLink && !options.includeAmazonOnly) continue;
    if (hasEbay) continue;

    const partName = row.part_name || row.description || '';
    const ghsPartName = row.ghs_part_name || '';
    const category = resolveCatalogCategory({
      partName,
      ghsPartName,
      explicitCategory: row.category || '',
      sectionName: sectionByPart.get(pn) || ''
    });
    const ghs = ghsByPart.get(pn) || null;
    const modelsSet = fitmentModelsByPart.get(pn) || new Set();
    const modelNames = [];
    let gscScore = 0;
    const gscModels = [];
    for (const mk of modelsSet) {
      const mName = modelNameByKey.get(mk) || mk;
      if (mName && !modelNames.includes(mName)) modelNames.push(mName);
      const gw = gscWeightByModel.get(mk);
      if (gw) {
        gscScore += gw.score;
        if (!gscModels.includes(gw.model)) gscModels.push(gw.model);
      }
    }

    const isRepair = REPAIR_WEAR_RE.test(`${partName} ${category}`);
    const isNe142 = blockedNe142.has(pn);
    const isExhausted = researched.has(pn);
    const reps = supByTarget.get(pn) || [];

    const entry = {
      part_number: pn,
      part_name: partName,
      category,
      is_zero_link: !hasLink,
      has_amazon_only: hasAmazon && !hasEbay,
      models: modelNames.slice(0, 12),
      model_count: modelNames.length,
      gsc_priority_model: gscModels.length > 0,
      gsc_priority_models: gscModels,
      gsc_score: gscScore,
      is_repair_wear: isRepair,
      ghs_source_url: ghs?.ghs_source_url || null,
      validated_gtins: ghs?.gtin ? [ghs.gtin] : [],
      verified_replacements: reps,
      in_142_needs_evidence: isNe142,
      blocked_item_ids: isNe142 ? blockedNe142.get(pn) : new Set(),
      already_researched_direct: isExhausted
    };
    byPart.set(pn, entry);
    registerLookup(pn, pn);
    for (const rep of reps) {
      registerLookup(norm(rep.replacement_part_number), pn);
    }
  }

  return {
    stats: {
      catalog_total: catalogList.length,
      combined_buyable_before: combinedParts.size,
      zero_link_before: catalogList.length - combinedParts.size,
      indexed_targets: byPart.size,
      indexed_lookup_mpns: byLookupMpn.size
    },
    archiveMeta: {
      catalog_total: catalogList.length,
      amazon_active_offers: amazonActiveOffersCount,
      amazon_active_parts: [...amazonParts],
      archive_ebay_active_count: ebaySummary.active,
      archive_ebay_nl: ebaySummary.nl,
      archive_ebay_de: ebaySummary.de,
      archive_ebay_keys: [...ebaySummary.activeKeys],
      archive_ebay_parts: [...ebayParts]
    },
    combinedParts,
    ebayParts,
    amazonParts,
    byPart,
    byLookupMpn
  };
}

/**
 * Writes a compact, production-ready discovery index (~2 MiB JSON) so Render
 * live runs never reload SQLite fitments, GHS ledgers, or full JSON registries.
 */
export function exportCompactDiscoveryIndex(index, { outputPath } = {}) {
  const modelList = [];
  const modelToIdx = new Map();
  const internModel = name => {
    if (!modelToIdx.has(name)) {
      modelToIdx.set(name, modelList.length);
      modelList.push(name);
    }
    return modelToIdx.get(name);
  };

  const targets = {};
  for (const [pn, e] of index.byPart.entries()) {
    const rec = {
      n: e.part_name || '',
      c: e.category || '',
      z: e.is_zero_link ? 1 : 0,
      gs: e.gsc_score || 0,
      gp: e.gsc_priority_model ? 1 : 0,
      r: e.is_repair_wear ? 1 : 0,
      ghs: e.ghs_source_url ? 1 : 0,
      ex: e.already_researched_direct ? 1 : 0,
      mc: e.model_count || 0,
      m: (e.models || []).map(internModel)
    };
    if (e.validated_gtins?.length) rec.gt = e.validated_gtins;
    if (e.verified_replacements?.length) rec.rep = e.verified_replacements;
    if (e.blocked_item_ids?.size) rec.blk = [...e.blocked_item_ids];
    targets[pn] = rec;
  }

  const meta = index.archiveMeta || {};
  const payload = {
    schema_version: '1.0.0',
    generated_at: new Date().toISOString(),
    catalog_total: meta.catalog_total ?? index.stats.catalog_total,
    amazon_active_offers: meta.amazon_active_offers ?? 0,
    amazon_active_parts: meta.amazon_active_parts ?? [],
    archive_ebay_active_count: meta.archive_ebay_active_count ?? 0,
    archive_ebay_nl: meta.archive_ebay_nl ?? 0,
    archive_ebay_de: meta.archive_ebay_de ?? 0,
    archive_ebay_keys: meta.archive_ebay_keys ?? [],
    archive_ebay_parts: meta.archive_ebay_parts ?? [],
    models: modelList,
    targets
  };
  if (outputPath) writeJsonAtomic(outputPath, payload, 0);
  return payload;
}

/**
 * Loads the pre-built compact discovery index and overlays ONLY the current
 * persistent eBay store via streaming I/O (< 30 MiB extra RSS total).
 */
export function loadCompactDiscoveryIndex({
  compactIndexPath,
  ebayStorePath = getEbayOfferStorePath(),
  includeAmazonOnly = true,
  gscReportPath = null
} = {}) {
  const doc = readJsonSafe(compactIndexPath, null);
  if (!doc || !doc.targets || !Array.isArray(doc.models)) {
    throw new Error(`[loadCompactDiscoveryIndex] Compact discovery index missing or invalid: ${compactIndexPath}`);
  }

  // The compact index only carries the GSC-priority boolean (`gp`). The small
  // GSC report maps the fitment model names to their priority tiers, so the
  // production run can still report which priority models gained coverage.
  const gscDoc = readJsonSafe(
    gscReportPath || path.join(process.cwd(), 'reports', 'phase104b_gsc_analysis.json'),
    { priority_model_coverage: [] }
  );
  const gscPriorityKeys = new Set(
    (gscDoc.priority_model_coverage || []).map(row => modelKey(row?.model)).filter(Boolean)
  );

  const amazonParts = new Set(doc.amazon_active_parts || []);
  const ebaySummary = loadEbayStoreSummary(ebayStorePath, { includeRows: false });
  const ebayParts = new Set(ebaySummary.activeParts);
  const combinedParts = new Set([...amazonParts, ...ebayParts]);
  const modelsDict = doc.models;

  const byPart = new Map();
  const byLookupMpn = new Map();
  const registerLookup = (lookupMpn, targetPn) => {
    if (!lookupMpn || !targetPn) return;
    if (!byLookupMpn.has(lookupMpn)) byLookupMpn.set(lookupMpn, new Set());
    byLookupMpn.get(lookupMpn).add(targetPn);
  };

  for (const [pn, c] of Object.entries(doc.targets)) {
    if (ebayParts.has(pn)) continue;
    const isZero = !combinedParts.has(pn);
    if (!isZero && !includeAmazonOnly) continue;
    const models = Array.isArray(c.m) ? c.m.map(i => modelsDict[i]).filter(Boolean) : [];
    const reps = Array.isArray(c.rep) ? c.rep : [];
    const blocked = Array.isArray(c.blk) && c.blk.length > 0 ? new Set(c.blk) : new Set();

    const gscPriorityModels = Array.isArray(c.g)
      ? c.g.map(i => modelsDict[i]).filter(Boolean)
      : (c.gp ? models.filter(name => gscPriorityKeys.has(modelKey(name))) : []);
    const entry = {
      part_number: pn,
      part_name: c.n || '',
      category: c.c || '',
      is_zero_link: isZero,
      has_amazon_only: amazonParts.has(pn) && !ebayParts.has(pn),
      models,
      model_count: c.mc || models.length,
      gsc_priority_model: Boolean(c.gp),
      gsc_priority_models: gscPriorityModels,
      gsc_score: c.gs || 0,
      is_repair_wear: Boolean(c.r),
      ghs_source_url: c.ghs ? 'GHS_RECORD_PRESENT' : null,
      validated_gtins: Array.isArray(c.gt) ? c.gt : [],
      verified_replacements: reps,
      in_142_needs_evidence: blocked.size > 0,
      blocked_item_ids: blocked,
      already_researched_direct: Boolean(c.ex)
    };
    byPart.set(pn, entry);
    registerLookup(pn, pn);
    for (const rep of reps) registerLookup(norm(rep.replacement_part_number), pn);
  }

  return {
    stats: {
      catalog_total: Number(doc.catalog_total) || 18480,
      combined_buyable_before: combinedParts.size,
      zero_link_before: (Number(doc.catalog_total) || 18480) - combinedParts.size,
      indexed_targets: byPart.size,
      indexed_lookup_mpns: byLookupMpn.size
    },
    combinedParts,
    ebayParts,
    amazonParts,
    byPart,
    byLookupMpn
  };
}

/**
 * Measures the real persistent Amazon ∪ eBay buyable coverage instead of the
 * in-memory index that a run started with.
 *
 * Phase 109D fixes the reporting defect where `combined_buyable_after_run` was
 * derived from `meta.index.combinedParts.size`: that set is built when the run
 * starts (or from a compact index that may be older than the store), so the
 * report showed 5.538 while the definitive reconciliation proved 5.654. This
 * helper reads the persistent eBay store again at report time and unions it
 * with the Amazon ACTIVE parts from the run index (or the compact index).
 *
 * @param {Object} options
 * @param {string} options.storePath persistent eBay offer store
 * @param {Iterable<string>|null} [options.amazonParts] Amazon ACTIVE parts
 * @param {string|null} [options.compactIndexPath] fallback source for Amazon parts
 * @returns {{amazon_active_parts: number, ebay_active_parts: number, combined_parts: number, combined_buyable_after_run: number, amazon_coverage_known: boolean}}
 */
export function measurePersistentCombinedBuyable({ storePath, amazonParts = null, compactIndexPath = null } = {}) {
  let amazonList = amazonParts !== null && amazonParts !== undefined && typeof amazonParts[Symbol.iterator] === 'function'
    ? [...amazonParts]
    : null;
  if (amazonList === null && compactIndexPath) {
    const compact = readJsonSafe(compactIndexPath, null);
    amazonList = Array.isArray(compact?.amazon_active_parts) ? compact.amazon_active_parts : null;
  }
  const amazonSet = new Set((amazonList || []).map(norm).filter(Boolean));
  const ebaySummary = loadEbayStoreSummary(storePath, { includeRows: false });
  const combined = new Set([...amazonSet, ...ebaySummary.activeParts]);
  return {
    amazon_active_parts: amazonSet.size,
    ebay_active_parts: ebaySummary.activeParts.size,
    combined_parts: combined.size,
    combined_buyable_after_run: combined.size,
    amazon_coverage_known: amazonList !== null
  };
}

/**
 * Ranks unresearched zero-link candidates for direct Browse queues (batches of 100-250).
 */
export function buildPrioritizedDiscoveryQueues(index, options = {}) {
  const batchSize = Math.max(100, Math.min(250, Number(options.batchSize) || 200));
  const maxParts = Number(options.maxParts) || 1000;

  const candidates = [];
  for (const entry of index.byPart.values()) {
    if (!entry.is_zero_link) continue;
    if (entry.in_142_needs_evidence) continue;
    if (entry.already_researched_direct) continue;

    let priority = 0;
    if (entry.gsc_priority_model) priority += 10000 + Math.min(5000, entry.gsc_score);
    if (entry.is_repair_wear) priority += 2500;
    if (entry.ghs_source_url) priority += 600;
    if (entry.validated_gtins.length > 0) priority += 400;
    if (entry.verified_replacements.length > 0) priority += 300;
    priority += Math.min(500, entry.model_count * 25);

    candidates.push({
      ...entry,
      blocked_item_ids: undefined,
      priority_score: priority,
      recommended_query: `STIHL ${formatPart(entry.part_number)}`
    });
  }

  candidates.sort((a, b) => b.priority_score - a.priority_score || a.part_number.localeCompare(b.part_number));
  const selected = candidates.slice(0, maxParts);

  const batches = [];
  for (let i = 0; i < selected.length; i += batchSize) {
    const chunk = selected.slice(i, i + batchSize);
    const num = String(Math.floor(i / batchSize) + 1).padStart(2, '0');
    const batchId = `phase109_batch_${num}_${chunk.length}`;
    batches.push({
      batch_id: batchId,
      batch_index: Math.floor(i / batchSize) + 1,
      part_count: chunk.length,
      gsc_priority_count: chunk.filter(x => x.gsc_priority_model).length,
      repair_wear_count: chunk.filter(x => x.is_repair_wear).length,
      ghs_backed_count: chunk.filter(x => Boolean(x.ghs_source_url)).length,
      parts: chunk
    });
  }

  return {
    total_eligible_never_researched: candidates.length,
    selected_total: selected.length,
    batch_size: batchSize,
    batches
  };
}

export class EbayHighYieldDiscoveryEngine {
  constructor(options = {}) {
    if (!options.apiClient) throw new Error('[EbayHighYieldDiscoveryEngine] apiClient is required');
    this.apiClient = options.apiClient;
    this.storePath = options.storePath || getEbayOfferStorePath();
    this.evidencePath = options.evidencePath || getEbayEvidenceRegistryPath();
    this.shippingEvidencePath = options.shippingEvidencePath || getEbayShippingEvidencePath();
    this.outDir = path.resolve(options.outDir || path.join(process.cwd(), 'output', 'phase109'));
    this.batchId = options.batchId || 'phase109_discovery';
    this.safetyMarginCalls = Math.max(0, Number(options.safetyMarginCalls ?? 500));
    this.memoryBudgetMb = Math.max(128, Number(options.memoryBudgetMb ?? 220));
    this.maxExtraRssMb = Math.max(32, Number(options.maxExtraRssMb ?? 150));
    // Phase 109C: the Render Starter container is 512 MiB in total (web server +
    // this batch process). Leave a headroom so the server never gets OOM-killed.
    this.memoryLimitMb = Number.isFinite(Number(options.memoryLimitMb)) && Number(options.memoryLimitMb) > 0
      ? Number(options.memoryLimitMb)
      : null;
    this.memoryHeadroomMb = Math.max(16, Number(options.memoryHeadroomMb ?? 96));
    this.forceGc = options.forceGc !== false;
    this.timeBudgetMs = Math.max(1000, Number(options.timeBudgetMs ?? 480000));
    this.maxApiCallsThisRun = Number.isFinite(Number(options.maxApiCallsThisRun)) ? Number(options.maxApiCallsThisRun) : Infinity;
    this.maxSweeps = Number.isFinite(Number(options.maxSweeps)) ? Math.max(0, Number(options.maxSweeps)) : Infinity;
    this.batchDelayMs = Number.isFinite(Number(options.batchDelayMs)) ? Math.max(0, Number(options.batchDelayMs)) : 120;
    this.storeFlushEvery = Math.max(1, Number(options.storeFlushEvery ?? 15));
    // Durability groups: the store is written and the checkpoint is advanced
    // every N processed parts/sweeps. Between two groups nothing is persisted,
    // so a crash can only re-open at most N-1 parts (never lose an accepted
    // offer) while the 24 MB store is rewritten only a handful of times per
    // batch instead of once per part (each rewrite costs ~8 MB RSS).
    this.checkpointEveryParts = Math.max(1, Number(options.checkpointEveryParts ?? 5));
    // Phase 109B.1 — bounded per-sweep attempts. Only transient failures are
    // retried, and the counter lives in the checkpoint so a restart cannot
    // reset it into an endless retry loop.
    this.maxSweepAttempts = Math.max(1, Number(options.maxSweepAttempts ?? 3));
    // Phase 109D: the compact index is the fallback source for Amazon ACTIVE
    // coverage when the report is built before/without a loaded run index.
    this.compactIndexPath = options.compactIndexPath || null;
    // Phase 109D reserves a small part of the total sweep budget for
    // alternative-listing evidence searches, so seller expansion cannot starve
    // the automatic evidence recovery of the stored NEEDS_EVIDENCE pool.
    this.maxEvidenceSearches = Math.max(0, Number(options.maxEvidenceSearches ?? 8));
    this.dryRun = options.dryRun === true;
    this.reset = options.reset === true;
    this.skipQuotaCheck = options.skipQuotaCheck === true;
    this.sleepFn = options.sleepFn || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.logger = typeof options.logger === 'function' ? options.logger : msg => console.log(msg);

    this.evidenceRegistry = options.evidenceRegistry || new EbayEvidenceRegistry({ path: this.evidencePath });
    this.shippingRegistry = options.shippingRegistry || new EbayShippingEvidenceRegistry({ path: this.shippingEvidencePath });
    this.engine = options.engine || new EbayHighVolumeEngine({
      apiClient: this.apiClient,
      evidenceRegistry: this.evidenceRegistry,
      batchDelayMs: this.batchDelayMs
    });

    this.batchesDir = path.join(this.outDir, 'batches');
    fs.mkdirSync(this.batchesDir, { recursive: true });
    this.progressFile = path.join(this.batchesDir, `${this.batchId}_progress.json`);
    this.resultFile = path.join(this.batchesDir, `${this.batchId}_result.json`);
  }

  loadProgress() {
    if (!this.reset) {
      const existing = readJsonSafe(this.progressFile, null);
      if (existing && existing.batch_id === this.batchId) {
        return {
          ...existing,
          done_sweeps: existing.done_sweeps && typeof existing.done_sweeps === 'object' ? existing.done_sweeps : {},
          done_direct_parts: Array.isArray(existing.done_direct_parts) ? [...new Set(existing.done_direct_parts.map(norm).filter(Boolean))] : [],
          accepted_offers: this.dedupeAcceptedOffers(existing.accepted_offers),
          pending_recovery_offers: this.dedupeAcceptedOffers(existing.pending_recovery_offers),
          needs_evidence_candidates: Array.isArray(existing.needs_evidence_candidates) ? existing.needs_evidence_candidates : [],
          needs_evidence_resolutions: existing.needs_evidence_resolutions && typeof existing.needs_evidence_resolutions === 'object'
            ? existing.needs_evidence_resolutions
            : {},
          evidence_recovery: existing.evidence_recovery && typeof existing.evidence_recovery === 'object' ? existing.evidence_recovery : null,
          seller_stats: existing.seller_stats && typeof existing.seller_stats === 'object' ? existing.seller_stats : {},
          category_stats: existing.category_stats && typeof existing.category_stats === 'object' ? existing.category_stats : {},
          route_yields: existing.route_yields && typeof existing.route_yields === 'object' ? existing.route_yields : {},
          api_calls: existing.api_calls && typeof existing.api_calls === 'object'
            ? existing.api_calls
            : { quota_check: 0, sweep_searches: 0, direct_searches: 0, get_item: 0, get_item_reused: 0 }
        };
      }
    }
    return {
      batch_id: this.batchId,
      started_at: new Date().toISOString(),
      updated_at: null,
      done_sweeps: {},
      done_direct_parts: [],
      accepted_offers: [],
      pending_recovery_offers: [],
      needs_evidence_candidates: [],
      needs_evidence_resolutions: {},
      evidence_recovery: null,
      seller_stats: {},
      category_stats: {},
      route_yields: {},
      api_calls: { quota_check: 0, sweep_searches: 0, direct_searches: 0, get_item: 0, get_item_reused: 0 },
      quota_before: null,
      quota_after: null,
      rate_limited: false,
      stopped: null,
      complete: false
    };
  }

  /**
   * Normalizes checkpoint offer lists and removes duplicate composite keys that
   * older runs could record twice (a 429 inside the direct loop re-recorded the
   * promotions that had already been flushed). Last write wins.
   */
  dedupeAcceptedOffers(list) {
    if (!Array.isArray(list) || list.length === 0) return [];
    const byKey = new Map();
    for (const offer of list) {
      if (!offer || typeof offer !== 'object') continue;
      const pn = norm(offer.part_number);
      const key = ebayOfferKey(offer.item_id, offer.marketplace || offer.marketplaceId, pn);
      if (!key || key.split(':').some(part => !part)) continue;
      byKey.set(key, { ...offer, part_number: pn || offer.part_number });
    }
    return [...byKey.values()];
  }

  /**
   * Phase 109C — write accepted offers durably to the persistent store BEFORE
   * any checkpoint may mark their part as done.
   *
   * A checkpoint that claims a part is finished while its offers still sit in a
   * memory buffer is the exact production inconsistency of Batch 4 (33 accepted
   * in the checkpoint, 30 on disk, 3 parts missing). A failed store write is
   * fatal: the run exits without advancing the checkpoint, so a resume simply
   * repeats the part (idempotent merge on the composite key).
   *
   * @param {Object} progress
   * @param {Array<Object>} pendingStoreOffers offers not yet written this run
   * @param {string} campaignId
   * @returns {Object|null} store write result
   */
  flushAcceptedOffers(progress, pendingStoreOffers, campaignId) {
    if (!Array.isArray(pendingStoreOffers) || pendingStoreOffers.length === 0) return null;
    const offers = pendingStoreOffers.slice();
    if (this.dryRun) {
      pendingStoreOffers.length = 0;
      return null;
    }
    const res = saveEbayOfferStoreStreaming(this.storePath, offers, { campaignId });
    if (Number(res?.rejected || 0) > 0) {
      throw new Error(`[phase109] store rejected ${res.rejected} accepted offer(s); checkpoint not advanced`);
    }
    pendingStoreOffers.length = 0;
    progress.store_durability = {
      last_write_at: new Date().toISOString(),
      written: Number(res?.written || 0),
      added: Number(res?.added || 0),
      updated: Number(res?.updated || 0),
      preserved: Number(res?.preserved || 0),
      metrics: res?.metrics || null
    };
    return res;
  }

  /**
   * Phase 109C — automatic recovery after a restart.
   *
   * Compares every accepted offer recorded in the checkpoint against the exact
   * composite keys (`part:marketplace:item`) of the persistent store. Missing
   * offers are re-verified through the existing evidence + Two-Gate/shipping
   * checks; only a verdict that passes them again is written back. Anything that
   * cannot be proven stays (or becomes) NEEDS_EVIDENCE and its part is reopened
   * so a later run may investigate it, never silently marked as done.
   *
   * The recovery is idempotent: it only adds keys that are absent, merges into
   * the existing store and clears its own retry list once the offer is durable.
   *
   * @returns {Promise<Object>} recovery summary
   */
  async recoverCheckpointAcceptedOffers({
    index,
    progress,
    storeActiveKeys,
    campaignId,
    pendingStoreOffers,
    canSpendCall,
    checkMemory
  }) {
    const summary = {
      ran_at: new Date().toISOString(),
      checkpoint_accepted: progress.accepted_offers.length,
      already_persisted: 0,
      attempted: 0,
      recovered: 0,
      needs_evidence: 0,
      deferred: 0,
      reopened_parts: [],
      recovered_keys: [],
      needs_evidence_keys: [],
      deferred_keys: [],
      rate_limited: false
    };

    const pendingRecovery = this.dedupeAcceptedOffers(progress.pending_recovery_offers);
    const candidates = this.dedupeAcceptedOffers([...progress.accepted_offers, ...pendingRecovery]);
    if (candidates.length === 0) {
      progress.recovery = summary;
      return summary;
    }

    const missing = [];
    for (const offer of candidates) {
      const pn = norm(offer.part_number);
      const key = ebayOfferKey(offer.item_id, offer.marketplace || offer.marketplaceId, pn);
      if (storeActiveKeys.has(key)) {
        if (progress.accepted_offers.some(o => ebayOfferKey(o.item_id, o.marketplace || o.marketplaceId, norm(o.part_number)) === key)) {
          summary.already_persisted += 1;
        }
        continue;
      }
      missing.push({ offer: { ...offer, part_number: pn }, pn, key });
    }

    progress.pending_recovery_offers = [];
    const keepAccepted = new Set(progress.accepted_offers.map(o => ebayOfferKey(o.item_id, o.marketplace || o.marketplaceId, norm(o.part_number))));

    for (const item of missing) {
      summary.attempted += 1;
      const entry = index.byPart.get(item.pn) || null;
      const classification = this.engine.classifyPart(item.pn, entry
        ? [{ part_number: item.pn, description: entry.part_name, category: entry.category, models: entry.models }]
        : []);
      classification.validatedGtins = entry?.validated_gtins || [];

      let detail = this.evidenceRegistry.get(item.offer.item_id);
      if (detail && detail.marketplace && item.offer.marketplace && detail.marketplace !== item.offer.marketplace) {
        detail = null;
      }
      if (!detail) {
        const memoryStop = typeof checkMemory === 'function' ? checkMemory() : null;
        if (memoryStop) {
          summary.deferred += 1;
          summary.deferred_keys.push(item.key);
          progress.pending_recovery_offers.push({ ...item.offer, deferred_reason: memoryStop });
          continue;
        }
        const stop = typeof canSpendCall === 'function' ? canSpendCall() : true;
        if (stop !== true) {
          summary.deferred += 1;
          summary.deferred_keys.push(item.key);
          progress.pending_recovery_offers.push({ ...item.offer, deferred_reason: typeof stop === 'string' ? stop : 'CALL_BUDGET' });
          continue;
        }
        if (this.batchDelayMs > 0) await this.sleepFn(this.batchDelayMs);
        progress.api_calls.get_item += 1;
        const res = await this.apiClient.getItem(item.offer.item_id, { marketplace: item.offer.marketplace, fieldgroupsProduct: true });
        if (isRateLimitedError(res)) {
          progress.rate_limited = true;
          summary.rate_limited = true;
          summary.deferred += 1;
          summary.deferred_keys.push(item.key);
          progress.pending_recovery_offers.push({ ...item.offer, deferred_reason: 'EBAY_RATE_LIMITED' });
          break;
        }
        if (res.success && res.item) {
          detail = { ...res.item, marketplace: res.item.marketplace || item.offer.marketplace };
          this.evidenceRegistry.record(item.offer.item_id, detail);
        }
      }

      // A previously recorded, still fresh NL-delivery confirmation for this
      // exact item/marketplace is real evidence and may be reused; it is never
      // inferred from a bare flag.
      const priorShipping = this.shippingRegistry.get(item.offer.item_id, item.offer.marketplace);
      const candidate = {
        item_id: item.offer.item_id,
        marketplace: item.offer.marketplace,
        title: detail?.title || item.offer.title || '',
        mpn: detail?.mpn || '',
        seller_name: item.offer.seller_name || detail?.seller || '',
        affiliate_url: item.offer.affiliate_url || detail?.affiliate_url || '',
        itemAffiliateWebUrl: item.offer.affiliate_url || detail?.affiliate_url || '',
        item_price: detail?.price ?? null,
        currency: detail?.currency || 'EUR',
        condition: detail?.condition,
        aspects: detail?.aspects,
        localizedAspects: detail?.localizedAspects,
        shippingOptions: detail?.shippingOptions || detail?.shipping_options,
        ships_to_nl: priorShipping?.confirmed === true ? true : undefined,
        shipping_status: priorShipping?.confirmed === true ? SHIPPING_STATUS.CONFIRMED : undefined,
        shipping_cost_nl: priorShipping?.shipping_cost_nl ?? null,
        shipping_evidence: priorShipping ? { browse_delivery: priorShipping } : undefined,
        item_detail: detail || null,
        verified_replacements: entry?.verified_replacements || []
      };
      const verdict = this.engine.evaluateOffer(candidate, item.pn, classification);

      if (verdict.decision === 'ACCEPT' && verdict.offer) {
        const offerRecord = {
          part_number: item.pn,
          marketplace: item.offer.marketplace,
          marketplaceId: item.offer.marketplace,
          ...verdict.offer
        };
        pendingStoreOffers.push(offerRecord);
        storeActiveKeys.add(item.key);
        index.ebayParts.add(item.pn);
        index.combinedParts.add(item.pn);
        summary.recovered += 1;
        summary.recovered_keys.push(item.key);
        progress.accepted_offers = progress.accepted_offers.map(o => {
          const oKey = ebayOfferKey(o.item_id, o.marketplace || o.marketplaceId, norm(o.part_number));
          return oKey === item.key
            ? { ...o, recovered_at: new Date().toISOString(), recovery_source: detail?.reused === true ? 'EVIDENCE_REGISTRY' : 'GET_ITEM' }
            : o;
        });
        if (!keepAccepted.has(item.key)) {
          progress.accepted_offers.push({
            part_number: item.pn,
            marketplace: item.offer.marketplace,
            item_id: item.offer.item_id,
            match_type: verdict.match_type,
            seller_name: item.offer.seller_name || '',
            category: entry?.category || item.offer.category || 'overig',
            title: verdict.offer.title || item.offer.title || '',
            affiliate_url: verdict.offer.affiliate_url,
            is_first_ever_purchase_link: Boolean(item.offer.is_first_ever_purchase_link),
            route: item.offer.route || 'CHECKPOINT_RECOVERY',
            recovered_at: new Date().toISOString(),
            recovery_source: detail?.reused === true ? 'EVIDENCE_REGISTRY' : 'GET_ITEM'
          });
          keepAccepted.add(item.key);
        }
      } else {
        summary.needs_evidence += 1;
        summary.needs_evidence_keys.push(item.key);
        const exists = progress.needs_evidence_candidates.some(n => n.part_number === item.pn
          && n.item_id === item.offer.item_id
          && (n.marketplace || n.marketplaceId) === item.offer.marketplace);
        if (!exists) {
          progress.needs_evidence_candidates.push({
            part_number: item.pn,
            marketplace: item.offer.marketplace,
            item_id: item.offer.item_id,
            first_blocking_step: verdict.first_blocking_step || 'CHECKPOINT_RECOVERY_UNPROVEN',
            reason_codes: Array.isArray(verdict.reason_codes) ? verdict.reason_codes : [],
            source: 'CHECKPOINT_STORE_MISMATCH'
          });
        }
        const doneSet = new Set(progress.done_direct_parts);
        if (doneSet.delete(item.pn)) {
          progress.done_direct_parts = [...doneSet];
          if (!summary.reopened_parts.includes(item.pn)) summary.reopened_parts.push(item.pn);
        }
      }
    }

    // Only offers that are really in the persistent store may count as ACTIVE.
    // Deferred candidates are removed from `accepted_offers` and kept in the
    // retry list `pending_recovery_offers`; unproven ones became NEEDS_EVIDENCE.
    const durableKeys = new Set(summary.recovered_keys);
    const missingKeys = new Set(missing.map(m => m.key));
    progress.accepted_offers = progress.accepted_offers.filter(o => {
      const key = ebayOfferKey(o.item_id, o.marketplace || o.marketplaceId, norm(o.part_number));
      if (!missingKeys.has(key)) return true;
      return durableKeys.has(key);
    });
    progress.pending_recovery_offers = this.dedupeAcceptedOffers(progress.pending_recovery_offers);

    // The stored seller/category counters are derived values; rebuild them from
    // the offers that are actually durable so a deferred candidate never shows
    // up as an accepted activation.
    progress.seller_stats = {};
    progress.category_stats = {};
    for (const offer of progress.accepted_offers) {
      const seller = offer.seller_name || 'UNKNOWN';
      const category = offer.category || 'overig';
      progress.seller_stats[seller] = (progress.seller_stats[seller] || 0) + 1;
      progress.category_stats[category] = (progress.category_stats[category] || 0) + 1;
    }

    progress.recovery = summary;
    return summary;
  }

  persist(progress) {
    progress.updated_at = new Date().toISOString();
    writeJsonAtomic(this.progressFile, progress, 2);
    // The evidence caches only change when a getItem detail was fetched. Writing
    // the ~23 MB registry on every checkpoint was pure memory/IO churn on the
    // 512 MiB container, so only a dirty cache is flushed to disk.
    // `changes` also counts negative (failed getItem) records: they are real
    // evidence and must survive a restart, otherwise every run buys the same
    // dead listing again — the Phase 109D leak.
    const evidenceRecorded = Number(this.evidenceRegistry?.stats?.changes ?? this.evidenceRegistry?.stats?.recorded ?? 0);
    if (evidenceRecorded !== (this.savedEvidenceRecorded ?? 0)) {
      this.evidenceRegistry.save(this.evidencePath);
      this.savedEvidenceRecorded = evidenceRecorded;
    }
    const shippingRecorded = Number(this.shippingRegistry?.stats?.recorded || 0);
    if (shippingRecorded !== (this.savedShippingRecorded ?? 0)) {
      this.shippingRegistry.save(this.shippingEvidencePath);
      this.savedShippingRecorded = shippingRecorded;
    }
  }

  /**
   * Builds ordered seller+term and generic high-yield sweep tasks.
   */
  buildDefaultSweepTasks() {
    const tasks = [];
    for (const mkt of ['EBAY_NL', 'EBAY_DE']) {
      for (const seller of TOP_EBAY_SELLERS[mkt]) {
        tasks.push({
          id: `${mkt}:SELLER:${seller}:STIHL`,
          route: `SELLER_${seller}`,
          marketplace: mkt,
          seller,
          query: 'STIHL',
          base_priority: mkt === 'EBAY_NL' ? 120 : 115,
          limit: 50
        });
      }
      for (const term of HIGH_YIELD_SWEEP_TERMS) {
        tasks.push({
          id: `${mkt}:TERM:${term.family}`,
          route: term.family,
          marketplace: mkt,
          seller: 'ALL',
          query: term.query,
          base_priority: term.priority,
          limit: 50
        });
      }
    }
    return tasks;
  }

  /**
   * Builds Phase 109B paginated high-yield seller + targeted OEM sweep tasks.
   *
   * Phase 109B.1: pages are derived from coverage, never from a hardcoded
   * offset list. eBay Browse requires `offset === 0 || offset % limit === 0`,
   * so the generator tiles the range with valid pages (limit=200 where the
   * grid allows it, smaller valid pages to fill the gap behind a legacy
   * limit=50 page) and skips ranges earlier checkpoints already covered.
   *
   * The 58 original Phase 109 sweeps only count as researched when
   * `priorDoneSweeps` proves their page: a `DONE` limit=50 page covers `[0,50)`
   * and the plan continues at 50. Without that evidence the plan starts at
   * offset 0, because assuming the page ran would silently skip results 1-50.
   * `priorDoneSweeps` is the real checkpoint map, so `DONE`/`SKIPPED` pages
   * (and legacy ERROR entries) are respected per production state.
   */
  buildPhase109bSweepTasks(options = {}) {
    const pageSize = BROWSE_MAX_LIMIT;
    const coverageIndex = buildCoverageIndex(options.priorDoneSweeps || {});
    const tasks = [];
    const seen = new Set();

    const pagesFor = (marketplace, seller, query, blocks) => {
      const group = `${marketplace}|${seller || 'ALL'}|${query}`;
      const prior = coverageIndex.get(group) || { intervals: [], exhausted_at: null };
      // Phase 109B.1 — the original Phase 109 sweeps only count as researched
      // when a checkpoint proves their page. Without that evidence the plan
      // starts at offset 0 instead of silently skipping results 1-50; the
      // `DONE` coverage of a real limit=50 page still places the plan at 50.
      const coverage = {
        intervals: mergeCoverageIntervals([...(prior.intervals || [])]),
        exhausted_at: prior.exhausted_at ?? null
      };
      const maxOffset = Math.max(1, Math.min(5, Number(blocks) || 1)) * pageSize;
      return { group, coverage, pages: planCoveragePages({ coverage, maxOffset, pageSize }) };
    };

    const pushTask = task => {
      const dedupKey = `${task.marketplace}|${task.seller || 'ALL'}|${task.query}|${Number(task.offset)}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);
      tasks.push(task);
    };

    for (const mkt of ['EBAY_NL', 'EBAY_DE']) {
      for (const spec of (PHASE109B_SELLER_ROUTES[mkt] || [])) {
        const { group, coverage, pages } = pagesFor(mkt, spec.seller, 'STIHL', spec.blocks);
        pages.forEach((page, pageIdx) => {
          pushTask({
            id: `109B:${mkt}:SELLER:${spec.seller}:STIHL:off${page.offset}_l${page.limit}`,
            pagination_group: group,
            route: `SELLER_${spec.seller}`,
            marketplace: mkt,
            seller: spec.seller,
            query: 'STIHL',
            offset: page.offset,
            limit: page.limit,
            page_index: pageIdx,
            page_reason: page.reason,
            overlaps_prior_coverage: page.overlaps_prior_coverage,
            assumed_covered_ranges: coverage.intervals.slice(0, 20),
            base_priority: Math.max(50, spec.priority - pageIdx * 12)
          });
        });
      }
      for (const term of PHASE109B_OEM_SWEEP_TERMS) {
        const { group, coverage, pages } = pagesFor(mkt, 'ALL', term.query, term.blocks);
        pages.forEach((page, pageIdx) => {
          pushTask({
            id: `109B:${mkt}:TERM:${term.family}:off${page.offset}_l${page.limit}`,
            pagination_group: group,
            route: term.family,
            marketplace: mkt,
            seller: 'ALL',
            query: term.query,
            offset: page.offset,
            limit: page.limit,
            page_index: pageIdx,
            page_reason: page.reason,
            overlaps_prior_coverage: page.overlaps_prior_coverage,
            assumed_covered_ranges: coverage.intervals.slice(0, 20),
            base_priority: term.priority - (page.offset > 0 ? 5 : 0)
          });
        });
      }
    }
    return tasks;
  }

  /**
   * Phase 109D — builds the coverage-aware deepen plan for the sellers that
   * produced the most new buy links.
   *
   * The result range per route is bounded by `maxOffset` (exclusive) and the
   * planner only adds pages that no real checkpoint covers. A fully DONE page
   * proves its own `[offset, offset + min(raw_count, limit))` range; an ERROR or
   * a page without a reported count proves nothing and is planned again.
   * Pagination is never hand-written: every candidate offset that is not a
   * multiple of its limit is impossible for eBay Browse and is excluded by the
   * planner before a call is spent.
   */
  buildPhase109DSweepTasks(options = {}) {
    const pageSize = BROWSE_MAX_LIMIT;
    const coverageIndex = buildCoverageIndex(options.priorDoneSweeps || {});
    const tasks = [];
    const seen = new Set();

    for (const mkt of ['EBAY_NL', 'EBAY_DE']) {
      for (const spec of (PHASE109D_SELLER_ROUTES[mkt] || [])) {
        const group = `${mkt}|${spec.seller}|STIHL`;
        const prior = coverageIndex.get(group) || { intervals: [], exhausted_at: null };
        const coverage = {
          intervals: mergeCoverageIntervals([...(prior.intervals || [])]),
          exhausted_at: prior.exhausted_at ?? null
        };
        const maxOffset = Math.max(pageSize, Math.min(BROWSE_MAX_OFFSET, Number(spec.maxOffset) || 1000));
        const pages = planCoveragePages({ coverage, maxOffset, pageSize });
        pages.forEach((page, pageIdx) => {
          const dedupKey = `${mkt}|${spec.seller}|STIHL|${page.offset}`;
          if (seen.has(dedupKey)) return;
          seen.add(dedupKey);
          tasks.push({
            id: `109D:${mkt}:SELLER:${spec.seller}:STIHL:off${page.offset}_l${page.limit}`,
            phase: '109D',
            pagination_group: group,
            route: `SELLER_${spec.seller}`,
            marketplace: mkt,
            seller: spec.seller,
            query: 'STIHL',
            offset: page.offset,
            limit: page.limit,
            page_index: pageIdx,
            page_reason: page.reason,
            overlaps_prior_coverage: page.overlaps_prior_coverage,
            assumed_covered_ranges: coverage.intervals.slice(0, 20),
            base_priority: Math.max(40, spec.priority - pageIdx * 8 - (mkt === 'EBAY_DE' ? 2 : 0))
          });
        });
      }
    }
    return tasks;
  }

  /**
   * Phase 109E — coverage-aware expansion plan.
   *
   * Priority 1 is the GSC-priority catalogue range: those parts are fed to the
   * resumable direct-search stage (`buildPhase109EDirectParts`), not to this
   * plan. This plan covers the seller depth and OEM-prefix ranges that follow,
   * and only adds a page when no checkpoint proves that range.
   *
   * @param {Object} [options]
   * @param {Object} [options.priorDoneSweeps]
   * @returns {Array<Object>} sweep tasks
   */
  buildPhase109ESweepTasks(options = {}) {
    const pageSize = BROWSE_MAX_LIMIT;
    const coverageIndex = buildCoverageIndex(options.priorDoneSweeps || {});
    const tasks = [];
    const seen = new Set();

    const planGroup = (task, group, spec, page, pageIdx) => {
      const dedupKey = `${task.marketplace}|${task.seller || 'ALL'}|${task.query}|${page.offset}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);
      tasks.push({
        id: `109E:${task.marketplace}:${spec.kind}:${spec.key}:off${page.offset}_l${page.limit}`,
        phase: '109E',
        pagination_group: group,
        route: spec.route,
        marketplace: task.marketplace,
        seller: task.seller,
        query: task.query,
        offset: page.offset,
        limit: page.limit,
        page_index: pageIdx,
        page_reason: page.reason,
        overlaps_prior_coverage: page.overlaps_prior_coverage,
        assumed_covered_ranges: task.coverage.intervals.slice(0, 20),
        base_priority: Math.max(30, spec.priority - pageIdx * 6 - (task.marketplace === 'EBAY_DE' ? 2 : 0))
      });
    };

    for (const mkt of ['EBAY_NL', 'EBAY_DE']) {
      for (const sellerSpec of (PHASE109E_SELLER_ROUTES[mkt] || [])) {
        const group = `${mkt}|${sellerSpec.seller}|STIHL`;
        const prior = coverageIndex.get(group) || { intervals: [], exhausted_at: null };
        const coverage = {
          intervals: mergeCoverageIntervals([...(prior.intervals || [])]),
          exhausted_at: prior.exhausted_at ?? null
        };
        const maxOffset = Math.max(pageSize, Math.min(BROWSE_MAX_OFFSET, Number(sellerSpec.maxOffset) || 1000));
        const pages = planCoveragePages({ coverage, maxOffset, pageSize });
        pages.forEach((page, pageIdx) => planGroup(
          { marketplace: mkt, seller: sellerSpec.seller, query: 'STIHL', coverage },
          group,
          { kind: 'SELLER', key: sellerSpec.seller, route: `SELLER_${sellerSpec.seller}`, priority: sellerSpec.priority },
          page,
          pageIdx
        ));
      }

      for (const term of PHASE109E_OEM_SWEEP_TERMS) {
        const group = `${mkt}|ALL|${term.query}`;
        const prior = coverageIndex.get(group) || { intervals: [], exhausted_at: null };
        const coverage = {
          intervals: mergeCoverageIntervals([...(prior.intervals || [])]),
          exhausted_at: prior.exhausted_at ?? null
        };
        const maxOffset = Math.max(pageSize, Math.min(BROWSE_MAX_OFFSET, Math.max(1, Number(term.blocks) || 2) * pageSize));
        const pages = planCoveragePages({ coverage, maxOffset, pageSize });
        pages.forEach((page, pageIdx) => planGroup(
          { marketplace: mkt, seller: 'ALL', query: term.query, coverage },
          group,
          { kind: 'TERM', key: term.family, route: term.family, priority: term.priority },
          page,
          pageIdx
        ));
      }
    }
    return tasks;
  }

  /**
   * Phase 109F — coverage-aware follow-up on proven-but-unswept sellers and
   * unused OEM prefixes.
   *
   * Every page is planned from the real checkpoints, exactly like 109D/109E: a
   * DONE page is never planned again, an ERROR page stays recoverable, and a
   * page that a shallower exhausted page proves is skipped. Each task carries
   * `expected_yield_prior` so the scheduler can order the routes by expected
   * new buyable parts per Browse call before any yield is measured.
   *
   * @param {Object} [options]
   * @param {Object} [options.priorDoneSweeps]
   * @returns {Array<Object>} sweep tasks
   */
  buildPhase109FSweepTasks(options = {}) {
    const pageSize = BROWSE_MAX_LIMIT;
    const coverageIndex = buildCoverageIndex(options.priorDoneSweeps || {});
    const tasks = [];
    const seen = new Set();

    const pushPages = (marketplace, seller, query, coverage, spec, maxOffset, route) => {
      const pages = planCoveragePages({ coverage, maxOffset, pageSize });
      pages.forEach((page, pageIdx) => {
        const dedupKey = `${marketplace}|${seller || 'ALL'}|${query}|${page.offset}`;
        if (seen.has(dedupKey)) return;
        seen.add(dedupKey);
        tasks.push({
          id: `109F:${marketplace}:${spec.kind}:${spec.key}:off${page.offset}_l${page.limit}`,
          phase: '109F',
          pagination_group: `${marketplace}|${seller || 'ALL'}|${query}`,
          route,
          marketplace,
          seller,
          query,
          offset: page.offset,
          limit: page.limit,
          page_index: pageIdx,
          page_reason: page.reason,
          overlaps_prior_coverage: page.overlaps_prior_coverage,
          assumed_covered_ranges: coverage.intervals.slice(0, 20),
          expected_yield_prior: spec.expected_yield_prior,
          base_priority: Math.max(30, spec.priority - pageIdx * 6 - (marketplace === 'EBAY_DE' ? 2 : 0))
        });
      });
    };

    for (const mkt of ['EBAY_NL', 'EBAY_DE']) {
      for (const sellerSpec of (PHASE109F_SELLER_ROUTES[mkt] || [])) {
        const group = `${mkt}|${sellerSpec.seller}|STIHL`;
        const prior = coverageIndex.get(group) || { intervals: [], exhausted_at: null };
        const coverage = {
          intervals: mergeCoverageIntervals([...(prior.intervals || [])]),
          exhausted_at: prior.exhausted_at ?? null
        };
        const maxOffset = Math.max(pageSize, Math.min(BROWSE_MAX_OFFSET, Number(sellerSpec.maxOffset) || 400));
        pushPages(mkt, sellerSpec.seller, 'STIHL', coverage, {
          kind: 'SELLER',
          key: sellerSpec.seller,
          priority: sellerSpec.priority,
          expected_yield_prior: sellerSpec.expected_yield_prior
        }, maxOffset, `SELLER_${sellerSpec.seller}`);
      }

      for (const term of PHASE109F_OEM_SWEEP_TERMS) {
        const group = `${mkt}|ALL|${term.query}`;
        const prior = coverageIndex.get(group) || { intervals: [], exhausted_at: null };
        const coverage = {
          intervals: mergeCoverageIntervals([...(prior.intervals || [])]),
          exhausted_at: prior.exhausted_at ?? null
        };
        const maxOffset = Math.max(pageSize, Math.min(BROWSE_MAX_OFFSET, Math.max(1, Number(term.blocks) || 1) * pageSize));
        pushPages(mkt, 'ALL', term.query, coverage, {
          kind: 'TERM',
          key: term.family,
          priority: term.priority,
          // Zero-link prefix depth is the prior; kept conservative because a
          // prefix page returns many listings that are already ACTIVE.
          expected_yield_prior: Number.isFinite(Number(term.expected_yield_prior)) ? Number(term.expected_yield_prior) : 5
        }, maxOffset, term.family);
      }
    }
    return tasks;
  }

  /**
   * Phase 109G — coverage-aware plan over routes that are derived from the
   * production store instead of a hand-written list.
   *
   * `sellerRoutes` and `oemTerms` come from `Phase109GDiscovery`, which reads
   * the ACTIVE offers and the canonical catalogue. The planner itself is the
   * same as 109D/109E/109F: a DONE page is never planned again, an ERROR page
   * stays recoverable, and a page proven exhausted by a shallower one is
   * skipped. Each task carries `expected_yield_prior` so the scheduler prefers
   * the routes with the highest expected new parts per Browse call.
   *
   * @param {Object} [options]
   * @param {Object} [options.priorDoneSweeps]
   * @param {Object} [options.sellerRoutes] `{ EBAY_NL: [...], EBAY_DE: [...] }`
   * @param {Array<Object>} [options.oemTerms]
   * @returns {Array<Object>} sweep tasks
   */
  buildPhase109GSweepTasks(options = {}) {
    const pageSize = BROWSE_MAX_LIMIT;
    const coverageIndex = buildCoverageIndex(options.priorDoneSweeps || {});
    const sellerRoutes = options.sellerRoutes && typeof options.sellerRoutes === 'object' ? options.sellerRoutes : {};
    const oemTerms = Array.isArray(options.oemTerms) ? options.oemTerms : [];
    const tasks = [];
    const seen = new Set();

    const pushPages = (marketplace, seller, query, coverage, spec, maxOffset, route) => {
      const pages = planCoveragePages({ coverage, maxOffset, pageSize });
      pages.forEach((page, pageIdx) => {
        const dedupKey = `${marketplace}|${seller || 'ALL'}|${query}|${page.offset}`;
        if (seen.has(dedupKey)) return;
        seen.add(dedupKey);
        tasks.push({
          id: `109G:${marketplace}:${spec.kind}:${spec.key}:off${page.offset}_l${page.limit}`,
          phase: '109G',
          pagination_group: `${marketplace}|${seller || 'ALL'}|${query}`,
          route,
          marketplace,
          seller,
          query,
          offset: page.offset,
          limit: page.limit,
          page_index: pageIdx,
          page_reason: page.reason,
          overlaps_prior_coverage: page.overlaps_prior_coverage,
          assumed_covered_ranges: coverage.intervals.slice(0, 20),
          expected_yield_prior: spec.expected_yield_prior,
          base_priority: Math.max(30, spec.priority - pageIdx * 6 - (marketplace === 'EBAY_DE' ? 2 : 0))
        });
      });
    };

    for (const mkt of ['EBAY_NL', 'EBAY_DE']) {
      for (const sellerSpec of (sellerRoutes[mkt] || [])) {
        const group = `${mkt}|${sellerSpec.seller}|STIHL`;
        const prior = coverageIndex.get(group) || { intervals: [], exhausted_at: null };
        const coverage = {
          intervals: mergeCoverageIntervals([...(prior.intervals || [])]),
          exhausted_at: prior.exhausted_at ?? null
        };
        const maxOffset = Math.max(pageSize, Math.min(BROWSE_MAX_OFFSET, Number(sellerSpec.maxOffset) || 600));
        pushPages(mkt, sellerSpec.seller, 'STIHL', coverage, {
          kind: 'SELLER',
          key: sellerSpec.seller,
          priority: Number(sellerSpec.priority) || 200,
          expected_yield_prior: Number.isFinite(Number(sellerSpec.expected_yield_prior))
            ? Number(sellerSpec.expected_yield_prior)
            : 5
        }, maxOffset, `SELLER_${sellerSpec.seller}`);
      }

      for (const term of oemTerms) {
        const group = `${mkt}|ALL|${term.query}`;
        const prior = coverageIndex.get(group) || { intervals: [], exhausted_at: null };
        const coverage = {
          intervals: mergeCoverageIntervals([...(prior.intervals || [])]),
          exhausted_at: prior.exhausted_at ?? null
        };
        const maxOffset = Math.max(pageSize, Math.min(BROWSE_MAX_OFFSET, Math.max(1, Number(term.blocks) || 1) * pageSize));
        pushPages(mkt, 'ALL', term.query, coverage, {
          kind: 'TERM',
          key: term.family,
          priority: Number(term.priority) || 150,
          expected_yield_prior: Number.isFinite(Number(term.expected_yield_prior))
            ? Number(term.expected_yield_prior)
            : 5
        }, maxOffset, term.family);
      }
    }
    return tasks;
  }

  /**
   * Phase 109E — the unresearched GSC-priority catalogue range.
   *
   * Uses the existing resumable direct-search stage (`done_direct_parts`), so a
   * restarted run continues instead of re-querying a part. No gate is changed:
   * every result still goes through `evaluateSummaryForMatches`.
   *
   * @param {Object} index compact discovery index
   * @param {Object} [options]
   * @param {number} [options.maxParts]
   * @param {number} [options.minScore]
   * @returns {{ total_eligible: number, selected_total: number, parts: Array<Object> }}
   */
  buildPhase109EDirectParts(index, options = {}) {
    const maxParts = Math.max(1, Number(options.maxParts) || 900);
    const minScore = Number(options.minScore) || 0;
    // Phase 109E.1 — a repeated run must continue where the previous one
    // stopped. `excludeParts` carries the persistent checkpoint's
    // `done_direct_parts`; an ACTIVE buy link is excluded as well, so a part can
    // never be researched twice (and no Browse call is spent on it again).
    const excludeParts = options.excludeParts instanceof Set
      ? new Set([...options.excludeParts].map(norm).filter(Boolean))
      : new Set((options.excludeParts ? Array.from(options.excludeParts) : []).map(norm).filter(Boolean));
    const activeParts = index?.ebayParts instanceof Set
      ? index.ebayParts
      : new Set(Array.from(index?.ebayParts || []).map(norm).filter(Boolean));
    const candidates = [];
    for (const entry of (index?.byPart?.values?.() || [])) {
      if (!entry.is_zero_link) continue;
      if (entry.already_researched_direct) continue;
      if (entry.in_142_needs_evidence) continue;
      if (!entry.gsc_priority_model) continue;
      if (Number(entry.gsc_score) < minScore) continue;
      if (excludeParts.has(entry.part_number)) continue;
      if (activeParts.has(entry.part_number)) continue;
      let priority = 10000 + Math.min(5000, Number(entry.gsc_score) || 0);
      if (entry.is_repair_wear) priority += 2500;
      if (entry.ghs_source_url) priority += 600;
      if (Array.isArray(entry.validated_gtins) && entry.validated_gtins.length > 0) priority += 400;
      if (Array.isArray(entry.verified_replacements) && entry.verified_replacements.length > 0) priority += 300;
      priority += Math.min(500, (Number(entry.model_count) || 0) * 25);
      candidates.push({
        part_number: entry.part_number,
        part_name: entry.part_name,
        category: entry.category,
        gsc_priority_model: true,
        gsc_priority_models: Array.isArray(entry.gsc_priority_models) ? entry.gsc_priority_models : [],
        gsc_score: Number(entry.gsc_score) || 0,
        models: Array.isArray(entry.models) ? entry.models : [],
        priority_score: priority
      });
    }
    candidates.sort((a, b) => b.priority_score - a.priority_score || a.part_number.localeCompare(b.part_number));
    const parts = candidates.slice(0, maxParts);
    return { total_eligible: candidates.length, selected_total: parts.length, parts };
  }

  /**
   * Dynamically scores remaining tasks based on live yield observed so far.
   * Prefers lower offsets within the same pagination_group first so page
   * exhaustion can skip deeper offsets cleanly.
   */
  pickNextSweepTask(pendingTasks, routeYields) {
    if (pendingTasks.length === 0) return null;
    // Phase 109F — expected new buyable parts per Browse call. A route with a
    // `expected_yield_prior` is scored with that prior (two pseudo-calls of
    // weight) until its own measured yield dominates; routes without a prior
    // keep the exact Phase 109B–109E scoring, so earlier plans are unchanged.
    const expectedPerCall = task => {
      const yield_ = routeYields[task.route] || { calls: 0, first_links: 0 };
      const prior = Number(task.expected_yield_prior);
      if (!Number.isFinite(prior)) return yield_.calls > 0 ? yield_.first_links / yield_.calls : 0;
      // Two measured pages without a single new link is direct evidence: the
      // prior cannot outrank a route that already came back empty twice.
      if (yield_.calls >= 2 && yield_.first_links === 0) return 0;
      return (yield_.first_links + prior * 2) / (yield_.calls + 2);
    };
    const penaltyFor = task => {
      const yield_ = routeYields[task.route] || { calls: 0, first_links: 0 };
      return yield_.calls >= 2 && yield_.first_links === 0 ? -150 : 0;
    };
    pendingTasks.sort((a, b) => {
      const scoreA = a.base_priority + expectedPerCall(a) * 500 + penaltyFor(a);
      const scoreB = b.base_priority + expectedPerCall(b) * 500 + penaltyFor(b);
      const diff = scoreB - scoreA;
      if (diff !== 0) return diff;
      return Number(a.offset || 0) - Number(b.offset || 0);
    });
    return pendingTasks.shift();
  }

  /**
   * Stable identity of one stored NEEDS_EVIDENCE candidate.
   * @param {Object} candidate
   * @returns {string}
   */
  needsEvidenceKey(candidate = {}) {
    const pn = norm(candidate.part_number);
    const marketplace = normalizeMarketplaceId(candidate.marketplace || candidate.marketplaceId);
    return `${pn}|${marketplace}|${candidate.item_id || ''}`;
  }

  /**
   * Phase 109D — imports the preserved NEEDS_EVIDENCE pool of earlier phases
   * into this phase's own checkpoint without ever duplicating a candidate.
   *
   * @param {Object} progress Phase 109D checkpoint
   * @param {Array<Object>} seeds candidates from earlier checkpoints
   * @returns {number} number of newly added candidates
   */
  mergeSeedNeedsEvidence(progress, seeds) {
    if (!Array.isArray(seeds) || seeds.length === 0) return 0;
    const seen = new Set((progress.needs_evidence_candidates || []).map(c => this.needsEvidenceKey(c)));
    let added = 0;
    for (const seed of seeds) {
      const pn = norm(seed?.part_number);
      if (!pn) continue;
      const candidate = {
        part_number: pn,
        marketplace: seed.marketplace || seed.marketplaceId || 'EBAY_NL',
        item_id: seed.item_id || null,
        first_blocking_step: seed.first_blocking_step || null,
        reason_codes: Array.isArray(seed.reason_codes) ? seed.reason_codes : [],
        source: seed.source || 'PRIOR_PHASE_CHECKPOINT'
      };
      const key = this.needsEvidenceKey(candidate);
      if (seen.has(key)) continue;
      seen.add(key);
      progress.needs_evidence_candidates.push(candidate);
      added += 1;
    }
    return added;
  }

  /**
   * Builds the item payload the existing Two-Gate/evaluateOffer pipeline needs
   * from a stored getItem detail (the only new evidence source in this phase).
   */
  buildNeedsEvidenceItem(candidate, detail, entry, priorShipping) {
    const shippingOptions = Array.isArray(detail?.shipping_options)
      ? detail.shipping_options
      : (Array.isArray(detail?.shippingOptions) ? detail.shippingOptions : []);
    return {
      item_id: candidate.item_id,
      marketplace: candidate.marketplace,
      title: detail?.title || '',
      mpn: detail?.mpn || '',
      brand: detail?.brand || '',
      manufacturer: detail?.manufacturer || '',
      gtin: detail?.gtin || null,
      aspects: Array.isArray(detail?.aspects) ? detail.aspects : [],
      localizedAspects: Array.isArray(detail?.localizedAspects) ? detail.localizedAspects : [],
      shippingOptions,
      shipping_options: shippingOptions,
      item_price: detail?.price ?? null,
      currency: detail?.currency || 'EUR',
      condition: detail?.condition,
      affiliate_url: detail?.affiliate_url || '',
      itemAffiliateWebUrl: detail?.affiliate_url || '',
      item_detail: detail || null,
      verified_replacements: entry?.verified_replacements || [],
      ships_to_nl: priorShipping?.confirmed === true ? true : undefined,
      shipping_status: priorShipping?.confirmed === true ? SHIPPING_STATUS.CONFIRMED : undefined,
      shipping_cost_nl: priorShipping?.shipping_cost_nl ?? null,
      shipping_evidence: priorShipping ? { browse_delivery: priorShipping } : undefined
    };
  }

  /**
   * Phase 109F — proves NL delivery for one blocked listing with the existing
   * `deliveryCountry:NL` Browse filter.
   *
   * The stored getItem detail of a SHIPPING_NOT_CONFIRMED candidate carries no
   * shipping options, so the only honest proof is a Browse search restricted to
   * NL delivery that returns the *same* item id. That is the Phase 80.3
   * mechanism (`EbayShippingEvidence`), now applied to the evidence pool
   * automatically instead of only to the original 165 parts.
   *
   * Nothing is assumed: a listing that does not come back, that explicitly does
   * not ship to NL, or whose response carries no confirmed filter evidence
   * leaves the candidate blocked. The search is remembered per candidate, so an
   * unchanged candidate is not searched again inside the freshness window.
   *
   * @param {Object} input
   * @returns {Promise<{ called: boolean, record: Object|null, outcome: string, rateLimited?: boolean, stopped?: string }>}
   */
  async recoverShippingEvidence({ candidate, canSpendCall, progress, summary, previousResolution }) {
    const pn = norm(candidate?.part_number);
    const marketplace = normalizeMarketplaceId(candidate?.marketplace);
    const itemId = candidate?.item_id;
    if (!pn || !itemId) return { called: false, record: null, outcome: 'MISSING_ITEM_ID' };

    const priorSearch = previousResolution?.shipping_search || null;
    const priorAt = priorSearch ? Date.parse(priorSearch.at || '') : NaN;
    if (priorSearch && Number.isFinite(priorAt) && (Date.now() - priorAt) < SHIPPING_RECOVERY_SEARCH_TTL_MS) {
      summary.shipping_search_skipped += 1;
      summary.browse_calls_saved += 1;
      return { called: false, record: null, outcome: 'SEARCH_STILL_FRESH' };
    }

    const stop = typeof canSpendCall === 'function' ? canSpendCall() : true;
    if (stop !== true) {
      return { called: false, record: null, outcome: 'DEFERRED', stopped: typeof stop === 'string' ? stop : 'CALL_BUDGET_REACHED' };
    }

    if (this.batchDelayMs > 0) await this.sleepFn(this.batchDelayMs);
    summary.shipping_searches += 1;
    progress.api_calls.sweep_searches += 1;
    const routeKey = 'SHIPPING_EVIDENCE_RECOVERY';
    const ry = progress.route_yields[routeKey] || { calls: 0, summaries: 0, exact_mpn_hits: 0, offers: 0, first_links: 0 };
    ry.calls += 1;
    progress.route_yields[routeKey] = ry;

    const res = await this.apiClient.searchItems({ partNumber: pn, seller: 'ALL', marketplace, limit: 10 });
    if (isRateLimitedError(res)) {
      progress.rate_limited = true;
      progress.rate_limited_at = new Date().toISOString();
      return { called: true, record: null, outcome: 'RATE_LIMITED', rateLimited: true };
    }
    if (!res || res.success !== true) {
      return { called: true, record: null, outcome: 'SEARCH_FAILED' };
    }
    ry.summaries += Array.isArray(res.items) ? res.items.length : 0;

    const item = (Array.isArray(res.items) ? res.items : []).find(entry => entry?.item_id === itemId) || null;
    if (!item) return { called: true, record: null, outcome: 'ITEM_NOT_RETURNED' };

    const destinations = Array.isArray(item.shipping_destinations)
      ? item.shipping_destinations.map(value => String(value).toUpperCase())
      : [];
    if (destinations.length > 0 && !destinations.includes(DELIVERY_COUNTRY)) {
      return { called: true, record: null, outcome: 'EXPLICIT_NON_NL' };
    }

    const itemEvidence = item.shipping_evidence?.browse_delivery || null;
    const responseEvidence = res.delivery_evidence || null;
    const evidence = (itemEvidence && itemEvidence.confirmed === true)
      ? itemEvidence
      : (responseEvidence && responseEvidence.confirmed === true ? responseEvidence : null);
    if (!evidence) return { called: true, record: null, outcome: 'NO_CONFIRMED_FILTER_EVIDENCE' };

    const record = {
      source: 'BROWSE_SEARCH_DELIVERY_FILTER',
      item_id: itemId,
      marketplace,
      delivery_country: DELIVERY_COUNTRY,
      filter: evidence.filter || `deliveryCountry:${DELIVERY_COUNTRY}`,
      api_status: evidence.api_status ?? 200,
      applied: true,
      confirmed: true,
      confirmed_at: evidence.confirmed_at || new Date().toISOString(),
      seller: item.seller_name || candidate.seller_name || 'ALL',
      query_part: pn,
      queries: Array.isArray(evidence.queries) ? evidence.queries.slice(0, 10) : [],
      title: item.title || '',
      shipping_destinations: destinations,
      shipping_cost_nl: item.shipping_cost_nl ?? null,
      item_price: item.item_price ?? null,
      currency: item.currency ?? null
    };
    this.shippingRegistry.record(itemId, marketplace, record);
    summary.shipping_recovered += 1;
    return { called: true, record, outcome: 'CONFIRMED_NL' };
  }

  /**
   * Phase 109D — automatic evidence recovery for the preserved
   * NEEDS_EVIDENCE pool.
   *
   * Strict order (no gate is relaxed):
   *   1. reuse independently stored getItem evidence from the evidence registry
   *      and the persisted NL shipping confirmation (no Browse call);
   *   2. only when no stored detail exists, fetch the missing product/MPN detail
   *      with the existing fieldgroups=PRODUCT getItem call;
   *   3. only when the listing still cannot be proven, look for alternative
   *      eBay listings of the exact canonical part number on EBAY_NL and
   *      EBAY_DE (bounded, part of the run's sweep budget);
   *   4. an existing Amazon ACTIVE offer resolves the candidate as already
   *      buyable without inventing an eBay link.
   *
   * ACCEPT activates through `recordPromotions` (so the durable store write
   * happens before the checkpoint); REJECT is only recorded for a provably
   * wrong/conflicting listing; everything else stays NEEDS_EVIDENCE.
   */
  async recoverNeedsEvidenceCandidates({
    index,
    progress,
    activeOfferKeys,
    alreadyCombinedParts,
    campaignId,
    pendingStoreOffers,
    canSpendCall,
    checkMemory,
    maxAlternativeSearches = 0,
    maxShippingRecoveries = 0
  }) {
    const nowIso = () => new Date().toISOString();
    const summary = {
      ran_at: nowIso(),
      candidates: Array.isArray(progress.needs_evidence_candidates) ? progress.needs_evidence_candidates.length : 0,
      attempted: 0,
      evidence_reused: 0,
      detail_fetched: 0,
      detail_unavailable: 0,
      detail_unavailable_cached: 0,
      detail_unavailable_missing_item_id: 0,
      marketplace_mismatch_refetch: 0,
      marketplace_mismatch_cached: 0,
      shipping_searches: 0,
      shipping_recovered: 0,
      shipping_search_skipped: 0,
      get_item_failures: {},
      alternative_searches_skipped: 0,
      browse_calls_saved: 0,
      activated: 0,
      rejected: 0,
      needs_evidence: 0,
      covered_by_existing_active: 0,
      covered_by_amazon: 0,
      alternative_searches: 0,
      deferred: 0,
      activated_keys: [],
      rate_limited: false,
      stopped_reason: null
    };
    if (!progress.needs_evidence_resolutions || typeof progress.needs_evidence_resolutions !== 'object') {
      progress.needs_evidence_resolutions = {};
    }
    const resolutions = progress.needs_evidence_resolutions;
    const amazonParts = index?.amazonParts instanceof Set ? index.amazonParts : new Set(index?.amazonParts || []);
    let alternativeSearches = 0;

    // Phase 109G — resolve the cheapest candidates first. A candidate that is
    // already covered, or whose stored detail is usable, is handled before one
    // that needs a fresh call, so a bounded budget cannot stop before the free
    // resolutions. The tier changes only the order; every gate below is the same.
    const evidenceOrder = planCandidateOrder(progress.needs_evidence_candidates || [], {
      activeParts: index?.ebayParts,
      normalizePart: norm,
      candidateKey: candidate => this.needsEvidenceKey(candidate),
      getStoredDetail: itemId => this.evidenceRegistry.get(itemId),
      getUnavailable: itemId => (typeof this.evidenceRegistry.isUnavailable === 'function'
        ? this.evidenceRegistry.isUnavailable(itemId)
        : null),
      getShipping: (itemId, marketplace) => this.shippingRegistry.get(itemId, marketplace),
      isDetailUsable: (candidate, detail) => normalizeMarketplaceId(detail?.marketplace)
        === normalizeMarketplaceId(candidate.marketplace || candidate.marketplaceId),
      resolutions
    });
    if (evidenceOrder.ordered.length > 0) progress.needs_evidence_candidates = evidenceOrder.ordered;
    summary.evidence_order = evidenceOrder.tiers;
    summary.zero_call_ready = evidenceOrder.zero_call_ready;
    summary.shared_part_evidence = evidenceOrder.shared_part_evidence;
    // Phase 109F — per-attempt diagnosis + bounded NL-delivery recoveries.
    const diagnosisAttempts = [];
    let shippingRecoveries = 0;

    for (const candidate of (progress.needs_evidence_candidates || [])) {
      const pn = norm(candidate?.part_number);
      if (!pn) continue;
      const marketplace = normalizeMarketplaceId(candidate.marketplace || candidate.marketplaceId);
      candidate.marketplace = marketplace;
      const key = this.needsEvidenceKey(candidate);
      const previous = resolutions[key];
      if (previous && previous.status !== 'NEEDS_EVIDENCE') continue;

      // Grounded-reason memory: a search that already ran inside the evidence
      // freshness window is not repeated unless this run brings new evidence.
      const priorSearch = previous?.alternative_search || null;
      const priorSearchAt = priorSearch ? Date.parse(priorSearch.at || '') : NaN;
      const priorSearchedBoth = Boolean(priorSearch)
        && Array.isArray(priorSearch.marketplaces)
        && priorSearch.marketplaces.length >= 2;
      const searchStillFresh = Number.isFinite(priorSearchAt)
        && (Date.now() - priorSearchAt) < EVIDENCE_ALTERNATIVE_SEARCH_TTL_MS;
      let alternativeSearchRecord = priorSearch;

      if (index.ebayParts.has(pn)) {
        resolutions[key] = { status: 'COVERED_BY_EXISTING_ACTIVE', at: nowIso(), resolved_by: 'EXISTING_ACTIVE_EBAY_OFFER' };
        candidate.last_resolution = 'COVERED_BY_EXISTING_ACTIVE';
        summary.covered_by_existing_active += 1;
        continue;
      }
      const entry = index.byPart.get(pn);
      if (!entry) continue;

      const memoryStop = typeof checkMemory === 'function' ? checkMemory() : null;
      if (memoryStop) {
        summary.deferred += 1;
        summary.stopped_reason = memoryStop;
        break;
      }

      summary.attempted += 1;

      // 1. Classify the stored evidence before spending anything. Phase 109F:
      // every attempt is named (new evidence, cache hit, expired cache,
      // marketplace mismatch, known dead listing, missing item id, or an
      // unchanged repeat) instead of being estimated afterwards.
      const storedDetail = candidate.item_id ? this.evidenceRegistry.get(candidate.item_id) : null;
      const unavailable = (!storedDetail && candidate.item_id && typeof this.evidenceRegistry.isUnavailable === 'function')
        ? this.evidenceRegistry.isUnavailable(candidate.item_id)
        : null;
      const diagnosis = classifyGetItemAttempt({
        itemId: candidate.item_id,
        marketplace,
        storedDetail,
        unavailable,
        previous,
        blocker: previous?.first_blocking_step || null
      });
      diagnosisAttempts.push(diagnosis);
      let detail = diagnosis.detail_usable ? storedDetail : null;
      // Phase 109G — a candidate without its own listing reference can still be
      // proven by a stored detail of the same part on the same marketplace. The
      // activation then uses that sibling listing, never an invented one.
      let effectiveItemId = candidate.item_id || null;
      if (!detail && !candidate.item_id && candidate.reuse_item_id) {
        const shared = this.evidenceRegistry.get(candidate.reuse_item_id);
        if (shared && normalizeMarketplaceId(shared.marketplace) === marketplace) {
          detail = shared;
          effectiveItemId = candidate.reuse_item_id;
          summary.shared_part_evidence_used = (summary.shared_part_evidence_used || 0) + 1;
        }
      }
      if (diagnosis.marketplace_mismatch) {
        // Evidence fetched for another marketplace proves nothing about this
        // listing. Phase 109F: it is remembered, so a deterministic mismatch is
        // never bought again on every run; once the detail expires the
        // diagnosis turns into CACHE_EXPIRED and the refresh is grounded.
        summary.marketplace_mismatch_cached += 1;
        summary.browse_calls_saved += 1;
        detail = null;
      }
      if (detail) {
        summary.evidence_reused += 1;
        progress.api_calls.get_item_reused = (progress.api_calls.get_item_reused || 0) + 1;
      }
      if (unavailable) {
        summary.detail_unavailable_cached += 1;
        summary.browse_calls_saved += 1;
      }
      if (!detail && !unavailable && !candidate.item_id) {
        summary.detail_unavailable_missing_item_id += 1;
      }
      let detailFetchedThisCandidate = false;

      // 2. Only a missing, not-known-dead detail is fetched, with the existing
      // PRODUCT group.
      if (diagnosis.needs_call) {
        const stop = typeof canSpendCall === 'function' ? canSpendCall() : true;
        if (stop !== true) {
          summary.deferred += 1;
          summary.stopped_reason = typeof stop === 'string' ? stop : 'CALL_BUDGET_REACHED';
          break;
        }
        if (this.batchDelayMs > 0) await this.sleepFn(this.batchDelayMs);
        progress.api_calls.get_item += 1;
        const res = await this.apiClient.getItem(candidate.item_id, { marketplace, fieldgroupsProduct: true });
        if (isRateLimitedError(res)) {
          progress.rate_limited = true;
          progress.rate_limited_at = nowIso();
          summary.rate_limited = true;
          summary.stopped_reason = 'EBAY_RATE_LIMITED';
          break;
        }
        if (res.success && res.item) {
          detail = { ...res.item, marketplace: normalizeMarketplaceId(res.item.marketplace || marketplace) };
          this.evidenceRegistry.record(candidate.item_id, detail);
          summary.detail_fetched += 1;
          detailFetchedThisCandidate = true;
        } else {
          const failure = classifyGetItemFailure(res);
          summary.detail_unavailable += 1;
          summary.get_item_failures[failure.code] = (summary.get_item_failures[failure.code] || 0) + 1;
          if (typeof this.evidenceRegistry.recordUnavailable === 'function') {
            this.evidenceRegistry.recordUnavailable(candidate.item_id, {
              reason: failure.code,
              marketplace,
              retryAfterMs: failure.retry_after_ms
            });
          }
        }
      }

      let verdict = null;
      let classification = null;
      let priorShipping = effectiveItemId ? this.shippingRegistry.get(effectiveItemId, marketplace) : null;
      let shippingSearchRecord = previous?.shipping_search || null;
      if (detail) {
        classification = this.engine.classifyPart(pn, [{
          part_number: pn,
          description: entry.part_name,
          category: entry.category,
          models: entry.models
        }]);
        classification.validatedGtins = entry.validated_gtins || [];
        const item = this.buildNeedsEvidenceItem({ ...candidate, marketplace, item_id: effectiveItemId }, detail, entry, priorShipping);
        verdict = this.engine.evaluateOffer(item, pn, classification);
      }

      // 2b. Phase 109F — a candidate whose only blocking step is NL delivery is
      // proven with one `deliveryCountry:NL` Browse search for the exact part.
      // Nothing is activated without a confirmed filter response for the same
      // item id; a failed/absent confirmation keeps the candidate blocked.
      if (verdict?.decision === 'REVIEW'
        && SHIPPING_BLOCKERS.has(verdict.first_blocking_step)
        && !priorShipping
        && classification
        && shippingRecoveries < maxShippingRecoveries) {
        const shipping = await this.recoverShippingEvidence({
          candidate: { ...candidate, marketplace },
          canSpendCall,
          progress,
          summary,
          previousResolution: previous
        });
        if (shipping.rateLimited) {
          summary.rate_limited = true;
          summary.stopped_reason = 'EBAY_RATE_LIMITED';
          break;
        }
        if (shipping.stopped) {
          summary.deferred += 1;
          summary.stopped_reason = shipping.stopped;
          break;
        }
        if (shipping.called) shippingRecoveries += 1;
        if (shipping.record) {
          priorShipping = shipping.record;
          shippingSearchRecord = { at: nowIso(), marketplaces: [marketplace], confirmed: true };
          verdict = this.engine.evaluateOffer(
            this.buildNeedsEvidenceItem({ ...candidate, marketplace }, detail, entry, priorShipping),
            pn,
            classification
          );
        } else if (shipping.called) {
          shippingSearchRecord = { at: nowIso(), marketplaces: [marketplace], confirmed: false };
        }
      }

      if (verdict?.decision === 'ACCEPT' && verdict.offer) {
        const isFirstEver = !alreadyCombinedParts.has(pn);
        const offerRecord = {
          part_number: pn,
          marketplace,
          marketplaceId: marketplace,
          ...verdict.offer
        };
        activeOfferKeys.add(ebayOfferKey(effectiveItemId, marketplace, pn));
        index.ebayParts.add(pn);
        index.combinedParts.add(pn);
        alreadyCombinedParts.add(pn);
        this.recordPromotions([{
          offer: offerRecord,
          isFirstEver,
          category: entry.category || resolveCatalogCategory({ partName: entry.part_name }),
          seller: detail?.seller_name || candidate.seller_name || 'UNKNOWN',
          routeKey: 'NEEDS_EVIDENCE_RECOVERY',
          gsc_priority_models: Array.isArray(entry.gsc_priority_models) ? entry.gsc_priority_models : []
        }], progress, campaignId, pendingStoreOffers, true);
        resolutions[key] = {
          status: 'ACTIVE',
          at: nowIso(),
          resolved_by: detail?.reused === true ? 'EVIDENCE_REGISTRY' : 'GET_ITEM',
          item_id: effectiveItemId
        };
        candidate.last_resolution = 'ACTIVE';
        summary.activated += 1;
        summary.activated_keys.push(key);
        continue;
      }

      if (verdict?.decision === 'REJECT') {
        resolutions[key] = {
          status: 'REJECTED',
          at: nowIso(),
          reason: verdict.first_blocking_step || 'INCORRECT_MATCH_CONFIRMED',
          reason_codes: Array.isArray(verdict.reason_codes) ? verdict.reason_codes : []
        };
        candidate.last_resolution = 'REJECTED';
        summary.rejected += 1;
        continue;
      }

      // 3. Alternative eBay listings for the exact canonical number. Only a
      // grounded reason reopens a search that already ran inside the window:
      // a new detail for this listing, or an expired search memory.
      const groundedAlternativeRetry = detailFetchedThisCandidate;
      const searchedMarketplaces = [];
      if (alternativeSearches < maxAlternativeSearches
        && !index.ebayParts.has(pn)
        && !(priorSearchedBoth && searchStillFresh && !groundedAlternativeRetry)) {
        const markets = [...new Set([marketplace, marketplace === 'EBAY_NL' ? 'EBAY_DE' : 'EBAY_NL'])];
        for (const mkt of markets) {
          if (alternativeSearches >= maxAlternativeSearches) break;
          const stop = typeof canSpendCall === 'function' ? canSpendCall() : true;
          if (stop !== true) {
            summary.deferred += 1;
            summary.stopped_reason = typeof stop === 'string' ? stop : 'CALL_BUDGET_REACHED';
            break;
          }
          alternativeSearches += 1;
          summary.alternative_searches += 1;
          searchedMarketplaces.push(mkt);
          progress.api_calls.sweep_searches += 1;
          const routeKey = 'EVIDENCE_ALTERNATIVE_LISTING';
          const ry = progress.route_yields[routeKey] || { calls: 0, summaries: 0, exact_mpn_hits: 0, offers: 0, first_links: 0 };
          ry.calls += 1;
          progress.route_yields[routeKey] = ry;
          const res = await this.apiClient.searchSweep({
            query: `STIHL ${formatPart(pn)}`,
            marketplace: mkt,
            seller: 'ALL',
            limit: 20
          });
          if (isRateLimitedError(res)) {
            progress.rate_limited = true;
            progress.rate_limited_at = nowIso();
            summary.rate_limited = true;
            summary.stopped_reason = 'EBAY_RATE_LIMITED';
            break;
          }
          if (!res.success) continue;
          ry.summaries += res.summaries.length;
          const promoted = [];
          for (const itemSummary of res.summaries) {
            const ev = await this.evaluateSummaryForMatches({
              summary: itemSummary,
              index,
              activeOfferKeys,
              alreadyCombinedParts,
              routeKey,
              progress,
              canSpendCall
            });
            if (ev.promoted.length > 0) promoted.push(...ev.promoted);
            if (ev.rateLimited) {
              this.recordPromotions(promoted, progress, campaignId, pendingStoreOffers, true);
              progress.rate_limited = true;
              progress.rate_limited_at = nowIso();
              summary.rate_limited = true;
              summary.stopped_reason = 'EBAY_RATE_LIMITED';
              break;
            }
            if (ev.quotaStopped) {
              this.recordPromotions(promoted, progress, campaignId, pendingStoreOffers, true);
              summary.stopped_reason = ev.stopReason || 'QUOTA_SAFETY_MARGIN_REACHED';
              break;
            }
          }
          if (summary.rate_limited || summary.stopped_reason) break;
          this.recordPromotions(promoted, progress, campaignId, pendingStoreOffers, true);
          if (index.ebayParts.has(pn)) break;
        }
        if (searchedMarketplaces.length > 0) {
          alternativeSearchRecord = { at: nowIso(), marketplaces: searchedMarketplaces };
        }
      } else if (priorSearchedBoth && searchStillFresh && !index.ebayParts.has(pn)) {
        summary.alternative_searches_skipped += 1;
        // Both marketplaces would have been searched: that is two Browse calls
        // avoided, not one.
        summary.browse_calls_saved += new Set([marketplace, marketplace === 'EBAY_NL' ? 'EBAY_DE' : 'EBAY_NL']).size;
      }

      if (index.ebayParts.has(pn)) {
        resolutions[key] = {
          status: 'ACTIVE',
          at: nowIso(),
          resolved_by: 'ALTERNATIVE_LISTING',
          ...(alternativeSearchRecord ? { alternative_search: alternativeSearchRecord } : {})
        };
        candidate.last_resolution = 'ACTIVE';
        summary.activated += 1;
        summary.activated_keys.push(key);
        continue;
      }
      if (amazonParts.has(pn)) {
        resolutions[key] = { status: 'COVERED_BY_AMAZON', at: nowIso(), resolved_by: 'AMAZON_ACTIVE_REGISTRY' };
        candidate.last_resolution = 'COVERED_BY_AMAZON';
        summary.covered_by_amazon += 1;
        continue;
      }

      resolutions[key] = {
        status: 'NEEDS_EVIDENCE',
        at: nowIso(),
        reason: verdict?.first_blocking_step || 'PRODUCT_IDENTITY_EVIDENCE_MISSING',
        first_blocking_step: verdict?.first_blocking_step || previous?.first_blocking_step || null,
        reason_codes: Array.isArray(verdict?.reason_codes) ? verdict.reason_codes : (previous?.reason_codes || []),
        // Evidence fingerprint: what was known when this candidate was judged.
        // An unchanged fingerprint means a retry has no grounded reason.
        detail_available: Boolean(detail),
        detail_fetched_at: detail?.fetched_at || null,
        detail_reused: detail?.reused === true,
        get_item_unavailable_reason: unavailable?.reason || null,
        get_item_retry_after_at: unavailable?.retry_after_at || null,
        get_item_diagnosis: diagnosis.outcome,
        ...(alternativeSearchRecord ? { alternative_search: alternativeSearchRecord } : {}),
        ...(shippingSearchRecord ? { shipping_search: shippingSearchRecord } : {})
      };
      candidate.first_blocking_step = verdict?.first_blocking_step || candidate.first_blocking_step || 'PRODUCT_IDENTITY_EVIDENCE_MISSING';
      candidate.reason_codes = Array.isArray(verdict?.reason_codes) ? verdict.reason_codes : (candidate.reason_codes || []);
      candidate.last_checked_at = nowIso();
      candidate.last_resolution = 'NEEDS_EVIDENCE';
      summary.needs_evidence += 1;
    }

    summary.get_item_diagnosis = summarizeGetItemDiagnosis(diagnosisAttempts);
    progress.evidence_recovery = summary;
    progress.get_item_diagnosis = summary.get_item_diagnosis;
    return summary;
  }

  /**
   * Evaluates one summary against all matched open target part numbers from the inverted MPN index,
   * optionally enriching via getItem when only structured MPN corroboration is missing.
   */
  async evaluateSummaryForMatches({
    summary,
    index,
    activeOfferKeys,
    alreadyCombinedParts,
    routeKey,
    progress,
    canSpendCall
  }) {
    const rawMpns = new Set([
      ...extractAllRaw11DigitMpns(summary.title || ''),
      ...extractAllRaw11DigitMpns(summary.mpn || ''),
      ...((Array.isArray(summary.aspects) ? summary.aspects : []).flatMap(a => extractAllRaw11DigitMpns(a?.value || '')))
    ]);
    if (rawMpns.size === 0 || rawMpns.size > 2) return { promoted: [], rateLimited: false };
    if (STRONG_MULTIPACK_RE.test(summary.title || '') || isBundleTitle(summary.title || '')) {
      return { promoted: [], rateLimited: false };
    }

    const candidateTargets = new Set();
    for (const mpn of rawMpns) {
      const matchedSet = index.byLookupMpn.get(mpn);
      if (!matchedSet) continue;
      for (const targetPn of matchedSet) candidateTargets.add(targetPn);
    }
    if (candidateTargets.size === 0) return { promoted: [], rateLimited: false };

    const promoted = [];
    let detailFetchedThisItem = null;

    for (const targetPn of candidateTargets) {
      const targetEntry = index.byPart.get(targetPn);
      if (!targetEntry) continue;
      if (index.ebayParts.has(targetPn)) continue;
      // Preserve Phase 108 142 NEEDS_EVIDENCE items untouched unless an alternative listing appears.
      if (targetEntry.in_142_needs_evidence && targetEntry.blocked_item_ids.has(summary.item_id)) {
        continue;
      }

      const key = ebayOfferKey(summary.item_id, summary.marketplace, targetPn);
      if (activeOfferKeys.has(key)) continue;

      const classification = this.engine.classifyPart(targetPn, [{
        part_number: targetPn,
        description: targetEntry.part_name,
        category: targetEntry.category,
        models: targetEntry.models
      }]);
      classification.validatedGtins = targetEntry.validated_gtins;

      let candidateItem = {
        ...summary,
        verified_replacements: targetEntry.verified_replacements
      };
      let verdict = this.engine.evaluateOffer(candidateItem, targetPn, classification);

      // Enrich ONLY when NL shipping + affiliate URL passed and only identity corroboration (MPN/GTIN/aspect) is missing
      const needsDetailCorroboration = verdict.decision === 'REVIEW'
        && verdict.first_blocking_step === 'PRODUCT_IDENTITY_EVIDENCE_MISSING'
        && rawMpns.size === 1;

      if (needsDetailCorroboration) {
        let detail = detailFetchedThisItem || this.evidenceRegistry.get(summary.item_id);
        let marketplaceMismatch = false;
        if (detail && detail.marketplace
          && normalizeMarketplaceId(detail.marketplace) !== normalizeMarketplaceId(summary.marketplace)) {
          // Phase 109F — the stored evidence belongs to another marketplace. The
          // listing is global, so asking again under this marketplace returns the
          // same record: that was a getItem per summary per run without ever
          // activating anything. Reuse the knowledge instead of buying it again.
          marketplaceMismatch = true;
          detail = null;
        }
        if (detail) {
          progress.api_calls.get_item_reused += 1;
        } else if (marketplaceMismatch) {
          progress.api_calls.get_item_reused += 1;
          progress.api_calls.get_item_mismatch_skipped = (progress.api_calls.get_item_mismatch_skipped || 0) + 1;
        }

        const knownUnavailable = !detail && typeof this.evidenceRegistry.isUnavailable === 'function'
          ? this.evidenceRegistry.isUnavailable(summary.item_id)
          : null;
        if (knownUnavailable) {
          // The same dead listing as a previous run: reuse the negative evidence
          // instead of buying the same 404 again.
          progress.api_calls.get_item_reused += 1;
        } else if (!detail && !marketplaceMismatch) {
          const detailStopReason = typeof canSpendCall === 'function' ? canSpendCall() : true;
          if (detailStopReason !== true) {
            return {
              promoted,
              rateLimited: false,
              quotaStopped: true,
              stopReason: typeof detailStopReason === 'string' ? detailStopReason : 'QUOTA_SAFETY_MARGIN_REACHED'
            };
          }
          if (this.batchDelayMs > 0) await this.sleepFn(this.batchDelayMs);
          progress.api_calls.get_item += 1;
          const res = await this.apiClient.getItem(summary.item_id, { marketplace: summary.marketplace, fieldgroupsProduct: true });
          if (isRateLimitedError(res)) {
            return { promoted, rateLimited: true, rate_limit: res.rate_limit || null };
          }
          if (res.success && res.item) {
            detail = { ...res.item, marketplace: normalizeMarketplaceId(res.item.marketplace || summary.marketplace) };
            this.evidenceRegistry.record(summary.item_id, detail);
            detailFetchedThisItem = detail;
          } else {
            const failure = classifyGetItemFailure(res);
            if (typeof this.evidenceRegistry.recordUnavailable === 'function') {
              this.evidenceRegistry.recordUnavailable(summary.item_id, {
                reason: failure.code,
                marketplace: normalizeMarketplaceId(summary.marketplace),
                retryAfterMs: failure.retry_after_ms
              });
            }
          }
        }

        if (detail) {
          candidateItem = { ...candidateItem, item_detail: detail };
          verdict = this.engine.evaluateOffer(candidateItem, targetPn, classification);
        }
      }

      if (verdict.decision === 'ACCEPT' && verdict.offer) {
        if (summary.shipping_evidence?.browse_delivery?.confirmed === true) {
          this.shippingRegistry.record(summary.item_id, summary.marketplace, summary.shipping_evidence.browse_delivery);
        }
        const isFirstEver = !alreadyCombinedParts.has(targetPn);
        const offerRecord = {
          part_number: targetPn,
          marketplace: summary.marketplace,
          marketplaceId: summary.marketplace,
          ...verdict.offer
        };
        activeOfferKeys.add(key);
        index.ebayParts.add(targetPn);
        alreadyCombinedParts.add(targetPn);
        promoted.push({
          offer: offerRecord,
          isFirstEver,
          category: targetEntry.category || resolveCatalogCategory({ partName: targetEntry.part_name }),
          seller: summary.seller_name || 'UNKNOWN',
          routeKey,
          gsc_priority_models: Array.isArray(targetEntry.gsc_priority_models) ? targetEntry.gsc_priority_models : []
        });
      } else if (verdict.decision === 'REVIEW') {
        if (!progress.needs_evidence_candidates.some(n => n.part_number === targetPn && n.item_id === summary.item_id && n.marketplace === summary.marketplace)) {
          progress.needs_evidence_candidates.push({
            part_number: targetPn,
            marketplace: summary.marketplace,
            item_id: summary.item_id,
            first_blocking_step: verdict.first_blocking_step,
            reason_codes: verdict.reason_codes
          });
        }
      }
    }

    return { promoted, rateLimited: false };
  }

  /**
   * Records promoted offers and flushes them through the single durable store
   * write route (`flushAcceptedOffers`). Phase 109C: there is no direct
   * `saveEbayOfferStoreStreaming` call left here — an offer only enters
   * `progress.accepted_offers` after the store write actually succeeded and
   * rejected nothing.
   */
  recordPromotions(promotedList, progress, storeCampaignId, pendingStoreOffers = null, forceFlush = false) {
    const promoted = Array.isArray(promotedList) ? promotedList : [];
    const buffer = Array.isArray(pendingStoreOffers) ? pendingStoreOffers : [];
    if (promoted.length > 0) {
      buffer.push(...promoted.map(p => p.offer));
    }

    const hasOwnBuffer = Array.isArray(pendingStoreOffers);
    const shouldFlush = buffer.length > 0
      && (forceFlush || !hasOwnBuffer || buffer.length >= this.storeFlushEvery);
    if (shouldFlush) {
      // Durability gate: throws on a failed/rejected write, and only then are
      // the offers counted as accepted.
      this.flushAcceptedOffers(progress, buffer, storeCampaignId);
    }

    for (const p of promoted) {
      progress.accepted_offers.push({
        part_number: p.offer.part_number,
        marketplace: p.offer.marketplace,
        item_id: p.offer.item_id,
        match_type: p.offer.match_type,
        seller_name: p.seller,
        category: p.category,
        title: p.offer.title,
        affiliate_url: p.offer.affiliate_url,
        is_first_ever_purchase_link: p.isFirstEver,
        route: p.routeKey,
        gsc_priority_models: Array.isArray(p.gsc_priority_models) ? p.gsc_priority_models : []
      });
      progress.seller_stats[p.seller] = (progress.seller_stats[p.seller] || 0) + 1;
      progress.category_stats[p.category] = (progress.category_stats[p.category] || 0) + 1;
      const ry = progress.route_yields[p.routeKey] || { calls: 0, summaries: 0, exact_mpn_hits: 0, offers: 0, first_links: 0 };
      ry.offers += 1;
      if (p.isFirstEver) ry.first_links += 1;
      if (p.offer.match_type === 'EXACT_MPN' || p.offer.match_type === 'EXACT_PART_NUMBER_WITH_CORROBORATION') {
        ry.exact_mpn_hits += 1;
      }
      progress.route_yields[p.routeKey] = ry;
    }
  }

  /**
   * Executes quota-guarded multi-result sweeps + optional prioritized direct batch parts.
   */
  async run({ index, sweepTasks = null, directParts = [], gscDirectPartsMax = 0, runSweeps = true, recoveryOnly = false, runEvidenceRecovery = false, seedNeedsEvidence = [], maxShippingRecoveries = 0 } = {}) {
    const startedAt = Date.now();
    const preflight = this.apiClient.preflight();
    if (!preflight.ready) {
      return {
        phase: '109',
        batch_id: this.batchId,
        complete: false,
        stopped: 'EBAY_BROWSE_API_NOT_READY',
        exit_code: 2,
        preflight
      };
    }

    const startupRssMb = rssMb();
    const startupRssBytes = process.memoryUsage().rss;
    let peakRssMb = startupRssMb;
    let lastMemoryProbe = null;
    // Phase 109C: watch the whole Render container, not only this Node process.
    const checkMemoryGuard = () => {
      const probe = evaluateInstanceMemory({
        rssBytes: process.memoryUsage().rss,
        startupRssBytes,
        limitMb: this.memoryLimitMb,
        headroomMb: this.memoryHeadroomMb,
        memoryBudgetMb: this.memoryBudgetMb,
        maxExtraRssMb: this.maxExtraRssMb
      });
      lastMemoryProbe = probe;
      if (probe.node_rss_mb > peakRssMb) peakRssMb = probe.node_rss_mb;
      return probe.stop ? probe.reason : null;
    };

    const campaignId = String(this.apiClient.epnCampaignId || process.env.EBAY_EPN_CAMPAIGN_ID || '');
    const progress = this.loadProgress();
    progress.rate_limited = false;
    // Phase 109D: bring the preserved NEEDS_EVIDENCE pool of earlier phases
    // into this phase's own checkpoint. Resolutions are checkpointed, so a
    // resumed run never investigates the same candidate twice.
    if (runEvidenceRecovery) this.mergeSeedNeedsEvidence(progress, seedNeedsEvidence);

    const storeBeforeSummary = loadEbayStoreSummary(this.storePath, { includeRows: false });
    const activeOfferKeys = new Set(storeBeforeSummary.activeKeys);
    const alreadyCombinedParts = new Set(index.combinedParts);

    // Create/refresh checkpoint immediately BEFORE any API/quota call so interrupts are recoverable
    this.persist(progress);
    this.logger(`[phase109] startup batch=${this.batchId} rss=${startupRssMb}MiB (budget=${this.memoryBudgetMb}MiB, maxExtra=${this.maxExtraRssMb}MiB) targets=${index.stats.indexed_targets} store_active=${storeBeforeSummary.active}`);

    let initialRemaining = Infinity;
    if (!this.skipQuotaCheck && typeof this.apiClient.getRateLimitQuota === 'function') {
      progress.api_calls.quota_check += 1;
      const qBefore = await this.apiClient.getRateLimitQuota();
      progress.quota_before = qBefore;
      if (qBefore.blocked === true || qBefore.http_status === 429) {
        progress.rate_limited = true;
        progress.stopped = 'EBAY_QUOTA_EXHAUSTED';
        this.persist(progress);
        return this.buildReport(progress, storeBeforeSummary, { startedAt, exitCode: 3, startupRssMb, peakRssMb });
      }
      if (qBefore.search_quota && Number.isFinite(Number(qBefore.search_quota.remaining))) {
        initialRemaining = Number(qBefore.search_quota.remaining);
      }
      this.logger(`[phase109] quota_remaining=${initialRemaining} safety_margin=${this.safetyMarginCalls}`);
    }

    let callsSpentThisRun = 0;
    let stoppedReason = null;
    let exitCode = 0;
    const pendingStoreOffers = [];
    const flushPendingStoreOffers = () => this.flushAcceptedOffers(progress, pendingStoreOffers, campaignId);
    let partsSinceDurableCheckpoint = 0;
    // Store first, checkpoint second — the only order that keeps a checkpoint
    // from ever claiming an offer that is not on the persistent disk.
    const durableCheckpoint = () => {
      flushPendingStoreOffers();
      this.persist(progress);
      if (this.forceGc) forceGarbageCollection();
      partsSinceDurableCheckpoint = 0;
    };
    const maybeDurableCheckpoint = () => {
      partsSinceDurableCheckpoint += 1;
      if (partsSinceDurableCheckpoint >= this.checkpointEveryParts) durableCheckpoint();
    };

    // Baseline snapshots for per-run delta vs cumulative batch metrics
    const runBaseline = {
      acceptedBeforeCount: progress.accepted_offers.length,
      doneSweepsBefore: Object.values(progress.done_sweeps).filter(x => x?.status === 'DONE').length,
      skippedSweepsBefore: Object.values(progress.done_sweeps).filter(x => x?.status === 'SKIPPED_EXHAUSTED_PAGE').length,
      recoveredSweepsBefore: Object.values(progress.done_sweeps).filter(x => x?.recovered_from_errors === true).length,
      attemptedSweepsBefore: Object.values(progress.done_sweeps).filter(x => Number(x?.attempts) > 0).length,
      pendingSweepsBefore: Object.values(progress.done_sweeps).filter(x => !isDefinitiveSweepCompletion(x)).length,
      doneDirectBefore: progress.done_direct_parts.length,
      needsEvidenceBefore: progress.needs_evidence_candidates.length,
      apiCallsBefore: {
        quota_check: progress.api_calls.quota_check || 0,
        sweep_searches: progress.api_calls.sweep_searches || 0,
        direct_searches: progress.api_calls.direct_searches || 0,
        get_item: progress.api_calls.get_item || 0,
        get_item_reused: progress.api_calls.get_item_reused || 0
      }
    };

    const getCallStopReason = () => {
      if (Number.isFinite(initialRemaining) && (initialRemaining - callsSpentThisRun) <= this.safetyMarginCalls) {
        return 'QUOTA_SAFETY_MARGIN_REACHED';
      }
      if (callsSpentThisRun >= this.maxApiCallsThisRun) {
        return 'CALL_BUDGET_REACHED';
      }
      return null;
    };
    const totalBrowseSpent = () => callsSpentThisRun;

    if (Number.isFinite(initialRemaining) && initialRemaining <= this.safetyMarginCalls) {
      progress.stopped = 'QUOTA_SAFETY_MARGIN_REACHED';
      this.persist(progress);
      return this.buildReport(progress, storeBeforeSummary, {
        startedAt, exitCode: 3, callsSpentThisRun, initialRemaining, startupRssMb, peakRssMb, runBaseline, index
      });
    }

    const doneDirectSet = new Set(progress.done_direct_parts);
    const allSweepTasks = sweepTasks || this.buildDefaultSweepTasks();
    // Phase 109B.1 — mere presence in `done_sweeps` no longer counts as
    // finished: only a DONE page or a page proven exhausted by a shallower one
    // is definitive. ERROR/INVALID entries stay recoverable, and a task that
    // exhausted its bounded transient retries is skipped in-run but remains
    // unfinished (a valid replacement page resets it).
    const isFinishedForRun = task => {
      const entry = progress.done_sweeps[task.id];
      if (isDefinitiveSweepCompletion(entry)) return true;
      if (isRetryExhausted(entry)) return true;
      if (entry && ['INVALID_REQUEST', 'INVALID_PAGINATION', 'AUTH_FAILED', 'QUOTA_BLOCKED'].includes(entry.status)) return true;
      return false;
    };

    // Phase 109C: recover checkpoint offers that never reached the persistent
    // store before a restart, using the existing evidence + safety checks.
    if (progress.accepted_offers.length > 0 || progress.pending_recovery_offers.length > 0) {
      const recovery = await this.recoverCheckpointAcceptedOffers({
        index,
        progress,
        storeActiveKeys: activeOfferKeys,
        campaignId,
        pendingStoreOffers,
        canSpendCall: () => {
          const reason = getCallStopReason();
          if (reason) return reason;
          callsSpentThisRun += 1;
          return true;
        },
        checkMemory: checkMemoryGuard
      });
      // Store first, checkpoint second — also during recovery.
      flushPendingStoreOffers();
      // Re-sync the in-memory finished set with the checkpoint that recovery just
      // reopened; a stale set would otherwise skip (and re-mark DONE) a part that
      // must be investigated again.
      doneDirectSet.clear();
      for (const partNumber of progress.done_direct_parts) {
        const pn = norm(partNumber);
        if (pn) doneDirectSet.add(pn);
      }
      this.persist(progress);
      this.logger(`[phase109] recovery attempted=${recovery.attempted} recovered=${recovery.recovered} needs_evidence=${recovery.needs_evidence} deferred=${recovery.deferred} reopened=${recovery.reopened_parts.length}`);
      if (recovery.rate_limited) {
        progress.stopped = 'EBAY_RATE_LIMITED';
        progress.complete = false;
        return this.buildReport(progress, storeBeforeSummary, {
          startedAt, exitCode: 3, callsSpentThisRun, initialRemaining, startupRssMb, peakRssMb, runBaseline, index, memoryProbe: lastMemoryProbe
        });
      }
      if (recoveryOnly) {
        progress.stopped = 'RECOVERY_ONLY';
        progress.complete = false;
        this.persist(progress);
        return this.buildReport(progress, storeBeforeSummary, {
          startedAt, exitCode: 0, callsSpentThisRun, initialRemaining, startupRssMb, peakRssMb, runBaseline, index, memoryProbe: lastMemoryProbe
        });
      }
    } else if (recoveryOnly) {
      progress.stopped = 'RECOVERY_ONLY';
      progress.complete = false;
      progress.recovery = { ran_at: new Date().toISOString(), attempted: 0, recovered: 0, needs_evidence: 0, deferred: 0 };
      this.persist(progress);
      return this.buildReport(progress, storeBeforeSummary, {
        startedAt, exitCode: 0, callsSpentThisRun, initialRemaining, startupRssMb, peakRssMb, runBaseline, index, memoryProbe: lastMemoryProbe
      });
    }

    // Phase 109E.1 — select the GSC range AFTER the checkpoint is loaded, so a
    // resumed run selects the NEXT unresearched parts instead of the same first
    // 100 from the compact index. Parts that are done in this checkpoint or
    // already buyable are excluded before truncation.
    let gscDirectParts = [];
    if (gscDirectPartsMax > 0) {
      const activeParts = index?.ebayParts instanceof Set ? index.ebayParts : new Set(index?.ebayParts || []);
      const selection = this.buildPhase109EDirectParts(index, {
        maxParts: gscDirectPartsMax,
        excludeParts: new Set([...progress.done_direct_parts.map(norm), ...activeParts])
      });
      gscDirectParts = selection.parts;
      progress.gsc_direct_plan = {
        selected_total: selection.selected_total,
        total_eligible: selection.total_eligible,
        already_completed: progress.done_direct_parts.length,
        excluded_active_parts: activeParts.size,
        selected_parts: gscDirectParts.map(part => part.part_number),
        selection_rule: 'EXCLUDES_CHECKPOINT_DONE_AND_ACTIVE_BUY_LINKS'
      };
      this.logger(`[phase109] gsc_direct eligible=${selection.total_eligible} selected=${selection.selected_total} already_done=${progress.done_direct_parts.length}`);
      this.persist(progress);
    }

    try {
      // --- Stage 0: Phase 109E GSC-priority range -------------------------
      // Runs BEFORE the sweep plan, so a full sweep backlog can never starve the
      // GSC range. Every call still passes the shared --max-calls cap, the eBay
      // quota safety margin and the memory guard.
      let directThisRun = 0;
      if (gscDirectParts.length > 0) {
        await runDirectPartsList.call(this, gscDirectParts);
        flushPendingStoreOffers();
        this.persist(progress);
        this.logger(`[phase109] gsc_direct done=${directThisRun} calls=${callsSpentThisRun} stopped=${stoppedReason || 'none'}`);
      }

      // --- Stage 1: Multi-result inverted-index sweeps ---
      let sweepsRun = 0;
      // Keep a bounded part of the total sweep budget for alternative-listing
      // evidence searches; the total search count never exceeds --max-sweeps.
      const evidenceSearchReserve = runEvidenceRecovery
        ? Math.min(this.maxEvidenceSearches, Number.isFinite(this.maxSweeps) ? this.maxSweeps : this.maxEvidenceSearches)
        : 0;
      const sweepSearchLimit = Number.isFinite(this.maxSweeps) ? Math.max(0, this.maxSweeps - evidenceSearchReserve) : Infinity;
      if (runSweeps) {
        const pendingSweeps = allSweepTasks.filter(t => !isFinishedForRun(t));
        while (pendingSweeps.length > 0 && sweepsRun < sweepSearchLimit) {
          const sweepMemStop = checkMemoryGuard();
          if (sweepMemStop) { stoppedReason = sweepMemStop; exitCode = 4; break; }
          if ((Date.now() - startedAt) > this.timeBudgetMs) { stoppedReason = 'TIME_BUDGET'; break; }
          const callLimitStop = getCallStopReason();
          if (callLimitStop) { stoppedReason = callLimitStop; break; }

          const task = this.pickNextSweepTask(pendingSweeps, progress.route_yields);
          if (!task) break;
          sweepsRun += 1;

          const reqLimit = task.limit || 50;
          const reqOffset = Number(task.offset || 0);

          // Phase 109B.1 — validate before a Browse call is spent. An offset
          // that is not a multiple of the limit can only ever return HTTP 400,
          // so it is recorded with the real reason and never sent.
          const paginationCheck = validateBrowsePagination({ offset: reqOffset, limit: reqLimit });
          if (!paginationCheck.valid) {
            const previous = progress.done_sweeps[task.id];
            const state = nextSweepAttemptState({
              previous,
              failure: {
                category: SWEEP_FAILURE_CATEGORIES.INVALID_PAGINATION,
                retryable: false,
                code: paginationCheck.code,
                message: paginationCheck.reason,
                http_status: null
              },
              maxAttempts: this.maxSweepAttempts
            });
            progress.done_sweeps[task.id] = {
              ...state,
              marketplace: task.marketplace,
              seller: task.seller,
              query: task.query,
              offset: reqOffset,
              limit: reqLimit,
              rejected_before_send: true,
              error_history: appendSweepFailureHistory(previous?.error_history, state)
            };
            this.logger(`[phase109] sweep=${task.id} BLOCKED_INVALID_PAGINATION ${paginationCheck.reason}`);
            durableCheckpoint();
            continue;
          }

          progress.api_calls.sweep_searches += 1;
          callsSpentThisRun += 1;
          const ry = progress.route_yields[task.route] || { calls: 0, summaries: 0, exact_mpn_hits: 0, offers: 0, first_links: 0 };
          ry.calls += 1;
          progress.route_yields[task.route] = ry;

          const res = await this.apiClient.searchSweep({
            query: task.query,
            marketplace: task.marketplace,
            seller: task.seller,
            limit: reqLimit,
            offset: reqOffset
          });

          if (isRateLimitedError(res)) {
            progress.rate_limited = true;
            progress.rate_limited_at = new Date().toISOString();
            stoppedReason = 'EBAY_RATE_LIMITED';
            exitCode = 3;
            break;
          }
          if (!res.success) {
            const previous = progress.done_sweeps[task.id];
            const failure = classifySweepFailure(res);
            const state = nextSweepAttemptState({ previous, failure, maxAttempts: this.maxSweepAttempts });
            progress.done_sweeps[task.id] = {
              ...state,
              marketplace: task.marketplace,
              seller: task.seller,
              query: task.query,
              offset: reqOffset,
              limit: reqLimit,
              ...(Array.isArray(res.ebay_errors) && res.ebay_errors.length > 0 ? { ebay_errors: res.ebay_errors } : {}),
              ...(failure.category === SWEEP_FAILURE_CATEGORIES.INVALID_REQUEST ? { pagination_migration_required: true } : {}),
              error_history: appendSweepFailureHistory(previous?.error_history, state)
            };
            this.logger(`[phase109] sweep=${task.id} FAILED ${state.status} category=${state.category} http=${state.http_status ?? 'n/a'} code=${state.error_code ?? 'n/a'} attempts=${state.attempts}`);
            // Only a temporary failure is retried, and only up to the bounded
            // attempt count. Invalid requests/quota never burn another call.
            if (state.retryable) pendingSweeps.push(task);
            durableCheckpoint();
            continue;
          }

          // Phase 109B.1 — only explicitly reported numbers count. `res.total`
          // is null/undefined when eBay does not report it (and `Number(null)`
          // would be 0, which used to fake an exhausted page).
          const rawReported = readReportedCount(res.raw_count);
          const summariesLength = Array.isArray(res.summaries) ? res.summaries.length : 0;
          const rawCount = rawReported !== null ? rawReported : summariesLength;
          const totalAvailable = readReportedCount(res.total);
          const pageExhausted = rawCount < reqLimit || (totalAvailable !== null && (reqOffset + rawCount) >= totalAvailable);

          ry.summaries += res.summaries.length;
          const batchPromoted = [];
          for (const summary of res.summaries) {
            const ev = await this.evaluateSummaryForMatches({
              summary,
              index,
              activeOfferKeys,
              alreadyCombinedParts,
              routeKey: task.route,
              progress,
              canSpendCall: () => {
                const reason = getCallStopReason();
                if (reason) return reason;
                callsSpentThisRun += 1;
                return true;
              }
            });
            if (ev.promoted.length > 0) batchPromoted.push(...ev.promoted);
            if (ev.rateLimited) {
              this.recordPromotions(batchPromoted, progress, campaignId, pendingStoreOffers, true);
              progress.rate_limited = true;
              progress.rate_limited_at = new Date().toISOString();
              stoppedReason = 'EBAY_RATE_LIMITED';
              exitCode = 3;
              break;
            }
            if (ev.quotaStopped) {
              this.recordPromotions(batchPromoted, progress, campaignId, pendingStoreOffers, true);
              stoppedReason = ev.stopReason || getCallStopReason() || 'QUOTA_SAFETY_MARGIN_REACHED';
              break;
            }
          }
          if (stoppedReason) {
            flushPendingStoreOffers();
            this.persist(progress);
            break;
          }
          this.recordPromotions(batchPromoted, progress, campaignId, pendingStoreOffers, false);
          const previousEntry = progress.done_sweeps[task.id];
          const previousAttempts = Math.max(0, Number(previousEntry?.attempts) || 0);
          progress.done_sweeps[task.id] = {
            status: 'DONE',
            marketplace: task.marketplace,
            seller: task.seller,
            query: task.query,
            offset: reqOffset,
            limit: reqLimit,
            raw_count: rawCount,
            total: totalAvailable,
            summaries: res.summaries.length,
            promoted: batchPromoted.length,
            attempts: previousAttempts,
            ...(previousAttempts > 0 ? {
              recovered_from_errors: true,
              previous_error: {
                status: previousEntry.status || null,
                error: previousEntry.error || null,
                error_code: previousEntry.error_code || null,
                error_message: previousEntry.error_message || null,
                http_status: previousEntry.http_status ?? null,
                at: previousEntry.at || null
              },
              // Reuse the recorded history instead of appending the same
              // failure a second time when the retry succeeds.
              error_history: (Array.isArray(previousEntry?.error_history) && previousEntry.error_history.length > 0)
                ? previousEntry.error_history
                : appendSweepFailureHistory([], previousEntry)
            } : {}),
            at: new Date().toISOString()
          };
          if (pageExhausted && task.pagination_group) {
            for (let i = pendingSweeps.length - 1; i >= 0; i--) {
              const rem = pendingSweeps[i];
              if (rem.pagination_group === task.pagination_group && Number(rem.offset || 0) > reqOffset) {
                progress.done_sweeps[rem.id] = {
                  status: 'SKIPPED_EXHAUSTED_PAGE',
                  reason: 'END_OF_RESULTS',
                  parent_task: task.id,
                  marketplace: rem.marketplace || task.marketplace,
                  seller: rem.seller || task.seller,
                  query: rem.query || task.query,
                  offset: Number(rem.offset || 0),
                  limit: Number(rem.limit || 50),
                  at: new Date().toISOString()
                };
                pendingSweeps.splice(i, 1);
              }
            }
          }
          maybeDurableCheckpoint();
          const curRss = rssMb();
          peakRssMb = Math.max(peakRssMb, curRss);
          this.logger(`[phase109] sweep=${task.id} summaries=${res.summaries.length} promoted=${batchPromoted.length} calls=${callsSpentThisRun} rss=${curRss}MiB (+${curRss - startupRssMb}MiB)`);
        }
        flushPendingStoreOffers();
      }

      // --- Stage 2: Direct resumable high-yield batches (single query first across EBAY_NL & EBAY_DE) ---
      // Phase 109E.1 — one implementation serves the GSC stage above and this
      // stage. A function declaration is hoisted inside this block, so the GSC
      // stage can call it before its textual position.
      async function runDirectPartsList(parts) {
      for (const partEntry of parts) {
        if (stoppedReason) break;
        const pn = norm(partEntry?.part_number);
        if (!pn || doneDirectSet.has(pn)) continue;
        if (index.ebayParts.has(pn)) {
          doneDirectSet.add(pn);
          progress.done_direct_parts = [...doneDirectSet];
          continue;
        }

        const directMemStop = checkMemoryGuard();
        if (directMemStop) { stoppedReason = directMemStop; exitCode = 4; break; }
        if ((Date.now() - startedAt) > this.timeBudgetMs) { stoppedReason = 'TIME_BUDGET'; break; }
        const callLimitStop = getCallStopReason();
        if (callLimitStop) { stoppedReason = callLimitStop; break; }

        const directRouteKey = partEntry.gsc_priority_model ? 'DIRECT_GSC_PRIORITY' : 'DIRECT_REPAIR_OEM';
        const ry = progress.route_yields[directRouteKey] || { calls: 0, summaries: 0, exact_mpn_hits: 0, offers: 0, first_links: 0 };
        let unfinishedDirect = false;

        for (const mkt of ['EBAY_NL', 'EBAY_DE']) {
          const mktStop = getCallStopReason();
          if (mktStop) {
            stoppedReason = mktStop;
            unfinishedDirect = true;
            break;
          }
          callsSpentThisRun += 1;
          progress.api_calls.direct_searches += 1;
          ry.calls += 1;
          progress.route_yields[directRouteKey] = ry;

          const formatted = formatPart(pn);
          const res = await this.apiClient.searchSweep({
            query: `STIHL ${formatted}`,
            marketplace: mkt,
            seller: 'ALL',
            limit: 20
          });
          if (isRateLimitedError(res)) {
            progress.rate_limited = true;
            progress.rate_limited_at = new Date().toISOString();
            stoppedReason = 'EBAY_RATE_LIMITED';
            exitCode = 3;
            unfinishedDirect = true;
            break;
          }
          if (!res.success) continue;
          ry.summaries += res.summaries.length;

          const batchPromoted = [];
          let promotionsRecorded = false;
          for (const summary of res.summaries) {
            const ev = await this.evaluateSummaryForMatches({
              summary,
              index,
              activeOfferKeys,
              alreadyCombinedParts,
              routeKey: directRouteKey,
              progress,
              canSpendCall: () => {
                const reason = getCallStopReason();
                if (reason) return reason;
                callsSpentThisRun += 1;
                return true;
              }
            });
            if (ev.promoted.length > 0) batchPromoted.push(...ev.promoted);
            if (ev.rateLimited) {
              this.recordPromotions(batchPromoted, progress, campaignId, pendingStoreOffers, true);
              promotionsRecorded = true;
              progress.rate_limited = true;
              progress.rate_limited_at = new Date().toISOString();
              stoppedReason = 'EBAY_RATE_LIMITED';
              exitCode = 3;
              unfinishedDirect = true;
              break;
            }
            if (ev.quotaStopped) {
              this.recordPromotions(batchPromoted, progress, campaignId, pendingStoreOffers, true);
              promotionsRecorded = true;
              stoppedReason = ev.stopReason || getCallStopReason() || 'QUOTA_SAFETY_MARGIN_REACHED';
              unfinishedDirect = true;
              break;
            }
          }
          // Never record the same promotions twice after a stop inside the loop.
          if (!promotionsRecorded) {
            this.recordPromotions(batchPromoted, progress, campaignId, pendingStoreOffers, false);
          }
          if (unfinishedDirect) break;
        }

        if (!unfinishedDirect) {
          doneDirectSet.add(pn);
          progress.done_direct_parts = [...doneDirectSet];
          directThisRun += 1;
        }
        maybeDurableCheckpoint();
        if (directThisRun > 0 && (directThisRun % 10 === 0 || directThisRun === parts.length)) {
          const curRss = rssMb();
          peakRssMb = Math.max(peakRssMb, curRss);
          this.logger(`[phase109] direct=${doneDirectSet.size}/${parts.length} offers=${progress.accepted_offers.length} calls=${callsSpentThisRun} rss=${curRss}MiB (+${curRss - startupRssMb}MiB)`);
        }
      }
      }

      if (directParts.length > 0) {
        await runDirectPartsList.call(this, directParts);
        flushPendingStoreOffers();
      }

      // --- Stage 3: Phase 109D/109E automatic evidence recovery for NEEDS_EVIDENCE ---
      // Runs even after a call-budget stop, because reusing the evidence
      // registry is free; every real Browse call is guarded by canSpendCall.
      if (runEvidenceRecovery && progress.rate_limited !== true && stoppedReason !== 'EBAY_RATE_LIMITED') {
        const remainingSweeps = Number.isFinite(this.maxSweeps)
          ? Math.max(0, this.maxSweeps - sweepsRun)
          : this.maxEvidenceSearches;
        const evidence = await this.recoverNeedsEvidenceCandidates({
          index,
          progress,
          activeOfferKeys,
          alreadyCombinedParts,
          campaignId,
          pendingStoreOffers,
          canSpendCall: () => {
            const reason = getCallStopReason();
            if (reason) return reason;
            callsSpentThisRun += 1;
            return true;
          },
          checkMemory: checkMemoryGuard,
          maxAlternativeSearches: Math.min(this.maxEvidenceSearches, remainingSweeps),
          maxShippingRecoveries: Number.isFinite(Number(maxShippingRecoveries))
            ? Math.max(0, Number(maxShippingRecoveries))
            : 0
        });
        this.logger(`[phase109] evidence candidates=${evidence.candidates} attempted=${evidence.attempted} reused=${evidence.evidence_reused} fetched=${evidence.detail_fetched} unavailable_cached=${evidence.detail_unavailable_cached} activated=${evidence.activated} rejected=${evidence.rejected} needs_evidence=${evidence.needs_evidence} alternate_searches=${evidence.alternative_searches} searches_skipped=${evidence.alternative_searches_skipped} browse_calls_saved=${evidence.browse_calls_saved}`);
        if (evidence.rate_limited) {
          stoppedReason = 'EBAY_RATE_LIMITED';
          exitCode = 3;
        } else if (evidence.stopped_reason && !stoppedReason) {
          stoppedReason = evidence.stopped_reason;
          exitCode = 0;
        }
        durableCheckpoint();
      }
    } finally {
      flushPendingStoreOffers();
    }

    if (!this.skipQuotaCheck && !stoppedReason && typeof this.apiClient.getRateLimitQuota === 'function') {
      progress.quota_after = await this.apiClient.getRateLimitQuota();
    }
    const sweepsAllDone = !runSweeps || allSweepTasks.every(t => isDefinitiveSweepCompletion(progress.done_sweeps[t.id]));
    progress.pending_sweeps = runSweeps
      ? allSweepTasks.filter(t => !isDefinitiveSweepCompletion(progress.done_sweeps[t.id])).map(t => t.id)
      : [];
    // Phase 109E.1 — the batch is only complete when the selected GSC range is
    // done AND no eligible GSC part is left for a next run.
    const gscBacklog = Number(progress.gsc_direct_plan?.total_eligible || 0)
      > Number(progress.gsc_direct_plan?.selected_total || 0);
    const directAllDone = directParts.every(p => {
      const pn = norm(p?.part_number);
      return !pn || doneDirectSet.has(pn);
    })
      && gscDirectParts.every(p => doneDirectSet.has(norm(p?.part_number)))
      && !gscBacklog;
    progress.stopped = stoppedReason;
    progress.complete = sweepsAllDone && directAllDone && !stoppedReason;
    this.persist(progress);

    return this.buildReport(progress, storeBeforeSummary, {
      startedAt,
      exitCode,
      startupRssMb,
      peakRssMb: Math.max(peakRssMb, rssMb()),
      callsSpentThisRun: totalBrowseSpent(),
      initialRemaining,
      runBaseline,
      index,
      memoryProbe: lastMemoryProbe
    });
  }

  buildReport(progress, storeBeforeSummary, meta = {}) {
    const storeAfterSummary = loadEbayStoreSummary(this.storePath, { includeRows: false });
    const totalCalls = (progress.api_calls.sweep_searches || 0)
      + (progress.api_calls.direct_searches || 0)
      + (progress.api_calls.get_item || 0);
    const firstLinks = progress.accepted_offers.filter(o => o.is_first_ever_purchase_link).length;
    const newNl = progress.accepted_offers.filter(o => o.marketplace === 'EBAY_NL').length;
    const newDe = progress.accepted_offers.filter(o => o.marketplace === 'EBAY_DE').length;
    const exactMpnHits = progress.accepted_offers.filter(o => o.match_type === 'EXACT_MPN' || o.match_type === 'EXACT_PART_NUMBER_WITH_CORROBORATION').length;
    const startupRss = meta.startupRssMb ?? rssMb();
    const peakRss = meta.peakRssMb ?? rssMb();
    const sweepsDoneTotal = Object.values(progress.done_sweeps).filter(x => x.status === 'DONE').length;
    const sweepsSkippedTotal = Object.values(progress.done_sweeps).filter(x => x.status === 'SKIPPED_EXHAUSTED_PAGE').length;
    const sweepsRecoveredTotal = Object.values(progress.done_sweeps).filter(x => x?.recovered_from_errors === true).length;
    const sweepsErrorTotal = Object.values(progress.done_sweeps).filter(x => x && !isDefinitiveSweepCompletion(x) && Number(x.attempts) > 0).length;
    // Phase 109D — report the real persistent Amazon ∪ eBay coverage, not the
    // in-memory index that was built when the run started. The latter went
    // stale and reported 5.538 where the definitive reconciliation proved
    // 5.654.
    const persistentCoverage = measurePersistentCombinedBuyable({
      storePath: this.storePath,
      amazonParts: meta.index?.amazonParts || null,
      compactIndexPath: this.compactIndexPath
    });
    const combinedAfter = persistentCoverage.combined_buyable_after_run;
    const distanceTo4000 = Math.max(0, 4000 - combinedAfter);
    const needsEvidenceResolutions = progress.needs_evidence_resolutions && typeof progress.needs_evidence_resolutions === 'object'
      ? Object.values(progress.needs_evidence_resolutions)
      : [];
    const needsEvidenceRemaining = (progress.needs_evidence_candidates || []).filter(candidate => {
      const resolution = progress.needs_evidence_resolutions?.[this.needsEvidenceKey(candidate)];
      return !resolution || resolution.status === 'NEEDS_EVIDENCE';
    }).length;
    const needsEvidenceActivatedTotal = needsEvidenceResolutions.filter(r => r?.status === 'ACTIVE').length;
    const needsEvidenceRejectedTotal = needsEvidenceResolutions.filter(r => r?.status === 'REJECTED').length;
    const needsEvidenceCoveredTotal = needsEvidenceResolutions.filter(r => r?.status === 'COVERED_BY_AMAZON' || r?.status === 'COVERED_BY_EXISTING_ACTIVE').length;

    const baseline = meta.runBaseline || {
      acceptedBeforeCount: 0,
      doneSweepsBefore: sweepsDoneTotal,
      skippedSweepsBefore: sweepsSkippedTotal,
      doneDirectBefore: progress.done_direct_parts.length,
      needsEvidenceBefore: progress.needs_evidence_candidates.length,
      apiCallsBefore: {
        quota_check: 0,
        sweep_searches: progress.api_calls.sweep_searches || 0,
        direct_searches: progress.api_calls.direct_searches || 0,
        get_item: progress.api_calls.get_item || 0,
        get_item_reused: progress.api_calls.get_item_reused || 0
      }
    };

    const runOffers = progress.accepted_offers.slice(baseline.acceptedBeforeCount);
    const runFirstLinks = runOffers.filter(o => o.is_first_ever_purchase_link).length;
    const runNl = runOffers.filter(o => o.marketplace === 'EBAY_NL').length;
    const runDe = runOffers.filter(o => o.marketplace === 'EBAY_DE').length;
    const runExactMpnHits = runOffers.filter(o => o.match_type === 'EXACT_MPN' || o.match_type === 'EXACT_PART_NUMBER_WITH_CORROBORATION').length;
    const runApiCalls = {
      quota_check: (progress.api_calls.quota_check || 0) - baseline.apiCallsBefore.quota_check,
      sweep_searches: (progress.api_calls.sweep_searches || 0) - baseline.apiCallsBefore.sweep_searches,
      direct_searches: (progress.api_calls.direct_searches || 0) - baseline.apiCallsBefore.direct_searches,
      get_item: (progress.api_calls.get_item || 0) - baseline.apiCallsBefore.get_item,
      get_item_reused: (progress.api_calls.get_item_reused || 0) - baseline.apiCallsBefore.get_item_reused
    };
    const runBrowseCalls = runApiCalls.sweep_searches + runApiCalls.direct_searches + runApiCalls.get_item;
    const runSellerStats = {};
    const runCategoryStats = {};
    const runGscModels = {};
    const cumulativeGscModels = {};
    for (const o of progress.accepted_offers) {
      for (const model of (Array.isArray(o.gsc_priority_models) ? o.gsc_priority_models : [])) {
        cumulativeGscModels[model] = (cumulativeGscModels[model] || 0) + 1;
      }
    }
    for (const o of runOffers) {
      const s = o.seller_name || 'UNKNOWN';
      const c = o.category || 'uncategorized';
      runSellerStats[s] = (runSellerStats[s] || 0) + 1;
      runCategoryStats[c] = (runCategoryStats[c] || 0) + 1;
      for (const model of (Array.isArray(o.gsc_priority_models) ? o.gsc_priority_models : [])) {
        runGscModels[model] = (runGscModels[model] || 0) + 1;
      }
    }

    const cumulativeMetrics = {
      new_active_offers: progress.accepted_offers.length,
      new_active_ebay_nl: newNl,
      new_active_ebay_de: newDe,
      new_first_buy_links: firstLinks,
      new_offers_on_already_buyable: progress.accepted_offers.length - firstLinks,
      exact_mpn_hits: exactMpnHits,
      api_calls: progress.api_calls,
      total_browse_calls: totalCalls,
      api_calls_per_first_link: firstLinks > 0 ? Number((totalCalls / firstLinks).toFixed(2)) : null,
      first_buy_links_per_100_calls: totalCalls > 0 ? Number(((firstLinks * 100) / totalCalls).toFixed(2)) : 0,
      sweeps_completed: sweepsDoneTotal,
      sweeps_skipped_exhausted: sweepsSkippedTotal,
      sweeps_recovered_from_error: sweepsRecoveredTotal,
      sweeps_error_total: sweepsErrorTotal,
      sweeps_pending: Array.isArray(progress.pending_sweeps) ? progress.pending_sweeps.length : 0,
      direct_parts_completed: progress.done_direct_parts.length,
      needs_evidence_discovered: progress.needs_evidence_candidates.length,
      needs_evidence_activated: needsEvidenceActivatedTotal,
      needs_evidence_rejected: needsEvidenceRejectedTotal,
      needs_evidence_remaining: needsEvidenceRemaining,
      needs_evidence_covered: needsEvidenceCoveredTotal,
      gsc_priority_models_covered: cumulativeGscModels,
      combined_buyable_after_run: combinedAfter,
      combined_buyable_amazon_parts: persistentCoverage.amazon_active_parts,
      combined_buyable_ebay_parts: persistentCoverage.ebay_active_parts,
      combined_buyable_source: 'PERSISTENT_AMAZON_UNION_EBAY_STORE',
      distance_to_4000: distanceTo4000,
      startup_rss_mb: startupRss,
      peak_rss_mb: peakRss,
      extra_rss_mb: Math.max(0, peakRss - startupRss),
      duration_ms: Date.now() - (meta.startedAt || Date.now())
    };

    const runMetrics = {
      scope: 'THIS_RUN_ONLY',
      new_active_offers: runOffers.length,
      new_active_ebay_nl: runNl,
      new_active_ebay_de: runDe,
      new_first_buy_links: runFirstLinks,
      new_offers_on_already_buyable: runOffers.length - runFirstLinks,
      exact_mpn_hits: runExactMpnHits,
      api_calls: runApiCalls,
      total_browse_calls: runBrowseCalls,
      api_calls_per_first_link: runFirstLinks > 0 ? Number((runBrowseCalls / runFirstLinks).toFixed(2)) : null,
      first_buy_links_per_100_calls: runBrowseCalls > 0 ? Number(((runFirstLinks * 100) / runBrowseCalls).toFixed(2)) : 0,
      sweeps_completed: sweepsDoneTotal - baseline.doneSweepsBefore,
      sweeps_skipped_exhausted: sweepsSkippedTotal - baseline.skippedSweepsBefore,
      sweeps_recovered_from_error: sweepsRecoveredTotal - (Number(baseline.recoveredSweepsBefore) || 0),
      sweeps_pending: Array.isArray(progress.pending_sweeps) ? progress.pending_sweeps.length : 0,
      direct_parts_completed: progress.done_direct_parts.length - baseline.doneDirectBefore,
      needs_evidence_discovered: progress.needs_evidence_candidates.length - baseline.needsEvidenceBefore,
      needs_evidence_activated: progress.evidence_recovery?.activated || 0,
      needs_evidence_rejected: progress.evidence_recovery?.rejected || 0,
      needs_evidence_remaining: needsEvidenceRemaining,
      needs_evidence_covered: (progress.evidence_recovery?.covered_by_amazon || 0) + (progress.evidence_recovery?.covered_by_existing_active || 0),
      // Phase 109F — the evidence work is reported separately from discovery, so
      // "no new link" can never hide where the calls went.
      shipping_searches: progress.evidence_recovery?.shipping_searches || 0,
      shipping_recovered: progress.evidence_recovery?.shipping_recovered || 0,
      get_item_calls: (progress.api_calls.get_item || 0) - (Number(baseline?.apiCallsBefore?.get_item) || 0),
      get_item_reused: (progress.api_calls.get_item_reused || 0) - (Number(baseline?.apiCallsBefore?.get_item_reused) || 0),
      get_item_wasteful_repeats: progress.get_item_diagnosis?.wasteful_repeats || 0,
      activations_by_seller: runSellerStats,
      activations_by_category: runCategoryStats,
      gsc_priority_models_with_new_coverage: runGscModels,
      combined_buyable_after_run: combinedAfter,
      distance_to_4000: distanceTo4000,
      startup_rss_mb: startupRss,
      peak_rss_mb: peakRss,
      extra_rss_mb: Math.max(0, peakRss - startupRss),
      duration_ms: Date.now() - (meta.startedAt || Date.now())
    };

    const report = {
      phase: '109',
      batch_id: this.batchId,
      generated_at: new Date().toISOString(),
      complete: Boolean(progress.complete),
      stopped: progress.stopped || null,
      exit_code: meta.exitCode || 0,
      dry_run: this.dryRun,
      safety_margin_calls: this.safetyMarginCalls,
      store: {
        path: this.storePath,
        active_before: storeBeforeSummary.active,
        active_after: storeAfterSummary.active,
        active_nl_after: storeAfterSummary.nl,
        active_de_after: storeAfterSummary.de
      },
      metrics: cumulativeMetrics,
      cumulative_metrics: { scope: 'CUMULATIVE_BATCH', ...cumulativeMetrics },
      run_metrics: runMetrics,
      activations_by_seller: progress.seller_stats,
      activations_by_category: progress.category_stats,
      route_yields: progress.route_yields,
      get_item_diagnosis: progress.get_item_diagnosis || null,
      pending_sweeps: Array.isArray(progress.pending_sweeps) ? progress.pending_sweeps : [],
      gsc_direct_plan: progress.gsc_direct_plan || null,
      quota_before: progress.quota_before || null,
      quota_after: progress.quota_after || null,
      rate_limited: Boolean(progress.rate_limited),
      rate_limited_at: progress.rate_limited_at || null,
      recovery: progress.recovery || null,
      evidence_recovery: progress.evidence_recovery || null,
      needs_evidence_resolutions: progress.needs_evidence_resolutions || {},
      pending_recovery_offers: Array.isArray(progress.pending_recovery_offers) ? progress.pending_recovery_offers.length : 0,
      store_durability: progress.store_durability || null,
      memory_guard: meta.memoryProbe || null,
      accepted_offers: progress.accepted_offers
    };

    writeJsonAtomic(this.resultFile, report, 2);
    return report;
  }
}
