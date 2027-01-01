/**
 * Central technical terminology for the Video Studio.
 *
 * Built from the existing STIHLDecoder part and accessory catalogs (read-only)
 * plus the curated list in video-studio/brand/terminology.json. No duplicated
 * product data: part names always come from the repository catalogs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { STUDIO_DIR, REPO_ROOT } from './paths.mjs';
import { readJson, sha256 } from './util.mjs';

let cache = null;

function loadCurated() {
  return readJson(path.join(STUDIO_DIR, 'brand', 'terminology.json'), { terms: [], phrase_memory: [] }) || { terms: [], phrase_memory: [] };
}

function loadCatalogTerms() {
  const terms = [];
  const partsFile = path.join(REPO_ROOT, 'data', 'parts_catalog.json');
  const partsRaw = readJson(partsFile, null);
  const parts = Array.isArray(partsRaw) ? partsRaw : (partsRaw?.parts || []);
  const seen = new Set();
  for (const part of parts) {
    const nl = String(part.part_name_normalized || '').trim();
    const de = String(part.part_name_de || '').trim();
    if (!nl || !de || nl.toLowerCase() === de.toLowerCase()) continue;
    const key = `${nl.toLowerCase()}|${de.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push({ nl, de, en: de, source: 'parts_catalog', part_number: part.part_number });
    if (terms.length >= 4000) break;
  }
  try {
    const accessories = readJson(path.join(REPO_ROOT, 'data', 'maintenance_accessories.json'), null);
    const list = Array.isArray(accessories) ? accessories : (accessories?.accessories || accessories?.items || []);
    for (const item of list) {
      if (item?.name && item?.name_de && item.name.toLowerCase() !== item.name_de.toLowerCase()) {
        terms.push({ nl: item.name, de: item.name_de, en: item.name_de, source: 'maintenance_accessories', part_number: item.part_number || item.canonical_part_number || null });
      }
    }
  } catch { /* optional */ }
  return terms;
}

export function loadTerminology({ force = false } = {}) {
  if (cache && !force) return cache;
  const curated = loadCurated();
  const catalog = loadCatalogTerms();
  const byNl = new Map();
  for (const term of [...curated.terms, ...catalog]) {
    const key = String(term.nl || '').toLowerCase().trim();
    if (!key) continue;
    if (!byNl.has(key)) byNl.set(key, term);
  }
  // Include the phrase memory and the explicit glossary version in the hash:
  // otherwise cached translations keep stale phrase translations after a
  // phrase or punctuation fix.
  const glossaryVersion = sha256(JSON.stringify({
    terms: [...byNl.entries()],
    phrases: curated.phrase_memory || [],
    version: curated.glossary_version || ''
  })).slice(0, 12);
  cache = {
    terms: [...byNl.values()],
    byNl,
    phraseMemory: curated.phrase_memory || [],
    glossary_version: glossaryVersion,
    curated
  };
  return cache;
}

export function lookupTerm(word) {
  const { byNl } = loadTerminology();
  const key = String(word || '').toLowerCase().trim();
  if (!key) return null;
  if (byNl.has(key)) return byNl.get(key);
  const singular = key.replace(/(en|s)$/i, '');
  if (byNl.has(singular)) return byNl.get(singular);
  return null;
}

export function searchGlossary(query, { limit = 20 } = {}) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return [];
  const { terms } = loadTerminology();
  const results = [];
  for (const term of terms) {
    const hay = `${term.nl} ${term.de} ${term.en || ''}`.toLowerCase();
    if (hay.includes(q)) results.push(term);
    if (results.length >= limit) break;
  }
  return results;
}

export function glossaryPromptBlock(maxTerms = 80) {
  const { terms } = loadTerminology();
  const priority = terms.slice(0, maxTerms);
  return priority.map((t) => `- ${t.nl} => ${t.de}${t.en && t.en !== t.de ? ` (EN: ${t.en})` : ''}`).join('\n');
}

export function terminologySnapshot() {
  const t = loadTerminology();
  return {
    glossary_version: t.glossary_version,
    terms_count: t.terms.length,
    phrase_memory_count: t.phraseMemory.length
  };
}

export function filesForTerminology() {
  return [
    path.join(STUDIO_DIR, 'brand', 'terminology.json'),
    path.join(REPO_ROOT, 'data', 'parts_catalog.json'),
    path.join(REPO_ROOT, 'data', 'maintenance_accessories.json')
  ].filter((p) => fs.existsSync(p));
}
