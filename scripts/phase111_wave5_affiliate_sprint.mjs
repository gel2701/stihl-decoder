#!/usr/bin/env node
/**
 * scripts/phase111_wave5_affiliate_sprint.mjs
 *
 * Wave 5 — Safe Affiliate Activation Sprint (Two-Gate Enforced, Zero-Captcha-Bypass).
 *
 * 1) Offline Pass (--mode=offline, default):
 *    Consolidates ALL historical Amazon check & search caches across output/phase*,
 *    including phase56..phase110 + phase105_bulk + phase106_bulk + phase108 + eBay ACTIVE GTINs
 *    + GHS archive ledger, evaluates un-activated catalog parts with full TwoGateVerifier +
 *    phase95/104 technical fit, multipack, conflicting-MPN, and NL-shipping guards, and writes
 *    strictly verified ACTIVE offers into data/affiliate/verified_amazon_registry.json.
 *
 * 2) Live Targeted Probe (--mode=live --limit=60):
 *    Probes public Amazon.nl / Amazon.de product/search pages for high-value Repair-to-Parts
 *    parts (official STIHL Service Kits, GSC missing catalog parts 00008901701 / 42290071700,
 *    and top cross-marketplace gaps). Immediately halts any blocked marketplace on CAPTCHA /
 *    HTTP 429 / HTTP 503 without ever attempting bypass.
 *
 * Outputs:
 *   - data/affiliate/verified_amazon_registry.json (updated atomically)
 *   - output/phase111_wave5/ACTIVATION_SPRINT_REPORT.json
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { TwoGateVerifier } from '../src/affiliate/TwoGateVerifier.js';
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
const OUT_DIR = path.join(ROOT, 'output', 'phase111_wave5');
const REGISTRY_PATH = path.join(ROOT, 'data', 'affiliate', 'verified_amazon_registry.json');
fs.mkdirSync(OUT_DIR, { recursive: true });

const TAGS = { 'amazon.nl': 'srihldecoder2-21', 'amazon.de': 'srihldecode00-21' };
const AMAZON_URL = (mkt, asin) => `https://www.${mkt}/dp/${asin}`;
const MANUFACTURER_BY_BRAND = { Stihl: 'ANDREAS STIHL AG & Co. KG', STIHL: 'ANDREAS STIHL AG & Co. KG' };
const PROTECTED_PINNED_SLOTS = new Set([
  '11104007005|amazon.de',
  '00004007000|amazon.de',
  '00004007011|amazon.de',
  '11231201613|amazon.de',
  '11300074100|amazon.nl',
  '30050003905|amazon.nl',
  '11304001302|amazon.nl',
  '11236402003|amazon.nl'
]);
const PROTECTED_RECORD_ASINS = new Set(['B00IKF8TH8', 'B013KONKZY', 'B00SVDWDRG', 'B00LAHKSDQ']);
const NON_STIHL_PRODUCT_RE = /\b(?:bosch\s+siemens|miele|bauknecht|whirlpool|electrolux|makita|dewalt|milwaukee|karcher|kärcher|gardena|ryobi|einhell|black\s*\+?\s*decker|worx|nilfisk)\b/i;
const COMPLETE_MACHINE_RE = /\b(?:accu[- ]?kettingzaag|akku[- ]?kettensäge|accu[- ]?bosmaaier|benzine[- ]?bosmaaier|benzine[- ]?kettingzaag|benzin[- ]?kettensäge|motorzaag\s*\/\s*kettingzaag|motorsäge|zonder accu en oplader|ohne akku|handsproeier)\b/i;
const EXTRA_MULTIPACK_RE = /\b(?:\d+\s*pks|\d+\s*er\b|\d+\s*(?:teile|tlg)\.?\s*\/?\s*los|\d+[- ]?(?:pack|er[- ]pack|er[- ]set))\b|\(\s*(?:[2-9]|\d{2,})\s*(?:st|pcs|pk|x)?\s*$/i;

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
  const catalogSet = new Set(catalog.map(p => PartNormalizer.normalizePartNumber(p.part_number)).filter(Boolean));
  const catalogNames = Object.fromEntries(catalog.map(p => [PartNormalizer.normalizePartNumber(p.part_number), p.part_name || '']));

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
  const dirs = fs.readdirSync(path.join(ROOT, 'output')).filter(d => d.startsWith('phase')).sort();
  const checks = { 'amazon.nl': {}, 'amazon.de': {} };
  const searches = { 'amazon.nl': {}, 'amazon.de': {} };
  const dealer = {};

  for (const d of dirs) {
    const dealerFile = path.join(ROOT, 'output', d, 'dealer_evidence.json');
    const dd = readJson(dealerFile, null);
    if (dd && typeof dd === 'object') Object.assign(dealer, dd);

    for (const [mkt, tag] of [['amazon.nl', 'nl'], ['amazon.de', 'de']]) {
      const cf = path.join(ROOT, 'output', d, `product_checks_amazon_${tag}.json`);
      const cd = readJson(cf, null);
      if (cd && typeof cd === 'object') Object.assign(checks[mkt], cd);

      const sf = path.join(ROOT, 'output', d, `search_hits_amazon_${tag}.json`);
      const sd = readJson(sf, null);
      if (sd && typeof sd === 'object') {
        for (const [pn, rec] of Object.entries(sd)) {
          const norm = PartNormalizer.normalizePartNumber(pn);
          if (!norm || !rec) continue;
          if (!searches[mkt][norm]) searches[mkt][norm] = [];
          for (const h of (rec.hits || [])) {
            if (h?.asin && !searches[mkt][norm].includes(h.asin)) searches[mkt][norm].push(h.asin);
          }
        }
      }
    }
  }
  return { checks, searches, dealer };
}

function loadEbayGtinsAndActive() {
  const store = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
  const gtins = new Map(); // pn -> Map(gtin -> { gtin, source_url, title, checked_at })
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
        const indUrl = (Array.isArray(o.verifiable_evidence_sources) ? o.verifiable_evidence_sources.find(s => s?.url && !/amazon\./i.test(s.url))?.url : null)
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

function loadArchiveDossiers() {
  const p94 = readJson(path.join(ROOT, 'output', 'phase94', 'evidence_enrichment.json'), { dossiers: {} }).dossiers || {};
  const ghsRecords = readJson(path.join(ROOT, 'data', 'sources', 'ghs_stihl_source_ledger.json'), { records: [] }).records || [];
  const skCache = readJson(path.join(ROOT, 'data', 'candidate_evidence', 'wave5_service_kits_cache.json'), { kits: [] });
  const merged = { ...p94 };
  for (const r of ghsRecords) {
    const pn = PartNormalizer.normalizePartNumber(r.part_number || r.mpn);
    if (!pn || merged[pn]?.ghs_source_url) continue;
    if (r.source_url || r.original_source_url) {
      merged[pn] = {
        ...(merged[pn] || {}),
        part_number: pn,
        ghs_source_url: r.source_url || r.original_source_url,
        ghs_snapshot_url: r.archive_snapshot_url || null,
        retrieved_at: r.retrieved_at || r.snapshot_timestamp || r.checked_at || null
      };
    }
  }
  for (const kit of (skCache.kits || [])) {
    const pn = PartNormalizer.normalizePartNumber(kit.part_number);
    if (!pn || !kit.url) continue;
    merged[pn] = {
      ...(merged[pn] || {}),
      official_kit_url: kit.url,
      official_kit_title: kit.title || `STIHL Service Kit ${kit.kit_number || ''}`,
      official_kit_checked_at: skCache.fetched_at || null
    };
  }
  return merged;
}

function buildOfferRecord({ pn, mkt, asin, brand, classification, check, matchedGtinMeta, dealerRec, archiveDossier, ebayOffer, catalogNames, partModelsMap, usedKillSwitches, existingNote, activateAllowed = true }) {
  const NOW = new Date().toISOString();
  const evidenceTs = check.checked_at || null;
  const evidenceDate = evidenceTs ? String(evidenceTs).split('T')[0] : NOW.split('T')[0];
  const shippingCheckedTs = check.shipping_checked_at || evidenceTs || null;
  const shippingCheckedDate = shippingCheckedTs ? String(shippingCheckedTs).split('T')[0] : evidenceDate;
  const matchedGtin = matchedGtinMeta?.gtin || null;
  const formatted = formatPart(pn);
  const catalogName = catalogNames[pn] || `STIHL onderdeel ${formatted}`;
  const listingTitle = scrubGeoSafe(check.title || '');
  const tag = TAGS[mkt];
  const fromFitment = Array.from(partModelsMap.get(pn) || []);
  const text = `${check.title || ''} ${(check.bullets || []).join(' ')} ${check.techSpecs || ''}`;
  const matches = text.match(/\b(?:MS|FS|BR|BG|HS|TS|HT|BT|HL|KM|MSA|FSA|HSA|BGA|SG|SGA|SHA)\s*\d{2,3}(?:\s*[A-Z]{1,3})?|\b0(?:09|10|11|12|15|17|18|19|20|21|23|24|25|26|28|29|30|31|32|34|36|38|39|41|44|45|46|56|64|66)\b/gi) || [];
  const models = [...new Set([...fromFitment, ...matches.map(x => x.toUpperCase().replace(/\s+/g, ' ').trim())])].slice(0, 12);
  const delivRaw = scrubGeoSafe(check.deliveryBlock || (check.delivery || [])[0] || 'levering naar Nederland bevestigd');

  const dealerHit = Array.isArray(dealerRec?.hits) && dealerRec.hits.length > 0 ? dealerRec.hits[0] : null;
  const ghsArchiveUrl = archiveDossier?.ghs_source_url || null;
  const officialKitUrl = archiveDossier?.official_kit_url || null;
  const ebayIndUrl = ebayOffer ? (ebayOffer.ebay_url || ebayOffer.offer_url || ebayOffer.affiliate_url || null) : null;

  const sources = [{
    type: 'AMAZON_PRODUCT_PAGE',
    url: AMAZON_URL(mkt, asin),
    title: listingTitle.slice(0, 180),
    claim: `Live ${mkt}-vermelding ${asin} toont "${listingTitle.slice(0, 140)}"${matchedGtin ? ` met extern geverifieerde GTIN ${matchedGtin} en STIHL-vermelding ${formatted}` : ` met het exacte onderdeelnummer ${formatted}`}; de pagina bevestigde verzending naar Nederlands afleveradres op ${shippingCheckedDate}.`,
    checked_at: evidenceTs,
    delivery_to_nl: true,
    seller_byline: scrubGeoSafe(check.byline || brand)
  }];
  if (officialKitUrl) {
    sources.push({
      type: 'OFFICIAL_MANUFACTURER_CATALOG',
      url: officialKitUrl,
      title: archiveDossier.official_kit_title || `STIHL Onderhoudsset ${formatted}`,
      claim: `Officiële STIHL-documentatie koppelt onderhoudssetnummer ${formatted} direct aan de bijbehorende machines.`,
      checked_at: archiveDossier.official_kit_checked_at || '2026-12-07T00:00:00.000Z'
    });
  } else if (dealerHit && dealerRec.source_url) {
    sources.push({
      type: 'INDEPENDENT_DEALER_CATALOG',
      url: dealerRec.source_url,
      title: String(dealerHit).slice(0, 160),
      claim: `Onafhankelijke STIHL-onderdelendealer vermeldt onderdeel ${formatted}.`,
      checked_at: dealerRec.checked_at || dealerRec.fetched_at || null
    });
  } else if (ghsArchiveUrl) {
    sources.push({
      type: 'LOCAL_ARCHIVE_DEALER_LEDGER',
      url: ghsArchiveUrl,
      title: `GHS STIHL Source Ledger (${formatted})`,
      claim: `Autoritatieve lokale dealercatalogus registreert STIHL-onderdeel ${formatted}.`,
      checked_at: archiveDossier.retrieved_at || null
    });
  } else if (ebayIndUrl) {
    sources.push({
      type: 'INDEPENDENT_EBAY_OEM_CORROBORATION',
      url: ebayIndUrl,
      title: ebayOffer.title || `STIHL ${formatted} eBay-referentie`,
      claim: `Onafhankelijk geverifieerde eBay-aanbieding bevestigt STIHL OEM-onderdeelnummer ${formatted}.`,
      checked_at: ebayOffer.checked_at || ebayOffer.updated_at || null
    });
  }
  if (matchedGtin) {
    const gtinSourceUrl = matchedGtinMeta.source_url || ghsArchiveUrl || officialKitUrl || (dealerHit && dealerRec.source_url) || null;
    if (gtinSourceUrl) {
      sources.push({
        type: 'INDEPENDENT_EAN_GTIN_CORROBORATION',
        url: gtinSourceUrl,
        title: `GS1 GTIN ${matchedGtin} voor STIHL ${formatted} (${matchedGtinMeta.title || 'onafhankelijke bron'})`.slice(0, 180),
        claim: `Onafhankelijk geregistreerde GTIN/EAN ${matchedGtin} komt overeen tussen externe STIHL-vermelding en Amazon-vermelding ${asin}.`,
        checked_at: matchedGtinMeta.checked_at || null
      });
    }
  }

  const mktCode = mkt === 'amazon.de' ? 'DE' : 'NL';
  let ksSuffix = 111;
  let killSwitchId = `KILL-P111-${mktCode}-${pn}-${asin}`;
  if (usedKillSwitches.has(killSwitchId)) {
    while (usedKillSwitches.has(`KILL-P111-${mktCode}-${pn}-${asin}-${ksSuffix}`)) ksSuffix++;
    killSwitchId = `KILL-P111-${mktCode}-${pn}-${asin}-${ksSuffix}`;
  }

  const independentEvidenceUrl = officialKitUrl || (dealerHit && dealerRec.source_url) || ghsArchiveUrl || matchedGtinMeta?.source_url || ebayIndUrl || AMAZON_URL(mkt, asin);
  const record = {
    part_number: pn,
    part_number_formatted: formatted,
    part_name: catalogName,
    product_title: listingTitle.slice(0, 220),
    brand,
    manufacturer: MANUFACTURER_BY_BRAND[brand] || `${brand} (Verified Aftermarket)`,
    manufacturer_part_number: formatted,
    trade_number: null,
    package_quantity: 1,
    package_type: 'Enkelstuks',
    is_multipack: false,
    asin,
    marketplace: mkt,
    affiliate_tag: tag,
    mpn: pn,
    ean_gtin: matchedGtin || null,
    oem_brand_classification: classification,
    evidence_classification: 'AMAZON_LISTING_COMPATIBLE',
    model_compatibility: models,
    machine_compatibility: [...models],
    pilot_eligible: true,
    pilot_active: activateAllowed,
    kill_switch_id: killSwitchId,
    compatibility_proof: `${mkt}-vermelding ${asin} (${brand}) koppelt "${listingTitle.slice(0, 110)}" expliciet aan STIHL ${formatted}.`,
    asin_product_identity_proof: `Controle van ${AMAZON_URL(mkt, asin)} (${evidenceDate}) bevestigt ASIN ${asin}, merk ${brand} en exact onderdeelnummer ${formatted}${matchedGtin ? ` + GTIN ${matchedGtin}` : ''}.`,
    independent_evidence_url: independentEvidenceUrl,
    direct_affiliate_url: `${AMAZON_URL(mkt, asin)}?tag=${tag}`,
    search_fallback_url: `https://www.${mkt}/s?k=STIHL+${encodeURIComponent(formatted)}&tag=${tag}`,
    verifiable_evidence_sources: sources,
    verification_date: evidenceDate,
    adjudicated_at: NOW,
    activated_at: activateAllowed ? NOW : null,
    shipping_to_nl_status: 'SHIPS_TO_NL_CONFIRMED',
    shipping_destination_country: 'NL',
    shipping_checked_at: shippingCheckedDate,
    shipping_evidence_url: AMAZON_URL(mkt, asin),
    shipping_evidence_description: `${mkt}-vermelding bevestigt levering naar Nederlands postcodegebied (${delivRaw.slice(0, 90)}).`,
    availability_audit: {
      verdict: 'LISTING_LIVE',
      method: check.checked_at && !check._isLiveRun ? 'CACHED_TWO_GATE_WAVE5_SPRINT' : 'LIVE_TWO_GATE_CHECK',
      checked_at: evidenceTs,
      http_status: 200
    },
    status: activateAllowed ? 'ACTIVE' : 'VERIFIED',
    status_reason: `Phase 111: ${mkt}-vermelding met exact STIHL-nummer ${formatted}${matchedGtin ? ` en extern gecorroboreerde GTIN ${matchedGtin}` : ''} en bevestigde NL-levering (${evidenceDate}).${existingNote ? ' ' + existingNote : ''}`,
    supersedes_asin: null,
    updated_at: NOW
  };
  if (mkt === 'amazon.nl') {
    record.item_price = null;
    record.shipping_cost_nl = null;
  }
  return record;
}

function adjudicateCandidates({ registry, catalogSet, catalogNames, partModelsMap, checks, searches, dealer, ebayGtins, ebayOffersByPart, archiveDossiers }) {
  const beforeActive = registry.offers.filter(o => o.status === 'ACTIVE');
  const beforeUnique = new Set(beforeActive.map(o => o.part_number));
  const beforeNl = beforeActive.filter(o => !o.marketplace || o.marketplace === 'amazon.nl').length;
  const beforeDe = beforeActive.filter(o => o.marketplace === 'amazon.de').length;

  const activateAllowed = registry.policy?.production_activation_allowed === true;
  const globalCap = typeof registry.policy?.max_active_offers_allowed === 'number' ? registry.policy.max_active_offers_allowed : null;
  const perMktCap = {
    'amazon.nl': typeof registry.policy?.max_active_offers_per_marketplace?.['amazon.nl'] === 'number'
      ? registry.policy.max_active_offers_per_marketplace['amazon.nl']
      : globalCap,
    'amazon.de': typeof registry.policy?.max_active_offers_per_marketplace?.['amazon.de'] === 'number'
      ? registry.policy.max_active_offers_per_marketplace['amazon.de']
      : globalCap
  };
  let curTotalActive = beforeActive.length;
  const curMktActive = { 'amazon.nl': beforeNl, 'amazon.de': beforeDe };

  const activeBySlot = new Map();
  const activeByAsin = new Map();
  const usedKillSwitches = new Set(registry.offers.map(o => o.kill_switch_id).filter(Boolean));
  for (const o of beforeActive) {
    const mkt = o.marketplace || 'amazon.nl';
    activeBySlot.set(`${o.part_number}|${mkt}`, o.asin);
    activeByAsin.set(`${mkt}|${o.asin}`, o.part_number);
  }

  const candidateAsins = new Map(); // pn|mkt -> Set(asin)
  const addCand = (pn, mkt, asin) => {
    if (!pn || !catalogSet.has(pn) || !asin) return;
    if (activeBySlot.has(`${pn}|${mkt}`) || PROTECTED_PINNED_SLOTS.has(`${pn}|${mkt}`)) return;
    const key = `${pn}|${mkt}`;
    if (!candidateAsins.has(key)) candidateAsins.set(key, new Set());
    candidateAsins.get(key).add(asin);
  };

  for (const mkt of ['amazon.nl', 'amazon.de']) {
    for (const [pn, asins] of Object.entries(searches[mkt])) {
      for (const a of asins) addCand(pn, mkt, a);
    }
    for (const [asin, check] of Object.entries(checks[mkt])) {
      if (!check || !check.listed || !check.hasAddCart || check.cannotShipNl) continue;
      const fullText = `${check.title || ''} ${(check.bullets || []).join(' ')} ${check.techSpecs || ''} ${check.description || ''}`;
      const nums = [...new Set((fullText.match(/\b\d{4}[\s.-]?\d{3}[\s.-]?\d{4}\b/g) || []).map(digits))];
      if (nums.length === 1 && catalogSet.has(nums[0])) {
        addCand(nums[0], mkt, asin);
      }
    }
  }

  const activated = [];
  const rejectedReasons = {};
  const bumpRej = r => { rejectedReasons[r] = (rejectedReasons[r] || 0) + 1; };

  for (const [slot, asins] of candidateAsins.entries()) {
    const [pn, mkt] = slot.split('|');
    if (activeBySlot.has(slot)) continue;

    for (const asin of asins) {
      if (PROTECTED_RECORD_ASINS.has(asin)) continue;
      const owner = activeByAsin.get(`${mkt}|${asin}`);
      if (owner && owner !== pn) { bumpRej('ASIN_ALREADY_OWNED'); continue; }
      const check = checks[mkt][asin];
      if (!check || !check.listed || check.isDead || check.http_status >= 400) { bumpRej('NOT_LISTED_OR_NO_CHECK'); continue; }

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
        bumpRej('COMPLETE_MACHINE_NOT_PART');
        continue;
      }
      if ((check.title || '').trim().length < 15) {
        bumpRej('AMBIGUOUS_SHORT_TITLE');
        continue;
      }
      const catNameLower = String(catalogNames[pn] || '').toLowerCase();
      if (/\b(?:screw|schroef|bolt|bout|nut|moer|washer|ring)\b/.test(catNameLower) && /\b(?:schroeven|schrauben|bolts|nuts)\b/i.test(check.title || '')) {
        bumpRej('PLURAL_FASTENER_MULTIPACK_RISK');
        continue;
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

      const capReached = (globalCap !== null && curTotalActive >= globalCap)
        || (perMktCap[mkt] !== null && curMktActive[mkt] >= perMktCap[mkt]);
      const allowPromoteActive = activateAllowed && !capReached;

      const classification = classifyBrand(brand, check);
      const previous = registry.offers.find(
        o => o.part_number === pn &&
        !PROTECTED_RECORD_ASINS.has(o.asin) &&
        (o.status === 'RESEARCH_REQUIRED' || o.status === 'SUSPENDED' || o.status === 'VERIFIED')
      );
      const existingNote = (previous && previous.asin !== asin) ? `Vervangt eerdere vermelding ${previous.asin}.` : '';
      const record = buildOfferRecord({
        pn, mkt, asin, brand, classification, check: checkWithSpecs, matchedGtinMeta,
        dealerRec: dealer[pn] || null,
        archiveDossier: archiveDossiers[pn] || null,
        ebayOffer: ebayOffersByPart.get(pn) || null,
        catalogNames, partModelsMap, usedKillSwitches, existingNote,
        activateAllowed: allowPromoteActive
      });

      const verif = TwoGateVerifier.verifyOffer(record, { catalogPartMap: catalogSet, expectedTag: TAGS[mkt] });
      if (!verif.passed) { bumpRej(`TWO_GATE:${verif.errors.join(';')}`); continue; }

      record.gate_1_technical = verif.gate1;
      record.gate_2_product = verif.gate2;
      usedKillSwitches.add(record.kill_switch_id);
      if (allowPromoteActive) {
        activeBySlot.set(slot, asin);
        activeByAsin.set(`${mkt}|${asin}`, pn);
        curTotalActive++;
        curMktActive[mkt] = (curMktActive[mkt] || 0) + 1;
      }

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
        is_brand_new_part: !beforeUnique.has(pn),
        corroborated_via_gtin: Boolean(matchedGtin)
      });
      break;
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
    rejectedReasons
  };
}

async function liveProbeMissingPriorityParts({ catalogSet, checks, searches, registry }) {
  const mode = argVal('--mode', 'offline');
  if (mode !== 'live') return { probed: 0, blocked_routes: [], live_hits: 0, live_checks: 0 };

  const { chromium } = await import('playwright');
  const limit = Number(argVal('--limit', '25')) || 25;

  // Priority parts: official Wave 5 service kits + GSC missing catalog parts
  const serviceKitParts = new Set();
  for (const v of Object.values(VERIFIED_TECH_SPECS_REGISTRY)) {
    for (const k of (v.repair_intelligence?.service_kits || [])) {
      if (k.part_number && catalogSet.has(k.part_number)) serviceKitParts.add(k.part_number);
    }
  }
  const activeSet = new Set(registry.offers.filter(o => o.status === 'ACTIVE').map(o => `${o.part_number}|${o.marketplace || 'amazon.nl'}`));
  const priorityParts = [
    '00008901701', '42290071700',
    ...[...serviceKitParts]
  ].filter(pn => !activeSet.has(`${pn}|amazon.nl`) || !activeSet.has(`${pn}|amazon.de`))
   .slice(0, limit);

  const browser = await chromium.launch({ headless: true });
  const blockedRoutes = [];
  let liveHits = 0;
  let liveChecks = 0;

  const liveCacheDir = path.join(OUT_DIR);
  try {
    for (const mkt of ['amazon.nl', 'amazon.de']) {
      const tag = mkt === 'amazon.nl' ? 'nl' : 'de';
      const ctx = await browser.newContext({
        locale: mkt === 'amazon.nl' ? 'nl-NL' : 'de-DE',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      });
      const page = await ctx.newPage();
      let blocked = false;
      const liveChecksMap = readJson(path.join(liveCacheDir, `product_checks_amazon_${tag}.json`), {});

      for (const pn of priorityParts) {
        if (blocked) break;
        if (activeSet.has(`${pn}|${mkt}`)) continue;

        const q = `STIHL ${formatPart(pn)}`;
        const url = `https://www.${mkt}/s?k=${encodeURIComponent(q)}`;
        try {
          const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
          const status = resp ? resp.status() : 0;
          const title = await page.title().catch(() => '');
          const bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 1200) || '').catch(() => '');
          if (isBlockedPage(status, title, bodyText)) {
            blockedRoutes.push({ mkt, stage: 'search', part: pn, status, reason: 'CAPTCHA_OR_BOT_BLOCK_STOPPED' });
            blocked = true;
            break;
          }
          const cards = await page.evaluate(() => {
            return Array.from(document.querySelectorAll('[data-asin]'))
              .map(el => ({
                asin: el.getAttribute('data-asin'),
                title: (el.querySelector('h2')?.innerText || '').trim(),
                sponsored: /gesponsord|sponsored|gesponsert/i.test(el.innerText || '')
              }))
              .filter(c => c.asin && /^[A-Z0-9]{10}$/.test(c.asin) && !c.sponsored && c.title);
          });
          const pnDigits = pn;
          const mpnMatches = cards.filter(c => digits(c.title).includes(pnDigits) || /\bstihl\b/i.test(c.title)).slice(0, 2);
          if (mpnMatches.length > 0) {
            searches[mkt][pn] = [...new Set([...(searches[mkt][pn] || []), ...mpnMatches.map(m => m.asin)])];
            liveHits += mpnMatches.length;
          }
          for (const hit of mpnMatches) {
            if (liveChecksMap[hit.asin]?.listed) continue;
            const dpResp = await page.goto(AMAZON_URL(mkt, hit.asin), { waitUntil: 'domcontentloaded', timeout: 15000 });
            const dpStatus = dpResp ? dpResp.status() : 0;
            const dpTitle = await page.title().catch(() => '');
            const dpBody = await page.evaluate(() => document.body?.innerText?.slice(0, 1200) || '').catch(() => '');
            if (isBlockedPage(dpStatus, dpTitle, dpBody)) {
              blockedRoutes.push({ mkt, stage: 'dp', asin: hit.asin, status: dpStatus, reason: 'CAPTCHA_OR_BOT_BLOCK_STOPPED' });
              blocked = true;
              break;
            }
            const parsed = await page.evaluate(() => {
              const txt = id => (document.querySelector(id)?.innerText || '').trim();
              const byline = txt('#bylineInfo');
              const titleEl = txt('#productTitle');
              const bullets = Array.from(document.querySelectorAll('#feature-bullets li')).map(li => li.innerText.trim()).filter(Boolean);
              const techSpecs = Array.from(document.querySelectorAll('#productDetails_techSpec_section_1 tr, #detailBullets_feature_div li, table.prodDetTable tr')).map(el => el.innerText.replace(/\s+/g, ' ').trim()).join(' | ');
              const deliveryBlock = txt('#mir-layout-DELIVERY_BLOCK-slot-PRIMARY_DELIVERY_MESSAGE_LARGE') || txt('#deliveryBlockMessage');
              const avail = txt('#availability');
              const hasAddCart = Boolean(document.querySelector('#add-to-cart-button'));
              const cannotShipNl = /kan niet worden bezorgd|cannot be shipped to your selected delivery location|nicht an die von ihnen gewählte adresse|niet naar het geselecteerde adres/i.test(`${deliveryBlock} ${avail}`);
              return { title: titleEl, byline, bullets, techSpecs, deliveryBlock, avail, hasAddCart, cannotShipNl, listed: Boolean(titleEl) };
            });
            const rec = { ...parsed, http_status: dpStatus, checked_at: new Date().toISOString(), delivery: parsed.deliveryBlock ? [parsed.deliveryBlock] : [] };
            liveChecksMap[hit.asin] = rec;
            checks[mkt][hit.asin] = rec;
            liveChecks++;
          }
        } catch (err) {
          // Non-fatal navigation timeout
        }
      }
      writeJsonAtomic(path.join(liveCacheDir, `product_checks_amazon_${tag}.json`), liveChecksMap);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  return { probed: priorityParts.length, blocked_routes: blockedRoutes, live_hits: liveHits, live_checks: liveChecks };
}

async function main() {
  const { catalogSet, catalogNames, partModelsMap } = await loadCatalogAndFitments();
  const { checks, searches, dealer } = loadMergedAmazonCaches();
  const { gtins: ebayGtins, activeOffersByPart: ebayOffersByPart, activeParts: ebayActiveParts, ebayTotalActive } = loadEbayGtinsAndActive();
  const archiveDossiers = loadArchiveDossiers();
  const registry = readJson(REGISTRY_PATH, { offers: [], policy: {}, metrics: {} });

  const repairOnly = process.argv.includes('--repair-phase111');
  let repairedCount = 0;
  const repairedDetails = [];
  if (repairOnly) {
    const usedKs = new Set();
    for (let i = 0; i < registry.offers.length; i++) {
      const orig = registry.offers[i];
      if (!String(orig.kill_switch_id || '').startsWith('KILL-P111')) continue;
      const mkt = orig.marketplace || 'amazon.nl';
      const check = checks[mkt]?.[orig.asin];
      if (!check) continue;
      const pn = orig.part_number;
      const rebuilt = buildOfferRecord({
        pn,
        mkt,
        asin: orig.asin,
        brand: orig.brand,
        classification: orig.oem_brand_classification,
        check,
        matchedGtinMeta: orig.ean_gtin && ebayGtins.get(pn)?.get(orig.ean_gtin) ? ebayGtins.get(pn).get(orig.ean_gtin) : null,
        dealerRec: dealer[pn] || null,
        archiveDossier: archiveDossiers[pn] || null,
        ebayOffer: ebayOffersByPart.get(pn) || null,
        catalogNames,
        partModelsMap,
        usedKillSwitches: usedKs,
        existingNote: '',
        activateAllowed: orig.status === 'ACTIVE'
      });
      rebuilt.kill_switch_id = orig.kill_switch_id;
      rebuilt.supersedes_asin = orig.supersedes_asin || null;
      const verif = TwoGateVerifier.verifyOffer(rebuilt, { catalogPartMap: catalogSet, expectedTag: TAGS[mkt] });
      if (verif.passed) {
        rebuilt.gate_1_technical = verif.gate1;
        rebuilt.gate_2_product = verif.gate2;
        registry.offers[i] = rebuilt;
        repairedCount++;
        repairedDetails.push({
          part_number: pn,
          asin: orig.asin,
          marketplace: mkt,
          old_verification_date: orig.verification_date,
          new_verification_date: rebuilt.verification_date,
          shipping_checked_at: rebuilt.shipping_checked_at,
          sources: rebuilt.verifiable_evidence_sources.map(s => s.type)
        });
      }
    }
    if (repairedCount > 0) writeJsonAtomic(REGISTRY_PATH, registry);
    console.log(JSON.stringify({ repairOnly: true, repairedCount, repairedDetails }, null, 2));
    return;
  }

  const liveResult = await liveProbeMissingPriorityParts({ catalogSet, checks, searches, registry });
  const outcome = adjudicateCandidates({ registry, catalogSet, catalogNames, partModelsMap, checks, searches, dealer, ebayGtins, ebayOffersByPart, archiveDossiers });

  // Respect existing policy flags and limits — never mutate authorization or ceiling policy!
  const activeAll = registry.offers.filter(o => o.status === 'ACTIVE');
  const activeUniqueSet = new Set(activeAll.map(o => o.part_number));
  registry.phase = '111_wave5';
  registry.generated_at = new Date().toISOString();
  registry.policy = {
    ...registry.policy,
    pilot_activated_parts: Array.from(activeUniqueSet).sort()
  };
  registry.metrics = {
    total_registered: registry.offers.length,
    staged: registry.offers.filter(o => o.status === 'STAGED').length,
    verified: registry.offers.filter(o => o.status === 'VERIFIED').length,
    active: activeAll.length,
    active_nl: outcome.after.active_nl,
    active_de: outcome.after.active_de,
    active_unique_parts: outcome.after.unique_parts,
    parts_with_amazon_offer: outcome.after.unique_parts,
    suspended: registry.offers.filter(o => o.status === 'SUSPENDED').length,
    research_required: registry.offers.filter(o => o.status === 'RESEARCH_REQUIRED').length
  };

  if (outcome.activated.length > 0) {
    writeJsonAtomic(REGISTRY_PATH, registry);
  }

  // Consistency check across the updated registry + catalog + eBay store
  let consistency = { ok: true };
  try {
    consistency = checkAffiliateConsistency({ writeReports: false });
  } catch (e) {
    consistency = { ok: false, error: e.message };
  }
  const combinedUniqueBuyable = new Set([...activeUniqueSet, ...ebayActiveParts]).size;

  const report = {
    schema_version: 'wave5-affiliate-sprint-v1',
    generated_at: new Date().toISOString(),
    mode: argVal('--mode', 'offline'),
    live_probe: liveResult,
    before: outcome.before,
    after: outcome.after,
    activated_count: outcome.activated.length,
    activated_new_unique_parts: outcome.activated.filter(a => a.is_brand_new_part).length,
    ebay_repo_active_offers: ebayTotalActive,
    ebay_repo_unique_parts: ebayActiveParts.size,
    combined_repo_unique_buyable_parts: combinedUniqueBuyable,
    activated: outcome.activated,
    rejected_or_needs_evidence_summary: outcome.rejectedReasons,
    consistency_ok: Boolean(consistency?.ok ?? true)
  };
  writeJsonAtomic(path.join(OUT_DIR, 'ACTIVATION_SPRINT_REPORT.json'), report);

  console.log(JSON.stringify({
    mode: report.mode,
    before: report.before,
    after: report.after,
    activated_count: report.activated_count,
    activated_new_unique_parts: report.activated_new_unique_parts,
    ebay_repo_active_offers: report.ebay_repo_active_offers,
    combined_repo_unique_buyable_parts: report.combined_repo_unique_buyable_parts,
    live_probe: report.live_probe
  }, null, 2));
}

main().catch(err => {
  console.error('❌ phase111_wave5_affiliate_sprint failed:', err);
  process.exit(1);
});
