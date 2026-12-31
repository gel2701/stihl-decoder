/**
 * "Automatisch omzetten": runs the complete workflow with preset preferences:
 * import -> analysis -> product mapping -> translation -> thumbnails ->
 * render -> publication package.
 */
import { getProject, updateProject } from './projects.mjs';
import { importProjectSource } from './import.mjs';
import { analyzeProjectMedia } from './analysis.mjs';
import { translateProject } from './translate.mjs';
import { generateThumbnails } from './thumbnails.mjs';
import { renderProject } from './render.mjs';
import { exportPublicationPackage } from './package.mjs';
import { clamp } from './util.mjs';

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

export async function runAutoPipeline(projectId, { confirmPaidCalls = false, onProgress = () => {} } = {}) {
  let project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  const map = (start, end) => (pct, stage, detail) => {
    const overall = clamp(start + ((Number(pct) || 0) / 100) * (end - start), start, end);
    onProgress({ stage, detail, progress: Math.round(overall) });
  };

  // 1. Import / source check
  if (!project.source?.file) {
    const step = map(0, 5);
    step(10, 'import', 'Bronbestand en metadata ophalen');
    project = await importProjectSource(projectId, {});
    if (project.source?.status === 'SOURCE_FILE_REQUIRED' || !project.source?.file) {
      const error = new Error(project.source?.required_action || 'Bronbestand vereist. De metadata is behouden; lever het videobestand aan en start opnieuw.');
      error.code = 'SOURCE_FILE_REQUIRED';
      throw error;
    }
  } else {
    onProgress({ stage: 'import', detail: 'Bronbestand aanwezig', progress: 4 });
  }

  // 2. Analysis
  if (!project.analysis || project.analysis.status !== 'ANALYZED') {
    const step = map(5, 45);
    const analysis = await analyzeProjectMedia(project, {
      confirmPaidCalls,
      onProgress: (ev) => step(ev.progress, `analyse: ${ev.stage}`, ev.detail)
    });
    project = updateProject(projectId, (p) => ({ ...p, analysis }));
  } else {
    onProgress({ stage: 'analyse', detail: 'Bestaande analyse gebruikt', progress: 40 });
  }

  // 3. Product mapping (detected OEM numbers and glossary keywords only)
  if (!project.products?.length) {
    const products = autoSelectProducts(project.analysis);
    project = updateProject(projectId, (p) => ({ ...p, products }));
  }

  // 4. Translation
  const stepTranslate = map(45, 55);
  stepTranslate(20, 'vertaling', 'Talen voorbereiden');
  const missingTranslations = (project.options.languages || ['nl']).filter((lang) => !project.translations?.[lang]);
  if (missingTranslations.length > 0) {
    const translated = await translateProject(project, { confirmPaidCalls });
    if (translated.errors?.length) {
      throw new Error(`Vertaling onvolledig: ${translated.errors.map((e) => `${e.lang}: ${e.message}`).join('; ')}`);
    }
    project = updateProject(projectId, (p) => ({ ...p, translations: { ...p.translations, ...translated.translations } }));
  }
  stepTranslate(100, 'vertaling', 'Vertaling klaar');

  // 5. Thumbnails
  await generateThumbnails(projectId);
  onProgress({ stage: 'thumbnails', detail: 'Horizontale en verticale thumbnails klaar', progress: 60 });

  // 6. Render
  const stepRender = map(60, 92);
  const renderResult = await renderProject(projectId, {
    confirmPaidCalls,
    onProgress: (ev) => stepRender(ev.progress, ev.stage, ev.detail)
  });

  // 7. Package
  const stepPackage = map(92, 99);
  stepPackage(30, 'pakket', 'Publicatiepakket samenstellen');
  const pkg = await exportPublicationPackage(projectId);
  stepPackage(100, 'pakket', `Pakket klaar: ${pkg.package.file_count} bestanden`);
  onProgress({ stage: 'klaar', detail: 'Volledige workflow afgerond', progress: 100 });
  return {
    project_id: projectId,
    renders: renderResult.renders.map((r) => ({ key: r.key, file: r.file, lang: r.lang, format: r.format })),
    package: pkg.package
  };
}
