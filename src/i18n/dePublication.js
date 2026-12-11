/**
 * src/i18n/dePublication.js
 *
 * Phase DE-1 — Publication gate for the German pilot.
 *
 * The pilot set is deliberately explicit: only models whose canonical record
 * exists, whose parts catalog is documented and whose offers are already
 * adjudicated are published on /de/. Everything else routes to the Dutch page
 * so no thin or unverified German page is created.
 *
 * Indexation is a separate decision from existence: German pages are served as
 * `noindex, follow` until `DE_INDEX_APPROVED=true` is set after an editorial
 * review. This keeps the preview out of Google without deleting the routes.
 */

import { getSafeCategorySlug, getSafeModelSlug, getSafeModelPath, isPetrolModel, isBatteryModel } from '../publicationRules.js';
import { DE_PREFIX } from './locales.js';
import { translate } from './index.js';

/**
 * The published German catalog. Every entry validated against:
 *  - canonical model record in data/stihl_database.json,
 *  - documented parts catalog (PartCatalogResolver),
 *  - adjudicated offers in the Amazon.de and eBay.de stores,
 *  - expected German search demand for the model family.
 *
 * The first 24 models were validated on 2026-12-05 for the German launch. The
 * DE-6 batch below was selected from the Dutch catalog with
 * `scripts/de6_catalog_inventory.mjs`: every addition has a documented parts
 * catalog and confirmed German direct offers for a large share of those parts.
 * Models whose canonical record is `EVIDENCE_STORE_LINKED` stay in the list (they
 * already have a published German page) but are excluded from new batches: their
 * Dutch page is a live but sitemap-exempt record, so they are not part of a
 * controlled catalog expansion.
 */
export const DE_PILOT_MODELS = Object.freeze([
  { slug: 'ms-170', model: 'MS 170' },
  { slug: 'ms-180', model: 'MS 180' },
  { slug: 'ms-211', model: 'MS 211' },
  { slug: 'ms-230', model: 'MS 230' },
  { slug: 'ms-240', model: 'MS 240' },
  { slug: 'ms-250', model: 'MS 250' },
  { slug: 'ms-260', model: 'MS 260' },
  { slug: 'ms-261', model: 'MS 261' },
  { slug: 'ms-361', model: 'MS 361' },
  { slug: 'ms-362', model: 'MS 362' },
  { slug: '044', model: '044' },
  { slug: 'ms-440', model: 'MS 440' },
  { slug: '046', model: '046' },
  { slug: 'ms-461', model: 'MS 461' },
  { slug: 'ms-660', model: 'MS 660' },
  { slug: 'fs-55', model: 'FS 55' },
  { slug: 'fs-100', model: 'FS 100' },
  { slug: 'fs-130', model: 'FS 130' },
  { slug: 'fs-240', model: 'FS 240' },
  { slug: 'fs-350', model: 'FS 350' },
  { slug: 'hs-45', model: 'HS 45' },
  { slug: 'bg-56', model: 'BG 56' },
  { slug: 'bg-86', model: 'BG 86' },
  { slug: 'br-600', model: 'BR 600' },
  // DE-6 batch: chainsaws and brushcutters with the highest number of parts that
  // already carry an ACTIVE Amazon.de or eBay.de offer with German delivery.
  { slug: '066', model: '066' },
  { slug: 'ms-341', model: 'MS 341' },
  { slug: 'ms-650', model: 'MS 650' },
  { slug: 'ms-210', model: 'MS 210' },
  { slug: 'ms-441', model: 'MS 441' },
  { slug: '024', model: '024' },
  { slug: 'fs-85', model: 'FS 85' },
  { slug: 'fs-87', model: 'FS 87' },
  { slug: 'fs-450', model: 'FS 450' },
  { slug: 'fs-480', model: 'FS 480' },
  // Hedge trimmers: without them HS 45 was the only published model in its
  // category and therefore had no related model to link to.
  { slug: 'hs-85', model: 'HS 85' },
  { slug: 'hl-100', model: 'HL 100' },
  // DE-9 batch: the commercial shortlist of 7 December 2026. Each entry was
  // re-checked against the same three gates as DE-6: a canonical model record,
  // a documented parts catalog and existing ACTIVE German direct offers
  // (Amazon.de or eBay.de with proven German delivery). The inventory in
  // `scripts/de6_catalog_inventory.mjs` shows 119 to 130 buyable parts per model,
  // which is why these seven lead the candidate list.
  { slug: 'fs-300', model: 'FS 300' },
  { slug: 'ht-70', model: 'HT 70' },
  { slug: 'ht-101', model: 'HT 101' },
  { slug: 'fs-250', model: 'FS 250' },
  { slug: 'ht-75', model: 'HT 75' },
  { slug: 'km-100', model: 'KM 100' },
  { slug: '064', model: '064' },
  // DE-12 batch: the coverage-to-revenue expansion of 11 December 2026. The
  // ranking comes from `scripts/de12_coverage_analysis.mjs`, which joins the 874
  // German delivery proofs of DE-11 to the documented parts catalog. These 25
  // models hold the most parts that gained a German proof, the most parts that
  // become directly buyable for the first time and the strongest eBay.de
  // coverage. Every entry passes the same three gates as DE-6 and DE-9: a
  // canonical model record, a documented parts catalog and existing ACTIVE
  // German direct offers. Records marked EVIDENCE_STORE_LINKED stay out of a new
  // batch: their Dutch twin is live but sitemap-exempt, so a German alternate
  // would have no indexable partner.
  { slug: 'ms-290', model: 'MS 290 Farm Boss' },
  { slug: 'ms-390', model: 'MS 390' },
  { slug: 'ms-310', model: 'MS 310' },
  { slug: '039', model: '039' },
  { slug: '029', model: '029' },
  { slug: 'ts-420', model: 'TS 420' },
  { slug: 'ms-380', model: 'MS 380' },
  { slug: '038', model: '038' },
  { slug: 'ts-700', model: 'TS 700' },
  { slug: 'ts-800', model: 'TS 800' },
  { slug: 'ms-231', model: 'MS 231' },
  { slug: 'ms-381', model: 'MS 381' },
  { slug: '070', model: '070' },
  { slug: 'ts-350', model: 'TS 350' },
  { slug: 'ts-400', model: 'TS 400' },
  { slug: 'sr-420', model: 'SR 420' },
  { slug: 'br-420', model: 'BR 420' },
  { slug: '034', model: '034' },
  { slug: 'ms-200', model: 'MS 200 / 020 T' },
  { slug: 'br-380', model: 'BR 380' },
  { slug: 'ms-340', model: 'MS 340' },
  { slug: 'ms-360', model: 'MS 360 / 036 Pro' },
  { slug: 'ts-360', model: 'TS 360' },
  { slug: 'br-340', model: 'BR 340' },
  // SR 420 is the only sprayer in the batch. Its German page links to related
  // models, so it needs at least two sprayers next to it; SR 340 and SR 400
  // carry the same German proof profile (19 new proofs each).
  { slug: 'sr-340', model: 'SR 340' },
  { slug: 'sr-400', model: 'SR 400' },
  // HT 131 comes from the earlier commercial shortlist. Its own new German
  // Amazon proof is modest (12 parts), but 75 parts already carry an eBay.de
  // offer and its parts catalog is the largest of the shortlist (382 parts).
  { slug: 'ht-131', model: 'HT 131' }
].map(entry => Object.freeze(entry)));

/**
 * The DE-12 batch on its own. The audit (`scripts/de12_publication_audit.mjs`)
 * and the tests use it to tell the batch apart from the models that were already
 * published, so a page count never hides which phase added what.
 */
export const DE12_MODEL_SLUGS = Object.freeze([
  'ms-290', 'ms-390', 'ms-310', '039', '029', 'ts-420', 'ms-380', '038',
  'ts-700', 'ts-800', 'ms-231', 'ms-381', '070', 'ts-350', 'ts-400', 'sr-420',
  'br-420', '034', 'ms-200', 'br-380', 'ms-340', 'ms-360', 'ts-360', 'br-340',
  'sr-340', 'sr-400', 'ht-131'
]);

/**
 * German label for one model's own category.
 *
 * The category slug is shared with the Dutch route (`/kettingzagen/ht-70/`), so
 * a German page cannot take its label from the slug: HT 70 and KM 100 sit under
 * `/kettingzagen/` and `/bosmaaiers/` in the canonical route while they are a
 * pole pruner and a KombiMotor. The model's own category name is the source of
 * truth here; the slug label stays the fallback for categories not listed.
 */
export const DE_MODEL_CATEGORY_LABELS = Object.freeze({
  'Kettingzaag': 'Motorsägen',
  'Accu-kettingzaag': 'Akku-Motorsägen',
  'Hoogsnoeier': 'Hochentaster',
  'Accu-hoogsnoeier': 'Akku-Hochentaster',
  'CombiMotor': 'KombiMotor',
  'Bosmaaier': 'Motorsensen',
  'Bosmaaier / Trimmer': 'Motorsensen',
  'Heggenschaar': 'Heckenschere',
  'Bladblazer': 'Laubbläser',
  'Doorslijper': 'Trennschleifer',
  'Nevelspuit': 'Sprühgeräte'
});

/**
 * @param {Object} model
 * @returns {string|null}
 */
export function getDeModelCategoryLabel(model) {
  if (!model) return null;
  const own = DE_MODEL_CATEGORY_LABELS[String(model.category || '')];
  if (own) return own;
  return getDeCategoryLabel(getSafeCategorySlug(model));
}

const DE_PILOT_SLUGS = new Set(DE_PILOT_MODELS.map(entry => entry.slug));

/**
 * German category labels. The interface catalog is the single source of truth
 * (category.<slug> keys); this map only documents the supported slugs.
 */
export const DE_CATEGORY_SLUGS = Object.freeze([
  'kettingzagen',
  'bosmaaiers',
  'bladblazers',
  'heggenscharen',
  'doorslijpers',
  'nevelspuiten',
  'accu-kettingzagen'
]);

const DE_CATEGORY_FALLBACK_LABELS = Object.freeze({
  'kettingzagen': 'Motorsägen',
  'bosmaaiers': 'Motorsensen',
  'bladblazers': 'Laubbläser',
  'heggenscharen': 'Heckenscheren',
  'doorslijpers': 'Trennschleifer',
  'nevelspuiten': 'Sprühgeräte',
  'accu-kettingzagen': 'Akku-Motorsägen'
});

/**
 * German label for a category slug. Unknown slugs return the raw slug so no
 * category is silently relabelled.
 * @param {string} categorySlug
 * @returns {string|null}
 */
export function getDeCategoryLabel(categorySlug) {
  if (!categorySlug) return null;
  const key = `category.${categorySlug}`;
  const translated = translate('de-DE', key);
  if (translated && translated !== key) return translated;
  return DE_CATEGORY_FALLBACK_LABELS[categorySlug] || categorySlug;
}

/**
 * @param {Object} model
 * @returns {boolean}
 */
export function isDePilotModel(model) {
  if (!model) return false;
  const slug = getSafeModelSlug(model);
  return Boolean(slug && DE_PILOT_SLUGS.has(slug));
}

/**
 * @param {string} slug
 * @returns {boolean}
 */
export function isDePilotSlug(slug) {
  return DE_PILOT_SLUGS.has(String(slug || ''));
}

/**
 * @returns {number}
 */
export function getDePilotModelCount() {
  return DE_PILOT_MODELS.length;
}

/**
 * German pages stay out of the index unless the editorial gate is opened.
 * @returns {boolean}
 */
export function isDeIndexApproved() {
  return process.env.DE_INDEX_APPROVED === 'true';
}

/**
 * @returns {string}
 */
export function getDeRobotsContent() {
  return isDeIndexApproved() ? 'index, follow' : 'noindex, follow';
}

/**
 * Canonical German path for a model, or null when the model is not publishable
 * in German. The slug and category are reused from the canonical Dutch route so
 * a German URL never drifts into a different model identity.
 *
 * @param {Object} model
 * @returns {string|null}
 */
export function getDeModelPath(model) {
  if (!isDePilotModel(model)) return null;
  const basePath = getSafeModelPath(model);
  return basePath ? `${DE_PREFIX}${basePath}` : null;
}

/**
 * @param {Object} model
 * @returns {string|null}
 */
export function getDeModelPartsPath(model) {
  const modelPath = getDeModelPath(model);
  if (!modelPath) return null;
  // German URL segment ("/ersatzteile/") instead of the Dutch "/onderdelen/".
  // The canonical Dutch parts route below is unchanged and keeps working.
  return `${modelPath}ersatzteile/`;
}

/**
 * @param {string} partNumber
 * @returns {string}
 */
export function getDePartPath(partNumber) {
  return `${DE_PREFIX}/ersatzteil/${String(partNumber || '').replace(/[^0-9]/g, '')}/`;
}

/**
 * Whether this model is a powered machine whose serial number guidance applies.
 * Kept beside the pilot list so the German pages never ask for a serial number
 * on a category where the field does not exist.
 * @param {Object} model
 * @returns {boolean}
 */
export function hasMachineSerial(model) {
  return isPetrolModel(model) || isBatteryModel(model);
}

/**
 * German guidance on where to find the serial number. Written natively for the
 * German page; the Dutch publicationRules copy is not machine-translated because
 * inspection guidance must stay precise.
 *
 * @param {string} categorySlug
 * @returns {string}
 */
export function getDeSerialLocationAnswer(categorySlug) {
  if (categorySlug === 'kettingzagen' || categorySlug === 'accu-kettingzagen') {
    return 'Die Seriennummer ist bei STIHL Motorsägen in der Regel in das Metall des Kurbelgehäuses eingeschlagen oder auf einem Typenschild angebracht. Häufige Prüfstellen sind das Gehäuse nahe der Auslassseite, der Kettenbremshebel oder der Handgriff. Entfernen Sie Sägespäne und Kettenöl vorsichtig, damit die Zeichen lesbar werden. Viele STIHL Maschinen verwenden eine 9-stellige Seriennummer. Eine 11-stellige STIHL Ersatzteilnummer bezeichnet ein Bauteil oder eine Baugruppe und ist nicht die Seriennummer der Maschine.';
  }
  if (categorySlug === 'bosmaaiers') {
    return 'Die Seriennummer der Motorsense befindet sich häufig am Motor- oder Getriebegehäuse, eingeschlagen in das Kurbelgehäuse oder auf dem Typenschild an Maschine oder Führungsrohr. Reinigen Sie die Stelle vorsichtig von Schmutz und Fett. Eine 11-stellige Nummer ist eine Ersatzteilnummer und keine Maschinenseriennummer.';
  }
  if (categorySlug === 'bladblazers') {
    return 'Die Seriennummer steht meist am Motorblock oder auf dem Typenschild an Gehäuse oder Rahmen des Laubbläsers. Achten Sie darauf, die Seriennummer nicht mit einer 11-stelligen Ersatzteilnummer zu verwechseln, die nur ein Bauteil bezeichnet.';
  }
  if (categorySlug === 'heggenscharen') {
    return 'Die Seriennummer kann in das Antriebsgehäuse oder das Motorgehäuse eingeschlagen sein oder auf dem Typenschild nahe dem Bediengriff stehen. Prüfen Sie die vollständige Nummer an der Maschine; eine 11-stellige Nummer ist eine Ersatzteilnummer.';
  }
  if (categorySlug === 'doorslijpers') {
    return 'Die Seriennummer ist in der Regel in das metallene Motorgehäuse eingeschlagen und zusätzlich auf dem Typenschild vermerkt. Bei intensiver Nutzung kann Stein- und Metallstaub die Zeichen verdecken; reinigen Sie die Stelle vorsichtig.';
  }
  return 'Die Seriennummer befindet sich je nach Modell und Generation an unterschiedlichen Stellen der Maschine, häufig auf einem Typenschild oder in das Gehäuse eingeschlagen. Eine 11-stellige STIHL Nummer ist eine Ersatzteilnummer und keine Maschinenseriennummer. Prüfen Sie im Zweifel die Betriebsanleitung Ihrer Ausführung.';
}

/**
 * German labels for the documented factory codes. A code that is not listed is
 * shown as returned by the decoder; nothing is inferred.
 */
export const DE_FACTORY_COUNTRY_LABELS = Object.freeze({
  'Duitsland': 'Deutschland',
  'Verenigde Staten': 'Vereinigte Staaten',
  'Brazilië': 'Brasilien',
  'Oostenrijk': 'Österreich',
  'Zwitserland': 'Schweiz',
  'China': 'China',
  'Japan': 'Japan',
  'Speciaal / Internationale Assemblage': 'Sonder- / internationale Montage'
});

/**
 * @param {string} country
 * @returns {string}
 */
export function getDeFactoryCountryLabel(country) {
  if (!country) return '';
  return DE_FACTORY_COUNTRY_LABELS[country] || country;
}

/**
 * German labels for the fuel types used by the canonical model records.
 * Values outside this map are shown as their raw technical code.
 */
export const DE_FUEL_TYPE_LABELS = Object.freeze({
  PETROL_2STROKE: 'Benzin (2-Takt 1:50)',
  PETROL_4MIX: 'Benzin (4-MIX)',
  PETROL_OIL_MIX: 'Benzin-Öl-Gemisch',
  PETROL: 'Benzin',
  BATTERY: 'Akku',
  ELECTRIC: 'Elektrisch'
});

/**
 * @param {string} fuelType
 * @returns {string|null}
 */
export function getDeFuelTypeLabel(fuelType) {
  if (!fuelType) return null;
  return DE_FUEL_TYPE_LABELS[fuelType] || String(fuelType);
}

/**
 * Resolves the models that may be published in German from the live database.
 * A pilot slug that is missing from the database is skipped, never invented.
 *
 * @param {Object} database
 * @returns {Array<Object>}
 */
/**
 * German labels for the published evidence status of a model. The raw status
 * code stays the source of truth in the data layer and is kept on the element
 * (`data-source-status`); a visitor reads a German description instead of an
 * internal identifier such as `PRIMARY_SOURCE_LINKED`.
 */
export const DE_EVIDENCE_STATUS_LABELS = Object.freeze({
  PRIMARY_SOURCE_LINKED: 'Primärquelle verlinkt',
  OFFICIAL_TS_DATA_AND_CATALOG: 'Offizielle technische Daten und Katalog',
  SERIES_SOURCE_LINKED: 'Baureihenquelle verlinkt',
  CATALOG_IDENTITY_ONLY: 'Nur Katalogidentität belegt',
  IMPORTED_EVIDENCED_MODEL: 'Modell mit belegter Quelle',
  MULTI_SOURCE_CATALOG_VERIFIED: 'Mehrfachquellen-Katalogabgleich',
  IDENTITY_ACTIVE: 'Identität aktiv belegt',
  IDENTITY_VERIFIED: 'Identität verifiziert',
  EVIDENCE_STORE_LINKED: 'Belegspeicher verlinkt',
  VERIFIED: 'Verifiziert',
  VERIFIED_WITH_INDEPENDENT_ASIN_EVIDENCE: 'Verifiziert mit unabhängigem ASIN-Beleg',
  PART_COMPATIBILITY_ONLY: 'Nur Teilekompatibilität belegt',
  ASIN_IDENTITY_UNVERIFIED: 'ASIN-Identität nicht bestätigt',
  CONFLICTING_EVIDENCE: 'Widersprüchliche Belege',
  INCORRECT_MATCH_CONFIRMED: 'Falsche Zuordnung bestätigt'
});

/**
 * @param {string} status
 * @returns {string} German label, or the raw code when no translation is known
 */
export function getDeEvidenceStatusLabel(status) {
  const raw = String(status || 'UNKNOWN');
  return DE_EVIDENCE_STATUS_LABELS[raw] || raw;
}

export function getDePublishedModels(database = {}) {
  const models = Array.isArray(database.models) ? database.models : [];
  const bySlug = new Map();
  for (const model of models) {
    const slug = getSafeModelSlug(model);
    if (slug && DE_PILOT_SLUGS.has(slug)) {
      bySlug.set(slug, model);
    }
  }
  return DE_PILOT_MODELS
    .map(entry => bySlug.get(entry.slug))
    .filter(model => Boolean(model) && Boolean(getSafeCategorySlug(model)));
}
