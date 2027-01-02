/**
 * Translation with technical terminology protection and reliability checks.
 *
 * Providers:
 *  - local-ai (default): local neural translation with Helsinki-NLP OPUS-MT
 *    models (Apache-2.0 OR CC-BY-4.0, commercial use allowed) running on the
 *    local Python environment. No external API and no costs.
 *  - glossary: deterministic word swap, kept for backwards compatibility only.
 *    It is terminology support, never a publication-quality translator.
 *  - openai: optional external OpenAI-compatible chat API. Paid calls require
 *    explicit confirmation (confirmPaidCalls); a localhost endpoint is free.
 *  - libretranslate: optional self-hosted LibreTranslate endpoint.
 *  - manual: same as glossary but always marked uncertain.
 *
 * Part numbers, model numbers and measurements are protected and restored
 * verbatim. Every AI translation is validated: leftover source language,
 * invented model/part numbers and lost technical tokens make a unit unreliable.
 * The technical glossary is only used as terminology support; catalog product
 * titles are never injected into translations. Results are cached by content
 * hash, provider, model version and glossary version.
 */
import fs from 'node:fs';
import path from 'node:path';
import { STUDIO_DIR, dataPath, ensureDir } from './paths.mjs';
import { readJson, writeJsonAtomic, hashObject, normalizeText, nowIso, sha256, runProcess, ALLOWED_LANGUAGES } from './util.mjs';
import { loadSettings, getSecret, estimateExternalCost } from './settings.mjs';
import { loadTerminology } from './terminology.mjs';

const LANGUAGE_NAMES = { nl: 'Dutch', de: 'German', en: 'English' };

export function normalizeSourceLanguage(analysis, project) {
  const raw = String(analysis?.language_detected || project?.source?.metadata?.language || 'nl').toLowerCase();
  if (raw.startsWith('nl') || raw === 'dutch' || raw === 'nld') return 'nl';
  if (raw.startsWith('de') || raw === 'german' || raw === 'deu') return 'de';
  if (raw.startsWith('en') || raw === 'english' || raw === 'eng') return 'en';
  return 'nl';
}

const TOKEN_PATTERNS = [
  /\b\d{4}\s?\d{3}\s?\d{4}\b/g,               // OEM part number
  /\b(?:MS|FS|HS|BR|BG|TS|TSA|BGE|RE|SE|HL|KM|SP|WP|BT|HE|KA|ER|EA|FSA|RMA|SGA|BGA|KGA|HSE|MSE|CSE)\s?\d{2,4}[A-Za-z0-9 .-]{0,6}\b/gi,
  /\b\d+(?:[.,]\d+)?\s?(?:mm|cm|m|ml|l|bar|°|grad|graden|kg|g|V|W|Ah|Nm|U\/min|min|sec|s)\b/gi,
  /\b\d+[\/x×]\d+(?:[.,]\d+)?(?:\s?mm)?\b/gi,
  /\b\d+(?:[.,]\d+)?\s?%\b/g,
  /\b\d{1,2}\s?(?:mm|cm)\b/gi
];

export function protectTokens(text) {
  const tokens = [];
  let out = String(text || '');
  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, (match) => {
      const idx = tokens.length;
      tokens.push(match);
      return `⟦${idx}⟧`;
    });
  }
  return { text: out, tokens };
}

export function restoreTokens(text, tokens) {
  return String(text || '').replace(/⟦(\d+)⟧/g, (m, idx) => tokens[Number(idx)] ?? m);
}

/**
 * Protect fixed phrase-memory translations matched in the source language.
 * Defaults to Dutch for backwards compatibility.
 */
export function protectSentencePhrases(text, sourceLang = 'nl') {
  const { phraseMemory } = loadTerminology();
  const protectedPhrases = [];
  let out = String(text || '');
  for (const phrase of phraseMemory) {
    const sourcePhrase = phrase?.[sourceLang] || phrase?.nl;
    if (!sourcePhrase) continue;
    const idx = protectedPhrases.length;
    const escaped = String(sourcePhrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'i');
    if (re.test(out)) {
      protectedPhrases.push(phrase);
      out = out.replace(re, `⟦P${idx}⟧`);
    }
  }
  return { text: out, phrases: protectedPhrases };
}

function restorePhrases(text, phrases, lang) {
  return String(text || '').replace(/⟦P(\d+)⟧/g, (m, idx) => {
    const phrase = phrases[Number(idx)];
    if (!phrase) return m;
    return phrase[lang] || phrase.de || phrase.nl || m;
  });
}

/* --------------------------- Glossary (legacy) ---------------------------- */

/**
 * Only short, curated terminology terms may be swapped. Catalog product titles
 * (parts_catalog / maintenance_accessories) are long multi-model strings and
 * must never end up in translated instruction text.
 */
function usableGlossaryTerm(term) {
  if (!term || term.source) return false;
  for (const key of ['nl', 'de', 'en']) {
    const value = String(term[key] || '').trim();
    if (!value || value.length > 50 || value.split(/\s+/).length > 5) return false;
    if (/\d/.test(value)) return false;
  }
  return true;
}

function glossarySourceIndex(sourceLang) {
  const { terms } = loadTerminology();
  const map = new Map();
  for (const term of terms) {
    if (!usableGlossaryTerm(term)) continue;
    const key = String(term[sourceLang] || '').toLowerCase().trim();
    if (!key) continue;
    if (!map.has(key)) map.set(key, term);
  }
  return map;
}

function translateWithGlossary(text, sourceLang, targetLang) {
  const normalizedSource = normalizeText(text);
  const { phraseMemory } = loadTerminology();
  const direct = phraseMemory.find((p) => normalizeKey(p?.[sourceLang] || p?.nl || '') === normalizeKey(normalizedSource));
  if (direct && direct[targetLang]) {
    let text = direct[targetLang];
    // Phrase memory ignores punctuation when matching; keep the source's
    // sentence-ending punctuation so a full step is never rendered without it.
    const ending = normalizedSource.match(/([.!?])$/);
    if (ending && !/[.!?]$/.test(text)) text += ending[1];
    return { text, uncertain: false, method: 'PHRASE_MEMORY' };
  }
  let out = normalizedSource;
  const { text: withPlaceholders, phrases } = protectSentencePhrases(out, sourceLang);
  out = withPlaceholders;
  const unknownWords = [];
  const replacedSpans = [];
  const sourceIndex = glossarySourceIndex(sourceLang);
  const terms = [...sourceIndex.values()].sort((a, b) => String(b[sourceLang]).length - String(a[sourceLang]).length);
  // Single-pass replacement so translated output is never matched again by
  // another term (e.g. Dutch "Filter" matching the English word "filter").
  if (terms.length > 0) {
    const pattern = terms
      .map((t) => String(t[sourceLang]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|');
    const re = new RegExp(`(?<![\\p{L}])(?:${pattern})(?![\\p{L}])`, 'giu');
    out = out.replace(re, (match) => {
      const term = sourceIndex.get(match.toLowerCase());
      if (!term) return match;
      const translated = match === match.toUpperCase()
        ? term[targetLang].charAt(0).toUpperCase() + term[targetLang].slice(1)
        : term[targetLang];
      replacedSpans.push({ from: match, to: translated });
      return translated;
    });
  }
  out = restorePhrases(out, phrases, targetLang);
  out = capitalizeSentences(out);
  // Identify remaining source words that were not translated.
  const targetWordSet = new Set();
  for (const term of terms) {
    const value = String(term[targetLang] || '').toLowerCase();
    for (const w of value.split(/[^\p{L}]+/u)) if (w.length > 2) targetWordSet.add(w);
  }
  for (const w of out.split(/\s+/)) {
    const clean = w.replace(/[^\p{L}]/gu, '').toLowerCase();
    if (clean.length < 4) continue;
    if (/^⟦/.test(w) || targetWordSet.has(clean)) continue;
    if (lookupIsSourceWord(clean, sourceLang, targetLang)) {
      if (!unknownWords.includes(w)) unknownWords.push(w);
    }
  }
  const uncertain = unknownWords.length > 0 || replacedSpans.length === 0;
  return {
    text: out,
    uncertain,
    method: replacedSpans.length > 0 ? 'GLOSSARY' : 'UNTRANSLATED',
    untranslated_words: unknownWords
  };
}

function lookupIsSourceWord(word, sourceLang, targetLang) {
  const term = glossarySourceIndex(sourceLang).get(String(word || '').toLowerCase());
  if (!term) return true; // Unknown word: may still be a proper noun, flagged conservatively.
  return String(term[targetLang] || '').toLowerCase() === word;
}

function normalizeKey(text) {
  return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** Uppercase the first letter of the text and of every new sentence. */
export function capitalizeSentences(text) {
  return String(text || '').replace(/(^|[.!?]\s+)(\p{Ll})/gu, (m, prefix, letter) => prefix + letter.toUpperCase());
}

function cachePathFor(input) {
  ensureDir('cache', 'translations');
  return dataPath('cache', 'translations', `${hashObject(input)}.json`);
}

/* ------------------------------ Local AI (NMT) ---------------------------- */

// Bump when the local model setup or prompting/validation changes so cached
// results from an older engine are never reused.
export const LOCAL_AI_VERSION = 'opus-mt-v1.0';

export const LOCAL_AI_MODELS = Object.freeze({
  'en-nl': { repo: 'Helsinki-NLP/opus-mt-en-nl', license: 'Apache-2.0 OR CC-BY-4.0' },
  'en-de': { repo: 'Helsinki-NLP/opus-mt-en-de', license: 'Apache-2.0 OR CC-BY-4.0' },
  'nl-en': { repo: 'Helsinki-NLP/opus-mt-nl-en', license: 'Apache-2.0 OR CC-BY-4.0' },
  'de-en': { repo: 'Helsinki-NLP/opus-mt-de-en', license: 'Apache-2.0 OR CC-BY-4.0' }
});

export function localAiModelDir(sourceLang, targetLang) {
  return dataPath('models', 'translate', `${sourceLang}-${targetLang}`);
}

/** Direct model or an English pivot route. Returns null when unsupported. */
export function localAiRoute(sourceLang, targetLang) {
  if (!sourceLang || !targetLang || sourceLang === targetLang) return [];
  if (LOCAL_AI_MODELS[`${sourceLang}-${targetLang}`]) return [[sourceLang, targetLang]];
  if (sourceLang !== 'en' && targetLang !== 'en'
    && LOCAL_AI_MODELS[`${sourceLang}-en`] && LOCAL_AI_MODELS[`en-${targetLang}`]) {
    return [[sourceLang, 'en'], ['en', targetLang]];
  }
  return null;
}

export function isLocalAiPair(sourceLang, targetLang) {
  return Boolean(localAiRoute(sourceLang, targetLang));
}

export function localAiModelInstalled(sourceLang, targetLang) {
  const dir = localAiModelDir(sourceLang, targetLang);
  if (!fs.existsSync(path.join(dir, 'config.json'))) return false;
  return ['pytorch_model.bin', 'model.safetensors'].some((name) => {
    const file = path.join(dir, name);
    return fs.existsSync(file) && fs.statSync(file).size > 10_000_000;
  });
}

export function localAiPairLabel(sourceLang, targetLang) {
  const route = localAiRoute(sourceLang, targetLang);
  if (!route || route.length === 0) return null;
  return route.length === 1 ? `opus-mt-${route[0][0]}-${route[0][1]}` : `opus-mt-${route.map((p) => p.join('-')).join('+')}`;
}

function localAiMissingMessage(sourceLang, targetLang) {
  const route = localAiRoute(sourceLang, targetLang) || [];
  const pairs = route.map(([s, t]) => `${s}-${t}`).join(',');
  return `Lokaal AI-vertaalmodel ontbreekt voor ${sourceLang}->${targetLang} (${pairs}). Installeer het met: node video-studio/scripts/prepare-translation-models.mjs --pairs ${pairs}`;
}

async function runLocalAiPython({ modelDir, sourceLang, targetLang, texts, settings }) {
  const python = settings?.localAiPython || process.env.LOCAL_AI_PYTHON || 'python';
  const script = path.join(STUDIO_DIR, 'scripts', 'local_translate.py');
  if (!fs.existsSync(script)) throw new Error(`Vertaalhulp niet gevonden: ${script}`);
  const res = await runProcess(python, [
    script, '--model-dir', modelDir, '--source', sourceLang, '--target', targetLang
  ], {
    input: JSON.stringify(texts),
    allowFailure: true,
    timeoutMs: 30 * 60 * 1000,
    env: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
  });
  if (res.code !== 0) {
    throw new Error(`Lokale AI-vertaling mislukt: ${(res.stderr || res.stdout || '').trim().slice(-400)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(String(res.stdout || '[]').trim());
  } catch {
    throw new Error('Lokale AI-vertaling gaf onleesbare uitvoer.');
  }
  if (!Array.isArray(parsed) || parsed.length !== texts.length) {
    throw new Error(`Lokale AI-vertaling gaf ${Array.isArray(parsed) ? parsed.length : 'geen'} vertalingen voor ${texts.length} teksten.`);
  }
  return parsed.map((value) => normalizeText(value));
}

/**
 * Translate a list of texts with the local OPUS-MT models. One Python process
 * per language pair; `runner` can be injected in tests.
 */
export async function translateWithLocalAi(texts, sourceLang, targetLang, { settings = loadSettings(), runner = null } = {}) {
  const route = localAiRoute(sourceLang, targetLang);
  if (route === null) throw new Error(`Geen lokaal AI-vertaalmodel voor ${sourceLang}->${targetLang}.`);
  if (route.length === 0) return texts.map((t) => normalizeText(t));
  const run = runner || ((args) => runLocalAiPython({ ...args, settings }));
  let pending = texts;
  for (const [src, tgt] of route) {
    const modelDir = localAiModelDir(src, tgt);
    if (!runner && !localAiModelInstalled(src, tgt)) throw new Error(localAiMissingMessage(src, tgt));
    pending = await run({ modelDir, sourceLang: src, targetLang: tgt, texts: pending });
    if (!Array.isArray(pending) || pending.length !== texts.length) {
      throw new Error(`Lokaal AI-model ${src}->${tgt} gaf een onverwacht aantal vertalingen.`);
    }
  }
  return pending;
}

/* ------------------------- Reliability validation ------------------------- */

const MODEL_TOKEN_RE = /\b(?:MS|FS|HS|BR|BG|TS|TSA|BGE|RE|SE|HL|KM|SP|WP|BT|HE|KA|ER|EA|FSA|RMA|SGA|BGA|KGA|HSE|MSE|CSE)\s?-?\s?\d{2,4}[A-Za-z0-9.-]*/gi;

const STOPWORDS = {
  en: 'the and is are to of in on for with that this it you your be can will from at by as or an has have not but we they he she i was were been would should just got get going when what which how all out up into about over after before them their its if so than then also still some any more most very only here there does does not dont didn isnt arent wasnt werent had her him his my me our us lets were its ive im thats youre theyre there whats needs need using used make made take check clean replace remove open close keep'.split(' '),
  nl: 'de het een en van is in op dat die voor met niet zijn wordt kan naar bij ook maar om te je jouw deze dit aan uit als dan worden word heeft hebben moet moeten altijd controleer verwijder maak reinigen vervang bevestig let wat waar hoe waarom nog geen alle meer meest zeer alleen hier daar daarna ervoor vanaf tussen onder over tegen zonder tot via zoals indien terwijl wanneer omdat zodat hoewel echter dus toch weer al ze zich ik jij hij zij wij jullie mijn ons onze gebruikt worden moet eerst daarna goed klaar stuk kapot'.split(' '),
  de: 'der die das und ist nicht mit von zu den dem des ein eine einen einem einer eines wird werden prüfen immer dein deine deinen auf für bei nach auch sie er wir ihr ich du man kann muss müssen soll sollen darf dürfen hat haben war sind sein seine seinem seinen wenn weil dass ob wie was wer wo warum noch kein keine keinen alle mehr meist sehr nur hier da dann danach davor zwischen unter über gegen ohne bis durch falls während nachdem bevor aber jedoch also doch wieder schon ihn ihm ihre ihrem ihren unser unsere mein meine verwendet werden muss zuerst danach gut fertig kaputt'.split(' ')
};

function wordsOf(text) {
  return String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Count target/source stopword hits for EN/NL/DE to detect mixed language. */
export function languageSignals(text) {
  const words = wordsOf(text);
  const counts = { en: 0, nl: 0, de: 0 };
  for (const word of words) {
    for (const lang of ['en', 'nl', 'de']) {
      if (STOPWORDS[lang].includes(word)) counts[lang] += 1;
    }
  }
  return counts;
}

function modelTokensOf(text) {
  return [...String(text || '').matchAll(MODEL_TOKEN_RE)].map((m) => m[0].replace(/[\s_-]+/g, '').toUpperCase());
}

function numberTokensOf(text) {
  return (String(text || '').match(/\d+/g) || []).filter((n) => n.length >= 2);
}

function contentWordsOf(text, lang) {
  const stop = new Set([...STOPWORDS.en, ...STOPWORDS.nl, ...STOPWORDS.de]);
  return [...new Set(wordsOf(text).filter((w) => w.length >= 4 && /^[a-zà-ÿ]+$/i.test(w) && !stop.has(w) && !STOPWORDS[lang]?.includes(w)))];
}

/**
 * Validate a machine translation. Returns reliability plus concrete issues:
 *  - EMPTY_OUTPUT / GARBLED_OUTPUT / NOT_TRANSLATED
 *  - SOURCE_LANGUAGE_LEFTOVER: target text still contains too much source language
 *  - HALLUCINATED_TOKEN: a model number or part/measurement number that was not in the source
 *  - TOKEN_LOST: a technical number from the source is missing in the target
 */
export function validateTranslation(sourceText, translatedText, sourceLang, targetLang) {
  const src = normalizeText(sourceText || '');
  const out = normalizeText(translatedText || '');
  const issues = [];
  if (!out) issues.push({ type: 'EMPTY_OUTPUT', detail: 'Lege vertaling.' });
  if (out && normalizeKey(out) === normalizeKey(src)) {
    issues.push({ type: 'NOT_TRANSLATED', detail: 'Vertaling is gelijk aan de brontekst.' });
  }
  if (sourceLang !== targetLang && out) {
    const srcModels = new Set(modelTokensOf(src));
    const outModels = new Set(modelTokensOf(out));
    for (const token of outModels) {
      if (!srcModels.has(token)) issues.push({ type: 'HALLUCINATED_TOKEN', detail: token });
    }
    const srcNums = new Set(numberTokensOf(src));
    const outNums = new Set(numberTokensOf(out));
    for (const num of srcNums) {
      if (!outNums.has(num)) issues.push({ type: 'TOKEN_LOST', detail: num });
    }
    for (const num of outNums) {
      if (!srcNums.has(num) && num.length >= 3) issues.push({ type: 'HALLUCINATED_TOKEN', detail: num });
    }
  }
  const srcSignals = languageSignals(src);
  const outSignals = languageSignals(out);
  const srcHits = outSignals[sourceLang] || 0;
  const tgtHits = outSignals[targetLang] || 0;
  const totalHits = srcHits + tgtHits;
  const sourceRatio = totalHits > 0 ? srcHits / totalHits : (srcHits > 0 ? 1 : 0);
  const targetRatio = totalHits > 0 ? tgtHits / totalHits : 0;
  if (sourceLang !== targetLang && out) {
    if (totalHits >= 2 && sourceRatio > 0.35) {
      issues.push({ type: 'SOURCE_LANGUAGE_LEFTOVER', detail: `${Math.round(sourceRatio * 100)}% van de herkende functiewoorden is nog ${sourceLang}.` });
    } else if (totalHits === 0) {
      // No function words at all: compare content words for untranslated leftovers.
      const srcWords = contentWordsOf(src, sourceLang);
      const outSet = new Set(contentWordsOf(out, targetLang));
      const overlap = srcWords.filter((w) => outSet.has(w));
      if (srcWords.length >= 3 && overlap.length / srcWords.length >= 0.6) {
        issues.push({ type: 'SOURCE_LANGUAGE_LEFTOVER', detail: `${overlap.length}/${srcWords.length} inhoudswoorden zijn onvertaald.` });
      }
    }
    if (out.length > 0 && src.length > 24 && out.length < src.length * 0.3) {
      issues.push({ type: 'GARBLED_OUTPUT', detail: `Vertaling is verdacht kort (${out.length} tekens voor ${src.length} brondtekens).` });
    }
    if (out.length >= 4 && !/\p{L}/u.test(out)) {
      issues.push({ type: 'GARBLED_OUTPUT', detail: 'Vertaling bevat geen letters.' });
    }
  }
  return {
    reliable: issues.length === 0,
    issues,
    source_language_ratio: Math.round(sourceRatio * 100) / 100,
    target_language_ratio: Math.round(targetRatio * 100) / 100
  };
}

function localCacheIdentity(clean, sourceLang, targetLang, settings) {
  const terminology = loadTerminology();
  return {
    clean,
    sourceLang,
    targetLang,
    provider: 'local-ai',
    model: `${LOCAL_AI_VERSION}:${settings.localAiPython || 'python'}`,
    glossary: terminology.glossary_version
  };
}

/**
 * Batch-translate texts with the local AI provider. One cache lookup per unit
 * and one Python model load per language pair. Returns results in input order
 * with reliability fields.
 */
export async function translateBatch(texts, sourceLang, targetLang, {
  settings = loadSettings(),
  cache = new Map(),
  runner = null
} = {}) {
  const provider = settings.translationProvider || 'local-ai';
  if (provider !== 'local-ai') throw new Error('translateBatch ondersteunt alleen de local-ai-provider.');
  if (!isLocalAiPair(sourceLang, targetLang)) throw new Error(`Geen lokaal AI-vertaalmodel voor ${sourceLang}->${targetLang}.`);
  const pairModel = localAiPairLabel(sourceLang, targetLang);
  const results = new Array(texts.length);
  const pendingByKey = new Map();
  texts.forEach((raw, index) => {
    const clean = normalizeText(raw || '');
    if (!clean) { results[index] = { text: '', uncertain: false, method: 'EMPTY', reliable: true, issues: [] }; return; }
    if (sourceLang === targetLang) { results[index] = { text: clean, uncertain: false, method: 'IDENTITY', reliable: true, issues: [] }; return; }
    const identity = localCacheIdentity(clean, sourceLang, targetLang, settings);
    const key = hashObject(identity);
    const cached = cache.get(key) || readJson(cachePathFor(identity), null);
    if (cached) {
      if (!cache.has(key)) cache.set(key, cached);
      results[index] = cached;
      return;
    }
    if (!pendingByKey.has(key)) pendingByKey.set(key, { key, clean, identity, indices: [] });
    pendingByKey.get(key).indices.push(index);
  });
  const pending = [...pendingByKey.values()];
  if (pending.length > 0) {
    let translated;
    try {
      translated = await translateWithLocalAi(pending.map((p) => p.clean), sourceLang, targetLang, { settings, runner });
    } catch (error) {
      throw error;
    }
    pending.forEach((item, idx) => {
      const raw = normalizeText(translated[idx] || '');
      const validation = validateTranslation(item.clean, raw, sourceLang, targetLang);
      const result = {
        text: raw,
        uncertain: !validation.reliable,
        method: 'LOCAL_AI',
        reliable: validation.reliable,
        issues: validation.issues,
        source_language_ratio: validation.source_language_ratio,
        target_language_ratio: validation.target_language_ratio,
        model: pairModel
      };
      cache.set(item.key, result);
      writeJsonAtomic(cachePathFor(item.identity), result);
      for (const i of item.indices) results[i] = result;
    });
  }
  return results;
}

/* ------------------------------ External AI ------------------------------- */

async function translateViaOpenAi(text, sourceLang, targetLang, settings, fetchImpl) {
  const base = String(settings.llmBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(base);
  const apiKey = getSecret('OPENAI_API_KEY');
  if (!apiKey && !isLocal) throw new Error('OPENAI_API_KEY ontbreekt in de lokale geheimen.');
  const { text: protectedText, tokens } = protectTokens(text);
  const terminology = loadTerminology();
  // Short curated terminology hints only (terminology support, never catalog titles).
  const hints = terminology.terms
    .filter((t) => usableGlossaryTerm(t) && t[sourceLang] && t[targetLang])
    .slice(0, 80)
    .map((t) => `- ${t[sourceLang]} => ${t[targetLang]}`)
    .join('\n');
  const system = [
    'You are a technical translator for STIHL forestry and garden equipment instruction videos.',
    `Translate from ${LANGUAGE_NAMES[sourceLang]} to ${LANGUAGE_NAMES[targetLang]}.`,
    'Keep the translation technically correct, concise and suitable for on-screen instruction text.',
    'Never translate or change placeholders like ⟦0⟧, ⟦P0⟧, part numbers, model numbers or measurements.',
    'Do not add technical facts, part numbers or model names that are not in the source.',
    hints ? 'Use this terminology as support only when it fits the sentence:' : '',
    hints
  ].filter(Boolean).join('\n');
  const res = await fetchImpl(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({
      model: settings.llmModel || 'gpt-4o-mini',
      temperature: 0,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: protectedText }
      ]
    }),
    signal: AbortSignal.timeout(60000)
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Vertaalprovider gaf HTTP ${res.status}: ${body.slice(0, 160)}`);
  }
  const body = await res.json();
  const raw = normalizeText(body.choices?.[0]?.message?.content || '');
  if (!raw) throw new Error('Vertaalprovider gaf een lege vertaling.');
  return { text: restoreTokens(raw, tokens), uncertain: false, method: 'OPENAI_COMPATIBLE' };
}

async function translateViaLibreTranslate(text, sourceLang, targetLang, settings, fetchImpl) {
  const base = String(settings.libretranslateUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('LibreTranslate-URL ontbreekt in de instellingen.');
  const { text: protectedText, tokens } = protectTokens(text);
  const apiKey = getSecret('LIBRETRANSLATE_API_KEY');
  const res = await fetchImpl(`${base}/translate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: protectedText, source: sourceLang, target: targetLang, format: 'text', ...(apiKey ? { api_key: apiKey } : {}) }),
    signal: AbortSignal.timeout(30000)
  });
  if (!res.ok) throw new Error(`LibreTranslate gaf HTTP ${res.status}`);
  const body = await res.json();
  return { text: restoreTokens(normalizeText(body.translatedText || ''), tokens), uncertain: false, method: 'LIBRETRANSLATE' };
}

/* ------------------------------ Public API -------------------------------- */

export async function translateUnit(text, sourceLang, targetLang, {
  settings = loadSettings(),
  fetchImpl = fetch,
  confirmPaidCalls = false,
  cache = new Map(),
  runner = null
} = {}) {
  const clean = normalizeText(text);
  if (!clean) return { text: '', uncertain: false, method: 'EMPTY', reliable: true, issues: [] };
  if (sourceLang === targetLang || targetLang === 'original') return { text: clean, uncertain: false, method: 'IDENTITY', reliable: true, issues: [] };
  const terminology = loadTerminology();
  const provider = settings.translationProvider || 'local-ai';
  const cacheIdentity = {
    clean,
    sourceLang,
    targetLang,
    provider,
    model: provider === 'local-ai' ? `${LOCAL_AI_VERSION}:${settings.localAiPython || 'python'}` : settings.llmModel,
    glossary: terminology.glossary_version
  };
  const cacheKey = hashObject(cacheIdentity);
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const fileCache = readJson(cachePathFor(cacheIdentity), null);
  if (fileCache) { cache.set(cacheKey, fileCache); return fileCache; }

  if (provider === 'local-ai') {
    const [result] = await translateBatch([clean], sourceLang, targetLang, {
      settings: { ...settings, translationProvider: 'local-ai' }, cache, runner
    });
    return result;
  }

  let result;
  if (provider === 'glossary' || provider === 'manual') {
    result = translateWithGlossary(clean, sourceLang, targetLang);
    const validation = validateTranslation(clean, result.text, sourceLang, targetLang);
    result = {
      ...result,
      reliable: false,
      issues: [{ type: 'NON_AI_PROVIDER', detail: 'Woordenlijstvertaling is geen volwaardige AI-vertaling.' }, ...validation.issues],
      source_language_ratio: validation.source_language_ratio
    };
    if (provider === 'manual') result = { ...result, uncertain: true, manual_required: true };
  } else if (provider === 'openai') {
    const base = String(settings.llmBaseUrl || '').toLowerCase();
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/.test(base);
    const tokensEstimate = Math.ceil(clean.length / 4) * 2 + 400;
    const estimate = estimateExternalCost(settings, 'translate', tokensEstimate);
    if (!isLocal) {
      if (settings.confirmExternalCosts && !confirmPaidCalls) {
        const error = new Error('Kostenbevestiging vereist voor externe vertaling.');
        error.code = 'COST_CONFIRMATION_REQUIRED';
        error.estimate = estimate;
        throw error;
      }
    }
    result = await translateViaOpenAi(clean, sourceLang, targetLang, settings, fetchImpl);
    const validation = validateTranslation(clean, result.text, sourceLang, targetLang);
    result = { ...result, reliable: validation.reliable, issues: validation.issues, uncertain: !validation.reliable, source_language_ratio: validation.source_language_ratio };
    result.cost_estimate = isLocal ? null : estimate;
  } else if (provider === 'libretranslate') {
    result = await translateViaLibreTranslate(clean, sourceLang, targetLang, settings, fetchImpl);
    const validation = validateTranslation(clean, result.text, sourceLang, targetLang);
    result = { ...result, reliable: validation.reliable, issues: validation.issues, uncertain: !validation.reliable, source_language_ratio: validation.source_language_ratio };
  } else {
    throw new Error(`Onbekende vertaalprovider: ${provider}`);
  }
  writeJsonAtomic(cachePathFor(cacheIdentity), result);
  cache.set(cacheKey, result);
  return result;
}

export function buildTranslationHash(project) {
  const settings = loadSettings();
  return sha256(JSON.stringify({
    steps: (project.analysis?.steps || []).map((s) => s.text),
    transcript: (project.analysis?.transcript || []).map((s) => s.text),
    title: project.title,
    languages: project.options.languages,
    provider: settings.translationProvider,
    model: settings.translationProvider === 'local-ai' ? LOCAL_AI_VERSION : settings.llmModel,
    glossary: loadTerminology().glossary_version
  })).slice(0, 16);
}

function isNonAiMethod(method) {
  return ['GLOSSARY', 'UNTRANSLATED', 'MANUAL', 'PHRASE_MEMORY'].includes(method);
}

function unitQualityIssues(result, meta) {
  const issues = [...(result.issues || [])].map((issue) => ({ ...issue, ...meta }));
  if (isNonAiMethod(result.method)) {
    issues.push({ type: 'NON_AI_PROVIDER', detail: `Vertaling via ${result.method}; geen volwaardige AI-vertaling.`, ...meta });
  }
  return issues;
}

export async function translateProject(project, { confirmPaidCalls = false, fetchImpl = fetch, runner = null } = {}) {
  const settings = loadSettings();
  if (!project?.analysis || project.analysis.status !== 'ANALYZED') {
    throw new Error('Analyseer de video eerst voordat je vertaalt.');
  }
  const sourceLang = normalizeSourceLanguage(project.analysis, project);
  const isTts = project.options?.voice?.mode === 'tts';
  const languages = (project.options.languages || ['nl']).filter((l) => ALLOWED_LANGUAGES.includes(l));
  const cache = new Map();
  const translations = {};
  const errors = [];
  const provider = settings.translationProvider || 'local-ai';
  for (const lang of languages) {
    const target = lang === 'original' ? sourceLang : lang;
    const stepsOut = [];
    const subtitlesOut = [];
    const uncertain = [];
    const qualityIssues = [];
    let totalUnits = 0;
    let unreliableUnits = 0;
    let providerUsed = null;
    try {
      if (target === sourceLang) {
        providerUsed = 'identity';
        for (const step of project.analysis.steps || []) {
          stepsOut.push({ number: step.number, start: step.start, end: step.end, title: step.text, text: step.text, uncertain: Boolean(step.uncertain), method: 'IDENTITY', reliable: true });
        }
        if (!isTts) {
          for (const seg of project.analysis.transcript || []) {
            subtitlesOut.push({ start: seg.start, end: seg.end, text: seg.text, uncertain: Boolean(seg.uncertain) });
          }
        }
        for (const u of project.analysis.uncertainties || []) {
          if (u.type === 'TRANSCRIPT_LOW_CONFIDENCE' || u.type === 'OCR_LOW_CONFIDENCE') uncertain.push(u);
        }
      } else {
        // Batch warm-up for the local AI provider: one model load per pair.
        if (provider === 'local-ai') {
          const texts = new Set();
          for (const step of project.analysis.steps || []) {
            const t = normalizeText(step.text || step.title || '');
            if (t) texts.add(t);
          }
          for (const warning of project.analysis.warnings || []) {
            const t = normalizeText(warning.text || '');
            if (t && !/\|/.test(t)) texts.add(t);
          }
          if (!isTts) {
            for (const seg of project.analysis.transcript || []) {
              const t = normalizeText(seg.text || '');
              if (t) texts.add(t);
            }
          }
          if (texts.size > 0) {
            await translateBatch([...texts], sourceLang, target, { settings, cache, runner });
          }
        }
        providerUsed = provider;
        const recordUnit = (result, meta, originalText) => {
          totalUnits += 1;
          const issues = unitQualityIssues(result, meta);
          if (issues.length > 0 || result.uncertain) {
            unreliableUnits += 1;
            qualityIssues.push(...issues.length ? issues : [{ type: 'UNCERTAIN', detail: 'Vertaling gemarkeerd als onzeker.', ...meta }]);
            uncertain.push({
              type: 'TRANSLATION_UNCERTAIN', lang, start: meta.start, end: meta.end,
              source_text: originalText, translated_text: result.text,
              untranslated_words: result.untranslated_words || [],
              issues,
              message: `Vertaling onvoldoende betrouwbaar (${issues.map((i) => i.type).join(', ') || 'ONZEKER'}). Controleer en corrigeer de tekst voor het renderen.`
            });
          }
        };
        for (const step of project.analysis.steps || []) {
          const original = step.text || step.title;
          const r = await translateUnit(original, sourceLang, target, { settings, fetchImpl, confirmPaidCalls, cache, runner });
          recordUnit(r, { start: step.start, end: step.end }, original);
          stepsOut.push({
            number: step.number, start: step.start, end: step.end,
            title: r.text, text: r.text, uncertain: r.uncertain || Boolean(step.uncertain),
            method: r.method, reliable: r.reliable !== false,
            issues: r.issues || [], untranslated_words: r.untranslated_words || []
          });
        }
        if (!isTts) {
          for (const seg of project.analysis.transcript || []) {
            const r = await translateUnit(seg.text, sourceLang, target, { settings, fetchImpl, confirmPaidCalls, cache, runner });
            recordUnit(r, { start: seg.start, end: seg.end }, seg.text);
            subtitlesOut.push({ start: seg.start, end: seg.end, text: r.text, uncertain: r.uncertain || Boolean(seg.uncertain), method: r.method, reliable: r.reliable !== false });
          }
        }
      }

      // With TTS voice-over the spoken audio is generated from the translated
      // steps and warnings. Derive the subtitles from the same texts so the
      // subtitles match the voice-over exactly (and no raw transcript errors
      // end up in the German subtitle file).
      if (isTts) {
        const spoken = [];
        const spokenKeys = new Set();
        const addSpoken = (text, start, end, uncertainFlag) => {
          const clean = normalizeText(text);
          const key = clean.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
          if (!clean || !key || spokenKeys.has(key)) return;
          spokenKeys.add(key);
          const s = Number(start) || 0;
          spoken.push({ start: s, end: Math.max(Number(end) || 0, s + 0.5), text: clean, uncertain: Boolean(uncertainFlag) });
        };
        for (const step of stepsOut) addSpoken(step.text, step.start, step.end, step.uncertain);
        for (const warning of project.analysis.warnings || []) {
          const raw = normalizeText(warning.text || '');
          if (!raw || /\|/.test(raw)) continue;
          let text = raw;
          let uncertainFlag = Boolean(warning.uncertain);
          if (target !== sourceLang) {
            const r = await translateUnit(raw, sourceLang, target, { settings, fetchImpl, confirmPaidCalls, cache, runner });
            text = r.text || raw;
            uncertainFlag = uncertainFlag || r.uncertain;
            totalUnits += 1;
            const issues = unitQualityIssues(r, { start: warning.start ?? 0, end: warning.end ?? ((warning.start ?? 0) + 2), kind: 'warning' });
            if (issues.length > 0 || r.uncertain) {
              unreliableUnits += 1;
              qualityIssues.push(...issues.length ? issues : [{ type: 'UNCERTAIN', detail: 'Veiligheidsvertaling onzeker.', start: warning.start ?? 0, end: warning.end ?? 0 }]);
              uncertain.push({
                type: 'TRANSLATION_UNCERTAIN', lang, start: warning.start ?? 0, end: warning.end ?? ((warning.start ?? 0) + 2),
                source_text: raw, translated_text: text, untranslated_words: r.untranslated_words || [], issues,
                message: 'Veiligheidsvertaling is onvoldoende betrouwbaar. Controleer de tekst.'
              });
            }
          }
          addSpoken(text, warning.start ?? 0, warning.end ?? ((warning.start ?? 0) + 2), uncertainFlag);
        }
        spoken.sort((a, b) => a.start - b.start);
        subtitlesOut.length = 0;
        subtitlesOut.push(...spoken);
      }
    } catch (error) {
      if (error.code === 'COST_CONFIRMATION_REQUIRED') {
        errors.push({ lang, code: error.code, message: error.message, cost_estimate: error.estimate });
        continue;
      }
      errors.push({ lang, message: error.message });
      continue;
    }
    let providerReliable = ['local-ai', 'openai', 'libretranslate', 'identity'].includes(providerUsed);
    if (target === sourceLang) providerReliable = true;
    if (target !== sourceLang && !providerReliable) {
      qualityIssues.unshift({ type: 'NON_AI_PROVIDER', detail: `Provider ${providerUsed} levert geen volwaardige AI-vertaling.` });
    }
    translations[lang] = {
      language: lang,
      target_language: target,
      source_language: sourceLang,
      provider: providerUsed || provider,
      model: providerUsed === 'local-ai' ? LOCAL_AI_VERSION : null,
      glossary_version: loadTerminology().glossary_version,
      translated_at: nowIso(),
      source_hash: buildTranslationHash(project),
      steps: stepsOut,
      subtitles: subtitlesOut,
      uncertain,
      quality: {
        reliable: providerReliable && unreliableUnits === 0,
        total: totalUnits,
        unreliable: unreliableUnits,
        issues: qualityIssues.slice(0, 300),
        provider: providerUsed || provider,
        model: providerUsed === 'local-ai' ? LOCAL_AI_VERSION : null
      }
    };
  }
  return { translations, errors, source_language: sourceLang };
}

export function translationCostPreview(project, settings = loadSettings()) {
  const texts = [
    ...(project.analysis?.steps || []).map((s) => s.text || s.title),
    ...(project.analysis?.transcript || []).map((s) => s.text)
  ];
  const chars = texts.join(' ').length;
  const targetLanguages = (project.options.languages || []).filter((l) => l !== 'original' && l !== normalizeSourceLanguage(project.analysis, project));
  const tokens = Math.ceil((chars / 4) * 2 + 400) * Math.max(1, targetLanguages.length);
  const provider = settings.translationProvider;
  if (provider === 'local-ai') {
    return { provider, estimated_usd: 0, note: 'Lokale AI-vertaling (OPUS-MT, Apache-2.0 OR CC-BY-4.0); geen externe kosten.' };
  }
  if (provider === 'glossary' || provider === 'manual' || provider === 'libretranslate') {
    return { provider, estimated_usd: 0, note: 'Lokale of zelf-gehoste vertaling; geen externe AI-kosten.' };
  }
  return { provider, ...estimateExternalCost(settings, 'translate', tokens), target_languages: targetLanguages };
}
