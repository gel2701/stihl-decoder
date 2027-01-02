/**
 * Existing Google Search Console data reader for Video Studio.
 *
 * Uses the repository's existing GSC exports (data/gsc/gsc_export_*.json).
 * No live GSC credentials are required and nothing is fetched from Google.
 * Queries are matched only against terms that actually occur in the video
 * content (models, parts, actions). Unrelated model queries are rejected.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './paths.mjs';
import { readJson } from './util.mjs';

const GSC_DIR = path.join(REPO_ROOT, 'data', 'gsc');
const MODEL_QUERY_RE = /\b(ms|fs|hs|br|bg|ts|tsa|bge|fsa|kma|rma|se|re|sp|wp|he|ka|er|ea)\s?-?\s?(\d{2,4}[a-z]?)\b/i;
const STOP = new Set([
  'stihl', 'kettingzaag', 'kettingzagen', 'motorsäge', 'motorsaege', 'motorsage', 'onderdelen', 'onderdeel',
  'teile', 'ersatzteile', 'zaag', 'saege', 'säge', 'reparatur', 'reparatie', 'service', 'onderhoud', 'wartung',
  'handleiding', 'anleitung', 'uitleg', 'video', 'videos', 'parts', 'guide', 'stihldecoder', 'voor', 'met',
  'van', 'het', 'een', 'und', 'der', 'die', 'das', 'für', 'fuer', 'mit', 'the', 'and', 'for', 'how', 'wat',
  'hoe', 'waar', 'waarom', 'beste', 'goede', 'goed', 'stap', 'step', 'schritt'
]);
const TECHNICAL_TERMS = [
  /filter/, /luchtfilter|luftfilter/, /brandstof|kraftstoff|fuel/, /koppeling|kupplung|clutch/,
  /trilling|vibration|schwingung/, /ketting|kette|chain/, /bougie|zündkerze|spark/, /carburateur|vergaser/,
  /injectie|einspritz|injection/, /pomp|pumpe|pump/, /tank/, /onderhoud|wartung|maintenance/,
  /reinigen|clean/, /vervangen|ersetzen|replace/, /storing|defekt|defect|broken/, /\d{3,4}[a-z]?/
];

function loadGscExport() {
  try {
    if (!fs.existsSync(GSC_DIR)) return { available: false, reason: 'GSC-map niet gevonden.' };
    const files = fs.readdirSync(GSC_DIR).filter((name) => /^gsc_export_.*\.json$/i.test(name)).sort();
    if (!files.length) return { available: false, reason: 'Geen bestaande GSC-export gevonden.' };
    const file = files[files.length - 1];
    const raw = readJson(path.join(GSC_DIR, file), null);
    if (!raw || !Array.isArray(raw.rows)) return { available: false, reason: 'GSC-export is leeg of ongeldig.' };
    const rows = raw.rows.map((row) => {
      if (Array.isArray(row)) {
        return {
          query: String(row[0] ?? '').trim(),
          clicks: Number(row[1]) || 0,
          impressions: Number(row[2]) || 0,
          position: Number.isFinite(Number(row[3])) ? Number(row[3]) : null
        };
      }
      return {
        query: String(row?.query ?? '').trim(),
        clicks: Number(row?.clicks) || 0,
        impressions: Number(row?.impressions) || 0,
        position: Number.isFinite(Number(row?.average_position ?? row?.position)) ? Number(row.average_position ?? row.position) : null
      };
    }).filter((row) => row.query);
    return {
      available: true,
      source: `data/gsc/${file}`,
      period: raw.start_date && raw.end_date ? `${raw.start_date}..${raw.end_date}` : null,
      data_state: raw.data_state || null,
      imported_at: raw.imported_at || null,
      rows
    };
  } catch (error) {
    return { available: false, reason: `GSC-export kon niet worden gelezen: ${error.message}` };
  }
}

function tokenize(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9à-ÿ]+/i).filter((word) => word.length >= 3);
}

function modelTokensOf(text) {
  const keys = new Set();
  const out = [];
  for (const match of String(text || '').matchAll(new RegExp(MODEL_QUERY_RE.source, 'gi'))) {
    const key = `${match[1].toLowerCase()}${match[2].toLowerCase()}`;
    if (keys.has(key)) continue;
    keys.add(key);
    out.push(key);
  }
  return out;
}

function projectContent(project) {
  const analysis = project?.analysis || {};
  const parts = [
    project?.title,
    project?.source?.metadata?.title,
    ...(analysis.models || []).map((m) => m?.model),
    ...(analysis.steps || []).map((s) => `${s.text || ''} ${s.title || ''}`),
    ...(analysis.transcript || []).map((s) => s.text),
    ...(project?.products || []).map((p) => p.part_number),
    ...(project?.translations?.nl?.steps || []).map((s) => s.text),
    ...(project?.translations?.de?.steps || []).map((s) => s.text)
  ];
  return parts.filter(Boolean).join(' ');
}

/**
 * Select relevant existing GSC queries for a video. Returns a transparent
 * report including the used export, period and matched queries. When nothing
 * relevant is available, `matched` is empty and titles fall back to content.
 */
export function selectGscKeywords(project, { limit = 5 } = {}) {
  const exportData = loadGscExport();
  const base = {
    available: exportData.available,
    source: exportData.source || null,
    period: exportData.period || null,
    data_state: exportData.data_state || null,
    total_queries: exportData.available ? exportData.rows.length : 0,
    matched: [],
    used_for_titles: false
  };
  if (!exportData.available) {
    return { ...base, note: exportData.reason || 'Geen GSC-gegevens beschikbaar; titels gebruiken de video-inhoud.' };
  }
  const content = projectContent(project).toLowerCase();
  const contentTokens = new Set(tokenize(content));
  const contentModels = new Set(modelTokensOf(content));
  const contentDigits = new Set((content.match(/\d{6,}/g) || []));
  const matched = [];
  for (const row of exportData.rows) {
    const query = row.query.toLowerCase();
    const queryModels = modelTokensOf(query);
    const matchedTerms = [];
    let score = 0;
    let modelRejected = false;
    if (queryModels.length) {
      const hit = queryModels.filter((model) => contentModels.has(model));
      if (!hit.length) modelRejected = true;
      else {
        matchedTerms.push(...hit);
        score += 6;
      }
    }
    if (modelRejected) continue;
    const digits = query.replace(/\D/g, '');
    const partNumberMatch = digits.length === 11 && contentDigits.has(digits);
    if (partNumberMatch) {
      matchedTerms.push(digits);
      score += 6;
    }
    const qTokens = tokenize(query).filter((word) => !STOP.has(word));
    const overlap = [...new Set(qTokens.filter((word) => contentTokens.has(word)))];
    const technicalOverlap = overlap.filter((word) => TECHNICAL_TERMS.some((re) => re.test(word)));
    for (const word of technicalOverlap) matchedTerms.push(word);
    if (!partNumberMatch && !matchedTerms.some((t) => contentModels.has(t) || contentDigits.has(t))) {
      // Queries without a matching model or part number need at least one
      // technical term that really occurs in the video content.
      if (technicalOverlap.length === 0) continue;
    }
    score += row.impressions * 0.05 + row.clicks * 2 + technicalOverlap.length * 2;
    matched.push({
      query: row.query,
      clicks: row.clicks,
      impressions: row.impressions,
      average_position: row.position,
      matched_terms: [...new Set(matchedTerms)].slice(0, 6),
      relevance_score: Math.round(score * 100) / 100
    });
  }
  matched.sort((a, b) => b.relevance_score - a.relevance_score || b.clicks - a.clicks || b.impressions - a.impressions || a.query.localeCompare(b.query));
  const selected = matched.slice(0, Math.max(1, Number(limit) || 5));
  return {
    ...base,
    matched: selected,
    used_for_titles: selected.length > 0,
    note: selected.length
      ? `${selected.length} relevante bestaande GSC-query('s) gebruikt voor zoekwoorden en titelkeuze.`
      : 'Geen relevante GSC-queries voor deze video-inhoud; titels en zoekwoorden komen uit de video-inhoud.'
  };
}

export const gscInternals = { loadGscExport, tokenize, projectContent };
