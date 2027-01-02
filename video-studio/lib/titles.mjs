/**
 * Natural, commercially attractive NL/DE titles based on the actual content.
 *
 * Titles are composed from verified content signals only (detected model,
 * parts, systems, symptoms and actions that occur in the source text). They
 * are never literal word-for-word translations and never end in a broken
 * word or an ellipsis. Existing GSC queries are used for keywords when they
 * are relevant to the video content (see lib/gsc.mjs).
 */
import { normalizeText } from './util.mjs';

export const NATURAL_TITLE_VERSION = 'content-title-v1';

const MODEL_RE = /\b(MS|FS|HS|BR|BG|TS|TSA|BGE|FSA|SE|RE|SP|WP|HE|KA|ER|EA|HL|KM|BT|KMA|RMA|SGA|BGA|KGA|HSE|MSE|CSE)\s?-?\s?(\d{2,4}[A-Za-z]?)\b/i;

const PART_LEXICON = [
  { id: 'chain_catch', priority: 6, re: /\bchain catch(?:er)?\b|\bkettingvang(?:er)?\b|\bkettenf(?:ä|ae)nger\b/gi, nl: 'kettingvanger', de: 'Kettenfänger' },
  { id: 'fuel_filter', priority: 6, re: /\bfuel filter\b|\bbrandstoffilter\b|\bkraftstofffilter\b/gi, nl: 'brandstoffilter', de: 'Kraftstofffilter' },
  { id: 'air_filter', priority: 5, re: /\bair filter\b|\bluchtfilter\b|\bluftfilter\b/gi, nl: 'luchtfilter', de: 'Luftfilter' },
  { id: 'clutch', priority: 6, re: /\bclutch\b|\bkoppeling\b|\bkupplung\b/gi, nl: 'koppeling', de: 'Kupplung' },
  { id: 'fuel_system', priority: 5, re: /\bfuel system\b|\bbrandstofsysteem\b|\bkraftstoffsystem\b|\bfuel line\b|\bbrandstofleiding\b/gi, nl: 'brandstofsysteem', de: 'Kraftstoffsystem' },
  { id: 'injection', priority: 5, re: /\binjection(?: module| pump)?\b|\binjectie(?:module|pomp)?\b|\bein spritz(?:modul|pumpe)?\b|\beinspritz(?:modul|pumpe)?\b/gi, nl: 'injectiemodule', de: 'Einspritzmodul' },
  { id: 'carburetor', priority: 5, re: /\bcarburetor\b|\bcarburateur\b|\bvergaser\b/gi, nl: 'carburateur', de: 'Vergaser' },
  { id: 'pickup', priority: 4, re: /\bpick-?up body\b|\bpick-?up\b|\baanzuig(?:lichaam|k(?:ö|o)rper)\b/gi, nl: 'aanzuiglichaam', de: 'Ansaugkörper' },
  { id: 'primer', priority: 4, re: /\bprimer(?: body|lichaam|k(?:ö|o)rper)?\b|\bprimerk(?:ö|o)rper\b/gi, nl: 'primer', de: 'Primer' },
  { id: 'screen', priority: 4, re: /\b(?:internal )?screen\b|\bzeef\b|\bsieb\b/gi, nl: 'zeef', de: 'Sieb' },
  { id: 'spark_plug', priority: 5, re: /\bspark ?plug\b|\bbougie\b|\bz(?:ü|ue)ndkerze\b/gi, nl: 'bougie', de: 'Zündkerze' },
  { id: 'tank', priority: 3, re: /\b(?:fuel )?tank\b|\bbrandstoftank\b|\bkraftstofftank\b/gi, nl: 'brandstoftank', de: 'Kraftstofftank' },
  { id: 'hose', priority: 3, re: /\bhose\b|\bslang\b|\bschlauch\b/gi, nl: 'slang', de: 'Schlauch' },
  { id: 'manometer', priority: 3, re: /\bmanometer\b|\bpressure tester\b|\bdrukmeter\b|\bdruckmesser\b/gi, nl: 'drukmeter', de: 'Druckmesser' },
  { id: 'vent', priority: 3, re: /\bvent(?:ilation)?\b|\bontluchting\b|\bentl(?:ü|ue)ftung\b/gi, nl: 'ontluchting', de: 'Entlüftung' },
  { id: 'bearing', priority: 4, re: /\bbearings?\b|\blager\b/gi, nl: 'lager', de: 'Lager' },
  { id: 'drum', priority: 4, re: /\bdrum\b|\btrommel\b/gi, nl: 'trommel', de: 'Trommel' },
  { id: 'gasket', priority: 4, re: /\bgasket\b|\bpakking\b|\bdichtung\b/gi, nl: 'pakking', de: 'Dichtung' },
  { id: 'piston', priority: 4, re: /\bpiston\b|\bzuiger\b|\bkolben\b/gi, nl: 'zuiger', de: 'Kolben' },
  { id: 'cylinder', priority: 4, re: /\bcylinder\b|\bcilinder\b|\bzylinder\b/gi, nl: 'cilinder', de: 'Zylinder' }
];

const SYMPTOM_LEXICON = [
  { id: 'vibration', priority: 5, re: /\bvibrat(?:ion|ions|ing|e|es)?\b|\btrilling(?:en|ing)?\b|\bschwingung(?:en)?\b/gi, nl: 'trillingen', de: 'Vibrationen' },
  { id: 'broken', priority: 4, re: /\bbroken\b|\bgebroken\b|\bdefekt\b|\bkaputt\b/gi, nl: 'gebroken onderdeel', de: 'defektes Teil' },
  { id: 'leak', priority: 4, re: /\bleak(?:ing|age)?\b|\blek(?:kage)?\b|\bundicht(?:igkeit)?\b/gi, nl: 'lekkage', de: 'Undichtigkeit' },
  { id: 'dirty', priority: 2, re: /\b(?:extremely )?dirty\b|\bvuil\b|\bschmutzig\b/gi, nl: 'vervuiling', de: 'Verschmutzung' }
];

const ACTION_LEXICON = [
  { id: 'replace', priority: 5, re: /\breplac(?:e|ing)\b|\bvervang(?:en|t)?\b|\bersetz(?:en|t)?\b/gi, nl: 'vervangen', de: 'ersetzen' },
  { id: 'test', priority: 4, re: /\btest(?:ing|s)?\b|\bpressure test\b|\bpump it\b|\btesten\b|\bprüfen\b|\bpruefen\b/gi, nl: 'testen', de: 'testen' },
  { id: 'check', priority: 4, re: /\bcheck(?:ing)?\b|\binspect(?:ing)?\b|\bcontroleren\b|\bcontroleer\b|\bprüf(?:en|e)\b|\bpruef(?:en|e)\b/gi, nl: 'controleren', de: 'prüfen' },
  { id: 'clean', priority: 3, re: /\bclean(?:ing|ed)?\b|\breinig(?:en|t)?\b|\bschoonmaak(?:en)?\b/gi, nl: 'reinigen', de: 'reinigen' },
  { id: 'remove', priority: 3, re: /\bremov(?:e|ing)\b|\bverwijder(?:en|t)?\b|\bentfern(?:en|t)?\b/gi, nl: 'verwijderen', de: 'entfernen' },
  { id: 'disassemble', priority: 3, re: /\bdisassembl(?:e|ing)\b|\bdemonter(?:en|ing)\b|\bzerleg(?:en|t)?\b/gi, nl: 'demonteren', de: 'zerlegen' },
  { id: 'assemble', priority: 3, re: /\breassembl(?:e|ing)\b|\bassembl(?:e|ing)\b|\bmont(?:eren|age)\b|\bzusammenbau(?:en)?\b/gi, nl: 'monteren', de: 'montieren' }
];

const SERVICE_RE = /\b(?:service|maintenance|tune.?up|overhaul)\b|\bonderhoud\b|\bwartung\b/gi;
const REPAIR_RE = /\brepair(?:s|ing)?\b|\breparatie\b|\breparatur\b/gi;
const HOOKS = {
  nl: { step: 'stap voor stap', maintenance: 'groot onderhoud', intro: 'STIHL-uitleg' },
  de: { step: 'Schritt für Schritt', maintenance: 'Großwartung', intro: 'STIHL-Anleitung' }
};

function countMatches(text, re) {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  return (String(text || '').match(new RegExp(re.source, flags)) || []).length;
}

function matchesWithIndex(text, re) {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const out = [];
  const regex = new RegExp(re.source, flags);
  let match;
  while ((match = regex.exec(String(text || ''))) !== null) {
    out.push({ index: match.index, length: match[0].length, text: match[0] });
    if (match[0].length === 0) regex.lastIndex += 1;
  }
  return out;
}

function cap(text) {
  const clean = normalizeText(text);
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : clean;
}

function joinTopics(phrases, lang) {
  const clean = phrases.filter(Boolean);
  if (clean.length <= 1) return clean[0] || '';
  if (lang === 'de') return clean.length === 2 ? `${clean[0]} und ${clean[1]}` : `${clean[0]}, ${clean.slice(1, -1).join(', ')} und ${clean[clean.length - 1]}`;
  return clean.length === 2 ? `${clean[0]} en ${clean[1]}` : `${clean[0]}, ${clean.slice(1, -1).join(', ')} en ${clean[clean.length - 1]}`;
}

export function detectModel(project) {
  const candidates = [
    project?.title,
    project?.source?.metadata?.title,
    ...(project?.analysis?.models || []).map((m) => m?.model),
    ...(project?.analysis?.steps || []).map((s) => s.text || s.title),
    ...(project?.translations?.nl?.steps || []).map((s) => s.text),
    ...(project?.translations?.de?.steps || []).map((s) => s.text)
  ].filter(Boolean);
  for (const text of candidates) {
    const match = String(text).match(MODEL_RE);
    if (match) return `${match[1].toUpperCase()} ${match[2]}`;
  }
  return null;
}

/** Detect content signals (parts, symptoms, actions) with counts and positions. */
export function detectContentSignals(text) {
  const source = normalizeText(text);
  const parts = [];
  const symptoms = [];
  const actions = [];
  for (const entry of PART_LEXICON) {
    const hits = matchesWithIndex(source, entry.re);
    if (hits.length) parts.push({ ...entry, count: hits.length, positions: hits.map((h) => h.index), phrase: { nl: entry.nl, de: entry.de } });
  }
  for (const entry of SYMPTOM_LEXICON) {
    const hits = matchesWithIndex(source, entry.re);
    if (hits.length) symptoms.push({ ...entry, count: hits.length, positions: hits.map((h) => h.index), phrase: { nl: entry.nl, de: entry.de } });
  }
  for (const entry of ACTION_LEXICON) {
    const hits = matchesWithIndex(source, entry.re);
    if (hits.length) actions.push({ ...entry, count: hits.length, positions: hits.map((h) => h.index), phrase: { nl: entry.nl, de: entry.de } });
  }
  const service = countMatches(source, SERVICE_RE);
  const repair = countMatches(source, REPAIR_RE);
  const rank = (list) => [...list].sort((a, b) => (b.priority * 2 + b.count) - (a.priority * 2 + a.count) || a.id.localeCompare(b.id));
  return { parts: rank(parts), symptoms: rank(symptoms), actions: rank(actions), service, repair };
}

function actionNearPart(action, part, windowSize = 90) {
  for (const a of action.positions) {
    for (const p of part.positions) {
      if (Math.abs(a - p) <= windowSize) return true;
    }
  }
  return false;
}

/** Build a compact natural topic phrase for one content window. */
export function topicPhraseFor(text, lang = 'nl') {
  const signals = detectContentSignals(text);
  const topPart = signals.parts[0] || null;
  const secondPart = signals.parts[1] || null;
  const topSymptom = signals.symptoms[0] || null;
  const candidates = [];
  if (topPart) {
    const relatedAction = signals.actions.find((action) => actionNearPart(action, topPart));
    if (relatedAction) {
      candidates.push({ text: `${topPart.phrase[lang]} ${relatedAction.phrase[lang]}`, kind: 'action' });
    }
    if (secondPart) candidates.push({ text: joinTopics([topPart.phrase[lang], secondPart.phrase[lang]], lang), kind: 'two' });
    candidates.push({ text: topPart.phrase[lang], kind: 'part' });
  }
  if (topSymptom) candidates.push({ text: topSymptom.phrase[lang], kind: 'symptom' });
  if (topPart && topSymptom) candidates.push({ text: joinTopics([topPart.phrase[lang], topSymptom.phrase[lang]], lang), kind: 'part-symptom' });
  return { phrase: candidates[0]?.text || '', alternatives: candidates.map((c) => c.text), signals };
}

function fitWithin(text, maxLength) {
  const clean = normalizeText(text).replace(/[.!?]+$/u, '').replace(/…/g, '').trim();
  if (clean.length <= maxLength) return clean;
  return '';
}

function fallbackBase(project, maxLength) {
  const raw = normalizeText(project?.title || '')
    .replace(/\b(?:praktijktest|testvideo|test)\b/gi, '')
    .replace(/\s*[-–—|]\s*$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/u, '')
    .trim();
  if (raw && raw.length <= maxLength) return raw;
  return '';
}

/**
 * Natural title for the whole video (without channel suffix). Never uses a
 * literal machine translation and never truncates mid-word.
 */
export function naturalProjectTitle(project, lang = 'nl') {
  const target = lang === 'de' ? 'de' : 'nl';
  const manual = project?.title_meta?.[target]?.source === 'manual' && project?.titles?.[target];
  if (manual) return normalizeText(project.titles[target]).replace(/…/g, '').trim();
  const model = detectModel(project);
  const texts = (project?.analysis?.steps || []).map((s) => s.text || s.title || '');
  const fullText = [project?.title, ...texts, ...(project?.analysis?.transcript || []).map((s) => s.text || '')].join(' ');
  const signals = detectContentSignals(fullText);
  const maxBase = 80;
  const modelPrefix = model ? `STIHL ${model}: ` : '';
  const room = Math.max(20, maxBase - modelPrefix.length);
  const topicParts = [];
  const seenPhrases = new Set();
  for (const part of signals.parts.slice(0, 4)) {
    if (seenPhrases.has(part.phrase[target])) continue;
    seenPhrases.add(part.phrase[target]);
    topicParts.push(part.phrase[target]);
    if (topicParts.length >= 3) break;
  }
  for (const symptom of signals.symptoms.slice(0, 2)) {
    if (topicParts.length >= 3) break;
    if (seenPhrases.has(symptom.phrase[target])) continue;
    seenPhrases.add(symptom.phrase[target]);
    topicParts.push(symptom.phrase[target]);
  }
  // GSC terms that occur in the content can promote a relevant topic.
  const gscTerms = (project?.seo?.gsc?.matched || [])
    .flatMap((row) => String(row.query || '').toLowerCase().split(/[^a-z0-9à-ÿ]+/i))
    .filter(Boolean);
  if (gscTerms.length) {
    for (const part of signals.parts) {
      if (!topicParts.includes(part.phrase[target]) && gscTerms.some((term) => part.phrase[target].includes(term) || part.phrase.de.includes(term) || part.phrase.nl.includes(term))) {
        topicParts.unshift(part.phrase[target]);
        break;
      }
    }
  }
  const topics = [];
  for (const phrase of topicParts) {
    const candidate = joinTopics([...topics, phrase], target);
    if (candidate.length <= room) topics.push(phrase);
    if (topics.length >= 2) break;
  }
  const service = signals.service > 0 || signals.repair > 0;
  let core = '';
  if (service) {
    const label = HOOKS[target].maintenance;
    const withTopics = topics.length ? `${label}, ${joinTopics(topics, target)}` : label;
    core = fitWithin(withTopics, room) || label;
  } else if (topics.length) {
    core = fitWithin(joinTopics(topics, target), room);
  }
  if (!core) {
    const fallback = fallbackBase(project, Math.max(20, maxBase - modelPrefix.length));
    core = fallback || HOOKS[target].intro;
  }
  let title = `${modelPrefix}${core}`.trim();
  if (title.length > maxBase) title = core.length <= maxBase ? core : fitWithin(core, maxBase) || HOOKS[target].intro;
  return cap(title);
}

/**
 * Natural title for one planned Short, using only the window's own source
 * content. Returns title, short headline and topic phrase.
 */
export function naturalShortTitle(short, project, lang = 'nl', { channel = null, maxTitleLength = 100 } = {}) {
  const target = lang === 'de' ? 'de' : 'nl';
  const model = detectModel({ ...project, analysis: { ...(project?.analysis || {}), steps: short?.steps || [] } }) || detectModel(project);
  const windowText = [
    short?.title_source,
    ...(short?.steps || []).map((s) => `${s.text || ''} ${s.title || ''}`)
  ].filter(Boolean).join(' ');
  const { phrase, alternatives } = topicPhraseFor(windowText, target);
  const brandSuffix = channel?.brand_suffix ? ` | ${normalizeText(channel.brand_suffix)}` : '';
  const maxBase = Math.max(24, (Number(maxTitleLength) || 100) - brandSuffix.length);
  const withModel = (core) => {
    if (!core) return '';
    if (!model) return cap(core);
    return cap(target === 'de' ? `${core} bei STIHL ${model}` : `${core} bij STIHL ${model}`);
  };
  const candidates = [];
  if (phrase) {
    candidates.push(withModel(phrase));
    candidates.push(cap(phrase));
    for (const alt of alternatives.slice(1)) {
      candidates.push(withModel(alt));
      candidates.push(cap(alt));
    }
  }
  if (model) candidates.push(cap(`STIHL ${model}: ${HOOKS[target].intro.replace(/^STIHL-/, '')}`));
  candidates.push(fallbackBase(project, maxBase));
  let title = '';
  for (const candidate of candidates) {
    const fitted = fitWithin(candidate, maxBase);
    if (fitted) { title = fitted; break; }
  }
  if (!title) title = model ? `STIHL ${model}` : HOOKS[target].intro;
  const headlineSource = phrase || alternatives[0] || title.replace(/^STIHL\s+\S+\s*\d*[A-Za-z]?:\s*/i, '');
  const headline = cap(fitWithin(headlineSource, 46) || fitWithin(phrase, 46) || detectModel(project) || HOOKS[target].intro);
  const kicker = [channel?.thumbnail_kicker || HOOKS[target].intro, model].filter(Boolean).join(' · ');
  return {
    title,
    headline,
    kicker,
    topic: phrase,
    model,
    alternatives: alternatives.slice(0, 4),
    version: NATURAL_TITLE_VERSION
  };
}

/** Strip the channel suffix from a localized Short title for on-screen intro use. */
export function titleWithoutBrand(title, channel) {
  const clean = normalizeText(title);
  const suffix = channel?.brand_suffix ? ` | ${normalizeText(channel.brand_suffix)}` : '';
  if (suffix && clean.endsWith(suffix)) return clean.slice(0, -suffix.length).trim();
  return clean.replace(/…/g, '').trim();
}

export const titlesInternals = { PART_LEXICON, SYMPTOM_LEXICON, ACTION_LEXICON, SERVICE_RE, MODEL_RE };
