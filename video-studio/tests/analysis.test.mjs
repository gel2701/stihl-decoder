/**
 * Focused tests for intelligent transcript step bundling and Shorts planning.
 * Run with: node --test video-studio/tests/analysis.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VIDEO_STUDIO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-analysis-test-'));

const {
  groupTranscriptIntoSteps,
  conciseStepTitle,
  TRANSCRIPT_STEP_DEFAULTS
} = await import('../lib/analysis.mjs');
const { classifyVideo, planShorts, buildShortLocalization, scoreStepForShort } = await import('../lib/shorts.mjs');

/* --------------------------- Practice-like fixture -------------------------- */

const PARAGRAPHS = [
  "Got us a 500 out here on the bench, it came in with a vibration complaint and just needs a good service.",
  "First we are going to disassemble the saw, clean it and check the clutch and the drum.",
  "I noticed three broken metal ears on the clutch that keep the drum straight and stop it from wobbling.",
  "Warning: always wear protective gloves and safety glasses when you work on the clutch.",
  "This piece is broken so we are going to have to replace the clutch and the drum.",
  "It is extremely dirty, so I am going to soak the parts and blow all the fuel lines out with air.",
  "We need to replace the fuel filter and the tank vent because the foam filter came out.",
  "Next we will test the injection module and the fuel pump with the pressure gauge.",
  "Remove the pickup body, plug the pressure tester into it and pump it up to 10 psi.",
  "It should hold 10 psi and it should not drop all the way to zero.",
  "The metering diaphragm should hold pressure, so connect the hose to the vent nipple.",
  "We will pressurize the system to 8 bar and watch the gauge while I test the injector.",
  "Now we can replace the bearing and the chain catch, they come in a service kit.",
  "Make sure the knot sits down flush so it does not touch the wire inside the tank.",
  "Now let's fit the max flow air filter with the cage and the foam element.",
  "We have to trim these little tabs down so the new cover fits on the 500i.",
  "Alright, that looks great, we are good to go and we will test the saw outside.",
  "Thanks for watching, like and subscribe and let me know what you think.",
  "Now I am going to remove the air filter cover and take out the old foam element.",
  "Check the intake screen inside the housing and make sure there is no sawdust left.",
  "Install the new air filter kit, tighten the cover screws and check that it sits flush.",
  "Start the saw and let it idle for a minute, then rev it up and listen to the engine.",
  "If the engine still vibrates, stop the saw, remove the clutch cover and inspect the bearing again.",
  "Torque the guide bar nuts and check the chain tension before you start cutting wood.",
  "Always check the spark plug gap and replace the spark plug if the electrode is worn.",
  "Drain the old fuel from the tank and flush the carburetor with fresh fuel before testing.",
  "Measure the compression with the gauge and write the reading down for the customer.",
  "Thanks for watching, please like and subscribe and leave a comment if you have questions."
];

function buildPracticeTranscript({ targetSegments = 83 } = {}) {
  const words = PARAGRAPHS.join(' ').split(/\s+/);
  const base = Math.floor(words.length / targetSegments);
  const extra = words.length % targetSegments;
  const chunks = [];
  let pos = 0;
  for (let i = 0; i < targetSegments; i += 1) {
    const size = base + (i < extra ? 1 : 0);
    chunks.push(words.slice(pos, pos + size).join(' '));
    pos += size;
  }
  let t = 0;
  return chunks.map((text, idx) => {
    if (idx > 0 && idx % 14 === 0) t += 1.5;
    const wordsInChunk = text.split(/\s+/).length;
    const duration = Math.round((wordsInChunk * 0.72 + 0.35) * 100) / 100;
    const start = Math.round(t * 100) / 100;
    const end = Math.round((start + duration) * 100) / 100;
    t = end;
    return { start, end, text, confidence: 90, uncertain: false };
  });
}

function longVerticalProject() {
  const specs = [
    [0, 44, 'Got us a 500 out here on the bench, it came in with a vibration complaint.', 0],
    [44, 86, 'First we are going to disassemble the saw, clean it and check the clutch and the drum.', 1],
    [86, 130, 'I noticed three broken metal ears on the clutch that keep the drum straight.', 2],
    [130, 172, 'Warning: always wear protective gloves and safety glasses when you work on the clutch.', 3],
    [172, 214, 'This piece is broken so we are going to have to replace the clutch and the drum.', 4],
    [214, 258, 'It is extremely dirty, so I am going to soak the parts and blow the fuel lines out.', 5],
    [258, 300, 'We need to replace the fuel filter and the tank vent because the foam filter came out.', 6],
    [300, 344, 'Next we will test the injection module and the fuel pump with the pressure gauge.', 7],
    [344, 388, 'Remove the pickup body, plug the pressure tester into it and pump it to 10 psi.', 8],
    [388, 430, 'It should hold 10 psi and should not drop all the way to zero.', 9],
    [430, 474, 'The metering diaphragm should hold pressure, so connect the hose to the vent nipple.', 10],
    [474, 516, 'We will pressurize the system to 8 bar and watch the gauge while I test the injector.', 11],
    [516, 560, 'Now we can replace the bearing and the chain catch, they come in a service kit.', 12],
    [560, 604, 'Make sure the knot sits down flush so it does not touch the wire inside the tank.', 13],
    [604, 648, 'Now lets fit the max flow air filter with the cage and the foam element.', 14],
    [648, 692, 'We have to trim these little tabs down so the new cover fits on the 500i.', 15],
    [692, 736, 'Check the intake screen inside the housing and make sure there is no sawdust left.', 16],
    [736, 780, 'Install the new air filter kit, tighten the cover screws and check that it fits flush.', 17],
    [780, 824, 'Start the saw and let it idle, then rev it up and listen to the engine.', 18],
    [824, 863.36, 'Thanks for watching, like and subscribe and let me know what you think.', 19]
  ];
  const steps = specs.map(([start, end, text]) => {
    const words = text.split(/\s+/);
    return {
      number: 0,
      start, end,
      title: words.slice(0, 9).join(' ').replace(/[.,]$/, ''),
      text,
      source: 'transcript',
      confidence: 90,
      uncertain: false
    };
  }).map((s, idx) => ({ ...s, number: idx + 1 }));
  const warning = specs[3];
  return {
    title: 'STIHL MS 500i service',
    source: { probe: { width: 480, height: 854, duration: 863.36 } },
    options: { languages: ['nl', 'de'] },
    translations: {},
    analysis: {
      status: 'ANALYZED',
      duration: 863.36,
      language_detected: 'en',
      transcript: steps.map((s) => ({ start: s.start, end: s.end, text: s.text, confidence: 90, uncertain: false })),
      steps,
      warnings: [{ text: warning[2], start: warning[0], end: warning[1], source: 'transcript' }],
      parts: [], oem_numbers: [], tools: [], models: []
    }
  };
}

function practiceProject(overrides = {}) {
  const transcript = overrides.transcript || buildPracticeTranscript();
  const duration = transcript[transcript.length - 1].end;
  const steps = groupTranscriptIntoSteps(transcript, { totalDuration: duration });
  const warning = transcript.find((s) => /Warning:/i.test(s.text));
  return {
    title: 'STIHL MS 500i service',
    source: { probe: { width: 480, height: 854, duration } },
    options: { languages: ['nl', 'de'] },
    translations: {},
    analysis: {
      status: 'ANALYZED',
      duration,
      language_detected: 'en',
      transcript,
      steps,
      warnings: warning ? [{ text: warning.text, start: warning.start, end: warning.end, source: 'transcript' }] : [],
      parts: [], oem_numbers: [], tools: [], models: []
    },
    ...overrides
  };
}

/* ------------------------------ Step bundling ------------------------------- */

test('analysis: transcript fragments are bundled into coherent steps, not one step per fragment', () => {
  const transcript = buildPracticeTranscript();
  assert.equal(transcript.length, 83);
  assert.ok(transcript[transcript.length - 1].end > 180, 'fixture is a realistic workshop transcript');
  const duration = transcript[transcript.length - 1].end;
  const steps = groupTranscriptIntoSteps(transcript, { totalDuration: duration });
  assert.ok(steps.length >= 10 && steps.length <= 30, `expected 10-30 steps, got ${steps.length}`);
  assert.ok(steps.length < 83);
  // Every spoken word is preserved, in order.
  const inWords = transcript.map((s) => s.text).join(' ').split(/\s+/);
  const outWords = steps.map((s) => s.text).join(' ').split(/\s+/);
  assert.deepEqual(outWords, inWords);
  // Schema and limits.
  steps.forEach((step, idx) => {
    assert.equal(step.number, idx + 1);
    assert.equal(step.source, 'transcript');
    assert.ok(step.end >= step.start);
    assert.ok(step.end - step.start <= TRANSCRIPT_STEP_DEFAULTS.hardMaxDurationSeconds + 0.05, `step ${step.number} too long: ${step.end - step.start}`);
    assert.ok(step.text.length <= TRANSCRIPT_STEP_DEFAULTS.hardMaxChars + 20, `step ${step.number} too many chars: ${step.text.length}`);
    assert.ok(step.title.length > 0 && step.title.length <= 80, `title too long: ${step.title}`);
    assert.equal(typeof step.uncertain, 'boolean');
    if (idx > 0) assert.ok(step.start >= steps[idx - 1].end - 0.011, 'steps must not overlap');
  });
  // Deterministic.
  assert.deepEqual(groupTranscriptIntoSteps(transcript, { totalDuration: duration }), steps);
  // Technical details and safety warning preserved verbatim.
  const fullText = steps.map((s) => s.text).join(' ');
  assert.ok(fullText.includes('Warning: always wear protective gloves and safety glasses'));
  assert.ok(fullText.includes('10 psi'));
  assert.ok(fullText.includes('500'));
  // The warning lives completely inside a single step and gets a clean title.
  const warningStep = steps.find((s) => s.text.includes('Warning: always wear protective gloves'));
  assert.ok(warningStep);
  assert.ok(!warningStep.text.includes('This piece is broken'), 'warning sentence should not be glued mid-way to the next sentence');
});

test('analysis: a long pause starts a new step and no tiny fragment stays alone', () => {
  const segments = [
    { start: 0, end: 6, text: 'Check the air filter and clean the housing.', confidence: 90 },
    { start: 20, end: 26, text: 'Replace the spark plug and tighten it gently.', confidence: 90 },
    { start: 26.2, end: 26.8, text: 'Yes.', confidence: 80 }
  ];
  const steps = groupTranscriptIntoSteps(segments);
  assert.ok(steps.length >= 2);
  assert.ok(steps[0].end <= 6.01);
  assert.ok(steps[1].start >= 20);
  // The tiny "Yes." fragment is not left as its own step.
  assert.ok(steps.every((s) => s.end - s.start >= 3 || s.text.length >= 20));
});

test('analysis: edge cases (empty, single, very long segment) are handled safely', () => {
  assert.deepEqual(groupTranscriptIntoSteps([]), []);
  assert.deepEqual(groupTranscriptIntoSteps([{ start: 1, end: 3, text: 'Check the chain.' }]).map((s) => s.title), ['Check the chain']);
  const long = { start: 0, end: 70, text: `${'Replace the clutch drum and check the bearing. '.repeat(12)}`.trim() };
  const steps = groupTranscriptIntoSteps([long]);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].text, long.text);
  assert.equal(conciseStepTitle('Stap 2: Motor afzetten en laten koelen. Daarna de bougie controleren.'), 'Motor afzetten en laten koelen');
  assert.ok(conciseStepTitle(', full of the max flow filter we got to trim these tabs.').startsWith('Full of'));
});

/* --------------------------------- Shorts ---------------------------------- */

test('shorts: video classification separates Shorts from long vertical videos', () => {
  assert.equal(classifyVideo({ source: { probe: { width: 480, height: 854, duration: 863.36 } } }), 'vertical-long');
  assert.equal(classifyVideo({ source: { probe: { width: 1080, height: 1920, duration: 60 } } }), 'short');
  assert.equal(classifyVideo({ source: { probe: { width: 1920, height: 1080, duration: 600 } } }), 'landscape-long');
  assert.equal(classifyVideo({ source: { probe: { width: 1920, height: 1080, duration: 60 } } }), 'clip');
  assert.equal(classifyVideo({}), 'clip');
});

test('shorts: a long vertical practice video yields multiple standalone Shorts within 180 s', () => {
  const project = longVerticalProject();
  assert.equal(project.analysis.steps.length, 20);
  const shorts = planShorts(project);
  assert.ok(shorts.length >= 2 && shorts.length <= 4, `expected 2-4 shorts, got ${shorts.length}`);
  const stepStarts = new Set(project.analysis.steps.map((s) => s.start));
  const stepEnds = new Set(project.analysis.steps.map((s) => s.end));
  shorts.forEach((short, idx) => {
    assert.equal(short.index, idx + 1);
    assert.ok(short.total_duration <= 180.001, `short ${short.index} exceeds 180 s: ${short.total_duration}`);
    assert.equal(short.content_duration, Math.round((short.end - short.start) * 100) / 100);
    assert.equal(short.total_duration, Math.round((short.content_duration + 7) * 100) / 100);
    assert.ok(stepStarts.has(short.start), `short ${short.index} must start at a step boundary`);
    assert.ok(stepEnds.has(short.end) || short.end === Math.round((short.start + 173) * 100) / 100);
    assert.ok(short.steps.length >= 1);
    assert.ok(short.title_source.length > 0 && short.title_source.length <= 90);
    assert.ok(Array.isArray(short.reasons));
    assert.ok(short.reasons.includes('technische handelingen'));
    assert.ok(short.step_numbers.length === short.steps.length);
    if (idx > 0) assert.ok(short.start >= shorts[idx - 1].end - 0.011, 'shorts must not overlap');
  });
  // Warnings inside a window stay attached to that Short; none is invented.
  for (const short of shorts) {
    for (const w of short.warnings) {
      assert.ok(project.analysis.warnings.some((src) => src.text === w.text));
      assert.ok(w.start >= short.start - 0.01 && w.end <= short.end + 0.01);
    }
  }
  // Deterministic.
  assert.deepEqual(planShorts(project), shorts);
  // A smaller Shorts limit is respected as well.
  const smaller = planShorts(project, { maxSeconds: 100 });
  assert.ok(smaller.length >= 1);
  assert.ok(smaller.every((s) => s.total_duration <= 100.001));
});

test('shorts: only long vertical videos produce Shorts; warnings are kept in the window', () => {
  assert.deepEqual(planShorts({ source: { probe: { width: 1080, height: 1920, duration: 60 } }, analysis: { duration: 60, steps: [{ number: 1, start: 0, end: 60, text: 'x' }] } }), []);
  assert.deepEqual(planShorts({ source: { probe: { width: 1920, height: 1080, duration: 600 } }, analysis: { duration: 600, steps: [] } }), []);
  assert.deepEqual(planShorts({ source: { probe: { width: 480, height: 854, duration: 600 } }, analysis: { duration: 600, steps: [] } }), []);

  const steps = [
    { number: 1, start: 0, end: 40, title: 'Clean and inspect the clutch', text: 'Clean the clutch and inspect the drum carefully.' },
    { number: 2, start: 40, end: 90, title: 'Warning: wear protective gloves', text: 'Warning: always wear protective gloves and safety glasses when you replace the clutch.' },
    { number: 3, start: 90, end: 140, title: 'Replace the bearing', text: 'Replace the bearing and the chain catch with the service kit.' },
    { number: 4, start: 140, end: 190, title: 'Thanks for watching', text: 'Thanks for watching, like and subscribe and let me know what you think.' }
  ];
  const project = {
    title: 'STIHL MS 500i clutch',
    source: { probe: { width: 480, height: 854, duration: 190 } },
    analysis: {
      duration: 190,
      language_detected: 'en',
      steps,
      warnings: [{ text: 'Warning: always wear protective gloves and safety glasses when you replace the clutch.', start: 40, end: 90, source: 'transcript' }]
    }
  };
  const shorts = planShorts(project);
  assert.ok(shorts.length >= 1);
  const withWarning = shorts.filter((s) => s.warnings.length > 0);
  assert.ok(withWarning.length >= 1, 'the safety warning must be part of a Short');
  assert.ok(withWarning[0].reasons.includes('veiligheidswaarschuwing'));
  assert.ok(shorts.every((s) => s.total_duration <= 180.001));
  assert.ok(scoreStepForShort(steps[1]).warning === true);
  assert.ok(scoreStepForShort(steps[0]).score > scoreStepForShort(steps[3]).score);
});

/* ---------------------------- Short localization ---------------------------- */

const sampleShort = {
  index: 1,
  start: 40,
  end: 90,
  content_duration: 50,
  total_duration: 57,
  title_source: 'Replace the clutch and the drum',
  primary_step_number: 2,
  models: ['MS 500I'],
  oem_numbers: [],
  keywords: ['replace', 'clutch', 'drum'],
  steps: [
    { number: 1, start: 0, end: 40, title: 'Clean and inspect the clutch', text: 'Clean the clutch and inspect the drum carefully.' },
    { number: 2, start: 40, end: 90, title: 'Replace the clutch and the drum', text: 'This piece is broken so we are going to replace the clutch and the drum.' }
  ],
  warnings: []
};
const channelNl = { name: 'STIHLDecoder.nl', site_label: 'STIHLDecoder.nl', site_url: 'https://www.stihldecoder.nl', brand_suffix: 'STIHLDecoder.nl' };
const channelDe = { name: 'STIHLDecoder.nl/de/', site_label: 'STIHLDecoder.nl/de/', site_url: 'https://www.stihldecoder.nl/de/', brand_suffix: 'STIHLDecoder.nl' };

function localizedProject(translations) {
  return {
    title: 'STIHL MS 500i service',
    analysis: { language_detected: 'en', steps: sampleShort.steps, warnings: [] },
    translations
  };
}

test('shorts: localization uses the existing translation and channel profile', () => {
  const project = localizedProject({
    nl: {
      provider: 'local-ai',
      steps: [
        { number: 1, start: 0, end: 40, title: 'Reinig en controleer de koppeling', text: 'Reinig de koppeling en controleer de trommel aandachtig.', uncertain: false },
        { number: 2, start: 40, end: 90, title: 'Vervang de koppeling en de trommel', text: 'Vervang de koppeling en de trommel.', uncertain: false }
      ],
      subtitles: []
    }
  });
  const loc = buildShortLocalization(sampleShort, project, 'nl', { channel: channelNl });
  assert.equal(loc.needs_review, false);
  // The title is natural and content-based, not a literal step translation.
  assert.ok(loc.title.endsWith('| STIHLDecoder.nl'), loc.title);
  assert.ok(loc.title.length <= 100);
  assert.match(loc.title, /Koppeling|Kupplung/);
  assert.ok(!loc.title.includes('…'));
  assert.ok(loc.description.includes('https://www.stihldecoder.nl'));
  assert.ok(loc.description.includes('Meer informatie en onderdelen:'));
  assert.ok(loc.description.includes('Vervang de koppeling en de trommel.'));
  assert.ok(!loc.description.includes('CONTROLE') && !loc.description.includes('Vertaling controleren'));
  assert.ok(loc.thumbnail_headline.length <= 46);
  assert.match(loc.thumbnail_headline, /Koppeling/i);
  assert.ok(!loc.thumbnail_headline.includes('…'));
  assert.match(loc.thumbnail_kicker, /STIHL-uitleg/);
  assert.match(loc.thumbnail_kicker, /MS 500i/);
  assert.ok(loc.hashtags.includes('#STIHL') && loc.hashtags.includes('#STIHLDecoder') && loc.hashtags.includes('#MS500I'));
  assert.ok(loc.voiceover_text.includes('Vervang de koppeling en de trommel'));
  assert.equal(loc.lang, 'nl');
});

test('shorts: missing or uncertain translation falls back to the source and flags review', () => {
  const missing = buildShortLocalization(sampleShort, localizedProject({}), 'de', { channel: channelDe });
  assert.equal(missing.needs_review, true);
  assert.ok(missing.title.endsWith('| STIHLDecoder.nl'), missing.title);
  assert.ok(missing.title.length <= 100);
  assert.ok(!missing.title.startsWith('Replace the clutch and the drum'));
  assert.match(missing.title, /Kupplung|ersetzen/i);
  assert.ok(missing.description.includes('https://www.stihldecoder.nl/de/'));
  assert.ok(missing.description.includes('Mehr Informationen und Teile:'));
  assert.ok(missing.description.includes('Übersetzung prüfen'));

  const uncertainProject = localizedProject({
    de: {
      provider: 'glossary',
      steps: [
        { number: 1, start: 0, end: 40, title: 'Kupplung reinigen', text: 'Kupplung reinigen und Trommel prüfen.', uncertain: true },
        { number: 2, start: 40, end: 90, title: 'UNSICHERE UEBERSETZUNG', text: 'UNSICHERE UEBERSETZUNG', uncertain: true }
      ],
      subtitles: []
    }
  });
  const uncertain = buildShortLocalization(sampleShort, uncertainProject, 'de', { channel: channelDe });
  assert.equal(uncertain.needs_review, true);
  assert.ok(uncertain.title.endsWith('| STIHLDecoder.nl'), uncertain.title);
  assert.ok(!uncertain.title.includes('UNSICHERE UEBERSETZUNG'));
  assert.ok(!uncertain.description.includes('UNSICHERE UEBERSETZUNG'));
});

test('shorts: localization never invents OEM numbers and keeps title limits', () => {
  const longShort = {
    ...sampleShort,
    title_source: 'This is a very long source title about replacing the clutch, the drum and the bearing on a STIHL MS 500i chainsaw in the workshop',
    steps: [
      { number: 1, start: 0, end: 40, title: 'Controleer onderdeel 0000 120 1653', text: 'Controleer onderdeel 0000 120 1653 en reinig de koppeling.' },
      { number: 2, start: 40, end: 90, title: 'Vervang de koppeling', text: 'Vervang de koppeling en de trommel volgens de handleiding.' }
    ],
    primary_step_number: 1
  };
  const project = localizedProject({
    nl: {
      provider: 'local-ai',
      steps: [
        { number: 1, start: 0, end: 40, title: 'Controleer onderdeel 0000 120 1653', text: 'Controleer onderdeel 0000 120 1653 en reinig de koppeling.', uncertain: false },
        { number: 2, start: 40, end: 90, title: 'Vervang de koppeling', text: 'Vervang de koppeling en de trommel volgens de handleiding.', uncertain: false }
      ],
      subtitles: []
    }
  });
  const loc = buildShortLocalization(longShort, project, 'nl', { channel: channelNl });
  assert.ok(loc.title.length <= 100);
  assert.ok(loc.thumbnail_headline.length <= 46);
  assert.ok(loc.description.length <= 1200);
  const oemRe = /\b\d{4}[\s.\-]?\d{3}[\s.\-]?\d{4}\b/g;
  const sourceOem = new Set(`${longShort.title_source} ${longShort.steps.map((s) => s.text).join(' ')} ${longShort.warnings.map((w) => w.text).join(' ')}`.match(oemRe) || []);
  const outOem = new Set((`${loc.title} ${loc.description}`.match(oemRe) || []));
  for (const num of outOem) assert.ok(sourceOem.has(num), `invented OEM number in output: ${num}`);
  // Same-language projects need no review and do not need a translation.
  const same = buildShortLocalization({ ...sampleShort, steps: [{ number: 1, start: 0, end: 40, title: 'Koppeling controleren', text: 'Koppeling controleren.' }], primary_step_number: 1, title_source: 'Koppeling controleren' },
    { title: 'Test', analysis: { language_detected: 'nl' }, translations: {} }, 'nl', { channel: channelNl });
  assert.equal(same.needs_review, false);
  assert.ok(same.title.startsWith('Koppeling controleren'));
});
