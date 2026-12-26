import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {
  renderGermanModelPage,
  renderGermanModelPartsPage,
  renderGermanDecoderPage
} from '../src/components/de/GermanPages.js';
import { renderGermanOfferBlock } from '../src/components/de/GermanLayout.js';

const db = JSON.parse(fs.readFileSync(new URL('../data/stihl_database.json', import.meta.url), 'utf8'));
const analyticsSource = fs.readFileSync(new URL('../src/components/SiteAnalytics.js', import.meta.url), 'utf8');

test('CLARITY-1: DE model parts pages render real Baugruppe names and mobile filter bar for HS 45 and 5 comparison models', () => {
  const slugs = ['hs-45', 'ms-170', 'ms-260', 'ms-261', 'fs-100', 'hs-82-r'];
  for (const slug of slugs) {
    const model = db.models.find((m) => m.slug === slug);
    assert.ok(model, `Model ${slug} must exist in database`);
    const html = renderGermanModelPartsPage(model, db);

    assert.ok(html.includes('data-de-parts-filter-bar="true"'), `${slug}: filter bar must render`);
    assert.ok(html.includes('data-de-parts-search="true"'), `${slug}: search input must render`);
    assert.ok(html.includes('data-de-baugruppe-filter="true"'), `${slug}: Baugruppe select must render`);
    assert.ok(html.includes('data-de-buyable-only="false"'), `${slug}: buyable-only filter button must render`);
    assert.ok(html.includes('data-de-parts-reset="true"'), `${slug}: reset button must render`);
    assert.ok(html.includes('data-de-parts-filter-status="true"'), `${slug}: live count status must render`);
    assert.ok(html.includes('data-de-parts-empty="true"'), `${slug}: empty filter state must render`);

    const sectionMatches = [...html.matchAll(/data-de-parts-section="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(sectionMatches.length > 0, `${slug}: must have sections`);
    const nonGeneric = sectionMatches.filter((name) => name !== 'Baugruppe' && name !== 'section');
    assert.ok(nonGeneric.length > 0, `${slug}: must render real Baugruppe names instead of bare 'Baugruppe'`);
  }
});

test('CLARITY-1: HS 45 model page eliminates dead clicks on technical sources and links Baugruppe cards directly', () => {
  const hs45 = db.models.find((m) => m.slug === 'hs-45');
  assert.ok(hs45, 'HS 45 must exist');
  const dbWithEvidence = {
    ...db,
    public_evidence: {
      facts: [{
        fact_id: 'hs45_disp',
        model_slug: 'hs-45',
        field: 'displacement_cc',
        value: 27.2,
        unit: 'cm³',
        evidence_status: 'OFFICIAL_DOCUMENTED',
        public_display_eligible: true,
        source_document_title: 'STIHL HS 45',
        source_document_id: 'STIHL-DVS_STIHL-ZBA-ZBA-0458-253-9421_ZBA_01_01',
        source_page: 74
      }],
      model_index: {
        'hs-45': { model_slug: 'hs-45', fact_ids: ['hs45_disp'] }
      }
    }
  };
  const html = renderGermanModelPage(hs45, dbWithEvidence);

  assert.ok(html.includes('id="officiele-stihl-handleidingen"'), 'HS 45 must have official manuals section');
  assert.ok(html.includes('data-de-spec-source-link="true"'), 'HS 45 official spec source lines must link to manuals');
  assert.ok(html.includes('data-de-doc-source-link="true"'), 'HS 45 Quelle (Dokument) must link to manuals');
  assert.ok(html.includes('?baugruppe='), 'HS 45 Baugruppe preview cards must deep-link with ?baugruppe=');
  assert.ok(html.includes('#baugruppe-'), 'HS 45 Baugruppe preview cards must include #baugruppe- anchor');
});

test('CLARITY-1: DE serial decoder guides part numbers, model names and unknown inputs without false serial identification', () => {
  const emptyHtml = renderGermanDecoderPage(db, {});
  assert.ok(emptyHtml.includes('inputmode="text"'), 'Mobile keyboard must allow text/spaces');
  assert.ok(emptyHtml.includes('9-stellig = Maschinen-Seriennummer'), 'Distinction hint must be visible');

  const partHtml = renderGermanDecoderPage(db, { input: '41401200619' });
  assert.ok(partHtml.includes('data-de-decoder-part-redirect="true"'), 'Part number in serial decoder must show part route notice');
  assert.ok(partHtml.includes('/de/ersatzteil/41401200619/'), 'Must link to DE part detail page');
  assert.ok(partHtml.includes('/de/ersatzteile/?q=41401200619'), 'Must link to DE parts search');

  const modelMatchHtml = renderGermanDecoderPage(db, { input: 'HS 45' });
  assert.ok(modelMatchHtml.includes('/de/heggenscharen/hs-45/'), 'Known model name must link directly to HS 45 page');

  const unknownQueryHtml = renderGermanDecoderPage(db, { input: 'HS 99999' });
  assert.ok(unknownQueryHtml.includes('data-de-decoder-result="error"'), 'Unknown model query must show error card');
  assert.ok(unknownQueryHtml.includes('data-de-decoder-error-actions="true"'), 'Error state must offer direct next steps');
  assert.ok(unknownQueryHtml.includes('/de/modelle/?q=HS%2099999'), 'Must offer direct Modellsuche link');
  assert.ok(unknownQueryHtml.includes('/de/ersatzteile/?q=HS%2099999'), 'Must offer Teilesuche fallback link');
});

test('CLARITY-1: renderGermanOfferBlock forwards model and sectionContext for full affiliate attribution', () => {
  const html = renderGermanOfferBlock({
    partNumber: '90744784140',
    partName: 'Schraube',
    compact: true,
    withDisclosure: false,
    model: 'HS 45',
    sectionContext: 'Rewind Starter - Handle Housing',
    trackingMode: 'model_parts_table',
    pageType: 'search',
    resolved: {
      direct_offers: [{
        provider: 'amazon',
        marketplace: 'amazon.de',
        offer_type: 'DIRECT_ASIN',
        asin: 'B0HQFLZPBB',
        url: 'https://amazon.de/dp/B0HQFLZPBB?tag=srihldecoder00-21',
        ships_to_de: true,
        is_genuine_oem: false
      }],
      search_offers: [],
      needs_evidence: []
    }
  });
  assert.ok(html.includes('HS 45'), 'Offer block must include model context');
  assert.ok(html.includes('Rewind Starter - Handle Housing'), 'Offer block must include sectionContext');
});

test('CLARITY-1: affiliate_click sends Clarity tags/event only on canonical production hosts without PII or URLs', () => {
  function runClick(hostname) {
    const clarityCalls = [];
    const gtagCalls = [];
    const beacons = [];
    const stored = { stihl_cookie_consent: 'granted' };
    const window = {
      __stihlTestMode: false,
      location: { protocol: 'https:', hostname, pathname: '/de/heggenscharen/hs-45/ersatzteile/', search: '' },
      gtag: (...args) => gtagCalls.push(args),
      clarity: (...args) => clarityCalls.push(args)
    };
    const document = {
      readyState: 'complete',
      visibilityState: 'visible',
      hidden: false,
      cookie: '',
      head: { appendChild() {} },
      createElement() { return { dataset: {} }; },
      querySelector() { return null; },
      getElementById(id) { return id === 'cookie-consent-banner' ? {} : null; },
      addEventListener() {}
    };
    vm.runInNewContext(analyticsSource, {
      window,
      document,
      navigator: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
        webdriver: false,
        sendBeacon(url, blob) { beacons.push({ url, size: blob?.size }); return true; }
      },
      Blob: class { constructor(parts) { this.text = parts.join(''); this.size = this.text.length; } },
      localStorage: { getItem: (k) => stored[k] || null, setItem: (k, v) => { stored[k] = v; } },
      sessionStorage: { getItem: () => null, setItem() {} },
      URLSearchParams,
      URL,
      setTimeout
    });
    const el = {
      href: 'https://www.ebay.de/itm/297801074358',
      dataset: {
        provider: 'ebay',
        marketplace: 'ebay.de',
        partNumber: '90754784159',
        model: 'HS 45',
        placement: 'model_parts_table'
      }
    };
    window.handleAffiliateClick(el, null, {
      provider: 'ebay',
      marketplace: 'ebay.de',
      part_number: '90754784159',
      model: 'HS 45',
      placement: 'model_parts_table',
      offer_type: 'DIRECT_EBAY_ITEM'
    });
    return { clarityCalls, gtagCalls, beacons };
  }

  const prod = runClick('www.stihldecoder.nl');
  assert.ok(prod.gtagCalls.some(([cmd, name, p]) => cmd === 'event' && name === 'affiliate_click' && p.market === 'DE' && p.model === 'HS 45' && p.part_number === '90754784159'));
  assert.ok(prod.clarityCalls.some(([cmd, name]) => cmd === 'event' && name === 'affiliate_click'), 'Production host must emit Clarity affiliate_click event');
  assert.ok(prod.clarityCalls.some(([cmd, k, v]) => cmd === 'set' && k === 'model' && v === 'HS 45'));
  assert.ok(prod.clarityCalls.some(([cmd, k, v]) => cmd === 'set' && k === 'part_number' && v === '90754784159'));
  assert.ok(!JSON.stringify(prod.clarityCalls).includes('https://'), 'Clarity tags must never include full affiliate URLs');

  const preview = runClick('preview.freebuff.site');
  assert.equal(preview.clarityCalls.length, 0, 'Preview host must never emit Clarity events');
});
