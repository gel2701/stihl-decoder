#!/usr/bin/env node
/**
 * Read-only production verification for the start-problem instruction videos
 * and the NL/DE start diagnosis pages. Opens no affiliate links and writes no
 * analytics events.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');
const BASE = 'https://www.stihldecoder.nl';
const EXPECTED_COMMIT = process.env.EXPECTED_COMMIT || '';
const results = [];

function check(name, condition, detail = '') {
  const passed = Boolean(condition);
  results.push({ name, passed, detail: String(detail || '').slice(0, 300) });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${detail && !passed ? ` — ${detail}` : ''}`);
  return passed;
}

function countMatches(text, regex) {
  return (text.match(regex) || []).length;
}

function extractJsonLdNodes(html) {
  const nodes = [];
  for (const match of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(match[1]);
      const queue = Array.isArray(parsed) ? parsed : [parsed];
      while (queue.length) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        nodes.push(node);
        if (Array.isArray(node['@graph'])) queue.push(...node['@graph']);
      }
    } catch {}
  }
  return nodes;
}

function videoObjects(html) {
  return extractJsonLdNodes(html).filter((node) => {
    const type = node?.['@type'];
    return type === 'VideoObject' || (Array.isArray(type) && type.includes('VideoObject'));
  });
}

function triggerKeys(html) {
  return [...html.matchAll(/data-video-key="([^"]+)"/g)].map((m) => m[1]);
}

async function request(route, { redirect = 'follow' } = {}) {
  const started = Date.now();
  const res = await fetch(`${BASE}${route}`, {
    redirect,
    signal: AbortSignal.timeout(30000),
    headers: { 'User-Agent': 'STIHLDecoder-readonly-release-check/1.0' }
  });
  const body = await res.text();
  return {
    route,
    status: res.status,
    headers: Object.fromEntries(res.headers.entries()),
    text: body,
    ms: Date.now() - started,
    bytes: Buffer.byteLength(body)
  };
}

async function main() {
  // 1. Release identity
  const version = await (await fetch(`${BASE}/api/version`, { signal: AbortSignal.timeout(20000) })).json();
  if (EXPECTED_COMMIT) {
    check('version.commit matches expected production SHA', version.commit === EXPECTED_COMMIT, version.commit);
  } else {
    check('version.commit is a full SHA', /^[0-9a-f]{40}$/.test(version.commit || ''), version.commit);
  }
  check('version.environment is production', version.environment === 'production', version.environment);
  check('version.database connected/persistent/schema-ready', version.database?.connected === true && version.database?.persistent === true && version.database?.analytics_schema_ready === true, JSON.stringify(version.database));

  // 2. NL guide (clean, indexable)
  const nlGuide = await request('/gidsen/stihl-kettingzaag-start-niet/');
  check('NL guide HTTP 200', nlGuide.status === 200, nlGuide.status);
  check('NL guide canonical clean', nlGuide.text.includes('<link rel="canonical" href="https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/">'));
  check('NL guide hreflang nl-NL + de-DE', nlGuide.text.includes('hreflang="nl-NL"') && nlGuide.text.includes('hreflang="de-DE"') && nlGuide.text.includes('https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/'));
  check('NL guide indexable robots', !/<meta[^>]+name=["']robots["'][^>]+noindex/i.test(nlGuide.text));
  check('NL guide title/meta cover start intents', /STIHL Kettingzaag Start Niet/i.test(nlGuide.text) && /start niet warm|start niet koud|slaat af/i.test(nlGuide.text));
  check('NL guide has TechArticle + FAQPage JSON-LD', extractJsonLdNodes(nlGuide.text).some((n) => n?.['@type'] === 'TechArticle') && extractJsonLdNodes(nlGuide.text).some((n) => n?.['@type'] === 'FAQPage'));
  const nlVideos = videoObjects(nlGuide.text);
  check('NL guide has 2 VideoObjects with verified IDs/dates/no duration', nlVideos.length === 2
    && nlVideos.some((v) => v.embedUrl === 'https://www.youtube-nocookie.com/embed/x_5tzX4gI0g' && v.uploadDate === '2026-12-24T18:02:30Z')
    && nlVideos.some((v) => v.embedUrl === 'https://www.youtube-nocookie.com/embed/izA9L2ynIGw' && v.uploadDate === '2026-12-24T00:54:45Z')
    && !JSON.stringify(nlVideos).includes('"duration"'), JSON.stringify(nlVideos.map((v) => [v.name, v.embedUrl, v.uploadDate])));
  check('NL guide shows 2 consent-gated triggers (cold/warm + causes)', countMatches(nlGuide.text, /data-instruction-video-open="true"/g) === 2
    && countMatches(nlGuide.text, /data-video-key="cold-warm-start-stihl"/g) === 1
    && countMatches(nlGuide.text, /data-video-key="start-causes-stihl"/g) === 1
    && nlGuide.text.includes('data-video-placement="start_diagnosis_cold_warm"')
    && nlGuide.text.includes('data-video-placement="start_diagnosis_causes"'));
  check('NL guide has no iframe/autoplay before consent', !nlGuide.text.includes('<iframe') && !/autoplay\s*=\s*1/i.test(nlGuide.text));
  check('NL guide CSP allows only YouTube-nocookie frames', /frame-src https:\/\/www\.youtube-nocookie\.com/.test(nlGuide.headers['content-security-policy'] || ''));
  check('NL guide has 4 symptoms + 6 checks + safety/model boundaries', countMatches(nlGuide.text, /data-diagnosis-symptom="/g) === 4
    && countMatches(nlGuide.text, /<details id="controle-/g) === 6
    && nlGuide.text.includes('nooit een vonktest uit met een losse bougie')
    && nlGuide.text.includes('Doe geen eigen compressiemeting via het bougiegat')
    && nlGuide.text.includes('Demonteer of wijzig het vonkenscherm nooit')
    && nlGuide.text.includes('M-Tronic (C-M)') && nlGuide.text.includes('MS 500i'));
  check('NL guide includes central video module + CSS once', countMatches(nlGuide.text, /data-stihl-instruction-video="1"/g) === 1 && countMatches(nlGuide.text, /data-stihl-instruction-video-css="1"/g) === 1);

  // 3. NL diagnosis with model + variant + symptom (server-rendered compatible parts/offers)
  const nlDiag = await request('/gidsen/stihl-kettingzaag-start-niet/?model=ms-261&variant=MS+261+C-M&symptom=warm-no-start');
  check('NL diagnosis query HTTP 200', nlDiag.status === 200, nlDiag.status);
  check('NL diagnosis keeps symptom/model/variant + clean canonical', nlDiag.text.includes('data-diagnosis-selected-model="ms-261"')
    && nlDiag.text.includes('aria-pressed="true"') && nlDiag.text.includes('data-diagnosis-symptom="warm-no-start"')
    && nlDiag.text.includes('name="symptom" value="warm-no-start"')
    && nlDiag.text.includes('value="MS 261 C-M"')
    && nlDiag.text.includes('<link rel="canonical" href="https://www.stihldecoder.nl/gidsen/stihl-kettingzaag-start-niet/">'));
  const nlRowCount = countMatches(nlDiag.text, /data-diagnosis-part="/g);
  const nlOfferCount = countMatches(nlDiag.text, /data-multi-marketplace-buttons="true"/g);
  check('NL diagnosis shows compatible part rows + ACTIVE offer buttons', nlRowCount > 0 && nlOfferCount > 0, `rows=${nlRowCount} offers=${nlOfferCount}`);
  const nlMarkets = [...nlDiag.text.matchAll(/<a href="([^"]+)"[^>]*data-marketplace="([^"]+)"/g)].map((m) => [m[1].replace(/&amp;/g, '&'), m[2]]);
  check('NL offer buttons are NL-only marketplaces', nlMarkets.length > 0 && nlMarkets.every(([, market]) => ['amazon.nl', 'ebay.nl'].includes(market)), JSON.stringify([...new Set(nlMarkets.map(([, m]) => m))]));
  check('NL offer buttons are sponsored/nofollow/noopener', nlDiag.text.includes('rel="sponsored nofollow noopener"'));
  check('NL offer URLs keep NL tag/domain and no DE marketplace', nlMarkets.every(([href]) => !/amazon\.de|ebay\.de/.test(href)) && nlMarkets.filter(([, m]) => m === 'amazon.nl').every(([href]) => href.includes('tag=srihldecoder2-21')));
  check('NL diagnosis follow-up retains model + variant', nlDiag.text.includes('/gidsen/stihl-kettingzaag-start-niet/?model=ms-261&amp;variant=MS+261+C-M#diagnose'));
  check('NL diagnosis has no iframe', !nlDiag.text.includes('<iframe'));
  check('NL diagnosis inline script carries start-diagnosis + after-diagnosis analytics hooks', nlDiag.text.includes('stihl_start_diagnosis_v1') && nlDiag.text.includes('start_diagnosis_part_search') && nlDiag.text.includes('start_diagnosis_started') && nlDiag.text.includes('after_diagnosis'));

  // 4. DE guide route + clean canonical
  const deSlash = await request('/de/ratgeber/stihl-motorsaege-springt-nicht-an', { redirect: 'manual' });
  check('DE guide without slash redirects 301 to canonical slash', deSlash.status === 301 && deSlash.headers.location === 'https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/', `${deSlash.status} ${deSlash.headers.location}`);
  const deGuide = await request('/de/ratgeber/stihl-motorsaege-springt-nicht-an/');
  check('DE guide HTTP 200', deGuide.status === 200, deGuide.status);
  check('DE guide canonical clean', deGuide.text.includes('<link rel="canonical" href="https://www.stihldecoder.nl/de/ratgeber/stihl-motorsaege-springt-nicht-an/">'));
  check('DE guide hreflang nl-NL + de-DE', deGuide.text.includes('hreflang="nl-NL"') && deGuide.text.includes('hreflang="de-DE"'));
  check('DE guide indexable robots', !/<meta[^>]+name=["']robots["'][^>]+noindex/i.test(deGuide.text));
  check('DE guide German title/H1/FAQ intents', /STIHL Motorsäge springt nicht an/i.test(deGuide.text) && deGuide.text.includes('Motorsäge springt nicht an? Ursachen und Lösungen') && extractJsonLdNodes(deGuide.text).some((n) => n?.['@type'] === 'FAQPage'));
  check('DE guide mentions Dutch screen texts', deGuide.text.includes('Hinweis: Das Video enthält niederländische Bildschirmtexte.'));
  const deVideos = videoObjects(deGuide.text);
  check('DE guide has 2 VideoObjects with DE about labels/no duration', deVideos.length === 2
    && JSON.stringify(deVideos).includes('STIHL Motorsäge kalt starten')
    && JSON.stringify(deVideos).includes('STIHL Motorsäge springt nicht an')
    && !JSON.stringify(deVideos).includes('"duration"'));
  check('DE guide shows 2 consent-gated triggers + no iframe', countMatches(deGuide.text, /data-instruction-video-open="true"/g) === 2
    && countMatches(deGuide.text, /data-video-key="cold-warm-start-stihl"/g) === 1
    && countMatches(deGuide.text, /data-video-key="start-causes-stihl"/g) === 1
    && !deGuide.text.includes('<iframe'));
  check('DE guide has 4 symptoms + 6 checks + safety boundaries', countMatches(deGuide.text, /data-diagnosis-symptom="/g) === 4
    && countMatches(deGuide.text, /<details id="controle-/g) === 6
    && deGuide.text.includes('Führe niemals einen Zündfunken-Test mit einer losen Zündkerze')
    && deGuide.text.includes('Führe keine eigene Kompressionsmessung')
    && deGuide.text.includes('Demontiere oder verändere den Funkenfänger niemals'));
  check('DE guide CSP allows only YouTube-nocookie frames', /frame-src https:\/\/www\.youtube-nocookie\.com/.test(deGuide.headers['content-security-policy'] || ''));

  const deDiag = await request('/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=ms-261&variante=MS+261+C-M&symptom=not-at-all');
  check('DE diagnosis query HTTP 200 + selected model/symptom', deDiag.status === 200
    && deDiag.text.includes('data-diagnosis-selected-model="ms-261"')
    && deDiag.text.includes('data-diagnosis-result-label="true">Startet gar nicht')
    && deDiag.text.includes('name="modell"') && deDiag.text.includes('name="variante"'));
  const deRowCount = countMatches(deDiag.text, /data-diagnosis-part="/g);
  const deOfferCount = countMatches(deDiag.text, /data-multi-marketplace-buttons="true"/g);
  check('DE diagnosis shows compatible part rows + ACTIVE offer buttons', deRowCount > 0 && deOfferCount > 0, `rows=${deRowCount} offers=${deOfferCount}`);
  const deMarkets = [...deDiag.text.matchAll(/<a href="([^"]+)"[^>]*data-marketplace="([^"]+)"/g)].map((m) => [m[1].replace(/&amp;/g, '&'), m[2]]);
  check('DE offer buttons are DE-only marketplaces', deMarkets.length > 0 && deMarkets.every(([, market]) => ['amazon.de', 'ebay.de'].includes(market)), JSON.stringify([...new Set(deMarkets.map(([, m]) => m))]));
  check('DE offer URLs keep DE tag/domain and no NL marketplace', deMarkets.every(([href]) => !/amazon\.nl|ebay\.nl/.test(href)) && deMarkets.filter(([, m]) => m === 'amazon.de').every(([href]) => href.includes('tag=srihldecode00-21')));
  check('DE diagnosis follow-up retains model + variant', /data-video-followup-href="\/de\/ratgeber\/stihl-motorsaege-springt-nicht-an\/\?modell=ms-261&amp;variante=MS(?:\+|%20)261(?:\+|%20)C-M#diagnose"/.test(deDiag.text));
  check('DE diagnosis inline script carries start-diagnosis + after-diagnosis analytics hooks', deDiag.text.includes('stihl_start_diagnosis_v1') && deDiag.text.includes('start_diagnosis_part_search') && deDiag.text.includes('start_diagnosis_started') && deDiag.text.includes('after_diagnosis'));

  // 5. Contextual model placements (petrol only)
  for (const [label, route, basePath] of [
    ['NL', '/kettingzagen/ms-261/', '/gidsen/stihl-kettingzaag-start-niet/?model=ms-261#diagnose'],
    ['DE', '/de/kettingzagen/ms-261/', '/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=ms-261#diagnose']
  ]) {
    const page = await request(route);
    check(`${label} petrol model page 200 + cold/warm video only`, page.status === 200
      && countMatches(page.text, /data-video-key="cold-warm-start-stihl"/g) === 1
      && countMatches(page.text, /data-video-key="start-causes-stihl"/g) === 0
      && page.text.includes('data-video-placement="model_start"')
      && !page.text.includes('<iframe'), `${page.status} keys=${triggerKeys(page.text).join(',')}`);
    check(`${label} model page retains model in video follow-up`, page.text.includes(basePath) || page.text.includes(basePath.replace('#diagnose', '&amp;variant=')), '');
  }

  // 6. Model parts placements and variant retention
  const nlParts = await request('/kettingzagen/ms-261/onderdelen/?variant=MS+261+C-M');
  check('NL model parts 200 + six-causes video only', nlParts.status === 200
    && countMatches(nlParts.text, /data-video-key="start-causes-stihl"/g) === 1
    && countMatches(nlParts.text, /data-video-key="cold-warm-start-stihl"/g) === 0
    && nlParts.text.includes('data-video-placement="model_parts_start"')
    && !nlParts.text.includes('<iframe'));
  check('NL model parts video follow-up keeps model + variant', /data-video-followup-href="\/gidsen\/stihl-kettingzaag-start-niet\/\?model=ms-261&amp;variant=MS(?:\+|%20)261(?:\+|%20)C-M#diagnose"/.test(nlParts.text));
  const deParts = await request('/de/kettingzagen/ms-261/ersatzteile/?variant=MS+261+C-M');
  check('DE model parts 200 + six-causes video + variant selected', deParts.status === 200
    && countMatches(deParts.text, /data-video-key="start-causes-stihl"/g) === 1
    && countMatches(deParts.text, /data-video-key="cold-warm-start-stihl"/g) === 0
    && deParts.text.includes('data-video-placement="model_parts_start"')
    && deParts.text.includes('data-de-variant-selected=')
    && !deParts.text.includes('<iframe'));
  check('DE model parts video follow-up keeps model + variant', /data-video-followup-href="\/de\/ratgeber\/stihl-motorsaege-springt-nicht-an\/\?modell=ms-261&amp;variante=MS(?:\+|%20)261(?:\+|%20)C-M#diagnose"/.test(deParts.text));

  // 7. Parts finder contextual result
  const finderStart = await request('/onderdelen/?q=kettingzaag+start+niet&model=ms-261&variant=MS+261+C-M&machine_type=kettingzagen');
  check('Parts finder start context shows six-causes video card (not chain video)', finderStart.status === 200
    && countMatches(finderStart.text, /data-video-key="start-causes-stihl"/g) === 1
    && countMatches(finderStart.text, /data-video-key="chain-selection-stihl"/g) === 0
    && finderStart.text.includes('data-video-placement="parts_start_finder"')
    && finderStart.text.includes('data-video-model="ms-261"'));
  check('Parts finder start context follow-up/form retain model + variant', /data-video-followup-href="\/gidsen\/stihl-kettingzaag-start-niet\/\?model=ms-261&amp;variant=MS\+261\+C-M#diagnose"/.test(finderStart.text)
    && finderStart.text.includes('name="variant" value="MS 261 C-M"'));
  const finderGeneric = await request('/onderdelen/');
  const finderChain = await request('/onderdelen/?q=zaagketting&category=zaaguitrusting&machine_type=kettingzagen');
  check('Parts finder generic has no video; chain context shows only chain video', countMatches(finderGeneric.text, /data-instruction-video-open="true"/g) === 0
    && countMatches(finderChain.text, /data-video-key="chain-selection-stihl"/g) === 1
    && countMatches(finderChain.text, /data-video-key="start-causes-stihl"/g) === 0);

  // 8. Repair finder
  const nlFinder = await request('/storingen/?model=ms-261');
  check('NL repair finder start CTA keeps model', nlFinder.status === 200 && nlFinder.text.includes('data-start-diagnosis-cta="true"') && nlFinder.text.includes('/gidsen/stihl-kettingzaag-start-niet/?model=ms-261#diagnose'));
  const nlFinderBattery = await request('/storingen/?model=msa-140');
  check('NL repair finder hides start CTA for battery model', nlFinderBattery.status === 200 && !nlFinderBattery.text.includes('data-start-diagnosis-cta'));
  const nlFinderOverview = await request('/storingen/');
  check('NL repair finder overview has generic start CTA', nlFinderOverview.status === 200 && nlFinderOverview.text.includes('data-start-diagnosis-cta="overview"'));
  const deFinder = await request('/de/stoerungen/?modell=ms-261');
  check('DE repair finder start CTA keeps model', deFinder.status === 200 && deFinder.text.includes('/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=ms-261#diagnose'));
  const deFinderNonPetrol = await request('/de/stoerungen/?modell=fs-350');
  check('DE repair finder hides start CTA for non-chainsaw', deFinderNonPetrol.status === 200 && !deFinderNonPetrol.text.includes('data-start-diagnosis-cta'));

  // 9. Machinegarage NL/DE
  for (const route of ['/stihl-paspoort/', '/de/maschinenpass/', '/de/meine-maschinen/']) {
    const page = await request(route);
    check(`Machinegarage ${route} 200 with both start videos + hide logic`, page.status === 200
      && countMatches(page.text, /data-instruction-video-open="true"/g) === 4
      && countMatches(page.text, /data-video-key="cold-warm-start-stihl"/g) === 1
      && countMatches(page.text, /data-video-key="start-causes-stihl"/g) === 1
      && countMatches(page.text, /data-video-placement="machinegarage_start"/g) === 2
      && page.text.includes('data-machinegarage-start-hidden')
      && page.text.includes('isPetrolChainsawGarageDossier')
      && !page.text.includes('<iframe'), `${page.status} triggers=${countMatches(page.text, /data-instruction-video-open="true"/g)}`);
  }

  // 10. Negative routes: battery chainsaw excluded, invalid input escaped
  let batteryRoute = null;
  for (const candidate of ['/accu-kettingzagen/msa-140/', '/kettingzagen/msa-140/']) {
    const page = await request(candidate);
    if (page.status === 200) {
      batteryRoute = candidate;
      check('Battery model page shows no start videos', countMatches(page.text, /data-video-key="cold-warm-start-stihl"/g) === 0 && countMatches(page.text, /data-video-key="start-causes-stihl"/g) === 0 && !page.text.includes('<iframe'), candidate);
      break;
    }
  }
  check('Battery model page route found', Boolean(batteryRoute), 'tried /accu-kettingzagen/msa-140/ and /kettingzagen/msa-140/');
  if (batteryRoute) {
    const batteryPartsRoute = batteryRoute.replace(/\/$/, '/onderdelen/');
    const batteryParts = await request(batteryPartsRoute);
    check('Battery model parts page shows no start video', batteryParts.status === 200 && countMatches(batteryParts.text, /data-video-key="start-causes-stihl"/g) === 0, `${batteryParts.status} ${batteryPartsRoute}`);
  }
  const injection = await request('/gidsen/stihl-kettingzaag-start-niet/?model=ms-261&symptom=%3Cscript%3Ealert(1)%3C/script%3E');
  check('Invalid symptom is escaped and ignored', injection.status === 200 && !injection.text.includes('<script>alert(1)</script>') && !injection.text.includes('aria-pressed="true"'));
  const batteryDiag = await request('/gidsen/stihl-kettingzaag-start-niet/?model=msa-140');
  check('Battery model in NL diagnosis gets no petrol parts', batteryDiag.status === 200 && countMatches(batteryDiag.text, /data-diagnosis-part="/g) === 0 && countMatches(batteryDiag.text, /data-multi-marketplace-buttons="true"/g) === 0 && batteryDiag.text.includes('gebruikt geen benzine'));
  const batteryDiagDe = await request('/de/ratgeber/stihl-motorsaege-springt-nicht-an/?modell=msa-140');
  check('Battery model in DE diagnosis gets no petrol parts', batteryDiagDe.status === 200 && countMatches(batteryDiagDe.text, /data-diagnosis-part="/g) === 0 && countMatches(batteryDiagDe.text, /data-multi-marketplace-buttons="true"/g) === 0 && batteryDiagDe.text.includes('kein Benzin-Modell'));

  // 11. Assets and analytics hooks
  const assetTargets = [
    ['/css/instruction-video.css', 'text/css', (t) => t.includes('.stihl-video-modal')],
    ['/src/components/InstructionVideo.js', 'javascript', (t) => t.includes('youtube-nocookie') && t.includes('cold-warm-start-stihl') && t.includes('start-causes-stihl') && t.includes('autoplay=0')],
    ['/src/components/SiteAnalytics.js', 'javascript', (t) => t.includes('start_diagnosis_started') && t.includes('diagnosis_cause') && t.includes('after_diagnosis')]
  ];
  for (const [route, typeHint, predicate] of assetTargets) {
    const asset = await request(route);
    const contentType = asset.headers['content-type'] || '';
    check(`Asset ${route} 200 ${typeHint}`, asset.status === 200 && contentType.includes(typeHint) && predicate(asset.text), `${asset.status} ${contentType}`);
  }
  for (const route of [
    '/src/assets/instruction-video-cold-warm-start-izA9L2ynIGw.jpg',
    '/src/assets/instruction-video-start-6-causes-x_5tzX4gI0g.jpg'
  ]) {
    const assetRes = await fetch(`${BASE}${route}`, { signal: AbortSignal.timeout(30000) });
    const assetBuf = Buffer.from(await assetRes.arrayBuffer());
    const localBytes = fs.readFileSync(path.join(rootDir, route.replace(/^\//, '')));
    const contentType = assetRes.headers.get('content-type') || '';
    check(`Asset ${route} 200 image/jpeg + bytes match local thumbnail`, assetRes.status === 200 && contentType.includes('image/jpeg') && assetBuf.equals(localBytes), `${assetRes.status} ${contentType} live=${assetBuf.length} local=${localBytes.length}`);
  }
  const cssHrefMatch = nlGuide.text.match(/href="(\/css\/instruction-video\.css\?v=[^"]+)"/);
  const cssAsset = await request(cssHrefMatch ? cssHrefMatch[1].replace(/&amp;/g, '&') : '/css/instruction-video.css');
  check('Versioned instruction-video CSS has immutable 1-year cache header', cssHrefMatch && cssAsset.status === 200 && /max-age=31536000/.test(cssAsset.headers['cache-control'] || '') && /immutable/.test(cssAsset.headers['cache-control'] || ''), `${cssHrefMatch ? cssHrefMatch[1] : 'unversioned'} ${cssAsset.headers['cache-control'] || ''}`);

  // 12. Sitemaps
  const sitemapIndex = await request('/sitemap.xml');
  const sitemapNl = await request('/sitemap-nl.xml');
  const sitemapDe = await request('/de/sitemap.xml');
  check('Sitemap index points to NL + DE sitemaps', sitemapIndex.status === 200 && sitemapIndex.text.includes(`${BASE}/sitemap-nl.xml`) && sitemapIndex.text.includes(`${BASE}/de/sitemap.xml`));
  check('NL sitemap includes NL diagnosis guide and no DE URLs', sitemapNl.status === 200 && sitemapNl.text.includes(`${BASE}/gidsen/stihl-kettingzaag-start-niet/`) && !sitemapNl.text.includes(`${BASE}/de/`));
  check('DE sitemap includes DE diagnosis guide only under /de/', sitemapDe.status === 200 && sitemapDe.text.includes(`${BASE}/de/ratgeber/stihl-motorsaege-springt-nicht-an/`) && sitemapDe.text.includes(`${BASE}/de/kettingzagen/ms-261/ersatzteile/`));

  // 13. Performance observations (no claims of speedup; just observed timings)
  const timings = [nlGuide, deGuide, nlDiag, deDiag, nlParts, deParts, finderStart].map((r) => `${r.route}:${r.ms}ms/${r.bytes}B`);
  console.log(`TIMINGS ${timings.join(' ')}`);

  const failed = results.filter((r) => !r.passed);
  const summary = {
    generated_at: new Date().toISOString(),
    base: BASE,
    expected_commit: EXPECTED_COMMIT || null,
    version,
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    timings_ms: Object.fromEntries([nlGuide, deGuide, nlDiag, deDiag, nlParts, deParts, finderStart, nlFinder, deFinder].map((r) => [r.route, r.ms])),
    results
  };
  const outDir = path.join(rootDir, 'output', 'start-diagnosis');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'production_validation.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(`SUMMARY ${results.length - failed.length}/${results.length} passed; failed=${failed.length}`);
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error('VALIDATION_ERROR', err?.stack || err);
  process.exit(2);
});
