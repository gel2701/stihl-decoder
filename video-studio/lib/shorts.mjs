/**
 * Automatic Shorts planning (pure, deterministic, no I/O).
 *
 * - classifyVideo() tells a portrait Short (<= 180 s) apart from a long
 *   vertical video (portrait, > 180 s), a long landscape video and a short
 *   landscape clip.
 * - planShorts() cuts a long vertical video into several standalone Shorts of
 *   at most 180 s (including the branded intro and outro). Windows are aligned
 *   to instruction-step boundaries and prefer technical content: repair and
 *   maintenance actions, parts, model names, OEM numbers, measurements, tools
 *   and safety warnings. Nothing is invented; every title comes from the
 *   analysed text.
 * - buildShortLocalization() derives title, description, hashtags, voice-over
 *   text and thumbnail texts per language from the existing translation. When
 *   a translation is missing or marked uncertain, it falls back to the source
 *   text and flags needs_review.
 */
import { normalizeText, round } from './util.mjs';
import { conciseStepTitle } from './analysis.mjs';

export const SHORTS_MAX_SECONDS = 180;

const TECHNICAL_PATTERNS = [
  // English repair / maintenance verbs
  [/\b(replace|replacing|remove|removing|clean|cleaning|check|checking|test|testing|inspect|inspecting|install|adjust|repair|service|torque|pressurize|flush|blow|soak|disassemble|assemble|measure|tighten|loosen|verify)\b/gi, 1.0],
  // Dutch repair / maintenance verbs
  [/\b(vervangen|reinigen|controleren|verwijderen|monteren|afstellen|stellen|repareren|onderhoud|testen|meten|aandraaien|losdraaien|demonteren|doorspoelen)\b/gi, 0.8],
  // German repair / maintenance verbs
  [/\b(ersetzen|reinigen|prüfen|entfernen|einbauen|einstellen|reparieren|wartung|testen|messen|festziehen|lösen|zerlegen|montieren|spülen)\b/gi, 0.8],
  // Parts and components (EN / NL / DE)
  [/\b(filters?|clutch|drum|bearings?|vent|fuel|tank|hoses?|gasket|spark ?plug|air ?filter|pump|module|injection|screen|needle|diaphragm|kit|chain catch|carburetor|oil|seal|piston|cylinder|coil|pickup|fuel filter|metering|priming)\b/gi, 0.6],
  [/\b(filter|koppeling|trommel|lager|ontluchting|brandstof|tank|slang|pakking|bougie|luchtfilter|pomp|module|injectie|zeef|naald|membraan|set|kettingvanger|carburateur|olie|zuiger|cilinder|pickup)\b/gi, 0.5],
  [/\b(filter|kupplung|trommel|lager|entlüftung|kraftstoff|tank|schlauch|dichtung|zündkerze|luftfilter|pumpe|modul|einspritzung|sieb|nadel|membran|satz|kettenfänger|vergaser|öl|kolben|zylinder)\b/gi, 0.5]
];
const WARNING_RE = /\b(waarschuwing|warning|achtung|let op|caution|gevaar|gefahr|danger|veiligheid|safety|bescherm|schutz|protect|beschermende handschoenen|protective gloves|veiligheidsbril|safety glasses)\b/i;
const MODEL_RE = /\b(?:MS|FS|HS|BR|BG|TS|TSA|BGE|FSA|KMA|RMA|SE|RE|SP|WP|HE|KA|ER|EA)\s?\d{2,4}(?:\s?[A-Z])?(?:[- ]?[A-Z0-9]{1,4})?\b/gi;
const OEM_RE = /\b\d{4}[\s.\-]?\d{3}[\s.\-]?\d{4}\b/g;
const MEASURE_RE = /\b\d+(?:[.,]\d+)?\s?(?:psi|bar|mm|cm|nm|kg|rpm|°|%)\b/gi;
const FILLER_RE = /\b(y'all|alright|we're good|good stuff|like and subscribe|subscribe|let me know|comment below|stay tuned|guys)\b/gi;

function countMatches(text, re) {
  const m = String(text || '').match(re);
  return m ? m.length : 0;
}

/**
 * Score one analysed step for Shorts value. Returns the score, matched
 * technical keywords and detected facts (never invented, only counted).
 */
export function scoreStepForShort(step) {
  const text = normalizeText(`${step?.title || ''} ${step?.text || ''}`);
  if (!text) return { score: 0, keywords: [], models: [], oem: [], measurements: [], warning: false, filler: 0, technical: 0 };
  const keywords = new Set();
  let technical = 0;
  for (const [re, weight] of TECHNICAL_PATTERNS) {
    const found = text.match(re) || [];
    const unique = [...new Set(found.map((w) => w.toLowerCase()))];
    for (const word of unique) keywords.add(word);
    technical += unique.length * weight;
  }
  const models = [...new Set((text.match(MODEL_RE) || []).map((m) => normalizeText(m).toUpperCase()))];
  const oem = [...new Set(text.match(OEM_RE) || [])];
  const measurements = [...new Set((text.match(MEASURE_RE) || []).map((m) => normalizeText(m).toLowerCase()))];
  const warning = WARNING_RE.test(text);
  const filler = countMatches(text, FILLER_RE);
  const repeated = countMatches(text, /\b(\w{2,})(?:[\s,]+\1){2,}\b/gi);
  let score = technical + models.length * 1.5 + oem.length * 1.5 + measurements.length * 1.0 + (warning ? 2.0 : 0);
  score -= Math.min(3, filler * 0.35 + repeated * 1.0);
  if (step?.source === 'fallback') score = 0;
  return {
    score: Math.max(0, score),
    keywords: [...keywords],
    models,
    oem,
    measurements,
    warning,
    filler,
    technical
  };
}

/** Classify a source video for the Shorts workflow. */
export function classifyVideo(project) {
  const probe = project?.source?.probe || project?.analysis?.probe || {};
  const width = Number(probe.width) || 0;
  const height = Number(probe.height) || 0;
  const duration = Number(probe.duration ?? project?.analysis?.duration ?? project?.source?.probe?.duration ?? 0);
  const portrait = width > 0 && height > 0 && height > width;
  if (portrait) return duration <= SHORTS_MAX_SECONDS ? 'short' : 'vertical-long';
  return duration > SHORTS_MAX_SECONDS ? 'landscape-long' : 'clip';
}

const FILLER_PREFIX_RE = /^(?:alright|all right|okay|ok|now|so|well|good|yeah|yep|um|uh|here's another problem|here we go|there we go|right)[,;:.!\-\s]+/i;
const CHAT_PREFIX_RE = /^(?:i printed it out|i'll be honest|let me tell you|i'm fixing to|we've got|we got|i got|i have got)\b/i;

function stripFillerPrefix(text) {
  let out = normalizeText(String(text || ''));
  out = out.replace(/^(?:stap|schritt|step|etappe)\s*\d{1,2}\s*[:.\-–)]*\s*/i, '');
  for (let i = 0; i < 4; i += 1) {
    const next = out.replace(FILLER_PREFIX_RE, '').replace(CHAT_PREFIX_RE, '').replace(/^[\s,;:.!?\-–)]+/u, '');
    if (next === out) break;
    out = next;
  }
  return out;
}

/** Pick a clean, on-topic title clause from the window's own text (no invented facts). */
function bestTitleClause(shortSteps) {
  const candidates = [];
  for (const step of shortSteps) {
    const text = normalizeText(String(step.text || step.title || ''));
    if (!text) continue;
    const sentences = text.split(/(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      // Split long sentences at natural clause boundaries so the title stays short.
      const clauses = sentence.split(/\s+(?:and then|then|because|so that|so we|while|once|after|before|until|when)\s+|,\s+(?:and\s+)?/i);
      for (const clauseRaw of clauses) {
        const clause = stripFillerPrefix(clauseRaw).replace(/[.!?,;:]+$/u, '').trim();
        if (!clause) continue;
        const words = clause.split(/\s+/).filter(Boolean);
        if (words.length < 3 || clause.length < 14 || clause.length > 85) continue;
        const scoreInfo = scoreStepForShort({ text: clause, source: step.source });
        let score = scoreInfo.score;
        if (/^(?:i|we|you)\b/i.test(clause)) score -= 0.4;
        if (/\b(it|this|that|one|they|those)\b/i.test(clause) && scoreInfo.keywords.length === 0) score -= 0.6;
        if (/\b(?:going to|gonna|want to|trying to|need to)\b/i.test(clause)) score -= 0.3;
        if (scoreInfo.models.length) score += 0.8;
        if (scoreInfo.oem.length) score += 0.8;
        // Prefer the middle of the 25-65 character range for on-screen titles.
        if (clause.length >= 24 && clause.length <= 65) score += 0.5;
        candidates.push({ clause, score });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.clause.length - b.clause.length);
  return candidates[0]?.clause || null;
}

function shortTitleFrom(shortSteps, scored, project) {
  let dominantIdx = 0;
  let best = -1;
  scored.forEach((info, idx) => {
    if (info.score > best) { best = info.score; dominantIdx = idx; }
  });
  const dominant = shortSteps[dominantIdx] || shortSteps[0] || null;
  let raw = bestTitleClause(shortSteps);
  if (!raw) raw = conciseStepTitle(dominant?.text || dominant?.title || project?.title || 'STIHLDecoder');
  let title = stripFillerPrefix(raw);
  if (title.length > 90) {
    const cut = title.slice(0, 89);
    const at = cut.lastIndexOf(' ');
    title = `${(at > 30 ? cut.slice(0, at) : cut).trimEnd()}…`;
  }
  if (title) title = title.charAt(0).toUpperCase() + title.slice(1);
  return { title: title || normalizeText(project?.title || 'STIHLDecoder'), dominantIdx, dominant };
}

/**
 * Split a long vertical video into standalone Shorts of at most maxSeconds.
 * Returns [] for anything that is not a long vertical video (or when no
 * instruction steps are available).
 */
export function planShorts(project, {
  maxSeconds = SHORTS_MAX_SECONDS,
  maxShorts = 4,
  minSeconds = 25,
  introSeconds = 3,
  outroSeconds = 4
} = {}) {
  if (classifyVideo(project) !== 'vertical-long') return [];
  const analysis = project?.analysis || {};
  const sourceSteps = (analysis.steps || []).filter((s) => s && Number.isFinite(Number(s.start)) && Number(s.end) > Number(s.start))
    .map((s, idx) => ({
      number: s.number ?? idx + 1,
      start: round(Number(s.start), 2),
      end: round(Number(s.end), 2),
      title: normalizeText(s.title || s.text || ''),
      text: normalizeText(s.text || s.title || ''),
      source: s.source || 'transcript',
      confidence: s.confidence ?? null,
      uncertain: Boolean(s.uncertain)
    }))
    .sort((a, b) => a.start - b.start);
  if (!sourceSteps.length) return [];

  const limit = Math.max(20, Number(maxSeconds) || SHORTS_MAX_SECONDS);
  const budget = Math.max(10, limit - Math.max(0, Number(introSeconds) || 0) - Math.max(0, Number(outroSeconds) || 0));
  const maxCount = Math.max(1, Number(maxShorts) || 4);
  const minContent = Math.min(budget, Math.max(5, Number.isFinite(Number(minSeconds)) ? Number(minSeconds) : 25));

  const scored = sourceSteps.map((step) => scoreStepForShort(step));
  const warnings = (analysis.warnings || []).map((w) => ({ ...w, start: Number(w.start) || 0, end: Number(w.end) || 0 }));

  // Candidate windows aligned to step boundaries.
  const candidates = [];
  for (let i = 0; i < sourceSteps.length; i += 1) {
    const start = sourceSteps[i].start;
    let lastIdx = -1;
    for (let j = i; j < sourceSteps.length; j += 1) {
      const end = sourceSteps[j].end;
      if (end - start > budget + 0.001) break;
      lastIdx = j;
      if (end - start >= minContent) candidates.push({ i, j, start, end });
    }
    // A single step longer than the budget is clipped at the Shorts limit.
    if (lastIdx < i && sourceSteps[i].end - sourceSteps[i].start > budget) {
      candidates.push({ i, j: i, start, end: round(start + budget, 2), clipped: true });
    }
  }
  if (!candidates.length) return [];

  const evaluate = (cand) => {
    const winSteps = sourceSteps.slice(cand.i, cand.j + 1);
    const winScored = scored.slice(cand.i, cand.j + 1);
    const duration = cand.end - cand.start;
    const technical = winScored.reduce((n, s) => n + s.technical, 0);
    const filler = winScored.reduce((n, s) => n + s.filler, 0);
    const hasWarning = winScored.some((s) => s.warning)
      || warnings.some((w) => w.start < cand.end && w.end > cand.start)
      || winSteps.some((s) => WARNING_RE.test(s.text));
    const models = [...new Set(winScored.flatMap((s) => s.models))];
    const oem = [...new Set(winScored.flatMap((s) => s.oem))];
    const measurements = [...new Set(winScored.flatMap((s) => s.measurements))];
    const keywords = [...new Set(winScored.flatMap((s) => s.keywords))];
    // Value is additive over covered steps. The small duration bonus prefers
    // complete windows over tiny fragments; filler is penalised per hit.
    let score = winScored.reduce((n, s) => n + s.score, 0) + duration * 0.015 + (hasWarning ? 1.5 : 0) - filler * 0.25;
    if (technical === 0) score *= 0.5;
    if (cand.clipped) score *= 0.8;
    const reasons = [];
    if (technical > 0) reasons.push('technische handelingen');
    if (hasWarning) reasons.push('veiligheidswaarschuwing');
    if (oem.length) reasons.push(`OEM-nummer ${oem[0]}`);
    if (models.length) reasons.push(`model ${models[0]}`);
    if (measurements.length) reasons.push(`meting ${measurements[0]}`);
    if (keywords.length) reasons.push(`onderdelen: ${keywords.slice(0, 4).join(', ')}`);
    return { ...cand, winSteps, winScored, duration, score: round(score, 3), reasons, keywords, models, oem, measurements, hasWarning };
  };

  const evaluated = candidates.map(evaluate);
  // Greedy selection: highest value first, never overlapping.
  const ranked = [...evaluated].sort((a, b) => b.score - a.score || a.start - b.start || a.end - b.end);
  const selected = [];
  for (const cand of ranked) {
    if (selected.length >= maxCount) break;
    if (selected.some((w) => cand.start < w.end - 0.01 && cand.end > w.start + 0.01)) continue;
    selected.push(cand);
  }
  selected.sort((a, b) => a.start - b.start);

  return selected.map((cand, idx) => {
    const { title: titleSource, dominant, dominantIdx } = shortTitleFrom(cand.winSteps, cand.winScored, project);
    const windowWarnings = warnings.filter((w) => w.start < cand.end && w.end > cand.start).map((w) => ({ ...w }));
    return {
      index: idx + 1,
      start: round(cand.start, 2),
      end: round(cand.end, 2),
      content_duration: round(cand.end - cand.start, 2),
      total_duration: round(cand.end - cand.start + (Number(introSeconds) || 0) + (Number(outroSeconds) || 0), 2),
      score: cand.score,
      reasons: cand.reasons,
      step_numbers: cand.winSteps.map((s) => s.number),
      primary_step_number: dominant?.number ?? cand.winSteps[0]?.number ?? null,
      primary_step_index: dominantIdx,
      steps: cand.winSteps.map((s) => ({ ...s })),
      warnings: windowWarnings,
      title_source: titleSource,
      keywords: cand.keywords.slice(0, 8),
      models: cand.models,
      oem_numbers: cand.oem,
      measurements: cand.measurements
    };
  });
}

/**
 * Merge freshly planned Shorts with previously stored items. Existing renders,
 * translations, localizations and thumbnails are kept when the window (start,
 * end and index) did not change, so a new run reuses finished outputs instead
 * of rendering them again.
 */
export function mergeShortPlans(plans, existingItems = []) {
  const existing = Array.isArray(existingItems) ? existingItems : [];
  const carried = ['renders', 'translations', 'localization', 'thumbnails', 'render_seconds', 'thumbnails_generated_at'];
  return (plans || []).map((plan) => {
    const prev = existing.find((item) => item
      && Number(item.index) === Number(plan.index)
      && Math.abs(Number(item.start) - Number(plan.start)) < 0.05
      && Math.abs(Number(item.end) - Number(plan.end)) < 0.05);
    if (!prev) return plan;
    const merged = { ...plan };
    for (const key of carried) {
      if (prev[key] !== undefined) merged[key] = prev[key];
    }
    return merged;
  });
}

const REVIEW_LABELS = {
  nl: { more: 'Meer informatie en onderdelen:', warning: 'Let op:', review: 'Vertaling controleren: niet alle tekst is betrouwbaar vertaald.', steps: 'In deze video:' },
  de: { more: 'Mehr Informationen und Teile:', warning: 'Achtung:', review: 'Übersetzung prüfen: nicht alle Texte sind zuverlässig übersetzt.', steps: 'In diesem Video:' },
  en: { more: 'More information and parts:', warning: 'Note:', review: 'Translation check needed: not all text is reliably translated.', steps: 'In this video:' }
};

function sourceLanguageOf(project) {
  const raw = String(project?.analysis?.language_detected || project?.source?.metadata?.language || 'nl').toLowerCase();
  if (raw.startsWith('en') || raw === 'english' || raw === 'eng') return 'en';
  if (raw.startsWith('de') || raw === 'german' || raw === 'deu') return 'de';
  if (raw.startsWith('nl') || raw === 'dutch' || raw === 'nld') return 'nl';
  return 'nl';
}

function trimTitle(text, maxLength) {
  let clean = normalizeText(String(text || '')).replace(/^[\s,;:.!?\-–)]+/u, '');
  if (clean.length > maxLength) {
    const cut = clean.slice(0, maxLength - 1);
    const at = cut.lastIndexOf(' ');
    clean = `${(at > Math.max(10, maxLength * 0.4) ? cut.slice(0, at) : cut).trimEnd()}…`;
  }
  return clean;
}

/**
 * Localize one planned Short for a language, using the existing step
 * translations. Missing or uncertain translations fall back to the source text
 * and set needs_review; no product, part or specification is ever invented.
 */
export function buildShortLocalization(short, project, lang = 'nl', { channel = null } = {}) {
  const sourceLang = sourceLanguageOf(project);
  const targetLang = (!lang || lang === 'original') ? sourceLang : (['nl', 'de', 'en'].includes(lang) ? lang : sourceLang);
  const sameLanguage = targetLang === sourceLang;
  const translation = sameLanguage ? null : project?.translations?.[targetLang] || null;
  const translatedSteps = Array.isArray(translation?.steps) ? translation.steps : [];
  const findTranslation = (step) => {
    if (sameLanguage) return { text: step.text || step.title, title: step.title || step.text, reliable: true };
    const match = translatedSteps.find((t) => t.number === step.number)
      || translatedSteps.find((t) => Math.abs((Number(t.start) || 0) - (Number(step.start) || 0)) < 0.05);
    if (!match) return null;
    const text = normalizeText(match.text || match.title || '');
    return { text, title: normalizeText(match.title || text), reliable: Boolean(text) && !match.uncertain };
  };

  const steps = Array.isArray(short?.steps) ? short.steps : [];
  const primaryNumber = short?.primary_step_number;
  const primaryStep = steps.find((s) => s.number === primaryNumber) || steps[0] || null;
  let needsReview = false;
  const localizedSteps = [];
  for (const step of steps) {
    const tr = findTranslation(step);
    if (tr && tr.reliable) {
      localizedSteps.push({ number: step.number, title: tr.title, text: tr.text });
    } else {
      needsReview = true;
      localizedSteps.push({ number: step.number, title: step.title || step.text, text: step.text || step.title });
    }
  }
  const primaryLocalized = primaryStep ? localizedSteps.find((s) => s.number === primaryStep.number) : null;
  const sourceTitle = normalizeText(short?.title_source || primaryStep?.title || primaryStep?.text || project?.title || 'STIHLDecoder');
  const primaryTitle = primaryLocalized?.title || '';
  const primaryText = primaryLocalized?.text || '';
  let rawTitle = (primaryTitle && primaryTitle.length <= 80 && primaryTitle !== primaryText)
    ? primaryTitle
    : conciseStepTitle(primaryText || primaryTitle || sourceTitle);
  rawTitle = stripFillerPrefix(rawTitle);
  if (rawTitle.length > 70) {
    const sentence = rawTitle.match(/^(.{20,70}?[.!?])(?:\s|$)/);
    rawTitle = sentence ? sentence[1] : rawTitle;
  }
  const brandSuffix = channel?.brand_suffix ? ` | ${normalizeText(channel.brand_suffix)}` : '';
  const maxTitleBase = Math.max(20, 100 - brandSuffix.length);
  let title = trimTitle(rawTitle, maxTitleBase).replace(/[.!?]+$/u, '');
  if (!title) title = normalizeText(project?.title || 'STIHLDecoder');
  title = `${title}${brandSuffix}`.slice(0, 100);

  const labels = REVIEW_LABELS[targetLang] || REVIEW_LABELS.nl;
  const summarySource = primaryLocalized?.text || sourceTitle;
  const summary = trimTitle(summarySource, 280);
  const descriptionParts = [title, '', summary];
  const localizedWarnings = [];
  for (const warning of short?.warnings || []) {
    const raw = normalizeText(warning.text || '');
    if (!raw) continue;
    if (sameLanguage) { localizedWarnings.push(raw); continue; }
    const match = (translation?.subtitles || []).find((s) => Math.abs((Number(s.start) || 0) - (Number(warning.start) || 0)) < 0.6 && !s.uncertain);
    if (match?.text) localizedWarnings.push(normalizeText(match.text));
    else { localizedWarnings.push(raw); needsReview = true; }
  }
  if (localizedWarnings.length) descriptionParts.push('', `${labels.warning} ${[...new Set(localizedWarnings)].join(' ')}`);
  if (localizedSteps.length > 1) {
    descriptionParts.push('', labels.steps, ...localizedSteps.slice(0, 8).map((s) => `- ${trimTitle(s.title || s.text, 80)}`));
  }
  const channelRef = [channel?.site_label, channel?.site_url].filter(Boolean).join(' — ');
  if (channelRef) descriptionParts.push('', `${labels.more} ${channelRef}`);
  if (needsReview) descriptionParts.push('', labels.review);

  const titleForHeadline = brandSuffix && title.endsWith(brandSuffix) ? title.slice(0, -brandSuffix.length) : title;
  const thumbnail_headline = trimTitle(titleForHeadline, 46) || trimTitle(sourceTitle, 46) || 'STIHLDecoder';
  const modelToken = (short?.models || [])[0] || (String(titleForHeadline).match(MODEL_RE) || [])[0] || null;
  const thumbnail_kicker = normalizeText(channel?.thumbnail_kicker || channel?.site_label || channel?.name || 'STIHLDecoder.nl');
  const hashtags = ['#STIHL', '#STIHLDecoder'];
  if (modelToken) {
    const tag = `#${String(modelToken).replace(/[^A-Za-z0-9]/g, '')}`;
    if (tag.length > 4 && !hashtags.includes(tag)) hashtags.push(tag);
  }

  return {
    lang: targetLang,
    source_language: sourceLang,
    title,
    description: descriptionParts.join('\n').trim(),
    hashtags,
    thumbnail_headline,
    thumbnail_kicker,
    voiceover_text: localizedSteps.map((s) => s.text).filter(Boolean).join(' '),
    localized_steps: localizedSteps,
    needs_review: needsReview,
    source_title: sourceTitle
  };
}
