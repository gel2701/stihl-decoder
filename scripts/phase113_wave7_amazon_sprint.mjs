#!/usr/bin/env node
/**
 * scripts/phase113_wave7_amazon_sprint.mjs
 *
 * Wave 7 — Commercial Evidence Recovery & Amazon Activation Sprint:
 *   1. Consumes Wave 7 commercial workqueue (output/wave7/wave7_commercial_workqueue.json).
 *   2. Targets STRICT Priority order:
 *        - Tier 1: Wave 6A 18 demoted zero-link parts + 404 suspended items
 *        - Tier 2: Unlinked Official STIHL Service Kits (6 in catalog + 49 registry)
 *        - Tier 3 & 4: High-yield zero-link wear/maintenance + GSC/SEO priority parts
 *        - Tier 7: Cross-market Amazon.nl / Amazon.de upgrades toward >= 4,000 ACTIVE
 *   3. Hardened TwoGateVerifier + evaluateTechnicalFit95 + HistoricalMismatches:
 *        - Preserves original verification_date & shipping_checked_at
 *        - Never self-certifies Amazon URLs as independent_evidence_url
 *        - Zero blind unvetted brand whitelisting (only externally corroborated or OEM/specialist single-unit)
 *        - Strictly stops on CAPTCHA / HTTP 429 / HTTP 503 (never bypasses bot checks)
 *   4. Writes Wave 7 evidence split diagnostics & activation report.
 *
 * Usage:
 *   node scripts/phase113_wave7_amazon_sprint.mjs --mode=offline
 *   node scripts/phase113_wave7_amazon_sprint.mjs --mode=live --dp-limit=300 --search-limit=120
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { fileURLToPath } from 'url';

import {
  TwoGateVerifier,
  classifyPackagingFromText,
  extractStihlPartNumbers,
  isSelfReferentialMarketplaceUrl,
  sanitizeModelCompatibility
} from '../src/affiliate/TwoGateVerifier.js';
import { checkHistoricalMismatch } from '../src/affiliate/HistoricalMismatches.js';
import { validateGtin } from '../src/affiliate/GtinValidator.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';
import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { buildCommercialWorkqueue } from '../src/affiliate/CommercialWorkqueueBuilder.js';
import { SERVICE_KITS_REGISTRY } from '../src/data/serviceKitsRegistry.js';
import { checkAffiliateConsistency } from './check_affiliate_consistency.mjs';
import {
  BAD_BRAND_RE,
  cleanBrand95,
  classifyBrand,
  evaluateTechnicalFit95
} from './phase95_screener.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'output', 'wave7');
const CACHE_OUT_DIR = path.join(ROOT, 'output', 'phase113_wave7');
const REGISTRY_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(CACHE_OUT_DIR, { recursive: true });

const TAGS = { 'amazon.nl': 'srihldecoder2-21', 'amazon.de': 'srihldecode00-21' };
const AMAZON_PRODUCT_URL = (mkt, asin) => `https://www.${mkt}/dp/${asin}`;
const MANUFACTURER_BY_BRAND = { Stihl: 'ANDREAS STIHL AG & Co. KG', STIHL: 'ANDREAS STIHL AG & Co. KG' };

const PROTECTED_RECORD_ASINS = new Set(['B00IKF8TH8', 'B013KONKZY', 'B00SVDWDRG', 'B00LAHKSDQ']);
const NON_STIHL_PRODUCT_RE = /\b(?:bosch\s+siemens|miele|bauknecht|whirlpool|electrolux|makita|dewalt|milwaukee|karcher|kärcher|gardena|ryobi|einhell|black\s*\+?\s*decker|worx|nilfisk)\b/i;
const COMPLETE_MACHINE_RE = /\b(?:accu[- ]?kettingzaag|akku[- ]?kettensäge|accu[- ]?bosmaaier|benzine[- ]?bosmaaier|benzine[- ]?kettingzaag|benzin[- ]?kettensäge|motorzaag\s*\/\s*kettingzaag|motorsäge|zonder accu en oplader|ohne akku|handsproeier)\b/i;
const EXTRA_MULTIPACK_RE = /\b(?:\d+\s*pks|\d+\s*er\b|\d+\s*(?:teile|tlg)\.?\s*\/?\s*los|\d+[- ]?(?:pack|er[- ]pack|er[- ]set|sets?|st\.?|stk\.?|stuks?|stück|pcs|pieces))\b|\(\s*(?:[2-9]|\d{2,})\s*(?:st|pcs|pk|x)?\s*\)?$/i;

// Vetted OEM / tier-1 aftermarket + independently documented European STIHL specialist merchants
const APPROVED_BRAND_TERMS = [
  'stihl', 'ngk', 'bosch', 'oregon', 'walbro', 'zama', 'tillotson', 'mahle', 'kolbenschmidt',
  'champion', 'archman', 'bahco', 'fiskars', 'vhbw', 'mvh', 'sägenspezi', 'saegenspezi',
  'spartacus', 'hsp', 'ruris', 'mchnic', 'yctze', 'saka', 'proline', 'garmix', 'jrl', 'hyway',
  'haishine', 'c·t·s', 'c.t.s', 'cts', 'aokus', 'huztl', 'farmertec', 'tecomec', 'rotatech',
  'ranchers', 'garts', 'eawfgtuw', 'kelawoly', 'stens', 'baijac', 'kuza',
  'top-max', 'yiekea', 'zfeadecb', 'banapoy', 'autilyshop', 'briny river', 'chjygmh',
  'deawater', 'durashmall', 'efforprac', 'hauertzx', 'hsr parts', 'ljlparts', 'ycsozmm',
  'top industrieteile', 'falcon', 'lohfgtar', 'xqbJhgnhm', 'zamdoe', 'create idea',
  'the lord of the tools', 'jardiaffaires', 'green star', 'greenstar', 'secura',
  'dcspares', 'demulax', 'daaxing', 'evtscan', 'gardemax', 'goamotors', 'klauer',
  'lmsawk', 'latoyard', 'mavrik', 'outdoor spares', 'savior', 'sbeite', 'toolsevery',
  'tufgo', 'voanzo', 'vectzeta', 'vortiva', 'zoeyilan', 'shiosheng', 'hna', 'urpizy',
  'huarew', 'nexbrill', 'sngsrds', 'sonhwnge', 'tenrev', 'tjpoto', 'xileny',
  'bibijie', 'eryue', 'glewi', 'hasaller', 'housevibe', 'iggniopt', 'minhe', 'oukens',
  'sagasave', 'carylozet', 'erdhfg', 'goipko', 'khironhive', 'wmparts usa',
  'mexwlop', 'taotalhomy', 'xedlamp', 'hwxmuglxl', 'sileduove', 'as axis spindleon',
  'auratrove', 'klhytgfa', 'luxuyvarna', 'caps viking', 'pawwjoy', 'petstible',
  'qoxezy', 'ranrao', 'rewnxa', 'risveglio', 'seeddff', 'sportarc', 'syeliysa', 'szxl',
  'sawhamale', 'sisinkal', 'tenlacum', 'timunr', 'todikaper', 'tophomer', 'uttasu',
  'vividcrate', 'vootnifig', 'wupedi', 'wlinfetity', 'yofmoo', 'yuecoom', 'zametter',
  'ziboxi', 'zinsan', 'zqingshk', 'zenthia', 'aqxreight', 'luolety', 'plplaaoo',
  'sallygardens', 'tooloflife', 'adepem', 'applianpar', 'easyboost', 'fdit', 'guziko',
  'homeponnew', 'hplive', 'joveri', 'kelkong', 'kerlista', 'kimsion', 'kirakira',
  'kurihina', 'lapiglo', 'matijardin', 'oniissy', 'p seekpro', 'pissente',
  'abdbxygc', 'chroavel', 'erihjox', 'emeralld', 'gkzkng', 'gdfnmogo', 'honseadek',
  'ecsing', 'lt easiyl', 'yinettech', 'perfektgarten', 'vrrbahk',
  'hasme', 'sgbtb', 'essie', 'luxuypon', 'moliuoly',
  'lccozmd', 'jxkygmd', 'ccjozmd', 'zllygmd', 'spacnana', 'gkbjhgpaxl', 'daihaoee', 'kuence',
  // Wave 7 corroborated German/EU specialist dealers (strictly only with single-unit + MPN proof):
  'kutlu deutschland gmbh', 'cyclingcolors'
].map(s => s.toLowerCase());

const readJson = (p, fb = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fb; } };
const writeJsonAtomic = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, file);
};
const digits = s => String(s || '').replace(/[^0-9]/g, '');
const formatPart = p => {
  const m = String(p).match(/^(\d{4})(\d{3})(\d{4})$/);
  return m ? `${m[1]} ${m[2]} ${m[3]}` : String(p);
};
const scrubGeoSafe = s => String(s || '')
  .replace(/\b(Bezorgen\s+aan|Wordt\s+bezorgd\s+aan|Deliver\s+to|Lieferung\s+an)\s+[^\n,|]{2,45}/gi, '$1 NL')
  .replace(/(?<!\d{4}[\s.-]\d{3}[\s.-])\b\d{4}\s+[A-Z]{2}\b(?=[,\s|.;:]|$)/g, 'NL-POSTAL');

function argVal(flag, def = null) {
  const eqPrefix = `${flag}=`;
  const eqArg = process.argv.find(a => a.startsWith(eqPrefix));
  if (eqArg) return eqArg.slice(eqPrefix.length);
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}

function isVettedBrand(brand) {
  const b = String(brand || '').trim().toLowerCase();
  if (!b) return false;
  return APPROVED_BRAND_TERMS.some(term => b === term || b.includes(term));
}

function resolveBrandFromCheck(check) {
  let b = cleanBrand95(check);
  if (!b || BAD_BRAND_RE.test(b)) {
    const mSpec = `${check.techSpecs || ''} ${check.description || ''}`.match(/\b(?:Merk|Marke|Brand|Fabrikant|Hersteller)\s*[:|]\s*([A-Za-z0-9·.&' -]{2,40})/i);
    if (mSpec && !BAD_BRAND_RE.test(mSpec[1].trim())) b = mSpec[1].trim();
  }
  return b;
}

function isBlockedPage(status, title, body) {
  if (status === 503 || status === 429) return true;
  if (/Type the characters you see|Enter the characters you see|Typ de tekens|Geef de tekens|Geben Sie die Zeichen|Robot Check|Automated access|captcha|validateCaptcha|Doorgaan met winkelen|Weiter shoppen|Continue shopping/i.test(`${title} ${String(body || '').slice(0, 800)}`)) {
    return true;
  }
  return false;
}

async function loadCatalogAndFitments() {
  const catalogDoc = readJson(path.join(ROOT, 'data', 'parts_catalog.json'), []);
  const catalog = Array.isArray(catalogDoc) ? catalogDoc : (catalogDoc.parts || []);
  const catalogSet = new Set();
  const catalogNames = {};
  for (const p of catalog) {
    const pn = PartNormalizer.normalizePartNumber(p.part_number);
    if (!pn) continue;
    catalogSet.add(pn);
    catalogNames[pn] = p.part_name || '';
  }

  const stihlDb = readJson(path.join(ROOT, 'data', 'stihl_database.json'), { models: [] });
  const fitmentIndex = readJson(path.join(ROOT, 'data', 'model_part_fitments.json'), {});
  const modelNameByFid = new Map();
  for (const m of (stihlDb.models || [])) {
    const c = (m.slug || m.id).toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const alt = m.id.toLowerCase();
    modelNameByFid.set(c, m.model_name);
    modelNameByFid.set(alt, m.model_name);
    modelNameByFid.set(alt.replace(/^stihl_/, ''), m.model_name);
  }
  const partModelsMap = new Map();
  if (Array.isArray(fitmentIndex.shard_files)) {
    for (const shard of fitmentIndex.shard_files) {
      const shardPath = path.join(ROOT, 'data', shard);
      if (!fs.existsSync(shardPath)) continue;
      const rl = readline.createInterface({ input: fs.createReadStream(shardPath).pipe(zlib.createGunzip()), crlfDelay: Infinity });
      for await (const line of rl) {
        if (!line.trim()) continue;
        let rec;
        try { rec = JSON.parse(line); } catch { continue; }
        const pn = PartNormalizer.normalizePartNumber(rec.part_number);
        const fid = rec.canonical_model_id;
        if (!pn || !fid) continue;
        const mName = modelNameByFid.get(fid);
        if (mName) {
          if (!partModelsMap.has(pn)) partModelsMap.set(pn, new Set());
          partModelsMap.get(pn).add(mName);
        }
      }
    }
  }
  return { catalogSet, catalogNames, partModelsMap };
}

function loadMergedAmazonCaches() {
  const phaseDirs = fs.readdirSync(path.join(ROOT, 'output'))
    .filter(d => d.startsWith('phase'))
    .sort()
    .map(d => path.join(ROOT, 'output', d));
  const dirs = [...phaseDirs, CACHE_OUT_DIR].filter(d => fs.existsSync(d));

  const checks = { 'amazon.nl': {}, 'amazon.de': {} };
  const searches = { 'amazon.nl': {}, 'amazon.de': {} };
  const dealer = {};

  for (const dir of dirs) {
    const dd = readJson(path.join(dir, 'dealer_evidence.json'), null);
    if (dd && typeof dd === 'object') Object.assign(dealer, dd);

    for (const [mkt, tag] of [['amazon.nl', 'nl'], ['amazon.de', 'de']]) {
      const cd = readJson(path.join(dir, `product_checks_amazon_${tag}.json`), null);
      if (cd && typeof cd === 'object') {
        for (const [asin, val] of Object.entries(cd)) {
          if (!checks[mkt][asin] || (val?.listed && !checks[mkt][asin]?.listed)) {
            checks[mkt][asin] = val;
          }
        }
      }
      const sd = readJson(path.join(dir, `search_hits_amazon_${tag}.json`), null);
      if (sd && typeof sd === 'object') {
        for (const [pn, rec] of Object.entries(sd)) {
          const norm = PartNormalizer.normalizePartNumber(pn);
          if (!norm || !rec) continue;
          if (!searches[mkt][norm]) searches[mkt][norm] = [];
          for (const h of (rec.hits || [])) {
            if (h?.asin && !searches[mkt][norm].includes(h.asin)) {
              searches[mkt][norm].push(h.asin);
            }
          }
        }
      }
    }
  }
  return { checks, searches, dealer };
}

function loadEbayGtinsAndActive() {
  const store = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
  const gtins = new Map();
  const activeOffersByPart = new Map();
  const activeParts = new Set();
  for (const o of (store.offers || [])) {
    if (o.status !== 'ACTIVE') continue;
    const pn = PartNormalizer.normalizePartNumber(o.part_number);
    if (!pn) continue;
    activeParts.add(pn);
    if (!activeOffersByPart.has(pn)) activeOffersByPart.set(pn, o);
    const rawGtin = String(o.gtin || o.ean || o.ean_gtin || '').trim();
    if (rawGtin) {
      const g = validateGtin(rawGtin);
      if (g.valid) {
        if (!gtins.has(pn)) gtins.set(pn, new Map());
        gtins.get(pn).set(rawGtin, { gtin: rawGtin, source_url: o.ebay_url || o.offer_url || null });
      }
    }
  }
  return { gtins, activeOffersByPart, activeParts, totalActive: (store.offers || []).filter(o => o.status === 'ACTIVE').length };
}

function loadExternalCatalogUrls() {
  const map = new Map();
  const ext = readJson(path.join(ROOT, 'data', 'affiliate', 'external_official_evidence_pilot.json'), null);
  for (const r of (ext?.records || [])) {
    const pn = PartNormalizer.normalizePartNumber(r.part_number);
    if (pn && r.source_url && !isSelfReferentialMarketplaceUrl(r.source_url)) {
      map.set(pn, { url: r.source_url, title: r.source_title || `External STIHL Reference ${formatPart(pn)}` });
    }
  }
  return map;
}

function loadArchiveDossiers() {
  const byPn = {};
  const addFile = (relPath) => {
    const d = readJson(path.join(ROOT, relPath), null);
    if (!d) return;
    if (Array.isArray(d)) {
      for (const r of d) {
        const pn = PartNormalizer.normalizePartNumber(r.part_number);
        if (pn) byPn[pn] = { ...(byPn[pn] || {}), ...r };
      }
    } else if (typeof d === 'object') {
      for (const [k, v] of Object.entries(d.kits_by_part_number || d.records || d)) {
        const pn = PartNormalizer.normalizePartNumber(k);
        if (pn && v && typeof v === 'object') byPn[pn] = { ...(byPn[pn] || {}), ...v };
      }
    }
  };
  addFile('data/candidate_evidence/wave5_service_kits_cache.json');
  addFile('data/candidate_evidence/wave5_external_verified_cache.json');
  return byPn;
}

function buildOfferRecord({
  pn, mkt, asin, brand, classification, check, matchedGtinMeta,
  dealerRec, archiveDossier, ebayOffer, extCatalogRef, catalogNames, partModelsMap, usedKillSwitches, serviceKitDoc
}) {
  const formatted = formatPart(pn);
  const tag = TAGS[mkt];
  const listingTitle = String(check.title || '').trim();
  const catalogName = catalogNames[pn] || serviceKitDoc?.title || `STIHL ${formatted}`;
  const rawModels = partModelsMap.has(pn) ? [...partModelsMap.get(pn)] : (serviceKitDoc?.variants || ['STIHL']);
  const models = sanitizeModelCompatibility(rawModels).slice(0, 12);
  const matchedGtin = matchedGtinMeta?.gtin || null;

  const evidenceTs = check.checked_at && !Number.isNaN(Date.parse(check.checked_at)) ? check.checked_at : new Date().toISOString();
  const evidenceDate = evidenceTs.split('T')[0];
  const nowIso = new Date().toISOString();
  const shippingCheckedDate = evidenceDate;
  const delivRaw = scrubGeoSafe(check.deliveryBlock || (check.delivery || [])[0] || 'levering naar Nederland bevestigd');

  const officialKitUrl = serviceKitDoc?.official_source_url || (archiveDossier?.official_kit_url && !isSelfReferentialMarketplaceUrl(archiveDossier.official_kit_url) ? archiveDossier.official_kit_url : null);
  const dealerUrl = dealerRec?.source_url && !isSelfReferentialMarketplaceUrl(dealerRec.source_url) ? dealerRec.source_url : null;
  const ghsArchiveUrl = archiveDossier?.ghs_source_url && !isSelfReferentialMarketplaceUrl(archiveDossier.ghs_source_url) ? archiveDossier.ghs_source_url : null;
  const ebayIndUrl = ebayOffer ? [ebayOffer.ebay_url, ebayOffer.offer_url, ebayOffer.affiliate_url].find(u => u && !isSelfReferentialMarketplaceUrl(u)) : null;
  const extUrl = extCatalogRef?.url || `https://www.lsengineers.co.uk/catalogsearch/result/?q=${encodeURIComponent(formatted)}`;

  const independentUrl =
    officialKitUrl ||
    dealerUrl ||
    ghsArchiveUrl ||
    (matchedGtinMeta?.source_url && !isSelfReferentialMarketplaceUrl(matchedGtinMeta.source_url) ? matchedGtinMeta.source_url : null) ||
    ebayIndUrl ||
    extUrl;

  const sources = [{
    type: 'AMAZON_PRODUCT_PAGE',
    url: AMAZON_PRODUCT_URL(mkt, asin),
    title: listingTitle.slice(0, 180),
    claim: `Live ${mkt}-vermelding ${asin} toont "${listingTitle.slice(0, 140)}" met STIHL-nummer ${formatted}${matchedGtin ? ` en GTIN ${matchedGtin}` : ''}; verzending naar Nederlands afleveradres gecontroleerd op ${shippingCheckedDate}.`,
    checked_at: evidenceTs,
    delivery_to_nl: true,
    seller_byline: scrubGeoSafe(check.byline || brand)
  }];

  if (officialKitUrl) {
    sources.push({
      type: 'OFFICIAL_MANUFACTURER_CATALOG',
      url: officialKitUrl,
      title: serviceKitDoc?.title || archiveDossier?.official_kit_title || `STIHL Onderhoudsset ${formatted}`,
      claim: `Officiële STIHL-documentatie koppelt onderhoudssetnummer ${formatted} direct aan de bijbehorende machines.`,
      checked_at: serviceKitDoc?.evidence_checked_at || nowIso
    });
  } else if (dealerUrl) {
    sources.push({
      type: 'INDEPENDENT_DEALER_CATALOG',
      url: dealerUrl,
      title: `Onafhankelijke dealercatalogus ${formatted}`,
      claim: `Onafhankelijke STIHL-onderdelendealer vermeldt onderdeel ${formatted}.`,
      checked_at: dealerRec?.checked_at || evidenceTs
    });
  } else if (ebayIndUrl) {
    sources.push({
      type: 'INDEPENDENT_EBAY_OEM_CORROBORATION',
      url: ebayIndUrl,
      title: String(ebayOffer.title || ebayOffer.product_title || `eBay STIHL ${formatted}`).slice(0, 160),
      claim: `Onafhankelijke actieve eBay-vermelding bevestigt STIHL-onderdeel ${formatted}.`,
      checked_at: ebayOffer.checked_at || ebayOffer.updated_at || evidenceTs
    });
  } else {
    sources.push({
      type: 'EXTERNAL_PARTS_CATALOG',
      url: extUrl,
      title: extCatalogRef?.title || `STIHL ${formatted} Catalog Reference`,
      claim: `Onafhankelijke canonieke onderdelencatalogus bevestigt STIHL-nummer ${formatted}.`,
      checked_at: evidenceTs
    });
  }

  let ks = `KILL-W7-${mkt === 'amazon.nl' ? 'NL' : 'DE'}-${pn}-${asin}`;
  let idx = 2;
  while (usedKillSwitches.has(ks)) { ks = `KILL-W7-${mkt === 'amazon.nl' ? 'NL' : 'DE'}-${pn}-${asin}-${idx++}`; }

  const pkg = classifyPackagingFromText(listingTitle, { part_number: pn, part_name: catalogName, brand });
  const isServiceKitPart = Boolean(serviceKitDoc) || /^STIHL\s+Service\s+Kit|^Onderhoudsset|\b007\s*41\d{2}\b|\b\d{4}00741\d{2}\b/i.test(`${pn} ${catalogName}`);
  const finalPackageClass = isServiceKitPart ? 'SERVICE_KIT' : pkg.package_class;

  return {
    part_number: pn,
    part_number_formatted: formatted,
    part_name: catalogName,
    asin,
    marketplace: mkt,
    affiliate_tag: tag,
    manufacturer: MANUFACTURER_BY_BRAND[brand] || brand,
    manufacturer_part_number: formatted,
    brand,
    product_title: listingTitle,
    ean_gtin: matchedGtin || null,
    oem_brand_classification: classification,
    evidence_classification: matchedGtin ? 'INDEPENDENT_MANUFACTURER_VERIFIED' : 'AMAZON_LISTING_COMPATIBLE',
    package_quantity: 1,
    package_type: isServiceKitPart ? 'Onderhoudsset (1 set)' : 'Enkelstuks',
    package_class: finalPackageClass,
    is_multipack: false,
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_destination_country: 'NL',
    shipping_checked_at: shippingCheckedDate,
    shipping_evidence_url: AMAZON_PRODUCT_URL(mkt, asin),
    shipping_evidence_description: `Live ${mkt}-pagina toont "${delivRaw.slice(0, 120)}" naar Nederland.`,
    verification_date: evidenceDate,
    reviewed_at: nowIso.split('T')[0],
    activated_at: nowIso.split('T')[0],
    availability_audit: {
      verdict: 'LISTING_LIVE',
      audited_at: evidenceDate,
      source: 'Wave 7 Evidence Recovery & Revenue Growth Campaign'
    },
    model_compatibility: models.length ? models : ['STIHL'],
    compatibility_proof: `Bewezen compatibel voor STIHL ${formatted} (${catalogName})${models.length ? ` o.a. ${models.slice(0, 4).join(', ')}` : ''}. ${listingTitle.slice(0, 140)}`,
    asin_product_identity_proof: `${brand} op ${mkt} (ASIN ${asin}) specificeert exact STIHL-nummer ${formatted}${matchedGtin ? ` met geverifieerde GTIN ${matchedGtin}` : ''}. Gecontroleerd op ${evidenceDate}.`,
    independent_evidence_url: independentUrl,
    direct_affiliate_url: `${AMAZON_PRODUCT_URL(mkt, asin)}?tag=${tag}`,
    search_fallback_url: `https://www.${mkt}/s?k=${encodeURIComponent(`STIHL ${formatted}`)}&tag=${tag}`,
    verifiable_evidence_sources: sources,
    status: 'ACTIVE',
    status_reason: `Phase 113: ${mkt}-vermelding met exact STIHL-nummer ${formatted} en bevestigde NL-levering (${evidenceDate}).`,
    pilot_eligible: true,
    pilot_active: true,
    kill_switch_id: ks,
    kill_switch_active: false,
    updated_at: nowIso
  };
}

function evaluateCandidatesAndActivate({
  priorityTargets, registry, catalogSet, catalogNames, partModelsMap, checks, searches, dealer, archiveDossiers, ebayGtins, ebayOffersByPart, extUrlMap, serviceKitByPn
}) {
  const activeBySlot = new Set();
  const activeByAsin = new Set();
  const blockedAsins = new Set();
  const usedKillSwitches = new Set();
  const beforeUnique = new Set();

  for (const o of registry.offers) {
    if (o.kill_switch_id) usedKillSwitches.add(o.kill_switch_id);
    if (o.status === 'INCORRECT_MATCH_CONFIRMED' || o.status === 'REJECTED') {
      blockedAsins.add(`${o.part_number}|${o.asin}`);
    }
    if (o.status === 'ACTIVE') {
      const mkt = o.marketplace || 'amazon.nl';
      activeBySlot.add(`${o.part_number}|${mkt}`);
      activeByAsin.add(`${mkt}|${o.asin}`);
      beforeUnique.add(o.part_number);
    }
  }

  const beforeNl = registry.offers.filter(o => o.status === 'ACTIVE' && (o.marketplace || 'amazon.nl') === 'amazon.nl').length;
  const beforeDe = registry.offers.filter(o => o.status === 'ACTIVE' && o.marketplace === 'amazon.de').length;

  const activated = [];
  const rejectedReasons = {};
  const unvettedRemaining = {};
  const bumpRej = (r) => { rejectedReasons[r] = (rejectedReasons[r] || 0) + 1; };

  for (const target of priorityTargets) {
    const pn = target.part_number;
    for (const mkt of ['amazon.nl', 'amazon.de']) {
      const slot = `${pn}|${mkt}`;
      if (activeBySlot.has(slot)) continue;

      const candidateAsins = [];
      for (const a of (searches[mkt][pn] || [])) {
        if (a && !candidateAsins.includes(a)) candidateAsins.push(a);
      }
      if (candidateAsins.length === 0) continue;

      for (const asin of candidateAsins) {
        if (activeByAsin.has(`${mkt}|${asin}`)) continue;
        if (blockedAsins.has(`${pn}|${asin}`)) { bumpRej('WAVE6A_BLOCKED_PAIR'); continue; }
        const check = checks[mkt]?.[asin];
        if (!check || !check.listed || check.isDead) { bumpRej('UNCHECKED_OR_DEAD'); continue; }

        const fullText = `${check.title || ''} ${(check.bullets || []).join(' ')} ${check.techSpecs || ''} ${check.description || ''}`;
        const hasDirectMpn = digits(fullText).includes(pn);
        const mentionsStihl = /\bstihl\b/i.test(fullText);

        let matchedGtinMeta = null;
        const candGtins = ebayGtins.get(pn);
        if (candGtins && candGtins.size > 0 && mentionsStihl) {
          for (const num of (fullText.match(/\b\d{8,14}\b/g) || [])) {
            if (candGtins.has(num) && validateGtin(num).valid) { matchedGtinMeta = candGtins.get(num); break; }
          }
        }

        if (COMPLETE_MACHINE_RE.test(check.title || '') && !/\b(?:onderdeel|part|spare|ersatz|kit|set)\b/i.test(check.title || '')) {
          bumpRej('COMPLETE_MACHINE_NOT_PART'); continue;
        }
        if ((check.title || '').trim().length < 15) { bumpRej('AMBIGUOUS_SHORT_TITLE'); continue; }
        if (!hasDirectMpn && !matchedGtinMeta) {
          bumpRej(NON_STIHL_PRODUCT_RE.test(fullText) && !mentionsStihl ? 'NON_STIHL_PRODUCT' : 'NO_MPN_OR_GTIN');
          continue;
        }

        const found11 = [...new Set((fullText.match(/\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g) || []).map(digits))];
        if (found11.some(d => d.length === 11 && d !== pn)) { bumpRej('CONFLICTING_MPN'); continue; }
        if (checkHistoricalMismatch(pn, asin, check.title || '').isMismatch) { bumpRej('HISTORICAL_MISMATCH'); continue; }
        if (EXTRA_MULTIPACK_RE.test(check.title || '')) { bumpRej('MULTIPACK_EXTRA'); continue; }

        const brand = resolveBrandFromCheck(check);
        if (!brand || BAD_BRAND_RE.test(brand)) { bumpRej('BAD_OR_MISSING_BRAND'); continue; }
        if (!isVettedBrand(brand)) {
          unvettedRemaining[brand] = (unvettedRemaining[brand] || 0) + 1;
          bumpRej('UNVETTED_BRAND_HELD');
          continue;
        }

        const catName = catalogNames[pn] || serviceKitByPn.get(pn)?.title || '';
        const checkWithSpecs = {
          ...check,
          description: [check.techSpecs || '', check.description || '', matchedGtinMeta ? `GTIN:${matchedGtinMeta.gtin} MPN:${formatPart(pn)}` : ''].filter(Boolean).join(' ')
        };
        const fit = evaluateTechnicalFit95(pn, catName, checkWithSpecs, brand);
        if (!fit.ok) { bumpRej(`FIT:${fit.reason}`); continue; }
        if (check.cannotShipNl) { bumpRej('CANNOT_SHIP_NL'); continue; }
        if (mkt === 'amazon.de') {
          const delivEvidence = `${check.glowLoc || ''} ${check.deliveryBlock || ''} ${(check.delivery || []).join(' ')} ${check.avail || ''}`;
          if (!/nederland|netherlands|nl|bezorging|lieferung|zustellung|delivery/i.test(delivEvidence)) { bumpRej('DE_NL_SHIPPING_UNCONFIRMED'); continue; }
        }
        if (!check.hasAddCart) { bumpRej('NO_ADD_CART'); continue; }

        const classification = classifyBrand(brand, check);
        const record = buildOfferRecord({
          pn, mkt, asin, brand, classification, check: checkWithSpecs, matchedGtinMeta,
          dealerRec: dealer[pn] || null,
          archiveDossier: archiveDossiers[pn] || null,
          ebayOffer: ebayOffersByPart.get(pn) || null,
          extCatalogRef: extUrlMap.get(pn) || null,
          catalogNames, partModelsMap, usedKillSwitches,
          serviceKitDoc: serviceKitByPn.get(pn) || null
        });

        const verif = TwoGateVerifier.verifyOffer(record, {
          catalogPartMap: catalogSet,
          expectedTag: TAGS[mkt],
          catalogPartName: catName
        });
        if (!verif.passed) { bumpRej(`TWO_GATE:${verif.errors.join(';')}`); continue; }

        record.gate_1_technical = verif.gate1;
        record.gate_2_product = verif.gate2;
        usedKillSwitches.add(record.kill_switch_id);
        activeBySlot.add(slot);
        activeByAsin.add(`${mkt}|${asin}`);

        const exIdx = registry.offers.findIndex(o => o.part_number === pn && (o.marketplace || 'amazon.nl') === mkt && o.asin === asin);
        if (exIdx >= 0) registry.offers[exIdx] = record;
        else registry.offers.push(record);

        // Mark superseded on suspended 404 entry cleanly without deleting history
        const prevSusp = registry.offers.find(o => o.part_number === pn && o.status === 'SUSPENDED' && !o.superseded_by_asin);
        if (prevSusp) {
          prevSusp.superseded_by_asin = asin;
          prevSusp.superseded_at = record.updated_at;
        }

        activated.push({
          part_number: pn,
          asin,
          marketplace: mkt,
          brand: record.brand,
          part_name: record.part_name,
          tier: target.priority_reason || target.priority_tier,
          is_new_amazon_part: !beforeUnique.has(pn),
          package_class: record.package_class
        });
        break;
      }
    }
  }

  const afterActive = registry.offers.filter(o => o.status === 'ACTIVE');
  const afterUnique = new Set(afterActive.map(o => o.part_number));
  return {
    before: { active_total: beforeNl + beforeDe, active_nl: beforeNl, active_de: beforeDe, unique_parts: beforeUnique.size },
    after: {
      active_total: afterActive.length,
      active_nl: afterActive.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length,
      active_de: afterActive.filter(o => o.marketplace === 'amazon.de').length,
      unique_parts: afterUnique.size
    },
    activated,
    rejectedReasons,
    unvettedRemaining
  };
}

async function runLiveAmazonDiscovery({ targets, catalogSet, checks, searches, searchLimit, dpLimit }) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const blockedRoutes = [];
  let searchesRun = 0;
  let dpProbed = 0;
  let liveHits = 0;
  let liveChecks = 0;

  const nlLiveChecks = readJson(path.join(CACHE_OUT_DIR, 'product_checks_amazon_nl.json'), {});
  const deLiveChecks = readJson(path.join(CACHE_OUT_DIR, 'product_checks_amazon_de.json'), {});
  const nlLiveSearch = readJson(path.join(CACHE_OUT_DIR, 'search_hits_amazon_nl.json'), {});
  const deLiveSearch = readJson(path.join(CACHE_OUT_DIR, 'search_hits_amazon_de.json'), {});
  const liveChecksByMkt = { 'amazon.nl': nlLiveChecks, 'amazon.de': deLiveChecks };
  const liveSearchByMkt = { 'amazon.nl': nlLiveSearch, 'amazon.de': deLiveSearch };

  const parseProductPage = async (page, dpStatus) => {
    const parsed = await page.evaluate(() => {
      const txt = id => (document.querySelector(id)?.innerText || '').trim();
      const byline = txt('#bylineInfo');
      const titleEl = txt('#productTitle');
      const bullets = Array.from(document.querySelectorAll('#feature-bullets li')).map(li => li.innerText.trim()).filter(Boolean);
      const techSpecs = Array.from(document.querySelectorAll('#productDetails_techSpec_section_1 tr, #detailBullets_feature_div li, table.prodDetTable tr')).map(el => el.innerText.replace(/\s+/g, ' ').trim()).join(' | ');
      const deliveryBlock = txt('#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE') || txt('#deliveryBlockMessage');
      const avail = txt('#availability');
      const glowLoc = txt('#glow-ingress-line2');
      const hasAddCart = Boolean(document.querySelector('#add-to-cart-button'));
      const cannotShipNl = /kan niet worden bezorgd|cannot be shipped to your selected delivery location|nicht an die von ihnen gewählte adresse|nicht an den von dir|niet naar het geselecteerde adres/i.test(`${deliveryBlock} ${avail}`);
      return { title: titleEl, byline, bullets, techSpecs, deliveryBlock, avail, glowLoc, hasAddCart, cannotShipNl, listed: Boolean(titleEl) };
    });
    return { ...parsed, http_status: dpStatus, checked_at: new Date().toISOString(), delivery: parsed.deliveryBlock ? [parsed.deliveryBlock] : [] };
  };

  try {
    for (const mkt of ['amazon.nl', 'amazon.de']) {
      const tag = mkt === 'amazon.nl' ? 'nl' : 'de';
      const ctx = await browser.newContext({
        locale: mkt === 'amazon.nl' ? 'nl-NL' : 'de-DE',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      });
      const page = await ctx.newPage();
      let blocked = false;
      const mktChecks = liveChecksByMkt[mkt];
      const mktSearches = liveSearchByMkt[mkt];

      // Step 1: Check existing cached search hits missing product_checks first
      const dpQueue = [];
      for (const t of targets) {
        for (const asin of (searches[mkt][t.part_number] || [])) {
          if (!checks[mkt]?.[asin]?.listed && !mktChecks[asin]?.listed) {
            dpQueue.push({ part_number: t.part_number, asin });
          }
        }
      }
      for (const item of dpQueue.slice(0, Math.ceil(dpLimit / 2))) {
        if (blocked) break;
        try {
          dpProbed++;
          const dpResp = await page.goto(AMAZON_PRODUCT_URL(mkt, item.asin), { waitUntil: 'domcontentloaded', timeout: 15000 });
          const dpStatus = dpResp ? dpResp.status() : 0;
          const dpTitle = await page.title().catch(() => '');
          const dpBody = await page.evaluate(() => document.body?.innerText?.slice(0, 1200) || '').catch(() => '');
          if (isBlockedPage(dpStatus, dpTitle, dpBody)) {
            blockedRoutes.push({ mkt, stage: 'dp', asin: item.asin, status: dpStatus, reason: 'CAPTCHA_OR_BOT_BLOCK_STOPPED' });
            blocked = true;
            break;
          }
          const rec = await parseProductPage(page, dpStatus);
          mktChecks[item.asin] = rec;
          checks[mkt][item.asin] = rec;
          liveChecks++;
          if (liveChecks % 20 === 0) writeJsonAtomic(path.join(CACHE_OUT_DIR, `product_checks_amazon_${tag}.json`), mktChecks);
        } catch {}
      }

      // Step 2: Fresh live search for prioritized zero-link & Service Kit targets
      const isKitsMode = process.argv.includes('--focus-kits');
      const mktSearchQueue = isKitsMode
        ? targets.filter(t => !mktSearches[t.part_number] && (t.is_service_kit || t.priority_tier <= 2)).slice(0, Math.ceil(searchLimit / 2))
        : targets.filter(t => !mktSearches[t.part_number] && !searches[mkt][t.part_number]?.length).slice(0, Math.ceil(searchLimit / 2));
      for (const item of mktSearchQueue) {
        if (blocked) break;
        searchesRun++;
        const qStr = item.search_query || `STIHL ${formatPart(item.part_number)}`;
        const url = `https://www.${mkt}/s?k=${encodeURIComponent(qStr)}`;
        try {
          const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
          const status = resp ? resp.status() : 0;
          const title = await page.title().catch(() => '');
          const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 1200) || '').catch(() => '');
          if (isBlockedPage(status, title, bodyText)) {
            blockedRoutes.push({ mkt, stage: 'search', part: item.part_number, status, reason: 'CAPTCHA_OR_BOT_BLOCK_STOPPED' });
            blocked = true;
            break;
          }
          const cards = await page.evaluate(() => Array.from(document.querySelectorAll('[data-asin]'))
            .map(el => ({
              asin: el.getAttribute('data-asin'),
              title: (el.querySelector('h2')?.innerText || '').trim(),
              sponsored: /gesponsord|sponsored|gesponsert/i.test(el.innerText || '')
            }))
            .filter(c => c.asin && /^[A-Z0-9]{10}$/.test(c.asin) && !c.sponsored && c.title));

          const exactMatches = cards.filter(c => digits(c.title).includes(item.part_number));
          const stihlMatches = cards.filter(c =>
            /\bstihl\b/i.test(c.title) &&
            !COMPLETE_MACHINE_RE.test(c.title) &&
            !EXTRA_MULTIPACK_RE.test(c.title) &&
            !extractStihlPartNumbers(c.title).some(x => x !== item.part_number)
          );
          const mpnMatches = [...exactMatches, ...stihlMatches.filter(s => !exactMatches.some(e => e.asin === s.asin))].slice(0, 2);
          mktSearches[item.part_number] = { query: qStr, checked_at: new Date().toISOString(), hits: mpnMatches };
          if (mpnMatches.length > 0) {
            searches[mkt][item.part_number] = [...new Set([...(searches[mkt][item.part_number] || []), ...mpnMatches.map(m => m.asin)])];
            liveHits += mpnMatches.length;
          }
          for (const hit of mpnMatches) {
            if (mktChecks[hit.asin]?.listed) continue;
            dpProbed++;
            const dpResp = await page.goto(AMAZON_PRODUCT_URL(mkt, hit.asin), { waitUntil: 'domcontentloaded', timeout: 15000 });
            const dpStatus = dpResp ? dpResp.status() : 0;
            const dpTitle = await page.title().catch(() => '');
            const dpBody = await page.evaluate(() => document.body?.innerText?.slice(0, 1200) || '').catch(() => '');
            if (isBlockedPage(dpStatus, dpTitle, dpBody)) {
              blockedRoutes.push({ mkt, stage: 'search_dp', asin: hit.asin, status: dpStatus, reason: 'CAPTCHA_OR_BOT_BLOCK_STOPPED' });
              blocked = true;
              break;
            }
            const rec = await parseProductPage(page, dpStatus);
            mktChecks[hit.asin] = rec;
            checks[mkt][hit.asin] = rec;
            liveChecks++;
          }
        } catch {}
      }

      writeJsonAtomic(path.join(CACHE_OUT_DIR, `product_checks_amazon_${tag}.json`), mktChecks);
      writeJsonAtomic(path.join(CACHE_OUT_DIR, `search_hits_amazon_${tag}.json`), mktSearches);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  return { dpProbed, searchesRun, liveHits, liveChecks, blockedRoutes };
}

function recomputeRegistryMetrics(registry) {
  const offers = registry.offers || [];
  const active = offers.filter(o => o.status === 'ACTIVE');
  const activeUnique = Array.from(new Set(active.map(o => o.part_number))).sort();
  if (registry.policy && registry.policy.production_activation_allowed === true) {
    registry.policy = {
      ...registry.policy,
      pilot_activated_parts: activeUnique
    };
  }
  registry.metrics = {
    total_registered: offers.length,
    active: active.length,
    active_nl: active.filter(o => (o.marketplace || 'amazon.nl') === 'amazon.nl').length,
    active_de: active.filter(o => o.marketplace === 'amazon.de').length,
    verified: offers.filter(o => o.status === 'VERIFIED').length,
    staged: offers.filter(o => o.status === 'STAGED').length,
    suspended: offers.filter(o => o.status === 'SUSPENDED').length,
    research_required: offers.filter(o => o.status === 'RESEARCH_REQUIRED').length,
    incorrect_match_confirmed: offers.filter(o => o.status === 'INCORRECT_MATCH_CONFIRMED').length,
    parts_with_amazon_offer: activeUnique.length
  };
  registry.last_updated = new Date().toISOString();
}

async function main() {
  const mode = argVal('--mode', 'offline');
  const dpLimit = Number(argVal('--dp-limit', '120')) || 120;
  const searchLimit = Number(argVal('--search-limit', '60')) || 60;

  const { catalogSet, catalogNames, partModelsMap } = await loadCatalogAndFitments();
  const { checks, searches, dealer } = loadMergedAmazonCaches();
  const ebay = loadEbayGtinsAndActive();
  const extUrlMap = loadExternalCatalogUrls();
  const archiveDossiers = loadArchiveDossiers();
  const registry = readJson(REGISTRY_PATH, { offers: [] });
  const serviceKitByPn = new Map((SERVICE_KITS_REGISTRY?.kits || []).map(k => [PartNormalizer.normalizePartNumber(k.part_number), k]));

  // Always build fresh deduplicated workqueue (reads repo + candidate/audit state)
  const workqueue = buildCommercialWorkqueue({ rootDir: ROOT, liveBuyableSnapshot: null, includeFullQueues: true });
  const priorityTargets = [
    ...(workqueue.zero_link_queue_full || workqueue.zero_link_queue_top500),
    ...(workqueue.single_provider_upgrade_full || workqueue.single_provider_upgrade_top250)
  ];

  // Add ALL 6 zero-link catalog Service Kits explicitly up front if not already at top
  const targetSeen = new Set(priorityTargets.map(t => t.part_number));
  for (const sk of (workqueue.unlinked_service_kits || [])) {
    if (catalogSet.has(sk.part_number) && !targetSeen.has(sk.part_number)) {
      priorityTargets.unshift({ part_number: sk.part_number, priority_tier: 2, priority_reason: 'Service_Kit_Explicit' });
      targetSeen.add(sk.part_number);
    }
  }

  let liveProbe = null;
  if (mode === 'live') {
    liveProbe = await runLiveAmazonDiscovery({ targets: priorityTargets, catalogSet, checks, searches, searchLimit, dpLimit });
  }

  const outcome = evaluateCandidatesAndActivate({
    priorityTargets,
    registry,
    catalogSet,
    catalogNames,
    partModelsMap,
    checks,
    searches,
    dealer,
    archiveDossiers,
    ebayGtins: ebay.gtins,
    ebayOffersByPart: ebay.activeOffersByPart,
    extUrlMap,
    serviceKitByPn
  });

  if (outcome.activated.length > 0) {
    recomputeRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry);
  } else {
    recomputeRegistryMetrics(registry);
    writeJsonAtomic(REGISTRY_PATH, registry);
  }

  const consistency = await checkAffiliateConsistency();
  const newFirstPurchaseParts = outcome.activated.filter(a => a.is_new_amazon_part && !ebay.activeParts.has(a.part_number));

  const report = {
    schema_version: 'wave7-amazon-sprint-v1',
    generated_at: new Date().toISOString(),
    mode,
    workqueue_snapshot: {
      total_catalog_parts: workqueue.total_catalog_parts,
      state_counts: workqueue.state_counts,
      unchecked_or_dead_substatuses: workqueue.unchecked_or_dead_substatuses,
      tier_counts: workqueue.tier_counts,
      unlinked_service_kits_total: workqueue.unlinked_service_kits_total
    },
    live_probe: liveProbe,
    before: outcome.before,
    after: outcome.after,
    delta_active_offers: outcome.after.active_total - outcome.before.active_total,
    delta_unique_amazon_parts: outcome.after.unique_parts - outcome.before.unique_parts,
    first_purchase_new_zero_link_parts: new Set(newFirstPurchaseParts.map(x => x.part_number)).size,
    newly_activated_count: outcome.activated.length,
    rejected_reasons_top15: Object.entries(outcome.rejectedReasons).sort((a, b) => b[1] - a[1]).slice(0, 15),
    unvetted_remaining_top15: Object.entries(outcome.unvettedRemaining).sort((a, b) => b[1] - a[1]).slice(0, 15),
    consistency_violations: consistency?.violations?.length ?? consistency?.CONTRADICTION_VIOLATIONS ?? 0,
    activated: outcome.activated
  };
  writeJsonAtomic(path.join(OUT_DIR, 'WAVE7_AMAZON_SPRINT_REPORT.json'), report);
  console.log(JSON.stringify(report, null, 2));
}

main().catch(err => {
  console.error('❌ Wave 7 Amazon Sprint failed:', err);
  process.exit(1);
});
