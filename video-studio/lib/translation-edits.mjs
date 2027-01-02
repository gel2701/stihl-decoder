/**
 * Owner edits and approvals of (uncertain) translations.
 *
 * After an owner approves or edits a fragment:
 *  - only the edited fragment's reliability is updated and the language quality
 *    is recomputed (the publication gate unblocks when no issues remain);
 *  - only renders that really contain the changed fragment are invalidated:
 *    full renders for the changed language, and only Short renders whose
 *    window overlaps the fragment. Other languages and Shorts stay reusable;
 *  - Short translations/localizations for the changed fragment are updated.
 */
import { normalizeText, nowIso } from './util.mjs';
import { buildShortLocalization } from './shorts.mjs';
import { getChannelProfile } from './channels.mjs';

const AI_PROVIDERS = new Set(['local-ai', 'openai', 'libretranslate', 'identity']);

function overlaps(a, b) {
  const aStart = Number(a.start);
  const aEnd = Number(a.end);
  const bStart = Number(b.start);
  const bEnd = Number(b.end);
  if (![aStart, aEnd, bStart, bEnd].every(Number.isFinite)) return false;
  return aEnd > bStart + 0.01 && aStart < bEnd - 0.01;
}

function sameSpan(a, b) {
  return Number.isFinite(Number(a.start)) && Number.isFinite(Number(b.start))
    && Math.abs(Number(a.start) - Number(b.start)) < 0.05
    && Math.abs(Number(a.end) - Number(b.end)) < 0.05;
}

function markEdited(unit, text) {
  const clean = normalizeText(text ?? unit.text ?? unit.title ?? '');
  unit.text = clean;
  if ('title' in unit || unit.number !== undefined) unit.title = clean;
  unit.uncertain = false;
  if ('reliable' in unit || unit.number !== undefined) unit.reliable = true;
  unit.method = 'OWNER_EDIT';
  unit.manually_edited = true;
  unit.approved = true;
  unit.edited_at = nowIso();
  return clean;
}

function recomputeQuality(translation) {
  translation.uncertain = Array.isArray(translation.uncertain) ? translation.uncertain : [];
  const quality = translation.quality || { reliable: false, total: 0, unreliable: 0, issues: [] };
  quality.issues = Array.isArray(quality.issues) ? quality.issues : [];
  const remaining = translation.uncertain.length;
  quality.unreliable = remaining;
  quality.provider = quality.provider || translation.provider;
  quality.reliable = AI_PROVIDERS.has(translation.provider) && remaining === 0;
  quality.recomputed_at = nowIso();
  translation.quality = quality;
}

/**
 * Apply owner edits. `patches` has the shape `{ nl: { steps: [...], subtitles: [...], units: [{start,end,text}] } }`.
 * Returns the updated project plus a report of changed languages and invalidated renders.
 */
export function applyTranslationEdits(project, patches = {}, { approved = true } = {}) {
  const next = structuredClone(project);
  const changed = { langs: [], ranges: {}, units: [] };
  const invalidated = { project_renders: [], short_renders: [], thumbnails: [] };
  const translations = next.translations || {};

  for (const [lang, patch] of Object.entries(patches || {})) {
    const translation = translations[lang];
    if (!translation || !patch) continue;
    const ranges = [];
    const record = (unit, kind) => {
      const range = {
        start: Number(unit.start ?? 0),
        end: Number(unit.end ?? ((Number(unit.start) || 0) + 2)),
        kind,
        number: unit.number ?? null,
        text: normalizeText(unit.text ?? unit.title ?? '')
      };
      ranges.push(range);
      changed.units.push({ lang, kind, ...range });
    };
    for (const edited of Array.isArray(patch.steps) ? patch.steps : []) {
      const step = (translation.steps || []).find((s) => (edited.number !== undefined && Number(s.number) === Number(edited.number))
        || (edited.start !== undefined && Math.abs(Number(s.start) - Number(edited.start)) < 0.05));
      if (!step) continue;
      markEdited(step, edited.text ?? edited.title ?? step.text);
      if (edited.approve === false || !approved) {
        step.approved = false;
      }
      record(step, 'step');
    }
    for (const edited of Array.isArray(patch.subtitles) ? patch.subtitles : []) {
      const list = translation.subtitles || [];
      const sub = list.find((s, idx) => (edited.index !== undefined && idx === Number(edited.index))
        || (edited.start !== undefined && Math.abs(Number(s.start) - Number(edited.start)) < 0.06));
      if (!sub) continue;
      markEdited(sub, edited.text ?? sub.text);
      record(sub, 'subtitle');
    }
    for (const edited of Array.isArray(patch.units) ? patch.units : []) {
      const step = (translation.steps || []).find((s) => sameSpan(s, edited) || overlaps(s, edited));
      const subs = (translation.subtitles || []).filter((s) => sameSpan(s, edited) || overlaps(s, edited));
      let matched = false;
      if (step) {
        markEdited(step, edited.text ?? step.text);
        record(step, 'step');
        matched = true;
      }
      for (const sub of subs) {
        markEdited(sub, edited.text ?? sub.text);
        record(sub, 'subtitle');
        matched = true;
      }
      if (!matched) {
        // A unit without step/subtitle (for example an on-screen replacement).
        record({ start: edited.start, end: edited.end, text: edited.text }, 'unit');
      }
    }
    if (!ranges.length) continue;
    // Remove the resolved issues and uncertainty markers for the edited spans.
    translation.uncertain = (translation.uncertain || []).filter((u) => !ranges.some((r) => overlaps(u, r) || sameSpan(u, r)));
    if (translation.quality) {
      translation.quality.issues = (translation.quality.issues || []).filter((i) => !ranges.some((r) => overlaps(i, r) || sameSpan(i, r)));
    }
    recomputeQuality(translation);
    translation.manually_edited_at = nowIso();
    translation.edit_history = [...(translation.edit_history || []), {
      edited_at: nowIso(),
      approved: Boolean(approved),
      units: ranges.map((r) => ({ start: r.start, end: r.end, kind: r.kind, number: r.number }))
    }].slice(-50);
    changed.langs.push(lang);
    changed.ranges[lang] = ranges;
  }

  if (changed.langs.length) {
    // Full video renders only change for the edited language.
    next.renders = (next.renders || []).filter((render) => {
      if (!changed.langs.includes(render.lang)) return true;
      invalidated.project_renders.push(render.key || `${render.lang}-${render.format}`);
      return false;
    });
    for (const short of next.shorts?.items || []) {
      const sStart = Number(short.start);
      const sEnd = Number(short.end);
      for (const lang of changed.langs) {
        const ranges = (changed.ranges[lang] || []).filter((r) => r.start < sEnd - 0.01 && r.end > sStart + 0.01);
        rect: for (const range of ranges) {
          // Update matching Short translation units (same source span).
          const shortTranslation = short.translations?.[lang];
          if (shortTranslation) {
            for (const step of shortTranslation.steps || []) {
              if (Math.abs(Number(step.start) - range.start) < 0.06 && range.kind === 'step') {
                markEdited(step, range.text);
              }
            }
            for (const sub of shortTranslation.subtitles || []) {
              if (overlaps(sub, range) || sameSpan(sub, range)) markEdited(sub, range.text);
            }
            shortTranslation.uncertain = (shortTranslation.uncertain || []).filter((u) => !overlaps(u, range) && !sameSpan(u, range));
            if (shortTranslation.quality) {
              shortTranslation.quality.issues = (shortTranslation.quality.issues || []).filter((i) => !overlaps(i, range) && !sameSpan(i, range));
            }
            recomputeQuality(shortTranslation);
          }
          // Rebuild the Short localization from the updated translation.
          short.localization = short.localization || {};
          if (shortTranslation) {
            const mergedProject = { ...next, translations: { ...next.translations, [lang]: { ...shortTranslation } } };
            short.localization[lang] = buildShortLocalization({ ...short, translations: short.translations }, mergedProject, lang, { channel: getChannelProfile(lang) });
          }
          // Only this language's render for this Short is invalid.
          short.renders = (short.renders || []).filter((render) => {
            if (render.lang !== lang) return true;
            invalidated.short_renders.push(`short-${short.index}:${render.key || render.lang}`);
            return false;
          });
          if (short.thumbnails?.[lang]) {
            delete short.thumbnails[lang];
            invalidated.thumbnails.push(`short-${short.index}:${lang}`);
          }
          delete short.thumbnails_generated_at;
          break rect;
        }
      }
    }
    next.package = null;
  }
  return { project: next, changed, invalidated };
}
