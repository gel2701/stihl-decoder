/**
 * Focused tests for the quality pass: natural titles, GSC keyword selection,
 * targeted translation approval, narration cleanup, loudness checks and
 * playable previews.
 * Run with: node --test video-studio/tests/quality.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VIDEO_STUDIO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-quality-test-'));

const { naturalProjectTitle, naturalShortTitle } = await import('../lib/titles.mjs');
const { selectGscKeywords } = await import('../lib/gsc.mjs');
const { applyTranslationEdits } = await import('../lib/translation-edits.mjs');
const { cleanNarrationText } = await import('../lib/voice.mjs');
const { buildProjectPreviews, computePublicationReadiness } = await import('../lib/package.mjs');
const { buildShortLocalization } = await import('../lib/shorts.mjs');
const { getChannelProfile } = await import('../lib/channels.mjs');
const { loudnessOk } = await import('../lib/media.mjs');

function practiceProject() {
  const steps = [
    { number: 1, start: 0, end: 30, text: 'Got us a 500 out here on the table, needs a good service and clean, it has a weird vibration.' },
    { number: 2, start: 30, end: 70, text: 'This piece is broken, there are broken little ears off the clutch. First thing we do is disassemble and clean it.' },
    { number: 3, start: 70, end: 120, text: 'Now we remove the pickup body which is the fuel filter and make sure the internal screen is clean.' },
    { number: 4, start: 120, end: 180, text: 'I am going to test the fuel system and the injection module, pump it up and check the pressure.' },
    { number: 5, start: 180, end: 220, text: 'In a kit and I am going to replace that chain catch as well near the fuel tank.' }
  ];
  const makeTranslation = (lang, texts) => ({
    language: lang,
    provider: 'local-ai',
    steps: steps.map((s, idx) => ({ number: s.number, start: s.start, end: s.end, title: texts[idx], text: texts[idx], uncertain: false, reliable: true })),
    subtitles: steps.map((s, idx) => ({ start: s.start, end: s.end, text: texts[idx], uncertain: false, reliable: true })),
    uncertain: [],
    quality: { reliable: true, total: steps.length, unreliable: 0, issues: [], provider: 'local-ai' }
  });
  const project = {
    id: 'practice-quality',
    title: 'Stihl MS500i groot onderhoud - praktijktest',
    title_meta: {},
    titles: {},
    rights: { confirmed: true, basis: 'own-work', notes: 'eigen werk' },
    options: { languages: ['nl', 'de'], formats: ['shorts-9x16'] },
    source: { probe: { width: 480, height: 854, duration: 220 } },
    analysis: { status: 'ANALYZED', language_detected: 'en', duration: 220, steps, transcript: steps, warnings: [], uncertainties: [] },
    translations: {
      nl: makeTranslation('nl', ['We hebben een 500 op tafel voor een grote beurt.', 'De koppeling heeft gebroken oortjes en trilt.', 'We verwijderen het brandstoffilter en reinigen de zeef.', 'We testen het brandstofsysteem en de injectiemodule.', 'In de set vervangen we ook de kettingvanger.']),
      de: makeTranslation('de', ['Wir haben eine 500 für eine große Wartung.', 'Die Kupplung hat gebrochene Ohren und vibriert.', 'Wir entfernen den Kraftstofffilter und reinigen das Sieb.', 'Wir testen das Kraftstoffsystem und das Einspritzmodul.', 'Im Set ersetzen wir auch den Kettenfänger.'])
    },
    products: []
  };
  project.shorts = {
    mode: 'shorts',
    kind: 'vertical-long',
    items: [
      {
        index: 1, start: 30, end: 120,
        title_source: 'This piece is broken, there are broken little ears off the clutch.',
        steps: steps.slice(1, 3), translations: {
          nl: makeTranslation('nl', ['De koppeling is gebroken en trilt.', 'We verwijderen het brandstoffilter.']),
          de: makeTranslation('de', ['Die Kupplung ist gebrochen und vibriert.', 'Wir entfernen den Kraftstofffilter.'])
        },
        renders: [
          { key: 'nl-shorts-9x16', lang: 'nl', status: 'READY', file: 'x', input_hash: 'a' },
          { key: 'de-shorts-9x16', lang: 'de', status: 'READY', file: 'x', input_hash: 'b' }
        ]
      },
      {
        index: 2, start: 180, end: 220,
        title_source: 'In a kit and I am going to replace that chain catch as well.',
        steps: [steps[4]], translations: {
          nl: makeTranslation('nl', ['In de set vervangen we de kettingvanger.']),
          de: makeTranslation('de', ['Im Set ersetzen wir den Kettenfänger.'])
        },
        renders: [
          { key: 'nl-shorts-9x16', lang: 'nl', status: 'READY', file: 'x', input_hash: 'c' },
          { key: 'de-shorts-9x16', lang: 'de', status: 'READY', file: 'x', input_hash: 'd' }
        ]
      }
    ]
  };
  project.renders = [
    { key: 'nl-shorts-9x16', lang: 'nl', format: 'shorts-9x16', status: 'READY', file: 'x', input_hash: 'p1' },
    { key: 'de-shorts-9x16', lang: 'de', format: 'shorts-9x16', status: 'READY', file: 'x', input_hash: 'p2' }
  ];
  project.publication_readiness = computePublicationReadiness(project);
  return project;
}

test('titles: natural NL/DE full titles use content signals and never cut off with an ellipsis', () => {
  const project = practiceProject();
  const nl = naturalProjectTitle(project, 'nl');
  const de = naturalProjectTitle(project, 'de');
  assert.match(nl, /STIHL MS 500i/);
  assert.match(nl, /groot onderhoud/);
  assert.match(nl, /koppeling|brandstoffilter|kettingvanger|trillingen/);
  assert.match(de, /STIHL MS 500i/);
  assert.match(de, /Großwartung|Kupplung|Kraftstofffilter/);
  assert.ok(nl.length <= 80 && de.length <= 80);
  assert.ok(!nl.includes('…') && !de.includes('…'));
  // Not a literal translation of the source title.
  assert.notEqual(nl, 'Stihl MS500i groot onderhoud - praktijktest');
  // Manual titles are preserved.
  const manual = structuredClone(project);
  manual.title_meta = { nl: { source: 'manual' }, de: { source: 'manual' } };
  manual.titles = { nl: 'Mijn eigen titel', de: 'Mein eigener Titel' };
  assert.equal(naturalProjectTitle(manual, 'nl'), 'Mijn eigen titel');
  assert.equal(naturalProjectTitle(manual, 'de'), 'Mein eigener Titel');
});

test('titles: Short titles are natural per channel language, within 100 characters and use the own channel profile', () => {
  const project = practiceProject();
  for (const short of project.shorts.items) {
    const nl = buildShortLocalization(short, project, 'nl', { channel: getChannelProfile('nl') });
    const de = buildShortLocalization(short, project, 'de', { channel: getChannelProfile('de') });
    for (const [lang, loc] of [['nl', nl], ['de', de]]) {
      assert.ok(loc.title.length <= 100, `${loc.title} is too long`);
      assert.ok(!loc.title.includes('…'), `ellipsis in title: ${loc.title}`);
      assert.ok(loc.title.endsWith(lang === 'nl' ? '| STIHLDecoder.nl' : '| STIHLDecoder.nl/de/'));
      assert.ok(loc.thumbnail_headline.length <= 46);
      assert.ok(!loc.thumbnail_headline.includes('…'));
      assert.notEqual(loc.title, loc.source_title);
      assert.equal(loc.needs_review, false);
    }
    assert.notEqual(nl.title, de.title);
    assert.match(nl.thumbnail_kicker, /STIHL-uitleg/);
    assert.match(de.thumbnail_kicker, /STIHL-Anleitung/);
    assert.match(de.thumbnail_kicker, /MS 500i/);
  }
  // Title content is based on the window itself: the chain catch Short mentions it.
  const short2 = buildShortLocalization(project.shorts.items[1], project, 'nl', { channel: getChannelProfile('nl') });
  assert.match(short2.title, /Kettingvanger/i);
});

test('titles: fallback without recognised content is still complete and has no ellipsis', () => {
  const project = {
    id: 'fallback', title: 'Onbenoemde praktijktest - lang onderwerp zonder bekende onderdelen en zonder model',
    title_meta: {}, titles: {}, analysis: { status: 'ANALYZED', steps: [{ start: 0, end: 10, text: 'Something completely different.' }], transcript: [] }
  };
  const nl = naturalProjectTitle(project, 'nl');
  const de = naturalProjectTitle(project, 'de');
  assert.ok(nl.length > 0 && nl.length <= 80 && !nl.includes('…'));
  assert.ok(de.length > 0 && de.length <= 80 && !de.includes('…'));
});

test('GSC: relevant existing queries are selected; unrelated model queries are rejected', () => {
  const matching = {
    id: 'gsc-bg86', title: 'STIHL BG 86 blaasapparaat',
    analysis: { status: 'ANALYZED', steps: [{ text: 'Clean the air filter of the STIHL BG 86 blower and check the carburetor.' }], transcript: [] }
  };
  const result = selectGscKeywords(matching);
  assert.equal(result.available, true);
  assert.ok(result.source.startsWith('data/gsc/gsc_export_'));
  assert.ok(result.matched.some((row) => /bg\s?86/i.test(row.query)), JSON.stringify(result.matched));
  for (const row of result.matched) {
    if (/\bbr\s?500\b/i.test(row.query)) assert.fail('unrelated BR 500 query must not match BG 86 content');
  }
  const ms500 = {
    id: 'gsc-ms500', title: 'STIHL MS500i onderhoud',
    analysis: { status: 'ANALYZED', steps: [{ text: 'Service the MS 500i fuel filter.' }], transcript: [] }
  };
  const msResult = selectGscKeywords(ms500);
  assert.ok(!msResult.matched.some((row) => /\bbr\s?500\b/i.test(row.query)), 'BR 500 is a different machine');
});

test('translation edits: approval recomputes quality and only invalidates the changed language/Short', () => {
  const project = practiceProject();
  const renderDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-edit-renders-'));
  for (const render of project.renders) {
    render.file = path.join(renderDir, `${render.key}.mp4`);
    fs.writeFileSync(render.file, 'video');
  }
  for (const short of project.shorts.items) {
    for (const render of short.renders) {
      render.file = path.join(renderDir, `${render.key}-short-${short.index}.mp4`);
      fs.writeFileSync(render.file, 'video');
    }
  }
  // Mark one STEP in NL (inside Short 2) and one subtitle outside all Shorts in DE as unreliable.
  project.translations.nl.steps[4].uncertain = true;
  project.translations.nl.steps[4].reliable = false;
  project.translations.nl.uncertain = [{ type: 'TRANSLATION_UNCERTAIN', start: 180, end: 220, issues: [{ type: 'SOURCE_LANGUAGE_LEFTOVER' }] }];
  project.translations.nl.quality = { reliable: false, total: 5, unreliable: 1, issues: [{ type: 'SOURCE_LANGUAGE_LEFTOVER', start: 180, end: 220 }], provider: 'local-ai' };
  project.shorts.items[1].translations.nl.steps[0].uncertain = true;
  project.shorts.items[1].translations.nl.steps[0].reliable = false;
  project.shorts.items[1].translations.nl.uncertain = [{ type: 'TRANSLATION_UNCERTAIN', start: 180, end: 220 }];
  project.shorts.items[1].translations.nl.quality.reliable = false;
  assert.equal(computePublicationReadiness(project).publication_ready, false);

  const edited = applyTranslationEdits(project, {
    nl: { units: [{ start: 180, end: 220, text: 'In de set vervangen we ook de kettingvanger.' }] }
  });
  assert.equal(edited.project.translations.nl.quality.reliable, true);
  assert.equal(edited.project.translations.nl.quality.unreliable, 0);
  assert.equal(edited.project.translations.nl.steps[4].manually_edited, true);
  assert.equal(edited.project.translations.nl.steps[4].text, 'In de set vervangen we ook de kettingvanger.');
  assert.deepEqual(edited.changed.langs, ['nl']);
  // NL full render and NL Short 2 render are invalidated; DE and Short 1 stay reusable.
  assert.deepEqual(edited.invalidated.project_renders, ['nl-shorts-9x16']);
  assert.deepEqual(edited.invalidated.short_renders, ['short-2:nl-shorts-9x16']);
  assert.deepEqual(edited.project.shorts.items[1].renders.map((r) => r.lang), ['de']);
  assert.deepEqual(edited.project.shorts.items[0].renders.map((r) => r.lang), ['nl', 'de']);
  assert.ok(edited.project.renders.some((r) => r.lang === 'de'));
  assert.ok(edited.project.shorts.items[1].renders.every((r) => fs.existsSync(r.file)));
  assert.equal(edited.project.shorts.items[1].localization.nl.needs_review, false);
  assert.equal(edited.project.shorts.items[1].translations.nl.quality.reliable, true);
  const readiness = computePublicationReadiness(edited.project);
  assert.equal(readiness.publication_ready, true, JSON.stringify(readiness.blockers));

  // Editing DE only leaves the NL render and Short renders alone.
  const deEdit = applyTranslationEdits(project, {
    de: { steps: [{ number: 1, text: 'Wir haben eine 500 für eine große Wartung.' }] }
  });
  assert.deepEqual(deEdit.changed.langs, ['de']);
  assert.deepEqual(deEdit.invalidated.project_renders, ['de-shorts-9x16']);
  assert.deepEqual(deEdit.invalidated.short_renders, []);
  assert.deepEqual(deEdit.project.shorts.items[0].renders.map((r) => r.lang), ['nl', 'de']);
  fs.rmSync(renderDir, { recursive: true, force: true });
});

test('voice: narration cleanup removes filler and repeats, keeps decimals and adds punctuation', () => {
  const cleaned = cleanNarrationText("Stap 20: Oké, we zijn oké, we zijn oké, we zijn oké, pump it to 1,5 bar, daar gaan we.");
  assert.ok(!/ok(?:é|e),? we zijn ok(?:é|e)/i.test(cleaned.replace(/^Oké,\s*/i, '')), cleaned);
  assert.ok(cleaned.includes('1,5 bar'), cleaned);
  assert.ok(cleaned.endsWith('.'), cleaned);
  assert.equal(cleanNarrationText('Alright, replace the chain catch. There we go, we\'re good, we\'re good.'), 'Replace the chain catch.');
});

test('audio: loudness checker validates integrated loudness and true peak', () => {
  assert.equal(loudnessOk({ measured: true, integrated_lufs: -16.2, true_peak_db: -2.1 }), true);
  assert.equal(loudnessOk({ measured: true, integrated_lufs: -24.5, true_peak_db: -3.0 }), false);
  assert.equal(loudnessOk({ measured: true, integrated_lufs: -15.8, true_peak_db: 0.4 }), false);
  assert.equal(loudnessOk({ measured: false }), false);
});

test('previews: every READY video gets a playable preview with thumbnail, title, description and copy data', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-preview-test-'));
  const projectDir = path.join(dir, 'projects', 'preview-test');
  fs.mkdirSync(path.join(projectDir, 'shorts', 'short-1', 'render'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'shorts', 'short-1', 'thumbnails'), { recursive: true });
  const videoFile = path.join(projectDir, 'shorts', 'short-1', 'render', 'nl_shorts-9x16.mp4');
  const deVideoFile = path.join(projectDir, 'shorts', 'short-1', 'render', 'de_shorts-9x16.mp4');
  const thumbFile = path.join(projectDir, 'shorts', 'short-1', 'thumbnails', 'vertical_nl_1080x1920.jpg');
  fs.writeFileSync(videoFile, 'video');
  fs.writeFileSync(deVideoFile, 'video');
  fs.writeFileSync(thumbFile, 'jpg');
  const project = practiceProject();
  project.id = 'preview-test';
  project.shorts.items[0].renders[0].file = videoFile;
  project.shorts.items[0].renders[1].file = deVideoFile;
  project.shorts.items[0].thumbnails = { nl: { file: thumbFile } };
  const previews = buildProjectPreviews(project, { titles: { nl: { youtube: 'X' } }, locales: { nl: { title: 'Titel NL', description: 'Beschrijving NL' } }, hashtags: { nl: ['#STIHL'] } });
  const short1 = previews.find((p) => p.id === 'short-1-nl');
  assert.ok(short1, JSON.stringify(previews.map((p) => p.id)));
  assert.equal(short1.video, 'shorts/short-1/render/nl_shorts-9x16.mp4');
  assert.equal(short1.thumbnail, 'shorts/short-1/thumbnails/vertical_nl_1080x1920.jpg');
  assert.equal(short1.channel.id, 'nl');
  assert.ok(short1.title.length > 0);
  assert.ok(short1.description.length > 0);
  assert.ok(Array.isArray(short1.hashtags));
  const deShort = previews.find((p) => p.id === 'short-1-de');
  assert.ok(deShort);
  assert.equal(deShort.channel.id, 'de');
  assert.equal(deShort.thumbnail, null);
  fs.rmSync(dir, { recursive: true, force: true });
});
