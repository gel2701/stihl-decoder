/**
 * Video renderer.
 *
 * Resumable stages per output:
 *  1. base video: intro card + prepared source (silence cut, aspect/focus
 *     correction, covered instruction-text regions) + outro card, logo, info
 *     bar and the selected audio mix.
 *  2. final video per language: burned-in brand ASS layer (step numbering,
 *     instruction bar, replaced texts, subtitles, persistent footer).
 *  3. optional short trailer per language.
 *
 * Finished stage files and an input hash are stored on disk so an interrupted
 * render resumes without redoing completed work, and an unchanged render is
 * never produced twice.
 */
import fs from 'node:fs';
import path from 'node:path';
import { round, sha256, hashObject, nowIso, normalizeText } from './util.mjs';
import { loadSettings } from './settings.mjs';
import { getProject, updateProject, projectFile } from './projects.mjs';
import { probeMedia, requireFfmpeg, encoderArgs, runFfmpeg, ffprobeJson, measureLoudness, loudnessOk } from './media.mjs';
import { loadBrandProfile, fontPath, logoPath, ffmpegColor } from './brand.mjs';
import { buildTimeline } from './timeline.mjs';
import { buildBrandAss, buildSrt, buildVtt, checkReadability } from './subtitles.mjs';
import { translateUnit, normalizeSourceLanguage, translateProject } from './translate.mjs';
import { prepareVoiceover, resolveMusic } from './voice.mjs';
import { ALLOWED_FORMATS } from './util.mjs';
import { channelBrand, getChannelProfile } from './channels.mjs';
import { planShorts, buildShortLocalization } from './shorts.mjs';
import { naturalProjectTitle, titleWithoutBrand } from './titles.mjs';

function escapeFilterPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

// FFmpeg 8 removed -filter_complex_script; FFmpeg 7+ reads an option value from
// a file with -/filter_complex <file>. Older builds only know the script option.
export function filterGraphArgVariants(tools, filterFile, filterComplex) {
  const version = String(tools?.ffmpeg_version || '');
  const semver = version.match(/version\s+(\d+)\./i);
  const date = version.match(/(20\d{2})-\d{2}-\d{2}/);
  let major = semver ? Number(semver[1]) : null;
  if (major === null && date) major = Number(date[1]) >= 2024 ? 7 : 6;
  const modern = ['-/filter_complex', filterFile];
  const legacy = ['-filter_complex_script', filterFile];
  if (major === null) return [['-filter_complex', filterComplex], modern, legacy];
  return major >= 7 ? [modern, legacy] : [legacy, modern];
}

function mapBboxToOutput(bbox, { srcW, srcH, width, height, orientation, focusX }) {
  if (!bbox || !srcW || !srcH) return null;
  const srcAspect = srcW / srcH;
  let scaledW;
  let scaledH;
  let offsetX;
  let offsetY;
  if (orientation === 'portrait') {
    const s = Math.max(width / srcW, height / srcH);
    scaledW = srcW * s;
    scaledH = srcH * s;
    offsetX = (scaledW - width) * focusX;
    offsetY = (scaledH - height) * 0.5;
  } else {
    const s = Math.min(width / srcW, height / srcH);
    scaledW = srcW * s;
    scaledH = srcH * s;
    offsetX = (width - scaledW) / 2;
    offsetY = (height - scaledH) / 2;
  }
  void srcAspect;
  const x0 = Math.min(width, Math.max(0, bbox.x0 * scaledW - offsetX));
  const x1 = Math.min(width, Math.max(0, bbox.x1 * scaledW - offsetX));
  const y0 = Math.min(height, Math.max(0, bbox.y0 * scaledH - offsetY));
  const y1 = Math.min(height, Math.max(0, bbox.y1 * scaledH - offsetY));
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  return { x0: round(x0 / width, 4), y0: round(y0 / height, 4), x1: round(x1 / width, 4), y1: round(y1 / height, 4) };
}

function audioKeyFor(project, lang, voiceInfo, settings, totalDuration) {
  return hashObject({
    mode: voiceInfo.type,
    lang: voiceInfo.type === 'file' ? lang : 'shared',
    file: voiceInfo.file ? path.basename(voiceInfo.file) : null,
    fileSize: voiceInfo.file && fs.existsSync(voiceInfo.file) ? fs.statSync(voiceInfo.file).size : 0,
    fileMtime: voiceInfo.file && fs.existsSync(voiceInfo.file) ? fs.statSync(voiceInfo.file).mtimeMs : 0,
    tempo: voiceInfo.tempo || 1,
    volume: voiceInfo.volume || 1,
    music: voiceInfo.music?.file ? `${path.basename(voiceInfo.music.file)}:${voiceInfo.music.volume}` : null,
    duration: round(totalDuration, 2),
    encoder: settings.hwAccel,
    preset: settings.videoPreset || 'fast',
    fps: settings.outputFps
  }).slice(0, 12);
}

function buildFilterGraph({
  width, height, orientation, colors, introSeconds, outroSeconds, totalDuration,
  kept, sourceDuration, focusX, covers, brand, barHeight, hasAudio, audioPlan, voiceIdx, musicIdx, sourceSize
}) {
  const dark = ffmpegColor(colors.dark);
  const orange = ffmpegColor(colors.orange);
  const fps = audioPlan.fps;
  const filters = [];
  const fullSource = kept.length === 1 && kept[0].start <= 0.001 && Math.abs(kept[0].end - sourceDuration) < 0.08;

  filters.push(`[0:v]fps=${fps},format=yuv420p,setsar=1[vintro]`);
  if (fullSource) {
    filters.push('[1:v]setpts=PTS-STARTPTS[vtrim]');
  } else {
    const parts = [];
    kept.forEach((seg, idx) => {
      filters.push(`[1:v]trim=start=${seg.start}:end=${seg.end},setpts=PTS-STARTPTS[vseg${idx}]`);
      parts.push(`[vseg${idx}]`);
    });
    filters.push(`${parts.join('')}concat=n=${kept.length}:v=1:a=0[vtrim]`);
  }
  const fit = orientation === 'portrait'
    ? `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}:(iw-${width})*${focusX}:(ih-${height})*0.5`
    : `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${dark}`;
  filters.push(`[vtrim]${fit},fps=${fps},setsar=1,format=yuv420p[vmain]`);
  filters.push(`[2:v]fps=${fps},format=yuv420p,setsar=1[voutro]`);
  filters.push('[vintro][vmain][voutro]concat=n=3:v=1:a=0[vconcat]');

  let current = '[vconcat]';
  let coverIndex = 0;
  covers.forEach((cover) => {
    // Source warnings are covered in every format and re-shown as a
    // translated, branded warning card, so the safety instruction is always
    // in the target language (also in German landscape).
    const mapped = mapBboxToOutput(cover.bbox, {
      srcW: sourceSize.width, srcH: sourceSize.height, width, height, orientation, focusX
    });
    if (!mapped) return;
    // OCR bounding boxes sit tight around the glyphs. Pad the cover a little
    // so ascenders/descenders of the original text never peek out above or
    // below the cover box (which would show the source text twice).
    const padX = Math.max(4, Math.round(width * 0.008));
    const padY = Math.max(4, Math.round(height * 0.012));
    const x0 = Math.max(0, Math.round(mapped.x0 * width) - padX);
    const y0 = Math.max(0, Math.round(mapped.y0 * height) - padY);
    const x1 = Math.min(width, Math.round(mapped.x1 * width) + padX);
    const y1 = Math.min(height, Math.round(mapped.y1 * height) + padY);
    const x = x0;
    const y = y0;
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);
    const enable = `between(t,${round(cover.start, 2)},${round(cover.end, 2)})`;
    filters.push(`${current}drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${ffmpegColor(colors.dark)}@1:t=fill:enable='${enable}'[vcover${coverIndex}]`);
    filters.push(`[vcover${coverIndex}]drawbox=x=${x}:y=${Math.min(height - 4, y + h - 4)}:w=${w}:h=4:color=${ffmpegColor(colors.orange)}@1:t=fill:enable='${enable}'[vcoverline${coverIndex}]`);
    current = `[vcoverline${coverIndex}]`;
    coverIndex += 1;
  });

  const logoW = orientation === 'portrait' ? brand.logo.size_portrait : brand.logo.size_landscape;
  const logoMargin = brand.logo.margin || 36;
  filters.push(`[3:v]scale=${logoW}:-1:force_original_aspect_ratio=decrease,format=rgba[logo]`);
  filters.push(`${current}[logo]overlay=W-w-${logoMargin}:${logoMargin}:format=auto[vlogo]`);
  filters.push(`[vlogo]drawbox=x=0:y=ih-${barHeight}:w=iw:h=${barHeight}:color=${dark}@0.94:t=fill,drawbox=x=0:y=ih-${barHeight + 6}:w=iw:h=6:color=${orange}@1:t=fill,format=yuv420p[vout]`);

  const fmt = 'aformat=sample_rates=48000:channel_layouts=stereo';
  const sourceDur = round(sourceDuration, 3);
  const contentDur = round(audioPlan.contentDuration, 3);
  let baseAudio = null;

  if (audioPlan.mode === 'silent') {
    filters.push(`anullsrc=r=48000:cl=stereo:d=${round(totalDuration, 3)}[silentall]`);
    baseAudio = '[silentall]';
  } else if (audioPlan.mode === 'voice' && voiceIdx !== null) {
    // Voice-over replaces the original audio. The prepared track is aligned to
    // the edited content, so it starts after the intro.
    const tempo = audioPlan.voice.tempo && Math.abs(audioPlan.voice.tempo - 1) > 0.001 ? `atempo=${audioPlan.voice.tempo},` : '';
    const volume = `volume=${audioPlan.voice.volume ?? 1}`;
    const delayMs = Math.round(introSeconds * 1000);
    filters.push(`[${voiceIdx}:a]${tempo}${volume},aresample=48000,${fmt},adelay=${delayMs}|${delayMs},apad,atrim=0:${round(totalDuration, 3)},asetpts=PTS-STARTPTS[voice]`);
    filters.push(`anullsrc=r=48000:cl=stereo:d=${round(totalDuration, 3)}[silbase]`);
    filters.push('[silbase][voice]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[audbase]');
    baseAudio = '[audbase]';
  } else {
    filters.push(`anullsrc=r=48000:cl=stereo:d=${round(introSeconds, 3)}[aintro]`);
    filters.push(`anullsrc=r=48000:cl=stereo:d=${round(outroSeconds, 3)}[aoutro]`);
    if (audioPlan.mode === 'original' && hasAudio) {
      if (fullSource) {
        filters.push(`[1:a]${fmt},asetpts=PTS-STARTPTS[atrim]`);
      } else {
        const parts = [];
        kept.forEach((seg, idx) => {
          filters.push(`[1:a]atrim=start=${seg.start}:end=${seg.end},asetpts=PTS-STARTPTS,${fmt}[aseg${idx}]`);
          parts.push(`[aseg${idx}]`);
        });
        filters.push(`${parts.join('')}concat=n=${kept.length}:v=0:a=1[atrim]`);
      }
      filters.push(`[atrim]apad=whole_dur=${contentDur},atrim=0:${contentDur}[amain]`);
    } else {
      filters.push(`anullsrc=r=48000:cl=stereo:d=${contentDur}[amain]`);
    }
    filters.push('[aintro][amain][aoutro]concat=n=3:v=0:a=1[abase]');
    if (audioPlan.mode === 'original') {
      filters.push('[abase]highpass=f=80[audbase]');
    } else {
      filters.push('[abase]anull[audbase]');
    }
    baseAudio = '[audbase]';
  }

  if (musicIdx !== null) {
    const vol = audioPlan.music.volume ?? 0.12;
    filters.push(`[${musicIdx}:a]aloop=loop=-1:size=2147483647,atrim=0:${round(totalDuration, 3)},volume=${vol},${fmt},afade=t=in:d=1,afade=t=out:st=${Math.max(0, round(totalDuration - 1, 2))}:d=1[music]`);
    if (audioPlan.mode === 'silent') {
      // baseAudio already is an all-duration silence.
    }
    filters.push(`${baseAudio}[music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[audmix]`);
  } else {
    filters.push(`${baseAudio}anull[audmix]`);
  }
  if (audioPlan.mode === 'silent') {
    filters.push('[audmix]anull[audout]');
  } else {
    // Integrated loudness normalization (EBU R128): voice-over and original
    // audio are brought to -16 LUFS with a -1.5 dBTP ceiling for clear,
    // consistent speech on YouTube and Shorts.
    filters.push(`[audmix]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,atrim=0:${round(totalDuration, 3)},asetpts=PTS-STARTPTS[audout]`);
  }
  return filters.join(';');
}

function computeCovers(project, timeline, { range = null } = {}) {
  if (!project.options.replaceOnScreenText) return [];
  if (project.rights?.allow_text_replacement === false) return [];
  const covers = [];
  const contentEnd = timeline.introSeconds + timeline.contentDuration;
  // OCR samples every `sampled_interval` seconds, so an on-screen text change
  // is detected up to one interval after it happens. Start the cover one
  // interval earlier so the original text never flashes untranslated under the
  // new step bar (which would display existing and new instruction text at the
  // same time).
  const sampledInterval = Math.max(0, Number(project.analysis?.ocr_sampled_interval) || Number(loadSettings().ocrIntervalSeconds) || 0);
  for (const block of project.analysis?.onscreen || []) {
    if (!block.bbox_norm || block.protected) continue;
    if (!block.replaceable && !block.is_warning) continue;
    if (range && (Number(block.end) <= range.start || Number(block.start) >= range.end)) continue;
    let start = timeline.mapSourceToOutput(block.start);
    let end = Math.max(start + 0.5, timeline.mapSourceToOutput(block.end));
    // A source warning is visible from the first frame; start covering it
    // slightly earlier so it never shows in the target-language video.
    if (block.is_warning) {
      start = Math.max(timeline.introSeconds, start - Math.max(0.85, sampledInterval));
    } else if (block.start <= 1.0) {
      // Text visible from the first frame (e.g. a title) is sampled at ~0.6 s;
      // cover it from the start of the content so it never flashes untranslated.
      start = timeline.introSeconds;
    } else {
      start = Math.max(timeline.introSeconds, start - sampledInterval);
    }
    covers.push({
      start: round(start), end: round(Math.min(end, contentEnd)), bbox: block.bbox_norm,
      source_text: block.text, is_warning: Boolean(block.is_warning)
    });
  }
  return covers;
}

async function renderBase({ project, format, formatInfo, timeline, covers, voiceInfo, settings, tools, brand, renderDir, baseKey, onProgress }) {
  const baseFile = path.join(renderDir, `base_${baseKey}.mp4`);
  if (fs.existsSync(baseFile) && fs.statSync(baseFile).size > 1000) {
    return { file: baseFile, reused: true, encoder: tools.selected_encoder };
  }
  const { width, height, orientation } = formatInfo;
  const barHeight = orientation === 'portrait' ? brand.info_bar.portrait_height : brand.info_bar.landscape_height;
  const sourceFile = project.source.file;
  const fps = settings.outputFps;
  const encoder = tools.selected_encoder || 'libx264';
  const logo = logoPath(brand);
  if (!logo) throw new Error('Logo niet gevonden. Stel logo.file in het huisstijlprofiel in.');
  const introSeconds = Number(brand.intro?.seconds ?? 3);
  const outroSeconds = Number(brand.outro?.seconds ?? 4);
  const totalDuration = timeline.totalDuration;
  const focusX = project.options.focusX !== null && project.options.focusX !== undefined
    ? project.options.focusX
    : (project.analysis?.focus_x ?? 0.5);

  const mode = voiceInfo.type === 'silent' ? 'silent' : (voiceInfo.type === 'original' ? 'original' : 'voice');
  const audioPlan = {
    fps,
    contentDuration: timeline.contentDuration,
    mode,
    voice: mode === 'voice' ? voiceInfo : null,
    music: voiceInfo.music?.file ? voiceInfo.music : null
  };

  const args = [];
  args.push('-f', 'lavfi', '-t', String(introSeconds), '-i', `color=c=${ffmpegColor(brand.colors.dark)}:s=${width}x${height}:r=${fps}`);
  args.push('-i', sourceFile);
  args.push('-f', 'lavfi', '-t', String(outroSeconds), '-i', `color=c=${ffmpegColor(brand.colors.dark)}:s=${width}x${height}:r=${fps}`);
  args.push('-loop', '1', '-i', logo);
  let nextIdx = 4;
  let voiceIdx = null;
  let musicIdx = null;
  if (mode === 'voice' && voiceInfo.file) {
    args.push('-i', voiceInfo.file);
    voiceIdx = nextIdx;
    nextIdx += 1;
  }
  if (audioPlan.music?.file) {
    args.push('-stream_loop', '-1', '-i', audioPlan.music.file);
    musicIdx = nextIdx;
    nextIdx += 1;
  }
  const filterComplex = buildFilterGraph({
    width, height, orientation, colors: brand.colors, introSeconds, outroSeconds, totalDuration,
    kept: timeline.kept, sourceDuration: Number(project.analysis?.duration || project.source.probe?.duration || 0),
    focusX, covers, brand, barHeight,
    hasAudio: Boolean(project.source.probe?.has_audio), audioPlan, voiceIdx, musicIdx,
    sourceSize: { width: Number(project.source.probe?.width || 1920), height: Number(project.source.probe?.height || 1080) }
  });
  const filterFile = path.join(renderDir, `filter_${baseKey}.txt`);
  fs.writeFileSync(filterFile, filterComplex);
  const enc = encoderArgs(encoder, { crf: settings.videoCrf, fps, preset: settings.videoPreset || 'fast' });
  onProgress({ stage: `basis ${format}`, detail: `${width}×${height} · encoder ${encoder}` });
  let lastError = null;
  for (const graphArgs of filterGraphArgVariants(tools, filterFile, filterComplex)) {
    const ffArgs = [
      ...args,
      ...graphArgs,
      '-map', '[vout]', '-map', '[audout]',
      ...enc,
      '-c:a', 'aac', '-b:a', settings.audioBitrate || '192k', '-ar', '48000', '-ac', '2',
      '-t', String(totalDuration),
      '-movflags', '+faststart',
      baseFile
    ];
    try {
      await runFfmpeg(ffArgs, { timeoutMs: 2 * 60 * 60 * 1000 });
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
      if (!/Unrecognized option|Option not found|option not found/i.test(String(error?.message || ''))) throw error;
      try { if (fs.existsSync(baseFile)) fs.rmSync(baseFile, { force: true }); } catch { /* ignore */ }
    }
  }
  if (lastError) throw lastError;
  if (!fs.existsSync(baseFile)) throw new Error('Basisvideo is niet aangemaakt.');
  return { file: baseFile, reused: false, encoder };
}

async function renderFinalForLanguage({ project, baseFile, lang, format, formatInfo, timeline, covers, translation, settings, tools, brand, renderDir, onProgress, confirmPaidCalls, fetchImpl, introTitle = null }) {
  const { width, height, orientation } = formatInfo;
  const sourceLang = normalizeSourceLanguage(project.analysis, project);
  const targetLang = lang === 'original' ? sourceLang : lang;
  const translationData = translation || project.translations?.[lang];
  const rawSteps = translationData?.steps?.length ? translationData.steps : (project.analysis.steps || []);
  const contentEnd = timeline.introSeconds + timeline.contentDuration;
  const minStepDuration = 1.2;
  const steps = rawSteps.map((step) => {
    let start = timeline.mapSourceToOutput(step.start);
    let end = Math.max(start + minStepDuration, timeline.mapSourceToOutput(step.end));
    start = Math.max(timeline.introSeconds + 0.05, Math.min(start, contentEnd - 0.2));
    end = Math.min(Math.max(end, start + minStepDuration), contentEnd);
    return { number: step.number, start: round(start), end: round(end), text: step.text || step.title };
  });

  // Expanded warning windows: a source safety warning must never be overdrawn
  // by replacement text or subtitles. The source warning is covered slightly
  // earlier and kept a little longer than its OCR sample.
  const warningWindows = (project.analysis?.warnings || []).map((w) => {
    const mappedStart = timeline.mapSourceToOutput(w.start ?? 0);
    const mappedEnd = Math.max(mappedStart + 0.5, timeline.mapSourceToOutput(w.end ?? ((w.start ?? 0) + 2)));
    return {
      start: Math.max(timeline.introSeconds, mappedStart - 0.85),
      end: Math.min(contentEnd, mappedEnd)
    };
  });
  const replacements = [];
  const cache = new Map();
  const sourceSize = { width: Number(project.source.probe?.width || 1920), height: Number(project.source.probe?.height || 1080) };
  const focusX = project.options.focusX !== null && project.options.focusX !== undefined ? project.options.focusX : (project.analysis?.focus_x ?? 0.5);
  for (const cover of covers) {
    // Warnings get a dedicated branded warning card (portrait) instead of replacement text.
    if (cover.is_warning) continue;
    // A source "Stap N: ..." block is covered by the brand step bar above it;
    // no second copy is drawn, so step descriptions are never duplicated.
    if (/^(stap|schritt|step|etappe)\s*\d+/i.test(normalizeText(cover.source_text))) continue;
    const mapped = mapBboxToOutput(cover.bbox, {
      srcW: sourceSize.width, srcH: sourceSize.height, width, height, orientation, focusX
    });
    if (!mapped) continue;
    // The source region is always covered, but no replacement text is drawn in
    // the brand step bar (top) or subtitle/footer zone (bottom): it would
    // collide with the step bar, subtitles or safety warning card.
    const topZone = orientation === 'portrait' ? 0.17 : 0.20;
    const bottomZone = orientation === 'portrait' ? 0.80 : 0.82;
    if (mapped.y0 < topZone || mapped.y1 > bottomZone) continue;
    let start = cover.start;
    let end = cover.end;
    // Never draw replacement text over a safety warning window. Clip the
    // replacement to the part before the warning; skip it when it falls
    // completely inside the warning.
    let skip = false;
    for (const w of warningWindows) {
      if (end <= w.start + 0.05 || start >= w.end - 0.05) continue;
      if (start < w.start) end = w.start;
      else { skip = true; break; }
    }
    if (skip || end - start < 0.15) continue;
    let text = cover.source_text;
    if (targetLang !== sourceLang) {
      const result = await translateUnit(cover.source_text, sourceLang, targetLang, { settings, confirmPaidCalls, fetchImpl, cache });
      text = result.text;
    }
    replacements.push({ start, end, bbox: mapped, text, source_text: cover.source_text });
  }

  // In vertical output the reframing can crop a safety warning in the source
  // out of view. Add a branded warning card so the warning is always kept.
  const warningEntries = [];
  const seenWarnings = new Set();
  {
    const warnCache = new Map();
    for (const warning of project.analysis?.warnings || []) {
      const raw = normalizeText(warning.text || '');
      if (!raw) continue;
      const warnKey = raw.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      if (seenWarnings.has(warnKey)) continue;
      seenWarnings.add(warnKey);
      let areaRatio = 0;
      if (warning.bbox_norm) {
        const mappedWarn = mapBboxToOutput(warning.bbox_norm, {
          srcW: sourceSize.width, srcH: sourceSize.height, width, height, orientation, focusX
        });
        const b = warning.bbox_norm;
        const fullArea = Math.max(1e-6, (b.x1 - b.x0) * (b.y1 - b.y0));
        areaRatio = mappedWarn ? ((mappedWarn.x1 - mappedWarn.x0) * (mappedWarn.y1 - mappedWarn.y0)) / fullArea : 0;
      }
      void areaRatio;
      let text = raw;
      if (targetLang !== sourceLang) {
        const result = await translateUnit(raw, sourceLang, targetLang, { settings, confirmPaidCalls, fetchImpl, cache: warnCache });
        text = result.text || raw;
      }
      const mappedStart = timeline.mapSourceToOutput(warning.start ?? 0);
      const mappedEnd = timeline.mapSourceToOutput(warning.end ?? (warning.start ?? 0) + 2);
      const start = Math.max(timeline.introSeconds, mappedStart - 0.85);
      const end = Math.max(start + 1, mappedEnd);
      warningEntries.push({ start: round(Math.min(start, contentEnd - 1)), end: round(Math.min(Math.max(end, start + 1), contentEnd)), text });
    }
  }

  // Subtitles are not drawn over a visible safety warning (source warning in
  // landscape, branded warning card in portrait): the warning text is already
  // on screen and the subtitle bar would cover it.
  const subtitleEntries = (translationData?.subtitles || []).map((sub) => {
    const start = timeline.mapSourceToOutput(sub.start);
    const end = Math.max(start + 0.4, timeline.mapSourceToOutput(Math.max(Number(sub.end) || 0, Number(sub.start) + 0.05)));
    return { start, end, text: sub.text, uncertain: Boolean(sub.uncertain) };
  }).filter((sub) => sub.end > timeline.introSeconds && sub.start < contentEnd)
    .map((sub) => ({
      ...sub,
      start: Math.max(sub.start, timeline.introSeconds),
      end: Math.min(sub.end, contentEnd)
    }))
    .filter((sub) => sub.end > sub.start + 0.05)
    .filter((sub) => !warningWindows.some((w) => sub.start < w.end - 0.05 && sub.end > w.start + 0.05));

  const assPath = path.join(renderDir, `brand_${lang}_${format}.ass`);
  fs.writeFileSync(assPath, buildBrandAss({
    brand, lang: targetLang, width, height, orientation,
    introSeconds: timeline.introSeconds, outroSeconds: timeline.outroSeconds,
    totalDuration: timeline.totalDuration, steps, replacements,
    subtitles: subtitleEntries, includeSubtitles: project.options.burnSubtitles !== false,
    title: introTitle || project.title, warnings: warningEntries
  }));

  const srtFile = path.join(renderDir, `subtitles_${lang}_${format}.srt`);
  const vttFile = path.join(renderDir, `subtitles_${lang}_${format}.vtt`);
  fs.writeFileSync(srtFile, buildSrt(subtitleEntries));
  fs.writeFileSync(vttFile, buildVtt(subtitleEntries));

  const finalFile = path.join(renderDir, `${lang}_${format}.mp4`);
  const fonts = path.join(renderDir, 'fonts');
  fs.mkdirSync(fonts, { recursive: true });
  const fontFile = fontPath(brand);
  if (fontFile && !fs.existsSync(path.join(fonts, path.basename(fontFile)))) {
    fs.copyFileSync(fontFile, path.join(fonts, path.basename(fontFile)));
  }
  const encoder = tools.selected_encoder || 'libx264';
  const enc = encoderArgs(encoder, { crf: settings.videoCrf, fps: settings.outputFps, preset: settings.videoPreset || 'fast' });
  const filter = `subtitles=${escapeFilterPath(path.basename(assPath))}:fontsdir=${escapeFilterPath(path.basename(fonts))}`;
  onProgress({ stage: `eindrender ${lang} ${format}`, detail: 'Huisstijl en ondertitels inbranden' });
  await runFfmpeg([
    '-i', baseFile,
    '-vf', filter,
    ...enc,
    '-c:a', 'copy',
    '-movflags', '+faststart',
    finalFile
  ], { cwd: renderDir, timeoutMs: 2 * 60 * 60 * 1000 });

  const probe = await probeMedia(finalFile);
  const sync = await checkAudioVideoSync(finalFile);
  const readability = checkReadability({ brand, width, height, orientation, steps });
  const loudness = await measureLoudness(finalFile);
  const audio = { ...loudness, ok: loudnessOk(loudness), target_lufs: -16 };
  let trailerFile = null;
  if (project.options.createTrailer) {
    trailerFile = path.join(renderDir, `trailer_${lang}_${format}.mp4`);
    const seconds = Math.min(project.options.trailerSeconds || 20, timeline.totalDuration);
    await runFfmpeg([
      '-i', finalFile, '-t', String(seconds), ...enc, '-c:a', 'aac', '-b:a', settings.audioBitrate || '192k',
      '-movflags', '+faststart', trailerFile
    ], { timeoutMs: 30 * 60 * 1000 });
  }
  return {
    file: finalFile,
    probe,
    srtFile,
    vttFile,
    assFile: assPath,
    trailerFile,
    sync,
    readability,
    audio,
    subtitleEntries,
    timeline: {
      intro_seconds: timeline.introSeconds,
      content_duration: timeline.contentDuration,
      outro_seconds: timeline.outroSeconds,
      total_duration: timeline.totalDuration,
      removed_seconds: timeline.removedSeconds,
      kept_segments: timeline.kept
    },
    steps
  };
}

// Bump when the visual/audio pipeline (cover boxes, layout, loudness) changes so cached bases rebuild.
const RENDER_PIPELINE_VERSION = '9';

async function checkAudioVideoSync(file) {
  try {
    const info = await ffprobeJson(file);
    const video = (info.streams || []).find((s) => s.codec_type === 'video');
    const audio = (info.streams || []).find((s) => s.codec_type === 'audio');
    const vDur = Number(video?.duration ?? info.format?.duration ?? 0);
    const aDur = Number(audio?.duration ?? info.format?.duration ?? 0);
    const driftMs = Math.round(Math.abs(vDur - aDur) * 1000);
    return {
      checked: true,
      video_duration: round(vDur, 3),
      audio_duration: round(aDur, 3),
      drift_ms: driftMs,
      ok: driftMs <= 250,
      message: driftMs <= 250 ? 'Audio en video zijn in sync.' : `Audio-videoverschil van ${driftMs} ms; controleer de voice-over.`
    };
  } catch (error) {
    return { checked: false, ok: false, message: `Sync-controle mislukt: ${error.message}` };
  }
}

export function computeProjectTimeline(project, brand = loadBrandProfile()) {
  const duration = Number(project.analysis?.duration || project.source?.probe?.duration || 0);
  if (!(duration > 0)) throw new Error('Onbekende videoduur. Analyseer de video eerst.');
  return buildTimeline({
    duration,
    silences: project.analysis?.silences || [],
    removeSilence: Boolean(project.options.removeSilence),
    introSeconds: Number(brand.intro?.seconds ?? 3),
    outroSeconds: Number(brand.outro?.seconds ?? 4)
  });
}

export async function renderProject(projectId, {
  formats = null,
  languages = null,
  onProgress = () => {},
  confirmPaidCalls = false,
  rerender = false,
  fetchImpl = fetch
} = {}) {
  const settings = loadSettings();
  const tools = await requireFfmpeg();
  const brand = loadBrandProfile();
  let project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  if (!project.source?.file || !fs.existsSync(project.source.file)) throw new Error('Geen bronbestand beschikbaar.');
  if (!project.analysis || project.analysis.status !== 'ANALYZED') throw new Error('Analyseer de video eerst.');
  if (!fontPath(brand)) throw new Error('Geen geschikt lettertype gevonden voor het branden van tekst. Stel typography.font_file in het huisstijlprofiel in.');

  const targetLanguages = (languages || project.options.languages || ['nl']).filter((l) => ['nl', 'de', 'en', 'original'].includes(l));
  const targetFormats = (formats || project.options.formats || ['youtube-16x9']).filter((f) => ALLOWED_FORMATS[f]);
  if (!targetLanguages.length || !targetFormats.length) throw new Error('Kies minimaal één taal en één formaat.');

  const missing = targetLanguages.filter((lang) => !project.translations?.[lang]);
  if (missing.length > 0) {
    onProgress({ stage: 'vertaling', detail: `Talen voorbereiden: ${missing.join(', ')}` });
    const translated = await translateProject(project, { confirmPaidCalls, fetchImpl });
    if (translated.errors?.length) {
      throw new Error(`Vertaling onvolledig: ${translated.errors.map((e) => `${e.lang}: ${e.message}`).join('; ')}`);
    }
    project = updateProject(project.id, (p) => ({ ...p, translations: { ...p.translations, ...translated.translations } }));
  }

  const timeline = computeProjectTimeline(project, brand);
  const covers = computeCovers(project, timeline);
  const renderDir = projectFile(project.id, 'render');
  fs.mkdirSync(renderDir, { recursive: true });
  const renders = [...(project.renders || [])];
  const produced = [];
  const totalSteps = targetFormats.length * targetLanguages.length;
  let done = 0;

  const voiceByLang = {};
  for (const lang of targetLanguages) {
    onProgress({ stage: 'audio', detail: `Voice-over voorbereiden (${lang})`, progress: 0 });
    voiceByLang[lang] = await prepareVoiceover(project, lang, { confirmPaidCalls, fetchImpl, contentDuration: timeline.contentDuration, timeline });
  }
  const music = resolveMusic(project);
  if (music?.error) onProgress({ stage: 'audio', detail: music.error });

  for (const format of targetFormats) {
    const formatInfo = ALLOWED_FORMATS[format];
    for (const lang of targetLanguages) {
      const langBrand = channelBrand(lang, brand);
      const voiceInfo = { ...voiceByLang[lang] };
      if (music?.file) voiceInfo.music = music;
      else delete voiceInfo.music;
      const baseKey = `${format}-v${RENDER_PIPELINE_VERSION}-${audioKeyFor(project, lang, voiceInfo, settings, timeline.totalDuration)}`;
      const inputHash = hashObject({
        source: project.source.original_sha256 || project.source.file,
        source_probe: project.source.probe,
        options: project.options,
        format,
        lang,
        translation: (project.translations?.[lang]?.steps || []).map((s) => s.text),
        subtitles: (project.translations?.[lang]?.subtitles || []).map((s) => s.text),
        steps: project.analysis.steps,
        pipeline: RENDER_PIPELINE_VERSION,
        intro_title: lang === 'original' ? naturalProjectTitle(project, 'nl') : naturalProjectTitle(project, lang),
        voice: voiceInfo.type === 'file' ? {
          file: path.basename(voiceInfo.file),
          size: fs.existsSync(voiceInfo.file) ? fs.statSync(voiceInfo.file).size : 0,
          tempo: voiceInfo.tempo || 1,
          sync: voiceInfo.sync || null
        } : voiceInfo.type,
        brand: langBrand,
        covers: covers.map((c) => ({ start: c.start, end: c.end, text: c.source_text, bbox: c.bbox })),
        encoder: settings.hwAccel,
        preset: settings.videoPreset || 'fast',
        crf: settings.videoCrf
      }).slice(0, 20);
      const key = `${lang}-${format}`;

      const existing = renders.find((r) => r.key === key && r.input_hash === inputHash && fs.existsSync(r.file));
      if (existing && !rerender) {
        produced.push(existing);
        done += 1;
        onProgress({ stage: 'render', detail: `${lang} ${format}: al aanwezig, overgeslagen`, progress: Math.round((done / totalSteps) * 100) });
        continue;
      }

      onProgress({ stage: 'render', detail: `${lang} ${format}: basisvideo`, progress: Math.round((done / totalSteps) * 100) });
      const base = await renderBase({
        project, format, formatInfo, timeline, covers, voiceInfo, settings, tools, brand: langBrand, renderDir, baseKey,
        onProgress: (ev) => onProgress({ ...ev, progress: Math.round((done / totalSteps) * 100) })
      });
      const result = await renderFinalForLanguage({
        project, baseFile: base.file, lang, format, formatInfo, timeline, covers,
        translation: project.translations?.[lang], settings, tools, brand: langBrand, renderDir,
        onProgress: (ev) => onProgress({ ...ev, progress: Math.round(((done + 0.5) / totalSteps) * 100) }),
        confirmPaidCalls, fetchImpl,
        introTitle: lang === 'original' ? naturalProjectTitle(project, 'nl') : naturalProjectTitle(project, lang)
      });
      done += 1;
      const record = {
        key,
        lang,
        format,
        label: `${ALLOWED_FORMATS[format].label} · ${lang.toUpperCase()}`,
        file: result.file,
        srt_file: result.srtFile,
        vtt_file: result.vttFile,
        trailer_file: result.trailerFile,
        width: formatInfo.width,
        height: formatInfo.height,
        orientation: formatInfo.orientation,
        duration: result.probe.duration,
        size_bytes: result.probe.size_bytes,
        encoder: tools.selected_encoder,
        status: 'READY',
        input_hash: inputHash,
        created_at: nowIso(),
        checks: { av_sync: result.sync, readability: result.readability, audio: result.audio, voice_sync: voiceInfo.sync || null },
        timeline: result.timeline,
        steps: result.steps,
        subtitles: result.subtitleEntries
      };
      const idx = renders.findIndex((r) => r.key === key);
      if (idx >= 0) renders[idx] = record; else renders.push(record);
      produced.push(record);
      onProgress({ stage: 'render', detail: `${lang} ${format}: klaar`, progress: Math.round((done / totalSteps) * 100) });
    }
  }
  project = updateProject(project.id, (p) => ({ ...p, renders, active_render_keys: produced.map((r) => r.key) }));
  return { renders: produced, project, timeline: { intro: timeline.introSeconds, content: timeline.contentDuration, outro: timeline.outroSeconds, total: timeline.totalDuration, removed: timeline.removedSeconds } };
}

/**
 * Timeline for one standalone Short: one kept source segment, mapped into the
 * branded intro/outro timeline. Total duration never exceeds the Shorts limit.
 */
export function buildShortTimeline(short, brand = loadBrandProfile()) {
  const start = Math.max(0, Number(short?.start) || 0);
  const end = Math.max(start + 0.1, Number(short?.end) || start + 0.1);
  const introSeconds = Number(brand?.intro?.seconds ?? 3);
  const outroSeconds = Number(brand?.outro?.seconds ?? 4);
  const contentDuration = round(end - start);
  const totalDuration = round(introSeconds + contentDuration + outroSeconds);
  const mapSourceToOutput = (t) => {
    const time = Math.min(Math.max(start, Number(t) || 0), end);
    return round(introSeconds + (time - start));
  };
  return {
    kept: [{ start: round(start), end: round(end) }],
    offsets: [{ start: round(start), end: round(end), outputStart: 0, outputEnd: contentDuration }],
    removed: [],
    introSeconds,
    outroSeconds,
    contentDuration,
    totalDuration,
    removedSeconds: 0,
    mapSourceToOutput,
    short_start: round(start),
    short_end: round(end)
  };
}

/**
 * Render every planned Short as a standalone vertical video per language:
 *  - virtual sub-project per Short (its own steps, warnings and translations);
 *  - channel brand per language (NL site, DE site);
 *  - existing base/final stage reuse and input hashes;
 *  - rendered files live under <project>/shorts/short-N/render/.
 * Existing renders are reused when the input hash is unchanged.
 */
export async function renderProjectShorts(projectId, {
  languages = null,
  shorts = null,
  onProgress = () => {},
  confirmPaidCalls = false,
  rerender = false,
  fetchImpl = fetch
} = {}) {
  const settings = loadSettings();
  const tools = await requireFfmpeg();
  const baseBrand = loadBrandProfile();
  let project = getProject(projectId);
  if (!project) throw new Error('Project niet gevonden.');
  if (!project.source?.file || !fs.existsSync(project.source.file)) throw new Error('Geen bronbestand beschikbaar.');
  if (!project.analysis || project.analysis.status !== 'ANALYZED') throw new Error('Analyseer de video eerst.');
  const sourceLang = normalizeSourceLanguage(project.analysis, project);
  const items = Array.isArray(shorts) ? shorts : (project.shorts?.items?.length ? project.shorts.items : planShorts(project));
  if (!items.length) throw new Error('Geen Shorts gevonden voor deze video.');
  const targetLanguages = (languages || project.options.languages || ['nl']).filter((l) => ['nl', 'de', 'en', 'original'].includes(l));
  if (!targetLanguages.length) throw new Error('Kies minimaal één taal.');
  const format = 'shorts-9x16';
  const formatInfo = ALLOWED_FORMATS[format];
  const totalOutputs = items.length * targetLanguages.length;
  let done = 0;
  const updatedItems = [];

  const totalMs = Date.now();
  for (const short of items) {
    const shortStartedMs = Date.now();
    const renderDir = projectFile(projectId, 'shorts', `short-${short.index}`, 'render');
    fs.mkdirSync(renderDir, { recursive: true });
    const steps = (short.steps || []).map((s, idx) => ({ ...s, number: idx + 1 }));
    const inWindow = (t) => Number(t) >= Number(short.start) - 0.05 && Number(t) <= Number(short.end) + 0.05;
    const virtual = structuredClone(project);
    virtual.analysis = {
      ...project.analysis,
      duration: round(Number(short.end) - Number(short.start)),
      steps,
      transcript: (project.analysis.transcript || []).filter((seg) => inWindow((Number(seg.start) + Number(seg.end)) / 2)).map((seg) => ({ ...seg })),
      warnings: (short.warnings || []).map((w) => ({ ...w })),
      onscreen: (project.analysis.onscreen || []).filter((b) => Number(b.start) < Number(short.end) && Number(b.end) > Number(short.start)),
      silences: []
    };
    virtual.translations = {};
    const timeline = buildShortTimeline(short, baseBrand);
    onProgress({ stage: `short ${short.index}: vertaling`, detail: 'Vertaling en lokalisatie voorbereiden', progress: Math.round((done / totalOutputs) * 100) });
    const translated = await translateProject(virtual, { confirmPaidCalls, fetchImpl });
    if (translated.errors?.length) {
      throw new Error(`Vertaling onvolledig voor Short ${short.index}: ${translated.errors.map((e) => `${e.lang}: ${e.message}`).join('; ')}`);
    }
    virtual.translations = translated.translations;
    const covers = computeCovers(virtual, timeline, { range: { start: Number(short.start), end: Number(short.end) } });
    const localization = {};
    const renders = [...(short.renders || [])];
    for (const lang of targetLanguages) {
      const langBrand = channelBrand(lang, baseBrand);
      const channel = getChannelProfile(lang);
      localization[lang] = buildShortLocalization({ ...short, steps }, { ...project, translations: translated.translations }, lang, { channel });
      const introTitle = titleWithoutBrand(localization[lang].title, channel);
      const voiceInfo = await prepareVoiceover(virtual, lang, {
        confirmPaidCalls, fetchImpl, contentDuration: timeline.contentDuration, timeline,
        recordKey: `short-${short.index}:${lang}`, subdir: `short-${short.index}`
      });
      const baseKey = `${format}-v${RENDER_PIPELINE_VERSION}-${audioKeyFor(virtual, lang, voiceInfo, settings, timeline.totalDuration)}`;
      const inputHash = hashObject({
        short: [Number(short.start), Number(short.end)],
        short_index: short.index,
        source: project.source.original_sha256 || project.source.file,
        options: project.options,
        format, lang,
        translation: (virtual.translations?.[lang]?.steps || []).map((s) => s.text),
        subtitles: (virtual.translations?.[lang]?.subtitles || []).map((s) => s.text),
        pipeline: RENDER_PIPELINE_VERSION,
        intro_title: introTitle,
        brand: langBrand,
        covers: covers.map((c) => ({ start: c.start, end: c.end, text: c.source_text, bbox: c.bbox })),
        encoder: settings.hwAccel,
        preset: settings.videoPreset || 'fast',
        crf: settings.videoCrf
      }).slice(0, 20);
      const key = `${lang}-${format}`;
      const existing = renders.find((r) => r.key === key && r.input_hash === inputHash && fs.existsSync(r.file));
      if (existing && !rerender) {
        done += 1;
        onProgress({ stage: `short ${short.index}`, detail: `${lang}: al aanwezig, overgeslagen`, progress: Math.round((done / totalOutputs) * 100) });
        continue;
      }
      const base = await renderBase({
        project: virtual, format, formatInfo, timeline, covers, voiceInfo, settings, tools, brand: langBrand, renderDir, baseKey,
        onProgress: (ev) => onProgress({ ...ev, stage: `short ${short.index}: ${ev.stage}`, progress: Math.round((done / totalOutputs) * 100) })
      });
      const result = await renderFinalForLanguage({
        project: virtual, baseFile: base.file, lang, format, formatInfo, timeline, covers,
        translation: virtual.translations?.[lang], settings, tools, brand: langBrand, renderDir,
        onProgress: (ev) => onProgress({ ...ev, stage: `short ${short.index}: ${ev.stage}`, progress: Math.round(((done + 0.5) / totalOutputs) * 100) }),
        confirmPaidCalls, fetchImpl, introTitle
      });
      const record = {
        key,
        short_index: short.index,
        lang,
        channel: channel.id,
        format,
        label: `Short ${short.index} · ${formatInfo.label} · ${lang.toUpperCase()}`,
        file: result.file,
        srt_file: result.srtFile,
        vtt_file: result.vttFile,
        trailer_file: result.trailerFile,
        width: formatInfo.width,
        height: formatInfo.height,
        orientation: formatInfo.orientation,
        duration: result.probe.duration,
        size_bytes: result.probe.size_bytes,
        encoder: tools.selected_encoder,
        status: 'READY',
        input_hash: inputHash,
        created_at: nowIso(),
        checks: { av_sync: result.sync, readability: result.readability, audio: result.audio, voice_sync: voiceInfo.sync || null },
        timeline: result.timeline,
        steps: result.steps,
        subtitles: result.subtitleEntries
      };
      const idx = renders.findIndex((r) => r.key === key);
      if (idx >= 0) renders[idx] = record; else renders.push(record);
      done += 1;
      onProgress({ stage: `short ${short.index}`, detail: `${lang}: klaar`, progress: Math.round((done / totalOutputs) * 100) });
    }
    updatedItems.push({
      ...short,
      steps,
      translations: translated.translations,
      localization,
      renders,
      render_seconds: round((Date.now() - shortStartedMs) / 1000, 1)
    });
  }
  project = updateProject(projectId, (p) => ({
    ...p,
    shorts: { ...(p.shorts || {}), mode: 'shorts', kind: 'vertical-long', items: updatedItems, render_total_seconds: round((Date.now() - totalMs) / 1000, 1) }
  }));
  return { project, shorts: updatedItems, source_language: sourceLang };
}
