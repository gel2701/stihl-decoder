import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

process.env.PORT = '0';
process.env.NODE_ENV = 'test';
process.env.DE_INDEX_APPROVED = 'true';
process.env.SKIP_POSTINSTALL_SEED = '1';
process.env.DATABASE_PATH = path.join(rootDir, 'data', 'test_stihl_database.db');

const database = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'stihl_database.json'), 'utf8'));
const guide = database.guides.find((entry) => entry.slug === 'stihl-kettingzaag-start-niet');
assert.ok(guide, 'NL start guide must exist');

const { defaultVerifiedOfferRegistry } = await import('../src/affiliate/VerifiedOfferRegistry.js');
defaultVerifiedOfferRegistry.productionActivationAllowed = true;
defaultVerifiedOfferRegistry.activeWhitelist = null;

const { validateMarketAffiliateUrl } = await import('../src/affiliate/MarketContext.js');
const { PartCatalogResolver } = await import('../src/parts/PartCatalogResolver.js');
const { getSafeCategorySlug } = await import('../src/publicationRules.js');
const { renderGuidePageHtml } = await import('../src/components/GuidePageTemplate.js');
const { renderGermanStartGuidePageHtml } = await import('../src/components/de/ChainsawStartGuidePage.js');
const { renderModelPageHtml } = await import('../src/components/ModelPageTemplate.js');
const { renderModelPartsPageHtml } = await import('../src/components/ModelPartsPageTemplate.js');
const { renderGermanModelPage, renderGermanModelPartsPage, renderGermanPassportPage } = await import('../src/components/de/GermanPages.js');
const { renderIntentPageHtml } = await import('../src/components/IntentPageTemplate.js');
const { renderRepairFinderHtml } = await import('../src/components/RepairFinderTemplate.js');
const { generateSitemapXml, generateDeSitemapXml } = await import('../src/components/SitemapGenerator.js');
const {
  renderChainsawStartDiagnosisHtml,
  sanitizeStartDiagnosisContext,
  START_DIAGNOSIS_SYMPTOMS,
  START_DIAGNOSIS_CHECKS,
  START_DIAGNOSIS_SESSION_WINDOW_MS
} = await import('../src/components/ChainsawStartDiagnosis.js');
const {
  getInstructionVideo,
  getInstructionVideoCopy,
  isPetrolChainsawForStartVideo,
  renderInstructionVideoTriggerHtml,
  renderInstructionVideoJsonLd,
  INSTRUCTION_VIDEO_START_CAUSES_KEY,
  INSTRUCTION_VIDEO_COLD_WARM_START_KEY,
  INSTRUCTION_VIDEO_START_CAUSES_LOCAL_THUMBNAIL,
  INSTRUCTION_VIDEO_COLD_WARM_START_LOCAL_THUMBNAIL
} = await import('../src/components/InstructionVideo.js');
const { EVENT_TYPES, WHITELISTED_METADATA_KEYS } = await import('../src/components/AnalyticsTracker.js');

function modelFor(slug) {
  const found = database.models.find((model) => (model.slug || String(model.id || '').replace(/_/g, '-')) === slug);
  assert.ok(found, `model ${slug} must exist`);
  return found;
}

function countMatches(text, regex) {
  return (text.match(regex) || []).length;
}

function extractJsonLdNodes(html) {
  const nodes = [];
  for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    const parsed = JSON.parse(match[1]);
    if (Array.isArray(parsed?.['@graph'])) nodes.push(...parsed['@graph']);
    else nodes.push(parsed);
  }
  return nodes;
}

function extractVideoObjects(html) {
  return extractJsonLdNodes(html).filter((node) => node?.['@type'] === 'VideoObject');
}

function partNumbersForSections(sections) {
  return new Set((sections || []).flatMap((section) => (section.parts || []).map((part) => String(part.part_number || '').replace(/\s+/g, ''))));
}

function httpRequest(baseUrl, pathname, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(pathname, baseUrl);
    const req = http.request(url, { method, headers: { Host: url.host, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test('start videos: registry, metadata, petrol-only scope and lazy facade', () => {
  const causes = getInstructionVideo('x_5tzX4gI0g');
  assert.ok(causes, 'six-causes video must resolve by YouTube ID');
  assert.equal(causes.key, INSTRUCTION_VIDEO_START_CAUSES_KEY);
  assert.equal(causes.youtubeTitle, 'STIHLDecoder Kettingzaag start niet 6 oorzaken');
  assert.equal(causes.uploadDate, '2026-12-24T18:02:30Z');
  assert.equal(causes.duration, null);
  assert.equal(causes.inLanguage, 'nl-NL');
  assert.equal(causes.hasDutchScreenText, true);
  assert.equal(causes.aspectRatio, '16 / 9');
  assert.equal(causes.thumbnailWidth, 1280);
  assert.equal(causes.thumbnailHeight, 720);
  assert.equal(causes.embedUrl, 'https://www.youtube-nocookie.com/embed/x_5tzX4gI0g');
  assert.equal(causes.thumbnailUrl, 'https://i.ytimg.com/vi/x_5tzX4gI0g/maxresdefault.jpg');
  assert.equal(causes.localThumbnailPath, INSTRUCTION_VIDEO_START_CAUSES_LOCAL_THUMBNAIL);
  assert.ok(fs.statSync(path.join(rootDir, causes.localThumbnailPath.replace(/^\//, ''))).isFile());
  assert.ok(!/autoplay\s*=\s*1/i.test(causes.embedUrl));

  const coldWarm = getInstructionVideo('izA9L2ynIGw');
  assert.ok(coldWarm, 'cold/warm start video must resolve by YouTube ID');
  assert.equal(coldWarm.key, INSTRUCTION_VIDEO_COLD_WARM_START_KEY);
  assert.equal(coldWarm.youtubeTitle, 'STIHLDecoder Kettingzaag koud en warm starten instructie');
  assert.equal(coldWarm.uploadDate, '2026-12-24T00:54:45Z');
  assert.equal(coldWarm.duration, null);
  assert.equal(coldWarm.aspectRatio, '16 / 9');
  assert.equal(coldWarm.thumbnailWidth, 1280);
  assert.equal(coldWarm.thumbnailHeight, 720);
  assert.equal(coldWarm.embedUrl, 'https://www.youtube-nocookie.com/embed/izA9L2ynIGw');
  assert.equal(coldWarm.localThumbnailPath, INSTRUCTION_VIDEO_COLD_WARM_START_LOCAL_THUMBNAIL);
  assert.ok(fs.statSync(path.join(rootDir, coldWarm.localThumbnailPath.replace(/^\//, ''))).isFile());
  assert.ok(!/autoplay\s*=\s*1/i.test(coldWarm.embedUrl));

  for (const key of [INSTRUCTION_VIDEO_START_CAUSES_KEY, INSTRUCTION_VIDEO_COLD_WARM_START_KEY]) {
    const nl = getInstructionVideoCopy('nl-NL', key);
    const de = getInstructionVideoCopy('de-DE', key);
    assert.ok(nl.triggerLabel && nl.modalTitle && nl.followUpHref);
    assert.ok(de.triggerLabel && de.modalTitle && de.followUpHref);
    assert.ok(de.languageNotice.includes('niederländische Bildschirmtexte'), `${key} must warn about Dutch screen text in German`);
    assert.ok(de.scopeNote.includes('niederländische Bildschirmtexte'));
  }

  for (const slug of ['ms-261', 'ms-260', 'ms-500i', 'ms-170', 'ms-391']) {
    assert.equal(isPetrolChainsawForStartVideo(modelFor(slug)), true, `${slug} is a petrol chainsaw`);
  }
  for (const slug of ['msa-140', 'fs-38', 'ht-56', 'gta-26']) {
    assert.equal(isPetrolChainsawForStartVideo(modelFor(slug)), false, `${slug} must be excluded from start videos`);
  }

  const trigger = renderInstructionVideoTriggerHtml({
    video: INSTRUCTION_VIDEO_START_CAUSES_KEY,
    locale: 'nl-NL',
    placement: 'parts_start_finder',
    variant: 'card',
    modelSlug: 'ms-260',
    followUpHref: 'javascript:alert(1)'
  });
  assert.ok(trigger.includes('data-instruction-video-open="true"'));
  assert.ok(trigger.includes('data-video-key="start-causes-stihl"'));
  assert.ok(trigger.includes('data-video-id="x_5tzX4gI0g"'));
  assert.ok(trigger.includes('data-video-aspect="16:9"'));
  assert.ok(trigger.includes('data-video-model="ms-260"'));
  assert.ok(trigger.includes('width="1280" height="720"'));
  assert.ok(trigger.includes('loading="lazy"'));
  assert.ok(!trigger.includes('<iframe'), 'facade must not render an iframe before consent/click');
  assert.ok(!trigger.includes('javascript:'), 'unsafe follow-up URL must be rejected');
  assert.ok(!/autoplay\s*=\s*1/i.test(trigger));

  const jsonLdDe = renderInstructionVideoJsonLd({ video: INSTRUCTION_VIDEO_COLD_WARM_START_KEY, locale: 'de-DE' });
  assert.equal(jsonLdDe['@type'], 'VideoObject');
  assert.equal(jsonLdDe.name, coldWarm.youtubeTitle);
  assert.equal(jsonLdDe.uploadDate, '2026-12-24T00:54:45Z');
  assert.equal(jsonLdDe.embedUrl, coldWarm.embedUrl);
  assert.equal(jsonLdDe.inLanguage, 'nl-NL');
  assert.ok(!('duration' in jsonLdDe), 'unknown duration must not be invented');
  assert.deepEqual(jsonLdDe.about.map((entry) => entry.name), ['STIHL Motorsäge kalt starten', 'STIHL Motorsäge warm starten', 'Startvorgang Motorsäge']);
});

test('NL diagnosis guide: SEO, structured data, six checks and compatible commercial follow-up', () => {
  const html = renderGuidePageHtml(guide, database, 'https://www.stihldecoder.nl');
  assert.ok(html.includes('<title>STIHL Kettingzaag Start Niet? Oorzaken, Diagnose &amp; Oplossingen | STIHLDecoder Kennisbank</title>') || html.includes('<title>STIHL Kettingzaag Start Niet? Oorzaken, Diagnose & Oplossingen | STIHLDecoder Kennisbank</title>'));
  assert.ok(html.includes('content="STIHL kettingzaag start niet, warm of koud, of slaat direct af?'));
  assert.ok(html.includes('<link rel="canonical" href="https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/">'));
  assert.ok(html.includes('<link rel="alternate" hreflang="nl-NL" href="https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/">'));
  assert.ok(html.includes('<link rel="alternate" hreflang="de-DE" href="https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/">'));
  assert.ok(html.includes('<link rel="alternate" hreflang="x-default" href="https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/">'));

  const nodes = extractJsonLdNodes(html);
  assert.ok(nodes.some((node) => node?.['@type'] === 'TechArticle'), 'TechArticle schema required');
  const faq = nodes.find((node) => node?.['@type'] === 'FAQPage');
  assert.ok(faq, 'FAQPage schema required');
  assert.ok(faq.mainEntity.length >= 9);
  const faqText = JSON.stringify(faq);
  for (const intent of ['koud', 'warm', 'slaat direct af', 'geen benzine', 'geen vonk']) {
    assert.ok(faqText.toLowerCase().includes(intent), `FAQ must cover intent "${intent}"`);
  }
  const videos = extractVideoObjects(html);
  assert.equal(videos.length, 2);
  assert.equal(new Set(videos.map((video) => video['@id'])).size, 2);
  const startVideo = videos.find((video) => video.name === 'STIHLDecoder Kettingzaag start niet 6 oorzaken');
  const coldVideo = videos.find((video) => video.name === 'STIHLDecoder Kettingzaag koud en warm starten instructie');
  assert.ok(startVideo && coldVideo);
  assert.equal(startVideo.uploadDate, '2026-12-24T18:02:30Z');
  assert.equal(coldVideo.uploadDate, '2026-12-24T00:54:45Z');
  assert.equal(startVideo.embedUrl, 'https://www.youtube-nocookie.com/embed/x_5tzX4gI0g');
  assert.equal(coldVideo.embedUrl, 'https://www.youtube-nocookie.com/embed/izA9L2ynIGw');
  assert.equal(startVideo.inLanguage, 'nl-NL');
  assert.ok(!JSON.stringify(videos).includes('"duration"'));
  assert.ok(startVideo.about.map((entry) => entry.name).includes('STIHL kettingzaag start niet'));

  assert.equal(countMatches(html, /data-instruction-video-open="true"/g), 2);
  assert.equal(countMatches(html, /data-video-key="start-causes-stihl"/g), 1);
  assert.equal(countMatches(html, /data-video-key="cold-warm-start-stihl"/g), 1);
  assert.ok(html.includes('data-video-placement="start_diagnosis_causes"'));
  assert.ok(html.includes('data-video-placement="start_diagnosis_cold_warm"'));
  assert.ok(html.includes('id="diagnose"'));
  assert.ok(html.includes('href="#diagnose"'));
  assert.ok(!html.includes('<iframe'), 'no YouTube iframe before consent');
  assert.ok(!/autoplay\s*=\s*1/i.test(html));

  assert.equal(countMatches(html, /data-diagnosis-symptom="/g), START_DIAGNOSIS_SYMPTOMS.length);
  assert.equal(START_DIAGNOSIS_SYMPTOMS.length, 4);
  assert.equal(countMatches(html, /<details id="controle-/g), START_DIAGNOSIS_CHECKS.length);
  assert.equal(START_DIAGNOSIS_CHECKS.length, 6);
  for (const text of [
    'Brandstof en mengsmering',
    'Luchtfilter',
    'Bougie en ontsteking',
    'Uitlaat en vonkenscherm, indien aanwezig',
    'Compressie, zuiger en cilinder',
    'Brandstoffilter, brandstofslangen en carburateur',
    'nooit een vonktest uit met een losse bougie',
    'Doe geen eigen compressiemeting via het bougiegat',
    'Demonteer of wijzig het vonkenscherm nooit',
    'M-Tronic (C-M)',
    'MS 500i',
    'handleiding'
  ]) {
    assert.ok(html.includes(text), `guide must include safety/model content: ${text}`);
  }

  const selected = renderGuidePageHtml(guide, database, 'https://www.stihldecoder.nl', {
    modelSlug: 'ms-261',
    variant: 'c_m',
    symptom: 'warm-no-start'
  });
  const ms261 = modelFor('ms-261');
  const variantSections = PartCatalogResolver.getSectionsForModel(ms261, 'c_m', null, database);
  const variantPartNumbers = partNumbersForSections(variantSections);
  assert.ok(variantPartNumbers.size > 0);
  assert.ok(selected.includes('data-diagnosis-selected-model="ms-261"'));
  assert.ok(selected.includes('Geselecteerd model:</strong> STIHL MS 261'));
  assert.ok(selected.includes('M-Tronic (C-M)'));
  assert.ok(selected.includes('data-diagnosis-selected-model') && selected.includes('MS 261 C-M'));
  assert.ok(selected.includes('data-diagnosis-result="open"'));
  assert.ok(selected.includes('aria-pressed="true"') && selected.includes('data-diagnosis-symptom="warm-no-start"'));
  assert.ok(selected.includes('data-diagnosis-result-label="true">Start niet warm'));
  assert.ok(selected.includes('name="model"') && selected.includes('name="variant"'));
  assert.ok(selected.includes('value="c_m"'));
  assert.ok(selected.includes('name="symptom" value="warm-no-start"'));
  assert.ok(selected.includes('method="get"'));

  const rowParts = [...selected.matchAll(/data-diagnosis-part="(\d{11})"/g)].map((match) => match[1]);
  assert.ok(rowParts.length > 0, 'selected model must show compatible parts rows');
  assert.ok(rowParts.every((partNumber) => variantPartNumbers.has(partNumber)), 'every part row must come from the verified variant fitment');
  assert.ok(!rowParts.some((partNumber) => {
    const sections = PartCatalogResolver.getSectionsForModel(ms261, null, null, database);
    const entry = sections.flatMap((section) => section.parts || []).find((part) => String(part.part_number).replace(/\s+/g, '') === partNumber);
    return entry && /onderhoudsset/i.test(entry.part_name || '');
  }), 'service kits must not be shown as single diagnosis parts');

  for (const group of ['spark_plug', 'ignition_module', 'air_filter', 'fuel_filter', 'fuel_hose', 'carburetor', 'cylinder_piston', 'exhaust']) {
    assert.ok(selected.includes(`data-diagnosis-part-group="${group}"`), `missing part group ${group}`);
  }
  assert.ok(countMatches(selected, /data-multi-marketplace-buttons="true"/g) > 0, 'verified direct offers must be rendered');
  const offerHrefs = [...selected.matchAll(/<a href="([^"]+)"[^>]*data-marketplace="([^"]+)"/g)];
  assert.ok(offerHrefs.length > 0);
  for (const [, href, marketplace] of offerHrefs) {
    assert.ok(['amazon.nl', 'ebay.nl', 'bol.com'].includes(marketplace), `NL guide offer marketplace must be NL: ${marketplace}`);
    assert.equal(validateMarketAffiliateUrl(href.replace(/&amp;/g, '&'), 'NL').valid, true, `offer URL must pass NL market gate: ${href}`);
  }
  assert.ok(selected.includes("rel=\"sponsored nofollow noopener\""));
  assert.ok(selected.includes('after_diagnosis: true'));
  assert.ok(/diagnosis_cause: (?:&#39;|')[a-z-]+(?:&#39;|')/.test(selected));
  assert.ok(/diagnosis_part_group: (?:&#39;|')[a-z_]+(?:&#39;|')/.test(selected));
  assert.ok(/model_slug: (?:&#39;|')ms-261(?:&#39;|')/.test(selected));
  const partSearchHrefs = [...selected.matchAll(/<a href="([^"]+)"[^>]*data-diagnosis-part-search="true"/g)].map((match) => match[1]);
  assert.ok(partSearchHrefs.length > 0);
  assert.ok(partSearchHrefs.every((href) => href.includes('model=ms-261') && href.includes('variant=c_m') && href.includes('machine_type=kettingzagen')));
  assert.ok(/data-video-followup-href="\/gidsen\/stihl-kettingzaag-start-niet\/\?model=ms-261&amp;variant=c_m#diagnose"/.test(selected));

  const battery = renderGuidePageHtml(guide, database, 'https://www.stihldecoder.nl', { modelSlug: 'msa-140' });
  assert.ok(battery.includes('Dit model is niet gevonden of gebruikt geen benzine'));
  assert.equal(countMatches(battery, /data-diagnosis-part="/g), 0, 'battery chainsaw must get no compatible petrol parts');
  assert.equal(countMatches(battery, /data-multi-marketplace-buttons="true"/g), 0);
  assert.ok(!battery.includes('data-diagnosis-selected-model='));
  assert.ok(!battery.includes('value="msa-140"'));

  const nonChainsaw = renderGuidePageHtml(guide, database, 'https://www.stihldecoder.nl', { modelSlug: 'fs-38' });
  assert.ok(nonChainsaw.includes('Dit model is niet gevonden of gebruikt geen benzine'));
  assert.equal(countMatches(nonChainsaw, /data-diagnosis-part="/g), 0);

  const unknown = renderGuidePageHtml(guide, database, 'https://www.stihldecoder.nl', {
    modelSlug: 'ms-261',
    variant: '"><script>alert(1)</script>',
    symptom: '<script>alert(1)</script>'
  });
  assert.ok(!unknown.includes('<script>alert(1)</script>'), 'query values must be escaped');
  assert.ok(unknown.includes('Deze uitvoering is niet als aparte catalogusvariant gevonden'));
  assert.equal(countMatches(unknown, /aria-pressed="true"/g), 0, 'unknown symptom must be ignored');

  const injection = renderGuidePageHtml(guide, database, 'https://www.stihldecoder.nl', { modelSlug: 'ms-500i' });
  assert.ok(injection.includes('STIHL Injection (brandstofinjectie)'));
  assert.ok(injection.includes('geen carburateur en geen choke'));
  assert.ok(injection.includes('handmatige brandstofpomp'));
  const ms500i = modelFor('ms-500i');
  const injectionParts = partNumbersForSections(PartCatalogResolver.getSectionsForModel(ms500i, null, null, database));
  const injectionRows = [...injection.matchAll(/data-diagnosis-part="(\d{11})"/g)].map((match) => match[1]);
  assert.ok(injectionRows.length > 0);
  assert.ok(injectionRows.every((partNumber) => injectionParts.has(partNumber)));

  const now = Date.now();
  const clean = sanitizeStartDiagnosisContext({
    started_at: now - 1000,
    model_slug: 'ms-261',
    variant: 'MS 261 C-M',
    diagnosis_symptom: 'warm-no-start',
    diagnosis_cause: 'ignition',
    diagnosis_part_group: 'spark_plug',
    engine_technology: 'M_TRONIC',
    serial_number: '184592301'
  }, now);
  assert.deepEqual(clean, {
    started_at: now - 1000,
    model_slug: 'ms-261',
    variant: 'MS 261 C-M',
    diagnosis_symptom: 'warm-no-start',
    diagnosis_cause: 'ignition',
    diagnosis_part_group: 'spark_plug',
    engine_technology: 'M_TRONIC'
  });
  assert.equal(sanitizeStartDiagnosisContext({ started_at: now - START_DIAGNOSIS_SESSION_WINDOW_MS - 1, diagnosis_symptom: 'warm-no-start' }, now), null);
  assert.equal(sanitizeStartDiagnosisContext({ started_at: now + 5000 }, now), null);
  assert.deepEqual(sanitizeStartDiagnosisContext({
    started_at: now - 1000,
    diagnosis_symptom: 'other',
    diagnosis_cause: 'other',
    diagnosis_part_group: 'other',
    engine_technology: 'OTHER',
    variant: '<script>'
  }, now), {
    started_at: now - 1000,
    model_slug: null,
    variant: null,
    diagnosis_symptom: null,
    diagnosis_cause: null,
    diagnosis_part_group: null,
    engine_technology: null
  });
});

test('DE diagnosis guide: German content, NL screen-text notice, hreflang and DE-only offers', () => {
  const html = renderGermanStartGuidePageHtml(database, 'https://www.stihldecoder.nl', {
    modelSlug: 'ms-261',
    variant: 'MS 261 C-M',
    symptom: 'not-at-all'
  });
  assert.ok(html.includes('<title>STIHL Motorsäge springt nicht an? Ursachen &amp; Diagnose | STIHLDecoder</title>') || html.includes('<title>STIHL Motorsäge springt nicht an? Ursachen & Diagnose | STIHLDecoder</title>'));
  assert.ok(html.includes('Motorsäge springt nicht an? Ursachen und Lösungen'));
  assert.ok(html.includes('<link rel="canonical" href="https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/">'));
  assert.ok(html.includes('hreflang="de-DE"'));
  assert.ok(html.includes('<link rel="alternate" hreflang="nl-NL" href="https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/">'));
  assert.ok(html.includes('Hinweis: Das Video enthält niederländische Bildschirmtexte.'));
  assert.ok(html.includes('data-diagnosis-locale="de-DE"'));
  assert.ok(html.includes('Interaktive Diagnosehilfe'));
  assert.equal(countMatches(html, /data-diagnosis-symptom="/g), 4);
  assert.equal(countMatches(html, /<details id="controle-/g), 6);
  assert.ok(html.includes('Motorsäge startet nicht, wenn sie warm ist'));
  assert.ok(html.includes('Kraftstoff und Zweitaktmischung'));
  assert.ok(html.includes('Zündkerze und Zündung'));
  assert.ok(html.includes('Auspuff und Funkenfänger, falls vorhanden'));
  assert.ok(html.includes('Kompression, Kolben und Zylinder'));
  assert.ok(html.includes('Kraftstofffilter, Kraftstoffschläuche und Vergaser'));
  assert.ok(html.includes('Führe niemals einen Zündfunken-Test mit einer losen Zündkerze'));
  assert.ok(html.includes('Führe keine eigene Kompressionsmessung'));
  assert.ok(html.includes('Demontiere oder verändere den Funkenfänger niemals'));
  assert.ok(html.includes('STIHL Injection (MS 500i)'));
  assert.ok(html.includes('M-Tronic (C-M)'));

  const nodes = extractJsonLdNodes(html);
  assert.ok(nodes.some((node) => node?.['@type'] === 'TechArticle'));
  const faq = nodes.find((node) => node?.['@type'] === 'FAQPage');
  assert.ok(faq && faq.mainEntity.length >= 7);
  const videos = extractVideoObjects(html);
  assert.equal(videos.length, 2);
  const coldVideo = videos.find((video) => video.name === 'STIHLDecoder Kettingzaag koud en warm starten instructie');
  const causesVideo = videos.find((video) => video.name === 'STIHLDecoder Kettingzaag start niet 6 oorzaken');
  assert.ok(coldVideo && causesVideo);
  assert.deepEqual(coldVideo.about.map((entry) => entry.name), ['STIHL Motorsäge kalt starten', 'STIHL Motorsäge warm starten', 'Startvorgang Motorsäge']);
  assert.deepEqual(causesVideo.about.map((entry) => entry.name), ['STIHL Motorsäge springt nicht an', 'Startprobleme bei Motorsägen', 'Motorsägen-Wartung und -Reparatur']);
  assert.ok(!JSON.stringify(videos).includes('"duration"'));
  assert.equal(countMatches(html, /data-instruction-video-open="true"/g), 2);
  assert.ok(html.includes('data-video-placement="start_diagnosis_causes"'));
  assert.ok(html.includes('data-video-placement="start_diagnosis_cold_warm"'));
  assert.ok(!html.includes('<iframe'));
  assert.ok(!/autoplay\s*=\s*1/i.test(html));

  assert.ok(html.includes('data-diagnosis-selected-model="ms-261"'));
  assert.ok(html.includes('Ausgewähltes Modell'));
  assert.ok(html.includes('MS 261 C-M'));
  assert.ok(html.includes('M-Tronic (C-M)'));
  assert.ok(html.includes('data-diagnosis-result="open"'));
  assert.ok(html.includes('data-diagnosis-result-label="true">Startet gar nicht'));
  assert.ok(html.includes('name="modell"') && html.includes('name="variante"'));
  assert.ok(html.includes('name="symptom" value="not-at-all"'));

  const ms261 = modelFor('ms-261');
  const variantPartNumbers = partNumbersForSections(PartCatalogResolver.getSectionsForModel(ms261, 'c_m', null, database));
  const rowParts = [...html.matchAll(/data-diagnosis-part="(\d{11})"/g)].map((match) => match[1]);
  assert.ok(rowParts.length > 0);
  assert.ok(rowParts.every((partNumber) => variantPartNumbers.has(partNumber)));
  assert.ok(html.includes('Nachweislich passend'));
  assert.ok(html.includes('/de/kettingzagen/ms-261/ersatzteile/?variant=c_m#de-parts-sections'));
  assert.ok(/data-video-followup-href="\/de\/ratgeber\/stihl-motorsaege-springt-nicht-an\/\?modell=ms-261&amp;variante=MS(?:\+|%20)261(?:\+|%20)C-M#diagnose"/.test(html));
  assert.ok(countMatches(html, /data-multi-marketplace-buttons="true"/g) > 0);
  const offerHrefs = [...html.matchAll(/<a href="([^"]+)"[^>]*data-marketplace="([^"]+)"/g)];
  assert.ok(offerHrefs.length > 0);
  for (const [, href, marketplace] of offerHrefs) {
    assert.ok(['amazon.de', 'ebay.de'].includes(marketplace), `DE guide offer marketplace must be DE: ${marketplace}`);
    assert.equal(validateMarketAffiliateUrl(href.replace(/&amp;/g, '&'), 'DE').valid, true, `offer URL must pass DE market gate: ${href}`);
  }

  const battery = renderGermanStartGuidePageHtml(database, 'https://www.stihldecoder.nl', { modelSlug: 'msa-140' });
  assert.ok(battery.includes('kein Benzin-Modell'));
  assert.equal(countMatches(battery, /data-diagnosis-part="/g), 0);
  assert.equal(countMatches(battery, /data-multi-marketplace-buttons="true"/g), 0);

  const original = process.env.DE_INDEX_APPROVED;
  try {
    process.env.DE_INDEX_APPROVED = 'false';
    const nlGateClosed = renderGuidePageHtml(guide, database, 'https://www.stihldecoder.nl');
    const deGateClosed = renderGermanStartGuidePageHtml(database, 'https://www.stihldecoder.nl');
    assert.ok(!nlGateClosed.includes('hreflang="de-DE"'), 'no DE hreflang while German index gate is closed');
    assert.ok(!deGateClosed.includes('<link rel="alternate" hreflang="nl-NL"'), 'no NL hreflang while German index gate is closed');
    assert.ok(!deGateClosed.includes('<link rel="alternate" hreflang="de-DE"'), 'no DE hreflang while German index gate is closed');
    const sitemapClosed = generateDeSitemapXml('https://www.stihldecoder.nl', database);
    assert.ok(!sitemapClosed.includes('/de/ratgeber/stihl-motorsaege-springt-nicht-an/'));
  } finally {
    process.env.DE_INDEX_APPROVED = original;
  }
  const sitemapOpen = generateDeSitemapXml('https://www.stihldecoder.nl', database);
  assert.ok(sitemapOpen.includes('https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/'));
  const nlSitemap = generateSitemapXml('https://www.stihldecoder.nl', database);
  assert.ok(nlSitemap.includes('https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/'));
});

test('video placement scope and variant retention in direct renders', () => {
  const ms261 = modelFor('ms-261');
  const nlModel = renderModelPageHtml(ms261, database);
  assert.equal(countMatches(nlModel, /data-video-key="cold-warm-start-stihl"/g), 1);
  assert.equal(countMatches(nlModel, /data-video-key="start-causes-stihl"/g), 0);
  assert.ok(nlModel.includes('data-video-placement="model_start"'));
  const deModel = renderGermanModelPage(ms261, database);
  assert.equal(countMatches(deModel, /data-video-key="cold-warm-start-stihl"/g), 1);
  assert.equal(countMatches(deModel, /data-video-key="start-causes-stihl"/g), 0);
  assert.ok(deModel.includes('data-video-placement="model_start"'));

  const battery = modelFor('msa-140');
  const batteryModel = renderModelPageHtml(battery, database);
  const batteryParts = renderModelPartsPageHtml(battery, database);
  assert.equal(countMatches(batteryModel, /data-video-key="cold-warm-start-stihl"/g), 0);
  assert.equal(countMatches(batteryModel, /data-video-key="start-causes-stihl"/g), 0);
  assert.equal(countMatches(batteryParts, /data-video-key="cold-warm-start-stihl"/g), 0);
  assert.equal(countMatches(batteryParts, /data-video-key="start-causes-stihl"/g), 0);

  const variantEntry = PartCatalogResolver.getVerifiedVariantsForModel(ms261, database).find((entry) => entry.variant_key === 'c_m');
  assert.ok(variantEntry, 'MS 261 C-M variant must be documented');
  const nlParts = renderModelPartsPageHtml(ms261, database, 'https://www.stihldecoder.nl', { variantKey: variantEntry.variant_key });
  assert.equal(countMatches(nlParts, /data-video-key="start-causes-stihl"/g), 1);
  assert.ok(nlParts.includes(`variant=${encodeURIComponent(variantEntry.variant_name)}`) || nlParts.includes(`variant=${variantEntry.variant_key}`));
  const nlPartsByVariantName = renderModelPartsPageHtml(ms261, database, 'https://www.stihldecoder.nl', { variantKey: 'MS 261 C-M' });
  assert.ok(nlPartsByVariantName.includes('MS 261 C-M</strong>'), 'documented variant display name must select the verified variant');
  assert.ok(/data-video-followup-href="\/gidsen\/stihl-kettingzaag-start-niet\/\?model=ms-261&amp;variant=MS\+261\+C-M#diagnose"/.test(nlPartsByVariantName), 'video follow-up must keep the variant display name');
  const deParts = renderGermanModelPartsPage(ms261, database, { variant: variantEntry.variant_key });
  assert.equal(countMatches(deParts, /data-video-key="start-causes-stihl"/g), 1);
  assert.ok(deParts.includes('data-de-variant-selected="c_m"'));
  assert.ok(deParts.includes(`variante=${encodeURIComponent(variantEntry.variant_name)}`));
  const dePartsUnknown = renderGermanModelPartsPage(ms261, database, { variant: 'bestaat-niet' });
  assert.ok(dePartsUnknown.includes('data-de-variant-unmatched="true"'));

  const passportNl = renderIntentPageHtml(database.intent_pages.find((intent) => intent.slug === 'stihl-paspoort'), database);
  assert.equal(countMatches(passportNl, /data-video-key="start-causes-stihl"/g), 1);
  assert.equal(countMatches(passportNl, /data-video-key="cold-warm-start-stihl"/g), 1);
  assert.equal(countMatches(passportNl, /data-video-placement="machinegarage_start"/g), 2);
  assert.ok(passportNl.includes('data-machinegarage-start-video="true"'));
  assert.ok(passportNl.includes('isPetrolChainsawGarageDossier'));
  assert.ok(passportNl.includes('data-machinegarage-start-hidden'));

  const passportDe = renderGermanPassportPage(database);
  assert.equal(countMatches(passportDe, /data-video-key="start-causes-stihl"/g), 1);
  assert.equal(countMatches(passportDe, /data-video-key="cold-warm-start-stihl"/g), 1);
  assert.equal(countMatches(passportDe, /data-video-placement="machinegarage_start"/g), 2);

  const nlFinder = renderRepairFinderHtml(database, { locale: 'nl-NL', modelQuery: 'ms-261' });
  assert.ok(nlFinder.includes('data-start-diagnosis-cta="true"'));
  assert.ok(nlFinder.includes('/gidsen/stihl-kettingzaag-start-niet/?model=ms-261#diagnose'));
  const nlFinderBattery = renderRepairFinderHtml(database, { locale: 'nl-NL', modelQuery: 'msa-140' });
  assert.ok(!nlFinderBattery.includes('data-start-diagnosis-cta="true"'));
  assert.ok(!nlFinderBattery.includes('data-start-diagnosis-cta="overview"'));
  const deFinder = renderRepairFinderHtml(database, { locale: 'de-DE', modelQuery: 'ms-261' });
  assert.ok(deFinder.includes('data-start-diagnosis-cta="true"'));
  assert.ok(deFinder.includes('/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=ms-261#diagnose'));
  const nlFinderOverview = renderRepairFinderHtml(database, { locale: 'nl-NL' });
  assert.ok(nlFinderOverview.includes('data-start-diagnosis-cta="overview"'));

  const diagnosisHtml = renderChainsawStartDiagnosisHtml({ locale: 'nl-NL', database, modelSlug: 'ms-261', variant: 'c_m' });
  assert.equal(countMatches(diagnosisHtml, /data-diagnosis-check="/g), 6);
  assert.ok(diagnosisHtml.includes('data-diagnosis-part-search="true"'));
  assert.ok(diagnosisHtml.includes('stihl_start_diagnosis_v1'));
});

test('HTTP routes: diagnosis pages, variants, placements, sitemap, analytics and consent', async () => {
  const { server } = await import('../server.js');
  const addr = await new Promise((resolve) => {
    if (server.listening) resolve(server.address());
    else server.once('listening', () => resolve(server.address()));
  });
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const nlGuideUrl = '/gidsen/stihl-kettingzaag-start-niet/?model=ms-261&variant=MS+261+C-M&symptom=warm-no-start';
    const nlGuide = await httpRequest(baseUrl, nlGuideUrl);
    assert.equal(nlGuide.status, 200);
    assert.ok(nlGuide.text.includes('<link rel="canonical" href="https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/">'), 'canonical must stay clean without query parameters');
    assert.ok(nlGuide.text.includes('<link rel="alternate" hreflang="de-DE" href="https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/">'));
    assert.equal(countMatches(nlGuide.text, /data-instruction-video-open="true"/g), 2);
    assert.equal(extractVideoObjects(nlGuide.text).length, 2);
    assert.equal(countMatches(nlGuide.text, /data-stihl-instruction-video="1"/g), 1);
    assert.equal(countMatches(nlGuide.text, /data-stihl-instruction-video-css="1"/g), 1);
    assert.ok(nlGuide.text.includes('data-diagnosis-selected-model="ms-261"'));
    assert.ok(nlGuide.text.includes('aria-pressed="true"') && nlGuide.text.includes('data-diagnosis-symptom="warm-no-start"'));
    assert.ok(nlGuide.text.includes('name="symptom" value="warm-no-start"'));
    assert.ok(/data-video-followup-href="\/gidsen\/stihl-kettingzaag-start-niet\/\?model=ms-261&amp;variant=MS\+261\+C-M#diagnose"/.test(nlGuide.text));
    assert.ok(!nlGuide.text.includes('<iframe'));
    assert.ok(/frame-src https:\/\/www\.youtube-nocookie\.com/.test(nlGuide.headers['content-security-policy'] || ''));

    const invalidSymptom = await httpRequest(baseUrl, '/gidsen/stihl-kettingzaag-start-niet/?model=ms-261&symptom=%3Cscript%3Ealert(1)%3C/script%3E');
    assert.equal(invalidSymptom.status, 200);
    assert.ok(!invalidSymptom.text.includes('<script>alert(1)</script>'));
    assert.equal(countMatches(invalidSymptom.text, /aria-pressed="true"/g), 0);

    const deSlash = await httpRequest(baseUrl, '/de/ratgeber/stihl-motorsaege-springt-nicht-an');
    assert.equal(deSlash.status, 301);
    assert.equal(deSlash.headers.location, 'https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/');

    const deGuide = await httpRequest(baseUrl, '/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=ms-261&variante=MS+261+C-M&symptom=not-at-all');
    assert.equal(deGuide.status, 200);
    assert.ok(deGuide.text.includes('<link rel="canonical" href="https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/">'));
    assert.ok(deGuide.text.includes('hreflang="nl-NL"') && deGuide.text.includes('hreflang="de-DE"'));
    assert.ok(deGuide.text.includes('Hinweis: Das Video enthält niederländische Bildschirmtexte.'));
    assert.equal(countMatches(deGuide.text, /data-instruction-video-open="true"/g), 2);
    assert.equal(extractVideoObjects(deGuide.text).length, 2);
    assert.equal(countMatches(deGuide.text, /data-stihl-instruction-video="1"/g), 1);
    assert.equal(countMatches(deGuide.text, /data-stihl-instruction-video-css="1"/g), 1);
    assert.ok(deGuide.text.includes('data-diagnosis-selected-model="ms-261"'));
    assert.ok(deGuide.text.includes('name="modell"') && deGuide.text.includes('name="variante"'));
    assert.ok(deGuide.text.includes('data-diagnosis-result-label="true">Startet gar nicht'));
    assert.ok(!deGuide.text.includes('<iframe'));

    const deVariantParts = await httpRequest(baseUrl, '/de/kettingzagen/ms-261/ersatzteile/?variant=c_m');
    assert.equal(deVariantParts.status, 200);
    assert.ok(deVariantParts.text.includes('data-de-variant-selected="c_m"'));
    assert.equal(countMatches(deVariantParts.text, /data-instruction-video-open="true"/g), 2);
    assert.equal(countMatches(deVariantParts.text, /data-video-key="cold-warm-start-stihl"/g), 0);
    assert.equal(countMatches(deVariantParts.text, /data-video-key="start-causes-stihl"/g), 1);
    assert.ok(deVariantParts.text.includes('data-video-placement="model_parts_start"'));
    assert.ok(/data-video-followup-href="\/de\/ratgeber\/stihl-motorsaege-springt-nicht-an\/\?modell=ms-261&amp;variante=MS%20261%20C-M#diagnose"/.test(deVariantParts.text));
    assert.equal(extractVideoObjects(deVariantParts.text).length, 2);
    assert.ok(!deVariantParts.text.includes('<iframe'));
    const deUnknownVariant = await httpRequest(baseUrl, '/de/kettingzagen/ms-261/ersatzteile/?variant=bestaat-niet');
    assert.equal(deUnknownVariant.status, 200);
    assert.ok(deUnknownVariant.text.includes('data-de-variant-unmatched="true"'));

    const ms260 = modelFor('ms-260');
    const ms260Variant = (PartCatalogResolver.getVerifiedVariantsForModel(ms260, database) || [])[0];
    assert.ok(ms260Variant, 'MS 260 must have a documented variant for retention check');
    const nlPartsVariantUrl = `/kettingzagen/ms-260/onderdelen/?variant=${encodeURIComponent(ms260Variant.variant_key)}`;
    const nlPartsVariant = await httpRequest(baseUrl, nlPartsVariantUrl);
    assert.equal(nlPartsVariant.status, 200);
    assert.equal(countMatches(nlPartsVariant.text, /data-video-key="start-causes-stihl"/g), 1);
    assert.ok(nlPartsVariant.text.includes(`variant=${encodeURIComponent(ms260Variant.variant_name)}`) || nlPartsVariant.text.includes(`variant=${encodeURIComponent(ms260Variant.variant_key)}`));

    const nlPartsVariantName = await httpRequest(baseUrl, '/kettingzagen/ms-261/onderdelen/?variant=MS+261+C-M');
    assert.equal(nlPartsVariantName.status, 200);
    assert.ok(nlPartsVariantName.text.includes('MS 261 C-M</strong>'), 'variant display name in URL must select the verified variant');
    assert.ok(/data-video-followup-href="\/gidsen\/stihl-kettingzaag-start-niet\/\?model=ms-261&amp;variant=MS\+261\+C-M#diagnose"/.test(nlPartsVariantName.text), 'NL model parts HTTP page must keep variant in the start-video follow-up');

    const partsStart = await httpRequest(baseUrl, '/onderdelen/?q=bougie&model=ms-261&variant=MS+261+C-M');
    assert.equal(partsStart.status, 200);
    assert.equal(countMatches(partsStart.text, /data-instruction-video-open="true"/g), 1);
    assert.equal(countMatches(partsStart.text, /data-video-key="start-causes-stihl"/g), 1);
    assert.equal(countMatches(partsStart.text, /data-video-key="chain-selection-stihl"/g), 0);
    assert.ok(partsStart.text.includes('data-video-placement="parts_start_finder"'));
    assert.ok(partsStart.text.includes('data-video-model="ms-261"'));
    assert.ok(partsStart.text.includes('name="variant" value="MS 261 C-M"'));
    assert.ok(/data-video-followup-href="\/gidsen\/stihl-kettingzaag-start-niet\/\?model=ms-261&amp;variant=MS\+261\+C-M#diagnose"/.test(partsStart.text));

    const partsChain = await httpRequest(baseUrl, '/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen');
    assert.equal(partsChain.status, 200);
    assert.equal(countMatches(partsChain.text, /data-video-key="start-causes-stihl"/g), 0);
    assert.equal(countMatches(partsChain.text, /data-video-key="chain-selection-stihl"/g), 1);

    const partsGeneric = await httpRequest(baseUrl, '/onderdelen/');
    assert.equal(partsGeneric.status, 200);
    assert.equal(countMatches(partsGeneric.text, /data-instruction-video-open="true"/g), 0);

    const finder = await httpRequest(baseUrl, '/storingen/?model=ms-261');
    assert.equal(finder.status, 200);
    assert.ok(finder.text.includes('data-start-diagnosis-cta="true"'));
    assert.ok(finder.text.includes('/gidsen/stihl-kettingzaag-start-niet/?model=ms-261#diagnose'));
    const finderBattery = await httpRequest(baseUrl, '/storingen/?model=msa-140');
    assert.equal(finderBattery.status, 200);
    assert.ok(!finderBattery.text.includes('data-start-diagnosis-cta'));
    const finderOverview = await httpRequest(baseUrl, '/storingen/');
    assert.equal(finderOverview.status, 200);
    assert.ok(finderOverview.text.includes('data-start-diagnosis-cta="overview"'));
    const deFinder = await httpRequest(baseUrl, '/de/stoerungen/?modell=ms-261');
    assert.equal(deFinder.status, 200);
    assert.ok(deFinder.text.includes('/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=ms-261#diagnose'));
    const deFinderTrimmer = await httpRequest(baseUrl, '/de/stoerungen/?modell=fs-350');
    assert.equal(deFinderTrimmer.status, 200);
    assert.ok(!deFinderTrimmer.text.includes('data-start-diagnosis-cta'));

    for (const route of ['/stihl-paspoort/', '/de/maschinenpass/', '/de/meine-maschinen/']) {
      const page = await httpRequest(baseUrl, route);
      assert.equal(page.status, 200, `${route} must return 200`);
      assert.equal(countMatches(page.text, /data-instruction-video-open="true"/g), 4, `${route} must show 4 contextual videos`);
      assert.equal(countMatches(page.text, /data-video-key="start-causes-stihl"/g), 1);
      assert.equal(countMatches(page.text, /data-video-key="cold-warm-start-stihl"/g), 1);
      assert.equal(countMatches(page.text, /data-video-placement="machinegarage_start"/g), 2);
      assert.equal(extractVideoObjects(page.text).length, 4);
      assert.equal(countMatches(page.text, /data-stihl-instruction-video="1"/g), 1);
      assert.equal(countMatches(page.text, /data-stihl-instruction-video-css="1"/g), 1);
      assert.ok(!page.text.includes('<iframe'));
    }

    const battery = modelFor('msa-140');
    const batteryRoute = `/${getSafeCategorySlug(battery)}/${battery.slug}/`;
    const batteryPage = await httpRequest(baseUrl, batteryRoute);
    assert.equal(batteryPage.status, 200);
    assert.equal(countMatches(batteryPage.text, /data-video-key="cold-warm-start-stihl"/g), 0);
    assert.equal(countMatches(batteryPage.text, /data-video-key="start-causes-stihl"/g), 0);
    const batteryPartsRoute = `/${getSafeCategorySlug(battery)}/${battery.slug}/onderdelen/`;
    const batteryPartsPage = await httpRequest(baseUrl, batteryPartsRoute);
    assert.equal(batteryPartsPage.status, 200);
    assert.equal(countMatches(batteryPartsPage.text, /data-video-key="start-causes-stihl"/g), 0);
    assert.equal(countMatches(batteryPartsPage.text, /data-video-key="cold-warm-start-stihl"/g), 0);

    for (const route of ['/gidsen/stihl-kettingzaag-start-niet/', '/de/ratgeber/stihl-motorsaege-springt-nicht-an/']) {
      const page = await httpRequest(baseUrl, route);
      assert.ok(extractJsonLdNodes(page.text).length >= 3, `${route} must expose JSON-LD graph`);
    }
    const sitemap = await httpRequest(baseUrl, '/de/sitemap.xml');
    assert.equal(sitemap.status, 200);
    assert.ok(sitemap.text.includes('/de/ratgeber/stihl-motorsaege-springt-nicht-an/'));
    const nlSitemap = await httpRequest(baseUrl, '/sitemap-nl.xml');
    assert.equal(nlSitemap.status, 200);
    assert.ok(nlSitemap.text.includes('/gidsen/stihl-kettingzaag-start-niet/'));
    const indexSitemap = await httpRequest(baseUrl, '/sitemap.xml');
    assert.equal(indexSitemap.status, 200);
    assert.ok(indexSitemap.text.includes('/sitemap-nl.xml') && indexSitemap.text.includes('/de/sitemap.xml'));

    const previousGate = process.env.DE_INDEX_APPROVED;
    try {
      process.env.DE_INDEX_APPROVED = 'false';
      const closed = await httpRequest(baseUrl, '/de/ratgeber/stihl-motorsaege-springt-nicht-an/');
      assert.equal(closed.status, 200);
      assert.ok(String(closed.headers['x-robots-tag'] || '').includes('noindex'));
    } finally {
      process.env.DE_INDEX_APPROVED = previousGate;
    }

    const diagnosisEvents = [
      [EVENT_TYPES.START_DIAGNOSIS_STARTED, { diagnosis_symptom: 'warm-no-start' }],
      [EVENT_TYPES.START_DIAGNOSIS_SYMPTOM_SELECTED, { diagnosis_symptom: 'warm-no-start' }],
      [EVENT_TYPES.START_DIAGNOSIS_CAUSE_SELECTED, { diagnosis_symptom: 'warm-no-start', diagnosis_cause: 'ignition', after_diagnosis: true }],
      [EVENT_TYPES.START_DIAGNOSIS_MACHINE_SELECTED, { model_slug: 'ms-261', variant: 'MS 261 C-M', engine_technology: 'M_TRONIC' }],
      [EVENT_TYPES.START_DIAGNOSIS_PART_SEARCH, { diagnosis_symptom: 'warm-no-start', diagnosis_cause: 'ignition', diagnosis_part_group: 'spark_plug', after_diagnosis: true }]
    ];
    for (const [eventType, fields] of diagnosisEvents) {
      assert.equal(typeof eventType, 'string');
      const denied = await httpRequest(baseUrl, '/api/telemetry/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ event_type: eventType, ...fields })
      });
      assert.equal(denied.status, 202);
      assert.equal(JSON.parse(denied.text).recorded, false, `${eventType} must not record without consent`);
      const accepted = await httpRequest(baseUrl, '/api/telemetry/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl, Cookie: 'stihl_cookie_consent=granted' },
        body: JSON.stringify({
          event_type: eventType,
          ...fields,
          serial_number: '184592301',
          serial: '184592301',
          query: '184592301'
        })
      });
      assert.equal(accepted.status, 202, `${eventType} must be accepted`);
      assert.equal(JSON.parse(accepted.text).recorded, true, `${eventType} must record with consent`);
      assert.ok(!accepted.text.includes('184592301'), 'PII must never be echoed or logged');
    }

    const trackerSource = fs.readFileSync(path.join(rootDir, 'src/components/AnalyticsTracker.js'), 'utf8');
    const analyticsSource = fs.readFileSync(path.join(rootDir, 'src/components/SiteAnalytics.js'), 'utf8');
    const serverSource = fs.readFileSync(path.join(rootDir, 'server.js'), 'utf8');
    for (const eventType of ['start_diagnosis_started', 'start_diagnosis_symptom_selected', 'start_diagnosis_cause_selected', 'start_diagnosis_machine_selected', 'start_diagnosis_part_search']) {
      assert.ok(trackerSource.includes(`'${eventType}'`), `AnalyticsTracker must define ${eventType}`);
      assert.ok(analyticsSource.includes(`${eventType}: true`), `SiteAnalytics must allow ${eventType}`);
      assert.ok(serverSource.includes(`EVENT_TYPES.${eventType.toUpperCase()}`) || serverSource.includes(eventType), `server must whitelist ${eventType}`);
    }
    for (const field of ['diagnosis_symptom', 'diagnosis_cause', 'diagnosis_part_group', 'after_diagnosis', 'variant', 'engine_technology']) {
      assert.ok(WHITELISTED_METADATA_KEYS.includes(field), `AnalyticsTracker must whitelist ${field}`);
      assert.ok(serverSource.includes(field), `server must sanitise ${field}`);
    }
    assert.ok(analyticsSource.includes('activeStartDiagnosisContext'));
    assert.ok(analyticsSource.includes('after_diagnosis: true'));
    assert.ok(analyticsSource.includes('diagnosis_symptom'));
    assert.ok(!analyticsSource.includes('serial_number:'), 'diagnosis analytics must not send serial numbers');
    assert.ok(analyticsSource.includes("path.indexOf('/gidsen/') === 0"));
    const marketSource = fs.readFileSync(path.join(rootDir, 'src/components/MarketplaceButtons.js'), 'utf8');
    assert.ok(marketSource.includes('diagnosisContext'));
    assert.ok(marketSource.includes('after_diagnosis: true'));
    assert.ok(marketSource.includes('diagnosis_symptom'));
    assert.ok(marketSource.includes('modelSlugProp'));
    const intentSource = fs.readFileSync(path.join(rootDir, 'src/components/IntentPageTemplate.js'), 'utf8');
    assert.ok(intentSource.includes('renderMachinegarageStartVideo'));
    assert.ok(intentSource.includes('buildGarageStartFollowUpHref'));
    assert.ok(intentSource.includes('isPetrolChainsawGarageDossier'));
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});
