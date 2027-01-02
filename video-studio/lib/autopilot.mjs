/**
 * "Automatisch omzetten": runs the complete workflow with preset preferences:
 * import -> analysis -> product mapping -> translation -> thumbnails ->
 * render -> publication package.
 *
 * Vertical videos longer than the Shorts limit (180 s) are split into several
 * standalone Shorts (see lib/shorts.mjs). Short portrait videos, landscape
 * videos and landscape clips keep the single full-length workflow.
 *
 * Every phase records its real processing time (lib/timings.mjs). Existing
 * analysis, OCR/transcript caches, translations and rendered outputs are
 * reused when their inputs did not change.
 */
import { getProject, updateProject } from './projects.mjs';
import { importProjectSource } from './import.mjs';
import { analyzeProjectMedia } from './analysis.mjs';
import { translateProject, buildTranslationHash } from './translate.mjs';
import { generateThumbnails, generateShortThumbnails } from './thumbnails.mjs';
import { renderProject, renderProjectShorts } from './render.mjs';
import { exportPublicationPackage } from './package.mjs';
import { clamp, nowIso, round } from './util.mjs';
import { classifyVideo, planShorts, mergeShortPlans } from './shorts.mjs';
import { createPhaseTracker, persistTimings } from './timings.mjs';
import { naturalProjectTitle, NATURAL_TITLE_VERSION } from './titles.mjs';
import { selectGscKeywords } from './gsc.mjs';

function autoSelectProducts(analysis) {
  const products = [];
  const seen = new Set();
  for (const part of analysis.parts || []) {
    if (!part.catalog_verified || !part.part_number || seen.has(part.part_number)) continue;
    seen.add(part.part_number);
    products.push({ part_number: part.part_number, role: 'primary', source: 'auto-oem-detection' });
  }
  // Keyword-based suggestions are shown in the analysis only; only verified OEM
  // numbers found in the source are linked automatically to prevent wrong parts.
  return products.slice(0, 5);
}

function translationIsCurrent(project) {
  const hash = buildTranslationHash(project);
  const languages = (project.options?.languages || ['nl']);
  return languages.every((lang) => {
    const t = project.translations?.[lang];
    return t && t.source_hash === hash;
  });
}

export async function runAutoPipeline(projectId, { confirmPaidCalls = false, onProgress = () => {} } = {}) {
  let project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  const phases = project.metrics?.phases || {};
  const tracker = createPhaseTracker(phases);
  // Persist phase timings after every phase so progress survives an interruption.
  for (const method of ['finish', 'record']) {
    const original = tracker[method].bind(tracker);
    tracker[method] = (phase, ...rest) => {
      const result = original(phase, ...rest);
      try { persistTimings(projectId, tracker); } catch { /* project still exists; next save retries */ }
      return result;
    };
  }
  const map = (start, end) => (pct, stage, detail) => {
    const overall = clamp(start + ((Number(pct) || 0) / 100) * (end - start), start, end);
    onProgress({ stage, detail, progress: Math.round(overall) });
  };

  // 1. Import / source check
  if (!project.source?.file) {
    const step = map(0, 5);
    step(10, 'import', 'Bronbestand en metadata ophalen');
    tracker.start('import');
    try {
      project = await importProjectSource(projectId, {});
      if (project.source?.status === 'SOURCE_FILE_REQUIRED' || !project.source?.file) {
        const error = new Error(project.source?.required_action || 'Bronbestand vereist. De metadata is behouden; lever het videobestand aan en start opnieuw.');
        error.code = 'SOURCE_FILE_REQUIRED';
        throw error;
      }
      tracker.finish('import');
    } catch (error) {
      tracker.fail('import', error);
      persistTimings(projectId, tracker);
      throw error;
    }
  } else {
    onProgress({ stage: 'import', detail: 'Bronbestand aanwezig', progress: 4 });
    tracker.record('import', 0, { reused: true, detail: 'Bronbestand aanwezig' });
  }

  // 2. Analysis (reuse the existing analysis and caches when already done)
  if (!project.analysis || project.analysis.status !== 'ANALYZED') {
    const step = map(5, 40);
    tracker.start('analysis');
    try {
      const analysis = await analyzeProjectMedia(project, {
        confirmPaidCalls,
        onProgress: (ev) => step(ev.progress, `analyse: ${ev.stage}`, ev.detail)
      });
      project = updateProject(projectId, (p) => ({ ...p, analysis }));
      const total = Object.values(analysis.timings || {}).reduce((sum, t) => sum + (Number(t.seconds) || 0), 0);
      tracker.finish('analysis', { reused: false, seconds: round(total, 1), detail: analysis.timings || null });
    } catch (error) {
      tracker.fail('analysis', error);
      persistTimings(projectId, tracker);
      throw error;
    }
  } else {
    onProgress({ stage: 'analyse', detail: 'Bestaande analyse gebruikt', progress: 35 });
    tracker.record('analysis', 0, { reused: true, detail: 'Bestaande analyse en caches gebruikt' });
  }

  // 3. Video kind and Shorts planning (vertical videos > 180 s become Shorts)
  const kind = classifyVideo(project);
  let shortPlans = [];
  if (kind === 'vertical-long') {
    // Keep finished renders, translations and thumbnails of unchanged windows.
    shortPlans = mergeShortPlans(planShorts(project), project.shorts?.items || []);
  }
  project = updateProject(projectId, (p) => ({
    ...p,
    video_kind: kind,
    shorts: shortPlans.length
      ? { ...(p.shorts || {}), mode: 'shorts', kind, items: shortPlans, generated_at: nowIso() }
      : (p.shorts || null)
  }));

  // 4. Product mapping (detected OEM numbers and glossary keywords only)
  if (!project.products?.length) {
    const products = autoSelectProducts(project.analysis);
    project = updateProject(projectId, (p) => ({ ...p, products }));
  }

  // 5. Translation (reuse when the source hash still matches)
  const stepTranslate = map(40, 55);
  stepTranslate(20, 'vertaling', 'Talen voorbereiden');
  if (!translationIsCurrent(project)) {
    tracker.start('translation');
    try {
      const translated = await translateProject(project, { confirmPaidCalls });
      if (translated.errors?.length) {
        throw new Error(`Vertaling onvolledig: ${translated.errors.map((e) => `${e.lang}: ${e.message}`).join('; ')}`);
      }
      project = updateProject(projectId, (p) => ({ ...p, translations: { ...p.translations, ...translated.translations } }));
      tracker.finish('translation', {
        reused: false,
        detail: Object.fromEntries(Object.entries(translated.translations).map(([lang, t]) => [lang, {
          provider: t.provider, reliable: t.quality?.reliable ?? null, unreliable: t.quality?.unreliable ?? null, total: t.quality?.total ?? null
        }]))
      });
    } catch (error) {
      tracker.fail('translation', error);
      persistTimings(projectId, tracker);
      throw error;
    }
  } else {
    tracker.record('translation', 0, { reused: true, detail: 'Bestaande vertaling gebruikt (zelfde bronhash)' });
  }
  stepTranslate(100, 'vertaling', 'Vertaling klaar');

  // 5b. Natural content titles and existing GSC keywords (manual titles stay).
  const gsc = selectGscKeywords(project);
  const projectWithSeo = { ...project, seo: { generated_at: nowIso(), gsc } };
  const generatedTitles = { ...(project.titles || {}) };
  const titleMeta = { ...(project.title_meta || {}) };
  for (const lang of ['nl', 'de']) {
    if (titleMeta[lang]?.source === 'manual' && generatedTitles[lang]) continue;
    generatedTitles[lang] = naturalProjectTitle(projectWithSeo, lang);
    titleMeta[lang] = { source: 'content-natural', version: NATURAL_TITLE_VERSION, generated_at: nowIso() };
  }
  project = updateProject(projectId, (p) => ({
    ...p,
    titles: generatedTitles,
    title_meta: titleMeta,
    seo: projectWithSeo.seo
  }));

  // 6. Shorts workflow for long vertical videos
  if (shortPlans.length) {
    const stepShorts = map(55, 90);
    tracker.start('shorts_render');
    try {
      await renderProjectShorts(projectId, {
        confirmPaidCalls,
        onProgress: (ev) => stepShorts(ev.progress, ev.stage, ev.detail)
      });
      project = getProject(projectId);
      tracker.finish('shorts_render', { detail: { shorts: shortPlans.length } });
    } catch (error) {
      tracker.fail('shorts_render', error);
      persistTimings(projectId, tracker);
      throw error;
    }
    tracker.start('shorts_thumbnails');
    try {
      await generateShortThumbnails(projectId);
      tracker.finish('shorts_thumbnails', { detail: { shorts: shortPlans.length } });
    } catch (error) {
      tracker.fail('shorts_thumbnails', error);
      persistTimings(projectId, tracker);
      throw error;
    }
    onProgress({ stage: 'thumbnails', detail: 'Shorts-thumbnails klaar', progress: 90 });
    tracker.start('package');
    try {
      const pkg = await exportPublicationPackage(projectId);
      tracker.finish('package', { detail: { files: pkg.package.file_count } });
      onProgress({ stage: 'pakket', detail: `Pakket klaar: ${pkg.package.file_count} bestanden`, progress: 99 });
      persistTimings(projectId, tracker);
      onProgress({ stage: 'klaar', detail: 'Volledige workflow afgerond', progress: 100 });
      const updated = getProject(projectId);
      return {
        project_id: projectId,
        video_kind: kind,
        shorts: (updated.shorts?.items || []).map((s) => ({
          index: s.index, start: s.start, end: s.end, title_source: s.title_source,
          renders: (s.renders || []).map((r) => ({ lang: r.lang, file: r.file, duration: r.duration }))
        })),
        renders: (updated.renders || []).map((r) => ({ key: r.key, file: r.file, lang: r.lang, format: r.format })),
        package: pkg.package,
        publication_readiness: pkg.publication_readiness,
        timings: tracker.snapshot()
      };
    } catch (error) {
      tracker.fail('package', error);
      persistTimings(projectId, tracker);
      throw error;
    }
  }

  // 7. Single full-length workflow (Short, landscape video or clip)
  tracker.start('thumbnails');
  try {
    await generateThumbnails(projectId);
    tracker.finish('thumbnails');
  } catch (error) {
    tracker.fail('thumbnails', error);
    persistTimings(projectId, tracker);
    throw error;
  }
  onProgress({ stage: 'thumbnails', detail: 'Horizontale en verticale thumbnails klaar', progress: 60 });

  const stepRender = map(60, 92);
  tracker.start('render');
  let renderResult;
  try {
    renderResult = await renderProject(projectId, {
      confirmPaidCalls,
      onProgress: (ev) => stepRender(ev.progress, ev.stage, ev.detail)
    });
    tracker.finish('render', { detail: { renders: renderResult.renders.length } });
  } catch (error) {
    tracker.fail('render', error);
    persistTimings(projectId, tracker);
    throw error;
  }

  const stepPackage = map(92, 99);
  stepPackage(30, 'pakket', 'Publicatiepakket samenstellen');
  tracker.start('package');
  try {
    const pkg = await exportPublicationPackage(projectId);
    stepPackage(100, 'pakket', `Pakket klaar: ${pkg.package.file_count} bestanden`);
    tracker.finish('package', { detail: { files: pkg.package.file_count } });
    persistTimings(projectId, tracker);
    onProgress({ stage: 'klaar', detail: 'Volledige workflow afgerond', progress: 100 });
    return {
      project_id: projectId,
      video_kind: kind,
      renders: renderResult.renders.map((r) => ({ key: r.key, file: r.file, lang: r.lang, format: r.format })),
      package: pkg.package,
      publication_readiness: pkg.publication_readiness,
      timings: tracker.snapshot()
    };
  } catch (error) {
    tracker.fail('package', error);
    persistTimings(projectId, tracker);
    throw error;
  }
}
