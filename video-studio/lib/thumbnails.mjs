/**
 * Automatic STIHLDecoder thumbnails: 1280×720 horizontal and 1080×1920
 * vertical, built from a suitable source frame, the STIHLDecoder logo, brand
 * colours and a short editable headline. Adjustable before finalizing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { round, normalizeText, nowIso, sha256 } from './util.mjs';
import { getProject, updateProject, projectFile } from './projects.mjs';
import { extractFrame, requireFfmpeg, runFfmpeg, probeMedia } from './media.mjs';
import { loadBrandProfile, fontPath, logoPath, ffmpegColor } from './brand.mjs';
import { channelBrand, getChannelProfile } from './channels.mjs';
import { buildShortLocalization } from './shorts.mjs';
import { buildThumbnailAss } from './subtitles.mjs';
import { loadSettings } from './settings.mjs';

export const THUMBNAIL_SIZES = Object.freeze({
  horizontal: { width: 1280, height: 720, orientation: 'landscape' },
  vertical: { width: 1080, height: 1920, orientation: 'portrait' }
});

function escapeFilterPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export function defaultHeadline(project, lang) {
  const translation = project.translations?.[lang] || project.translations?.nl || project.translations?.de;
  const firstStep = translation?.steps?.[0]?.text || project.analysis?.steps?.[0]?.text || project.title;
  const raw = normalizeText(firstStep || project.title || 'STIHLDecoder');
  const words = raw.split(/\s+/).slice(0, 6).join(' ');
  return words.length > 46 ? `${words.slice(0, 43).trim()}…` : words;
}

export function defaultKicker(project, lang = 'nl') {
  const models = (project.analysis?.models || []).slice(0, 2).map((m) => m.model).join(' · ');
  const labels = { nl: 'STIHL-uitleg', de: 'STIHL-Anleitung', en: 'STIHL guide' };
  return [labels[lang] || labels.nl, models].filter(Boolean).join(' · ');
}

export async function pickCandidateFrames(project, { count = 4 } = {}) {
  const source = project.source?.file;
  if (!source) throw new Error('Geen bronbestand.');
  const probe = project.source.probe || await probeMedia(source);
  const duration = probe.duration || 0;
  const steps = project.analysis?.steps || [];
  const candidates = [];
  const push = (t, reason) => {
    const time = round(Math.min(Math.max(0.1, t), Math.max(0.1, duration - 0.2)));
    if (!candidates.some((c) => Math.abs(c.time - time) < 0.5)) candidates.push({ time, reason });
  };
  for (const step of steps.slice(0, count)) {
    const span = Math.max(1, step.end - step.start);
    push(step.start + Math.min(span * 0.45, span - 0.3), `Stap ${step.number}`);
  }
  if (candidates.length < count) {
    const points = [0.25, 0.5, 0.7, 0.85];
    for (const p of points) {
      if (candidates.length >= count) break;
      push(duration * p, 'Tijdas');
    }
  }
  return candidates.sort((a, b) => a.time - b.time).slice(0, count);
}

export async function renderThumbnail({ project, brand, variant, lang, frameTime, headline, kicker, footer, settings, outDir }) {
  const size = THUMBNAIL_SIZES[variant];
  if (!size) throw new Error('Onbekende thumbnailvariant.');
  const source = project.source.file;
  const logo = logoPath(brand);
  if (!logo) throw new Error('Logo niet gevonden.');
  const fontFile = fontPath(brand);
  if (!fontFile) throw new Error('Lettertype niet gevonden.');
  fs.mkdirSync(outDir, { recursive: true });
  const fonts = path.join(outDir, 'fonts');
  fs.mkdirSync(fonts, { recursive: true });
  if (!fs.existsSync(path.join(fonts, path.basename(fontFile)))) fs.copyFileSync(fontFile, path.join(fonts, path.basename(fontFile)));
  const assFile = path.join(outDir, `thumb_${lang}_${variant}.ass`);
  fs.writeFileSync(assFile, buildThumbnailAss({
    brand, lang, width: size.width, height: size.height, orientation: size.orientation,
    headline, kicker, footer
  }));
  const outFile = path.join(outDir, `${variant}_${lang}_${size.width}x${size.height}.jpg`);
  const dark = ffmpegColor(brand.colors.dark);
  const orange = ffmpegColor(brand.colors.orange);
  const barH = size.orientation === 'portrait' ? brand.thumbnail.orange_bar_height_portrait : brand.thumbnail.orange_bar_height_landscape;
  const logoW = size.orientation === 'portrait' ? 150 : 120;
  const logoMargin = size.orientation === 'portrait' ? 48 : 44;
  const probe = project.source.probe || await probeMedia(source);
  const focusX = project.options?.focusX !== null && project.options?.focusX !== undefined
    ? project.options.focusX : (project.analysis?.focus_x ?? 0.5);
  const srcW = Number(probe.width || 1920);
  const srcH = Number(probe.height || 1080);
  let fit;
  let mapPoint;
  if (size.orientation === 'portrait') {
    const s = Math.max(size.width / srcW, size.height / srcH);
    const scaledW = srcW * s;
    const scaledH = srcH * s;
    const cropX = Math.round((scaledW - size.width) * focusX);
    const cropY = Math.round((scaledH - size.height) * 0.5);
    fit = `scale=${size.width}:${size.height}:force_original_aspect_ratio=increase,crop=${size.width}:${size.height}:${cropX}:${cropY}`;
    mapPoint = (b) => ({
      x0: Math.min(size.width, Math.max(0, b.x0 * scaledW - cropX)),
      x1: Math.min(size.width, Math.max(0, b.x1 * scaledW - cropX)),
      y0: Math.min(size.height, Math.max(0, b.y0 * scaledH - cropY)),
      y1: Math.min(size.height, Math.max(0, b.y1 * scaledH - cropY))
    });
  } else {
    const s = Math.min(size.width / srcW, size.height / srcH);
    const scaledW = srcW * s;
    const scaledH = srcH * s;
    const padX = (size.width - scaledW) / 2;
    const padY = (size.height - scaledH) / 2;
    fit = `scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease,pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2:color=${dark}`;
    mapPoint = (b) => ({
      x0: Math.min(size.width, Math.max(0, b.x0 * scaledW + padX)),
      x1: Math.min(size.width, Math.max(0, b.x1 * scaledW + padX)),
      y0: Math.min(size.height, Math.max(0, b.y0 * scaledH + padY)),
      y1: Math.min(size.height, Math.max(0, b.y1 * scaledH + padY))
    });
  }

  // Cover instruction text that is visible in the chosen frame (never safety warnings or protected attributions).
  const coverBoxes = [];
  for (const block of project.analysis?.onscreen || []) {
    if (!block.bbox_norm || block.is_warning || block.protected || !block.replaceable) continue;
    if (!(block.start <= frameTime + 0.15 && block.end >= frameTime - 0.15)) continue;
    const m = mapPoint(block.bbox_norm);
    const w = Math.round(m.x1 - m.x0);
    const h = Math.round(m.y1 - m.y0);
    if (w < 8 || h < 8) continue;
    const x = Math.round(m.x0);
    const y = Math.round(m.y0);
    coverBoxes.push(`drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${dark}@1:t=fill`);
    if (size.orientation === 'landscape') {
      coverBoxes.push(`drawbox=x=${x}:y=${Math.min(size.height - 4, y + h - 4)}:w=${w}:h=4:color=${orange}@1:t=fill`);
    }
  }
  const coverChain = coverBoxes.length ? `,${coverBoxes.join(',')}` : '';
  const filter = [
    `[0:v]${fit},eq=brightness=-0.04:saturation=1.08,drawbox=x=0:y=0:w=iw:h=ih:color=${dark}@0.28:t=fill${coverChain},drawbox=x=0:y=0:w=iw:h=10:color=${orange}@1:t=fill,drawbox=x=0:y=ih-${barH}:w=iw:h=${barH}:color=${orange}@1:t=fill[bg]`,
    `[1:v]scale=${logoW}:-1:force_original_aspect_ratio=decrease,format=rgba[logo]`,
    `[bg][logo]overlay=W-w-${logoMargin}:${logoMargin}[withlogo]`,
    `[withlogo]subtitles=${escapeFilterPath(path.basename(assFile))}:fontsdir=${escapeFilterPath(path.basename(fonts))},format=yuvj420p[out]`
  ].join(';');
  await runFfmpeg([
    '-ss', String(Math.max(0, Number(frameTime) || 0)), '-i', source,
    '-loop', '1', '-i', logo,
    '-filter_complex', filter,
    '-map', '[out]', '-frames:v', '1', '-q:v', '2', '-y', outFile
  ], { cwd: outDir, timeoutMs: 120000 });
  const outProbe = await probeMedia(outFile);
  return {
    file: outFile,
    variant,
    lang,
    width: size.width,
    height: size.height,
    frame_time: round(frameTime, 2),
    headline,
    kicker,
    footer,
    size_bytes: outProbe.size_bytes,
    created_at: nowIso()
  };
}

export async function generateThumbnails(projectId, {
  languages = null,
  frameTimes = null,
  headlines = null,
  kickers = null,
  languagesMode = null
} = {}) {
  const project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  if (!project.source?.file) throw new Error('Geen bronbestand.');
  const brand = loadBrandProfile();
  const settings = loadSettings();
  const outDir = projectFile(projectId, 'thumbnails');
  fs.mkdirSync(outDir, { recursive: true });
  const langs = (languages && languages.length ? languages : (project.options.languages || ['nl'])).filter((l) => l !== 'original');
  const effectiveLangs = langs.length ? langs : ['nl'];
  const candidates = await pickCandidateFrames(project, { count: 4 });
  const defaultTime = frameTimes?.default ?? candidates[0]?.time ?? 1;
  const variants = [];
  for (const lang of effectiveLangs) {
    const langBrand = channelBrand(lang, brand);
    const headline = normalizeText(headlines?.[lang] || project.thumbnails?.headlines?.[lang] || defaultHeadline(project, lang));
    const kicker = normalizeText(kickers?.[lang] || project.thumbnails?.kickers?.[lang] || defaultKicker(project, lang));
    const footer = `${langBrand.site_label} · ${langBrand.site_url.replace(/^https?:\/\//, '')}`;
    for (const variant of ['horizontal', 'vertical']) {
      const time = Number.isFinite(Number(frameTimes?.[variant])) ? Number(frameTimes[variant])
        : (Number.isFinite(Number(frameTimes?.[lang]?.[variant])) ? Number(frameTimes[lang][variant]) : defaultTime);
      variants.push(await renderThumbnail({
        project, brand: langBrand, variant, lang, frameTime: time, headline, kicker, footer, settings, outDir
      }));
    }
  }
  const thumbnails = {
    generated_at: nowIso(),
    frame_candidates: candidates,
    languages: effectiveLangs,
    headlines: Object.fromEntries(effectiveLangs.map((l) => [l, normalizeText(headlines?.[l] || project.thumbnails?.headlines?.[l] || defaultHeadline(project, l))])),
    kickers: Object.fromEntries(effectiveLangs.map((l) => [l, normalizeText(kickers?.[l] || project.thumbnails?.kickers?.[l] || defaultKicker(project, l))])),
    frame_time: defaultTime,
    variants,
    previews: variants.map((v) => ({
      variant: v.variant, lang: v.lang, file: v.file, width: v.width, height: v.height,
      frame_time: v.frame_time, headline: v.headline, kicker: v.kicker
    }))
  };
  return updateProject(projectId, (p) => ({ ...p, thumbnails }));
}

/**
 * Generate one vertical thumbnail per language for every planned Short, using
 * the short's localized headline/kicker and the channel profile footer.
 */
export async function generateShortThumbnails(projectId, { shorts = null, languages = null } = {}) {
  const project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  if (!project.source?.file) throw new Error('Geen bronbestand.');
  const brand = loadBrandProfile();
  const settings = loadSettings();
  const items = Array.isArray(shorts) ? shorts : (project.shorts?.items || []);
  if (!items.length) return project;
  const langs = (languages && languages.length ? languages : (project.options.languages || ['nl'])).filter((l) => l !== 'original');
  const effectiveLangs = langs.length ? langs : ['nl'];
  const updatedItems = [];
  for (const short of items) {
    const item = { ...short, thumbnails: { ...(short.thumbnails || {}) } };
    const outDir = projectFile(projectId, 'shorts', `short-${short.index}`, 'thumbnails');
    const primaryStep = (short.steps || []).find((s) => s.number === short.primary_step_number) || (short.steps || [])[0];
    const frameTime = primaryStep
      ? round(Number(primaryStep.start) + Math.min(4, Math.max(0.5, (Number(primaryStep.end) - Number(primaryStep.start)) * 0.45)), 2)
      : round(Number(short.start) + 1, 2);
    const l10nProject = item.translations ? { ...project, translations: item.translations } : project;
    for (const lang of effectiveLangs) {
      const channel = getChannelProfile(lang);
      const langBrand = channelBrand(lang, brand);
      const l10n = item.localization?.[lang] || buildShortLocalization(item, l10nProject, lang, { channel });
      const footer = `${langBrand.site_label} · ${langBrand.site_url.replace(/^https?:\/\//, '')}`;
      item.thumbnails[lang] = await renderThumbnail({
        project, brand: langBrand, variant: 'vertical', lang, frameTime,
        headline: l10n.thumbnail_headline, kicker: l10n.thumbnail_kicker, footer, settings, outDir
      });
    }
    updatedItems.push(item);
  }
  updateProject(projectId, (p) => ({
    ...p,
    shorts: { ...(p.shorts || {}), items: updatedItems, thumbnails_generated_at: nowIso() }
  }));
  return getProject(projectId);
}
