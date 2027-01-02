/**
 * Focused unit tests for the translation module (no downloaded model needed).
 * Run with: node --test video-studio/tests/translation.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VIDEO_STUDIO_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-translation-test-'));

const {
  protectTokens, restoreTokens, validateTranslation, localAiRoute, isLocalAiPair,
  translateBatch, translateUnit, translateProject
} = await import('../lib/translate.mjs');
const { loadSettings } = await import('../lib/settings.mjs');

const FAKE_NL = {
  'Check and clean the air filter.': 'Controleer en reinig het luchtfilter.',
  'Warning: wear protective gloves.': 'Waarschuwing: draag beschermende handschoenen.'
};

test('translation: tokens and OEM part numbers are protected and restored verbatim', () => {
  const { text, tokens } = protectTokens('Vervang onderdeel 0000 120 1653 op de STIHL MS 261.');
  assert.ok(text.includes('⟦0⟧'));
  assert.ok(!text.includes('0000 120 1653'));
  const restored = restoreTokens(text, tokens);
  assert.ok(restored.includes('0000 120 1653'));
  assert.ok(restored.includes('STIHL MS 261'));
});

test('translation: validation rejects leftover source language, lost tokens and invented model numbers', () => {
  const leftover = validateTranslation('Check and clean the air filter now.', 'Check and clean the air filter now.', 'en', 'nl');
  assert.equal(leftover.reliable, false);
  assert.ok(leftover.issues.some((i) => i.type === 'NOT_TRANSLATED'));
  const mixed = validateTranslation('Clean the air filter and check the spark plug.', 'Reinig het luchtfilter en check the spark plug for the engine.', 'en', 'nl');
  assert.ok(mixed.issues.length > 0);
  const lost = validateTranslation('Tighten to 25 mm and check part 0000 120 1653.', 'Draai vast en controleer het onderdeel.', 'en', 'nl');
  assert.ok(lost.issues.some((i) => i.type === 'TOKEN_LOST'));
  const invented = validateTranslation('Clean the air filter for the saw.', 'Reinig het luchtfilter voor de FS120 FS250 maaier.', 'en', 'nl');
  assert.ok(invented.issues.some((i) => i.type === 'HALLUCINATED_TOKEN'));
  const good = validateTranslation('Check and clean the air filter.', 'Controleer en reinig het luchtfilter.', 'en', 'nl');
  assert.equal(good.reliable, true, JSON.stringify(good.issues));
});

test('translation: glossary never injects catalog product titles and never claims publication quality', async () => {
  const settings = { ...loadSettings(), translationProvider: 'glossary' };
  const cache = new Map();
  const result = await translateUnit("I've got an air filter upgrade that I'm going to add to it.", 'en', 'de', { settings, cache });
  assert.ok(!/FS120|FS250|FS300/.test(result.text), result.text);
  assert.equal(result.reliable, false);
  assert.ok(result.issues.some((i) => i.type === 'NON_AI_PROVIDER'));
  // Curated terminology still translates NL -> EN / DE as before.
  const en = await translateUnit('Luchtfilter controleren en reinigen STIHL MS 261', 'nl', 'en', { settings, cache });
  assert.equal(en.text, 'Check and clean the air filter STIHL MS 261');
  const de = await translateUnit('Luchtfilter controleren en reinigen STIHL MS 261', 'nl', 'de', { settings, cache });
  assert.equal(de.text, 'Luftfilter prüfen und reinigen STIHL MS 261');
});

test('translation: local AI batch translates once through the runner and stores validated results', async () => {
  const settings = { ...loadSettings(), translationProvider: 'local-ai' };
  const calls = [];
  const runner = async ({ sourceLang, targetLang, texts }) => {
    calls.push({ sourceLang, targetLang, count: texts.length });
    return texts.map((t) => FAKE_NL[t] || t);
  };
  const cache = new Map();
  const results = await translateBatch(['Check and clean the air filter.', 'Warning: wear protective gloves.'], 'en', 'nl', { settings, cache, runner });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].count, 2);
  assert.equal(results[0].method, 'LOCAL_AI');
  assert.equal(results[0].reliable, true);
  assert.equal(results[0].text, 'Controleer en reinig het luchtfilter.');
  assert.ok(results[0].model.startsWith('opus-mt-en-nl'));
  // Second call comes from the cache and does not start the model again.
  const again = await translateBatch(['Check and clean the air filter.'], 'en', 'nl', { settings, cache, runner });
  assert.equal(calls.length, 1);
  assert.equal(again[0].text, 'Controleer en reinig het luchtfilter.');
});

test('translation: local AI marks untranslated output as unreliable with concrete issues', async () => {
  const settings = { ...loadSettings(), translationProvider: 'local-ai' };
  const runner = async ({ texts }) => texts.map((t) => t);
  const [result] = await translateBatch(['These are broken little ears off the clutch.'], 'en', 'nl', { settings, cache: new Map(), runner });
  assert.equal(result.reliable, false);
  assert.equal(result.uncertain, true);
  assert.ok(result.issues.some((i) => i.type === 'SOURCE_LANGUAGE_LEFTOVER' || i.type === 'NOT_TRANSLATED'));
});

test('translation: glossary cache entries are never reused for local-ai output', async () => {
  const text = 'Clean the air filter and check the spark plug.';
  const glossary = await translateUnit(text, 'en', 'nl', { settings: { ...loadSettings(), translationProvider: 'glossary' }, cache: new Map() });
  assert.notEqual(glossary.method, 'LOCAL_AI');
  const settings = { ...loadSettings(), translationProvider: 'local-ai' };
  const runner = async ({ texts }) => texts.map(() => 'Reinig het luchtfilter en controleer de bougie.');
  const [neural] = await translateBatch([text], 'en', 'nl', { settings, cache: new Map(), runner });
  assert.equal(neural.method, 'LOCAL_AI');
  assert.equal(neural.text, 'Reinig het luchtfilter en controleer de bougie.');
  assert.equal(neural.reliable, true);
});

test('translation: pivot route NL -> DE runs through English and missing models give an install hint', async () => {
  assert.deepEqual(localAiRoute('nl', 'de'), [['nl', 'en'], ['en', 'de']]);
  assert.equal(isLocalAiPair('en', 'nl'), true);
  assert.equal(isLocalAiPair('en', 'de'), true);
  const settings = { ...loadSettings(), translationProvider: 'local-ai' };
  const stages = [];
  const runner = async ({ sourceLang, targetLang, texts }) => {
    stages.push(`${sourceLang}-${targetLang}`);
    if (sourceLang === 'nl') return texts.map(() => 'Clean the air filter.');
    return texts.map(() => 'Reinige den Luftfilter.');
  };
  const [pivoted] = await translateBatch(['Reinig het luchtfilter.'], 'nl', 'de', { settings, cache: new Map(), runner });
  assert.deepEqual(stages, ['nl-en', 'en-de']);
  assert.equal(pivoted.text, 'Reinige den Luftfilter.');
  assert.equal(pivoted.model, 'opus-mt-nl-en+en-de');
  await assert.rejects(
    () => translateWithLocalAiMissing('en', 'nl'),
    /prepare-translation-models/
  );
});

async function translateWithLocalAiMissing(sourceLang, targetLang) {
  // No runner: requires an installed model. The temporary test data dir has none.
  const settings = { ...loadSettings(), translationProvider: 'local-ai' };
  const { translateWithLocalAi } = await import('../lib/translate.mjs');
  return translateWithLocalAi(['Check the air filter.'], sourceLang, targetLang, { settings });
}

test('translation: translateProject records provider, model and publication-reliability quality', async () => {
  const project = {
    id: 'test-project',
    title: 'Luchtfilter controleren',
    options: { languages: ['nl'], voice: { mode: 'none' } },
    analysis: {
      status: 'ANALYZED',
      language_detected: 'en',
      steps: [{ number: 1, start: 0, end: 5, text: 'Check and clean the air filter.' }],
      transcript: [{ start: 0, end: 5, text: 'Check and clean the air filter.' }],
      warnings: [],
      uncertainties: []
    }
  };
  const runner = async ({ texts }) => texts.map((t) => FAKE_NL[t] || t);
  const result = await translateProject(project, { runner });
  assert.equal(result.errors.length, 0);
  const nl = result.translations.nl;
  assert.equal(nl.provider, 'local-ai');
  assert.ok(nl.model.startsWith('opus-mt-'));
  assert.equal(nl.quality.reliable, true);
  assert.equal(nl.quality.total, 2); // one step + one subtitle unit
  assert.equal(nl.quality.unreliable, 0);
  assert.equal(nl.steps[0].text, 'Controleer en reinig het luchtfilter.');
  assert.equal(nl.subtitles[0].text, 'Controleer en reinig het luchtfilter.');
  // Unreliable model output blocks publication quality (fresh text, so no cache hit).
  const badRunner = async ({ texts }) => texts.map((t) => t);
  const badProject = {
    ...project,
    analysis: {
      ...project.analysis,
      steps: [{ number: 1, start: 0, end: 5, text: 'Replace the spark plug.' }],
      transcript: [{ start: 0, end: 5, text: 'Replace the spark plug.' }]
    }
  };
  const bad = await translateProject(badProject, { runner: badRunner });
  assert.equal(bad.translations.nl.quality.reliable, false);
  assert.ok(bad.translations.nl.quality.unreliable >= 1);
});
