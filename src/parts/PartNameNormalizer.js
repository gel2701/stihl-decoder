/**
 * Part Name Normalizer for STIHL Parts Catalog
 * Phase 54E / Phase 54E-R1 / Phase 96 — Technical Data Integrity & Dutch Terminology Localization
 *
 * Provides safe, deterministic normalization of part names into clean Dutch technical display names.
 * Priority:
 *   1. Approved explicit override (data/parts_name_overrides.json)
 *   2. Fail-closed on unresolved encoding (U+FFFD -> safe neutral fallback)
 *   3. HTML & deterministic character encoding normalization
 *   4. Safe technical core extraction (stripping vendor prefixes, availability tags, part number duplication, trailing retailer lists)
 *   5. Central Dutch technical glossary + deterministic structural composition (data/parts_glossary_nl.json)
 *   6. Clean canonical fallback
 *
 * Strict invariants:
 *   - RAW_PART_NAMES_CHANGED = 0 (raw remains intact in part_name_raw for full provenance)
 *   - GENERIC_UFFFD_TO_CHARACTER_REPLACEMENTS = 0 (never guess U+FFFD to Ø or any other arbitrary character)
 *   - NAME_NORMALIZATION_NON_IDEMPOTENT = 0 (normalize(normalize(raw)) === normalize(raw))
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PartNormalizer } from './PartNormalizer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..', '..');

const overridesPath = path.join(rootDir, 'data', 'parts_name_overrides.json');
const glossaryPath = path.join(rootDir, 'data', 'parts_glossary_nl.json');

let overridesMap = new Map();
function loadOverrides() {
  overridesMap = new Map();
  try {
    if (fs.existsSync(overridesPath)) {
      const doc = JSON.parse(fs.readFileSync(overridesPath, 'utf8'));
      if (Array.isArray(doc.overrides)) {
        for (const o of doc.overrides) {
          if (o.part_number && o.display_name_nl) {
            overridesMap.set(o.part_number, o.display_name_nl);
          }
        }
      }
    }
  } catch (e) {
    overridesMap = new Map();
  }
}

let phraseMap = new Map();
let dePhraseMap = new Map();
let canonicalTerms = [];
function loadGlossary() {
  phraseMap = new Map();
  dePhraseMap = new Map();
  canonicalTerms = [];
  try {
    if (fs.existsSync(glossaryPath)) {
      const doc = JSON.parse(fs.readFileSync(glossaryPath, 'utf8'));
      if (Array.isArray(doc.canonical_terms)) {
        canonicalTerms = doc.canonical_terms;
        for (const entry of canonicalTerms) {
          const dePreferred = Array.isArray(entry.de) && entry.de[0]
            ? entry.de[0].charAt(0).toUpperCase() + entry.de[0].slice(1)
            : null;
          if (!dePreferred) continue;
          for (const alias of [entry.nl, ...(entry.en || []), ...(entry.de || [])]) {
            if (alias) dePhraseMap.set(alias.trim().toLowerCase(), dePreferred);
          }
        }
      }
      if (doc.phrase_map && typeof doc.phrase_map === 'object') {
        for (const [k, v] of Object.entries(doc.phrase_map)) {
          if (k && v) {
            phraseMap.set(k.trim().toLowerCase(), v.trim());
          }
        }
      }
    }
  } catch (e) {
    phraseMap = new Map();
    dePhraseMap = new Map();
    canonicalTerms = [];
  }
}

loadOverrides();
loadGlossary();

const POSITION_QUALIFIERS_NL = new Map([
  ['left', 'links'],
  ['right', 'rechts'],
  ['upper', 'boven'],
  ['lower', 'onder'],
  ['outer', 'buiten'],
  ['inner', 'binnen'],
  ['front', 'voor'],
  ['rear', 'achter'],
  ['fan side', 'ventilatorzijde'],
  ['ignition side', 'ontstekingszijde'],
  ['clutch side', 'koppelingszijde']
]);

function normalizeSpecTail(spec = '') {
  let out = spec
    .replace(/\s+/g, ' ')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*Mm\b/g, '$1 mm')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*Cm\b/g, '$1 cm')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*G\b/g, '$1 g')
    .replace(/\b(\d{1,2}(?:[.,]\d+)?)\s*L(?:itres?|iters?)?\b/gi, '$1 liter')
    .replace(/\b(\d+(?:[.,]\d+)?)\s*[Μµu]f\b/gi, '$1 µF')
    .replace(/\bDin\s*(\d)/gi, 'DIN $1')
    .replace(/\bIso\s*(\d)/gi, 'ISO $1')
    .replace(/\bIs-([A-Za-z0-9])/g, 'IS-$1')
    .trim();
  while (/(\d)X(\d)/.test(out)) {
    out = out.replace(/(\d)X(\d)/g, '$1x$2');
  }
  out = out
    .replace(/\bWithout\s+Rod\b/gi, 'zonder stang')
    .replace(/\bWith\s+Rod\b/gi, 'met stang')
    .replace(/\b(\d+)\s+Links\b/gi, '$1 schakels')
    .replace(/\b(\d+)\s+Teeth\b/gi, '$1-tands')
    .replace(/\(\s*Set\s+Of\s+(\d+)\s*\)/gi, '(set van $1)')
    .replace(/\bPitch\b/gi, 'steek')
    .replace(/\bSet\s+Of\s+(\d+)\b/gi, 'set van $1')
    .replace(/\b(\d+)\s+Pieces\b/gi, '$1 stuks')
    .replace(/\bRed\b/gi, 'rood')
    .replace(/\bBlue\b/gi, 'blauw')
    .replace(/\bGreen\b/gi, 'groen')
    .replace(/\bBlack\b/gi, 'zwart')
    .replace(/\bOrange\b/gi, 'oranje')
    .replace(/\bYellow\b/gi, 'geel')
    .replace(/\bWhite\b/gi, 'wit')
    .replace(/\bTransparent\b/gi, 'transparant')
    .replace(/\bSw(\d+)/gi, 'SW$1');
  return out;
}

const COMPOUND_PREFIX_NL = new Map([
  ['pan head self-tapping', 'Zelftappende bolkop-'],
  ['self-tapping pan head', 'Zelftappende bolkop-'],
  ['self-tapping', 'Zelftappende'],
  ['countersunk head', 'Verzonken'],
  ['countersunk', 'Verzonken'],
  ['hexagon head', 'Zeskant-'],
  ['hexagon socket', 'Binnenzeskant-'],
  ['hexagon', 'Zeskant-'],
  ['angular contact', 'Hoekcontact-'],
  ['narrow', 'Smalle'],
  ['double-sided', 'Dubbelzijdige'],
  ['single-sided', 'Enkelzijdige'],
  ['steel-reinforced', 'Staalomvlochten'],
  ['stainless steel', 'Roestvaststalen'],
  ['heavy duty', 'Versterkte'],
  ['high-pressure', 'Hogedruk-'],
  ['high pressure', 'Hogedruk-'],
  ['rotary', 'Roterende'],
  ['adjustable', 'Verstelbare'],
  ['adjusting', 'Stel-'],
  ['clamping', 'Klem-'],
  ['tensioning', 'Span-'],
  ['locking', 'Borg-'],
  ['retaining', 'Borg-'],
  ['insulating', 'Isolatie-'],
  ['sealing', 'Afdicht-'],
  ['supporting', 'Steun-'],
  ['support', 'Steun-'],
  ['guiding', 'Geleidings-'],
  ['guide', 'Geleidings-'],
  ['threaded', 'Draad-'],
  ['knurled', 'Kartel-'],
  ['notched', 'Gekeepte'],
  ['flat', 'Vlakke'],
  ['rubber', 'Rubberen'],
  ['plastic', 'Kunststof'],
  ['aluminium', 'Aluminium'],
  ['aluminum', 'Aluminium'],
  ['brass', 'Messing'],
  ['metal', 'Metalen'],
  ['protective', 'Bescherm-'],
  ['safety', 'Veiligheids-'],
  ['splash', 'Spat-'],
  ['muffler', 'Uitlaat-'],
  ['exhaust', 'Uitlaat-'],
  ['inlet', 'Inlaat-'],
  ['outlet', 'Uitlaat-'],
  ['swivel', 'Zwenk-'],
  ['swivelling', 'Zwenkbare'],
  ['inner', 'Binnenste'],
  ['outer', 'Buitenste'],
  ['upper', 'Bovenste'],
  ['lower', 'Onderste'],
  ['front', 'Voorste'],
  ['rear', 'Achterste'],
  ['middle', 'Middelste'],
  ['additional', 'Extra'],
  ['replacement', 'Vervangings-'],
  ['complete', 'Complete'],
  ['double', 'Dubbele'],
  ['universal', 'Universele']
]);

function combineCompoundNl(modNl, headNl) {
  const hLower = headNl.charAt(0).toLowerCase() + headNl.slice(1);
  if (modNl.endsWith('-')) {
    return `${modNl.slice(0, -1)}${hLower}`;
  }
  return `${modNl} ${hLower}`;
}

function lookupGlossary(text) {
  if (!text) return null;
  const lc = text.trim().toLowerCase().replace(/\s+/g, ' ');
  return phraseMap.get(lc) || null;
}

const LEAD_DIM_RE = /^(\d+(?:[.,]\d+)?\s*(?:mm|cm|m|g|kg|l|ml|v|w|kw|µf|uf|inch|"|''|°)(?:\s*[x×]\s*\d+(?:[.,]\d+)?\s*(?:mm|cm|m)?)?)\s+(.+)$/i;
const SERIES_TAIL_RE = /^(.+?)\s+((?:MS|MSA|MSE|FS|FSA|FSE|HS|HSA|HSE|HT|HTA|HL|HLA|BG|BGA|BGE|BR|BT|FC|FR|KM|MM|RE|RM|RMA|SE|SG|SH|SHA|SP|SR|TS|MB|MA|MI|RMI|HL-KM|HL-HM|FG)\s*\d*[A-Z0-9.,\-\/]*(?:\s+(?:C|CE|CB|BE|EM|M|R|T|TC|TX|VC|RT|RP|PLUS|[A-Z]\d?))*)$/i;

function translateHeadAndModifiers(clean, depth = 0) {
  if (!clean || depth > 8) return clean;
  const lc = clean.toLowerCase();

  // 1. Direct glossary match
  const exact = phraseMap.get(lc);
  if (exact) return exact;

  // 1a. Lower / Upper Part Of <X>
  const partOfMatch = clean.match(/^(lower|upper|inner|outer|front|rear)\s+part\s+of\s+(.+)$/i);
  if (partOfMatch) {
    const posWord = POSITION_QUALIFIERS_NL.get(partOfMatch[1].toLowerCase()) || partOfMatch[1].toLowerCase();
    const restTr = lookupGlossary(partOfMatch[2].trim()) || translateHeadAndModifiers(partOfMatch[2].trim());
    const adj = posWord === 'onder' ? 'Onderste' : (posWord === 'boven' ? 'Bovenste' : posWord.charAt(0).toUpperCase() + posWord.slice(1) + 'ste');
    return `${adj} deel van ${restTr.charAt(0).toLowerCase() + restTr.slice(1)}`;
  }

  // 1b. Servicing Kit N / Servicing Kit N (item1, item2, item3)
  const skMatch = clean.match(/^(?:servicing\s+kit|service\s+kit|onderhoudsset)\s+(\d+[A-Za-z]?)(?:\s*\(([^)]+)\))?$/i);
  if (skMatch) {
    if (!skMatch[2]) {
      return `Onderhoudsset ${skMatch[1]}`;
    }
    const itemsNl = skMatch[2]
      .split(',')
      .map(s => {
        const sub = s.trim();
        const subExact = lookupGlossary(sub);
        if (subExact) return subExact;
        const mSub = sub.match(/^(spark\s+plug|air\s+filter(?:\s+fleece)?|fuel\s+(?:filter|pickup\s+body)|hd2\s+air\s+filter)\s+(.+)$/i);
        if (mSub) {
          const headTr = lookupGlossary(mSub[1]) || mSub[1];
          return `${headTr} ${mSub[2].trim()}`;
        }
        return translateHeadAndModifiers(sub);
      });
    return `Onderhoudsset ${skMatch[1]} (${itemsNl.join(', ')})`;
  }

  // 1c. Chain loops, chainsaw bars, batteries & chargers (STIHL naming patterns)
  const chainMatch = clean.match(/^(.+?)\s+-?\s*Chain\b(.*)$/i);
  if (chainMatch && /["']|0\.\d+|\.\d+|\bpro\b|pitch|gbe|gbm|pmm3|picco/i.test(chainMatch[1] + clean)) {
    return `${chainMatch[1].trim().replace(/\s*-\s*$/, '')} Zaagketting${normalizeSpecTail(chainMatch[2])}`;
  }
  if (/^(?:14-inch\s+chain|chain(?!\s*(?:sprocket|oil|saw|brake|catcher|tensioner|tightener|guard|cover|wheel|guide|connector|lubricant|sharpen)))\b/i.test(clean)) {
    return clean.replace(/^(?:14-inch\s+)?chain\b/i, 'Zaagketting').replace(/\b(\d+)\s+Links\b/gi, '$1 schakels');
  }
  if (/^(.+?)\s+(?:round|square)\s+mowing\s+line\b(.*)$/i.test(clean)) {
    const ml = clean.match(/^(.+?)\s+(round|square)\s+mowing\s+line\b(.*)$/i);
    const shape = ml[2].toLowerCase() === 'round' ? 'Ronde' : 'Vierkante';
    return `${shape} maaidraad ${normalizeSpecTail(ml[1])}${ml[3] ? ` ${normalizeSpecTail(ml[3])}` : ''}`.trim();
  }
  if (/^(.+?)\s+square\s+strimmer\s+line\b(.*)$/i.test(clean)) {
    const sl = clean.match(/^(.+?)\s+square\s+strimmer\s+line\b(.*)$/i);
    return `Vierkante maaidraad ${normalizeSpecTail(sl[1])}${sl[2] ? ` ${normalizeSpecTail(sl[2])}` : ''}`.trim();
  }
  const barMatch = clean.match(/^(.+?)\s+-?\s*Guide\s+Bar\b(.*)$/i);
  if (barMatch) {
    return `${barMatch[1].trim().replace(/\s*-\s*$/, '')} Zaagblad${normalizeSpecTail(barMatch[2])}`;
  }
  if (/^guide\s+bar\b/i.test(clean)) {
    return clean.replace(/^guide\s+bar\b/i, 'Zaagblad');
  }
  if (/^chainsaw\s+guide\s+bar\b/i.test(clean)) {
    return clean.replace(/^chainsaw\s+guide\s+bar\b/i, 'Zaagblad');
  }
  if (/^([A-Za-z0-9.\-]+(?:\s+[A-Za-z0-9.\-]+){0,2})\s+(?:Li-Ion\s+|Lithium\s+)?Battery$/i.test(clean)) {
    return clean.replace(/\b(?:Li-Ion\s+|Lithium\s+)?Battery$/i, 'Accu');
  }
  if (/^([A-Za-z0-9.\-]+(?:\s+[A-Za-z0-9.\-]+){0,2})\s+Charger$/i.test(clean)) {
    return clean.replace(/\bCharger$/i, 'Oplader');
  }
  if (/^filter bag\s*\(5 pieces\)$/i.test(clean)) {
    return 'Filterzak (5 stuks)';
  }
  const mowHeadMatch = clean.match(/^((?:AutoCut|PolyCut|SuperCut|DuroCut|TrimCut|FixCut)\s+[A-Za-z0-9.,\-\s]+?)\s+Mowing\s+(?:Line\s+)?Head(.*)$/i);
  if (mowHeadMatch) {
    return `${mowHeadMatch[1].trim()} Maaikop${normalizeSpecTail(mowHeadMatch[2])}`;
  }
  const duroLineMatch = clean.match(/^DuroCut\s+([A-Za-z0-9\-]+(?:\s+XXL)?)\s+Mowing\s+Line(.*)$/i);
  if (duroLineMatch) {
    const tail = normalizeSpecTail(duroLineMatch[2].trim());
    return `DuroCut ${duroLineMatch[1].trim()} maaidraad${tail ? ` ${tail}` : ''}`;
  }
  const repairForMatch = depth < 6 ? clean.match(/^Repair\s+Kit\s+for\s+(.+)$/i) : null;
  if (repairForMatch) {
    const target = repairForMatch[1].trim();
    const specMatchR = target.match(/^(.+?)\s+((?:Ø\s*\d|\d).*)$/i);
    const basePart = specMatchR ? specMatchR[1].trim() : target;
    const specPart = specMatchR ? ` ${normalizeSpecTail(specMatchR[2].trim())}` : '';
    const tTr = lookupGlossary(basePart) || translateHeadAndModifiers(basePart, depth + 1);
    if (tTr && tTr !== basePart) return `Reparatieset voor ${tTr.charAt(0).toLowerCase()}${tTr.slice(1)}${specPart}`;
  }
  const carbPrefixMatch = clean.match(/^((?:WT|HDA|C1Q|C1M|WJ|WG|LB|WTE|WTF|WYL|LA|HU|HD)[-\sA-Z0-9]+)\s+(Carburett?or(?:\s+Parts)?)(.*)$/i);
  if (carbPrefixMatch) {
    const tail = normalizeSpecTail(carbPrefixMatch[3].trim());
    return `Carburateur ${carbPrefixMatch[1].trim()}${tail ? ` ${tail}` : ''}`;
  }
  const guardForMatch = depth < 6 ? clean.match(/^(Guard|Protective\s+Cover|Cover)\s+for\s+(.+)$/i) : null;
  if (guardForMatch) {
    const target = guardForMatch[2].trim();
    const tTr = lookupGlossary(target) || translateHeadAndModifiers(target, depth + 1);
    const label = /^cover$/i.test(guardForMatch[1]) ? 'Kap voor' : 'Beschermkap voor';
    if (tTr && tTr !== target) return `${label} ${tTr.charAt(0).toLowerCase()}${tTr.slice(1)}`;
  }

  // 1d. Strip leading compatible-model list prefix when the trailing component translates cleanly
  const leadModelsMatch = clean.match(/^((?:(?:BG|BGE|BGA|BR|BT|FC|FR|FS|FSA|FSE|HL|HLA|HS|HSA|HSE|HT|HTA|KM|MM|MS|MSA|MSE|RM|RMA|SE|SG|SH|SHA|SP|SR|TS|MB|MA|MI|RMI|RE)\s*\d{2,3}[A-Z0-9.\-\/]*|0\d{2})(?:[\s,\/&]+(?:(?:BG|BGE|BGA|BR|BT|FC|FR|FS|FSA|FSE|HL|HLA|HS|HSA|HSE|HT|HTA|KM|MM|MS|MSA|MSE|RM|RMA|SE|SG|SH|SHA|SP|SR|TS|MB|MA|MI|RMI|RE)\s*\d{2,3}[A-Z0-9.\-\/]*|0\d{2}))*(?:\s+2-MIX)?)\s+(.+)$/i);
  if (leadModelsMatch && !/\b(?:battery|charger|case|plate|hose)\b/i.test(leadModelsMatch[2].split(/\s+/)[0] || '')) {
    const remTr = translateHeadAndModifiers(leadModelsMatch[2].trim());
    if (remTr && remTr !== leadModelsMatch[2].trim()) {
      return `${leadModelsMatch[1].trim()} ${remTr}`;
    }
  }

  // 1e. Leading dimension prefix: "<dim> <Head>" -> "<nl(Head)> <norm(dim)>"
  const leadDim = clean.match(LEAD_DIM_RE);
  if (leadDim) {
    const headTr = lookupGlossary(leadDim[2].trim()) || translateHeadAndModifiers(leadDim[2].trim());
    if (headTr && headTr !== leadDim[2].trim()) {
      return `${headTr} ${normalizeSpecTail(leadDim[1])}`.trim();
    }
  }

  // 2. "X / Y" dual slash component names (only pure word phrases, not fraction/imperial specs)
  if (/^[a-z\s\-()]+\s+\/\s+[a-z\s\-()]+$/i.test(clean)) {
    const parts = clean.split(' / ');
    if (parts.length === 2) {
      const t1 = lookupGlossary(parts[0]) || translateHeadAndModifiers(parts[0]);
      const t2 = lookupGlossary(parts[1]) || translateHeadAndModifiers(parts[1]);
      if (t1 !== parts[0] || t2 !== parts[1]) {
        return `${t1} / ${t2}`;
      }
    }
  }

  // 3. "<Head> with <Tail>" / "<Head> and <Tail>" (translate Tail recursively including specs)
  const withMatch = clean.match(/^(.+?)\s+(?:with|met)\s+(.+)$/i);
  if (withMatch) {
    const headTr = lookupGlossary(withMatch[1]) || translateHeadAndModifiers(withMatch[1].trim());
    const tailTr = translateHeadAndModifiers(withMatch[2].trim());
    if (headTr !== withMatch[1].trim() || tailTr !== withMatch[2].trim()) {
      const t = tailTr.charAt(0).toLowerCase() + tailTr.slice(1);
      return `${headTr} met ${t}`;
    }
  }

  const andMatch = clean.match(/^(.+?)\s+(?:and|en)\s+(.+)$/i);
  if (andMatch) {
    const headTr = lookupGlossary(andMatch[1]) || translateHeadAndModifiers(andMatch[1].trim());
    const tailTr = translateHeadAndModifiers(andMatch[2].trim());
    if (headTr !== andMatch[1].trim() && tailTr !== andMatch[2].trim()) {
      return `${headTr} en ${tailTr.charAt(0).toLowerCase() + tailTr.slice(1)}`;
    }
  }

  // 4. "<Head>, <Qualifier>" or "<Head> <position qualifier>"
  const commaMatch = clean.match(/^(.+?)[,.]\s*([a-z\s\-]+)$/i);
  if (commaMatch) {
    const headTr = lookupGlossary(commaMatch[1]) || translateHeadAndModifiers(commaMatch[1].trim());
    const qLc = commaMatch[2].trim().toLowerCase();
    const qualTr = POSITION_QUALIFIERS_NL.get(qLc);
    if (headTr && qualTr) {
      return `${headTr} (${qualTr})`;
    }
    const secTr = lookupGlossary(qLc) || translateHeadAndModifiers(qLc);
    if (headTr !== commaMatch[1].trim() && secTr !== qLc) {
      return `${headTr}, ${secTr.charAt(0).toLowerCase() + secTr.slice(1)}`;
    }
  }

  const posTailMatch = clean.match(/^(.+?)\s+(left|right|upper|lower|outer|inner|front|rear)$/i);
  if (posTailMatch) {
    const headTr = lookupGlossary(posTailMatch[1]) || translateHeadAndModifiers(posTailMatch[1].trim());
    const qualTr = POSITION_QUALIFIERS_NL.get(posTailMatch[2].toLowerCase());
    if (headTr && qualTr) {
      return `${headTr} (${qualTr})`;
    }
  }

  // 5. "<Head> DIN..." / "<Head> ISO..." / "<Head> IS-..." / "<Head> <technical dimension/model/series/spec>"
  const specMatch = clean.match(
    /^(.+?),?\s+((?:\(?(?:DIN(?:\s*EN)?|EN|ISO)\s*\d|IS[-\s/][A-Z0-9]|Ø\s*\d|\d+(?:[.,\/x×]\d+)?\s*(?:mm|cm|m|v|w|a|kw|hz|µf|uf|g|kg|l|t|dl|tg|z|"|'|litre|liters|liter)?|\d{3,4}\/\d+[a-z0-9\-]*|(?:Bosch|NGK|Champion|Walbro|Zama|Tillotson|Bing|Mahle|SW\d+|AAI|AP|AR|AK|AL|WT|HDA|C1Q|C1M|WJ|WG|LB|WTE|WTF|WYL|LA|HU|HD|HS|HT|HTA|HL|HLA|HSE|HSA|MSA|MSE|BGA|FSA|FSE|RMA|RM|MB|MI|RMI|RE|SE|SG|SH|SHA|SP|SR|BT|FC|FR|FS|BG|BR|MS|TS|KM|FG|STIHL)\b\s*[-A-Z0-9.\/]*|[A-Z]{1,4}\d+[A-Z0-9\-\/]*|-?M\d+(?:[.,x×]\d+)*|P\d+(?:[.,x×]\d+)*|DN\s*\d+|d\d+|\(\d+\/\d+\)|\.\d+"|\b(?:Standard\s+size|XXL\s+Version|One\s+Size|Size\s+(?:Small|Medium|Large)\s*(?:\([SML]\))?)\b).*)$/i
  );
  if (specMatch) {
    const headRaw = specMatch[1].trim();
    const specRaw = specMatch[2].trim();
    const headTr = lookupGlossary(headRaw) || (/^(?:carburett?or|cover|hand guard|plug|air filter|spark plug)$/i.test(headRaw) ? lookupGlossary(headRaw) : translateHeadAndModifiers(headRaw));
    const normSpec = normalizeSpecTail(specRaw);
    if (headTr && (headTr !== headRaw || normSpec !== specRaw)) {
      return `${headTr} ${normSpec}`.trim();
    }
  }

  // 5b. "<Head> <Series>" fallback
  const serMatch = clean.match(SERIES_TAIL_RE);
  if (serMatch) {
    const h = lookupGlossary(serMatch[1].trim());
    if (h) return `${h} ${normalizeSpecTail(serMatch[2].trim())}`;
  }

  // 6. "<Head> kit" / "<Head> assembly" / "<Head> assy" / "Set of <Head>"
  const setOfMatch = clean.match(/^set\s+of\s+(.+?)(?:\s+(\d+.*))?$/i);
  if (setOfMatch) {
    const itemTr = lookupGlossary(setOfMatch[1]) || lookupGlossary(setOfMatch[1].replace(/s$/, ''));
    if (itemTr) {
      const tail = setOfMatch[2] ? ` ${normalizeSpecTail(setOfMatch[2])}` : '';
      return `Set ${itemTr.charAt(0).toLowerCase() + itemTr.slice(1)}${tail}`;
    }
  }

  const kitMatch = clean.match(/^(.+?)\s+kit(?:\s+(.*))?$/i);
  if (kitMatch) {
    const baseTr = lookupGlossary(kitMatch[1]) || translateHeadAndModifiers(kitMatch[1]);
    if (baseTr && baseTr !== kitMatch[1]) {
      const suffix = kitMatch[2] ? ` ${normalizeSpecTail(kitMatch[2])}` : '';
      const combined = baseTr.toLowerCase().endsWith('set') ? baseTr : `${baseTr}set`;
      return `${combined}${suffix}`;
    }
  }

  const assyMatch = clean.match(/^(.+?)\s+(?:assembly|assy\.?)(?:\s+(.*))?$/i);
  if (assyMatch) {
    const baseTr = lookupGlossary(assyMatch[1]) || translateHeadAndModifiers(assyMatch[1]);
    if (baseTr && baseTr !== assyMatch[1]) {
      const suffix = assyMatch[2] ? ` ${normalizeSpecTail(assyMatch[2])}` : '';
      return `${baseTr} (compleet)${suffix}`;
    }
  }

  // 7. Model-plate / pictogram / cover / warning prefixes followed by STIHL series code
  const seriesSuffixMatch = clean.match(/^(model plate|name plate|rating plate|warning pictogram)\s+([a-z0-9\-\/\s]+)$/i);
  if (seriesSuffixMatch) {
    const prefixTr = lookupGlossary(seriesSuffixMatch[1]);
    if (prefixTr) {
      return `${prefixTr} ${seriesSuffixMatch[2].trim().toUpperCase()}`;
    }
  }

  // 8. Structured modifier + base noun composition
  for (const [prefixEn, prefixNl] of COMPOUND_PREFIX_NL.entries()) {
    if (lc.startsWith(`${prefixEn} `) && lc.length > prefixEn.length + 1) {
      const remainder = clean.slice(prefixEn.length + 1).trim();
      const headTr = lookupGlossary(remainder) || translateHeadAndModifiers(remainder);
      if (headTr && headTr !== remainder) {
        return combineCompoundNl(prefixNl, headTr);
      }
    }
  }

  // 9. Trailing "(...)" parenthetical translation
  const parenMatch = clean.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (parenMatch) {
    const baseTr = lookupGlossary(parenMatch[1].trim()) || translateHeadAndModifiers(parenMatch[1].trim());
    const parenNorm = normalizeSpecTail(parenMatch[2].trim());
    if (baseTr !== parenMatch[1].trim() || parenNorm !== parenMatch[2].trim()) {
      return `${baseTr} (${parenNorm})`;
    }
  }

  return clean;
}

export class PartNameNormalizer {
  /**
   * Reload overrides map and glossary from disk.
   */
  static reloadOverrides() {
    loadOverrides();
    loadGlossary();
  }

  /**
   * Exposes loaded canonical Dutch glossary entries for search alias builders and audits.
   */
  static getGlossaryTerms() {
    return canonicalTerms;
  }

  /**
   * Normalizes a raw part name into a safe, clean technical Dutch display name.
   *
   * @param {string} rawName - original harvested part name
   * @param {string} [partNumber] - canonical 11-digit part number for prefix stripping
   * @returns {string} clean display name
   */
  static normalizeDisplayName(rawName, partNumber = '') {
    return PartNameNormalizer.normalizePartName(rawName, partNumber);
  }

  /**
   * Normalizes a raw part name into German technical terminology (for /de/ pages).
   * Preserves raw part name and never emits Dutch labels on German routes.
   *
   * @param {string} rawName
   * @param {string} [partNumber]
   * @returns {string}
   */
  static normalizeGermanDisplayName(rawName, partNumber = '') {
    if (!rawName || typeof rawName !== 'string') return '';
    if (rawName.includes('\uFFFD')) {
      const formatted = PartNormalizer.formatPartNumber(partNumber);
      return formatted ? `Ersatzteil ${formatted}` : 'STIHL Ersatzteil';
    }
    let clean = rawName
      .replace(/&#8203;/g, '')
      .replace(/&#8209;/g, '-')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&nbsp;/g, ' ')
      .replace(/^(?:genuine\s+)?stihl\s+/i, '')
      .replace(/^\d{4}[\s\-]?\d{3}[\s\-]?\d{4}\s*/i, '')
      .replace(/^\d{11}\s*/i, '')
      .trim();
    const directDe = dePhraseMap.get(clean.toLowerCase());
    if (directDe) return directDe;
    return clean || rawName;
  }

  /**
   * Collects remaining untranslated / partially English-German terms into a backlog list
   * for future terminology expansion (strictly idempotent and non-destructive).
   *
   * @param {Array<{part_number: string, part_name: string}>} parts
   * @returns {Object}
   */
  static collectTranslationBacklog(parts = []) {
    const NON_NL_RE = /\b(?:screw|nut|bolt|washer|plate|cover|housing|holder|bracket|lever|shaft|pin|bushing|bush|sleeve|spring|seal|gasket|hose|pipe|cable|wire|switch|handle|guard|shield|plug|cap|tank|valve|pump|gear|wheel|roller|bearing|clutch|brake|bar|chain|blade|head|line|spool|clamp|hook|arm|rod|support|spacer|collar|insert|guide|rail|body|box|case|knob|grip|button|coil|fan|impeller|baffle|deflector|duct|tube|nozzle|jet|needle|float|bowl|throttle|choke(?!-as\b)|primer|bulb|boot|damper|buffer|mount|strap|harness|belt|pulley|sprocket|hub|flange|axle|tire|tyre|seat|chute|catcher|bag|auger|bit|tool|wrench|spanner|key|gauge|tester|manual|instruction|terminal|fuse|relay|battery|charger|engine|cylinder|piston|crankcase|crankshaft|flywheel|ignition|carburetor|carburettor|muffler|exhaust|starter|manifold|schraube|mutter|scheibe|deckel|gehäuse|halter|hebel|welle|stift|buchse|hülse|feder|dichtung|schlauch|schalter|griff|schutz|stecker|stopfen|ventil|pumpe|rad|kupplung|bremse|schiene|kette|messer|kopf|faden|satz|klemme|haken|stange|stütze|kasten|düse|nadel|vergaser|auspuff|zylinder|kolben|kurbelwelle|anwerfer|zündspule|zündkerze|assembly|assy)\b/i;
    const freq = new Map();
    const sampleByHead = new Map();
    let totalChecked = 0;
    let remainingCount = 0;
    for (const p of (Array.isArray(parts) ? parts : [])) {
      totalChecked++;
      const nl = PartNameNormalizer.normalizeDisplayName(p.part_name, p.part_number);
      // `bar` is both an English noun (guide bar) and the Dutch pressure unit
      // (2,0 bar). A unit directly after a number is not untranslated English,
      // so it is removed before the English/German noun check runs.
      const nlForCheck = nl.replace(/\b\d+(?:[.,]\d+)?\s*bar\b/gi, ' ');
      if (NON_NL_RE.test(nlForCheck)) {
        remainingCount++;
        const head = nl.toLowerCase().replace(/\s+\d.*$/, '').replace(/\s+(?:is-|din\s|ø).*$/i, '').trim();
        freq.set(head, (freq.get(head) || 0) + 1);
        if (!sampleByHead.has(head)) sampleByHead.set(head, { part_number: p.part_number, raw: p.part_name, current_nl: nl });
      }
    }
    const entries = [...freq.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([term, count]) => ({ term, count, sample: sampleByHead.get(term) }));
    return {
      schema_version: 'wave6-translation-backlog-v1',
      generated_at: new Date().toISOString(),
      total_checked: totalChecked,
      translated_clean_count: totalChecked - remainingCount,
      remaining_untranslated_parts: remainingCount,
      dutch_coverage_pct: totalChecked > 0 ? Number((((totalChecked - remainingCount) / totalChecked) * 100).toFixed(2)) : 100,
      distinct_terms_count: entries.length,
      terms: entries
    };
  }

  /**
   * Evaluates deterministic quality status of a part name.
   *
   * @param {string} rawName - original harvested part name
   * @param {string} [partNumber] - canonical 11-digit part number
   * @returns {string} CLEAN | NORMALIZED_SAFE | EXPLICIT_OVERRIDE | ENCODING_UNRESOLVED | RETAILER_STYLE_UNRESOLVED | MISSING
   */
  static assessQuality(rawName, partNumber = '') {
    if (!rawName || typeof rawName !== 'string' || !rawName.trim()) {
      return 'MISSING';
    }

    if (partNumber && overridesMap.has(partNumber)) {
      return 'EXPLICIT_OVERRIDE';
    }

    if (rawName.includes('\uFFFD')) {
      return 'ENCODING_UNRESOLVED';
    }

    if (/&#\d+;|&[a-z]+;|Ã¸|Âø|Ã¤|Âä|Ã¼|Âü|Ã¶|Âö/.test(rawName)) {
      return 'NORMALIZED_SAFE';
    }

    if (/\b(?:genuine|for stihl)\b/i.test(rawName) || /\b-\s*OEM\s*No/i.test(rawName)) {
      return 'NORMALIZED_SAFE';
    }

    const normalized = PartNameNormalizer.normalizePartName(rawName, partNumber);
    if (normalized !== rawName) {
      return 'NORMALIZED_SAFE';
    }

    return 'CLEAN';
  }

  /**
   * Normalizes a raw part name into a safe, clean technical display name.
   * Fails closed on unknown characters (U+FFFD).
   *
   * @param {string} rawName - original harvested part name
   * @param {string} [partNumber] - canonical 11-digit part number for prefix stripping
   * @returns {string} clean display name
   */
  static normalizePartName(rawName, partNumber = '') {
    if (!rawName || typeof rawName !== 'string') return '';

    // 1. Check approved explicit override
    if (partNumber && overridesMap.has(partNumber)) {
      return overridesMap.get(partNumber);
    }

    // 2. Fail closed on unresolved Unicode replacement character U+FFFD
    // Never guess U+FFFD as Ø or any other arbitrary character
    if (rawName.includes('\uFFFD')) {
      const formatted = PartNormalizer.formatPartNumber(partNumber);
      return formatted ? `Onderdeel ${formatted}` : 'STIHL onderdeel';
    }

    // 3. Normalize deterministic HTML entities, whitespace, and unambiguous mojibake sequences
    let clean = rawName
      .replace(/&#8203;/g, '')
      .replace(/&#8209;/g, '-')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&nbsp;/g, ' ')
      .replace(/\t+/g, ' ')
      .replace(/Ã¸|Âø/g, 'ø')
      .replace(/Ã¤|Âä/g, 'ä')
      .replace(/Ã¼|Âü/g, 'ü')
      .replace(/Ã¶|Âö/g, 'ö')
      .replace(/\s{2,}/g, ' ')
      .trim();

    // 4. Strip vendor / availability / retailer prefix and duplicate part numbers iteratively
    let changed = true;
    while (changed) {
      const prev = clean;
      clean = clean.replace(/^(?:\(\s*NO LONGER AVAILABLE\s*\)|\[\s*NO LONGER AVAILABLE\s*\]?|\[\s*NO LOMGER AVAILABLE\s*\]?|NO LONGER AVAILABLE|NO LOMGER AVAILABLE)\s*/i, '');
      clean = clean.replace(/^(?:genuine\s+)?stihl\s+/i, '');
      clean = clean.replace(/^(?:&\s+Viking|Viking|STIHL\/Viking)\s+/i, '');
      clean = clean.replace(/^genuine\s+/i, '');
      clean = clean.replace(/^ST\s*\d{4}[\s\-]?\d{3}[\s\-]?\d{4}\s*/i, '');
      clean = clean.replace(/^ST\s*(?=\d{4})/i, '');
      clean = clean.replace(/^(?:0\d{2}(?:\s+[SC])?|(?:BG|BGE|BGA|BR|BT|FC|FR|FS|FSA|FSE|HL|HLA|HS|HSA|HSE|HT|HTA|KM|MM|MS|MSA|MSE|RM|RMA|SE|SG|SH|SHA|SP|SR|TS)\s*\d{2,3}[A-Z0-9\-\/]*)(?:\s+2-MIX)?(?:[\s,\/&]+(?:0\d{2}(?:\s+[SC])?|(?:BG|BGE|BGA|BR|BT|FC|FR|FS|FSA|FSE|HL|HLA|HS|HSA|HSE|HT|HTA|KM|MM|MS|MSA|MSE|RM|RMA|SE|SG|SH|SHA|SP|SR|TS)\s*\d{2,3}[A-Z0-9\-\/]*))*\s+(?=[A-Z0-9].*[a-zA-Z]{3})/g, '');
      if (partNumber) {
        const formattedPart = PartNormalizer.formatPartNumber(partNumber);
        clean = clean.replace(new RegExp(`^${partNumber}\\s*`, 'i'), '');
        if (formattedPart) {
          clean = clean.replace(new RegExp(`^${formattedPart}\\s*`, 'i'), '');
        }
      }
      clean = clean.replace(/^\d{4}[\s\-]?\d{3}[\s\-]?\d{4}\s*/i, '');
      clean = clean.replace(/^\d{11}\s*/i, '');
      changed = (clean !== prev);
    }

    // 5. Strip trailing retailer / compatibility model lists and broken pack suffixes (iteratively for idempotence)
    let stripChanged = true;
    while (stripChanged) {
      const prev = clean;
      clean = clean.replace(/\s*-\s*See Note\s*$/i, '');
      clean = clean.replace(/\s*-\s*ONLY \d+ LEFT\s*$/i, '');
      clean = clean.replace(/\s*\(\s*Obsolete\s*\)\s*$/i, '');
      clean = clean.replace(/\s*-\s*\d{4}\s+\d{3}\s+\d{4}\s*$/i, '');
      clean = clean.replace(/\s*\(\(\s*(?:For|Fits|Voor|Für)\b[^)]*\)\)\s*$/i, '');
      clean = clean.replace(/\s*\(\(\s*Qty\b.*$/i, '');
      clean = clean.replace(/\s+(?:for|fits)\s+(?:the\s+)?[A-Z0-9]{1,4}\s*\d*[a-z0-9\s\/\.,\-_]*$/i, '');
      clean = clean.replace(/\s+(?:for|fits)\s+(?:the\s+)?(?:RE|MS|HS|FS|RM|RMA|BT|BG|BR|TS|HL|HLA|HSA|HSE|KM|SE|SG|SH|SR|MM|HT|HTA|Viking|Spare|Petrol|Cordless)\b.*$/i, '');
      clean = clean.replace(/\s*-\s*ST\d{4}[\s\-]?\d{3}[\s\-]?\d{4}$/i, '');
      clean = clean.replace(/\s+(?:for|fits|voor|met)\s*$/i, '');
      clean = clean.replace(/\s+(?:Chainsaw|Brushcutter|Hedgetrimmer|Hedge Trimmer|Blower|Trimmer|Clearing Saw|Disc Cutter|Cold Pressure Washer|Pressure Washer|Lawn\s*Mower|Kombi Engine|Electric Shredder)\s+Parts?\b.*$/i, '');
      clean = clean.replace(/\s+(?:(?:BG|BGE|BGA|BR|BT|FC|FR|FS|FSA|FSE|HL|HLA|HS|HSA|HSE|HT|KM|MM|MS|MSA|MSE|RM|RMA|SE|SG|SH|SHA|SP|SR|TS)\s*\d{2,3}[A-Z0-9\-\/]*|0\d{2}\s*\/\s*0\d{2})\b[\s,\/\-]+(?:[A-Z0-9,\s\/\-\.\|]*\bParts\b.*|(?:BG|BGE|BGA|BR|BT|FC|FR|FS|FSA|FSE|HL|HLA|HS|HSA|HSE|HT|KM|MM|MS|MSA|MSE|RM|RMA|SE|SG|SH|SHA|SP|SR|TS|0\d{2})\b.*)$/i, '');
      clean = clean.replace(/\s+(?:BG|BGE|BGA|BR|BT|FC|FR|FS|FSA|FSE|HL|HLA|HS|HSA|HSE|HT|KM|MM|MS|MSA|MSE|RM|RMA|SE|SG|SH|SHA|SP|SR|TS)\s*\d{2,3}[A-Z0-9\-]*\s*\/\s*(?:BG|BGE|BGA|BR|BT|FC|FR|FS|FSA|FSE|HL|HLA|HS|HSA|HSE|HT|KM|MM|MS|MSA|MSE|RM|RMA|SE|SG|SH|SHA|SP|SR|TS)\s*\d{2,3}[A-Z0-9\-]*$/i, '');
      clean = clean.replace(/\s+-\s*OEM\s*No\.?\s*[\d\s\-]+$/i, '');
      clean = clean.replace(/\s*\(\s*pack\s+of\s+\d+\s*\)/gi, '');
      clean = clean.replace(/\s*,\s*pack of \d+.*$/gi, '');
      clean = clean.replace(/\s+pack of \d+.*$/gi, '');
      clean = clean.replace(/\s*\|\s*Stihl\s*.*$/i, '');
      clean = clean.replace(/\s+(?:for|fits|voor|met)\s*$/i, '');
      clean = clean.replace(/[\.\s\/]+$/, '').trim();
      stripChanged = (clean !== prev);
    }

    // 6. Central Dutch technical glossary + safe structural translation
    const translated = translateHeadAndModifiers(clean);
    let out = translated || clean || rawName;
    // Normalize units/standards once up front so outputs are strictly idempotent
    out = out
      .replace(/\b(\d+(?:[.,]\d+)?)\s*Mm\b/g, '$1 mm')
      .replace(/\b(\d+(?:[.,]\d+)?)\s*Cm\b/g, '$1 cm')
      .replace(/\bDin\s*(\d)/gi, 'DIN $1')
      .replace(/\bIso\s*(\d)/gi, 'ISO $1')
      .replace(/\(\s*Set\s+Of\s+(\d+)\s*\)/gi, '(set van $1)')
      .replace(/\b(\d+)\s+Teeth\b/gi, '$1-tands');
    while (/(\d)X(\d)/.test(out)) {
      out = out.replace(/(\d)X(\d)/g, '$1x$2');
    }
    return out;
  }
}
