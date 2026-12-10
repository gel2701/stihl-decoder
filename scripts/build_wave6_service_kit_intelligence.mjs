#!/usr/bin/env node
/**
 * scripts/build_wave6_service_kit_intelligence.mjs
 *
 * Wave 6 — Requirement 4: Official STIHL Service Kit Intelligence (all 49 kits)
 *
 * Fetches every official https://www.stihl.nl/nl/ap/service-kit-* product page
 * cached in data/candidate_evidence/wave5_service_kits_cache.json, extracts:
 *   - official SKU / OEM part number (including alphanumeric STIHL SKUs)
 *   - exact set contents (e.g. Luchtfilter, Bougie, Brandstoffilter)
 *   - applicable machine models & variants
 *   - documented revision / filter / carburetor restrictions
 *   - associated loose OEM component part numbers from proven model fitments
 *   - direct Amazon & eBay purchase link status
 *
 * Outputs:
 *   - data/service_kits_registry.json
 *   - src/data/serviceKitsRegistry.js
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { PartNormalizer } from '../src/parts/PartNormalizer.js';
import { loadEbayOfferStore } from '../src/affiliate/EbayOfferStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const writeJsonAtomic = (file, val) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(val, null, 2).replace(/\r\n/g, '\n') + '\n', 'utf8');
  fs.renameSync(tmp, file);
};

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&euro;/gi, 'EUR')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractModelsFromText(text, dbModels) {
  const matched = new Map();
  const clean = decodeHtmlEntities(text).replace(/\bC-?(?:BE|M|E|Q)\b/gi, '');
  // Explicit model tokens with optional slash variants like HT 130/131/132/133
  const slashExpanded = clean.replace(
    /\b([A-Z]{2,3})\s*(\d{2,4})\/(\d{2,4})(?:\/(\d{2,4}))?(?:\/(\d{2,4}))?\b/g,
    (_, pfx, n1, n2, n3, n4) => [n1, n2, n3, n4].filter(Boolean).map(n => `${pfx} ${n}`).join(', ')
  );
  for (const m of dbModels) {
    const token = m.model_name.replace(/\s*\([^)]*\)/g, '').trim();
    if (!token || token.length < 3) continue;
    const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const rx = new RegExp(`(?<![A-Z0-9])${esc}(?![A-Z0-9])`, 'i');
    if (rx.test(slashExpanded)) {
      matched.set(m.slug, m.model_name);
    }
  }
  return matched;
}

function extractVariantNames(text) {
  const variants = new Set();
  const rx = /\b(?:MS|FS|BR|BG|HS|TS|HT|BT|HL|KM|KA|KW|PC|SH|SP|SR|RM|MB|WP|FS|FC)\s*\d{2,4}(?:\.\d)?(?:\s*(?:C-[A-Z]{1,3}|2-MIX|4-MIX|M-Tronic|i))?\b/gi;
  for (const m of (decodeHtmlEntities(text).match(rx) || [])) {
    variants.add(m.replace(/\s+/g, ' ').trim());
  }
  return [...variants];
}

function extractContentsFromHtml(html, desc = '') {
  const rawWithBreaks = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<\/(?:li|p|div|h[1-6]|tr|br\s*\/?)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const textLines = rawWithBreaks
    .split('\n')
    .map(l => decodeHtmlEntities(l))
    .filter(Boolean);

  const items = new Set();
  for (let i = 0; i < textLines.length; i++) {
    if (/bevat de volgende (?:elementen|onderdelen)|inhoud/i.test(textLines[i])) {
      for (let j = i + 1; j < Math.min(i + 10, textLines.length); j++) {
        const line = textLines[j];
        if (line.length > 75 || /meer lezen|toepassingsgebieden|onderhoud|service kit|combisleutel/i.test(line)) break;
        if (/(?:luchtfilter|vliesfilter|hd2|bougie|brandstoffilter|oliefilter|schuimfilter|messing|kartonnen)/i.test(line)) {
          items.add(line.replace(/^[✓•\-*\s]+/, '').trim());
        }
      }
    }
  }
  if (items.size === 0) {
    const metLine = textLines.find(l => /^Met\s+.*(?:filter|bougie)/i.test(l) && l.length < 140);
    if (metLine) {
      const cleaned = metLine.replace(/^Met\s+/i, '');
      for (const part of cleaned.split(/,\s*|\s+en\s+/i)) {
        const cleanPart = part.trim();
        if (cleanPart.length >= 4 && cleanPart.length <= 55) {
          items.add(cleanPart.charAt(0).toUpperCase() + cleanPart.slice(1));
        }
      }
    }
  }
  const flat = `${desc} ${[...items].join(' ')} ${textLines.filter(l => /✓|luchtfilter|bougie|brandstoffilter/i.test(l)).slice(0, 12).join(' ')}`;
  if (items.size === 0) {
    if (/hd2/i.test(flat)) items.add('HD2-luchtfilter');
    else if (/vlies/i.test(flat)) items.add('Vliesluchtfilter');
    else if (/schuim/i.test(flat)) items.add('Schuimluchtfilter');
    else if (/luchtfilter|lucht-\s*en\s*brandstof/i.test(flat)) items.add('Luchtfilter');
    if (/bougie/i.test(flat)) items.add('Bougie');
    if (/brandstof(?:filter|-\s*en)/i.test(flat)) items.add('Brandstoffilter');
    if (/oliefilter/i.test(flat)) items.add('Oliefilter');
  }
  return [...items];
}

function extractRestrictions(text) {
  const notes = [];
  const clean = decodeHtmlEntities(text);
  const patterns = [
    /alleen\s+geschikt\s+voor[^.!\n]{5,90}/gi,
    /niet\s+geschikt\s+voor[^.!\n]{5,90}/gi,
    /met\s+(?:HD2|vlies|papier|C1Q|Zama|Walbro|M-Tronic)[^.,!\n]{0,60}/gi,
    /zonder\s+(?:M-Tronic|verwarming)[^.,!\n]{0,40}/gi
  ];
  for (const rx of patterns) {
    for (const m of (clean.match(rx) || [])) {
      const t = m.trim();
      if (!notes.includes(t)) notes.push(t);
    }
  }
  return notes.slice(0, 4);
}

async function fetchKitPage(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; STIHLDecoder-ServiceKitSync/1.0)' }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.text();
}

async function loadFitmentsByModelAndLooseParts() {
  const stihlDb = readJson('data/stihl_database.json');
  const fitIdx = readJson('data/model_part_fitments.json');
  const catDoc = readJson('data/parts_catalog.json');
  const cat = Array.isArray(catDoc) ? catDoc : (catDoc.parts || []);
  const catMap = new Map(cat.map(p => [PartNormalizer.normalizePartNumber(p.part_number), p.part_name || '']));

  const slugByFid = new Map();
  for (const m of stihlDb.models) {
    const c = (m.slug || m.id).toLowerCase().replace(/[^a-z0-9]+/g, '_');
    slugByFid.set(c, m.slug);
    slugByFid.set(m.id.toLowerCase(), m.slug);
    slugByFid.set(m.id.toLowerCase().replace(/^stihl_/, ''), m.slug);
  }

  // Only index loose maintenance parts (spark plug, air filter, fuel filter, oil filter) per model
  const looseBySlug = new Map();
  for (const shard of (fitIdx.shard_files || [])) {
    const shardPath = path.join(ROOT, 'data', shard);
    if (!fs.existsSync(shardPath)) continue;
    const rl = readline.createInterface({ input: fs.createReadStream(shardPath).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      const slug = slugByFid.get(rec.canonical_model_id);
      const pn = PartNormalizer.normalizePartNumber(rec.part_number);
      if (!slug || !pn) continue;
      const name = String(catMap.get(pn) || rec.part_name || '').trim();
      if (!name || /\bservice\s*kit\b/i.test(name)) continue;
      if (/\b(?:spark\s*plug|bougie|z[uü]ndkerze|air\s*filter|luchtfilter|luftfilter|fuel\s*filter|pickup\s*body|brandstoffilter|kraftstofffilter|oil\s*filter|oliefilter)\b/i.test(name)) {
        if (!looseBySlug.has(slug)) looseBySlug.set(slug, new Map());
        if (!looseBySlug.get(slug).has(pn)) {
          let role = 'LOOSE_FILTER_OR_PLUG';
          if (/spark\s*plug|bougie|z[uü]ndkerze/i.test(name)) role = 'SPARK_PLUG';
          else if (/air\s*filter|luchtfilter|luftfilter/i.test(name)) role = 'AIR_FILTER';
          else if (/fuel\s*filter|pickup\s*body|brandstoffilter|kraftstofffilter/i.test(name)) role = 'FUEL_FILTER';
          else if (/oil\s*filter|oliefilter/i.test(name)) role = 'OIL_FILTER';
          looseBySlug.get(slug).set(pn, { part_number: pn, part_name: name, role });
        }
      }
    }
  }
  return { dbModels: stihlDb.models, catMap, looseBySlug };
}

async function main() {
  const skRaw = readJson('data/candidate_evidence/wave5_service_kits_cache.json');
  const kitEntries = skRaw.filter(x => x.url && x.url.includes('/ap/service-kit'));
  const { dbModels, catMap, looseBySlug } = await loadFitmentsByModelAndLooseParts();

  const regDoc = readJson('data/affiliate/verified_amazon_registry.json');
  const ebayStore = loadEbayOfferStore(path.join(ROOT, 'data', 'affiliate', 'ebay_offers.json'));
  const amzActive = new Set(regDoc.offers.filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number)));
  const ebayActive = new Set((ebayStore.offers || []).filter(o => o.status === 'ACTIVE').map(o => PartNormalizer.normalizePartNumber(o.part_number)));

  const kits = [];
  const byModelSlug = {};
  const byPartNumber = {};
  const checkedAt = new Date().toISOString();

  for (const entry of kitEntries) {
    let html = '';
    try {
      html = await fetchKitPage(entry.url);
    } catch (err) {
      console.warn(`[ServiceKits] Skipping ${entry.url}: ${err.message}`);
    }

    let jldSku = null;
    let jldName = entry.title || '';
    let jldDesc = entry.excerpt || '';
    const jldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    if (jldMatch) {
      try {
        const obj = JSON.parse(jldMatch[1]);
        jldName = obj.name || jldName;
        jldDesc = obj.description || jldDesc;
        if (Array.isArray(obj.model) && obj.model[0]?.sku) {
          jldSku = String(obj.model[0].sku).replace(/\s+/g, '').toUpperCase();
        }
      } catch {}
    }
    const norm11 = PartNormalizer.normalizePartNumber(jldSku || entry.part_number);
    const partNumber = norm11 || jldSku || null;
    const formattedPn = partNumber
      ? (/^\d{11}$/.test(partNumber) ? `${partNumber.slice(0, 4)} ${partNumber.slice(4, 7)} ${partNumber.slice(7)}` : partNumber)
      : null;

    const cleanBodyText = decodeHtmlEntities(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
    );
    const kitNum = entry.kit_number || (jldName.match(/Service Kit\s*(\d+[A-Za-z]?)/i)?.[1] || null);
    const contents = html ? extractContentsFromHtml(html, jldDesc) : [];
    const restrictions = html ? extractRestrictions(`${jldName} ${jldDesc} ${cleanBodyText}`) : [];
    const combinedContextText = `${jldName} ${jldDesc} ${entry.excerpt || ''}`;
    const matchedModelsMap = extractModelsFromText(combinedContextText, dbModels);
    // Also inspect cleanBodyText heading paragraph ("De STIHL Service Kit ... voor ...")
    const bodyForLine = cleanBodyText.match(/De STIHL Service Kit[^.]{5,240}/i)?.[0] || '';
    for (const [s, n] of extractModelsFromText(bodyForLine, dbModels)) {
      if (!matchedModelsMap.has(s)) matchedModelsMap.set(s, n);
    }
    const variants = extractVariantNames(`${jldName} ${bodyForLine}`);

    // Collect proven loose replacement parts across matched models (strictly separated from complete kit!)
    const looseMap = new Map();
    for (const slug of matchedModelsMap.keys()) {
      for (const [lpn, lObj] of (looseBySlug.get(slug)?.entries() || [])) {
        if (!looseMap.has(lpn)) {
          looseMap.set(lpn, {
            ...lObj,
            in_catalog: catMap.has(lpn),
            has_amazon_offer: amzActive.has(lpn),
            has_ebay_offer: ebayActive.has(lpn)
          });
        }
      }
    }

    const kitRecord = {
      kit_number: kitNum,
      part_number: partNumber,
      part_number_formatted: formattedPn,
      in_parts_catalog: Boolean(norm11 && catMap.has(norm11)),
      title: decodeHtmlEntities(jldName),
      description: decodeHtmlEntities(jldDesc),
      contents,
      models: [...matchedModelsMap.entries()].map(([slug, model_name]) => ({ slug, model_name })),
      variants,
      revision_restrictions: restrictions,
      loose_parts: [...looseMap.values()].slice(0, 12),
      official_source_url: entry.url,
      official_source_title: `Officiële STIHL NL Service Kit ${kitNum || ''}`.trim(),
      evidence_checked_at: checkedAt,
      has_amazon_offer: Boolean(norm11 && amzActive.has(norm11)),
      has_ebay_offer: Boolean(norm11 && ebayActive.has(norm11)),
      is_complete_service_kit: true
    };
    kits.push(kitRecord);
    if (partNumber) byPartNumber[partNumber] = kitRecord;
    for (const { slug } of kitRecord.models) {
      if (!byModelSlug[slug]) byModelSlug[slug] = [];
      if (!byModelSlug[slug].some(k => k.official_source_url === kitRecord.official_source_url)) {
        byModelSlug[slug].push({
          kit_number: kitRecord.kit_number,
          part_number: kitRecord.part_number,
          part_number_formatted: kitRecord.part_number_formatted,
          in_parts_catalog: kitRecord.in_parts_catalog,
          title: kitRecord.title,
          contents: kitRecord.contents,
          variants: kitRecord.variants,
          revision_restrictions: kitRecord.revision_restrictions,
          loose_parts: kitRecord.loose_parts.slice(0, 8),
          official_source_url: kitRecord.official_source_url,
          has_amazon_offer: kitRecord.has_amazon_offer,
          has_ebay_offer: kitRecord.has_ebay_offer
        });
      }
    }
  }

  const registryDoc = {
    schema_version: 'wave6-service-kits-v1',
    generated_at: checkedAt,
    summary: {
      total_service_kits: kits.length,
      with_part_number: kits.filter(k => k.part_number).length,
      in_parts_catalog: kits.filter(k => k.in_parts_catalog).length,
      with_contents_parsed: kits.filter(k => k.contents.length > 0).length,
      models_covered: Object.keys(byModelSlug).length,
      with_amazon_offer: kits.filter(k => k.has_amazon_offer).length,
      with_ebay_offer: kits.filter(k => k.has_ebay_offer).length
    },
    kits,
    by_model_slug: byModelSlug
  };

  writeJsonAtomic(path.join(ROOT, 'data', 'service_kits_registry.json'), registryDoc);
  const jsOut = `// Auto-generated by scripts/build_wave6_service_kit_intelligence.mjs\nexport const SERVICE_KITS_REGISTRY = ${JSON.stringify(registryDoc)};\n`;
  fs.writeFileSync(path.join(ROOT, 'src', 'data', 'serviceKitsRegistry.js'), jsOut, 'utf8');
  console.log(JSON.stringify(registryDoc.summary, null, 2));
}

main().catch(err => {
  console.error('❌ build_wave6_service_kit_intelligence failed:', err);
  process.exit(1);
});
