import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  officialPackSize,
  listingPackSizes,
  isOfficialPackListing,
  classifyOffer
} from '../src/affiliate/OfferEvidenceMatcher.js';
import { EbayHighVolumeEngine } from '../src/affiliate/EbayHighVolumeEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(rootDir, rel), 'utf8'));
const catalog = readJson('data/parts_catalog.json');
const maintenance = readJson('data/maintenance_commerce.json');
const catalogByPart = new Map((catalog.parts || []).map((p) => [p.part_number, p]));

const CAMPAIGN = '5339245312';
// Keep engine publication tests independent of the caller's shell environment.
const previousCampaign = process.env.EBAY_EPN_CAMPAIGN_ID;
process.env.EBAY_EPN_CAMPAIGN_ID = CAMPAIGN;
after(() => {
  if (previousCampaign === undefined) delete process.env.EBAY_EPN_CAMPAIGN_ID;
  else process.env.EBAY_EPN_CAMPAIGN_ID = previousCampaign;
});
const catalogName = (part) => {
  const p = catalogByPart.get(part);
  const modelPart = Object.values(maintenance.models || {})
    .flatMap((m) => m.items || [])
    .flatMap((i) => i.parts || [])
    .find((x) => x.part_number === part);
  return p?.part_name || p?.part_name_de || modelPart?.part_name_de || modelPart?.part_name || '';
};

function deOffer(overrides = {}) {
  return {
    item_id: 'v1|900000000001|0',
    title: 'STIHL ZUENDKERZE ZK C 14, 10ER PACK | 0000 400 7029',
    mpn: '0000 400 7029',
    itemAffiliateWebUrl: `https://www.ebay.de/itm/900000000001?mkrid=707-53477-19255-0&campid=${CAMPAIGN}`,
    shippingOptions: [{ shippingCost: { value: '0.00', currency: 'EUR' }, shipToLocations: ['DE'] }],
    shipping_evidence_de: { confirmed: true, delivery_country: 'DE', confirmed_at: new Date().toISOString() },
    marketplace: 'EBAY_DE',
    ...overrides
  };
}

test('HANDLEIDINGEN-5 — official catalog pack sizes are parsed and listing packs must match', () => {
  assert.equal(officialPackSize(catalogName('00004007029')), 10);
  assert.equal(officialPackSize(catalogName('00004007030')), 40);
  assert.equal(officialPackSize(catalogName('00004007026')), 40);
  assert.equal(officialPackSize(catalogName('00004007027')), 10);
  assert.equal(officialPackSize(catalogName('00004007028')), 40);
  assert.equal(officialPackSize(catalogName('48127106062')), 2);
  assert.equal(officialPackSize(catalogName('11421404401')), null);
  assert.deepEqual(listingPackSizes('STIHL ZUENDKERZE ZK C 14, 10ER PACK | 0000 400 7029'), [10]);
  assert.deepEqual(listingPackSizes('Stihl Messenset 2 Stück'), [2]);
  assert.deepEqual(listingPackSizes('2 pièces dossier noir'), [2]);

  const name7029 = catalogName('00004007029');
  assert.equal(isOfficialPackListing('STIHL ZUENDKERZE ZK C 14, 10ER PACK | 0000 400 7029', name7029), true);
  assert.equal(isOfficialPackListing('STIHL ZÜNDKERZE ZK C 14 20ER PACK | 0000 400 7029', name7029), false);
  assert.equal(isOfficialPackListing('STIHL ZUENDKERZE ZK C 14 10ER PACK mit Bougie | 0000 400 7029', name7029), false);
  assert.equal(isOfficialPackListing('STIHL ZK C 14 10ER PACK | 0000 400 7029', name7029), true);
  const bladeName = catalogName('48127106062');
  assert.equal(isOfficialPackListing('Stihl Blade Set of 2 HSE 71 4812 710 6062', bladeName), true);
  assert.equal(isOfficialPackListing('Stihl Messer Set 2 Stück HSE 71 4812 710 6062', bladeName), true);
  assert.equal(isOfficialPackListing('Stihl Blade 4812 710 6062', bladeName), false);
});

test('HANDLEIDINGEN-5 — exact official multipack is not rejected as a loose bundle; other kits still fail closed', () => {
  const engine = new EbayHighVolumeEngine({ apiClient: {}, marketplaces: ['EBAY_DE'], vendors: ['ALL'] });
  const classification = engine.classifyPart('00004007029', [{
    part_number: '00004007029',
    description: catalogName('00004007029'),
    models: ['MS 271', 'MS 291']
  }]);
  assert.equal(classification.catalog_name, catalogName('00004007029'));

  const accepted = engine.evaluateOffer(deOffer(), '00004007029', classification, { market: 'DE' });
  assert.equal(accepted.decision, 'ACCEPT', accepted.reason_codes.join('; '));
  assert.equal(accepted.match_type, 'EXACT_MPN');
  assert.ok(!accepted.reason_codes.includes('BUNDLE_OR_KIT'));

  const wrongPack = engine.evaluateOffer(deOffer({ title: 'STIHL ZUENDKERZE ZK C 14, 40ER PACK | 0000 400 7029' }), '00004007029', classification, { market: 'DE' });
  assert.equal(wrongPack.decision, 'REJECT');
  assert.ok(wrongPack.reason_codes.includes('BUNDLE_OR_KIT'));

  const withExtraComponent = engine.evaluateOffer(deOffer({ title: 'STIHL ZUENDKERZE ZK C 14, 10ER PACK mit Luftfilter | 0000 400 7029' }), '00004007029', classification, { market: 'DE' });
  assert.equal(withExtraComponent.decision, 'REJECT');
  assert.ok(withExtraComponent.reason_codes.includes('BUNDLE_OR_KIT'));

  const filterClassification = engine.classifyPart('11251201607', [{
    part_number: '11251201607',
    description: 'Stihl 11251201607 Air Filter',
    models: ['MS 261']
  }]);
  const looseKit = engine.evaluateOffer(deOffer({
    title: 'STIHL 1125 120 1607 luchtfilter set met bougie',
    mpn: '1125 120 1607'
  }), '11251201607', filterClassification, { market: 'DE' });
  assert.equal(looseKit.decision, 'REJECT');
  assert.ok(looseKit.reason_codes.includes('BUNDLE_OR_KIT'));
});

test('HANDLEIDINGEN-5 — official kit and tool set catalog products are not loose bundles', () => {
  const engine = new EbayHighVolumeEngine({ apiClient: {}, marketplaces: ['EBAY_DE'], vendors: ['ALL'] });
  for (const [pn, title, name] of [
    ['11291209701', 'STIHL 1129 120 9701 Pump Piston Kit for Sthl MC200', 'Stihl Pump Piston Kit'],
    ['11298901400', 'STIHL 1129 890 1400 Set Of Tools for 020 MS200', 'Stihl Set Of Tools']
  ]) {
    const classification = engine.classifyPart(pn, [{ part_number: pn, description: name, models: ['MS 200'] }]);
    assert.equal(isOfficialPackListing(title, name), true, name);
    const result = engine.evaluateOffer(deOffer({ title, mpn: pn.slice(0, 4) + ' ' + pn.slice(4, 7) + ' ' + pn.slice(7) }), pn, classification, { market: 'DE' });
    assert.equal(result.decision, 'ACCEPT', `${name}: ${result.reason_codes.join('; ')}`);
    assert.ok(!result.reason_codes.includes('BUNDLE_OR_KIT'));
  }
  // A non-official multipack (explicit pack size in title or aspect) still fails closed.
  const multipack = engine.evaluateOffer(deOffer({
    title: '2pcs Black Backrest for BRSR 420 4203 790 8001',
    mpn: '42037908001',
    aspects: [{ name: 'Number in Pack', value: '2' }]
  }), '42037908001', engine.classifyPart('42037908001', [{ part_number: '42037908001', description: 'Stihl Back Rest Pad', models: ['BRSR 420'] }]), { market: 'DE' });
  assert.equal(multipack.decision, 'REJECT');
  assert.ok(multipack.reason_codes.includes('BUNDLE_OR_KIT'));
  const frenchMultipack = engine.evaluateOffer(deOffer({
    title: '2 pièces dossier noir pour BRSR 420 4203 790 8001',
    mpn: '42037908001',
    aspects: [{ name: 'Quantité par paquet', value: '2' }]
  }), '42037908001', engine.classifyPart('42037908001', [{ part_number: '42037908001', description: 'Stihl Back Rest Pad', models: ['BRSR 420'] }]), { market: 'DE' });
  assert.equal(frenchMultipack.decision, 'REJECT');
  assert.ok(frenchMultipack.reason_codes.includes('BUNDLE_OR_KIT'));
  // A loose bundle with an extra component is still rejected.
  const extra = engine.evaluateOffer(deOffer({
    title: 'STIHL 1129 120 9701 Pump Piston Kit mit Dichtung für MC200',
    mpn: '1129 120 9701'
  }), '11291209701', engine.classifyPart('11291209701', [{ part_number: '11291209701', description: 'Stihl Pump Piston Kit', models: ['MS 200'] }]), { market: 'DE' });
  assert.equal(extra.decision, 'REJECT');
  assert.ok(extra.reason_codes.includes('BUNDLE_OR_KIT'));
});

test('HANDLEIDINGEN-5 — a verified replacement number is accepted as VERIFIED_REPLACEMENT, not a part-number mismatch', () => {
  const engine = new EbayHighVolumeEngine({ apiClient: {}, marketplaces: ['EBAY_DE'], vendors: ['ALL'] });
  const classification = engine.classifyPart('11231602001', [{
    part_number: '11231602001',
    description: 'Stihl Zündkerze',
    models: ['MS 200']
  }]);
  const offer = deOffer({
    title: 'STIHL ZUENDKERZE ZK C 14 | 0000 400 7011',
    mpn: '0000 400 7011',
    verified_replacements: [{ part_number: '11231602001', replacement_part_number: '00004007011', verified: true }]
  });
  const accepted = engine.evaluateOffer(offer, '11231602001', classification, { market: 'DE' });
  assert.equal(accepted.decision, 'ACCEPT', accepted.reason_codes.join('; '));
  assert.equal(accepted.match_type, 'VERIFIED_REPLACEMENT');
  const unverified = engine.evaluateOffer({ ...offer, verified_replacements: [] }, '11231602001', classification, { market: 'DE' });
  assert.equal(unverified.decision, 'REJECT');
});

test('HANDLEIDINGEN-5 — official STIHL manual model evidence corroborates a title-only listing only for the proven model', () => {
  const title = 'Stihl 4238.140.4401 u.02 Luftfilter für Stihl Trennschneider TS 410, TS 420 no.5';
  const officialEvidence = [{
    model: 'TS 420',
    document_id: 'STIHL-DVS_STIHL-ZBA-ZBA-0458-370-7621-I_ZBA_02_01',
    page: 33
  }];
  const withoutManual = classifyOffer({ targetPart: '42381404401', title });
  assert.equal(withoutManual.match_type, 'TITLE_ONLY_NEEDS_EVIDENCE');
  assert.equal(withoutManual.decision, 'REVIEW');

  const withManual = classifyOffer({
    targetPart: '42381404401',
    title,
    officialManualModels: ['TS 420'],
    officialManualEvidence: officialEvidence
  });
  assert.equal(withManual.match_type, 'EXACT_PART_NUMBER_WITH_CORROBORATION');
  assert.equal(withManual.decision, 'ACCEPT');
  assert.equal(withManual.corroboration[0].source, 'OFFICIAL_STIHL_MANUAL_COMPATIBILITY');
  assert.match(withManual.corroboration[0].detail, /TS 420.*p\.33/);

  const withoutDocument = classifyOffer({
    targetPart: '42381404401',
    title,
    officialManualModels: ['TS 420']
  });
  assert.equal(withoutDocument.match_type, 'TITLE_ONLY_NEEDS_EVIDENCE');
  assert.equal(withoutDocument.decision, 'REVIEW');

  const otherModel = classifyOffer({
    targetPart: '42381404401',
    title: 'Stihl 4238 140 4401 Luftfilter für MS 271',
    officialManualModels: ['TS 420'],
    officialManualEvidence: officialEvidence
  });
  assert.equal(otherModel.match_type, 'TITLE_ONLY_NEEDS_EVIDENCE');
  assert.equal(otherModel.decision, 'REVIEW');

  const engine = new EbayHighVolumeEngine({ apiClient: {}, marketplaces: ['EBAY_DE'], vendors: ['ALL'] });
  const classification = engine.classifyPart('42381404401', [{
    part_number: '42381404401',
    description: catalogName('42381404401'),
    models: ['TS 420'],
    official_manual_models: ['TS 420'],
    official_manual_evidence: officialEvidence
  }]);
  const accepted = engine.evaluateOffer(deOffer({
    title,
    mpn: ''
  }), '42381404401', classification, { market: 'DE' });
  assert.equal(accepted.decision, 'ACCEPT', accepted.reason_codes.join('; '));
  assert.equal(accepted.match_type, 'EXACT_PART_NUMBER_WITH_CORROBORATION');
});
