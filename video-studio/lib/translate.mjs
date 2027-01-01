/**
 * Translation with technical terminology protection.
 *
 * Providers: glossary (local, deterministic, flags uncertain segments),
 * openai-compatible chat API (external or local Ollama-compatible endpoint),
 * self-hosted LibreTranslate, or manual. Part numbers, model numbers,
 * measurements and safety phrases are protected with placeholders and restored
 * verbatim. Results are cached by content hash + glossary version.
 */
import fs from 'node:fs';
import path from 'node:path';
import { dataPath, ensureDir } from './paths.mjs';
import { readJson, writeJsonAtomic, hashObject, normalizeText, nowIso, sha256, ALLOWED_LANGUAGES } from './util.mjs';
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
  /\b\d+(?:[.,]\d+)?\s?(?:mm|cm|m|ml|l|bar|°|grad|graden|grad|kg|g|V|W|Ah|Nm|U\/min|min|sec|s)\b/gi,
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

export function protectSentencePhrases(text) {
  const { phraseMemory } = loadTerminology();
  const protectedPhrases = [];
  let out = String(text || '');
  for (const phrase of phraseMemory) {
    const idx = protectedPhrases.length;
    const escaped = phrase.nl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

function translateWithGlossary(text, sourceLang, targetLang) {
  const { byNl, phraseMemory } = loadTerminology();
  const normalizedSource = normalizeText(text);
  const direct = phraseMemory.find((p) => normalizeKey(p.nl) === normalizeKey(normalizedSource));
  if (direct && direct[targetLang]) {
    let text = direct[targetLang];
    // Phrase memory ignores punctuation when matching; keep the source's
    // sentence-ending punctuation so a full step is never rendered without it.
    const ending = normalizedSource.match(/([.!?])$/);
    if (ending && !/[.!?]$/.test(text)) text += ending[1];
    return { text, uncertain: false, method: 'PHRASE_MEMORY' };
  }
  let out = normalizedSource;
  const { text: withPlaceholders, phrases } = protectSentencePhrases(out);
  out = withPlaceholders;
  const unknownWords = [];
  const replacedSpans = [];
  const terms = [...byNl.values()].sort((a, b) => b.nl.length - a.nl.length);
  // Single-pass replacement so translated output is never matched again by
  // another term (e.g. Dutch "Filter" matching the English word "filter").
  const termMap = new Map();
  for (const term of terms) {
    if (!term.nl || !term[targetLang]) continue;
    const key = term.nl.toLowerCase();
    if (!termMap.has(key)) termMap.set(key, term);
  }
  if (termMap.size > 0) {
    const pattern = [...termMap.values()]
      .map((t) => t.nl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|');
    const re = new RegExp(`(?<![\\p{L}])(?:${pattern})(?![\\p{L}])`, 'giu');
    out = out.replace(re, (match) => {
      const term = termMap.get(match.toLowerCase());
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
  // Identify remaining Dutch words that were not translated.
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
  const { byNl } = loadTerminology();
  const term = byNl.get(word);
  if (!term) return true; // Unknown word: may still be a proper noun, flagged conservatively.
  return term[targetLang]?.toLowerCase() === word;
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

async function translateViaOpenAi(text, sourceLang, targetLang, settings, fetchImpl) {
  const base = String(settings.llmBaseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(base);
  const apiKey = getSecret('OPENAI_API_KEY');
  if (!apiKey && !isLocal) throw new Error('OPENAI_API_KEY ontbreekt in de lokale geheimen.');
  const { text: protectedText, tokens } = protectTokens(text);
  const terminology = loadTerminology();
  const glossary = terminology.terms.slice(0, 80).map((t) => `- ${t.nl} => ${t[targetLang]}`).join('\n');
  const system = [
    `You are a technical translator for STIHL forestry and garden equipment instruction videos.`,
    `Translate from ${LANGUAGE_NAMES[sourceLang]} to ${LANGUAGE_NAMES[targetLang]}.`,
    `Keep the translation technically correct, concise and suitable for on-screen instruction text.`,
    `Never translate or change placeholders like ⟦0⟧, ⟦P0⟧, part numbers, model numbers or measurements.`,
    `Use this terminology strictly:`,
    glossary
  ].join('\n');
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

export async function translateUnit(text, sourceLang, targetLang, { settings, fetchImpl = fetch, confirmPaidCalls = false, cache = new Map() } = {}) {
  const clean = normalizeText(text);
  if (!clean) return { text: '', uncertain: false, method: 'EMPTY' };
  if (sourceLang === targetLang || targetLang === 'original') return { text: clean, uncertain: false, method: 'IDENTITY' };
  const terminology = loadTerminology();
  const provider = settings.translationProvider || 'glossary';
  const cacheKey = hashObject({ clean, sourceLang, targetLang, provider, model: settings.llmModel, glossary: terminology.glossary_version });
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const fileCache = readJson(cachePathFor({ clean, sourceLang, targetLang, provider, model: settings.llmModel, glossary: terminology.glossary_version }), null);
  if (fileCache) { cache.set(cacheKey, fileCache); return fileCache; }

  let result;
  if (provider === 'glossary' || provider === 'manual') {
    result = translateWithGlossary(clean, sourceLang, targetLang);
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
    result.cost_estimate = isLocal ? null : estimate;
  } else if (provider === 'libretranslate') {
    result = await translateViaLibreTranslate(clean, sourceLang, targetLang, settings, fetchImpl);
  } else {
    throw new Error(`Onbekende vertaalprovider: ${provider}`);
  }
  writeJsonAtomic(cachePathFor({ clean, sourceLang, targetLang, provider, model: settings.llmModel, glossary: terminology.glossary_version }), result);
  cache.set(cacheKey, result);
  return result;
}

export function buildTranslationHash(project) {
  return sha256(JSON.stringify({
    steps: (project.analysis?.steps || []).map((s) => s.text),
    transcript: (project.analysis?.transcript || []).map((s) => s.text),
    title: project.title,
    languages: project.options.languages,
    provider: loadSettings().translationProvider,
    glossary: loadTerminology().glossary_version
  })).slice(0, 16);
}

export async function translateProject(project, { confirmPaidCalls = false, fetchImpl = fetch } = {}) {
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
  for (const lang of languages) {
    const target = lang === 'original' ? sourceLang : lang;
    const stepsOut = [];
    const subtitlesOut = [];
    const uncertain = [];
    let providerUsed = null;
    try {
      if (target === sourceLang) {
        providerUsed = 'identity';
        for (const step of project.analysis.steps || []) {
          stepsOut.push({ number: step.number, start: step.start, end: step.end, title: step.text, text: step.text, uncertain: Boolean(step.uncertain) });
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
        for (const step of project.analysis.steps || []) {
          const r = await translateUnit(step.text || step.title, sourceLang, target, { settings, fetchImpl, confirmPaidCalls, cache });
          providerUsed = r.method === 'IDENTITY' ? providerUsed : (settings.translationProvider === 'glossary' ? 'glossary' : settings.translationProvider);
          stepsOut.push({
            number: step.number, start: step.start, end: step.end,
            title: r.text, text: r.text, uncertain: r.uncertain || Boolean(step.uncertain),
            method: r.method, untranslated_words: r.untranslated_words || []
          });
          if (r.uncertain) {
            uncertain.push({
              type: 'TRANSLATION_UNCERTAIN', lang, start: step.start, end: step.end,
              source_text: step.text, translated_text: r.text,
              untranslated_words: r.untranslated_words || [],
              message: 'Technische vertaling is onzeker. Controleer en corrigeer de tekst voor het renderen.'
            });
          }
        }
        if (!isTts) {
          for (const seg of project.analysis.transcript || []) {
            const r = await translateUnit(seg.text, sourceLang, target, { settings, fetchImpl, confirmPaidCalls, cache });
            subtitlesOut.push({ start: seg.start, end: seg.end, text: r.text, uncertain: r.uncertain || Boolean(seg.uncertain) });
            if (r.uncertain) {
              uncertain.push({
                type: 'TRANSLATION_UNCERTAIN', lang, start: seg.start, end: seg.end,
                source_text: seg.text, translated_text: r.text, untranslated_words: r.untranslated_words || [],
                message: 'Ondertitelvertaling is onzeker. Controleer de tekst.'
              });
            }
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
            const r = await translateUnit(raw, sourceLang, target, { settings, fetchImpl, confirmPaidCalls, cache });
            text = r.text || raw;
            uncertainFlag = uncertainFlag || r.uncertain;
            if (r.uncertain) {
              uncertain.push({
                type: 'TRANSLATION_UNCERTAIN', lang, start: warning.start ?? 0, end: warning.end ?? ((warning.start ?? 0) + 2),
                source_text: raw, translated_text: text, untranslated_words: r.untranslated_words || [],
                message: 'Veiligheidsvertaling is onzeker. Controleer de tekst.'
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
    translations[lang] = {
      language: lang,
      target_language: target,
      source_language: sourceLang,
      provider: providerUsed || settings.translationProvider,
      glossary_version: loadTerminology().glossary_version,
      translated_at: nowIso(),
      source_hash: buildTranslationHash(project),
      steps: stepsOut,
      subtitles: subtitlesOut,
      uncertain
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
  if (provider === 'glossary' || provider === 'manual' || provider === 'libretranslate') {
    return { provider, estimated_usd: 0, note: 'Lokale of zelf-gehoste vertaling; geen externe AI-kosten.' };
  }
  return { provider, ...estimateExternalCost(settings, 'translate', tokens), target_languages: targetLanguages };
}
