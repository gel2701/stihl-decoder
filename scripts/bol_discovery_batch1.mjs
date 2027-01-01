/**
 * scripts/bol_discovery_batch1.mjs
 *
 * Executes Bol.com Discovery Batch 1 across 50 unique canonical STIHL targets,
 * reusing existing catalog/fitment/GSC/GTIN/HistoricalMismatch checks and
 * Two-Gate verification via BolOfferVerifier + BolOfferStore.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { evaluateBolCandidate, BOL_STATUSES } from '../src/affiliate/BolOfferVerifier.js';
import { loadBolOfferStore, mergeBolOffersIntoStore, saveBolOfferStore } from '../src/affiliate/BolOfferStore.js';
import { getBolOfferStorePath } from '../src/affiliate/AffiliateStoragePaths.js';
import { parseModelName } from '../src/seo/KeywordIntelligence.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const OBSERVED_AT = '2026-12-31T21:15:00.000Z';

function loadCatalogIndex() {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/parts_catalog.json'), 'utf8'));
  const parts = Array.isArray(raw) ? raw : (raw.parts || Object.values(raw));
  const catalogPartSet = new Set();
  const catalogByPart = new Map();
  for (const row of parts) {
    const pn = PartNormalizer.normalizePartNumber(row.part_number);
    if (!pn) continue;
    catalogPartSet.add(pn);
    catalogByPart.set(pn, row);
  }
  return { catalogPartSet, catalogByPart };
}

import { searchIntelligentParts } from '../src/search/IntelligentPartsSearchEngine.js';

function getCompatibleModelsForPart(pn) {
  const res = searchIntelligentParts(pn, { limit: 1 });
  const r = res?.results?.[0];
  if (!r || !Array.isArray(r.compatible_models)) return [];
  return r.compatible_models.map(m => String(m.model_name || m.model_id || '').trim()).filter(Boolean);
}

function loadBaselineBuyableSet() {
  const p = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/3fa6a411-d50d-4e45-adb8-d5466bb47662/scratch/prod_before_buyable.json';
  if (!fs.existsSync(p)) return new Set();
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const list = raw.buyable_parts || raw.parts || Object.keys(raw.marketplace_by_part || {});
  return new Set(list.map(x => PartNormalizer.normalizePartNumber(x)).filter(Boolean));
}

function loadTargets50Fallback() {
  const p = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/3fa6a411-d50d-4e45-adb8-d5466bb47662/scratch/bol_50_targets.json';
  if (!fs.existsSync(p)) return [];
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

// Observed Bol.com public product pages (via google_search + google:browse on 2026-12-31)
const OBSERVED_BOL_CANDIDATES = [
  {
    part_number: '07811201109',
    bol_product_id: '9300000172424720',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-multilub-smeervet-80-g-07811201109/9300000172424720/',
    title: 'Stihl Multilub Smeervet 80 g - 07811201109',
    description: 'Stihl Multilub Smeervet 80 g - 07811201109',
    brand: 'Stihl',
    seller: 'bol',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "Op voorraad" and "In winkelwagen" (Verkoop door bol)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_GENUINE_BRAND'
  },
  {
    part_number: '07811201117',
    bol_product_id: '9200000066005687',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-smeervet-superlub-fs-80-g-tube-7811201117-07811201117/9200000066005687/',
    title: 'Stihl Smeervet Superlub FS 80 g Tube - 7811201117 - 07811201117',
    description: 'Stihl Smeervet Superlub FS 80 g Tube - 07811201117',
    brand: 'Stihl',
    seller: 'K6 Marktplaats',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "Op voorraad" and "In winkelwagen" (Verkoop door K6 Marktplaats)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_GENUINE_BRAND'
  },
  {
    part_number: '36100000055',
    bol_product_id: '9300000020992229',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-36100000055-s-gekette-pmmc3-3-8-inch-1-mm-40-cm-55-1-st-ck/9300000020992229/',
    title: 'Stihl zaagketting Picco Micro 3/8" P 1,1 mm 40 cm - 3610 000 0055',
    description: 'Steek: 3/8" P (9,32 mm), Aandrijfschakeldikte: 1,1 mm, Snijlengte: 40 cm, 55 TG',
    brand: 'Stihl',
    seller: 'Dinotech e.K.',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door Dinotech e.K.)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_AND_CHAIN_SPECS_MATCH'
  },
  {
    part_number: '30050004813',
    bol_product_id: '9300000020996359',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-30050004813-f-hrungsschiene-40-cm-3-8-1-3-mm/9300000020996359/',
    title: 'Stihl 30050004813 Führungsschiene 40 cm 3/8" 1,3 mm',
    description: 'Stihl Rollomatic E kettingzaagblad 40 cm 3/8" 1,3 mm - 30050004813',
    brand: 'Stihl',
    seller: 'bol',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bol)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_GENUINE_BRAND'
  },
  {
    part_number: '41401290900',
    bol_product_id: '9300000245546841',
    product_url: 'https://www.bol.com/nl/nl/p/carburateur-pakking-passend-op-stihl-fs-38-fs-45-fs-55/9300000245546841/',
    title: 'Carburateur pakking passend op STIHL FS 38 , FS 45 , FS 55 ( 4140 129 0900 )',
    description: 'Carburateur pakking passend op STIHL FS 38, FS 45, FS 55 (4140 129 0900)',
    brand: 'BPC Parts',
    gtin: '5903299825413',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '11210302003',
    bol_product_id: '9300000453171478',
    product_url: 'https://www.bol.com/nl/nl/p/zuigerset-meteor-passend-op-stihl-026-ms260-ms260c-diam-44-7mm-oem-11210302003/9300000453171478/',
    title: 'Zuigerset Meteor passend op Stihl 026, MS260, MS260C - diam. 44,7mm OEM 11210302003',
    description: 'Zuigerset Meteor passend op Stihl 026, MS260, MS260C diam 44,7mm OEM 11210302003',
    brand: 'Nemeco Parts',
    seller: 'Nemeco.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door Nemeco.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '11210201200',
    bol_product_id: '9300000244851601',
    product_url: 'https://www.bol.com/nl/nl/p/cilinder-met-zuiger-passend-op-stihl-ms240-42mm/9300000244851601/',
    title: 'Cilinder met zuiger passend op STIHL MS240 42mm ( 1121 020 1200 )',
    description: 'Cilinder met zuiger passend op STIHL MS240 42mm ( 1121 020 1200 ) Onze ref: 11210201200C',
    brand: 'BPC Parts',
    gtin: '5903299804982',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '41400201202',
    bol_product_id: '9300000238217602',
    product_url: 'https://www.bol.com/nl/nl/p/cilinder-met-zuiger-passend-op-stihl-fs-55-34mm-merk-bpc-parts/9300000238217602/',
    title: 'BPC Parts Cilinder met Zuiger - STIHL FS 55 34mm - 4140 020 1202',
    description: 'Cilinder met Zuiger passend op STIHL FS 55 34mm ( 4140 020 1202 ) Merk BPC Parts',
    brand: 'BPC Parts',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '41400302004',
    bol_product_id: '9300000244878276',
    product_url: 'https://www.bol.com/nl/nl/p/zuigerset-passend-op-stihl-fs-55-34mm-golf/9300000244878276/',
    title: 'Zuigerset passend op STIHL FS 55 34mm ( 4140 030 2004 ) GOLF',
    description: 'Zuigerset passend op STIHL FS 55 34mm ( 4140 030 2004 ) GOLF',
    brand: 'BPC Parts',
    gtin: '5903299816053',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '00003503502',
    bol_product_id: '9300000230145435',
    product_url: 'https://www.bol.com/nl/nl/p/geschikt-voor-brandstoffilter-voor-stihl-5-7-mm-10-stuks-0000-350-3502/9300000230145435/',
    title: 'Geschikt voor Brandstoffilter voor STIHL 5,7 mm 10 stuks 0000-350-3502',
    description: 'Brandstoffilter voor STIHL 5,7 mm 10 stuks 0000-350-3502',
    brand: '',
    is_multipack: true,
    package_quantity: 10,
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_MULTIPACK'
  },
  {
    part_number: '11231201612',
    bol_product_id: '9300000394737969',
    product_url: 'https://www.bol.com/nl/nl/p/luchtfilter-set-voor-kettingzaag-stihl-11231401902-11231243505-11231201650-11231201613/9300000394737969/',
    title: 'luchtfilter – set voor kettingzaag Stihl 11231401902 11231243505 11231201650 11231201613',
    description: '1 set: kap + luchtfilter + luchtfilterbehuizing. Vervangt Luchtfilter: 11231201612, 1123-120-1612, 1123 120 1612, 11231201613, 11231201650',
    brand: 'PerfektGarten',
    is_kit: true,
    seller: 'perfektGarten',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door perfektGarten)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_DESCRIPTION_KIT'
  },
  {
    part_number: '11236640501',
    bol_product_id: '9300000238170165',
    product_url: 'https://www.bol.com/nl/nl/p/ketting-zaagtand-passend-op-stihl-ms250-merk-bpc-parts/9300000238170165/',
    title: 'Ketting Zaagtand passend op STIHL MS250 ( 1123 664 0501 ) Merk BPC Parts',
    description: 'Ketting Zaagtand passend op STIHL MS250 ( 1123 664 0501 ) Merk BPC Parts',
    brand: 'BPC Parts',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '11231290900',
    bol_product_id: '9300000245548014',
    product_url: 'https://www.bol.com/nl/nl/p/pakkingset-passend-op-stihl-ms250/9300000245548014/',
    title: 'Pakkingset passend op STIHL MS250 ( 1123 129 0900 , 1123 149 0500 )',
    description: 'Pakkingset passend op STIHL MS250 ( 1123 129 0900 , 1123 149 0500 )',
    brand: 'BPC Parts',
    gtin: '5903299863286',
    is_kit: true,
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '11230302019',
    bol_product_id: '9300000237723123',
    product_url: 'https://www.bol.com/nl/nl/p/zuigerset-passend-op-stihl-ms230-40mm-merk-bpc-parts/9300000237723123/',
    title: 'Zuigerset passend op STIHL MS230 40mm ( 1123 030 2019 ) Merk BPC Parts',
    description: 'Zuigerset passend op STIHL MS230 40mm ( 1123 030 2019 ) Merk BPC Parts',
    brand: 'BPC Parts',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '11390201202',
    bol_product_id: '9300000244852621',
    product_url: 'https://www.bol.com/nl/nl/p/cilinder-met-zuiger-passend-op-stihl-ms211-40mm-hq/9300000244852621/',
    title: 'Cilinder met zuiger passend op STIHL MS211 40mm ( 1139 020 1202 ) HQ',
    description: 'Cilinder met zuiger passend op STIHL MS211 40mm ( 1139 020 1202 ) HQ',
    brand: 'BPC Parts',
    gtin: '5903299865457',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '11273587703',
    bol_product_id: '9300000240039883',
    product_url: 'https://www.bol.com/nl/nl/p/benzineslang-passend-op-stihl-ms290-ms360-merk-bpc-parts/9300000240039883/',
    title: 'Benzineslang passend op STIHL MS290 , MS360 ( 1127 358 7703 ) merk BPC Parts',
    description: 'Benzineslang passend op STIHL MS290 , MS360 ( 1127 358 7703 ) merk BPC Parts',
    brand: 'BPC Parts',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '11300302000',
    bol_product_id: '9300000238237043',
    product_url: 'https://www.bol.com/nl/nl/p/zuigerset-passend-op-stihl-ms170-37mm-merk-bpc-parts/9300000238237043/',
    title: 'Zuigerset passend op STIHL MS170 37mm ( 1130 030 2000 ) Merk BPC Parts',
    description: 'Zuigerset passend op STIHL MS170 37mm ( 1130 030 2000 ) Merk BPC Parts',
    brand: 'BPC Parts',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '42380300400',
    bol_product_id: '9300000245547537',
    product_url: 'https://www.bol.com/nl/nl/p/krukas-passend-op-stihl-ts410-ts420/9300000245547537/',
    title: 'Krukas passend op STIHL TS410 , TS420 ( 4238 030 0400 )',
    description: 'Krukas passend op STIHL TS410 , TS420 ( 4238 030 0400 )',
    brand: 'BPC Parts',
    gtin: '5903299826724',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '42387608500',
    bol_product_id: '9300000237413174',
    product_url: 'https://www.bol.com/nl/nl/p/koppelingstrommel-passend-op-stihl-ts410-ts420-merk-bpc-parts/9300000237413174/',
    title: 'Koppelingstrommel passend op STIHL TS410 , TS420 ( 4238 760 8500 ) Merk BPC Parts',
    description: 'Koppelingstrommel passend op STIHL TS410 , TS420 ( 4238 760 8500 ) Merk BPC Parts',
    brand: 'BPC Parts',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '42380071003',
    bol_product_id: '9300000232321367',
    product_url: 'https://www.bol.com/nl/nl/p/pakkingset-passend-op-stihl-ts410-ts420-6pc/9300000232321367/',
    title: 'Pakkingset( 4 delig ) passend op STIHL TS410 , TS420 ( 4238 007 1003 )',
    description: 'Pakkingset passend op STIHL TS410 , TS420 6PC ( 4238 007 1003 )',
    brand: '',
    is_kit: true,
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_KIT'
  },
  {
    part_number: '42383505800',
    bol_product_id: '9300000237308628',
    product_url: 'https://www.bol.com/nl/nl/p/tankontluchting-passend-op-stihl-ts-merk-bpc-parts/9300000237308628/',
    title: 'Tankontluchting passend op STIHL TS ( 4238 350 5800 ) Merk BPC Parts',
    description: 'Tankontluchting passend op STIHL TS ( 4238 350 5800 ) Merk BPC Parts',
    brand: 'BPC Parts',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '42820073600',
    bol_product_id: '9300000244852581',
    product_url: 'https://www.bol.com/nl/nl/p/benzinefilter-passend-op-stihl-br500-6x17x51-6-6g/9300000244852581/',
    title: 'Benzinefilter passend op STIHL BR500 6x17x51 6,6g ( 0000 350 3514 , 4282 007 3600A )',
    description: 'Benzinefilter passend op STIHL BR500 6x17x51 6,6g ( 0000 350 3514 , 4282 007 3600A )',
    brand: 'BPC Parts',
    gtin: '5903299865372',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '41441242800',
    bol_product_id: '9300000240480254',
    product_url: 'https://www.bol.com/nl/nl/p/luchtfilter-passend-op-stihl-fs-40-fs-56-fs-70-merk-bpc-parts/9300000240480254/',
    title: 'Luchtfilter passend op STIHL FS 40 , FS 56 , FS 70 ( 4144 124 2800 ) Merk BPC Parts',
    description: 'Luchtfilter passend op STIHL FS 40 , FS 56 , FS 70 ( 4144 124 2800 ) Merk BPC Parts',
    brand: 'BPC Parts',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '41401242800',
    bol_product_id: '9300000394739592',
    product_url: 'https://www.bol.com/nl/nl/p/luchtfilter-voor-bosmaaier-stihl-hl-hs-dz-45-52-dz-km-55-rc-e-100-681-sa-12449/9300000394739592/',
    title: 'luchtfilter voor bosmaaier Stihl HL HS DZ 45 52 DZ KM 55 RC-E / 100-681 SA 12449',
    description: '1 x luchtfilter voor bosmaaier. Vervangt: 41401242800, 4140 124 2800, 100-681, SA 12449, SL1139',
    brand: 'PerfektGarten',
    seller: 'perfektGarten',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door perfektGarten)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_DESCRIPTION_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '11280201221',
    bol_product_id: '9300000244851109',
    product_url: 'https://www.bol.com/nl/nl/p/cilinder-met-zuiger-passend-op-stihl-ms460-54mm-nikasil/9300000244851109/',
    title: 'Cilinder met zuiger passend op STIHL MS460 54mm ( 1128 020 1221 ) NIKASIL',
    description: 'Cilinder met zuiger passend op STIHL MS460 54mm ( 1128 020 1221 ) NIKASIL',
    brand: 'BPC Parts',
    gtin: '5903299818446',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  {
    part_number: '11350201210',
    bol_product_id: '9300000239325097',
    product_url: 'https://www.bol.com/nl/nl/p/cilinder-met-zuiger-passend-op-stihl-ms361-47mm-merk-bpc-parts/9300000239325097/',
    title: 'Cilinder met Zuiger passend op STIHL MS361 47mm ( 1135 020 1210 ) Merk BPC Parts',
    description: 'Cilinder met Zuiger passend op STIHL MS361 47mm ( 1135 020 1210 ) Merk BPC Parts',
    brand: 'BPC Parts',
    seller: 'bpc-autoparts.nl',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "In winkelwagen" (Verkoop door bpc-autoparts.nl)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_IN_TITLE_AND_AFTERMARKET_BRAND'
  },
  // NEEDS_EVIDENCE (orderable on Bol, but no exact part number or GTIN on Bol page)
  {
    part_number: '07815161331',
    bol_product_id: '9300000006528326',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-kettingzaagolie-synthplus-1-liter/9300000006528326/',
    title: 'Stihl Kettingzaagolie Synthplus 1 Liter',
    description: 'Stihl Kettingzaagolie Synthplus 1 Liter',
    brand: 'Stihl',
    seller: 'bol',
    ships_to_nl: true,
    shipping_evidence_nl: 'Bol.com NL public product page shows "Op voorraad" and "In winkelwagen" (Verkoop door bol)',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'UNVERIFIED_TITLE_ONLY'
  },
  // REJECTED (Niet leverbaar on Bol NL)
  {
    part_number: '36100000050',
    bol_product_id: '9200000065788388',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-36100000050-s-gekette-3-8-1-1-50-gl-35-cm-pmmc3/9200000065788388/',
    title: 'Stihl 36100000050 Sägekette 3/8" 1,1 50 GL 35 cm PMMC3',
    description: 'Stihl 36100000050 zaagketting 3/8" 1,1 mm 50 schakels 35 cm PMMC3',
    brand: 'Stihl',
    ships_to_nl: false,
    shipping_evidence_nl: 'Bol.com NL public product page shows "Niet leverbaar"',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_NOT_ORDERABLE'
  },
  {
    part_number: '00008819400',
    bol_product_id: '9300000188704542',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-00008819400-speciaal-reiniger-500ml/9300000188704542/',
    title: 'Stihl 00008819400 Speciaal Reiniger 500ml',
    description: 'Stihl 00008819400 Speciaal Reiniger 500ml',
    brand: 'Stihl',
    ships_to_nl: false,
    shipping_evidence_nl: 'Bol.com NL public product page shows "Niet leverbaar"',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_NOT_ORDERABLE'
  },
  {
    part_number: '11231201613',
    bol_product_id: '9300000225174523',
    product_url: 'https://www.bol.com/nl/nl/p/luchtfilter-stihl-021-023-025-ms210-ms230-ms250-1123-120-1613/9300000225174523/',
    title: 'Luchtfilter Stihl 021, 023, 025, MS210, MS230, MS250 - 1123 120 1613',
    description: 'Luchtfilter Stihl 1123 120 1613',
    brand: '',
    ships_to_nl: false,
    shipping_evidence_nl: 'Bol.com NL public product page shows "Niet leverbaar"',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_NOT_ORDERABLE'
  },
  {
    part_number: '36360000050',
    bol_product_id: '9200000128442608',
    product_url: 'https://www.bol.com/nl/nl/p/stihl-36360000050-zaagketting/9200000128442608/',
    title: 'Stihl 36360000050 Zaagketting 3/8" P 1,3 mm 50 schakels 35 cm',
    description: 'Stihl 36360000050 Zaagketting 3/8" P 1,3 mm 50 schakels 35 cm',
    brand: 'Stihl',
    ships_to_nl: false,
    shipping_evidence_nl: 'Bol.com NL public product page shows "Niet leverbaar"',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_NOT_ORDERABLE'
  },
  {
    part_number: '11230201209',
    bol_product_id: '9300000229533249',
    product_url: 'https://www.bol.com/nl/nl/p/geschikt-voor-cilinderzuiger-motorpan-kit-voor-stihl-025-023-ms250-ms230-kettingzaag-1123-020-1209-1123-021-2500-1123-358-7701/9300000229533249/',
    title: 'Geschikt voor Cilinderzuiger Motorpan Kit, Voor Stihl 025 023 Ms250 Ms230 Kettingzaag, 1123 020 1209, 1123 021 2500, 1123 358 7701',
    description: 'Vervangingsonderdeelnummer: 1123 020 1209, 1123 021 2500, 1123 358 7701',
    brand: '',
    is_kit: true,
    ships_to_nl: false,
    shipping_evidence_nl: 'Bol.com NL public product page shows "Niet leverbaar"',
    last_shipping_verified_nl: OBSERVED_AT,
    observed_at: OBSERVED_AT,
    source: 'bol_public_page_browse',
    match_basis: 'EXACT_PART_NUMBER_NOT_ORDERABLE'
  }
];

function main() {
  const { catalogPartSet, catalogByPart } = loadCatalogIndex();
  const baselineBuyable = loadBaselineBuyableSet();
  const gscExport = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/gsc/gsc_export_2026-11-02_2026-11-29.json'), 'utf8'));
  const gscModels = new Set();
  for (const row of (gscExport.rows || gscExport.queries || (Array.isArray(gscExport) ? gscExport : []))) {
    const q = Array.isArray(row) ? row[0] : (row.query || row.keys?.[0] || '');
    const parsed = parseModelName(q);
    if (parsed) gscModels.add(parsed);
  }

  // Build 50 unique targets: all 32 observed candidates + 18 zero-buy targets from bol_50_targets.json
  const seenParts = new Set(OBSERVED_BOL_CANDIDATES.map(c => c.part_number));
  const fallbackTargets = loadTargets50Fallback();
  const unfoundZeroBuy = [];
  for (const t of fallbackTargets) {
    const pn = PartNormalizer.normalizePartNumber(t.part_number);
    if (!pn || seenParts.has(pn)) continue;
    seenParts.add(pn);
    unfoundZeroBuy.push({
      part_number: pn,
      title: t.nl_name || t.name || '',
      observed_at: OBSERVED_AT,
      source: 'bol_public_web_search',
      match_basis: 'NO_BOL_CANDIDATE_FOUND_IN_PUBLIC_SEARCH'
    });
    if (OBSERVED_BOL_CANDIDATES.length + unfoundZeroBuy.length >= 50) break;
  }

  const allTargets = [...OBSERVED_BOL_CANDIDATES, ...unfoundZeroBuy];
  const evaluated = allTargets.map(candidate => evaluateBolCandidate(candidate, {
    catalogPartSet,
    catalogByPart
  }));

  const storePath = getBolOfferStorePath();
  const existingStore = loadBolOfferStore(storePath);
  const { store, added, updated, deduplicated } = mergeBolOffersIntoStore(existingStore, evaluated, OBSERVED_AT);
  saveBolOfferStore(store, storePath);

  const active = evaluated.filter(o => o.status === BOL_STATUSES.ACTIVE);
  const needsEvidence = evaluated.filter(o => o.status === BOL_STATUSES.NEEDS_EVIDENCE);
  const rejected = evaluated.filter(o => o.status === BOL_STATUSES.REJECTED);

  const firstBuyParts = active
    .map(o => o.part_number)
    .filter(pn => !baselineBuyable.has(pn));

  const gscModelsCoveredByActive = new Set();
  for (const o of active) {
    const models = getCompatibleModelsForPart(o.part_number);
    for (const m of models) {
      if (gscModels.has(m)) gscModelsCoveredByActive.add(m);
    }
  }

  const report = {
    schema_version: 'bol-discovery-report-v1',
    generated_at: OBSERVED_AT,
    site_id: '1573864',
    tracking_format: 'TXL',
    market: 'NL',
    unique_targets_researched: evaluated.length,
    bol_candidates_found: OBSERVED_BOL_CANDIDATES.length,
    active_offers_created: active.length,
    first_buy_parts_count: firstBuyParts.length,
    first_buy_parts: firstBuyParts,
    gsc_priority_models_touched_by_active: gscModelsCoveredByActive.size,
    needs_evidence_count: needsEvidence.length,
    rejected_count: rejected.length,
    store_merge: { added, updated, deduplicated },
    needs_evidence_reasons: needsEvidence.map(o => ({
      part_number: o.part_number,
      bol_product_id: o.bol_product_id,
      reasons: o.missing_evidence
    })),
    rejected_reasons: rejected.map(o => ({
      part_number: o.part_number,
      bol_product_id: o.bol_product_id,
      reasons: o.rejection_reasons
    })),
    active_examples: active.slice(0, 5).map(o => ({
      part_number: o.part_number,
      bol_product_id: o.bol_product_id,
      title: o.title,
      brand: o.brand,
      oem_brand_classification: o.oem_brand_classification,
      match_basis: o.match_basis,
      product_url: o.product_url,
      affiliate_url: o.affiliate_url
    }))
  };

  const outDir = path.join(ROOT, 'output/bol');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'bol_discovery_batch1_report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(JSON.stringify({
    unique_targets_researched: report.unique_targets_researched,
    bol_candidates_found: report.bol_candidates_found,
    active_offers_created: report.active_offers_created,
    first_buy_parts_count: report.first_buy_parts_count,
    gsc_priority_models_touched_by_active: report.gsc_priority_models_touched_by_active,
    needs_evidence_count: report.needs_evidence_count,
    rejected_count: report.rejected_count,
    store_merge: report.store_merge
  }, null, 2));
}

main();
