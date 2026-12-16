/**
 * src/seo/PartTypeLexicon.js
 *
 * Phase 120 — shared, deterministic vocabulary for concrete STIHL part types.
 * It is used in two places only:
 *   1. GSC category B (model + concrete part type) to match only parts of the
 *      named machine family whose canonical part name is that product type.
 *   2. Future first-party search telemetry, which stores a safe category code
 *      instead of the raw free-text query.
 *
 * Patterns are matched against diacritic-stripped, lowercased text. A rule is
 * never a demand claim: it only recognises a physical part-type word.
 */

function stripDiacritics(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizePartTypeText(value) {
  return stripDiacritics(value).toLowerCase().replace(/\s+/g, ' ').trim();
}

const KIT_OR_SET_EXCLUDE = /\b(?:onderhoudsset|service\s*kit|revisieset|repair\s*kit|set\s+of\s+tools|gereedschapsset|tune[- ]?up)\b/i;

export const PART_TYPE_RULES = Object.freeze([
  {
    key: 'bougiekap',
    label: 'Bougiekap',
    queryPattern: /\b(?:bougiekap|bougiestekker|zundkerzenstecker|spark\s+plug\s+cap)\b/i,
    partPattern: /\b(?:bougiekap|bougiestekker|zundkerzenstecker|spark\s+plug\s+cap)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'luchtfilter',
    label: 'Luchtfilter',
    queryPattern: /\b(?:luchtfilter|luftfilter|air\s+filter)\b/i,
    partPattern: /\b(?:luchtfilter|luftfilter|air\s+filter)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'brandstoffilter',
    label: 'Brandstoffilter',
    queryPattern: /\b(?:brandstoffilter|benzinefilter|brandstofzeef|kraftstofffilter|fuel\s+filter)\b/i,
    partPattern: /\b(?:brandstoffilter|benzinefilter|brandstofzeef|kraftstofffilter|fuel\s+filter)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'oliefilter',
    label: 'Oliefilter',
    queryPattern: /\b(?:oliefilter|olfilter|oil\s+filter)\b/i,
    partPattern: /\b(?:oliefilter|olfilter|oil\s+filter)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'filter',
    label: 'Filter',
    generic: true,
    queryPattern: /\bfilter\b/i,
    partPattern: /\bfilter\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'bougie',
    label: 'Bougie',
    queryPattern: /\b(?:bougie|bougies|zundkerze|zundkerzen|spark\s+plug|spark\s+plugs)\b/i,
    partPattern: /\b(?:bougie|bougies|zundkerze|zundkerzen|spark\s+plug|spark\s+plugs)\b/i,
    partExclude: /\b(?:bougiekap|bougiestekker|bougiesleutel|steekdop|chart|tabel)\b/i
  },
  {
    key: 'carburateur',
    label: 'Carburateur',
    queryPattern: /\b(?:carburateur|carburetor|vergaser)\b/i,
    partPattern: /\b(?:carburateur|carburetor|vergaser)\b/i,
    partExclude: /\b(?:revisieset|deksel|stelschroef|pakking|membraan|veer|hendel|schroef|slang|afstelkaliber|kit|set|carburetor\s+parts)\b/i
  },
  {
    key: 'membraan',
    label: 'Membraan',
    queryPattern: /\b(?:membraan|membran|membrane)\b/i,
    partPattern: /\b(?:membraan|membran|membrane)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'trekstarter',
    label: 'Trekstarter',
    queryPattern: /\b(?:trekstarter|startinrichting|startinrichtung|recoil\s+starter)\b/i,
    partPattern: /\b(?:trekstarter|startinrichting|startinrichtung|recoil\s+starter|handstarter)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'startkoord',
    label: 'Startkoord',
    queryPattern: /\b(?:startkoord|starterschnur|startseil|starter\s+cord)\b/i,
    partPattern: /\b(?:startkoord|starterschnur|startseil|starter\s+cord)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'startveer',
    label: 'Startveer',
    queryPattern: /\b(?:startveer|starterveer|startfeder|recoil\s+spring)\b/i,
    partPattern: /\b(?:startveer|starterveer|startfeder|recoil\s+spring|spiraalveer)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'oliepomp',
    label: 'Oliepomp',
    queryPattern: /\b(?:oliepomp|ölpumpe|olpumpe|oil\s+pump)\b/i,
    partPattern: /\b(?:oliepomp|olpumpe|oil\s+pump)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'zaagketting',
    label: 'Zaagketting',
    queryPattern: /\b(?:zaagketting|saw\s*chain|sagekette)\b|\bketting\b/i,
    partPattern: /\b(?:zaagketting|saw\s*chain|sagekette)\b|\bketting\b|\bketting(?!wiel|span|geleid|bescherm|rem|vanger|smeer|olie|zaag)/i,
    partExclude: /\b(?:kettingwiel|kettingwieldeksel|kettingspanschroef|kettingwielset|kettinggeleiding|kettingvanger|kettingbeschermer|kettingrem|kettingolie|kettingzaag|sharpening|slijp)\b/i
  },
  {
    key: 'zaagblad',
    label: 'Zaagblad',
    queryPattern: /\b(?:zaagblad|geleiderail|führungsschiene|fuhrungsschiene|guide\s+bar)\b/i,
    partPattern: /\b(?:zaagblad|geleiderail|fuhrungsschiene|guide\s+bar)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'zuiger',
    label: 'Zuiger',
    queryPattern: /\b(?:zuiger|kolben|piston)\b/i,
    partPattern: /\b(?:zuiger|kolben|piston)\b/i,
    partExclude: /\b(?:zuigerveer|zuigerpen|zuigerklem|zuigerborg|piston\s+ring|piston\s+pin|cilinder\s+en\s+zuiger|zylinder\s+und\s+kolben|cylinder\s+and\s+piston)\b/i
  },
  {
    key: 'cilinder',
    label: 'Cilinder',
    queryPattern: /\b(?:cilinder|zylinder|cylinder)\b/i,
    partPattern: /\b(?:cilinder|zylinder|cylinder)\b/i,
    partExclude: /\b(?:cilinderpakking|cilinderkop|voetpakking|zylinderkopf|zylinderdichtung|cylinder\s+head|gasket|cilinder\s+en\s+zuiger|zylinder\s+und\s+kolben|cylinder\s+and\s+piston)\b/i
  },
  {
    key: 'koppeling',
    label: 'Koppeling',
    queryPattern: /\b(?:koppeling|kupplung|clutch)\b/i,
    partPattern: /\b(?:koppeling|kupplung|clutch)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'pakking',
    label: 'Pakking',
    queryPattern: /\b(?:pakking|dichtung|gasket)\b/i,
    partPattern: /\b(?:pakking|dichtung|gasket)\b/i,
    partExclude: /\b(?:pakkingset|dichtungsset|gasket\s+set)\b/i
  },
  {
    key: 'ontstekingsspoel',
    label: 'Ontstekingsspoel',
    queryPattern: /\b(?:ontstekingsspoel|zundspule|ignition\s+coil|bobine)\b/i,
    partPattern: /\b(?:ontstekingsspoel|zundspule|ignition\s+coil|bobine)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'sproeier',
    label: 'Sproeier',
    queryPattern: /\b(?:sproeier|duse|nozzle)\b/i,
    partPattern: /\b(?:sproeier|duse|nozzle)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'krukas',
    label: 'Krukas',
    queryPattern: /\b(?:krukas|kurbelwelle|crankshaft)\b/i,
    partPattern: /\b(?:krukas|kurbelwelle|crankshaft)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  },
  {
    key: 'benzinekraan',
    label: 'Benzinekraan',
    queryPattern: /\b(?:benzinekraan|kraftstoffhahn|fuel\s+tap)\b/i,
    partPattern: /\b(?:benzinekraan|kraftstoffhahn|fuel\s+tap)\b/i,
    partExclude: KIT_OR_SET_EXCLUDE
  }
]);

const RULE_BY_KEY = new Map(PART_TYPE_RULES.map(rule => [rule.key, rule]));

export function getPartTypeRule(key) {
  return RULE_BY_KEY.get(key) || null;
}

/**
 * Returns the concrete part-type keys recognised in a query. Generic `filter`
 * is dropped when a more specific filter type is present.
 *
 * @param {string} queryText
 * @returns {Array<string>}
 */
export function detectPartTypes(queryText) {
  const text = normalizePartTypeText(queryText);
  if (!text) return [];
  const matches = PART_TYPE_RULES.filter(rule => rule.queryPattern.test(text));
  const specific = matches.filter(rule => !rule.generic);
  return (specific.length > 0 ? specific : matches).map(rule => rule.key);
}

/**
 * True when a canonical part name matches the concrete product type.
 *
 * @param {string} partText
 * @param {string} typeKey
 * @param {string} [excludedText]
 * @returns {boolean}
 */
export function partMatchesPartType(partText, typeKey, excludedText = '') {
  const rule = RULE_BY_KEY.get(typeKey);
  if (!rule) return false;
  const text = normalizePartTypeText(partText);
  if (!text || !rule.partPattern.test(text)) return false;
  if (rule.partExclude && rule.partExclude.test(text)) return false;
  const excluded = normalizePartTypeText(excludedText);
  if (rule.partExclude && excluded && rule.partExclude.test(excluded)) return false;
  return true;
}

export function partTypeLabel(typeKey) {
  return RULE_BY_KEY.get(typeKey)?.label || null;
}
