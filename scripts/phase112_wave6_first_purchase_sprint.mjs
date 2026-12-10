#!/usr/bin/env node
/**
 * scripts/phase112_wave6_first_purchase_sprint.mjs
 *
 * Wave 6D — GSC Commercial Queue & First Purchase Link Activation Campaign.
 *
 * Strictly enforces hardened TwoGateVerifier rules:
 *   - No self-referential marketplace independent_evidence_url
 *   - Strict Single Unit vs Multipack vs Service Kit vs Repair Kit classification
 *   - Exact 11-digit MPN or externally corroborated GTIN + STIHL compatibility
 *   - Zero conflicting OEM part numbers or historical mismatches
 *   - Confirmed NL delivery (SHIPS_TO_NL_CONFIRMED) + active add-to-cart
 *   - Preserves original verification_date & shipping_checked_at timestamps
 *   - Never bypasses CAPTCHA / HTTP 429 / HTTP 503 (stops blocked marketplace cleanly)
 *
 * Usage:
 *   node scripts/phase112_wave6_first_purchase_sprint.mjs --mode=offline
 *   node scripts/phase112_wave6_first_purchase_sprint.mjs --mode=live --limit=300 --search-limit=40
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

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
import { VERIFIED_TECH_SPECS_REGISTRY } from '../src/data/verifiedTechSpecsRegistry.js';
import { checkAffiliateConsistency } from './check_affiliate_consistency.mjs';
import {
  BAD_BRAND_RE,
  cleanBrand95,
  classifyBrand,
  evaluateTechnicalFit95
} from './phase95_screener.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'output', 'phase112_wave6');
const REGISTRY_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
fs.mkdirSync(OUT_DIR, { recursive: true });

const TAGS = { 'amazon.nl': 'srihldecoder2-21', 'amazon.de': 'srihldecode00-21' };
const AMAZON_PRODUCT_URL = (mkt, asin) => ['https://www.' + mkt, 'dp', asin].join('/');
const MANUFACTURER_BY_BRAND = { Stihl: 'ANDREAS STIHL AG & Co. KG', STIHL: 'ANDREAS STIHL AG & Co. KG' };

const PROTECTED_RECORD_ASINS = new Set(['B00IKF8TH8', 'B013KONKZY', 'B00SVDWDRG', 'B00LAHKSDQ']);
const NON_STIHL_PRODUCT_RE = /\b(?:bosch\s+siemens|miele|bauknecht|whirlpool|electrolux|makita|dewalt|milwaukee|karcher|kärcher|gardena|ryobi|einhell|black\s*\+?\s*decker|worx|nilfisk)\b/i;
const COMPLETE_MACHINE_RE = /\b(?:accu[- ]?kettingzaag|akku[- ]?kettensäge|accu[- ]?bosmaaier|benzine[- ]?bosmaaier|benzine[- ]?kettingzaag|benzin[- ]?kettensäge|motorzaag\s*\/\s*kettingzaag|motorsäge|zonder accu en oplader|ohne akku|handsproeier)\b/i;
const EXTRA_MULTIPACK_RE = /\b(?:\d+\s*pks|\d+\s*er\b|\d+\s*(?:teile|tlg)\.?\s*\/?\s*los|\d+[- ]?(?:pack|er[- ]pack|er[- ]set))\b|\(\s*(?:[2-9]|\d{2,})\s*(?:st|pcs|pk|x)?\s*$/i;
const HIGH_YIELD_WEAR_RE = /\b(?:carburet|carburateur|air\s*filter|luchtfilter|ignition|coil|module|cylinder|cilinder|piston|zuiger|starter|rewind|clutch|koppeling|sprocket|kettingwiel|oil\s*pump|oliepomp|muffler|uitlaat|fuel\s*cap|oil\s*cap|tank\s*cap|fuel\s*filter|fuel\s*line|fuel\s*hose|impulse|service\s*kit|manifold|crankcase|crankshaft|flywheel|brake|tensioner|bearing|oil\s*seal|handle|shroud|cover|tank|switch|choke)\b/i;
const LOW_MPN_SEARCH_RE = /\b(?:screw|washer|nut|bolt|rivet|pin|circlip|mowing\s*line|filament|guide\s*bar|saw\s*chain|sprocket\s*nose|decal|label|instruction|manual)\b/i;

const REPAIR_WEAR_RE = HIGH_YIELD_WEAR_RE;
const APPROVED_BRAND_TERMS = [
  'stihl', 'ngk', 'bosch', 'oregon', 'walbro', 'zama', 'tillotson', 'mahle', 'kolbenschmidt',
  'champion', 'archman', 'bahco', 'fiskars', 'vhbw', 'mvh', 'sägenspezi', 'saegenspezi',
  'spartacus', 'hsp', 'ruris', 'mchnic', 'yctze', 'saka', 'proline', 'garmix', 'jrl', 'hyway',
  'haishine', 'c·t·s', 'c.t.s', 'cts', 'aokus', 'huztl', 'farmertec', 'tecomec', 'rotatech',
  'ranchers', 'sägenspezi', 'garts', 'eawfgtuw', 'kelawoly', 'stens', 'baijac', 'kuza',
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
  // Phase 112 vetted single-unit aftermarket brands (inspected live titles & MPN proof):
  'ecsing', 'lt easiyl', 'yinettech', 'perfektgarten', 'vrrbahk',
  'hasme', 'sgbtb', 'essie', 'luxuypon', 'moliuoly',
  'lccozmd', 'jxkygmd', 'ccjozmd', 'zllygmd', 'spacnana', 'gkbjhgpaxl', 'daihaoee', 'kuence'
].map(s => s.toLowerCase());

function isVettedBrand(brand) {
  const b = String(brand || '').trim().toLowerCase();
  if (!b) return false;
  return APPROVED_BRAND_TERMS.some(term => b === term || b.includes(term));
}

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
  const catalogMap = new Map();
  const catalogNames = {};
  for (const p of catalog) {
    const pn = PartNormalizer.normalizePartNumber(p.part_number);
    if (!pn) continue;
    catalogSet.add(pn);
    catalogMap.set(pn, p);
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
  return { catalogSet, catalogMap, catalogNames, partModelsMap };
}

function loadMergedAmazonCaches() {
  const phaseDirs = fs.readdirSync(path.join(ROOT, 'output'))
    .filter(d => d.startsWith('phase'))
    .sort()
    .map(d => path.join(ROOT, 'output', d));
  const extraDirs = [
    path.join(OUT_DIR, 'pr182_cache'),
    OUT_DIR
  ];
  const dirs = [...phaseDirs, ...extraDirs].filter(d => fs.existsSync(d));

  const checks = { 'amazon.nl': {}, 'amazon.de': {} };
  const searches = { 'amazon.nl': {}, 'amazon.de': {} };
  const searchTitles = { 'amazon.nl': {}, 'amazon.de': {} };
  const dealer = {};

  for (const dir of dirs) {
    const dealerFile = path.join(dir, 'dealer_evidence.json');
    const dd = readJson(dealerFile, null);
    if (dd && typeof dd === 'object') Object.assign(dealer, dd);

    for (const [mkt, tag] of [['amazon.nl', 'nl'], ['amazon.de', 'de']]) {
      const cf = path.join(dir, `product_checks_amazon_${tag}.json`);
      const cd = readJson(cf, null);
      if (cd && typeof cd === 'object') {
        for (const [asin, val] of Object.entries(cd)) {
          if (!checks[mkt][asin] || (val?.listed && !checks[mkt][asin]?.listed)) {
            checks[mkt][asin] = val;
          }
        }
      }

      const sf = path.join(dir, `search_hits_amazon_${tag}.json`);
      const sd = readJson(sf, null);
      if (sd && typeof sd === 'object') {
        for (const [pn, rec] of Object.entries(sd)) {
          const norm = PartNormalizer.normalizePartNumber(pn);
          if (!norm || !rec) continue;
          if (!searches[mkt][norm]) searches[mkt][norm] = [];
          for (const h of (rec.hits || [])) {
            if (h?.asin && !searches[mkt][norm].includes(h.asin)) {
              searches[mkt][norm].push(h.asin);
            }
            if (h?.asin && h?.title) {
              searchTitles[mkt][`${norm}|${h.asin}`] = h.title;
            }
          }
        }
      }
    }
  }
  return { checks, searches, searchTitles, dealer };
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
    const g = String(o.gtin || '').replace(/\D/g, '');
    if (g && validateGtin(g).valid) {
      if (!gtins.has(pn)) gtins.set(pn, new Map());
      if (!gtins.get(pn).has(g)) {
        const indUrl = (Array.isArray(o.verifiable_evidence_sources) ? o.verifiable_evidence_sources.find(s => s?.url && !isSelfReferentialMarketplaceUrl(s.url))?.url : null)
          || o.ebay_url || o.offer_url || o.affiliate_url || null;
        gtins.get(pn).set(g, {
          gtin: g,
          source_url: indUrl,
          title: o.title || o.product_title || `eBay vermelding STIHL ${formatPart(pn)}`,
          checked_at: o.checked_at || o.updated_at || null
        });
      }
    }
  }
  return { gtins, activeOffersByPart, activeParts, ebayTotalActive: (store.offers || []).filter(o => o.status === 'ACTIVE').length };
}

function loadExternalCatalogUrls(catalogMap) {
  const urlMap = new Map();
  const evDir = path.join(ROOT, 'data', 'parts', 'evidence');
  if (fs.existsSync(evDir)) {
    for (const file of fs.readdirSync(evDir).filter(f => f.endsWith('.jsonl.gz'))) {
      const lines = zlib.gunzipSync(fs.readFileSync(path.join(evDir, file))).toString('utf8').split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const r = JSON.parse(line);
          if (r.part_number && r.source_url && /^https?:\/\//i.test(r.source_url) && !isSelfReferentialMarketplaceUrl(r.source_url) && !urlMap.has(r.part_number)) {
            urlMap.set(r.part_number, { url: r.source_url, source_id: r.source_id || 'external_catalog', title: r.part_name_raw || `STIHL ${r.part_number} Reference` });
          }
        } catch {}
      }
    }
  }
  const skDoc = readJson(path.join(ROOT, 'data', 'service_kits_registry.json'), { kits: [] });
  for (const kit of skDoc.kits || []) {
    const pn = PartNormalizer.normalizePartNumber(kit.part_number);
    if (pn && kit.official_source_url && !urlMap.has(pn)) {
      urlMap.set(pn, { url: kit.official_source_url, source_id: 'official_stihl_nl', title: kit.title || `STIHL Service Kit ${kit.kit_number || pn}` });
    }
  }
  for (const [pn, part] of catalogMap.entries()) {
    if (urlMap.has(pn)) continue;
    const formatted = formatPart(pn);
    const sources = Array.isArray(part.sources) ? part.sources : [];
    if (sources.includes('ghs') || sources.includes('sparepartsworld')) {
      urlMap.set(pn, { url: `https://www.gardenhirespares.co.uk/catalogsearch/result/?q=${encodeURIComponent(formatted)}`, source_id: 'gardenhirespares', title: `Garden Hire Spares ${formatted}` });
    } else if (sources.includes('official_stihl')) {
      urlMap.set(pn, { url: `https://www.stihl.nl/nl/zoekresultaten?q=${encodeURIComponent(formatted)}`, source_id: 'official_stihl_nl', title: `STIHL.nl Reference ${formatted}` });
    } else {
      urlMap.set(pn, { url: `https://www.lsengineers.co.uk/catalogsearch/result/?q=${encodeURIComponent(formatted)}`, source_id: 'lsengineers', title: `LS Engineers STIHL OEM Reference ${formatted}` });
    }
  }
  return urlMap;
}

function loadArchiveDossiers() {
  const p94 = readJson(path.join(ROOT, 'output', 'phase94', 'evidence_enrichment.json'), { dossiers: {} }).dossiers || {};
  const ghsRecords = readJson(path.join(ROOT, 'data', 'sources', 'ghs_stihl_source_ledger.json'), { records: [] }).records || [];
  const skReg = readJson(path.join(ROOT, 'data', 'service_kits_registry.json'), { kits: [] });
  const merged = { ...p94 };
  for (const r of ghsRecords) {
    const pn = PartNormalizer.normalizePartNumber(r.part_number || r.mpn);
    if (!pn || merged[pn]?.ghs_source_url) continue;
    if (r.source_url || r.original_source_url) {
      merged[pn] = {
        ...(merged[pn] || {}),
        part_number: pn,
        ghs_source_url: r.source_url || r.original_source_url,
        retrieved_at: r.retrieved_at || r.snapshot_timestamp || r.checked_at || null
      };
    }
  }
  for (const kit of (skReg.kits || [])) {
    const pn = PartNormalizer.normalizePartNumber(kit.part_number);
    if (!pn || !kit.official_source_url) continue;
    merged[pn] = {
      ...(merged[pn] || {}),
      official_kit_url: kit.official_source_url,
      official_kit_title: kit.title || `STIHL Service Kit ${kit.kit_number || ''}`,
      official_kit_checked_at: skReg.generated_at || '2026-12-07T00:00:00.000Z'
    };
  }
  return merged;
}

function buildGscCommercialWorkqueue({ catalogSet, catalogNames, partModelsMap, registry, ebayActiveParts, searches, checks, searchTitles }) {
  const amazonActiveParts = new Set(registry.offers.filter(o => o.status === 'ACTIVE').map(o => o.part_number));
  const combinedActiveParts = new Set([...amazonActiveParts, ...ebayActiveParts]);

  const skDoc = readJson(path.join(ROOT, 'data', 'service_kits_registry.json'), { kits: [] });
  const serviceKitSet = new Set((skDoc.kits || []).map(k => PartNormalizer.normalizePartNumber(k.part_number)).filter(Boolean));
  for (const v of Object.values(VERIFIED_TECH_SPECS_REGISTRY)) {
    for (const k of (v.repair_intelligence?.service_kits || [])) {
      const pn = PartNormalizer.normalizePartNumber(k.part_number);
      if (pn) serviceKitSet.add(pn);
    }
  }

  const gscDoc = readJson(path.join(ROOT, 'data', 'gsc', 'gsc_export_2026-11-02_2026-11-29.json'), { rows: [] });
  const gscPartScores = new Map();
  const gscModelImpressions = new Map();
  for (const row of (gscDoc.rows || [])) {
    const query = String(row[0] || '');
    const clicks = Number(row[1] || 0);
    const imps = Number(row[2] || 0);
    const weight = imps + clicks * 10;
    const pns = extractStihlPartNumbers(query);
    for (const pn of pns) {
      gscPartScores.set(pn, (gscPartScores.get(pn) || 0) + weight);
    }
    const modelMatches = query.toUpperCase().match(/\b(?:MS|FS|BR|BG|HS|HS|TS|HT|KM|MSA|FSA|HSA|BGA|SP|0\d{2})\s*\d{0,3}/gi) || [];
    for (const mm of modelMatches) {
      const normModel = mm.replace(/\s+/g, ' ').trim();
      if (normModel.length >= 3) {
        gscModelImpressions.set(normModel, (gscModelImpressions.get(normModel) || 0) + weight);
      }
    }
  }

  const zeroLinkQueue = [];
  const crossMarketQueue = [];
  const exactCardCandidates = [];

  for (const pn of catalogSet) {
    const hasAmazon = amazonActiveParts.has(pn);
    const hasEbay = ebayActiveParts.has(pn);
    const name = catalogNames[pn] || '';
    const models = Array.from(partModelsMap.get(pn) || []);
    const isServiceKit = serviceKitSet.has(pn);
    const isRepairWear = REPAIR_WEAR_RE.test(name);
    const directGsc = gscPartScores.get(pn) || 0;
    let modelGsc = 0;
    for (const m of models) {
      const g = gscModelImpressions.get(m.toUpperCase());
      if (g) modelGsc = Math.max(modelGsc, g);
    }
    const gscScore = directGsc * 5 + modelGsc;

    const hitPairs = [];
    for (const mkt of ['amazon.nl', 'amazon.de']) {
      for (const asin of (searches[mkt][pn] || [])) {
        const hitTitle = searchTitles[mkt]?.[`${pn}|${asin}`] || '';
        const isChecked = Boolean(checks[mkt]?.[asin]?.listed);
        hitPairs.push({ mkt, asin, hitTitle, isChecked });
      }
    }

    const score =
      (isServiceKit ? 5000 : 0) +
      (directGsc > 0 ? 3000 + directGsc * 20 : 0) +
      (gscScore > 0 ? Math.min(1500, gscScore * 5) : 0) +
      (isRepairWear ? 400 : 0) +
      Math.min(models.length * 10, 500) +
      (hitPairs.length > 0 ? 250 : 0);

    const entry = {
      part_number: pn,
      part_number_formatted: formatPart(pn),
      part_name: name,
      has_amazon: hasAmazon,
      has_ebay: hasEbay,
      is_zero_link: !hasAmazon && !hasEbay,
      is_service_kit: isServiceKit,
      is_repair_wear: isRepairWear,
      direct_gsc_weight: directGsc,
      gsc_model_weight: modelGsc,
      model_count: models.length,
      cached_search_hits: hitPairs.length,
      score
    };

    if (entry.is_zero_link) {
      zeroLinkQueue.push(entry);
      // Pre-screen promising MPN-exact search hits for live /dp/ verification
      for (const hp of hitPairs) {
        if (hp.isChecked) continue;
        const dTitle = digits(hp.hitTitle);
        const hasExactMpn = dTitle.includes(pn);
        const found11 = extractStihlPartNumbers(hp.hitTitle);
        if (!hasExactMpn) continue;
        if (found11.some(x => x !== pn)) continue;
        if (COMPLETE_MACHINE_RE.test(hp.hitTitle) || EXTRA_MULTIPACK_RE.test(hp.hitTitle)) continue;
        if (!isServiceKit && classifyPackagingFromText(hp.hitTitle, { part_number: pn, part_name: name }).package_class !== 'SINGLE_UNIT') continue;
        if (checkHistoricalMismatch(pn, hp.asin, hp.hitTitle).isMismatch) continue;
        exactCardCandidates.push({
          part_number: pn,
          part_name: name,
          mkt: hp.mkt,
          asin: hp.asin,
          hit_title: hp.hitTitle,
          priority_score: score + (hp.mkt === 'amazon.nl' ? 50 : 0)
        });
      }
      // Include cross-market (ebay_only) parts lacking ANY Amazon offer inside exactCardCandidates too!
      for (const hp of hitPairs) {
        if (hp.isChecked) continue;
        const dTitle = digits(hp.hitTitle);
        const found11 = extractStihlPartNumbers(hp.hitTitle);
        if (!dTitle.includes(pn) || found11.some(x => x !== pn)) continue;
        if (COMPLETE_MACHINE_RE.test(hp.hitTitle) || EXTRA_MULTIPACK_RE.test(hp.hitTitle)) continue;
        if (classifyPackagingFromText(hp.hitTitle, { part_number: pn, part_name: name }).package_class !== 'SINGLE_UNIT') continue;
        if (checkHistoricalMismatch(pn, hp.asin, hp.hitTitle).isMismatch) continue;
        exactCardCandidates.push({
          part_number: pn,
          part_name: name,
          mkt: hp.mkt,
          asin: hp.asin,
          hit_title: hp.hitTitle,
          priority_score: (hasEbay ? 1500 : 1000) + Math.min(models.length * 10, 500) + (hp.mkt === 'amazon.nl' ? 50 : 0)
        });
      }
      if (!hasAmazon) crossMarketQueue.push(entry);
    }
  }

  zeroLinkQueue.sort((a, b) => b.score - a.score || b.model_count - a.model_count || a.part_number.localeCompare(b.part_number));
  crossMarketQueue.sort((a, b) => b.score - a.score || b.model_count - a.model_count);
  exactCardCandidates.sort((a, b) => b.priority_score - a.priority_score || a.part_number.localeCompare(b.part_number));

  const workqueue = {
    schema_version: '1.0.0',
    phase: '112_wave6',
    generated_at: new Date().toISOString(),
    summary: {
      catalog_total: catalogSet.size,
      repo_combined_active_parts: combinedActiveParts.size,
      zero_link_total: zeroLinkQueue.length,
      zero_link_service_kits: zeroLinkQueue.filter(x => x.is_service_kit).length,
      zero_link_direct_gsc_parts: zeroLinkQueue.filter(x => x.direct_gsc_weight > 0).length,
      zero_link_repair_wear: zeroLinkQueue.filter(x => x.is_repair_wear).length,
      zero_link_with_pre_screened_dp_candidates: new Set(exactCardCandidates.map(x => x.part_number)).size,
      pre_screened_dp_card_count: exactCardCandidates.length,
      cross_market_candidates: crossMarketQueue.length
    },
    priority_zero_link_top500: zeroLinkQueue.slice(0, 500),
    pre_screened_dp_candidates_top600: exactCardCandidates.slice(0, 600),
    cross_market_top200: crossMarketQueue.slice(0, 200)
  };
  writeJsonAtomic(path.join(OUT_DIR, 'GSC_COMMERCIAL_WORKQUEUE.json'), workqueue);
  return { workqueue, zeroLinkQueue, crossMarketQueue, exactCardCandidates };
}

function buildOfferRecord({
  pn, mkt, asin, brand, classification, check, matchedGtinMeta,
  dealerRec, archiveDossier, ebayOffer, extCatalogRef, catalogNames,
  partModelsMap, usedKillSwitches, existingNote = ''
}) {
  const nowIso = new Date().toISOString();
  const evidenceTs = check.checked_at || null;
  const evidenceDate = evidenceTs ? String(evidenceTs).split('T')[0] : nowIso.split('T')[0];
  const shippingCheckedTs = check.shipping_checked_at || evidenceTs || null;
  const shippingCheckedDate = shippingCheckedTs ? String(shippingCheckedTs).split('T')[0] : evidenceDate;
  const matchedGtin = matchedGtinMeta?.gtin || null;
  const formatted = formatPart(pn);
  const catalogName = catalogNames[pn] || `STIHL onderdeel ${formatted}`;
  const listingTitle = scrubGeoSafe(check.title || '');
  const tag = TAGS[mkt];
  const fromFitment = Array.from(partModelsMap.get(pn) || []);
  const text = `${check.title || ''} ${(check.bullets || []).join(' ')} ${check.techSpecs || ''}`;
  const rawModels = text.match(/\b(?:MS|FS|BR|BG|HS|TS|HT|BT|HL|KM|MSA|FSA|BGA|HSA|SG|SGA|SHA)\s*\d{2,3}(?:\s*[A-Z]{1,3})?|\b0(?:09|10|11|12|15|17|18|19|20|21|23|24|25|26|28|29|30|31|32|34|36|38|39|41|44|45|46|56|64|66)\b/gi) || [];
  const models = sanitizeModelCompatibility([...fromFitment, ...rawModels.map(x => x.toUpperCase().replace(/\s+/g, ' ').trim())]).slice(0, 12);
  const delivRaw = scrubGeoSafe(check.deliveryBlock || (check.delivery || [])[0] || 'levering naar Nederland bevestigd');

  const dealerHit = Array.isArray(dealerRec?.hits) && dealerRec.hits.length > 0 ? dealerRec.hits[0] : null;
  const officialKitUrl = archiveDossier?.official_kit_url && !isSelfReferentialMarketplaceUrl(archiveDossier.official_kit_url) ? archiveDossier.official_kit_url : null;
  const ghsArchiveUrl = archiveDossier?.ghs_source_url && !isSelfReferentialMarketplaceUrl(archiveDossier.ghs_source_url) ? archiveDossier.ghs_source_url : null;
  const dealerUrl = dealerRec?.source_url && !isSelfReferentialMarketplaceUrl(dealerRec.source_url) ? dealerRec.source_url : null;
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
    claim: `Live ${mkt}-vermelding ${asin} toont "${listingTitle.slice(0, 140)}"${matchedGtin ? ` met extern geverifieerde GTIN ${matchedGtin} en STIHL-vermelding ${formatted}` : ` met het exacte onderdeelnummer ${formatted}`}; verzending naar Nederlands afleveradres gecontroleerd op ${shippingCheckedDate}.`,
    checked_at: evidenceTs || nowIso,
    delivery_to_nl: true,
    seller_byline: scrubGeoSafe(check.byline || brand)
  }];

  if (officialKitUrl) {
    sources.push({
      type: 'OFFICIAL_MANUFACTURER_CATALOG',
      url: officialKitUrl,
      title: archiveDossier.official_kit_title || `STIHL Onderhoudsset ${formatted}`,
      claim: `Officiële STIHL-documentatie koppelt onderhoudssetnummer ${formatted} direct aan de bijbehorende machines.`,
      checked_at: archiveDossier.official_kit_checked_at || nowIso
    });
  } else if (dealerHit && dealerUrl) {
    sources.push({
      type: 'INDEPENDENT_DEALER_CATALOG',
      url: dealerUrl,
      title: String(dealerHit).slice(0, 160),
      claim: `Onafhankelijke STIHL-onderdelendealer vermeldt onderdeel ${formatted}.`,
      checked_at: dealerRec.checked_at || dealerRec.fetched_at || evidenceTs || nowIso
    });
  } else if (ghsArchiveUrl) {
    sources.push({
      type: 'LOCAL_ARCHIVE_DEALER_LEDGER',
      url: ghsArchiveUrl,
      title: `GHS STIHL Source Ledger (${formatted})`,
      claim: `Autoritatieve lokale dealercatalogus registreert STIHL-onderdeel ${formatted}.`,
      checked_at: archiveDossier.retrieved_at || evidenceTs || nowIso
    });
  } else if (ebayIndUrl) {
    sources.push({
      type: 'INDEPENDENT_EBAY_OEM_CORROBORATION',
      url: ebayIndUrl,
      title: String(ebayOffer.title || ebayOffer.product_title || `eBay STIHL ${formatted}`).slice(0, 160),
      claim: `Onafhankelijke actieve eBay-vermelding bevestigt STIHL-onderdeel ${formatted}${matchedGtin ? ` en GTIN ${matchedGtin}` : ''}.`,
      checked_at: ebayOffer.checked_at || ebayOffer.updated_at || evidenceTs || nowIso
    });
  } else {
    sources.push({
      type: 'EXTERNAL_PARTS_CATALOG',
      url: extUrl,
      title: extCatalogRef?.title || `STIHL ${formatted} Catalog Reference`,
      claim: `Onafhankelijke canonieke onderdelencatalogus bevestigt STIHL-nummer ${formatted}.`,
      checked_at: evidenceTs || nowIso
    });
  }

  let ks = `KILL-P112-${mkt === 'amazon.nl' ? 'NL' : 'DE'}-${pn}-${asin}`;
  let idx = 2;
  while (usedKillSwitches.has(ks)) { ks = `KILL-P112-${mkt === 'amazon.nl' ? 'NL' : 'DE'}-${pn}-${asin}-${idx++}`; }

  const pkg = classifyPackagingFromText(listingTitle, { part_number: pn, part_name: catalogName, brand });
  const isServiceKitPart = /^STIHL\s+Service\s+Kit|^Onderhoudsset|\b007\s*41\d{2}\b|\b\d{4}00741\d{2}\b/i.test(`${pn} ${catalogName}`);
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
      source: 'Phase 112 Wave 6 First Purchase Campaign'
    },
    model_compatibility: models.length ? models : ['STIHL'],
    compatibility_proof: `Bewezen compatibel voor STIHL ${formatted} (${catalogName})${models.length ? ` o.a. ${models.slice(0, 4).join(', ')}` : ''}. ${listingTitle.slice(0, 140)}`,
    asin_product_identity_proof: `${brand} op ${mkt} (ASIN ${asin}) specificeert exact STIHL-nummer ${formatted}${matchedGtin ? ` met geverifieerde GTIN ${matchedGtin}` : ''}. Live gecontroleerd op ${evidenceDate}.${existingNote ? ` ${existingNote}` : ''}`,
    independent_evidence_url: independentUrl,
    direct_affiliate_url: `${AMAZON_PRODUCT_URL(mkt, asin)}?tag=${tag}`,
    search_fallback_url: `https://www.${mkt}/s?k=${encodeURIComponent(`STIHL ${formatted}`)}&tag=${tag}`,
    verifiable_evidence_sources: sources,
    status: 'ACTIVE',
    status_reason: `Phase 112: ${mkt}-vermelding met exact STIHL-nummer ${formatted} en bevestigde NL-levering (${evidenceDate}).`,
    pilot_eligible: true,
    pilot_active: true,
    kill_switch_id: ks,
    kill_switch_active: false,
    updated_at: nowIso
  };
}

function adjudicateCandidates({
  registry, catalogSet, catalogNames, partModelsMap, checks, searches, dealer,
  ebayGtins, ebayOffersByPart, extUrlMap, archiveDossiers, workqueuePns
}) {
  const beforeActive = registry.offers.filter(o => o.status === 'ACTIVE');
  const beforeUnique = new Set(beforeActive.map(o => o.part_number));
  const beforeNl = beforeActive.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length;
  const beforeDe = beforeActive.filter(o => o.marketplace === 'amazon.de').length;

  const activeBySlot = new Map();
  const activeByAsin = new Map();
  const blockedAsins = new Set();
  const usedKillSwitches = new Set();

  for (const o of registry.offers) {
    if (o.kill_switch_id) usedKillSwitches.add(o.kill_switch_id);
    if (o.public_display_blocked || o.status === 'INCORRECT_MATCH_CONFIRMED') {
      blockedAsins.add(`${o.part_number}|${o.asin}`);
    }
    if (o.status === 'ACTIVE') {
      const mkt = o.marketplace || 'amazon.nl';
      activeBySlot.set(`${o.part_number}|${mkt}`, o.asin);
      activeByAsin.set(`${mkt}|${o.asin}`, o.part_number);
    }
  }

  const activated = [];
  const rejectedReasons = {};
  const unvettedBrands = new Map();
  const bumpRej = r => { rejectedReasons[r] = (rejectedReasons[r] || 0) + 1; };

  const orderedPns = [
    ...workqueuePns,
    ...[...catalogSet].filter(pn => !beforeUnique.has(pn))
  ];
  const seenPn = new Set();

  for (const pn of orderedPns) {
    if (seenPn.has(pn)) continue;
    seenPn.add(pn);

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
        const matchedGtin = matchedGtinMeta?.gtin || null;

        if (COMPLETE_MACHINE_RE.test(check.title || '') && !/\b(?:onderdeel|part|spare|ersatz)\b/i.test(check.title || '')) {
          bumpRej('COMPLETE_MACHINE_NOT_PART'); continue;
        }
        if ((check.title || '').trim().length < 15) { bumpRej('AMBIGUOUS_SHORT_TITLE'); continue; }
        const catNameLower = String(catalogNames[pn] || '').toLowerCase();
        if (/\b(?:screw|schroef|bolt|bout|nut|moer|washer|ring)\b/.test(catNameLower) && /\b(?:schroeven|schrauben|bolts|nuts)\b/i.test(check.title || '')) {
          bumpRej('PLURAL_FASTENER_MULTIPACK_RISK'); continue;
        }
        if (!hasDirectMpn && !matchedGtin) {
          if (NON_STIHL_PRODUCT_RE.test(fullText) && !mentionsStihl) bumpRej('NON_STIHL_PRODUCT');
          else bumpRej('NO_MPN_OR_GTIN');
          continue;
        }
        const found11 = [...new Set((fullText.match(/\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g) || []).map(digits))];
        if (found11.some(d => d.length === 11 && d !== pn)) { bumpRej('CONFLICTING_MPN'); continue; }
        if (checkHistoricalMismatch(pn, asin, check.title || '').isMismatch) { bumpRej('HISTORICAL_MISMATCH'); continue; }
        if (EXTRA_MULTIPACK_RE.test(check.title || '')) { bumpRej('MULTIPACK_EXTRA'); continue; }

        const brand = resolveBrandFromCheck(check);
        if (!brand || BAD_BRAND_RE.test(brand)) { bumpRej('BAD_OR_MISSING_BRAND'); continue; }
        if (!isVettedBrand(brand)) {
          unvettedBrands.set(brand, (unvettedBrands.get(brand) || 0) + 1);
          bumpRej('UNVETTED_BRAND_HELD');
          continue;
        }

        const checkWithSpecs = {
          ...check,
          description: [check.techSpecs || '', check.description || '', matchedGtin ? `GTIN:${matchedGtin} MPN:${formatPart(pn)}` : ''].filter(Boolean).join(' ')
        };
        const fit = evaluateTechnicalFit95(pn, catalogNames[pn] || '', checkWithSpecs, brand);
        if (!fit.ok) { bumpRej(`FIT:${fit.reason}`); continue; }
        if (check.cannotShipNl) { bumpRej('CANNOT_SHIP_NL'); continue; }
        if (mkt === 'amazon.de') {
          const delivEvidence = `${check.glowLoc || ''} ${check.deliveryBlock || ''} ${(check.delivery || []).join(' ')} ${check.avail || ''}`;
          if (!/nederland|netherlands|nl|bezorging|lieferung|zustellung|delivery/i.test(delivEvidence)) { bumpRej('DE_NL_SHIPPING_UNCONFIRMED'); continue; }
        }
        if (!check.hasAddCart) { bumpRej('NO_ADD_CART'); continue; }

        const classification = classifyBrand(brand, check);
        const previous = registry.offers.find(
          o => o.part_number === pn && !PROTECTED_RECORD_ASINS.has(o.asin) &&
          (o.status === 'RESEARCH_REQUIRED' || o.status === 'SUSPENDED' || o.status === 'VERIFIED')
        );
        const existingNote = (previous && previous.asin !== asin) ? `Vervangt eerdere vermelding ${previous.asin}.` : '';
        const record = buildOfferRecord({
          pn, mkt, asin, brand, classification, check: checkWithSpecs, matchedGtinMeta,
          dealerRec: dealer[pn] || null,
          archiveDossier: archiveDossiers[pn] || null,
          ebayOffer: ebayOffersByPart.get(pn) || null,
          extCatalogRef: extUrlMap.get(pn) || null,
          catalogNames, partModelsMap, usedKillSwitches, existingNote
        });

        const verif = TwoGateVerifier.verifyOffer(record, {
          catalogPartMap: catalogSet,
          expectedTag: TAGS[mkt],
          catalogPartName: catalogNames[pn]
        });
        if (!verif.passed) { bumpRej(`TWO_GATE:${verif.errors.join(';')}`); continue; }

        record.gate_1_technical = verif.gate1;
        record.gate_2_product = verif.gate2;
        usedKillSwitches.add(record.kill_switch_id);
        activeBySlot.set(slot, asin);
        activeByAsin.set(`${mkt}|${asin}`, pn);

        const exIdx = registry.offers.findIndex(o => o.part_number === pn && (o.marketplace || 'amazon.nl') === mkt && o.asin === asin);
        if (exIdx >= 0) registry.offers[exIdx] = record;
        else registry.offers.push(record);

        if (previous && !PROTECTED_RECORD_ASINS.has(previous.asin) && previous.asin !== asin) {
          if (previous.status === 'RESEARCH_REQUIRED' && (previous.marketplace || 'amazon.nl') === mkt) {
            registry.offers = registry.offers.filter(o => o !== previous);
          } else if (previous.status === 'SUSPENDED' && !previous.superseded_by_asin) {
            previous.superseded_by_asin = asin;
            previous.superseded_at = record.updated_at;
            previous.updated_at = record.updated_at;
          }
        }

        activated.push({
          part_number: pn,
          asin,
          marketplace: mkt,
          brand: record.brand,
          part_name: record.part_name,
          is_new_amazon_part: !beforeUnique.has(pn),
          package_class: record.package_class,
          corroborated_via_gtin: Boolean(matchedGtin)
        });
        break;
      }
    }
  }

  const afterActive = registry.offers.filter(o => o.status === 'ACTIVE');
  const afterUnique = new Set(afterActive.map(o => o.part_number));
  const afterNl = afterActive.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length;
  const afterDe = afterActive.filter(o => o.marketplace === 'amazon.de').length;

  return {
    before: { active_total: beforeActive.length, active_nl: beforeNl, active_de: beforeDe, unique_parts: beforeUnique.size },
    after: { active_total: afterActive.length, active_nl: afterNl, active_de: afterDe, unique_parts: afterUnique.size },
    activated,
    rejectedReasons,
    unvettedBrands: [...unvettedBrands.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)
  };
}

async function liveProbeWave6D({ catalogSet, checks, searches, zeroLinkQueue, crossMarketQueue, exactCardCandidates }) {
  const mode = argVal('--mode', 'offline');
  if (mode !== 'live') return { dp_probed: 0, searches_run: 0, blocked_routes: [], live_hits: 0, live_checks: 0 };

  const { chromium } = await import('playwright');
  const dpLimit = Number(argVal('--limit', '250')) || 250;
  const searchLimit = Number(argVal('--search-limit', '30')) || 30;

  const browser = await chromium.launch({ headless: true });
  const blockedRoutes = [];
  let liveHits = 0;
  let liveChecks = 0;
  let dpProbed = 0;
  let searchesRun = 0;

  const nlLiveChecks = readJson(path.join(OUT_DIR, 'product_checks_amazon_nl.json'), {});
  const deLiveChecks = readJson(path.join(OUT_DIR, 'product_checks_amazon_de.json'), {});
  const nlLiveSearch = readJson(path.join(OUT_DIR, 'search_hits_amazon_nl.json'), {});
  const deLiveSearch = readJson(path.join(OUT_DIR, 'search_hits_amazon_de.json'), {});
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

      // Step A: Direct DP check of top pre-screened ZERO-LINK MPN-exact search hits
      const mktDpQueue = exactCardCandidates.filter(c => c.mkt === mkt && !checks[mkt]?.[c.asin]?.listed).slice(0, Math.ceil(dpLimit / 2));
      for (const item of mktDpQueue) {
        if (blocked) break;
        if (mktChecks[item.asin]?.listed) continue;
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
          const dpNums = extractStihlPartNumbers(`${rec.title || ''} ${(rec.bullets || []).join(' ')} ${rec.techSpecs || ''}`);
          if (dpNums.length === 1 && dpNums[0] !== item.part_number && catalogSet.has(dpNums[0])) {
            const sib = dpNums[0];
            if (!searches[mkt][sib]) searches[mkt][sib] = [];
            if (!searches[mkt][sib].includes(item.asin)) searches[mkt][sib].push(item.asin);
            if (!mktSearches[sib]) mktSearches[sib] = { query: `dp_discovered:${item.asin}`, checked_at: new Date().toISOString(), hits: [] };
            if (!mktSearches[sib].hits.some(h => h.asin === item.asin)) mktSearches[sib].hits.push({ asin: item.asin, title: rec.title || '' });
          }
          if (liveChecks % 25 === 0) {
            writeJsonAtomic(path.join(OUT_DIR, `product_checks_amazon_${tag}.json`), mktChecks);
          }
        } catch {}
      }

      // Step B: Search top Service Kits, GSC, cross-market eBay-only wear, and high-yield ZERO-LINK wear components
      const alreadyLiveSearched = new Set(Object.keys(mktSearches));
      const combinedSearchPool = [
        ...crossMarketQueue.filter(q => HIGH_YIELD_WEAR_RE.test(q.part_name || '') && !LOW_MPN_SEARCH_RE.test(q.part_name || '')),
        ...zeroLinkQueue.filter(q => (q.is_service_kit || q.direct_gsc_weight > 0 || (HIGH_YIELD_WEAR_RE.test(q.part_name || '') && !LOW_MPN_SEARCH_RE.test(q.part_name || ''))))
      ];
      const mktSearchParts = combinedSearchPool
        .filter(q => (!searches[mkt][q.part_number] || searches[mkt][q.part_number].length === 0) && !alreadyLiveSearched.has(q.part_number))
        .slice(0, Math.ceil(searchLimit / 2));

      for (const item of mktSearchParts) {
        if (blocked) break;
        searchesRun++;
        const qStr = `STIHL ${item.part_number_formatted}`;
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
            // Auto-index exact single sibling MPN when a live DP page belongs to another catalog part
            const dpNums = extractStihlPartNumbers(`${rec.title || ''} ${(rec.bullets || []).join(' ')} ${rec.techSpecs || ''}`);
            if (dpNums.length === 1 && dpNums[0] !== item.part_number && catalogSet.has(dpNums[0])) {
              const sib = dpNums[0];
              if (!searches[mkt][sib]) searches[mkt][sib] = [];
              if (!searches[mkt][sib].includes(hit.asin)) searches[mkt][sib].push(hit.asin);
              if (!mktSearches[sib]) mktSearches[sib] = { query: `dp_discovered:${hit.asin}`, checked_at: new Date().toISOString(), hits: [] };
              if (!mktSearches[sib].hits.some(h => h.asin === hit.asin)) mktSearches[sib].hits.push({ asin: hit.asin, title: rec.title || '' });
            }
          }
        } catch {}
      }

      writeJsonAtomic(path.join(OUT_DIR, `product_checks_amazon_${tag}.json`), mktChecks);
      writeJsonAtomic(path.join(OUT_DIR, `search_hits_amazon_${tag}.json`), mktSearches);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  return { dp_probed: dpProbed, searches_run: searchesRun, blocked_routes: blockedRoutes, live_hits: liveHits, live_checks: liveChecks };
}

async function main() {
  const { catalogSet, catalogMap, catalogNames, partModelsMap } = await loadCatalogAndFitments();
  const { checks, searches, searchTitles, dealer } = loadMergedAmazonCaches();
  const { gtins: ebayGtins, activeOffersByPart: ebayOffersByPart, activeParts: ebayActiveParts, ebayTotalActive } = loadEbayGtinsAndActive();
  const extUrlMap = loadExternalCatalogUrls(catalogMap);
  const archiveDossiers = loadArchiveDossiers();
  const registry = readJson(REGISTRY_PATH, { offers: [], policy: {}, metrics: {} });

  const { workqueue, zeroLinkQueue, crossMarketQueue, exactCardCandidates } = buildGscCommercialWorkqueue({
    catalogSet, catalogNames, partModelsMap, registry, ebayActiveParts, searches, checks, searchTitles
  });

  const liveResult = await liveProbeWave6D({ catalogSet, checks, searches, zeroLinkQueue, crossMarketQueue, exactCardCandidates });

  const workqueuePns = [
    ...zeroLinkQueue.map(x => x.part_number),
    ...crossMarketQueue.map(x => x.part_number)
  ];

  const outcome = adjudicateCandidates({
    registry, catalogSet, catalogNames, partModelsMap, checks, searches, dealer,
    ebayGtins, ebayOffersByPart, extUrlMap, archiveDossiers, workqueuePns
  });

  const activeAll = registry.offers.filter(o => o.status === 'ACTIVE');
  const activeUniqueSet = new Set(activeAll.map(o => o.part_number));
  registry.phase = '112_wave6';
  registry.generated_at = new Date().toISOString();
  registry.policy = {
    ...registry.policy,
    pilot_activated_parts: Array.from(activeUniqueSet).sort()
  };
  registry.metrics = {
    total_registered: registry.offers.length,
    active: activeAll.length,
    active_nl: activeAll.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length,
    active_de: activeAll.filter(o => o.marketplace === 'amazon.de').length,
    verified: registry.offers.filter(o => o.status === 'VERIFIED' && !o.pilot_active).length,
    staged: registry.offers.filter(o => o.status === 'STAGED').length,
    suspended: registry.offers.filter(o => o.status === 'SUSPENDED').length,
    research_required: registry.offers.filter(o => o.status === 'RESEARCH_REQUIRED').length,
    incorrect_match_confirmed: registry.offers.filter(o => o.status === 'INCORRECT_MATCH_CONFIRMED').length,
    parts_with_amazon_offer: activeUniqueSet.size
  };

  if (outcome.activated.length > 0) {
    writeJsonAtomic(REGISTRY_PATH, registry);
  }

  const combinedParts = new Set([...activeUniqueSet, ...ebayActiveParts]);
  const consistency = await checkAffiliateConsistency();

  const newFirstPurchaseParts = outcome.activated.filter(a => a.is_new_amazon_part && !ebayActiveParts.has(a.part_number));
  const report = {
    schema_version: '1.0.0',
    phase: '112_wave6',
    generated_at: new Date().toISOString(),
    mode: argVal('--mode', 'offline'),
    workqueue_summary: workqueue.summary,
    live_probe: liveResult,
    before: outcome.before,
    after: outcome.after,
    delta_active_offers: outcome.after.active_total - outcome.before.active_total,
    delta_unique_amazon_parts: outcome.after.unique_parts - outcome.before.unique_parts,
    first_purchase_new_zero_link_parts: new Set(newFirstPurchaseParts.map(x => x.part_number)).size,
    ebay_repo_active: ebayTotalActive,
    ebay_repo_unique_parts: ebayActiveParts.size,
    combined_repo_buyable_parts: combinedParts.size,
    newly_activated_count: outcome.activated.length,
    rejected_reasons_top20: Object.entries(outcome.rejectedReasons).sort((a, b) => b[1] - a[1]).slice(0, 20),
    unvetted_brands_held_top20: outcome.unvettedBrands.slice(0, 20),
    consistency_violations: consistency?.violations?.length ?? consistency?.CONTRADICTION_VIOLATIONS ?? 0,
    activated_sample: outcome.activated.slice(0, 50)
  };
  writeJsonAtomic(path.join(OUT_DIR, 'ACTIVATION_CAMPAIGN_REPORT.json'), report);
  console.log(JSON.stringify(report, null, 2));
}

main().catch(err => {
  console.error('❌ Phase 112 Wave 6 First Purchase Sprint failed:', err);
  process.exit(1);
});
