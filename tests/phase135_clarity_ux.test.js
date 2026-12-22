/**
 * Phase 135 — Clarity UX Recovery & Conversion Optimization contract tests.
 *
 * Covers the slides that can be tested without a browser:
 *  - machine passport model picker markup and validation contract,
 *  - explicit homepage search intent + one-request-at-a-time contract,
 *  - German model search normalisation, card semantics and variant honesty,
 *  - German serial decoder manual-model fallback (serial never becomes model),
 *  - Dutch part-number not-found state with preserved query and next steps,
 *  - privacy-safe aggregated UX telemetry (consent-gated, no PII fields).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  renderGermanModelSearchPage,
  renderGermanDecoderPage,
  renderGermanModelPage
} from '../src/components/de/GermanPages.js';
import { renderPartsDiscoveryPageHtml } from '../src/components/PartsDiscoveryPageTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const intentSource = fs.readFileSync(path.join(rootDir, 'src', 'components', 'IntentPageTemplate.js'), 'utf8');
const germanSource = fs.readFileSync(path.join(rootDir, 'src', 'components', 'de', 'GermanPages.js'), 'utf8');
const partsSource = fs.readFileSync(path.join(rootDir, 'src', 'components', 'PartsDiscoveryPageTemplate.js'), 'utf8');
const analyticsSource = fs.readFileSync(path.join(rootDir, 'src', 'components', 'SiteAnalytics.js'), 'utf8');
const stylesSource = fs.readFileSync(path.join(rootDir, 'css', 'styles.css'), 'utf8');

test('Phase 135 machine passport: explicit model result list and inline validation contract', () => {
  assert.ok(intentSource.includes('id="model-search-results"'), 'Search results container must exist');
  assert.ok(intentSource.includes('id="model-selected-indicator"'), 'Selected model must be shown clearly');
  assert.ok(intentSource.includes('id="add-error-model"'), 'Inline error element under the model field must exist');
  assert.ok(intentSource.includes("Selecteer eerst het juiste STIHL-model uit de resultaten."), 'Required clear validation message must be present');
  assert.ok(intentSource.includes("ux_model_missing"), 'Missing-model UX measurement must be wired');
  assert.ok(intentSource.includes("ux_model_selected"), 'Model-selected UX measurement must be wired');
  assert.ok(intentSource.includes("ux_passport_created"), 'Passport-created UX measurement must be wired');
  assert.ok(!intentSource.includes('opt.hidden = !matches'), 'Model options must not be hidden in native selects (unreliable on mobile)');
  assert.ok(intentSource.includes("exactMatches.length === 1"), 'Only one unambiguous exact match may be confirmed directly');
  assert.ok(intentSource.includes("select.value = '';"), 'A new query must clear an earlier selection');
  assert.ok(intentSource.includes("role=\\\"alert\\\"") || intentSource.includes('role="alert"'), 'Inline error must be announced to screen readers');
  assert.ok(intentSource.includes("field.scrollIntoView"), 'Validation must scroll the model field into view');
  assert.ok(intentSource.includes("MODEL_CONFIRMED") && intentSource.includes("MODEL_PAGE_SELECTION"), 'Manual model keeps the user-choice identity status/source');
});

test('Phase 135 homepage: explicit search intent, conflict suggestion and single active request', () => {
  assert.ok(indexHtml.includes('id="search-intent-suggestion"'), 'Switch suggestion element must exist');
  assert.ok(indexHtml.includes('id="search-intent-mode"'), 'Explicit search mode indicator must exist');
  assert.ok(indexHtml.includes('id="search-intent-auto-btn"'), 'User must be able to return to automatic detection');
  assert.ok(indexHtml.includes('let explicitIntent = null;'), 'Explicit intent state must exist');
  assert.ok(indexHtml.includes('function getIntentConflict('), 'Intent conflict detection must exist');
  assert.ok(indexHtml.includes('activeDecodeAbort.abort()'), 'Older request must be aborted when a new search starts');
  assert.ok(indexHtml.includes('signal: decodeController.signal'), 'Fetch must use the abort signal');
  assert.ok(indexHtml.includes('Uw zoekwaarde blijft ingevuld.'), 'Error state must keep and mention the entered value');
  assert.ok(indexHtml.includes('id="warn-part-search-link"'), 'Part-number result must offer a direct next step to the parts search');
  assert.ok(indexHtml.includes('id="warn-part-catalog-note"'), 'Unknown part number must explain what is missing');
  assert.ok(indexHtml.includes("ux_search_result") && indexHtml.includes("ux_search_no_result"), 'Search outcomes must be measured');
  assert.ok(indexHtml.includes("ux_part_navigation"), 'Part navigation must be measured');
  // Explicit intent must not silently flip: a conflict returns before any decode fetch.
  const conflictIndex = indexHtml.indexOf('const conflict = getIntentConflict(explicitIntent, detectSearchIntent(val));');
  const requestIndex = indexHtml.indexOf('const requestId = ++activeDecodeRequestId;');
  assert.ok(conflictIndex > 0 && requestIndex > conflictIndex, 'Conflict check must run before a decode request starts');
});

test('Phase 135 German model search: normalised variants, clear card links and honest variant fallback', () => {
  for (const query of ['MS 260', 'MS260', 'ms 260', 'STIHL MS 260']) {
    const html = renderGermanModelSearchPage(database, { query });
    assert.ok(html.includes('data-de-model-card="ms-260"'), `${query} must find MS 260`);
    assert.ok(!html.includes('data-de-variant-fallback'), `${query} is a direct documented match, not a variant fallback`);
    assert.ok(html.includes('data-de-model-primary-link="true"'), 'Card must expose one primary model link');
    assert.ok(html.includes('href="/de/kettingzagen/ms-260/"'), 'Primary link must lead to the model page');
    assert.ok(html.includes('href="/de/kettingzagen/ms-260/ersatzteile/"'), 'Direct parts link must stay available');
    assert.ok(html.includes('href="/de/stoerungen/?modell=ms-260"'), 'Direct repair aid link must stay available');
    assert.ok(html.includes('class="de-model-card-secondary'), 'Secondary links must use the mobile touch-target class');
  }

  for (const query of ['MS 260 C', 'MS 260/C', 'ms260c']) {
    const html = renderGermanModelSearchPage(database, { query });
    assert.ok(html.includes('data-de-model-card="ms-260"'), `${query} may point to the documented base model`);
    assert.ok(html.includes('data-de-variant-fallback="true"'), `${query} must carry the honest variant notice`);
    assert.ok(html.includes('nicht als geprüft bestätigt'), 'Variant fallback must not claim official verification');
    assert.ok(!html.includes('Offizieller Modellnachweis'), 'Variant fallback must not raise evidence status');
  }

  const multiple = renderGermanModelSearchPage(database, { query: 'MS 26' });
  assert.ok((multiple.match(/data-de-model-card=/g) || []).length >= 2, 'Partial queries may return multiple models');

  const filteredOut = renderGermanModelSearchPage(database, { query: 'MS 260', category: 'bosmaaiers' });
  assert.ok(!filteredOut.includes('data-de-model-card="ms-260"'), 'Category filter must still apply');
  const filteredIn = renderGermanModelSearchPage(database, { query: 'MS260', category: 'kettingzagen' });
  assert.ok(filteredIn.includes('data-de-model-card="ms-260"'), 'Normalised query must work together with category filter');

  const missing = renderGermanModelSearchPage(database, { query: 'ZZZ-UNBEKANNT-9999' });
  assert.ok(missing.includes('Keine Modelle gefunden'));

  assert.ok(germanSource.includes('data-de-back-to-search="true"'), 'Model page must offer a way back to the model search');
  const modelPage = renderGermanModelPage(database.models.find((m) => m.slug === 'ms-260'), database);
  assert.ok(modelPage.includes('data-de-back-to-search="true"'));
  assert.ok(stylesSource.includes('.de-model-card-primary::after'), 'Stretched primary card link must be styled');
  assert.ok(stylesSource.includes('.de-model-card-secondary'), 'Secondary touch targets must be styled');
  assert.ok(stylesSource.includes('min-height: 44px'), 'Secondary touch targets must be at least 44px high');
});

test('Phase 135 German serial decoder: honest fallback lets the user type a model from the type plate', () => {
  const unidentified = '113012345';
  const html = renderGermanDecoderPage(database, { input: unidentified });
  assert.ok(html.includes('data-de-decoder-result="SERIAL_NUMBER"'), 'Serial format result must still render');
  assert.ok(html.includes('Modell nicht bestätigt'), 'Unidentified model must be stated honestly');
  assert.ok(html.includes('data-de-decoder-fallback="manual-model"'), 'Manual model fallback must be shown');
  assert.ok(html.includes('action="/de/modelle/"'), 'Fallback must lead directly to the German model search');
  assert.ok(/<input type="search" name="q" value=""/.test(html), 'Model query input must start empty');
  assert.ok(!/name="q" value="113012345"/.test(html), 'Serial number must never be copied into the model query');
  assert.ok(html.includes('data-de-decoder-model-search-link="true"'), 'Direct link to model search must exist');
  assert.ok(html.includes('nicht als amtlich bestätigt'), 'Manual entry must stay a user claim, not official verification');
  assert.ok(!html.includes('Offizieller Modellnachweis'), 'Fallback must not suggest official serial identification');

  const part = renderGermanDecoderPage(database, { input: '1110 400 7005' });
  assert.ok(part.includes('data-de-decoder-result="PART_NUMBER"'));
  assert.ok(part.includes('/de/ersatzteil/11104007005/'), 'Part number keeps its direct part route');
});

test('Phase 135 Dutch part-number flow: not-found state preserves query, explains the gap and offers next steps', () => {
  const unknown = renderPartsDiscoveryPageHtml('1123 999 9999', database);
  assert.ok(unknown.includes('data-part-not-found="true"'), 'Unknown part number must show the not-found state');
  assert.ok(unknown.includes('1123 999 9999'), 'Entered query must stay visible');
  assert.ok(unknown.includes('Wat ontbreekt is een catalogusvermelding voor dit exacte nummer.'), 'Missing catalog record must be explained');
  assert.ok(unknown.includes('href="/onderdeelnummer/"'), 'Next step to the series overview must exist');
  assert.ok(unknown.includes('min-h-[44px]'), 'Next-step targets must remain touch friendly');
  const inputValue = /id="parts-query-input"[\s\S]*?value="1123 999 9999"/.test(unknown);
  assert.ok(inputValue, 'Search field must keep the entered part number');

  const xss = renderPartsDiscoveryPageHtml('<script>alert(1)</script>', database);
  assert.ok(!xss.includes('<script>alert(1)</script>'), 'Query must be escaped in the new not-found/no-result markup');

  const known = renderPartsDiscoveryPageHtml('1123 120 1612', database);
  assert.ok(known.includes('Exacte Onderdeelnummer Match'), 'Known part number keeps its exact match banner');
  assert.ok(partsSource.includes('relatedPartNumbers'), 'Related series parts are computed for unknown part numbers');
});

test('Phase 135 UX telemetry is consent-gated, fixed-name and excludes query/serial/form content', () => {
  assert.ok(analyticsSource.includes('window.trackStihlUx = function trackStihlUx'));
  assert.ok(analyticsSource.includes("getConsent() !== 'granted'"), 'UX telemetry must require consent');
  assert.ok(analyticsSource.includes('ux_model_missing: true') && analyticsSource.includes('ux_passport_created: true'));
  assert.ok(!analyticsSource.includes("'query'") && !analyticsSource.includes("'serial'") && !analyticsSource.includes("'form'"), 'No query/serial/form fields may be allowlisted');
  assert.ok(analyticsSource.includes('https://www.clarity.ms/tag/'), 'Existing Clarity loader must stay present');
  assert.ok(!analyticsSource.includes('clarity') || analyticsSource.includes("testMode || clarityLoaded || getConsent() !== 'granted'"), 'Clarity must remain consent-gated');

  function run(consent, testMode) {
    const calls = [];
    const stored = { stihl_cookie_consent: consent };
    const window = {
      __stihlTestMode: testMode,
      location: { protocol: 'https:', pathname: '/stihl-paspoort/', search: '', href: 'https://www.stihldecoder.nl/stihl-paspoort/' },
      gtag: (...args) => calls.push(args)
    };
    const document = {
      readyState: 'complete',
      cookie: '',
      head: { appendChild() {} },
      body: { appendChild() {} },
      createElement() {
        return {
          dataset: {},
          style: {},
          innerHTML: '',
          setAttribute() {},
          querySelector() { return null; },
          remove() {}
        };
      },
      querySelector() { return null; },
      getElementById() { return null; },
      addEventListener() {}
    };
    vm.runInNewContext(analyticsSource, {
      window, document,
      Element: function Element() {},
      HTMLAnchorElement: function HTMLAnchorElement() {},
      localStorage: { getItem(k) { return stored[k] || null; }, setItem(k, v) { stored[k] = v; } }
    });
    // Drop the boot-time Consent Mode update; only event calls are compared below.
    calls.length = 0;
    return { window, calls };
  }

  const denied = run('denied', false);
  denied.window.trackStihlUx('ux_model_selected', { placement: 'passport_modal', model_slug: 'ms-260' });
  assert.equal(denied.calls.length, 0, 'No UX telemetry without consent');

  const raw = run(null, false);
  raw.window.trackStihlUx('ux_model_missing', { placement: 'passport_modal' });
  assert.equal(raw.calls.length, 0, 'No UX telemetry before consent');

  const granted = run('granted', false);
  granted.window.trackStihlUx('ux_model_selected', {
    placement: 'passport_modal',
    intent: 'parts',
    has_results: true,
    result_type: 'model',
    model_slug: 'ms-260',
    query: 'MS 260 secret serial 184592301',
    serial: '184592301',
    extra: 'should-drop'
  });
  assert.equal(granted.calls.length, 1, 'Consent allows one aggregated UX event');
  assert.equal(granted.calls[0][0], 'event');
  assert.equal(granted.calls[0][1], 'ux_model_selected');
  const payload = granted.calls[0][2];
  assert.equal(payload.placement, 'passport_modal');
  assert.equal(payload.model_slug, 'ms-260');
  assert.equal(payload.page_path, '/stihl-paspoort/');
  assert.equal(payload.query, undefined, 'Query must never be sent');
  assert.equal(payload.serial, undefined, 'Serial must never be sent');
  assert.equal(payload.extra, undefined, 'Unknown params must be dropped');

  granted.window.trackStihlUx('purchase_completed', { placement: 'x' });
  assert.equal(granted.calls.length, 1, 'Only fixed UX event names may be sent');

  const testMode = run('granted', true);
  testMode.window.trackStihlUx('ux_model_missing', { placement: 'passport_modal' });
  assert.equal(testMode.calls.length, 0, 'Automated test mode must not emit analytics');
});

console.log('Phase 135 Clarity UX contract tests executed.');
