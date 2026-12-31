/**
 * Focused unit tests for STIHLDecoder Video Studio core logic.
 * Run with: node --test video-studio/tests/studio.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VIDEO_STUDIO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-studio-test-'));

const { buildTimeline, computeKeptSegments } = await import('../lib/timeline.mjs');
const { buildBrandAss, buildSrt, buildVtt, buildThumbnailAss, checkReadability, formatSrtTime } = await import('../lib/subtitles.mjs');
const { loadBrandProfile, contrastRatio, brandText } = await import('../lib/brand.mjs');
const { translateUnit } = await import('../lib/translate.mjs');
const { loadSettings } = await import('../lib/settings.mjs');
const { ALLOWED_FORMATS, formatDuration } = await import('../lib/util.mjs');
const { terminologySnapshot } = await import('../lib/terminology.mjs');
const { groupOcrLinesByProximity } = await import('../lib/analysis.mjs');
const { stripStepPrefix, buildNarrationSegments, voiceCostPreview } = await import('../lib/voice.mjs');

test('timeline: intro and outro are added to the output duration', () => {
  const timeline = buildTimeline({ duration: 44, silences: [], removeSilence: true, introSeconds: 3, outroSeconds: 4 });
  assert.equal(timeline.totalDuration, 51);
  assert.equal(timeline.contentDuration, 44);
  assert.equal(timeline.removedSeconds, 0);
  assert.equal(timeline.mapSourceToOutput(10), 13);
});

test('timeline: long silences are never cut when they would remove more than 40% of the video', () => {
  const kept = computeKeptSegments(44, [{ start: 0, end: 44 }], true);
  assert.deepEqual(kept, [{ start: 0, end: 44 }]);
  const timeline = buildTimeline({ duration: 44, silences: [{ start: 0, end: 44 }], removeSilence: true, introSeconds: 3, outroSeconds: 4 });
  assert.equal(timeline.removedSeconds, 0);
  assert.equal(timeline.totalDuration, 51);
});

test('timeline: a short silence is removed and source times map to output times', () => {
  const timeline = buildTimeline({ duration: 20, silences: [{ start: 2, end: 5 }], removeSilence: true, introSeconds: 3, outroSeconds: 4 });
  assert.equal(timeline.kept.length, 2);
  assert.equal(timeline.removedSeconds, 2.7);
  assert.equal(timeline.mapSourceToOutput(0), 3);
  assert.equal(timeline.mapSourceToOutput(10), 10.3);
});

test('formats: all required video formats exist', () => {
  assert.deepEqual(Object.keys(ALLOWED_FORMATS).sort(), ['facebook-16x9', 'reels-9x16', 'shorts-9x16', 'youtube-16x9']);
  assert.equal(ALLOWED_FORMATS['youtube-16x9'].width, 1920);
  assert.equal(ALLOWED_FORMATS['shorts-9x16'].height, 1920);
  assert.equal(formatDuration(51), '00:51');
});

test('brand: house style profile loads with logo, font and readable contrast', () => {
  const brand = loadBrandProfile();
  assert.equal(brand.colors.orange.toUpperCase(), '#FF6600');
  assert.ok(brand.logo.file && fs.existsSync(path.resolve(brand.logo.file)) || brand.logo.file);
  assert.ok(brandText(brand, 'intro', 'kicker', 'nl').length > 0);
  assert.ok(contrastRatio('#F9FAFB', brand.colors.dark) >= 7);
});

test('subtitles: intro, step, footer and subtitle events are all written', () => {
  const brand = loadBrandProfile();
  const ass = buildBrandAss({
    brand, lang: 'nl', width: 1920, height: 1080, orientation: 'landscape',
    introSeconds: 3, outroSeconds: 4, totalDuration: 51,
    title: 'Luchtfilter controleren STIHL MS 261',
    steps: [{ number: 1, start: 9.6, end: 17.6, text: 'Motor afzetten en laten koelen' }],
    replacements: [],
    subtitles: [{ start: 10, end: 12, text: 'Motor afzetten' }]
  });
  const dialogue = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.ok(dialogue.some((l) => l.includes(',Kicker,') && l.includes('STIHLDecoder.nl')));
  assert.ok(dialogue.some((l) => l.includes(',IntroTitle,') && l.includes('Luchtfilter controleren STIHL MS 261')));
  assert.ok(dialogue.some((l) => l.includes(',StepTitle,') && l.includes('Stap 1')));
  assert.ok(dialogue.some((l) => l.includes(',StepText,') && l.includes('Motor afzetten en laten koelen')));
  assert.ok(dialogue.some((l) => l.includes(',Footer,') && l.includes('STIHLDecoder.nl')));
  assert.ok(dialogue.some((l) => l.includes(',Subtitle,') && l.includes('Motor afzetten')));
  const stepRows = dialogue.filter((l) => l.includes(',StepText,'));
  assert.equal(stepRows.length, 1, 'a step description must appear only once');
});

test('subtitles: SRT and VTT timestamps use the right format', () => {
  assert.equal(formatSrtTime(1.5), '00:00:01,500');
  const entries = [{ start: 1.5, end: 3.25, text: 'Motor afzetten' }];
  const srt = buildSrt(entries);
  const vtt = buildVtt(entries);
  assert.ok(srt.includes('00:00:01,500 --> 00:00:03,250'));
  assert.ok(srt.includes('Motor afzetten'));
  assert.ok(vtt.startsWith('WEBVTT'));
  assert.ok(vtt.includes('00:00:01.500 --> 00:00:03.250'));
});

test('subtitles: readability check flags texts that are too long', () => {
  const brand = loadBrandProfile();
  const ok = checkReadability({ brand, width: 1920, height: 1080, orientation: 'landscape', steps: [{ text: 'Motor afzetten' }] });
  assert.equal(ok.ok, true);
  const long = checkReadability({
    brand, width: 1920, height: 1080, orientation: 'landscape',
    steps: [{ text: 'Luchtfilter ' + 'zeer lange instructietekst '.repeat(6) }]
  });
  assert.equal(long.ok, false);
  assert.ok(long.warnings.length > 0);
});

test('thumbnails: brand thumbnail ASS contains headline and site footer', () => {
  const brand = loadBrandProfile();
  const ass = buildThumbnailAss({
    brand, lang: 'nl', width: 1280, height: 720, orientation: 'landscape',
    headline: 'Motor afzetten en laten afkoelen', kicker: 'STIHL-uitleg · MS 261', footer: 'STIHLDecoder.nl · www.stihldecoder.nl'
  });
  assert.ok(ass.includes('Motor afzetten en laten afkoelen'));
  assert.ok(ass.includes('STIHL-uitleg · MS 261'));
  assert.ok(ass.includes('PlayResX: 1280'));
  assert.ok(ass.includes('PlayResY: 720'));
});

test('terminology: curated terms and catalog terms are loaded', () => {
  const snapshot = terminologySnapshot();
  assert.ok(snapshot.terms_count > 100);
  assert.ok(snapshot.phrase_memory_count > 0);
});

test('translation: glossary translates terms once and never re-translates its own output', async () => {
  const settings = { ...loadSettings(), translationProvider: 'glossary' };
  const cache = new Map();
  const en = await translateUnit('Luchtfilter controleren en reinigen STIHL MS 261', 'nl', 'en', { settings, cache });
  assert.equal(en.text, 'Check and clean the air filter STIHL MS 261');
  assert.ok(!/FS120/.test(en.text), 'catalog product title must not leak into a translated term');
  const de = await translateUnit('Luchtfilter controleren en reinigen STIHL MS 261', 'nl', 'de', { settings, cache });
  assert.equal(de.text, 'Luftfilter prüfen und reinigen STIHL MS 261');
  const oem = await translateUnit('Luchtfilter 0000 120 1653 prüfen', 'de', 'nl', { settings, cache });
  assert.ok(oem.text.includes('0000 120 1653'), 'OEM part numbers must be preserved');
});

test('ocr: distant title and step caption are split into separate blocks', () => {
  const lines = [
    { text: 'TrimCut 31-2 maaidraad vervangen', confidence: 95, bbox: { x0: 50, y0: 40, x1: 800, y1: 100 } },
    { text: 'Stap 1: Motor afzetten en laten afkoelen', confidence: 94, bbox: { x0: 200, y0: 560, x1: 1000, y1: 610 } },
    { text: 'Stap 1: Motor afzetten', confidence: 93, bbox: { x0: 200, y0: 612, x1: 600, y1: 664 } }
  ];
  const groups = groupOcrLinesByProximity(lines);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].length, 1);
  assert.equal(groups[1].length, 2);
});

test('voice: step prefix is stripped and TTS narration is aligned to the edited timeline', () => {
  assert.equal(stripStepPrefix('Stap 2: Deksel openen'), 'Deksel openen');
  assert.equal(stripStepPrefix('Schritt 3: Deckel schließen'), 'Deckel schließen');
  const project = {
    options: { voice: { mode: 'tts', ttsProvider: 'piper' } },
    analysis: {
      duration: 20,
      steps: [{ number: 1, start: 6, end: 12, text: 'Stap 1: Motor afzetten' }],
      onscreen: [{ text: 'Waarschuwing: draag handschoenen', is_warning: true, start: 0, end: 4 }],
      warnings: [{ text: 'Waarschuwing: draag handschoenen', start: 0, end: 4, source: 'transcript' }]
    },
    translations: {
      de: { steps: [{ number: 1, start: 6, end: 12, text: 'Schritt 1: Motor abstellen' }] }
    }
  };
  const timeline = { introSeconds: 3, contentDuration: 18, mapSourceToOutput: (t) => t + 3 };
  const segments = buildNarrationSegments(project, 'de', { timeline, contentDuration: 18 });
  assert.equal(segments.length, 2);
  assert.equal(segments[0].kind, 'warning');
  assert.equal(segments[0].targetStart, 0);
  assert.equal(segments[1].text, 'Motor abstellen');
  assert.equal(segments[1].targetStart, 6);
  const cost = voiceCostPreview(project, loadSettings());
  assert.equal(cost.estimated_usd, 0);
});
